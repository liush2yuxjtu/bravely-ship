#!/usr/bin/env python3
"""Deterministic CLI backing the /channel-rules skill.

Supports all five modes:
  --init     Scaffold a <=100-line per-channel AGENTS.md
  --distill  Extract imperative guardrail candidates from chat/PR notes
  --budget   Verify line budget (default <=100 lines)
  --scope    Inspect or update allow/deny path boundaries
  --lint     Check changed files and file budget against channel rules
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

DEFAULT_MAX_LINES = 100

RULE_KEYWORDS = (
    "must",
    "never",
    "do not",
    "don't",
    "always",
    "forbid",
    "require",
    "only",
    "禁止",
    "必须",
    "不要",
    "严禁",
    "一律",
    "只能",
    "不得",
    "红线",
    "护栏",
    "边界",
    "验收",
)


def parse_frontmatter(text: str) -> tuple[dict[str, Any], str]:
    """Parse minimal YAML-like frontmatter without third-party dependencies."""
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return {}, text
    end_idx = None
    for i in range(1, len(lines)):
        if lines[i].strip() == "---":
            end_idx = i
            break
    if end_idx is None:
        return {}, text

    meta: dict[str, Any] = {}
    current_key: str | None = None
    for raw in lines[1:end_idx]:
        line = raw.rstrip()
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if re.match(r"^\s*-\s+", line) and current_key is not None:
            val = re.sub(r"^\s*-\s+", "", line).strip().strip('"').strip("'")
            meta.setdefault(current_key, [])
            if isinstance(meta[current_key], list):
                meta[current_key].append(val)
            continue
        if ":" in line:
            k, v = line.split(":", 1)
            key = k.strip()
            val = v.strip()
            current_key = key
            if not val:
                meta[key] = []
            elif val.startswith("[") and val.endswith("]"):
                inner = val[1:-1].strip()
                if not inner:
                    meta[key] = []
                else:
                    meta[key] = [
                        item.strip().strip('"').strip("'")
                        for item in inner.split(",")
                        if item.strip()
                    ]
            else:
                cleaned = val.strip('"').strip("'")
                if cleaned.isdigit():
                    meta[key] = int(cleaned)
                else:
                    meta[key] = cleaned
    body = "\n".join(lines[end_idx + 1 :]).lstrip("\n")
    return meta, body


def render_agents_md(
    channel: str,
    owner: str,
    allow_paths: list[str],
    deny_paths: list[str],
    verify_cmd: str,
    max_lines: int = DEFAULT_MAX_LINES,
    extra_rules: list[str] | None = None,
) -> str:
    allow_block = "\n".join(f'  - "{p}"' for p in allow_paths) or '  - "src/**"'
    deny_block = (
        "\n".join(f'  - "{p}"' for p in deny_paths)
        or '  - ".github/workflows/**"\n  - "infra/prod/**"'
    )
    rules = extra_rules or [
        "Run the verify command before pushing to `main`.",
        "Never edit tests solely to hide a runtime regression.",
        "Touch UI files only within `DESIGN.md` tokens and bans.",
        "Escalate architecture, UX, or high-risk changes via `/handoff-artifact`.",
    ]
    rule_lines = "\n".join(f"- {r}" for r in rules)
    return f"""---
channel: "{channel}"
owner: "{owner}"
max_lines: {max_lines}
verify_cmd: "{verify_cmd}"
allow_paths:
{allow_block}
deny_paths:
{deny_block}
---

# {channel} Channel Guardrails

This file defines explicit execution rules for `{channel}`. It is not a shared team wiki. Keep it under {max_lines} lines.

## Scope

- Allowed paths: {", ".join(f"`{p}`" for p in allow_paths)}
- Denied paths (require human approval or Artifact handoff): {", ".join(f"`{p}`" for p in deny_paths)}

## Verification Gate

```sh
{verify_cmd}
```

## Hard Rules

{rule_lines}

## Dual-Plane Delivery

- **Ship (`bravely push to main`)**: Allowed when changed files stay in allowed paths, `DESIGN.md` audit passes, and `/verify-gate` is green.
- **Ask / Show / Review**: Generate an offline single-file `HTML Artifact` via `/handoff-artifact` instead of asking humans to read large PR diffs.
"""


def match_any_glob(path_str: str, patterns: list[str]) -> bool:
    norm = path_str.lstrip("./")
    for pat in patterns:
        p = pat.lstrip("./")
        if fnmatch.fnmatch(norm, p):
            return True
        # Handle directory prefix globs like "src/ui/**" matching "src/ui/a/b.ts"
        if p.endswith("/**"):
            prefix = p[:-3].rstrip("/")
            if norm == prefix or norm.startswith(prefix + "/"):
                return True
    return False


def cmd_init(args: argparse.Namespace) -> int:
    allow = [p.strip() for p in args.scope.split(",") if p.strip()]
    deny = [p.strip() for p in args.deny.split(",") if p.strip()]
    content = render_agents_md(
        channel=args.channel,
        owner=args.owner,
        allow_paths=allow,
        deny_paths=deny,
        verify_cmd=args.verify_cmd,
        max_lines=args.max_lines,
    )
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(content, encoding="utf-8")
    line_count = len(content.splitlines())
    result = {
        "mode": "init",
        "status": "PASS" if line_count <= args.max_lines else "FAIL",
        "path": str(out_path.resolve()),
        "channel": args.channel,
        "line_count": line_count,
        "max_lines": args.max_lines,
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["status"] == "PASS" else 2


def cmd_distill(args: argparse.Namespace) -> int:
    if args.source:
        raw_text = Path(args.source).read_text(encoding="utf-8")
    elif args.text:
        raw_text = args.text
    else:
        raw_text = sys.stdin.read()

    candidates: list[str] = []
    seen: set[str] = set()
    for raw_line in raw_text.splitlines():
        line = re.sub(r"^[\s\-\*\d\.\)\[\]•]+", "", raw_line).strip()
        if len(line) < 6:
            continue
        low = line.lower()
        if any(k in low or k in line for k in RULE_KEYWORDS):
            norm = re.sub(r"\s+", " ", low)
            if norm not in seen:
                seen.add(norm)
                candidates.append(line)

    result = {
        "mode": "distill",
        "status": "PASS",
        "input_lines": len(raw_text.splitlines()),
        "extracted_count": len(candidates),
        "candidates": candidates[:25],
        "advice": "Keep only deterministic, enforceable rules and merge within the <=100-line budget.",
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


def cmd_budget(args: argparse.Namespace) -> int:
    target = Path(args.file)
    if not target.exists():
        print(json.dumps({"mode": "budget", "status": "FAIL", "error": f"File not found: {target}"}, ensure_ascii=False))
        return 1
    text = target.read_text(encoding="utf-8")
    meta, _ = parse_frontmatter(text)
    max_lines = args.max_lines or int(meta.get("max_lines", DEFAULT_MAX_LINES))
    lines = text.splitlines()
    count = len(lines)
    non_empty = sum(1 for l in lines if l.strip())

    # Identify largest markdown sections to help trim bloat
    sections: list[dict[str, Any]] = []
    cur_title = "(header)"
    cur_count = 0
    for l in lines:
        if l.startswith("#"):
            sections.append({"section": cur_title, "lines": cur_count})
            cur_title = l.strip()
            cur_count = 1
        else:
            cur_count += 1
    sections.append({"section": cur_title, "lines": cur_count})
    sections.sort(key=lambda s: s["lines"], reverse=True)

    status = "PASS" if count <= max_lines else "FAIL"
    result = {
        "mode": "budget",
        "status": status,
        "path": str(target.resolve()),
        "line_count": count,
        "non_empty_lines": non_empty,
        "max_lines": max_lines,
        "remaining_lines": max_lines - count,
        "largest_sections": sections[:5],
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if status == "PASS" else 2


def cmd_scope(args: argparse.Namespace) -> int:
    target = Path(args.file)
    if not target.exists():
        print(json.dumps({"mode": "scope", "status": "FAIL", "error": f"File not found: {target}"}, ensure_ascii=False))
        return 1
    text = target.read_text(encoding="utf-8")
    meta, body = parse_frontmatter(text)
    allow = list(meta.get("allow_paths", []))
    deny = list(meta.get("deny_paths", []))

    updated = False
    if args.add_allow:
        for p in args.add_allow.split(","):
            p = p.strip()
            if p and p not in allow:
                allow.append(p)
                updated = True
    if args.add_deny:
        for p in args.add_deny.split(","):
            p = p.strip()
            if p and p not in deny:
                deny.append(p)
                updated = True

    overlaps = [p for p in allow if p in deny]

    if updated:
        new_text = render_agents_md(
            channel=str(meta.get("channel", "#general")),
            owner=str(meta.get("owner", "team")),
            allow_paths=allow,
            deny_paths=deny,
            verify_cmd=str(meta.get("verify_cmd", "echo 'configure verify_cmd'")),
            max_lines=int(meta.get("max_lines", DEFAULT_MAX_LINES)),
        )
        # Preserve original Hard Rules section if present
        if "## Hard Rules" in body and "## Hard Rules" in new_text:
            body_tail = body.split("## Hard Rules", 1)[1]
            new_head = new_text.split("## Hard Rules", 1)[0]
            new_text = new_head + "## Hard Rules" + body_tail
        target.write_text(new_text, encoding="utf-8")

    result = {
        "mode": "scope",
        "status": "FAIL" if overlaps else "PASS",
        "path": str(target.resolve()),
        "channel": meta.get("channel", ""),
        "allow_paths": allow,
        "deny_paths": deny,
        "exact_overlaps": overlaps,
        "updated": updated,
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if not overlaps else 2


def detect_git_changed_files(cwd: str) -> list[str]:
    try:
        proc = subprocess.run(
            ["git", "status", "--porcelain"],
            cwd=cwd,
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            return []
        files: list[str] = []
        for line in proc.stdout.splitlines():
            if len(line) >= 4:
                path_part = line[3:].strip()
                if " -> " in path_part:
                    path_part = path_part.split(" -> ", 1)[1]
                files.append(path_part)
        return files
    except OSError:
        return []


def cmd_lint(args: argparse.Namespace) -> int:
    target = Path(args.file)
    if not target.exists():
        print(json.dumps({"mode": "lint", "status": "FAIL", "error": f"File not found: {target}"}, ensure_ascii=False))
        return 1
    text = target.read_text(encoding="utf-8")
    meta, _ = parse_frontmatter(text)
    max_lines = args.max_lines or int(meta.get("max_lines", DEFAULT_MAX_LINES))
    line_count = len(text.splitlines())

    allow = list(meta.get("allow_paths", []))
    deny = list(meta.get("deny_paths", []))

    if args.changed_files is not None:
        changed = [f.strip() for f in args.changed_files.split(",") if f.strip()]
    else:
        changed = detect_git_changed_files(str(target.parent))

    denied_hits: list[str] = []
    out_of_scope_hits: list[str] = []
    allowed_hits: list[str] = []

    for f in changed:
        if deny and match_any_glob(f, deny):
            denied_hits.append(f)
        elif allow and not match_any_glob(f, allow):
            out_of_scope_hits.append(f)
        else:
            allowed_hits.append(f)

    budget_ok = line_count <= max_lines
    if not budget_ok or denied_hits:
        verdict = "FAIL"
        exit_code = 2
    elif out_of_scope_hits:
        verdict = "ESCALATE_TO_ARTIFACT"
        exit_code = 3
    else:
        verdict = "PASS"
        exit_code = 0

    result = {
        "mode": "lint",
        "status": verdict,
        "path": str(target.resolve()),
        "channel": meta.get("channel", ""),
        "line_count": line_count,
        "max_lines": max_lines,
        "budget_ok": budget_ok,
        "changed_files": changed,
        "allowed_hits": allowed_hits,
        "out_of_scope_hits": out_of_scope_hits,
        "denied_hits": denied_hits,
        "next_action": (
            "Safe to proceed to /verify-gate and /bravely-ship."
            if verdict == "PASS"
            else "Generate /handoff-artifact for human review before merging."
            if verdict == "ESCALATE_TO_ARTIFACT"
            else "Fix budget or remove denied-path modifications."
        ),
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return exit_code


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Per-channel lightweight AGENTS.md guardrail tool.")
    mode = p.add_mutually_exclusive_group(required=True)
    mode.add_argument("--init", action="store_true", help="Initialize a <=100-line channel AGENTS.md")
    mode.add_argument("--distill", action="store_true", help="Extract rule candidates from chat/PR text")
    mode.add_argument("--budget", action="store_true", help="Check line budget compliance")
    mode.add_argument("--scope", action="store_true", help="Inspect or update allow/deny globs")
    mode.add_argument("--lint", action="store_true", help="Validate changed files against channel rules")

    p.add_argument("--channel", default="#product-core", help="Slack/Feishu channel name (for --init)")
    p.add_argument("--owner", default="fullstack", help="Primary channel owner role (for --init)")
    p.add_argument("--scope-paths", dest="scope", default="src/**", help="Comma-separated allowed globs (for --init)")
    p.add_argument("--deny", default=".github/workflows/**,infra/prod/**", help="Comma-separated denied globs (for --init)")
    p.add_argument("--verify-cmd", default="npm test", help="Deterministic verification command (for --init)")
    p.add_argument("--out", default="AGENTS.md", help="Output AGENTS.md path (for --init)")

    p.add_argument("--source", help="Text file with chat/PR notes (for --distill)")
    p.add_argument("--text", help="Inline chat/PR notes text (for --distill)")

    p.add_argument("--file", default="AGENTS.md", help="Target AGENTS.md file (for --budget/--scope/--lint)")
    p.add_argument("--max-lines", type=int, default=DEFAULT_MAX_LINES, help="Max allowed lines (default 100)")
    p.add_argument("--add-allow", help="Comma-separated globs to add to allow_paths (for --scope)")
    p.add_argument("--add-deny", help="Comma-separated globs to add to deny_paths (for --scope)")
    p.add_argument("--changed-files", help="Comma-separated changed files (for --lint; defaults to git status)")
    return p


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    if args.init:
        return cmd_init(args)
    if args.distill:
        return cmd_distill(args)
    if args.budget:
        return cmd_budget(args)
    if args.scope:
        return cmd_scope(args)
    if args.lint:
        return cmd_lint(args)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
