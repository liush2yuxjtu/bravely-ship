---
name: voice-studio
description: Script-baked HTML generator for human-voice content workflows. Pass plain prompt text or compact JSON to render offline teleprompter, cascading copy-tree, or 3:4 card deck HTML.
---

# /voice-studio

Do **not** hand-write HTML/CSS/JS from scratch. Feed plain prompt text or a compact JSON spec into `scripts/voice_studio_gen.py` to generate polished, zero-dependency offline HTML with a hideable Tweaks sidebar.

Locate `scripts/voice_studio_gen.py` from this plugin's `scripts/` directory. Schema: `schemas/voice-studio.schema.json`.

## Fast Path 1: Plain Prompt Text (Zero JSON Required)

Pass the user's raw topic bullets or prompt text directly:

```sh
python3 scripts/voice_studio_gen.py \
  --mode teleprompter \
  --prompt-text "1. Personal coding solved: Why merges still stall\n2. Per-channel AGENTS.md: Replace Team Brain\n3. HTML Artifact handoff: Review visuals not diffs" \
  --out outputs/teleprompter.html
```

Supported modes: `teleprompter` | `copy-tree` | `cards`.

## Fast Path 2: Structured JSON Spec (Full Control)

Write a compact JSON file matching `schemas/voice-studio.schema.json`, then run:

```sh
# Topic-only oral teleprompter (zero AI-written prose; mic + speech notes + .md export)
python3 scripts/voice_studio_gen.py --mode teleprompter --json spec-teleprompter.json --out outputs/teleprompter.html

# Cascading multi-level copy tree + Tweaks sidebar + takeaway prompt pack
python3 scripts/voice_studio_gen.py --mode copy-tree --json spec-copy-tree.json --out outputs/copy-tree.html

# 3:4 social poster card deck preview
python3 scripts/voice_studio_gen.py --mode cards --json spec-cards.json --out outputs/cards.html
```

## Human-Voice Conversion Rule

- In `teleprompter` mode, output only topic headlines, oral cues, and keywords. Never pre-write stiff AI paragraphs.
- When the user returns their exported `oral-transcript.md` or audio transcript, preserve their phrasing, cadence, and concrete examples when assembling `copy-tree` or `cards` JSON.
