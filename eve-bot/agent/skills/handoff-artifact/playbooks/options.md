# Playbook: `options` (Interactive Multi-Option Decision Board)

Use this playbook for architecture trade-offs, UI layout choices, or product direction decisions where humans should click segmented controls in a Tweaks sidebar and copy the final decision.

## Steps

1. Prepare a concise JSON spec (`options-spec.json`) with:
   - `title`, `subtitle`, `default_palette` (`paper` | `swiss` | `forest` | `obsidian`)
   - `recommended_id`, `recommendation_reason`
   - `options[]`: each entry has `id`, `short_label`, `label`, `risk`, `summary`, `metrics[]`, `pros[]`, `cons[]`, `deliverables[]`, `guardrails[]`
2. Render the single-file HTML Artifact:

```sh
python3 scripts/handoff_gen.py \
  --mode options \
  --json options-spec.json \
  --out outputs/handoff-options.html
```

3. Run the `pack` playbook on `outputs/handoff-options.html` before sharing.
