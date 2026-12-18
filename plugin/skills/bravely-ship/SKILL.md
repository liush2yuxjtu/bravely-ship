---
name: bravely-ship
description: Dual-plane delivery orchestrator. Ship directly to main when guardrails and /verify-gate are green; escalate human alignment items via /handoff-artifact.
---

# /bravely-ship

Eliminate cross-team rubber-stamp merge queues using a strict two-plane decision gate:

- **Ship Plane (`bravely push to main`)**: Deterministic changes inside channel scope with passing `DESIGN.md` audit and green `/verify-gate` receipt.
- **Human Alignment Plane (`/handoff-artifact`)**: Ask, Show, Review, architecture trade-offs, or out-of-scope changes produce an interactive single-file `HTML Artifact` instead of raw code diffs.

## Execution Order

1. **Channel Scope & Budget Check**:

```sh
python3 scripts/channel_rules.py --lint --file AGENTS.md
```

2. **UI Guardrail Audit** (required if UI/HTML/CSS files changed):

```sh
python3 scripts/design_lock.py --audit --design-file DESIGN.md --dir .
```

3. **Independent Verification Receipt**:

```sh
python3 scripts/verify_gate.py --cmd "<verify_cmd from AGENTS.md>" --out verify-evidence.json
```

4. **Route Decision**:

- If Step 1 is `PASS`, Step 2 is `PASS` (or no UI files changed), Step 3 `overall_status` is `PASS`, and the user has authorized pushing to `main`:
  - Fetch latest `origin/main`, integrate cleanly, re-run verification if rebased, commit, and push to `origin/main` without force-pushing.
- If Step 1 is `ESCALATE_TO_ARTIFACT`, or tests were modified alongside code, or the task requires human Ask / Show / Brainstorm:
  - Do **not** push directly. Invoke `/handoff-artifact` using the `diff` or `options` playbook and attach `verify-evidence.json`.
- If any gate returns `FAIL`:
  - Stop and report exact failing checks and evidence digests.
