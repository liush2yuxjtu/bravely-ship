# Playbook: `pack` (Offline Self-Containment Audit & Manifest)

Use this playbook as the final quality check before sharing any HTML Artifact in Slack, Feishu, or a PR comment.

## Steps

1. Run `handoff_gen.py --mode pack`:

```sh
python3 scripts/handoff_gen.py \
  --mode pack \
  --input outputs/handoff-options.html \
  --out outputs/pack-manifest.json
```

2. Check the JSON output:
   - `status: "PASS"` confirms a strict `Content-Security-Policy` meta tag is present and zero external `http(s)://` script, stylesheet, or font URLs exist.
   - `sha256` and `bytes` provide reproducible handoff provenance.
3. If `status` is `FAIL`, inline or remove the reported `external_refs` and re-run `pack`.
