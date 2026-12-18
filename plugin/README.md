# bravely-ship Plugin

> Per-channel lightweight guardrails + independent runtime verification + Claude-Design-style HTML Artifact handoffs + JSON-driven Human-Voice Studio.

No centralized "Team Brain". No waiting 2 hours for cross-team rubber-stamp PR merges.

## Skills Included (6 Skills + 4 Playbooks + 5 Deterministic Scripts)

| Skill | Modes / Playbooks | Backed By | Purpose |
| --- | --- | --- | --- |
| `/channel-rules` | `--init`, `--distill`, `--budget`, `--scope`, `--lint` | `scripts/channel_rules.py` | Create, distill, enforce `<=100`-line budget, scope, and lint per-channel `AGENTS.md` |
| `/design-lock` | init / audit / lock | `scripts/design_lock.py` | Extract/lock `DESIGN.md` tokens and UI bans so backend engineers can ship clean UI |
| `/verify-gate` | run / receipt | `scripts/verify_gate.py` | Run independent runtime checks, flag self-edited tests, emit JSON verification receipt |
| `/handoff-artifact` | Playbooks: `diff`, `options`, `tweakify`, `pack` | `scripts/handoff_gen.py` | Generate offline single-file HTML Artifacts (main canvas + hideable Tweaks sidebar) |
| `/bravely-ship` | ship / escalate | Guardrail scripts + A4 | Green deterministic changes push directly to `main`; human alignment routes to `/handoff-artifact` |
| `/voice-studio` | `teleprompter`, `copy-tree`, `cards` | `scripts/voice_studio_gen.py` | Turn prompt text or JSON directly into offline teleprompter, cascading copy-tree, or 3:4 card HTML |

## Quick Install

Install into any target repo (`.agents/skills/` for Codex, Gemini CLI, Antigravity, Cursor):

```bash
./scripts/install.sh --target repo --dir /path/to/your-repo
```

Install globally for Claude Code, Cursor, or Codex:

```bash
./scripts/install.sh --target claude
./scripts/install.sh --target cursor
./scripts/install.sh --target codex
```

Or load directly as a Claude Code plugin from this directory (`.claude-plugin/plugin.json`).

## Deterministic CLI Quickstart

```bash
# 1. Initialize <=100-line channel AGENTS.md
python3 scripts/channel_rules.py --init --channel "#checkout-ui" --owner frontend --scope "src/ui/**" --out /tmp/AGENTS.md

# 2. Enforce <=100-line budget & scope lint
python3 scripts/channel_rules.py --budget --file /tmp/AGENTS.md --max-lines 100
python3 scripts/channel_rules.py --lint --file /tmp/AGENTS.md --changed-files "src/ui/button.tsx"

# 3. Generate interactive HTML Artifact from JSON (options / diff / tweakify / pack)
python3 scripts/handoff_gen.py --mode options --json examples/sample-handoff-options.json --out /tmp/handoff-options.html
python3 scripts/handoff_gen.py --mode diff --json examples/sample-handoff-diff.json --out /tmp/handoff-diff.html

# 4. Generate Voice Studio HTML from JSON or raw prompt text
python3 scripts/voice_studio_gen.py --mode teleprompter --json examples/sample-teleprompter.json --out /tmp/teleprompter.html
python3 scripts/voice_studio_gen.py --mode copy-tree --json examples/sample-copy-tree.json --out /tmp/copy-tree.html
python3 scripts/voice_studio_gen.py --mode teleprompter --prompt-text "Topic 1: Why Team Brain fails\nTopic 2: Per-channel AGENTS.md" --out /tmp/quick-prompter.html
```

## Verify Plugin End-to-End

```bash
python3 tests/test_plugin_e2e.py
```
