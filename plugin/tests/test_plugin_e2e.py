#!/usr/bin/env python3
"""End-to-end verification suite for the bravely-ship plugin.

Verifies:
  1. Manifest and all 6 SKILL.md + 4 handoff playbooks exist and parse cleanly.
  2. channel_rules.py: --init, --distill, --budget, --scope, --lint (PASS, ESCALATE, FAIL).
  3. design_lock.py: --init, --scan, --audit (PASS and banned-pattern FAIL).
  4. verify_gate.py: real command execution and receipt emission.
  5. handoff_gen.py: options, diff, tweakify, pack (strict CSP + zero external refs).
  6. voice_studio_gen.py: teleprompter (JSON + raw --prompt-text), copy-tree, cards + pack audit.
  7. install.sh: installs cleanly into a temporary target repo.
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

PLUGIN_ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = PLUGIN_ROOT / "scripts"
EXAMPLES = PLUGIN_ROOT / "examples"


def run_cmd(cmd: list[str], expect_codes: tuple[int, ...] = (0,)) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode not in expect_codes:
        raise AssertionError(
            f"Command failed: {' '.join(cmd)}\n"
            f"Expected {expect_codes}, got {proc.returncode}\n"
            f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
        )
    return proc


def test_plugin_structure() -> None:
    manifest = json.loads((PLUGIN_ROOT / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))
    assert manifest["name"] == "bravely-ship"
    assert len(manifest["skills"]) == 7
    for rel in manifest["skills"]:
        skill_md = PLUGIN_ROOT / rel / "SKILL.md"
        assert skill_md.exists(), f"Missing {skill_md}"
        txt = skill_md.read_text(encoding="utf-8")
        assert txt.startswith("---\nname:"), f"Missing frontmatter in {skill_md}"

    for pb in ("diff.md", "options.md", "tweakify.md", "pack.md"):
        p = PLUGIN_ROOT / "skills" / "handoff-artifact" / "playbooks" / pb
        assert p.exists(), f"Missing playbook {p}"


def test_channel_rules(tmp: Path) -> None:
    agents = tmp / "AGENTS.md"
    p_init = run_cmd([
        sys.executable, str(SCRIPTS / "channel_rules.py"),
        "--init", "--channel", "#checkout-ui", "--owner", "frontend",
        "--scope-paths", "src/ui/**", "--deny", "infra/prod/**",
        "--verify-cmd", "echo ok", "--out", str(agents),
    ])
    init_res = json.loads(p_init.stdout)
    assert init_res["status"] == "PASS"
    assert init_res["line_count"] <= 100

    p_distill = run_cmd([
        sys.executable, str(SCRIPTS / "channel_rules.py"),
        "--distill", "--text", "Looks nice!\nNever push to infra/prod directly.\n必须跑完单测再提交。",
    ])
    distill_res = json.loads(p_distill.stdout)
    assert distill_res["extracted_count"] == 2

    p_budget = run_cmd([
        sys.executable, str(SCRIPTS / "channel_rules.py"),
        "--budget", "--file", str(agents), "--max-lines", "100",
    ])
    assert json.loads(p_budget.stdout)["status"] == "PASS"

    p_scope = run_cmd([
        sys.executable, str(SCRIPTS / "channel_rules.py"),
        "--scope", "--file", str(agents), "--add-allow", "src/shared/**",
    ])
    scope_res = json.loads(p_scope.stdout)
    assert scope_res["status"] == "PASS"
    assert "src/shared/**" in scope_res["allow_paths"]

    # Lint PASS
    p_lint_ok = run_cmd([
        sys.executable, str(SCRIPTS / "channel_rules.py"),
        "--lint", "--file", str(agents), "--changed-files", "src/ui/Banner.tsx,src/shared/tokens.ts",
    ])
    assert json.loads(p_lint_ok.stdout)["status"] == "PASS"

    # Lint ESCALATE
    p_lint_esc = run_cmd([
        sys.executable, str(SCRIPTS / "channel_rules.py"),
        "--lint", "--file", str(agents), "--changed-files", "backend/payments.py",
    ], expect_codes=(3,))
    assert json.loads(p_lint_esc.stdout)["status"] == "ESCALATE_TO_ARTIFACT"

    # Lint FAIL on denied path
    p_lint_fail = run_cmd([
        sys.executable, str(SCRIPTS / "channel_rules.py"),
        "--lint", "--file", str(agents), "--changed-files", "infra/prod/main.tf",
    ], expect_codes=(2,))
    assert json.loads(p_lint_fail.stdout)["status"] == "FAIL"


def test_design_lock(tmp: Path) -> None:
    design_md = tmp / "DESIGN.md"
    p_init = run_cmd([sys.executable, str(SCRIPTS / "design_lock.py"), "--init", "--out", str(design_md)])
    assert json.loads(p_init.stdout)["status"] == "PASS"

    good_html = tmp / "good.html"
    good_html.write_text("<style>:root{--accent:#d96b43;}</style><div>Clean</div>", encoding="utf-8")
    p_scan = run_cmd([sys.executable, str(SCRIPTS / "design_lock.py"), "--scan", "--dir", str(tmp)])
    assert json.loads(p_scan.stdout)["files_scanned"] >= 1

    p_audit_ok = run_cmd([
        sys.executable, str(SCRIPTS / "design_lock.py"),
        "--audit", "--design-file", str(design_md), "--files", str(good_html),
    ])
    assert json.loads(p_audit_ok.stdout)["status"] == "PASS"

    bad_html = tmp / "bad.html"
    bad_html.write_text('<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet">', encoding="utf-8")
    p_audit_fail = run_cmd([
        sys.executable, str(SCRIPTS / "design_lock.py"),
        "--audit", "--design-file", str(design_md), "--files", str(bad_html),
    ], expect_codes=(2,))
    assert json.loads(p_audit_fail.stdout)["status"] == "FAIL"


def test_verify_gate(tmp: Path) -> None:
    ev_path = tmp / "verify-evidence.json"
    p_ok = run_cmd([
        sys.executable, str(SCRIPTS / "verify_gate.py"),
        "--cmd", "python3 -c 'print(42)'", "--cwd", str(tmp), "--out", str(ev_path),
    ])
    ev = json.loads(p_ok.stdout)
    assert ev["overall_status"] == "PASS"
    assert ev_path.exists()

    ev_fail = tmp / "verify-fail.json"
    p_fail = run_cmd([
        sys.executable, str(SCRIPTS / "verify_gate.py"),
        "--cmd", "python3 -c 'import sys; sys.exit(1)'", "--cwd", str(tmp), "--out", str(ev_fail),
    ], expect_codes=(2,))
    assert json.loads(p_fail.stdout)["overall_status"] == "FAIL"


def test_handoff_and_voice_generators(tmp: Path) -> None:
    opt_html = tmp / "handoff-options.html"
    run_cmd([
        sys.executable, str(SCRIPTS / "handoff_gen.py"),
        "--mode", "options", "--json", str(EXAMPLES / "sample-handoff-options.json"), "--out", str(opt_html),
    ])
    pack_opt = tmp / "pack-options.json"
    p_pack = run_cmd([
        sys.executable, str(SCRIPTS / "handoff_gen.py"),
        "--mode", "pack", "--input", str(opt_html), "--out", str(pack_opt),
    ])
    assert json.loads(p_pack.stdout)["status"] == "PASS"

    diff_html = tmp / "handoff-diff.html"
    run_cmd([
        sys.executable, str(SCRIPTS / "handoff_gen.py"),
        "--mode", "diff", "--json", str(EXAMPLES / "sample-handoff-diff.json"), "--out", str(diff_html),
    ])
    p_pack_diff = run_cmd([
        sys.executable, str(SCRIPTS / "handoff_gen.py"),
        "--mode", "pack", "--input", str(diff_html), "--out", str(tmp / "pack-diff.json"),
    ])
    assert json.loads(p_pack_diff.stdout)["status"] == "PASS"

    # Tweakify existing static HTML
    raw_html = tmp / "plain.html"
    raw_html.write_text(
        '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'"></head><body><h1>Hello</h1></body></html>',
        encoding="utf-8",
    )
    tw_html = tmp / "tweakified.html"
    run_cmd([
        sys.executable, str(SCRIPTS / "handoff_gen.py"),
        "--mode", "tweakify", "--input", str(raw_html), "--out", str(tw_html),
    ])
    assert "bravely-ship:tweakify-overlay" in tw_html.read_text(encoding="utf-8")

    # Voice Studio: JSON teleprompter, prompt-text teleprompter, copy-tree, cards
    tp_json_html = tmp / "voice-tp-json.html"
    run_cmd([
        sys.executable, str(SCRIPTS / "voice_studio_gen.py"),
        "--mode", "teleprompter", "--json", str(EXAMPLES / "sample-teleprompter.json"), "--out", str(tp_json_html),
    ])
    tp_text_html = tmp / "voice-tp-text.html"
    run_cmd([
        sys.executable, str(SCRIPTS / "voice_studio_gen.py"),
        "--mode", "teleprompter",
        "--prompt-text", "1. Why Team Brain fails: Share a real Slack incident\n2. Per-channel AGENTS.md: Keep under 100 lines",
        "--out", str(tp_text_html),
    ])
    tree_html = tmp / "voice-tree.html"
    run_cmd([
        sys.executable, str(SCRIPTS / "voice_studio_gen.py"),
        "--mode", "copy-tree", "--json", str(EXAMPLES / "sample-copy-tree.json"), "--out", str(tree_html),
    ])
    cards_html = tmp / "voice-cards.html"
    run_cmd([
        sys.executable, str(SCRIPTS / "voice_studio_gen.py"),
        "--mode", "cards", "--json", str(EXAMPLES / "sample-copy-tree.json"), "--out", str(cards_html),
    ])

    for f in (tp_json_html, tp_text_html, tree_html, cards_html):
        res = run_cmd([
            sys.executable, str(SCRIPTS / "handoff_gen.py"),
            "--mode", "pack", "--input", str(f), "--out", str(tmp / f"{f.stem}.pack.json"),
        ])
        assert json.loads(res.stdout)["status"] == "PASS", f"Offline pack check failed for {f}"


def test_installer(tmp: Path) -> None:
    fake_repo = tmp / "target-repo"
    fake_repo.mkdir()
    run_cmd(["bash", str(SCRIPTS / "install.sh"), "--target", "repo", "--dir", str(fake_repo), "--copy"])
    for skill in ("channel-rules", "design-lock", "verify-gate", "handoff-artifact", "bravely-ship", "voice-studio", "zoomcut"):
        assert (fake_repo / ".agents" / "skills" / skill / "SKILL.md").exists()
    assert (fake_repo / ".agents" / "skills" / "zoomcut" / "scripts" / "studio_ft_engine.py").exists()
    assert (fake_repo / ".agents" / "bravely-ship" / "scripts" / "handoff_gen.py").exists()


def main() -> int:
    test_plugin_structure()
    with tempfile.TemporaryDirectory(prefix="bravely-ship-e2e-") as td:
        tmp = Path(td)
        test_channel_rules(tmp)
        test_design_lock(tmp)
        test_verify_gate(tmp)
        test_handoff_and_voice_generators(tmp)
        test_installer(tmp)
    print(json.dumps({"suite": "bravely-ship-e2e", "status": "PASS", "groups": 6}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
