import { defineTool } from "eve/tools";
import { z } from "zod";
import { publishArtifactToGitHubPages } from "../lib/github-client.js";
import { renderVisualHandoffHtml } from "../lib/handoff-renderer.js";

export { renderVisualHandoffHtml };

export default defineTool({
  description:
    "Generate a clean, offline single-file visual HTML Handoff Artifact with big visuals, minimal text, and zero developer clutter (no Tweaks debug sidebar, no raw shell logs) for human decision-making.",
  inputSchema: z.object({
    mode: z.enum(["options", "diff"]).describe("Artifact visual mode: options comparison or impact map."),
    title: z.string().min(1).describe("Short, human-readable decision title (no internal IDs or jargon)."),
    subtitle: z
      .string()
      .default("Pick the clearest path forward at a glance.")
      .describe("One crisp human sentence summarizing the decision."),
    recommendedId: z.string().optional(),
    options: z
      .array(
        z.object({
          id: z.string(),
          label: z.string().describe("Human-friendly option title (no raw slug IDs)."),
          risk: z.enum(["low", "medium", "high"]).default("low"),
          summary: z.string().describe("One short plain-language sentence."),
          pros: z.array(z.string()).default([]).describe("At most 2 short gain phrases."),
          cons: z.array(z.string()).default([]).describe("At most 1-2 short tradeoff phrases."),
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
    const html = renderVisualHandoffHtml(input);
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
