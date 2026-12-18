# Playbook: `tweakify` (Inject Hideable Tweaks Overlay)

Use this playbook when you already have a static or standalone HTML artifact and want to add a non-destructive floating `Tweaks` toggle (zoom slider + warm/invert surface presets) without rewriting its DOM.

## Steps

1. Run `handoff_gen.py --mode tweakify`:

```sh
python3 scripts/handoff_gen.py \
  --mode tweakify \
  --input existing.html \
  --out outputs/existing-tweakified.html
```

2. Re-running `tweakify` on an already-injected file is idempotent.
3. Run the `pack` playbook to confirm zero external asset leaks.
