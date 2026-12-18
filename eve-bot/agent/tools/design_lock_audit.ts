import { defineTool } from "eve/tools";
import { z } from "zod";

const DEFAULT_BANS = [
  "fonts.googleapis.com",
  "cdn.tailwindcss.com",
  "linear-gradient(135deg, #667eea",
  "backdrop-filter: blur(24px)",
];

export default defineTool({
  description:
    "Audit UI code or standalone HTML against DESIGN.md hard bans and <=100-line budget.",
  inputSchema: z.object({
    uiSource: z.string().describe("HTML, CSS, or TSX snippet to audit."),
    extraBans: z
      .array(z.string())
      .optional()
      .describe("Additional banned substrings from the repo's DESIGN.md."),
    designLineCount: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe("Optional current line count of DESIGN.md."),
  }),
  async execute({ uiSource, extraBans, designLineCount }) {
    const bans = [...DEFAULT_BANS, ...(extraBans ?? [])];
    const violations = bans.filter((pat) => uiSource.includes(pat));
    const budgetOk = designLineCount === undefined ? true : designLineCount <= 100;
    const status = budgetOk && violations.length === 0 ? "PASS" : "FAIL";

    return {
      status,
      budgetOk,
      checkedPatterns: bans,
      violations,
      advice:
        status === "PASS"
          ? "UI complies with DESIGN.md guardrails."
          : "Remove banned patterns or route the UI exception through generate_handoff_artifact.",
    };
  },
});
