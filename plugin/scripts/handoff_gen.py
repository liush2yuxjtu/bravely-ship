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
    --bg: #f6f4ef;
    --surface: #ffffff;
    --surface-soft: #faf9f6;
    --ink: #181715;
    --muted: #6b665e;
    --line: rgba(24, 23, 21, 0.10);
    --ok: #15803d;
    --ok-bg: rgba(21, 128, 61, 0.10);
    --warn: #b45309;
    --warn-bg: rgba(180, 83, 9, 0.11);
    --bad: #be123c;
    --bad-bg: rgba(190, 18, 60, 0.10);
    --brand: #181715;
    --brand-fg: #ffffff;
    --shadow: 0 10px 30px rgba(24, 23, 21, 0.06);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #121211;
      --surface: #1b1a18;
      --surface-soft: #22201d;
      --ink: #f5f3ee;
      --muted: #a39d94;
      --line: rgba(245, 243, 238, 0.11);
      --ok: #4ade80;
      --ok-bg: rgba(74, 222, 128, 0.14);
      --warn: #fbbf24;
      --warn-bg: rgba(251, 191, 36, 0.15);
      --bad: #fb7185;
      --bad-bg: rgba(251, 113, 133, 0.15);
      --brand: #f5f3ee;
      --brand-fg: #121211;
      --shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
    }
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    background: var(--bg);
    color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Segoe UI", sans-serif;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
  }
  body { padding: 28px 20px 44px; }
  .shell { max-width: 920px; margin: 0 auto; display: flex; flex-direction: column; gap: 22px; }
  .hero-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
  .hero-title { font-size: 28px; font-weight: 800; letter-spacing: -0.025em; line-height: 1.15; }
  .hero-sub { margin-top: 6px; font-size: 15px; color: var(--muted); max-width: 60ch; }
  .cta {
    appearance: none; border: none; background: var(--brand); color: var(--brand-fg);
    border-radius: 999px; padding: 11px 22px; font-size: 14px; font-weight: 700; cursor: pointer;
  }
  .cta:hover { opacity: 0.92; }
  .hero-visual {
    background: var(--surface); border: 1px solid var(--line); border-radius: 22px;
    padding: 24px 28px; box-shadow: var(--shadow);
  }
  .hero-svg-wrap {
    width: 100%; border-radius: 16px; background: var(--surface-soft); border: 1px solid var(--line);
    padding: 18px; display: flex; align-items: center; justify-content: center;
  }
  .hero-svg-wrap svg { width: 100%; max-width: 780px; height: auto; display: block; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
  .opt-card {
    background: var(--surface); border: 2px solid var(--line); border-radius: 20px; padding: 22px;
    cursor: pointer; display: flex; flex-direction: column; gap: 14px;
    transition: border-color 0.18s ease, transform 0.18s ease, box-shadow 0.18s ease;
  }
  .opt-card:hover { transform: translateY(-2px); box-shadow: var(--shadow); }
  .opt-card.active { border-color: var(--ok); box-shadow: var(--shadow); }
  .opt-card.active.risk-medium { border-color: var(--warn); }
  .opt-card.active.risk-high { border-color: var(--bad); }
  .card-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .pill { display: inline-flex; align-items: center; padding: 4px 11px; border-radius: 999px; font-size: 12px; font-weight: 700; }
  .pill.low { background: var(--ok-bg); color: var(--ok); }
  .pill.medium { background: var(--warn-bg); color: var(--warn); }
  .pill.high { background: var(--bad-bg); color: var(--bad); }
  .pill.rec { background: var(--brand); color: var(--brand-fg); }
  .opt-label { font-size: 19px; font-weight: 800; letter-spacing: -0.015em; line-height: 1.25; }
  .opt-summary { font-size: 14px; color: var(--muted); line-height: 1.5; }
  .chips { display: flex; flex-wrap: wrap; gap: 7px; margin-top: auto; }
  .chip { font-size: 12.5px; font-weight: 600; padding: 5px 10px; border-radius: 10px; line-height: 1.3; }
  .chip.pro { background: var(--ok-bg); color: var(--ok); }
  .chip.con { background: var(--warn-bg); color: var(--warn); }
  .tile-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; margin-bottom: 16px; }
  @media (max-width: 600px) { .tile-grid { grid-template-columns: 1fr; } }
  .tile { background: var(--surface); border: 1px solid var(--line); border-radius: 18px; padding: 20px; display: flex; flex-direction: column; gap: 6px; }
  .tile-num { font-size: 38px; font-weight: 800; line-height: 1; letter-spacing: -0.03em; }
  .tile-label { font-size: 13px; font-weight: 700; color: var(--muted); }
  .area-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }
  .area-card { background: var(--surface); border: 1px solid var(--line); border-radius: 16px; padding: 16px 18px; display: flex; flex-direction: column; gap: 6px; }
  .area-title { font-size: 15px; font-weight: 750; }
  .toast { text-align: right; font-size: 13px; font-weight: 700; color: var(--ok); min-height: 18px; }
  .copy-fallback { display: none; flex-direction: column; gap: 6px; padding: 12px; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; }
  .copy-fallback.show { display: flex; }
  .copy-fallback textarea { width: 100%; min-height: 68px; border: 1px solid var(--line); border-radius: 8px; padding: 8px; background: var(--surface-soft); color: var(--ink); font-size: 13px; }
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
        if (toastEl) toastEl.textContent = 'Choice copied.';
        if (fallbackWrap) fallbackWrap.classList.remove('show');
      }).catch(function() {
        showFallback('Press Cmd/Ctrl+C to copy.');
      });
    } else {
      showFallback('Press Cmd/Ctrl+C to copy.');
    }
  }
"""


def safe_json_for_script(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False).replace("</", "<\\/")


def render_options_html(spec: dict[str, Any]) -> str:
    title = html.escape(str(spec.get("title", "Decision Brief")))
    raw_sub = str(spec.get("subtitle", ""))
    subtitle = html.escape("Pick the clearest path forward at a glance." if (not raw_sub or "tweaks" in raw_sub.lower()) else raw_sub)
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
<div class="shell">
  <header class="hero-head">
    <div>
      <h1 class="hero-title">{title}</h1>
      <p class="hero-sub">{subtitle}</p>
    </div>
    <button class="cta" id="copyBriefBtn" type="button">Confirm Direction</button>
  </header>
  <section class="hero-visual">
    <div class="hero-svg-wrap" id="heroSvg"></div>
  </section>
  <section id="stage"></section>
  <div class="toast" id="toast"></div>
  <div class="copy-fallback" id="copyFallback">
    <textarea id="copyFallbackArea" readonly></textarea>
  </div>
</div>

<script>
(function() {{
  const SPEC = {data_js};
  const options = Array.isArray(SPEC.options) && SPEC.options.length ? SPEC.options : [{{
    id: 'A', label: 'Option A', summary: 'Primary direction.', pros: [], cons: [], risk: 'low'
  }}];
  let selectedIdx = Math.max(0, options.findIndex(o => o.id === SPEC.recommended_id));
  if (selectedIdx < 0) selectedIdx = 0;

  const heroSvg = document.getElementById('heroSvg');
  const stage = document.getElementById('stage');
  const confirmBtn = document.getElementById('copyBriefBtn');
  const toast = document.getElementById('toast');
  const copyFallback = document.getElementById('copyFallback');
  const copyFallbackArea = document.getElementById('copyFallbackArea');
  {COPY_HELPER_JS}

  function esc(s) {{
    return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }}
  function clip(v, n) {{
    const s = String(v || '').trim();
    return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
  }}
  function riskMeta(r) {{
    const k = String(r || 'low').toLowerCase();
    if (k === 'high') return {{ key: 'high', label: 'High Risk', score: 28, color: 'var(--bad)' }};
    if (k === 'medium') return {{ key: 'medium', label: 'Needs Care', score: 62, color: 'var(--warn)' }};
    return {{ key: 'low', label: 'Safe Path', score: 92, color: 'var(--ok)' }};
  }}
  function ringSvg(risk) {{
    const m = riskMeta(risk);
    const circ = 2 * Math.PI * 20;
    const dash = ((m.score / 100) * circ).toFixed(1);
    return '<svg width="52" height="52" viewBox="0 0 52 52" aria-hidden="true">'
      + '<circle cx="26" cy="26" r="20" fill="none" stroke="var(--line)" stroke-width="5"/>'
      + '<circle cx="26" cy="26" r="20" fill="none" stroke="' + m.color + '" stroke-width="5" stroke-linecap="round"'
      + ' stroke-dasharray="' + dash + ' ' + circ.toFixed(1) + '" transform="rotate(-90 26 26)"/>'
      + '<text x="26" y="30" text-anchor="middle" font-size="12" font-weight="800" fill="var(--ink)">' + m.score + '</text></svg>';
  }}
  function clipUnits(v, maxUnits) {{
    const s = String(v || '').trim();
    let u = 0, out = '';
    for (const ch of s) {{
      const w = ch.charCodeAt(0) > 255 ? 2 : 1;
      if (u + w > maxUnits) return out.trimEnd() + '…';
      u += w;
      out += ch;
    }}
    return out;
  }}
  function heroFlowSvg(opt) {{
    const m = riskMeta(opt.risk);
    const title = clipUnits(opt.label || opt.id, 22);
    const pro = clipUnits((opt.pros && opt.pros[0]) || 'Moves forward cleanly', 24);
    const con = clipUnits((opt.cons && opt.cons[0]) || 'Low blast radius', 24);
    return '<svg viewBox="0 0 760 190" role="img" aria-label="Visual decision flow">'
      + '<defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
      + '<path d="M 0 1 L 10 5 L 0 9 z" fill="' + m.color + '"/></marker></defs>'
      + '<rect x="14" y="42" width="176" height="106" rx="20" fill="var(--surface)" stroke="var(--line)" stroke-width="1.5"/>'
      + '<circle cx="48" cy="78" r="14" fill="var(--ok-bg)"/><text x="48" y="83" text-anchor="middle" font-size="14" font-weight="800" fill="var(--ok)">1</text>'
      + '<text x="72" y="83" font-size="14" font-weight="800" fill="var(--ink)">Today</text>'
      + '<text x="32" y="114" font-size="12.5" fill="var(--muted)">Choose visually</text>'
      + '<text x="32" y="132" font-size="12.5" fill="var(--muted)">without clutter</text>'
      + '<path d="M 196 95 L 248 95" fill="none" stroke="' + m.color + '" stroke-width="3" marker-end="url(#arr)"/>'
      + '<rect x="256" y="24" width="256" height="142" rx="22" fill="var(--surface)" stroke="' + m.color + '" stroke-width="2.5"/>'
      + '<rect x="276" y="42" width="94" height="24" rx="12" fill="' + (m.key === 'high' ? 'var(--bad-bg)' : m.key === 'medium' ? 'var(--warn-bg)' : 'var(--ok-bg)') + '"/>'
      + '<text x="323" y="58" text-anchor="middle" font-size="11.5" font-weight="800" fill="' + m.color + '">' + esc(m.label) + '</text>'
      + '<text x="276" y="94" font-size="14.5" font-weight="800" fill="var(--ink)">' + esc(title) + '</text>'
      + '<text x="276" y="122" font-size="12" fill="var(--ok)">+ ' + esc(pro) + '</text>'
      + '<text x="276" y="144" font-size="12" fill="var(--warn)">− ' + esc(con) + '</text>'
      + '<path d="M 518 95 L 570 95" fill="none" stroke="' + m.color + '" stroke-width="3" marker-end="url(#arr)"/>'
      + '<rect x="578" y="42" width="168" height="106" rx="20" fill="var(--surface)" stroke="var(--line)" stroke-width="1.5"/>'
      + '<circle cx="612" cy="78" r="14" fill="' + (m.key === 'high' ? 'var(--bad-bg)' : 'var(--ok-bg)') + '"/>'
      + '<text x="612" y="83" text-anchor="middle" font-size="14" font-weight="800" fill="' + (m.key === 'high' ? 'var(--bad)' : 'var(--ok)') + '">' + (m.key === 'high' ? '!' : '✓') + '</text>'
      + '<text x="636" y="83" font-size="14" font-weight="800" fill="var(--ink)">Outcome</text>'
      + '<text x="596" y="114" font-size="12.5" fill="var(--muted)">' + (m.key === 'high' ? 'Higher blast radius' : m.key === 'medium' ? 'Staged rollout' : 'Clean safe release') + '</text>'
      + '<text x="596" y="132" font-size="12.5" fill="var(--muted)">' + (m.key === 'high' ? 'Full sign-off needed' : 'Fast rollback') + '</text></svg>';
  }}
  function render() {{
    const current = options[selectedIdx] || options[0];
    heroSvg.innerHTML = heroFlowSvg(current);
    confirmBtn.textContent = 'Choose: ' + clip(current.label || current.id, 22);
    stage.innerHTML = '<div class="cards">' + options.map((o, i) => {{
      const m = riskMeta(o.risk);
      const isRec = SPEC.recommended_id && o.id === SPEC.recommended_id;
      const pros = (o.pros || []).slice(0, 2).map(x => '<span class="chip pro">+ ' + esc(clip(x, 36)) + '</span>').join('');
      const cons = (o.cons || []).slice(0, 1).map(x => '<span class="chip con">− ' + esc(clip(x, 36)) + '</span>').join('');
      return '<article class="opt-card risk-' + m.key + (i === selectedIdx ? ' active' : '') + '" data-idx="' + i + '">'
        + '<div class="card-top"><div style="display:flex;gap:6px;flex-wrap:wrap;">'
        + (isRec ? '<span class="pill rec">Recommended</span>' : '')
        + '<span class="pill ' + m.key + '">' + esc(m.label) + '</span></div>' + ringSvg(o.risk) + '</div>'
        + '<div class="opt-label">' + esc(o.label || o.id) + '</div>'
        + '<div class="opt-summary">' + esc(clip(o.summary || '', 110)) + '</div>'
        + '<div class="chips">' + pros + cons + '</div></article>';
    }}).join('') + '</div>';
    stage.querySelectorAll('.opt-card').forEach(el => {{
      el.addEventListener('click', () => {{ selectedIdx = Number(el.getAttribute('data-idx')) || 0; render(); }});
    }});
  }}
  confirmBtn.addEventListener('click', () => {{
    const opt = options[selectedIdx];
    copyTextSafely('Approved direction: ' + (opt.label || opt.id), toast, copyFallback, copyFallbackArea);
  }});
  render();
}})();
</script>
</body>
</html>
"""


def render_diff_html(spec: dict[str, Any]) -> str:
    title = html.escape(str(spec.get("title", "Impact Overview")))
    subtitle = html.escape(str(spec.get("subtitle", "Visual summary of what changed and what needs eyes.")))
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
<div class="shell">
  <header class="hero-head">
    <div>
      <h1 class="hero-title">{title}</h1>
      <p class="hero-sub">{subtitle}</p>
    </div>
    <button class="cta" id="copySummaryBtn" type="button">Approve &amp; Continue</button>
  </header>
  <section class="hero-visual">
    <div class="hero-svg-wrap" id="heroSvg"></div>
  </section>
  <section id="stage"></section>
  <div class="toast" id="toast"></div>
  <div class="copy-fallback" id="copyFallback">
    <textarea id="copyFallbackArea" readonly></textarea>
  </div>
</div>

<script>
(function() {{
  const SPEC = {data_js};
  const heroSvg = document.getElementById('heroSvg');
  const stage = document.getElementById('stage');
  const confirmBtn = document.getElementById('copySummaryBtn');
  const toast = document.getElementById('toast');
  const copyFallback = document.getElementById('copyFallback');
  const copyFallbackArea = document.getElementById('copyFallbackArea');
  {COPY_HELPER_JS}

  function esc(s) {{
    return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }}
  function clip(v, n) {{
    const s = String(v || '').trim();
    return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
  }}
  function riskMeta(r) {{
    const k = String(r || 'low').toLowerCase();
    if (k === 'high') return {{ key: 'high', label: 'Protected' }};
    if (k === 'medium') return {{ key: 'medium', label: 'Needs Review' }};
    return {{ key: 'low', label: 'Safe' }};
  }}
  function friendlyArea(path) {{
    const parts = String(path || 'Update').split('/').filter(Boolean);
    const name = (parts[parts.length - 1] || 'Change').replace(/\.[^.]+$/, '');
    const group = parts.length > 1 ? parts[parts.length - 2] : '';
    return group ? (group + ' / ' + name) : name;
  }}

  const files = Array.isArray(SPEC.files) ? SPEC.files : [];
  const low = files.filter(f => (f.risk || 'low').toLowerCase() === 'low').length;
  const med = files.filter(f => (f.risk || '').toLowerCase() === 'medium').length;
  const high = files.filter(f => (f.risk || '').toLowerCase() === 'high').length;
  const total = Math.max(1, low + med + high);
  const wLow = Math.round((low / total) * 620);
  const wMed = Math.round((med / total) * 620);
  const wHigh = Math.max(0, 620 - wLow - wMed);
  const statusText = high > 0 ? 'Protected area needs sign-off' : med > 0 ? 'Quick visual check recommended' : 'All areas clear to ship';
  const statusColor = high > 0 ? 'var(--bad)' : med > 0 ? 'var(--warn)' : 'var(--ok)';

  heroSvg.innerHTML = '<svg viewBox="0 0 760 150" role="img" aria-label="Change impact visual">'
    + '<text x="70" y="42" font-size="18" font-weight="800" fill="' + statusColor + '">' + statusText + '</text>'
    + '<rect x="70" y="64" width="620" height="32" rx="16" fill="var(--line)"/>'
    + (wLow > 0 ? '<rect x="70" y="64" width="' + wLow + '" height="32" rx="16" fill="var(--ok)"/>' : '')
    + (wMed > 0 ? '<rect x="' + (70 + wLow) + '" y="64" width="' + wMed + '" height="32" rx="10" fill="var(--warn)"/>' : '')
    + (wHigh > 0 ? '<rect x="' + (70 + wLow + wMed) + '" y="64" width="' + wHigh + '" height="32" rx="16" fill="var(--bad)"/>' : '')
    + '<circle cx="80" cy="122" r="6" fill="var(--ok)"/><text x="94" y="126" font-size="13" font-weight="700" fill="var(--ink)">Safe (' + low + ')</text>'
    + '<circle cx="230" cy="122" r="6" fill="var(--warn)"/><text x="244" y="126" font-size="13" font-weight="700" fill="var(--ink)">Needs Review (' + med + ')</text>'
    + '<circle cx="430" cy="122" r="6" fill="var(--bad)"/><text x="444" y="126" font-size="13" font-weight="700" fill="var(--ink)">Protected (' + high + ')</text></svg>';

  confirmBtn.textContent = high > 0 ? 'Request Sign-off' : 'Approve & Continue';
  stage.innerHTML = '<div class="tile-grid">'
    + '<div class="tile"><div class="tile-num" style="color:var(--ok)">' + low + '</div><div class="tile-label">Safe Changes</div></div>'
    + '<div class="tile"><div class="tile-num" style="color:var(--warn)">' + med + '</div><div class="tile-label">Needs Visual Check</div></div>'
    + '<div class="tile"><div class="tile-num" style="color:var(--bad)">' + high + '</div><div class="tile-label">Protected Areas</div></div></div>'
    + '<div class="area-grid">' + files.map(f => {{
      const m = riskMeta(f.risk);
      return '<div class="area-card"><span class="pill ' + m.key + '" style="width:fit-content;">' + esc(m.label) + '</span>'
        + '<div class="area-title">' + esc(friendlyArea(f.path)) + '</div>'
        + '<div class="opt-summary">' + esc(clip(f.summary || 'Updated area', 84)) + '</div></div>';
    }}).join('') + '</div>';

  confirmBtn.addEventListener('click', () => {{
    copyTextSafely('Reviewed: ' + (SPEC.title || 'Impact Overview'), toast, copyFallback, copyFallbackArea);
  }});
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
