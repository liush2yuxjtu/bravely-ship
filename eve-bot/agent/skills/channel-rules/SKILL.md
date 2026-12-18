---
name: channel-rules
description: "Manage lightweight per-Slack/Feishu channel AGENTS.md guardrails (<=100 lines) with five modes: --init, --distill, --budget, --scope, and --lint."
---

# /channel-rules

Replace heavy centralized "Team Brain" memory with explicit, channel-scoped execution rules (`AGENTS.md`, hard cap `<=100` lines).

Locate `scripts/channel_rules.py` from this plugin's `scripts/` directory (or `.agents/bravely-ship/scripts/channel_rules.py` after install).

## Modes

### `--init` (Initialize channel AGENTS.md)

Create a minimal `<=100`-line `AGENTS.md` bound to one Slack or Feishu channel, owner role, allowed paths, denied paths, and verification command.

```sh
python3 scripts/channel_rules.py --init \
  --channel "#checkout-ui" \
  --owner frontend \
  --scope-paths "src/ui/**" \
  --deny ".github/workflows/**,infra/prod/**" \
  --verify-cmd "npm test" \
  --out AGENTS.md
```

### `--distill` (Distill rules from chat or PR feedback)

Extract imperative, enforceable rules from pasted Slack/Feishu discussions or PR comments. Reject soft opinions and keep only deterministic constraints.

```sh
python3 scripts/channel_rules.py --distill --source notes.txt
# or inline:
python3 scripts/channel_rules.py --distill --text "Never hardcode API keys.\nMust run pytest before push."
```

After distillation, merge approved bullets into `AGENTS.md` and run `--budget`.

### `--budget` (Enforce <=100-line cap)

Audit line count and identify bloated sections so models never miss critical guardrails.

```sh
python3 scripts/channel_rules.py --budget --file AGENTS.md --max-lines 100
```

Exit code `2` means over budget; trim low-value prose until `--budget` returns `PASS`.

### `--scope` (Inspect or update path boundaries)

Show or extend `allow_paths` and `deny_paths` and check for conflicting overlaps.

```sh
python3 scripts/channel_rules.py --scope --file AGENTS.md --add-allow "src/shared/**" --add-deny "src/auth/**"
```

### `--lint` (Validate changed files against channel guardrails)

Check current working tree (or explicit `--changed-files`) against `allow_paths`, `deny_paths`, and `max_lines`.

```sh
python3 scripts/channel_rules.py --lint --file AGENTS.md
```

- `PASS` (exit `0`): Changes are in scope and budget is green. Proceed to `/verify-gate` and `/bravely-ship`.
- `ESCALATE_TO_ARTIFACT` (exit `3`): Out-of-scope files touched. Run `/handoff-artifact` (`diff` playbook) for human review.
- `FAIL` (exit `2`): Denied paths touched or `AGENTS.md` over budget. Resolve before shipping.
