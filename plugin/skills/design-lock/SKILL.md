---
name: design-lock
description: Initialize, scan, and audit <=100-line DESIGN.md visual tokens and hard UI bans so backend and full-stack engineers can ship clean UI directly.
---

# /design-lock

Lock visual quality with a concise `DESIGN.md` contract (`<=100` lines) containing color tokens, typography, spacing, and explicit UI bans.

Locate `scripts/design_lock.py` from this plugin's `scripts/` directory.

## Workflow

1. **Scan existing UI tokens** (when adopting into an existing repo):

```sh
python3 scripts/design_lock.py --scan --dir src
```

2. **Initialize `DESIGN.md`** (or refine scanned tokens into `<=100` lines):

```sh
python3 scripts/design_lock.py --init --out DESIGN.md
```

3. **Audit modified UI files before shipping**:

```sh
python3 scripts/design_lock.py --audit --design-file DESIGN.md --dir src
# or target explicit files:
python3 scripts/design_lock.py --audit --design-file DESIGN.md --files "src/ui/Card.tsx,outputs/page.html"
```

## Guardrail Rules

- Keep `DESIGN.md` at or below `100` lines.
- If `--audit` returns `FAIL`, remove banned patterns or route the UI deviation to `/handoff-artifact` (`options` playbook) for human sign-off.
