# Playbook: `diff` (Visual Diff & Evidence Handoff)

Use this playbook when handing off code changes for human Ask / Show / Review instead of raw PR diff walls.

## Steps

1. Run `/verify-gate` first so `verify-evidence.json` exists.
2. Choose either auto-git collection or a structured JSON spec:

### Auto-Collect From Git

```sh
python3 scripts/handoff_gen.py \
  --mode diff \
  --from-git \
  --cwd . \
  --evidence verify-evidence.json \
  --out outputs/handoff-diff.html
```

### Structured JSON (Recommended for Rich Context)

Write a JSON file with `title`, `subtitle`, `channel`, `branch`, `ship_verdict` (`SHIP_READY` | `REVIEW_REQUIRED` | `BLOCKED`), `human_ask`, `files[]` (`path`, `risk`, `stats`, `summary`), and `checks[]` (`command`, `status`), then run:

```sh
python3 scripts/handoff_gen.py \
  --mode diff \
  --json diff-spec.json \
  --out outputs/handoff-diff.html
```

3. Run the `pack` playbook on `outputs/handoff-diff.html` to verify offline self-containment.
