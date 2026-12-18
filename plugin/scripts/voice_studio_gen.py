#!/usr/bin/env python3
"""JSON or raw prompt-text -> single-file HTML generator for Human-Voice Studio (Plan D).

Modes:
  - teleprompter : Topic-only oral teleprompter (zero AI-written prose; MediaRecorder + speech notes + .md export)
  - copy-tree    : Cascading multi-level decision tree + Tweaks sidebar + takeaway prompt pack
  - cards        : 3:4 social poster card deck preview (curated palettes + clean print/export view)

Inputs:
  Pass --json <spec.json> for full structured control, OR pass --prompt-text / --prompt-file
  so an agent or user only needs to feed plain text notes.
"""

from __future__ import annotations

import argparse
import html
import json
import re
from pathlib import Path
from typing import Any

STUDIO_CSS = """
  :root {
    color-scheme: light dark;
    --_fg: #1c1917; --_muted-fg: #78716c; --_card: #ffffff; --_secondary: #f5f5f4;
    --_border: rgba(28, 25, 23, 0.11); --_primary: #c96442; --_primary-fg: #ffffff;
    --_radius: 12px; --_seg-bg: rgba(120, 113, 108, 0.13); --_seg-thumb: #ffffff;
    --_seg-thumb-fg: #1c1917; --_seg-shadow: 0 1px 2px rgba(0, 0, 0, 0.14);
    --cue-size: 22px;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --_fg: #f5f5f4; --_muted-fg: #a8a29e; --_card: #191817; --_secondary: #242220;
      --_border: rgba(255, 255, 255, 0.10); --_primary: #e07a5f; --_primary-fg: #141210;
      --_seg-bg: rgba(255, 255, 255, 0.06); --_seg-thumb: rgba(255, 255, 255, 0.14);
      --_seg-thumb-fg: #fafaf9; --_seg-shadow: inset 0 0.5px 0 rgba(255, 255, 255, 0.16), 0 1px 3px rgba(0, 0, 0, 0.32);
    }
  }
  [data-palette="paper"] {
    --art-bg: #f6f3ec; --art-surface: #fffdf9; --art-ink: #24211c; --art-muted: #6f685e;
    --art-line: rgba(36, 33, 28, 0.13); --art-accent: #d96b43; --art-accent-soft: rgba(217, 107, 67, 0.12);
    --art-ok: #1f7a5a;
  }
  [data-palette="night"] {
    --art-bg: #121211; --art-surface: #1c1b19; --art-ink: #f7f4ee; --art-muted: #a29c92;
    --art-line: rgba(247, 244, 238, 0.13); --art-accent: #eb845c; --art-accent-soft: rgba(235, 132, 92, 0.17);
    --art-ok: #52c494;
  }
  [data-palette="swiss"] {
    --art-bg: #ffffff; --art-surface: #f7f7f8; --art-ink: #111113; --art-muted: #63636e;
    --art-line: rgba(17, 17, 19, 0.12); --art-accent: #1d4ed8; --art-accent-soft: rgba(29, 78, 216, 0.10);
    --art-ok: #15803d;
  }
  [data-palette="forest"] {
    --art-bg: #eef2ea; --art-surface: #f8faf6; --art-ink: #162925; --art-muted: #526862;
    --art-line: rgba(22, 41, 37, 0.13); --art-accent: #176b59; --art-accent-soft: rgba(23, 107, 89, 0.12);
    --art-ok: #2d6a4f;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Segoe UI", sans-serif;
    color: var(--_fg); font-size: 13px; line-height: 1.55; -webkit-font-smoothing: antialiased;
  }
  .studio {
    width: 100%; display: grid; grid-template-columns: minmax(0, 1fr) 236px; gap: 14px; align-items: start;
  }
  .studio.tweaks-hidden { grid-template-columns: minmax(0, 1fr); }
  .studio.tweaks-hidden .tweak-pane { display: none; }
  @media (max-width: 680px) { .studio { grid-template-columns: minmax(0, 1fr); } }
  .canvas-card {
    background: var(--_card); border: 1px solid var(--_border); border-radius: var(--_radius);
    padding: 16px; display: flex; flex-direction: column; gap: 14px; min-width: 0;
  }
  .top-bar {
    display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
    padding-bottom: 10px; border-bottom: 1px solid var(--_border);
  }
  .top-bar h1 { margin: 0; font-size: 15.5px; font-weight: 650; }
  .top-bar p { margin: 2px 0 0; font-size: 12px; color: var(--_muted-fg); }
  .actions { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .btn {
    border: 1px solid var(--_border); background: var(--_secondary); color: var(--_fg);
    border-radius: 8px; padding: 5px 10px; font-size: 12px; font-weight: 500; cursor: pointer;
  }
  .btn-primary { background: var(--_primary); color: var(--_primary-fg); border-color: transparent; }
  .stage {
    background: var(--art-bg); color: var(--art-ink); border: 1px solid var(--art-line);
    border-radius: 12px; padding: 18px; display: flex; flex-direction: column; gap: 14px;
  }
  .pill-row { display: flex; gap: 6px; flex-wrap: wrap; }
  .pill {
    padding: 3px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 600;
    background: var(--art-accent-soft); color: var(--art-accent);
  }
  .cue-title { margin: 0; font-size: var(--cue-size); line-height: 1.3; font-weight: 700; color: var(--art-ink); }
  .cue-prompt { margin: 0; font-size: 14px; color: var(--art-muted); }
  .notes-box {
    width: 100%; min-height: 110px; padding: 10px 12px; border-radius: 10px;
    border: 1px solid var(--art-line); background: var(--art-surface); color: var(--art-ink);
    font: inherit; resize: vertical;
  }
  .tweak-pane {
    background: var(--_card); border: 1px solid var(--_border); border-radius: var(--_radius);
    padding: 12px; display: flex; flex-direction: column; gap: 12px; position: sticky; top: 8px;
  }
  .tweak-head {
    display: flex; align-items: center; justify-content: space-between;
    font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--_muted-fg);
  }
  .tweak-group { display: flex; flex-direction: column; gap: 6px; }
  .tweak-label { font-size: 11px; font-weight: 600; color: var(--_muted-fg); }
  .seg {
    display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 2px;
    background: var(--_seg-bg); padding: 2px; border-radius: 8px;
  }
  .seg button {
    border: none; background: transparent; color: var(--_muted-fg); padding: 5px 6px;
    border-radius: 6px; font-size: 11.5px; font-weight: 500; cursor: pointer;
  }
  .seg button.active {
    background: var(--_seg-thumb); color: var(--_seg-thumb-fg); box-shadow: var(--_seg-shadow); font-weight: 600;
  }
  .swatches { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
  .swatch {
    height: 26px; padding: 0; border-radius: 7px; border: 2px solid transparent;
    box-shadow: inset 0 0 0 1px rgba(128, 128, 128, 0.28); background-origin: border-box;
    cursor: pointer; overflow: hidden;
  }
  .swatch.active { border-color: var(--_primary); box-shadow: none; transform: scale(1.03); }
  input[type="range"] { width: 100%; accent-color: var(--_primary); cursor: pointer; }
  .card-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; }
  .poster-card {
    aspect-ratio: 3 / 4; background: var(--art-surface); border: 1px solid var(--art-line);
    border-radius: 12px; padding: 18px; display: flex; flex-direction: column; justify-content: space-between;
  }
  .poster-num { font-size: 11px; font-weight: 700; color: var(--art-accent); letter-spacing: 0.08em; }
  .poster-head { margin: 8px 0; font-size: 19px; line-height: 1.28; font-weight: 750; color: var(--art-ink); }
  .poster-body { margin: 0; font-size: 13px; color: var(--art-muted); white-space: pre-line; }
  .poster-foot { font-size: 11px; color: var(--art-muted); border-top: 1px solid var(--art-line); padding-top: 8px; display: flex; justify-content: space-between; }
  .draft-block {
    background: var(--art-surface); border: 1px solid var(--art-line); border-radius: 10px;
    padding: 14px; white-space: pre-line; font-size: 13.5px; line-height: 1.65; color: var(--art-ink);
  }
  .toast { font-size: 11.5px; color: var(--art-ok); font-weight: 600; min-height: 16px; }
  .copy-fallback { display: none; flex-direction: column; gap: 6px; }
  .copy-fallback.show { display: flex; }
  .copy-fallback textarea {
    width: 100%; min-height: 90px; font-family: ui-monospace, monospace; font-size: 11.5px;
    background: var(--_card); color: var(--_fg); border: 1px solid var(--_border); border-radius: 6px; padding: 8px;
  }
"""


def safe_json_for_script(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False).replace("</", "<\\/")


def parse_prompt_text_to_spec(mode: str, raw_text: str, title: str | None = None) -> dict[str, Any]:
    """Turn plain prompt text / bullet notes directly into a structured spec without requiring JSON."""
    lines = [re.sub(r"^[\s\-\*\d\.\)•#]+", "", l).strip() for l in raw_text.splitlines() if l.strip()]
    if not lines:
        lines = ["Core Thesis: Share your honest point of view."]

    inferred_title = title or lines[0][:48]

    if mode == "teleprompter":
        topics = []
        for idx, line in enumerate(lines, start=1):
            parts = re.split(r"[:：|｜]", line, maxsplit=1)
            t_title = parts[0].strip()
            t_cue = parts[1].strip() if len(parts) > 1 else "用你自己的话讲一个真实经历或直觉吐槽。"
            kws = [w for w in re.findall(r"[A-Za-z0-9_./-]{2,}|[\u4e00-\u9fff]{2,6}", t_title)][:4]
            topics.append({"id": f"T{idx}", "title": t_title, "cue": t_cue, "keywords": kws})
        return {
            "title": inferred_title,
            "subtitle": "Topic-only oral teleprompter generated directly from prompt text.",
            "default_palette": "paper",
            "topics": topics,
        }

    if mode == "cards":
        cards = []
        for idx, line in enumerate(lines[:6], start=1):
            parts = re.split(r"[:：|｜]", line, maxsplit=1)
            head = parts[0].strip()
            body = parts[1].strip() if len(parts) > 1 else line
            cards.append({"tag": f"SLIDE 0{idx}", "headline": head, "body": body, "footer": inferred_title})
        return {
            "title": inferred_title,
            "subtitle": "3:4 poster card deck generated directly from prompt text.",
            "default_palette": "paper",
            "cards": cards,
        }

    # copy-tree fallback from prompt text
    hooks = lines[:3] if len(lines) >= 2 else [lines[0], f"反直觉视角：{lines[0]}"]
    mids = lines[1:3] if len(lines) > 2 else ["把复杂流程拆成最小可执行规则。", "用可视化 Artifact 替代冗长文字沟通。"]
    closers = ["你们团队怎么处理这个问题？评论区聊聊。", "想要同款模板或 Plugin 可以在评论区扣 1。"]
    return {
        "title": inferred_title,
        "subtitle": "Interactive copy tree generated from prompt text.",
        "default_palette": "paper",
        "levels": [
            {"id": "L1", "label": "0-5s Hook", "options": [{"id": f"H{i+1}", "label": f"H{i+1}", "text": h} for i, h in enumerate(hooks)]},
            {"id": "L2", "label": "Core Body", "options": [{"id": f"M{i+1}", "label": f"M{i+1}", "text": m} for i, m in enumerate(mids)]},
            {"id": "L3", "label": "CTA Close", "options": [{"id": f"C{i+1}", "label": f"C{i+1}", "text": c} for i, c in enumerate(closers)]},
        ],
        "takeaway_prompt": "",
    }


def render_teleprompter_html(spec: dict[str, Any]) -> str:
    title = html.escape(str(spec.get("title", "Topic Teleprompter Studio")))
    subtitle = html.escape(str(spec.get("subtitle", "No AI script. Speak naturally in your own voice.")))
    default_palette = html.escape(str(spec.get("default_palette", "paper")))
    data_js = safe_json_for_script(spec)

    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; font-src data:; media-src blob: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>{title}</title>
<style>{STUDIO_CSS}</style>
</head>
<body>
<div class="studio" id="studio" data-palette="{default_palette}">
  <main class="canvas-card">
    <div class="top-bar">
      <div><h1>{title}</h1><p>{subtitle}</p></div>
      <div class="actions">
        <button class="btn" id="toggleTweaksBtn" type="button">Hide Tweaks</button>
        <button class="btn" id="recBtn" type="button">Start Mic</button>
        <button class="btn btn-primary" id="exportMdBtn" type="button">Export .md</button>
      </div>
    </div>
    <div class="stage">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <span class="pill" id="stepBadge">1 / 1</span>
        <div class="actions">
          <button class="btn" id="prevBtn" type="button">Prev</button>
          <button class="btn" id="nextBtn" type="button">Next</button>
        </div>
      </div>
      <h2 class="cue-title" id="cueTitle"></h2>
      <p class="cue-prompt" id="cuePrompt"></p>
      <div class="pill-row" id="kwRow"></div>
      <textarea class="notes-box" id="speechNotes" placeholder="Dictate or type your raw spoken take for this topic..."></textarea>
      <div id="audioHost"></div>
    </div>
    <div class="toast" id="toast"></div>
    <div class="copy-fallback" id="copyFallback">
      <textarea id="copyFallbackArea" readonly></textarea>
    </div>
  </main>

  <aside class="tweak-pane" aria-label="Teleprompter Tweaks">
    <div class="tweak-head"><span>Tweaks</span><span id="savedBadge"></span></div>
    <div class="tweak-group">
      <span class="tweak-label">Jump Topic</span>
      <div class="seg" id="topicSeg" style="grid-auto-flow:row;grid-template-columns:repeat(3,1fr);"></div>
    </div>
    <div class="tweak-group">
      <span class="tweak-label">Cue Size (<span id="sizeVal">22px</span>)</span>
      <input id="sizeRange" type="range" min="16" max="34" value="22">
    </div>
    <div class="tweak-group">
      <span class="tweak-label">Stage Theme</span>
      <div class="swatches" id="paletteSwatches">
        <button type="button" class="swatch" data-pal="paper" style="background:linear-gradient(135deg,#f6f3ec 55%,#d96b43 55%);"></button>
        <button type="button" class="swatch" data-pal="night" style="background:linear-gradient(135deg,#121211 55%,#eb845c 55%);"></button>
        <button type="button" class="swatch" data-pal="swiss" style="background:linear-gradient(135deg,#ffffff 55%,#1d4ed8 55%);"></button>
        <button type="button" class="swatch" data-pal="forest" style="background:linear-gradient(135deg,#eef2ea 55%,#176b59 55%);"></button>
      </div>
    </div>
  </aside>
</div>

<script>
(function() {{
  const SPEC = {data_js};
  const topics = Array.isArray(SPEC.topics) && SPEC.topics.length ? SPEC.topics : [{{id:'T1', title:'Topic 1', cue:'Speak freely.', keywords:[]}}];
  const STORAGE_KEY = 'bs_teleprompter_' + (SPEC.title || 'default').slice(0, 32);
  let idx = 0;
  let notes = {{}};
  try {{ notes = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{{}}'); }} catch (e) {{}}

  const studio = document.getElementById('studio');
  const stepBadge = document.getElementById('stepBadge');
  const cueTitle = document.getElementById('cueTitle');
  const cuePrompt = document.getElementById('cuePrompt');
  const kwRow = document.getElementById('kwRow');
  const speechNotes = document.getElementById('speechNotes');
  const topicSeg = document.getElementById('topicSeg');
  const toast = document.getElementById('toast');
  const savedBadge = document.getElementById('savedBadge');

  function render() {{
    const t = topics[idx];
    stepBadge.textContent = (idx + 1) + ' / ' + topics.length + ' · ' + (t.id || '');
    cueTitle.textContent = t.title || '';
    cuePrompt.textContent = t.cue || '';
    kwRow.innerHTML = '';
    (t.keywords || []).forEach(k => {{
      const s = document.createElement('span');
      s.className = 'pill';
      s.textContent = k;
      kwRow.appendChild(s);
    }});
    speechNotes.value = notes[t.id || idx] || '';
    Array.from(topicSeg.children).forEach((b, i) => b.classList.toggle('active', i === idx));
  }}

  topics.forEach((t, i) => {{
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = t.id || ('T' + (i + 1));
    b.addEventListener('click', () => {{ idx = i; render(); }});
    topicSeg.appendChild(b);
  }});

  speechNotes.addEventListener('input', () => {{
    const key = topics[idx].id || idx;
    notes[key] = speechNotes.value;
    try {{ localStorage.setItem(STORAGE_KEY, JSON.stringify(notes)); savedBadge.textContent = 'Saved'; }} catch (e) {{}}
  }});

  document.getElementById('prevBtn').addEventListener('click', () => {{ idx = (idx - 1 + topics.length) % topics.length; render(); }});
  document.getElementById('nextBtn').addEventListener('click', () => {{ idx = (idx + 1) % topics.length; render(); }});

  document.addEventListener('keydown', e => {{
    if (document.activeElement === speechNotes) return;
    if (e.key === 'ArrowRight') {{ idx = (idx + 1) % topics.length; render(); }}
    if (e.key === 'ArrowLeft') {{ idx = (idx - 1 + topics.length) % topics.length; render(); }}
  }});

  document.getElementById('toggleTweaksBtn').addEventListener('click', function() {{
    const h = studio.classList.toggle('tweaks-hidden');
    this.textContent = h ? 'Show Tweaks' : 'Hide Tweaks';
  }});

  const sizeRange = document.getElementById('sizeRange');
  const sizeVal = document.getElementById('sizeVal');
  sizeRange.addEventListener('input', () => {{
    document.documentElement.style.setProperty('--cue-size', sizeRange.value + 'px');
    sizeVal.textContent = sizeRange.value + 'px';
  }});

  function setPal(p) {{
    studio.setAttribute('data-palette', p);
    document.querySelectorAll('#paletteSwatches .swatch').forEach(s => s.classList.toggle('active', s.getAttribute('data-pal') === p));
  }}
  document.querySelectorAll('#paletteSwatches .swatch').forEach(s => s.addEventListener('click', () => setPal(s.getAttribute('data-pal'))));
  setPal(studio.getAttribute('data-palette') || 'paper');

  document.getElementById('exportMdBtn').addEventListener('click', () => {{
    const md = ['# ' + (SPEC.title || 'Oral Transcript'), ''].concat(topics.map((t, i) =>
      '## ' + (i + 1) + '. ' + (t.title || '') + '\\n\\n' + (notes[t.id || i] || '(not spoken yet)') + '\\n'
    )).join('\\n');
    try {{
      const blob = new Blob([md], {{type: 'text/markdown;charset=utf-8'}});
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'oral-transcript.md';
      a.click();
      toast.textContent = 'Exported oral-transcript.md';
    }} catch (e) {{
      document.getElementById('copyFallback').classList.add('show');
      const area = document.getElementById('copyFallbackArea');
      area.value = md; area.select();
      toast.textContent = 'Copy transcript from box below.';
    }}
  }});

  let recorder = null, chunks = [];
  const recBtn = document.getElementById('recBtn');
  recBtn.addEventListener('click', async () => {{
    if (recorder && recorder.state === 'recording') {{
      recorder.stop();
      recBtn.textContent = 'Start Mic';
      return;
    }}
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {{
      toast.textContent = 'Mic unavailable in sandbox; open locally in Chrome/Safari or type notes.';
      return;
    }}
    try {{
      const stream = await navigator.mediaDevices.getUserMedia({{audio: true}});
      chunks = [];
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = e => {{ if (e.data.size) chunks.push(e.data); }};
      recorder.onstop = () => {{
        const blob = new Blob(chunks, {{type: 'audio/webm'}});
        const url = URL.createObjectURL(blob);
        document.getElementById('audioHost').innerHTML = '<audio controls src="' + url + '" style="width:100%"></audio>';
        stream.getTracks().forEach(tr => tr.stop());
        toast.textContent = 'Audio clip ready.';
      }};
      recorder.start();
      recBtn.textContent = 'Stop Mic';
      toast.textContent = 'Recording...';
    }} catch (e) {{
      toast.textContent = 'Mic permission blocked; use dictation or open file directly in browser.';
    }}
  }});

  render();
}})();
</script>
</body>
</html>
"""


def render_copy_tree_html(spec: dict[str, Any]) -> str:
    title = html.escape(str(spec.get("title", "Copy Tree Studio")))
    subtitle = html.escape(str(spec.get("subtitle", "Pick branch nodes in the Tweaks sidebar to assemble the final draft.")))
    default_palette = html.escape(str(spec.get("default_palette", "paper")))
    data_js = safe_json_for_script(spec)

    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>{title}</title>
<style>{STUDIO_CSS}</style>
</head>
<body>
<div class="studio" id="studio" data-palette="{default_palette}">
  <main class="canvas-card">
    <div class="top-bar">
      <div><h1>{title}</h1><p>{subtitle}</p></div>
      <div class="actions">
        <button class="btn" id="toggleTweaksBtn" type="button">Hide Tweaks</button>
        <button class="btn btn-primary" id="copyDraftBtn" type="button">Copy Draft</button>
      </div>
    </div>
    <div class="stage">
      <div class="pill-row"><span class="pill" id="pathPill"></span></div>
      <div class="draft-block" id="assembledDraft"></div>
      <div id="takeawayWrap" style="display:none;">
        <div class="tweak-label" style="margin-bottom:4px;">Takeaway Prompt Pack</div>
        <div class="draft-block" id="takeawayBox" style="font-family:ui-monospace,monospace;font-size:12px;"></div>
      </div>
    </div>
    <div class="toast" id="toast"></div>
    <div class="copy-fallback" id="copyFallback">
      <textarea id="copyFallbackArea" readonly></textarea>
    </div>
  </main>

  <aside class="tweak-pane" aria-label="Copy Tree Tweaks">
    <div class="tweak-head"><span>Branch Tweaks</span><span>Tree</span></div>
    <div id="levelControls" style="display:flex;flex-direction:column;gap:10px;"></div>
    <div class="tweak-group">
      <span class="tweak-label">Palette</span>
      <div class="swatches" id="paletteSwatches">
        <button type="button" class="swatch" data-pal="paper" style="background:linear-gradient(135deg,#f6f3ec 55%,#d96b43 55%);"></button>
        <button type="button" class="swatch" data-pal="swiss" style="background:linear-gradient(135deg,#ffffff 55%,#1d4ed8 55%);"></button>
        <button type="button" class="swatch" data-pal="forest" style="background:linear-gradient(135deg,#eef2ea 55%,#176b59 55%);"></button>
        <button type="button" class="swatch" data-pal="night" style="background:linear-gradient(135deg,#121211 55%,#eb845c 55%);"></button>
      </div>
    </div>
  </aside>
</div>

<script>
(function() {{
  const SPEC = {data_js};
  const levels = Array.isArray(SPEC.levels) ? SPEC.levels : [];
  const chosen = {{}};
  const studio = document.getElementById('studio');
  const levelControls = document.getElementById('levelControls');
  const pathPill = document.getElementById('pathPill');
  const assembledDraft = document.getElementById('assembledDraft');
  const toast = document.getElementById('toast');
  const copyFallback = document.getElementById('copyFallback');
  const copyFallbackArea = document.getElementById('copyFallbackArea');

  function eligibleOptions(lvl, prevId) {{
    const opts = Array.isArray(lvl.options) ? lvl.options : [];
    const matching = opts.filter(o => !o.parent || o.parent === prevId);
    return matching.length ? matching : opts;
  }}

  function render() {{
    levelControls.innerHTML = '';
    let prevId = null;
    const pathIds = [];
    const chunks = [];

    levels.forEach(lvl => {{
      const opts = eligibleOptions(lvl, prevId);
      if (!opts.length) return;
      let cur = opts.find(o => o.id === chosen[lvl.id]) || opts[0];
      chosen[lvl.id] = cur.id;
      prevId = cur.id;
      pathIds.push(cur.id);
      chunks.push(cur.text || '');

      const grp = document.createElement('div');
      grp.className = 'tweak-group';
      const lbl = document.createElement('span');
      lbl.className = 'tweak-label';
      lbl.textContent = lvl.label || lvl.id;
      const seg = document.createElement('div');
      seg.className = 'seg';
      opts.forEach(o => {{
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = o.label || o.id;
        if (o.id === cur.id) b.classList.add('active');
        b.addEventListener('click', () => {{ chosen[lvl.id] = o.id; render(); }});
        seg.appendChild(b);
      }});
      grp.appendChild(lbl);
      grp.appendChild(seg);
      levelControls.appendChild(grp);
    }});

    pathPill.textContent = 'Path: ' + pathIds.join(' -> ');
    assembledDraft.textContent = chunks.filter(Boolean).join('\\n\\n');

    if (SPEC.takeaway_prompt) {{
      document.getElementById('takeawayWrap').style.display = 'block';
      document.getElementById('takeawayBox').textContent = SPEC.takeaway_prompt;
    }}
  }}

  document.getElementById('toggleTweaksBtn').addEventListener('click', function() {{
    const h = studio.classList.toggle('tweaks-hidden');
    this.textContent = h ? 'Show Tweaks' : 'Hide Tweaks';
  }});

  function setPal(p) {{
    studio.setAttribute('data-palette', p);
    document.querySelectorAll('#paletteSwatches .swatch').forEach(s => s.classList.toggle('active', s.getAttribute('data-pal') === p));
  }}
  document.querySelectorAll('#paletteSwatches .swatch').forEach(s => s.addEventListener('click', () => setPal(s.getAttribute('data-pal'))));
  setPal(studio.getAttribute('data-palette') || 'paper');

  document.getElementById('copyDraftBtn').addEventListener('click', () => {{
    const text = assembledDraft.textContent + (SPEC.takeaway_prompt ? '\\n\\n---\\n' + SPEC.takeaway_prompt : '');
    if (navigator.clipboard && navigator.clipboard.writeText) {{
      navigator.clipboard.writeText(text).then(() => {{ toast.textContent = 'Draft copied.'; }}).catch(() => {{
        copyFallbackArea.value = text; copyFallback.classList.add('show'); copyFallbackArea.select();
        toast.textContent = 'Press Cmd/Ctrl+C below.';
      }});
    }} else {{
      copyFallbackArea.value = text; copyFallback.classList.add('show'); copyFallbackArea.select();
      toast.textContent = 'Press Cmd/Ctrl+C below.';
    }}
  }});

  render();
}})();
</script>
</body>
</html>
"""


def render_cards_html(spec: dict[str, Any]) -> str:
    title = html.escape(str(spec.get("title", "3:4 Card Pack Studio")))
    subtitle = html.escape(str(spec.get("subtitle", "Offline 3:4 card deck ready for review or screenshot export.")))
    default_palette = html.escape(str(spec.get("default_palette", "paper")))
    cards = spec.get("cards", [])

    card_html = []
    for idx, c in enumerate(cards, start=1):
        tag = html.escape(str(c.get("tag", f"CARD 0{idx}")))
        head = html.escape(str(c.get("headline", "")))
        body = html.escape(str(c.get("body", "")))
        foot = html.escape(str(c.get("footer", "")))
        card_html.append(
            f'<article class="poster-card"><div><div class="poster-num">{tag}</div>'
            f'<h2 class="poster-head">{head}</h2><p class="poster-body">{body}</p></div>'
            f'<div class="poster-foot"><span>{foot}</span><span>0{idx} / 0{len(cards)}</span></div></article>'
        )

    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>{title}</title>
<style>{STUDIO_CSS}</style>
</head>
<body>
<div class="studio" id="studio" data-palette="{default_palette}">
  <main class="canvas-card">
    <div class="top-bar">
      <div><h1>{title}</h1><p>{subtitle}</p></div>
      <div class="actions"><button class="btn" id="toggleTweaksBtn" type="button">Hide Tweaks</button></div>
    </div>
    <div class="stage">
      <div class="card-grid">{"".join(card_html)}</div>
    </div>
  </main>
  <aside class="tweak-pane" aria-label="Card Tweaks">
    <div class="tweak-head"><span>Card Tweaks</span><span>3:4</span></div>
    <div class="tweak-group">
      <span class="tweak-label">Palette</span>
      <div class="swatches" id="paletteSwatches">
        <button type="button" class="swatch" data-pal="paper" style="background:linear-gradient(135deg,#f6f3ec 55%,#d96b43 55%);"></button>
        <button type="button" class="swatch" data-pal="swiss" style="background:linear-gradient(135deg,#ffffff 55%,#1d4ed8 55%);"></button>
        <button type="button" class="swatch" data-pal="forest" style="background:linear-gradient(135deg,#eef2ea 55%,#176b59 55%);"></button>
        <button type="button" class="swatch" data-pal="night" style="background:linear-gradient(135deg,#121211 55%,#eb845c 55%);"></button>
      </div>
    </div>
  </aside>
</div>
<script>
(function() {{
  const studio = document.getElementById('studio');
  document.getElementById('toggleTweaksBtn').addEventListener('click', function() {{
    const h = studio.classList.toggle('tweaks-hidden');
    this.textContent = h ? 'Show Tweaks' : 'Hide Tweaks';
  }});
  function setPal(p) {{
    studio.setAttribute('data-palette', p);
    document.querySelectorAll('#paletteSwatches .swatch').forEach(s => s.classList.toggle('active', s.getAttribute('data-pal') === p));
  }}
  document.querySelectorAll('#paletteSwatches .swatch').forEach(s => s.addEventListener('click', () => setPal(s.getAttribute('data-pal'))));
  setPal(studio.getAttribute('data-palette') || 'paper');
}})();
</script>
</body>
</html>
"""


def main() -> int:
    p = argparse.ArgumentParser(description="JSON or plain prompt-text -> single-file HTML Voice Studio generator.")
    p.add_argument("--mode", required=True, choices=["teleprompter", "copy-tree", "cards"])
    src = p.add_mutually_exclusive_group(required=True)
    src.add_argument("--json", dest="json_path", help="Structured JSON input spec")
    src.add_argument("--prompt-text", help="Plain prompt text or bullet lines (no JSON needed)")
    src.add_argument("--prompt-file", help="Plain text/Markdown file with topic notes")
    p.add_argument("--title", help="Optional title override when using --prompt-text/--prompt-file")
    p.add_argument("--out", required=True, help="Output standalone HTML path")
    args = p.parse_args()

    if args.json_path:
        spec = json.loads(Path(args.json_path).read_text(encoding="utf-8"))
    elif args.prompt_file:
        spec = parse_prompt_text_to_spec(args.mode, Path(args.prompt_file).read_text(encoding="utf-8"), args.title)
    else:
        spec = parse_prompt_text_to_spec(args.mode, args.prompt_text.replace("\\n", "\n"), args.title)

    if args.mode == "teleprompter":
        html_out = render_teleprompter_html(spec)
    elif args.mode == "copy-tree":
        html_out = render_copy_tree_html(spec)
    else:
        html_out = render_cards_html(spec)

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(html_out, encoding="utf-8")
    print(json.dumps({
        "mode": args.mode,
        "status": "PASS",
        "source": "json" if args.json_path else "prompt-text",
        "out": str(out_path.resolve()),
        "bytes": len(html_out.encode("utf-8")),
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
