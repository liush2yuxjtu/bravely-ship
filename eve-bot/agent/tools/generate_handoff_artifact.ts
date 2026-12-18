import { defineTool } from "eve/tools";
import { z } from "zod";
import { publishArtifactToGitHubPages } from "../lib/github-client.js";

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

export default defineTool({
  description:
    "Generate a self-contained offline single-file HTML Artifact (main canvas + hideable Tweaks sidebar) for human Ask, Show, Review, or option trade-offs.",
  inputSchema: z.object({
    mode: z.enum(["options", "diff"]).describe("Artifact playbook mode."),
    title: z.string().min(1),
    subtitle: z.string().default("Review visually via Tweaks sidebar instead of reading raw diffs."),
    recommendedId: z.string().optional(),
    options: z
      .array(
        z.object({
          id: z.string(),
          label: z.string(),
          risk: z.enum(["low", "medium", "high"]).default("low"),
          summary: z.string(),
          pros: z.array(z.string()).default([]),
          cons: z.array(z.string()).default([]),
        }),
      )
      .optional(),
    files: z
      .array(
        z.object({
          path: z.string(),
          risk: z.enum(["low", "medium", "high"]).default("low"),
          summary: z.string().default(""),
        }),
      )
      .optional(),
    checks: z
      .array(z.object({ command: z.string(), status: z.string() }))
      .optional(),
    slug: z
      .string()
      .optional()
      .describe("Optional stable URL slug for GitHub Pages (re-publishing updates the same URL)."),
    publish: z
      .boolean()
      .default(true)
      .describe("Publish the generated HTML Artifact to GitHub Pages and return its live URL."),
  }),
  async execute(input) {
    const { createHash } = await import("node:crypto");
    const specJson = safeJson(input);
    const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${esc(input.title)}</title>
<style>
  :root{color-scheme:light dark;--fg:#1c1917;--muted:#78716c;--card:#fff;--sec:#f5f5f4;--line:rgba(28,25,23,.12);--pri:#c96442;--pri-fg:#fff}
  @media(prefers-color-scheme:dark){:root{--fg:#f5f5f4;--muted:#a8a29e;--card:#191817;--sec:#242220;--line:rgba(255,255,255,.1);--pri:#e07a5f;--pri-fg:#141210}}
  [data-pal="paper"]{--bg:#f6f3ec;--surf:#fffdf9;--ink:#24211c}
  [data-pal="swiss"]{--bg:#fff;--surf:#f7f7f8;--ink:#111113}
  [data-pal="obsidian"]{--bg:#141312;--surf:#1e1c1a;--ink:#f5f3ee}
  *{box-sizing:border-box}body{margin:0;font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:var(--fg)}
  .wrap{display:grid;grid-template-columns:minmax(0,1fr) 220px;gap:14px;padding:12px}.wrap.hide{grid-template-columns:1fr}.wrap.hide aside{display:none}
  main,aside{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px}
  .stage{background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:10px;padding:14px;margin-top:10px}
  .btn{border:1px solid var(--line);background:var(--sec);color:var(--fg);border-radius:8px;padding:5px 10px;cursor:pointer;font-size:12px}
  .btn.p{background:var(--pri);color:var(--pri-fg);border-color:transparent}
  .seg{display:flex;gap:4px;flex-wrap:wrap;margin-top:6px}
  .card{background:var(--surf);border:1px solid var(--line);border-radius:8px;padding:10px;margin-top:8px}
</style>
</head>
<body>
<div class="wrap" id="w" data-pal="paper">
  <main>
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
      <div><strong>${esc(input.title)}</strong><div style="color:var(--muted);font-size:12px">${esc(input.subtitle)}</div></div>
      <button class="btn" id="tog" type="button">Hide Tweaks</button>
    </div>
    <div class="stage" id="stage"></div>
  </main>
  <aside>
    <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase">Tweaks</div>
    <div id="ctrl" class="seg"></div>
    <div class="seg">
      <button class="btn" data-pal="paper" type="button">Paper</button>
      <button class="btn" data-pal="swiss" type="button">Swiss</button>
      <button class="btn" data-pal="obsidian" type="button">Dark</button>
    </div>
  </aside>
</div>
<script>
(function(){
  const S=${specJson};
  const stage=document.getElementById('stage'),ctrl=document.getElementById('ctrl'),w=document.getElementById('w');
  let sel=0;
  function render(){
    if(S.mode==='options' && Array.isArray(S.options) && S.options.length){
      const o=S.options[sel]||S.options[0];
      stage.innerHTML='<h2 style="margin:0 0 6px">'+o.label+' ('+o.risk+')</h2><p style="margin:0">'+o.summary+'</p>'
        +'<div class="card"><strong>Pros</strong><ul>'+o.pros.map(x=>'<li>'+x+'</li>').join('')+'</ul></div>'
        +'<div class="card"><strong>Cons</strong><ul>'+o.cons.map(x=>'<li>'+x+'</li>').join('')+'</ul></div>';
    } else {
      const files=S.files||[],checks=S.checks||[];
      stage.innerHTML='<div class="card"><strong>Changed Files ('+files.length+')</strong>'+files.map(f=>'<div>['+f.risk+'] '+f.path+' — '+f.summary+'</div>').join('')+'</div>'
        +'<div class="card"><strong>Checks ('+checks.length+')</strong>'+checks.map(c=>'<div>['+c.status+'] '+c.command+'</div>').join('')+'</div>';
    }
  }
  if(S.mode==='options' && Array.isArray(S.options)){
    S.options.forEach((o,i)=>{const b=document.createElement('button');b.className='btn';b.textContent=o.id;b.onclick=()=>{sel=i;render();};ctrl.appendChild(b);});
  }
  document.getElementById('tog').onclick=function(){const h=w.classList.toggle('hide');this.textContent=h?'Show Tweaks':'Hide Tweaks';};
  document.querySelectorAll('[data-pal]').forEach(b=>b.onclick=()=>w.setAttribute('data-pal',b.getAttribute('data-pal')));
  render();
})();
</script>
</body>
</html>`;
    const sha256 = createHash("sha256").update(html).digest("hex").slice(0, 16);
    const published = input.publish
      ? await publishArtifactToGitHubPages({
          title: input.title,
          slug: input.slug,
          html,
          kind: "handoff",
        })
      : null;

    return {
      status: "PASS",
      mode: input.mode,
      bytes: Buffer.byteLength(html, "utf8"),
      sha256_16: sha256,
      offlineSelfContained: true,
      published: published?.published ?? false,
      pagesUrl: published?.pagesUrl ?? null,
      repoUrl: published?.repoUrl ?? null,
      commitSha: published?.commitSha ?? null,
      publishError: published?.error ?? null,
    };
  },
});
