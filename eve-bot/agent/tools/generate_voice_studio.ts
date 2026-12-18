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
    "Generate an offline single-file HTML human-voice teleprompter or 3:4 social card deck directly from plain prompt text or structured topic items.",
  inputSchema: z.object({
    mode: z.enum(["teleprompter", "cards"]).default("teleprompter"),
    title: z.string().min(1),
    promptText: z
      .string()
      .optional()
      .describe("Plain bullet lines or topic notes (no JSON needed)."),
    topics: z
      .array(
        z.object({
          id: z.string(),
          title: z.string(),
          cue: z.string().default("Speak in your own natural voice."),
        }),
      )
      .optional(),
    slug: z
      .string()
      .optional()
      .describe("Optional stable URL slug for GitHub Pages."),
    publish: z
      .boolean()
      .default(true)
      .describe("Publish the generated HTML to GitHub Pages and return its live URL."),
  }),
  async execute({ mode, title, promptText, topics, slug, publish }) {
    const { createHash } = await import("node:crypto");
    const parsedTopics =
      topics && topics.length > 0
        ? topics
        : (promptText ?? title)
            .split(/\r?\n/)
            .map((l) => l.replace(/^[\s\-*\d.)•#]+/, "").trim())
            .filter(Boolean)
            .map((line, i) => {
              const [head, ...rest] = line.split(/[:：|｜]/);
              return {
                id: `T${i + 1}`,
                title: head.trim(),
                cue: rest.join(":").trim() || "Share a real concrete story in your own voice.",
              };
            });

    const dataJs = safeJson({ mode, title, topics: parsedTopics });
    const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; media-src blob: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${esc(title)}</title>
<style>
  body{margin:0;padding:16px;font:14px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;background:#f6f3ec;color:#24211c}
  .box{max-width:680px;margin:0 auto;background:#fffdf9;border:1px solid rgba(36,33,28,.13);border-radius:12px;padding:18px}
  .btn{border:1px solid rgba(36,33,28,.16);background:#f5f5f4;border-radius:8px;padding:6px 10px;cursor:pointer;font-size:12px}
  .btn.p{background:#d96b43;color:#fff;border-color:transparent}
  textarea{width:100%;min-height:110px;margin-top:10px;padding:10px;border-radius:8px;border:1px solid rgba(36,33,28,.16);font:inherit}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-top:12px}
  .slide{aspect-ratio:3/4;background:#fff;border:1px solid rgba(36,33,28,.13);border-radius:10px;padding:14px;display:flex;flex-direction:column;justify-content:space-between}
</style>
</head>
<body>
<div class="box" id="app"></div>
<script>
(function(){
  const D=${dataJs};
  const app=document.getElementById('app');
  if(D.mode==='cards'){
    app.innerHTML='<h2 style="margin:0 0 8px">'+D.title+'</h2><div class="grid">'+D.topics.map((t,i)=>
      '<div class="slide"><div><small style="color:#d96b43;font-weight:700">SLIDE 0'+(i+1)+'</small><h3>'+t.title+'</h3><p style="color:#6f685e">'+t.cue+'</p></div><small>'+D.title+'</small></div>'
    ).join('')+'</div>';
    return;
  }
  let idx=0; const notes={};
  function render(){
    const t=D.topics[idx];
    app.innerHTML='<div style="display:flex;justify-content:space-between;align-items:center"><strong>'+(idx+1)+' / '+D.topics.length+' · '+t.id+'</strong><div><button class="btn" id="p">Prev</button> <button class="btn" id="n">Next</button> <button class="btn p" id="e">Export .md</button></div></div>'
      +'<h1 style="margin:12px 0 6px;font-size:22px">'+t.title+'</h1><p style="margin:0;color:#6f685e">'+t.cue+'</p>'
      +'<textarea id="ta" placeholder="Speak or dictate your take here...">'+(notes[t.id]||'')+'</textarea>';
    document.getElementById('ta').oninput=ev=>{notes[t.id]=ev.target.value;};
    document.getElementById('p').onclick=()=>{idx=(idx-1+D.topics.length)%D.topics.length;render();};
    document.getElementById('n').onclick=()=>{idx=(idx+1)%D.topics.length;render();};
    document.getElementById('e').onclick=()=>{
      const md=D.topics.map((x,i)=>'## '+(i+1)+'. '+x.title+'\\n\\n'+(notes[x.id]||'')+'\\n').join('\\n');
      const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([md],{type:'text/markdown'}));a.download='oral-transcript.md';a.click();
    };
  }
  render();
})();
</script>
</body>
</html>`;
    const published = publish
      ? await publishArtifactToGitHubPages({
          title,
          slug,
          html,
          kind: "voice-studio",
        })
      : null;

    return {
      status: "PASS",
      mode,
      topicCount: parsedTopics.length,
      bytes: Buffer.byteLength(html, "utf8"),
      sha256_16: createHash("sha256").update(html).digest("hex").slice(0, 16),
      published: published?.published ?? false,
      pagesUrl: published?.pagesUrl ?? null,
      repoUrl: published?.repoUrl ?? null,
      commitSha: published?.commitSha ?? null,
      publishError: published?.error ?? null,
    };
  },
});
