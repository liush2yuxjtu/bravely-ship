function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/<\//g, "<\\/");
}

export interface HandoffArtifactInput {
  mode: "options" | "diff";
  title: string;
  subtitle?: string;
  recommendedId?: string;
  options?: Array<{
    id: string;
    label: string;
    risk?: "low" | "medium" | "high";
    summary: string;
    pros?: string[];
    cons?: string[];
  }>;
  files?: Array<{
    path: string;
    risk?: "low" | "medium" | "high";
    summary?: string;
  }>;
  checks?: Array<{ command: string; status: string }>;
  slug?: string;
  publish?: boolean;
}

/**
 * Render an editorial, big-visual, low-text, zero-developer-clutter Handoff HTML Artifact.
 * Strictly offline single-file HTML with CSP and zero external assets.
 */
export function renderVisualHandoffHtml(input: HandoffArtifactInput): string {
  const title = esc(input.title);
  const subtitle = esc(
    input.subtitle && !/tweaks/i.test(input.subtitle)
      ? input.subtitle
      : "Pick the clearest path forward at a glance.",
  );
  const specJson = safeJson({
    mode: input.mode,
    title: input.title,
    subtitle: input.subtitle ?? "",
    recommendedId: input.recommendedId ?? "",
    options: input.options ?? [],
    files: input.files ?? [],
    checks: input.checks ?? [],
  });

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${title}</title>
<style>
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
  body {
    background: var(--bg);
    color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Segoe UI", sans-serif;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
    padding: 28px 20px 44px;
  }
  .shell {
    max-width: 920px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 22px;
  }
  .hero-head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }
  .hero-title {
    font-size: 28px;
    font-weight: 800;
    letter-spacing: -0.025em;
    line-height: 1.15;
  }
  .hero-sub {
    margin-top: 6px;
    font-size: 15px;
    color: var(--muted);
    max-width: 60ch;
  }
  .cta {
    appearance: none;
    border: none;
    background: var(--brand);
    color: var(--brand-fg);
    border-radius: 999px;
    padding: 11px 22px;
    font-size: 14px;
    font-weight: 700;
    cursor: pointer;
    transition: transform 0.15s ease, opacity 0.15s ease;
  }
  .cta:hover { opacity: 0.92; transform: translateY(-1px); }
  .hero-visual {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 22px;
    padding: 24px 28px;
    box-shadow: var(--shadow);
  }
  .hero-svg-wrap {
    width: 100%;
    border-radius: 16px;
    background: var(--surface-soft);
    border: 1px solid var(--line);
    padding: 18px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .hero-svg-wrap svg {
    width: 100%;
    max-width: 780px;
    height: auto;
    display: block;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 16px;
  }
  .opt-card {
    background: var(--surface);
    border: 2px solid var(--line);
    border-radius: 20px;
    padding: 22px;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 14px;
    transition: border-color 0.18s ease, transform 0.18s ease, box-shadow 0.18s ease;
  }
  .opt-card:hover { transform: translateY(-2px); box-shadow: var(--shadow); }
  .opt-card.active { border-color: var(--ok); box-shadow: var(--shadow); }
  .opt-card.active.risk-medium { border-color: var(--warn); }
  .opt-card.active.risk-high { border-color: var(--bad); }
  .card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    padding: 4px 11px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 700;
  }
  .pill.low { background: var(--ok-bg); color: var(--ok); }
  .pill.medium { background: var(--warn-bg); color: var(--warn); }
  .pill.high { background: var(--bad-bg); color: var(--bad); }
  .pill.rec { background: var(--brand); color: var(--brand-fg); }
  .opt-label {
    font-size: 19px;
    font-weight: 800;
    letter-spacing: -0.015em;
    line-height: 1.25;
  }
  .opt-summary {
    font-size: 14px;
    color: var(--muted);
    line-height: 1.5;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
    margin-top: auto;
  }
  .chip {
    font-size: 12.5px;
    font-weight: 600;
    padding: 5px 10px;
    border-radius: 10px;
    line-height: 1.3;
  }
  .chip.pro { background: var(--ok-bg); color: var(--ok); }
  .chip.con { background: var(--warn-bg); color: var(--warn); }
  .tile-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 14px;
    margin-bottom: 16px;
  }
  @media (max-width: 600px) { .tile-grid { grid-template-columns: 1fr; } }
  .tile {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 18px;
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .tile-num {
    font-size: 38px;
    font-weight: 800;
    line-height: 1;
    letter-spacing: -0.03em;
  }
  .tile-label { font-size: 13px; font-weight: 700; color: var(--muted); }
  .area-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 12px;
  }
  .area-card {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 16px;
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .area-title { font-size: 15px; font-weight: 750; }
  .toast {
    text-align: right;
    font-size: 13px;
    font-weight: 700;
    color: var(--ok);
    min-height: 18px;
  }
</style>
</head>
<body>
<div class="shell" id="app">
  <header class="hero-head">
    <div>
      <h1 class="hero-title">${title}</h1>
      <p class="hero-sub">${subtitle}</p>
    </div>
    <button class="cta" id="confirmBtn" type="button">Confirm Direction</button>
  </header>

  <section class="hero-visual">
    <div class="hero-svg-wrap" id="heroSvg"></div>
  </section>

  <section id="content"></section>
  <div class="toast" id="toast"></div>
</div>

<script>
(function(){
  const S = ${specJson};
  const heroSvg = document.getElementById('heroSvg');
  const content = document.getElementById('content');
  const confirmBtn = document.getElementById('confirmBtn');
  const toast = document.getElementById('toast');

  function esc(v){
    return String(v == null ? '' : v)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }
  function clip(v, n){
    const s = String(v || '').trim();
    return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
  }
  function riskMeta(r){
    const k = String(r || 'low').toLowerCase();
    if (k === 'high') return { key: 'high', label: 'High Risk', score: 28, color: 'var(--bad)' };
    if (k === 'medium') return { key: 'medium', label: 'Needs Care', score: 62, color: 'var(--warn)' };
    return { key: 'low', label: 'Safe Path', score: 92, color: 'var(--ok)' };
  }
  function ringSvg(risk){
    const m = riskMeta(risk);
    const circ = 2 * Math.PI * 20;
    const dash = ((m.score / 100) * circ).toFixed(1);
    return '<svg width="52" height="52" viewBox="0 0 52 52" aria-hidden="true">'
      + '<circle cx="26" cy="26" r="20" fill="none" stroke="var(--line)" stroke-width="5"/>'
      + '<circle cx="26" cy="26" r="20" fill="none" stroke="' + m.color + '" stroke-width="5" stroke-linecap="round"'
      + ' stroke-dasharray="' + dash + ' ' + circ.toFixed(1) + '" transform="rotate(-90 26 26)"/>'
      + '<text x="26" y="30" text-anchor="middle" font-size="12" font-weight="800" fill="var(--ink)">' + m.score + '</text>'
      + '</svg>';
  }
  function clipUnits(v, maxUnits){
    const s = String(v || '').trim();
    let u = 0, out = '';
    for (const ch of s) {
      const w = ch.charCodeAt(0) > 255 ? 2 : 1;
      if (u + w > maxUnits) return out.trimEnd() + '…';
      u += w;
      out += ch;
    }
    return out;
  }
  function heroFlowSvg(opt){
    const m = riskMeta(opt.risk);
    const title = clipUnits(opt.label || 'Selected Plan', 22);
    const pro = clipUnits((opt.pros && opt.pros[0]) || 'Moves forward cleanly', 24);
    const con = clipUnits((opt.cons && opt.cons[0]) || 'Low blast radius', 24);
    return '<svg viewBox="0 0 760 190" role="img" aria-label="Visual decision flow">'
      + '<defs>'
      + '<marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
      + '<path d="M 0 1 L 10 5 L 0 9 z" fill="' + m.color + '"/>'
      + '</marker>'
      + '</defs>'
      + '<rect x="14" y="42" width="176" height="106" rx="20" fill="var(--surface)" stroke="var(--line)" stroke-width="1.5"/>'
      + '<circle cx="48" cy="78" r="14" fill="var(--ok-bg)"/>'
      + '<text x="48" y="83" text-anchor="middle" font-size="14" font-weight="800" fill="var(--ok)">1</text>'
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
      + '<text x="596" y="132" font-size="12.5" fill="var(--muted)">' + (m.key === 'high' ? 'Needs full sign-off' : 'Fast rollback') + '</text>'
      + '</svg>';
  }
  function heroDiffSvg(low, med, high){
    const total = Math.max(1, low + med + high);
    const wLow = Math.round((low / total) * 620);
    const wMed = Math.round((med / total) * 620);
    const wHigh = Math.max(0, 620 - wLow - wMed);
    const statusText = high > 0 ? 'Protected area needs sign-off' : med > 0 ? 'Quick visual check recommended' : 'All areas clear to ship';
    const statusColor = high > 0 ? 'var(--bad)' : med > 0 ? 'var(--warn)' : 'var(--ok)';
    return '<svg viewBox="0 0 760 150" role="img" aria-label="Change impact visual">'
      + '<text x="70" y="42" font-size="18" font-weight="800" fill="' + statusColor + '">' + statusText + '</text>'
      + '<rect x="70" y="64" width="620" height="32" rx="16" fill="var(--line)"/>'
      + (wLow > 0 ? '<rect x="70" y="64" width="' + wLow + '" height="32" rx="16" fill="var(--ok)"/>' : '')
      + (wMed > 0 ? '<rect x="' + (70 + wLow) + '" y="64" width="' + wMed + '" height="32" rx="10" fill="var(--warn)"/>' : '')
      + (wHigh > 0 ? '<rect x="' + (70 + wLow + wMed) + '" y="64" width="' + wHigh + '" height="32" rx="16" fill="var(--bad)"/>' : '')
      + '<circle cx="80" cy="122" r="6" fill="var(--ok)"/><text x="94" y="126" font-size="13" font-weight="700" fill="var(--ink)">Safe (' + low + ')</text>'
      + '<circle cx="230" cy="122" r="6" fill="var(--warn)"/><text x="244" y="126" font-size="13" font-weight="700" fill="var(--ink)">Needs Review (' + med + ')</text>'
      + '<circle cx="430" cy="122" r="6" fill="var(--bad)"/><text x="444" y="126" font-size="13" font-weight="700" fill="var(--ink)">Protected (' + high + ')</text>'
      + '</svg>';
  }
  function friendlyArea(path){
    const parts = String(path || 'Update').split('/').filter(Boolean);
    const name = (parts[parts.length - 1] || 'Change').replace(/\.[^.]+$/, '');
    const group = parts.length > 1 ? parts[parts.length - 2] : '';
    return group ? (group + ' / ' + name) : name;
  }

  let selected = 0;
  if (S.mode === 'options' && Array.isArray(S.options) && S.options.length) {
    const recIdx = S.options.findIndex(o => o.id === S.recommendedId);
    selected = recIdx >= 0 ? recIdx : 0;
  }

  function render(){
    if (S.mode === 'options' && Array.isArray(S.options) && S.options.length) {
      const current = S.options[selected] || S.options[0];
      heroSvg.innerHTML = heroFlowSvg(current);
      confirmBtn.textContent = 'Choose: ' + clip(current.label, 24);
      content.innerHTML = '<div class="cards">' + S.options.map((o, i) => {
        const m = riskMeta(o.risk);
        const isRec = S.recommendedId && o.id === S.recommendedId;
        const pros = (o.pros || []).slice(0, 2).map(x => '<span class="chip pro">+ ' + esc(clip(x, 38)) + '</span>').join('');
        const cons = (o.cons || []).slice(0, 1).map(x => '<span class="chip con">− ' + esc(clip(x, 38)) + '</span>').join('');
        return '<article class="opt-card risk-' + m.key + (i === selected ? ' active' : '') + '" data-idx="' + i + '">'
          + '<div class="card-top">'
          + '<div style="display:flex;gap:6px;flex-wrap:wrap;">'
          + (isRec ? '<span class="pill rec">Recommended</span>' : '')
          + '<span class="pill ' + m.key + '">' + esc(m.label) + '</span>'
          + '</div>'
          + ringSvg(o.risk)
          + '</div>'
          + '<div class="opt-label">' + esc(o.label) + '</div>'
          + '<div class="opt-summary">' + esc(clip(o.summary, 110)) + '</div>'
          + '<div class="chips">' + pros + cons + '</div>'
          + '</article>';
      }).join('') + '</div>';
      content.querySelectorAll('.opt-card').forEach(el => {
        el.addEventListener('click', () => {
          selected = Number(el.getAttribute('data-idx')) || 0;
          render();
        });
      });
    } else {
      const files = Array.isArray(S.files) ? S.files : [];
      const low = files.filter(f => (f.risk || 'low') === 'low').length;
      const med = files.filter(f => f.risk === 'medium').length;
      const high = files.filter(f => f.risk === 'high').length;
      heroSvg.innerHTML = heroDiffSvg(low, med, high);
      confirmBtn.textContent = high > 0 ? 'Request Sign-off' : 'Approve & Continue';
      content.innerHTML = '<div class="tile-grid">'
        + '<div class="tile"><div class="tile-num" style="color:var(--ok)">' + low + '</div><div class="tile-label">Safe Changes</div></div>'
        + '<div class="tile"><div class="tile-num" style="color:var(--warn)">' + med + '</div><div class="tile-label">Needs Visual Check</div></div>'
        + '<div class="tile"><div class="tile-num" style="color:var(--bad)">' + high + '</div><div class="tile-label">Protected Areas</div></div>'
        + '</div>'
        + '<div class="area-grid">' + files.map(f => {
          const m = riskMeta(f.risk);
          return '<div class="area-card">'
            + '<span class="pill ' + m.key + '" style="width:fit-content;">' + esc(m.label) + '</span>'
            + '<div class="area-title">' + esc(friendlyArea(f.path)) + '</div>'
            + '<div class="opt-summary">' + esc(clip(f.summary || 'Updated area', 84)) + '</div>'
            + '</div>';
        }).join('') + '</div>';
    }
  }

  confirmBtn.addEventListener('click', () => {
    const text = S.mode === 'options' && S.options[selected]
      ? 'Approved direction: ' + S.options[selected].label
      : 'Reviewed: ' + S.title;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        toast.textContent = 'Saved choice to clipboard.';
      }).catch(() => {
        toast.textContent = text;
      });
    } else {
      toast.textContent = text;
    }
  });

  render();
})();
</script>
</body>
</html>`;
}
