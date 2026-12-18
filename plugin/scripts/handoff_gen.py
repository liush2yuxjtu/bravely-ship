#!/usr/bin/env python3
"""JSON-to-HTML generator backing /handoff-artifact and its 4 playbooks:
  - diff     : Visual impact & evidence review artifact (from JSON or --from-git)
  - options  : Interactive multi-option decision canvas + Tweaks sidebar
  - tweakify : Inject a hideable Tweaks overlay into an existing standalone HTML file
  - pack     : Audit offline self-containment & emit shareable bundle manifest
"""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SHARED_CSS = """
  :root {
    color-scheme: light dark;
    --_fg: #1c1917;
    --_muted-fg: #78716c;
    --_card: #ffffff;
    --_secondary: #f5f5f4;
    --_border: rgba(28, 25, 23, 0.11);
    --_primary: #c96442;
    --_primary-fg: #ffffff;
    --_radius: 12px;
    --_seg-bg: rgba(120, 113, 108, 0.13);
    --_seg-thumb: #ffffff;
    --_seg-thumb-fg: #1c1917;
    --_seg-shadow: 0 1px 2px rgba(0, 0, 0, 0.14);
    --density-pad: 16px;
    --density-gap: 14px;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --_fg: #f5f5f4;
      --_muted-fg: #a8a29e;
      --_card: #191817;
      --_secondary: #242220;
      --_border: rgba(255, 255, 255, 0.10);
      --_primary: #e07a5f;
      --_primary-fg: #141210;
      --_seg-bg: rgba(255, 255, 255, 0.06);
      --_seg-thumb: rgba(255, 255, 255, 0.14);
      --_seg-thumb-fg: #fafaf9;
      --_seg-shadow: inset 0 0.5px 0 rgba(255, 255, 255, 0.16), 0 1px 3px rgba(0, 0, 0, 0.32);
    }
  }
  [data-palette="paper"] {
    --art-bg: #f6f3ec; --art-surface: #fffdf9; --art-ink: #24211c; --art-muted: #6f685e;
    --art-line: rgba(36, 33, 28, 0.13); --art-accent: #d96b43; --art-accent-soft: rgba(217, 107, 67, 0.12);
    --art-ok: #1f7a5a; --art-ok-soft: rgba(31, 122, 90, 0.12); --art-warn: #b45309; --art-warn-soft: rgba(180, 83, 9, 0.12);
    --art-bad: #b91c1c; --art-bad-soft: rgba(185, 28, 28, 0.12);
  }
  [data-palette="swiss"] {
    --art-bg: #ffffff; --art-surface: #f7f7f8; --art-ink: #111113; --art-muted: #63636e;
    --art-line: rgba(17, 17, 19, 0.12); --art-accent: #1d4ed8; --art-accent-soft: rgba(29, 78, 216, 0.10);
    --art-ok: #15803d; --art-ok-soft: rgba(21, 128, 61, 0.10); --art-warn: #a16207; --art-warn-soft: rgba(161, 98, 7, 0.10);
    --art-bad: #b91c1c; --art-bad-soft: rgba(185, 28, 28, 0.10);
  }
  [data-palette="forest"] {
    --art-bg: #eef2ea; --art-surface: #f8faf6; --art-ink: #162925; --art-muted: #526862;
    --art-line: rgba(22, 41, 37, 0.13); --art-accent: #176b59; --art-accent-soft: rgba(23, 107, 89, 0.12);
    --art-ok: #1f7a5a; --art-ok-soft: rgba(31, 122, 90, 0.12); --art-warn: #a16207; --art-warn-soft: rgba(161, 98, 7, 0.12);
    --art-bad: #b91c1c; --art-bad-soft: rgba(185, 28, 28, 0.12);
  }
  [data-palette="obsidian"] {
    --art-bg: #141312; --art-surface: #1e1c1a; --art-ink: #f5f3ee; --art-muted: #9e988f;
    --art-line: rgba(245, 243, 238, 0.12); --art-accent: #e8835c; --art-accent-soft: rgba(232, 131, 92, 0.16);
    --art-ok: #52c494; --art-ok-soft: rgba(82, 196, 148, 0.15); --art-warn: #f59e0b; --art-warn-soft: rgba(245, 158, 11, 0.16);
    --art-bad: #f87171; --art-bad-soft: rgba(248, 113, 113, 0.16);
  }
  [data-density="compact"] { --density-pad: 12px; --density-gap: 10px; }
  [data-density="airy"] { --density-pad: 20px; --density-gap: 18px; }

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
  @media (max-width: 680px) {
    .studio { grid-template-columns: minmax(0, 1fr); }
  }
  .canvas-card {
    background: var(--_card); border: 1px solid var(--_border); border-radius: var(--_radius);
    padding: var(--density-pad); display: flex; flex-direction: column; gap: var(--density-gap); min-width: 0;
  }
  .top-bar {
    display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
    padding-bottom: 10px; border-bottom: 1px solid var(--_border);
  }
  .title-block h1 { margin: 0; font-size: 16px; font-weight: 650; letter-spacing: -0.01em; }
  .title-block p { margin: 2px 0 0; font-size: 12px; color: var(--_muted-fg); }
  .bar-actions { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .btn {
    border: 1px solid var(--_border); background: var(--_secondary); color: var(--_fg);
    border-radius: 8px; padding: 5px 10px; font-size: 12px; font-weight: 500; cursor: pointer;
  }
  .btn:hover { opacity: 0.9; }
  .btn-primary {
    background: var(--_primary); color: var(--_primary-fg); border-color: transparent;
  }
  .stage {
    background: var(--art-bg); color: var(--art-ink); border: 1px solid var(--art-line);
    border-radius: 12px; padding: var(--density-pad); display: flex; flex-direction: column; gap: var(--density-gap);
  }
  .kpi-row {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px;
  }
  .kpi {
    background: var(--art-surface); border: 1px solid var(--art-line); border-radius: 10px; padding: 10px 12px;
  }
  .kpi-label { font-size: 11px; color: var(--art-muted); text-transform: uppercase; letter-spacing: 0.04em; }
  .kpi-val { font-size: 18px; font-weight: 700; margin-top: 2px; color: var(--art-ink); }
  .badge {
    display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px;
    font-size: 11px; font-weight: 600; background: var(--art-accent-soft); color: var(--art-accent);
  }
  .badge-ok { background: var(--art-ok-soft); color: var(--art-ok); }
  .badge-warn { background: var(--art-warn-soft); color: var(--art-warn); }
  .badge-bad { background: var(--art-bad-soft); color: var(--art-bad); }
  .panel {
    background: var(--art-surface); border: 1px solid var(--art-line); border-radius: 10px; padding: 12px 14px;
  }
  .panel h2 { margin: 0 0 8px; font-size: 13px; font-weight: 650; color: var(--art-ink); }
  .panel ul { margin: 0; padding-left: 18px; }
  .panel li { margin: 4px 0; color: var(--art-ink); }
  .muted { color: var(--art-muted); font-size: 12px; }
  .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
  .file-row {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 8px 10px; border-bottom: 1px solid var(--art-line); font-size: 12px;
  }
  .file-row:last-child { border-bottom: none; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11.5px; }

  /* Right Tweaks Sidebar */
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
    cursor: pointer; position: relative; overflow: hidden;
  }
  .swatch.active { border-color: var(--_primary); box-shadow: none; transform: scale(1.03); }
  .copy-fallback {
    display: none; flex-direction: column; gap: 6px; margin-top: 8px; padding: 10px;
    background: var(--_secondary); border: 1px solid var(--_border); border-radius: 8px;
  }
  .copy-fallback.show { display: flex; }
  .copy-fallback textarea {
    width: 100%; min-height: 90px; font-family: ui-monospace, monospace; font-size: 11.5px;
    background: var(--_card); color: var(--_fg); border: 1px solid var(--_border); border-radius: 6px; padding: 8px;
  }
  .toast { font-size: 11.5px; color: var(--art-ok); font-weight: 600; min-height: 16px; }
"""

COPY_HELPER_JS = """
  function copyTextSafely(text, toastEl, fallbackWrap, fallbackArea) {
    function showFallback(msg) {
      if (fallbackArea && fallbackWrap) {
        fallbackArea.value = text;
        fallbackWrap.classList.add('show');
        fallbackArea.focus();
        fallbackArea.select();
      }
      if (toastEl) toastEl.textContent = msg;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function() {
        if (toastEl) toastEl.textContent = 'Copied to clipboard.';
        if (fallbackWrap) fallbackWrap.classList.remove('show');
      }).catch(function() {
        try {
          if (fallbackArea && fallbackWrap) {
            fallbackArea.value = text;
            fallbackWrap.classList.add('show');
            fallbackArea.select();
            var ok = document.execCommand && document.execCommand('copy');
            toastEl.textContent = ok ? 'Copied (fallback).' : 'Select & Cmd/Ctrl+C below.';
            return;
          }
        } catch (e) {}
        showFallback('Clipboard restricted. Press Cmd/Ctrl+C below.');
      });
    } else {
      showFallback('Select & press Cmd/Ctrl+C below.');
    }
  }
"""


def safe_json_for_script(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False).replace("</", "<\\/")


def render_options_html(spec: dict[str, Any]) -> str:
    title = html.escape(str(spec.get("title", "Handoff Decision Board")))
    subtitle = html.escape(str(spec.get("subtitle", "Review options via Tweaks sidebar instead of reading long diffs.")))
    default_palette = str(spec.get("default_palette", "paper"))
    data_js = safe_json_for_script(spec)

    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>{title}</title>
<style>{SHARED_CSS}</style>
</head>
<body>
<div class="studio" id="studio" data-palette="{html.escape(default_palette)}" data-density="comfortable">
  <main class="canvas-card">
    <div class="top-bar">
      <div class="title-block">
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      <div class="bar-actions">
        <button class="btn" id="toggleTweaksBtn" type="button">Hide Tweaks</button>
        <button class="btn btn-primary" id="copyBriefBtn" type="button">Copy Decision</button>
      </div>
    </div>
    <div class="stage" id="stage"></div>
    <div class="toast" id="toast"></div>
    <div class="copy-fallback" id="copyFallback">
      <span class="muted">Manual copy fallback (auto-selected):</span>
      <textarea id="copyFallbackArea" readonly></textarea>
    </div>
  </main>

  <aside class="tweak-pane" aria-label="Tweaks Sidebar">
    <div class="tweak-head"><span>Tweaks</span><span class="mono" id="activeIdBadge"></span></div>
    <div class="tweak-group">
      <span class="tweak-label">Option</span>
      <div class="seg" id="optionSeg"></div>
    </div>
    <div class="tweak-group">
      <span class="tweak-label">Focus Lens</span>
      <div class="seg" id="lensSeg">
        <button type="button" data-lens="overview" class="active">Overview</button>
        <button type="button" data-lens="risks">Trade-offs</button>
      </div>
    </div>
    <div class="tweak-group">
      <span class="tweak-label">Palette</span>
      <div class="swatches" id="paletteSwatches">
        <button type="button" class="swatch" data-pal="paper" title="Warm Paper" style="background:linear-gradient(135deg,#f6f3ec 55%,#d96b43 55%);"></button>
        <button type="button" class="swatch" data-pal="swiss" title="Swiss Blue" style="background:linear-gradient(135deg,#ffffff 55%,#1d4ed8 55%);"></button>
        <button type="button" class="swatch" data-pal="forest" title="Forest Sage" style="background:linear-gradient(135deg,#eef2ea 55%,#176b59 55%);"></button>
        <button type="button" class="swatch" data-pal="obsidian" title="Obsidian" style="background:linear-gradient(135deg,#141312 55%,#e8835c 55%);"></button>
      </div>
    </div>
    <div class="tweak-group">
      <span class="tweak-label">Density</span>
      <div class="seg" id="densitySeg">
        <button type="button" data-den="compact">Compact</button>
        <button type="button" data-den="comfortable" class="active">Normal</button>
        <button type="button" data-den="airy">Airy</button>
      </div>
    </div>
    <div class="tweak-group">
      <span class="tweak-label">Recommendation</span>
      <div class="muted" id="recNote"></div>
    </div>
  </aside>
</div>

<script>
(function() {{
  const SPEC = {data_js};
  const options = Array.isArray(SPEC.options) && SPEC.options.length ? SPEC.options : [{{
    id: 'A', label: 'Option A', summary: 'No options provided.', pros: [], cons: [], next_steps: [], metrics: []
  }}];
  let selectedIdx = Math.max(0, options.findIndex(o => o.id === SPEC.recommended_id));
  if (selectedIdx < 0) selectedIdx = 0;
  let lens = 'overview';

  const studio = document.getElementById('studio');
  const stage = document.getElementById('stage');
  const optionSeg = document.getElementById('optionSeg');
  const activeIdBadge = document.getElementById('activeIdBadge');
  const recNote = document.getElementById('recNote');
  const toast = document.getElementById('toast');
  const copyFallback = document.getElementById('copyFallback');
  const copyFallbackArea = document.getElementById('copyFallbackArea');

  {COPY_HELPER_JS}

  function esc(s) {{
    return String(s == null ? '' : s)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }}

  function buildOptionSeg() {{
    optionSeg.innerHTML = '';
    options.forEach((opt, idx) => {{
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = opt.short_label || opt.id || ('#' + (idx + 1));
      if (idx === selectedIdx) b.classList.add('active');
      b.addEventListener('click', () => {{
        selectedIdx = idx;
        render();
      }});
      optionSeg.appendChild(b);
    }});
  }}

  function render() {{
    const opt = options[selectedIdx];
    Array.from(optionSeg.children).forEach((btn, i) => btn.classList.toggle('active', i === selectedIdx));
    activeIdBadge.textContent = opt.id || ('OPT-' + (selectedIdx + 1));
    recNote.textContent = SPEC.recommendation_reason || ('Recommended: ' + (SPEC.recommended_id || options[0].id));

    const isRec = SPEC.recommended_id && opt.id === SPEC.recommended_id;
    const badgeHtml = isRec ? '<span class="badge badge-ok">Recommended</span>' : '<span class="badge">Candidate</span>';
    const riskClass = (opt.risk || 'low').toLowerCase() === 'high' ? 'badge-bad' : (opt.risk || 'low').toLowerCase() === 'medium' ? 'badge-warn' : 'badge-ok';

    const kpis = (opt.metrics || []).map(m =>
      '<div class="kpi"><div class="kpi-label">' + esc(m.label) + '</div><div class="kpi-val">' + esc(m.value) + '</div></div>'
    ).join('');

    let bodyHtml = '';
    if (lens === 'overview') {{
      const deliverables = (opt.deliverables || opt.next_steps || []).map(x => '<li>' + esc(x) + '</li>').join('');
      const pros = (opt.pros || []).map(x => '<li>' + esc(x) + '</li>').join('');
      bodyHtml = '<div class="grid-2">'
        + '<div class="panel"><h2>Core Strengths</h2><ul>' + (pros || '<li>—</li>') + '</ul></div>'
        + '<div class="panel"><h2>Execution Steps</h2><ul>' + (deliverables || '<li>—</li>') + '</ul></div>'
        + '</div>';
    }} else {{
      const cons = (opt.cons || []).map(x => '<li>' + esc(x) + '</li>').join('');
      const guardrails = (opt.guardrails || []).map(x => '<li>' + esc(x) + '</li>').join('');
      bodyHtml = '<div class="grid-2">'
        + '<div class="panel"><h2>Trade-offs & Risks</h2><ul>' + (cons || '<li>—</li>') + '</ul></div>'
        + '<div class="panel"><h2>Required Guardrails</h2><ul>' + (guardrails || '<li>Run /verify-gate before push.</li>') + '</ul></div>'
        + '</div>';
    }}

    stage.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">'
      + '<div><div style="display:flex;gap:6px;align-items:center;margin-bottom:4px;">' + badgeHtml
      + '<span class="badge ' + riskClass + '">Risk: ' + esc(opt.risk || 'low') + '</span></div>'
      + '<h2 style="margin:0;font-size:17px;">' + esc(opt.label || opt.id) + '</h2></div></div>'
      + '<p style="margin:0;color:var(--art-ink);font-size:13.5px;">' + esc(opt.summary || '') + '</p>'
      + (kpis ? '<div class="kpi-row">' + kpis + '</div>' : '')
      + bodyHtml;
  }}

  document.getElementById('toggleTweaksBtn').addEventListener('click', function() {{
    const hidden = studio.classList.toggle('tweaks-hidden');
    this.textContent = hidden ? 'Show Tweaks' : 'Hide Tweaks';
  }});

  document.querySelectorAll('#lensSeg button').forEach(btn => {{
    btn.addEventListener('click', () => {{
      lens = btn.getAttribute('data-lens');
      document.querySelectorAll('#lensSeg button').forEach(b => b.classList.toggle('active', b === btn));
      render();
    }});
  }});

  function setPalette(pal) {{
    studio.setAttribute('data-palette', pal);
    document.querySelectorAll('#paletteSwatches .swatch').forEach(s => s.classList.toggle('active', s.getAttribute('data-pal') === pal));
  }}
  document.querySelectorAll('#paletteSwatches .swatch').forEach(s => {{
    s.addEventListener('click', () => setPalette(s.getAttribute('data-pal')));
  }});
  setPalette(studio.getAttribute('data-palette') || 'paper');

  document.querySelectorAll('#densitySeg button').forEach(btn => {{
    btn.addEventListener('click', () => {{
      studio.setAttribute('data-density', btn.getAttribute('data-den'));
      document.querySelectorAll('#densitySeg button').forEach(b => b.classList.toggle('active', b === btn));
    }});
  }});

  document.getElementById('copyBriefBtn').addEventListener('click', () => {{
    const opt = options[selectedIdx];
    const lines = [
      'Decision: ' + (opt.label || opt.id) + ' (' + (opt.id || '') + ')',
      'Summary: ' + (opt.summary || ''),
      'Risk: ' + (opt.risk || 'low'),
      'Strengths: ' + (opt.pros || []).join(' | '),
      'Trade-offs: ' + (opt.cons || []).join(' | ')
    ];
    copyTextSafely(lines.join('\\n'), toast, copyFallback, copyFallbackArea);
  }});

  buildOptionSeg();
  render();
}})();
</script>
</body>
</html>
"""


def render_diff_html(spec: dict[str, Any]) -> str:
    title = html.escape(str(spec.get("title", "Diff Handoff & Verification Review")))
    subtitle = html.escape(str(spec.get("subtitle", "Review blast radius and real runtime evidence before shipping.")))
    default_palette = str(spec.get("default_palette", "paper"))
    data_js = safe_json_for_script(spec)

    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>{title}</title>
<style>{SHARED_CSS}</style>
</head>
<body>
<div class="studio" id="studio" data-palette="{html.escape(default_palette)}" data-density="comfortable">
  <main class="canvas-card">
    <div class="top-bar">
      <div class="title-block">
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      <div class="bar-actions">
        <button class="btn" id="toggleTweaksBtn" type="button">Hide Tweaks</button>
        <button class="btn btn-primary" id="copySummaryBtn" type="button">Copy Handoff</button>
      </div>
    </div>
    <div class="stage" id="stage"></div>
    <div class="toast" id="toast"></div>
    <div class="copy-fallback" id="copyFallback">
      <span class="muted">Manual copy fallback (auto-selected):</span>
      <textarea id="copyFallbackArea" readonly></textarea>
    </div>
  </main>

  <aside class="tweak-pane" aria-label="Tweaks Sidebar">
    <div class="tweak-head"><span>Diff Tweaks</span><span class="mono" id="verdictBadge"></span></div>
    <div class="tweak-group">
      <span class="tweak-label">Risk Filter</span>
      <div class="seg" id="riskSeg">
        <button type="button" data-risk="all" class="active">All</button>
        <button type="button" data-risk="high">High</button>
        <button type="button" data-risk="medium">Med</button>
        <button type="button" data-risk="low">Low</button>
      </div>
    </div>
    <div class="tweak-group">
      <span class="tweak-label">Palette</span>
      <div class="swatches" id="paletteSwatches">
        <button type="button" class="swatch" data-pal="paper" style="background:linear-gradient(135deg,#f6f3ec 55%,#d96b43 55%);"></button>
        <button type="button" class="swatch" data-pal="swiss" style="background:linear-gradient(135deg,#ffffff 55%,#1d4ed8 55%);"></button>
        <button type="button" class="swatch" data-pal="forest" style="background:linear-gradient(135deg,#eef2ea 55%,#176b59 55%);"></button>
        <button type="button" class="swatch" data-pal="obsidian" style="background:linear-gradient(135deg,#141312 55%,#e8835c 55%);"></button>
      </div>
    </div>
    <div class="tweak-group">
      <span class="tweak-label">Density</span>
      <div class="seg" id="densitySeg">
        <button type="button" data-den="compact">Compact</button>
        <button type="button" data-den="comfortable" class="active">Normal</button>
        <button type="button" data-den="airy">Airy</button>
      </div>
    </div>
  </aside>
</div>

<script>
(function() {{
  const SPEC = {data_js};
  let riskFilter = 'all';
  const studio = document.getElementById('studio');
  const stage = document.getElementById('stage');
  const verdictBadge = document.getElementById('verdictBadge');
  const toast = document.getElementById('toast');
  const copyFallback = document.getElementById('copyFallback');
  const copyFallbackArea = document.getElementById('copyFallbackArea');

  {COPY_HELPER_JS}

  function esc(s) {{
    return String(s == null ? '' : s)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }}

  function render() {{
    const files = Array.isArray(SPEC.files) ? SPEC.files : [];
    const checks = Array.isArray(SPEC.checks) ? SPEC.checks : [];
    const filtered = riskFilter === 'all' ? files : files.filter(f => (f.risk || 'low').toLowerCase() === riskFilter);
    const verdict = SPEC.ship_verdict || 'REVIEW_REQUIRED';
    verdictBadge.textContent = verdict;
    const vClass = verdict === 'SHIP_READY' ? 'badge-ok' : verdict === 'BLOCKED' ? 'badge-bad' : 'badge-warn';

    const fileRows = filtered.map(f => {{
      const r = (f.risk || 'low').toLowerCase();
      const rc = r === 'high' ? 'badge-bad' : r === 'medium' ? 'badge-warn' : 'badge-ok';
      return '<div class="file-row"><div><div class="mono">' + esc(f.path) + '</div><div class="muted">' + esc(f.summary || '') + '</div></div>'
        + '<div style="display:flex;gap:6px;align-items:center;"><span class="mono muted">' + esc(f.stats || '') + '</span><span class="badge ' + rc + '">' + esc(r) + '</span></div></div>';
    }}).join('') || '<div class="muted">No files match the current risk filter.</div>';

    const checkRows = checks.map(c => {{
      const ok = (c.status || '').toUpperCase() === 'PASS';
      return '<div class="file-row"><span class="mono">' + esc(c.command || c.name) + '</span>'
        + '<span class="badge ' + (ok ? 'badge-ok' : 'badge-bad') + '">' + esc(c.status || 'UNKNOWN') + '</span></div>';
    }}).join('') || '<div class="muted">No verification checks attached.</div>';

    stage.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">'
      + '<span class="badge ' + vClass + '">' + esc(verdict) + '</span>'
      + '<span class="mono muted">Channel: ' + esc(SPEC.channel || '#general') + ' · Branch: ' + esc(SPEC.branch || 'main') + '</span></div>'
      + '<div class="kpi-row">'
      + '<div class="kpi"><div class="kpi-label">Changed Files</div><div class="kpi-val">' + files.length + '</div></div>'
      + '<div class="kpi"><div class="kpi-label">Checks Passed</div><div class="kpi-val">' + checks.filter(c => (c.status||'').toUpperCase()==='PASS').length + '/' + checks.length + '</div></div>'
      + '<div class="kpi"><div class="kpi-label">Human Ask</div><div class="kpi-val" style="font-size:13px;margin-top:6px;">' + esc(SPEC.human_ask || 'Approve or Ship') + '</div></div>'
      + '</div>'
      + '<div class="panel"><h2>Impact Map (' + filtered.length + ')</h2>' + fileRows + '</div>'
      + '<div class="panel"><h2>Verification Evidence</h2>' + checkRows + '</div>';
  }}

  document.getElementById('toggleTweaksBtn').addEventListener('click', function() {{
    const hidden = studio.classList.toggle('tweaks-hidden');
    this.textContent = hidden ? 'Show Tweaks' : 'Hide Tweaks';
  }});

  document.querySelectorAll('#riskSeg button').forEach(btn => {{
    btn.addEventListener('click', () => {{
      riskFilter = btn.getAttribute('data-risk');
      document.querySelectorAll('#riskSeg button').forEach(b => b.classList.toggle('active', b === btn));
      render();
    }});
  }});

  function setPalette(pal) {{
    studio.setAttribute('data-palette', pal);
    document.querySelectorAll('#paletteSwatches .swatch').forEach(s => s.classList.toggle('active', s.getAttribute('data-pal') === pal));
  }}
  document.querySelectorAll('#paletteSwatches .swatch').forEach(s => {{
    s.addEventListener('click', () => setPalette(s.getAttribute('data-pal')));
  }});
  setPalette(studio.getAttribute('data-palette') || 'paper');

  document.querySelectorAll('#densitySeg button').forEach(btn => {{
    btn.addEventListener('click', () => {{
      studio.setAttribute('data-density', btn.getAttribute('data-den'));
      document.querySelectorAll('#densitySeg button').forEach(b => b.classList.toggle('active', b === btn));
    }});
  }});

  document.getElementById('copySummaryBtn').addEventListener('click', () => {{
    const files = (SPEC.files || []).map(f => '- [' + (f.risk||'low') + '] ' + f.path + ': ' + (f.summary||'')).join('\\n');
    const txt = (SPEC.title || 'Diff Handoff') + '\\nVerdict: ' + (SPEC.ship_verdict || '') + '\\nAsk: ' + (SPEC.human_ask || '') + '\\n' + files;
    copyTextSafely(txt, toast, copyFallback, copyFallbackArea);
  }});

  render();
}})();
</script>
</body>
</html>
"""


def collect_diff_from_git(cwd: str, evidence_path: str | None) -> dict[str, Any]:
    branch = subprocess.run(
        ["git", "rev-parse", "--abbrev-ref", "HEAD"],
        cwd=cwd,
        capture_output=True,
        text=True,
        check=False,
    ).stdout.strip() or "main"
    st = subprocess.run(
        ["git", "status", "--porcelain"],
        cwd=cwd,
        capture_output=True,
        text=True,
        check=False,
    ).stdout.splitlines()

    files: list[dict[str, Any]] = []
    for line in st:
        if len(line) < 4:
            continue
        code = line[:2].strip()
        p = line[3:].strip()
        if " -> " in p:
            p = p.split(" -> ", 1)[1]
        risk = "high" if any(k in p for k in ("workflow", "auth", "infra", "prod", "migration")) else "medium" if p.endswith((".py", ".ts", ".tsx", ".go")) else "low"
        files.append({"path": p, "risk": risk, "stats": code, "summary": f"Working tree change ({code})"})

    checks: list[dict[str, Any]] = []
    verdict = "REVIEW_REQUIRED"
    if evidence_path and Path(evidence_path).exists():
        ev = json.loads(Path(evidence_path).read_text(encoding="utf-8"))
        checks = ev.get("checks", [])
        if ev.get("overall_status") == "PASS" and not any(f["risk"] == "high" for f in files):
            verdict = "SHIP_READY"
        elif ev.get("overall_status") != "PASS":
            verdict = "BLOCKED"

    return {
        "title": f"Diff Handoff · {branch}",
        "subtitle": "Auto-collected working tree impact map and verification evidence.",
        "channel": "#engineering",
        "branch": branch,
        "ship_verdict": verdict,
        "human_ask": "Confirm high-risk files or approve direct push to main.",
        "files": files,
        "checks": checks,
    }


TWEAKIFY_SNIPPET = """
<!-- bravely-ship:tweakify-overlay -->
<style id="bs-tweakify-style">
  #bs-tweak-toggle{position:fixed;right:14px;bottom:14px;z-index:2147483640;padding:7px 12px;border-radius:999px;border:1px solid rgba(28,25,23,.18);background:#1c1917;color:#fafaf9;font:600 12px/1 -apple-system,BlinkMacSystemFont,sans-serif;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.22)}
  #bs-tweak-panel{position:fixed;right:14px;bottom:52px;z-index:2147483640;width:220px;padding:12px;border-radius:12px;border:1px solid rgba(28,25,23,.15);background:#fffdf9;color:#1c1917;font:12px/1.4 -apple-system,BlinkMacSystemFont,sans-serif;box-shadow:0 12px 32px rgba(0,0,0,.18);display:none;flex-direction:column;gap:10px}
  #bs-tweak-panel.open{display:flex}
  #bs-tweak-panel label{font-size:11px;font-weight:600;color:#6f685e;display:block;margin-bottom:4px}
  #bs-tweak-panel input[type=range]{width:100%}
  .bs-row{display:flex;gap:6px}
  .bs-chip{flex:1;padding:5px;border-radius:7px;border:1px solid rgba(28,25,23,.15);background:#f5f5f4;color:#1c1917;font-size:11px;cursor:pointer}
</style>
<button id="bs-tweak-toggle" type="button">Tweaks</button>
<aside id="bs-tweak-panel" aria-label="Injected Tweaks">
  <div><label>Zoom (<span id="bs-zoom-val">100%</span>)</label><input id="bs-zoom" type="range" min="85" max="120" value="100"></div>
  <div><label>Surface Filter</label><div class="bs-row">
    <button class="bs-chip" type="button" data-bs-filter="none">Default</button>
    <button class="bs-chip" type="button" data-bs-filter="sepia(0.14)">Warm</button>
    <button class="bs-chip" type="button" data-bs-filter="invert(0.92) hue-rotate(180deg)">Invert</button>
  </div></div>
</aside>
<script id="bs-tweakify-script">
(function(){
  var btn=document.getElementById('bs-tweak-toggle'),panel=document.getElementById('bs-tweak-panel');
  var zoom=document.getElementById('bs-zoom'),zval=document.getElementById('bs-zoom-val');
  btn.addEventListener('click',function(){panel.classList.toggle('open');});
  zoom.addEventListener('input',function(){document.documentElement.style.fontSize=zoom.value+'%';zval.textContent=zoom.value+'%';});
  panel.querySelectorAll('[data-bs-filter]').forEach(function(b){
    b.addEventListener('click',function(){document.body.style.filter=b.getAttribute('data-bs-filter');});
  });
})();
</script>
"""


def cmd_tweakify(input_path: Path, out_path: Path) -> dict[str, Any]:
    raw = input_path.read_text(encoding="utf-8")
    if "bravely-ship:tweakify-overlay" in raw:
        updated = raw
    elif "</body>" in raw:
        updated = raw.replace("</body>", TWEAKIFY_SNIPPET + "\n</body>", 1)
    else:
        updated = raw + "\n" + TWEAKIFY_SNIPPET
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(updated, encoding="utf-8")
    return {
        "mode": "tweakify",
        "status": "PASS",
        "input": str(input_path.resolve()),
        "out": str(out_path.resolve()),
        "bytes": len(updated.encode("utf-8")),
    }


def cmd_pack(input_path: Path, out_manifest: Path) -> dict[str, Any]:
    raw = input_path.read_text(encoding="utf-8")
    external_refs = re.findall(r"""(?:src|href)\s*=\s*["']https?://[^"']+["']""", raw, flags=re.I)
    css_imports = re.findall(r"""@import\s+url\(["']?https?://[^)]+\)""", raw, flags=re.I)
    has_csp = "Content-Security-Policy" in raw
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    issues: list[str] = []
    if external_refs or css_imports:
        issues.append("External network asset references detected; offline pack must be self-contained.")
    if not has_csp:
        issues.append("Missing Content-Security-Policy meta tag.")

    manifest = {
        "mode": "pack",
        "status": "PASS" if not issues else "FAIL",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "artifact_path": str(input_path.resolve()),
        "bytes": len(raw.encode("utf-8")),
        "sha256": digest,
        "has_csp": has_csp,
        "external_refs": external_refs + css_imports,
        "issues": issues,
    }
    out_manifest.parent.mkdir(parents=True, exist_ok=True)
    out_manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return manifest


def main() -> int:
    p = argparse.ArgumentParser(description="Generate or verify Claude-Design-style HTML Handoff Artifacts.")
    p.add_argument("--mode", required=True, choices=["diff", "options", "tweakify", "pack"])
    p.add_argument("--json", dest="json_path", help="Input JSON spec path (for diff/options)")
    p.add_argument("--from-git", action="store_true", help="Auto-collect diff spec from git status (for diff)")
    p.add_argument("--cwd", default=".", help="Git repo working dir (with --from-git)")
    p.add_argument("--evidence", help="Optional verify-evidence.json path (with --from-git)")
    p.add_argument("--input", dest="input_path", help="Input HTML path (for tweakify/pack)")
    p.add_argument("--out", required=True, help="Output HTML or pack manifest JSON path")
    args = p.parse_args()

    out_path = Path(args.out)

    if args.mode == "options":
        if not args.json_path:
            raise SystemExit("--json is required for --mode options")
        spec = json.loads(Path(args.json_path).read_text(encoding="utf-8"))
        out_html = render_options_html(spec)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(out_html, encoding="utf-8")
        print(json.dumps({"mode": "options", "status": "PASS", "out": str(out_path.resolve()), "bytes": len(out_html.encode("utf-8"))}, ensure_ascii=False, indent=2))
        return 0

    if args.mode == "diff":
        if args.json_path:
            spec = json.loads(Path(args.json_path).read_text(encoding="utf-8"))
        elif args.from_git:
            spec = collect_diff_from_git(args.cwd, args.evidence)
        else:
            raise SystemExit("Provide --json or --from-git for --mode diff")
        out_html = render_diff_html(spec)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(out_html, encoding="utf-8")
        print(json.dumps({"mode": "diff", "status": "PASS", "out": str(out_path.resolve()), "bytes": len(out_html.encode("utf-8"))}, ensure_ascii=False, indent=2))
        return 0

    if args.mode == "tweakify":
        if not args.input_path:
            raise SystemExit("--input is required for --mode tweakify")
        res = cmd_tweakify(Path(args.input_path), out_path)
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0

    if args.mode == "pack":
        if not args.input_path:
            raise SystemExit("--input is required for --mode pack")
        res = cmd_pack(Path(args.input_path), out_path)
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0 if res["status"] == "PASS" else 2

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
