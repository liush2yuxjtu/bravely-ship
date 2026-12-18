---
name: handoff-artifact
description: "Generate offline single-file HTML Artifacts (main canvas + hideable Tweaks sidebar) for human Ask, Show, Review, and Brainstorm using four built-in playbooks: diff, options, tweakify, and pack."
---

# /handoff-artifact

Humans review visual intent, blast radius, and verified evidence—not 1,000-line raw PR diffs.

Locate `scripts/handoff_gen.py` from this plugin's `scripts/` directory. Input JSON schema: `schemas/handoff.schema.json`.

## Playbook Router (Select One Playbook)

| Playbook | File | When to Use |
| --- | --- | --- |
| `diff` | [playbooks/diff.md](playbooks/diff.md) | Turn `git diff` + `verify-evidence.json` into a risk-filtered visual review artifact |
| `options` | [playbooks/options.md](playbooks/options.md) | Turn architecture, UX, or product options into a Tweaks-sidebar decision board |
| `tweakify` | [playbooks/tweakify.md](playbooks/tweakify.md) | Inject a hideable Tweaks overlay into an existing standalone HTML file |
| `pack` | [playbooks/pack.md](playbooks/pack.md) | Audit offline CSP/self-containment and emit a shareable `pack-manifest.json` |

## Rules

- Always read the matching playbook file under `playbooks/` before running `scripts/handoff_gen.py`.
- Always produce strictly offline single-file HTML with zero external `http(s)://` script/font/CSS dependencies.
- After generating the HTML, run the `pack` playbook to confirm zero external asset leaks.
