---
name: verify-gate
description: Execute independent runtime verification commands, flag same-turn test edits, and emit a machine-readable verify-evidence.json receipt.
---

# /verify-gate

Run real runtime checks instead of trusting static claims, and write a tamper-evident `verify-evidence.json` receipt for `/bravely-ship` or `/handoff-artifact`.

Locate `scripts/verify_gate.py` from this plugin's `scripts/` directory.

## Usage

```sh
python3 scripts/verify_gate.py \
  --cmd "pytest -q" \
  --cmd "npm run build" \
  --cwd . \
  --out verify-evidence.json
```

Pass `--fail-on-test-edit` when you want to hard-block any run where test files were modified in the same working tree.

## Verification Discipline

- Never fabricate pass results when a command fails or times out.
- Never weaken assertions in test files just to turn the gate green.
- Attach `verify-evidence.json` when handing off to `/handoff-artifact` (`diff` playbook) or `/bravely-ship`.
