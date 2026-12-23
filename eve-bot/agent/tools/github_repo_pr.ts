import { defineTool } from "eve/tools";
import { steered } from "eve/tools/approval";
import { z } from "zod";
import { getChannelRuleCard } from "../lib/channel-registry.js";
import {
  createAttributedPullRequest,
  getCommitDiff,
  getGitHubConfig,
  getPullRequestStatus,
  listRepoContents,
  readRepoTextFile,
  resolveCodeOwnerFromText,
} from "../lib/github-client.js";

function matchesGlob(filePath: string, pattern: string): boolean {
  const norm = filePath.replace(/^\.\//, "");
  const pat = pattern.replace(/^\.\//, "");
  if (pat.endsWith("/**")) {
    const prefix = pat.slice(0, -3).replace(/\/$/, "");
    return norm === prefix || norm.startsWith(`${prefix}/`);
  }
  const escaped = pat
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*");
  return new RegExp(`^${escaped}$`).test(norm);
}

/**
 * GitHub repository & cloud sandbox tool:
 * - Inspect connected repositories & files
 * - Run verification commands inside Eve's isolated Vercel Sandbox (`ctx.getSandbox()`)
 * - Open Draft Pull Requests with mandatory Claude Tag Slack attribution footer,
 *   blocking edits to the active channel's denied paths.
 */
export default defineTool({
  description:
    "Inspect connected GitHub repositories, run commands in the session cloud sandbox, or open a Draft Pull Request with Slack attribution.",
  approval: {
    prompt: ({ input }) => {
      if (input.action === "create_draft_pr") {
        const repo = input.repo ?? getGitHubConfig().targetRepo;
        const count = input.files?.length ?? 0;
        return `Open Draft PR "${input.title ?? "Untitled"}" on ${repo} (${count} file${count === 1 ? "" : "s"}, branch ${input.branchName ?? "new"})?`;
      }
      if (input.action === "run_sandbox_cmd") {
        return `Run sandbox command: \`${(input.command ?? "").slice(0, 120)}\`?`;
      }
      return `Approve GitHub tool action \`${input.action}\`?`;
    },
    request: async (ctx) => {
      const action = ctx.toolInput?.action;
      if (
        action === "list_repos" ||
        action === "list_files" ||
        action === "read_file" ||
        action === "get_commit_diff" ||
        action === "get_pr_status" ||
        action === "find_code_owner"
      ) {
        return "approved";
      }
      if (action === "create_draft_pr") {
        return "user-approval";
      }
      // For sandbox commands, ask caller approval only when another participant steered the turn
      return steered()(ctx);
    },
  },
  inputSchema: z.object({
    action: z.enum([
      "list_repos",
      "list_files",
      "read_file",
      "get_commit_diff",
      "get_pr_status",
      "find_code_owner",
      "run_sandbox_cmd",
      "create_draft_pr",
    ]),
    repo: z
      .string()
      .optional()
      .describe("Configured target or artifact repository in owner/name format. Defaults to GITHUB_TARGET_REPO."),
    path: z.string().optional().describe("File or directory path inside the repository."),
    ref: z.string().optional().describe("Optional branch, tag, or commit SHA."),
    prNumber: z.number().int().positive().optional().describe("Pull request number for get_pr_status."),
    command: z.string().optional().describe("Shell command to run inside the session cloud sandbox."),
    branchName: z.string().optional().describe("New branch name for create_draft_pr."),
    baseBranch: z.string().optional().describe("Base branch for create_draft_pr (default: main)."),
    title: z.string().optional().describe("Pull request title."),
    summary: z.string().optional().describe("Pull request summary."),
    requestedBy: z.string().optional().describe("Name of the Slack teammate who asked for the PR."),
    slackThreadUrl: z.string().optional().describe("Optional Slack permalink for PR attribution."),
    files: z
      .array(
        z.object({
          path: z.string().min(1),
          content: z.string(),
          commitMessage: z.string().optional(),
        }),
      )
      .optional()
      .describe("Files to commit on the PR branch."),
  }),
  async execute(input, ctx) {
    const cfg = getGitHubConfig();
    const repo = input.repo ?? cfg.targetRepo;

    if (input.action === "list_repos") {
      const sameRepo = cfg.targetRepo === cfg.artifactsRepo;
      return {
        status: "PASS",
        configured: Boolean(cfg.token),
        repos: sameRepo
          ? [
              {
                repo: cfg.targetRepo,
                role: "engineering_repo_and_github_pages_artifacts",
                visibility: "public",
                artifactsBranch: cfg.artifactsBranch,
                pagesBaseUrl: `https://${cfg.artifactsRepo.split("/")[0]}.github.io/${cfg.artifactsRepo.split("/")[1]}/`,
              },
            ]
          : [
              { repo: cfg.targetRepo, role: "engineering_repo", visibility: "public" },
              {
                repo: cfg.artifactsRepo,
                role: "github_pages_artifacts",
                visibility: "public",
                artifactsBranch: cfg.artifactsBranch,
                pagesBaseUrl: `https://${cfg.artifactsRepo.split("/")[0]}.github.io/${cfg.artifactsRepo.split("/")[1]}/`,
              },
            ],
      };
    }

    if (input.action === "list_files") {
      const entries = await listRepoContents(repo, input.path ?? "", input.ref);
      return { status: "PASS", repo, path: input.path ?? "", entries };
    }

    if (input.action === "read_file") {
      if (!input.path) throw new Error("`path` is required for read_file.");
      const file = await readRepoTextFile(repo, input.path, input.ref);
      return {
        status: "PASS",
        repo,
        path: file.path,
        sha: file.sha,
        content: file.content.slice(0, 12_000),
        truncated: file.content.length > 12_000,
      };
    }

    if (input.action === "get_commit_diff") {
      const diff = await getCommitDiff(repo, input.ref ?? "HEAD");
      return { status: "PASS", repo, ...diff };
    }

    if (input.action === "get_pr_status") {
      if (!input.prNumber) throw new Error("`prNumber` is required for get_pr_status.");
      const prStatus = await getPullRequestStatus(repo, input.prNumber);
      return { status: "PASS", repo, ...prStatus };
    }

    if (input.action === "find_code_owner") {
      if (!input.path) throw new Error("`path` is required for find_code_owner.");
      for (const candidate of [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"]) {
        try {
          const co = await readRepoTextFile(repo, candidate, input.ref);
          const owners = resolveCodeOwnerFromText(co.content, input.path);
          return { status: "PASS", repo, path: input.path, codeownersFile: candidate, owners };
        } catch {
          // try next CODEOWNERS path
        }
      }
      return { status: "PASS", repo, path: input.path, codeownersFile: null, owners: [] };
    }

    if (input.action === "run_sandbox_cmd") {
      if (!input.command) throw new Error("`command` is required for run_sandbox_cmd.");
      const sandbox = await ctx.getSandbox();
      const res = await sandbox.run({ command: input.command });
      return {
        status: res.exitCode === 0 ? "PASS" : "FAIL",
        exitCode: res.exitCode,
        stdout: res.stdout.slice(0, 8_000),
        stderr: res.stderr.slice(0, 4_000),
      };
    }

    // create_draft_pr: enforce active channel denied-path guardrails before writing
    if (!input.branchName || !input.title || !input.files || input.files.length === 0) {
      throw new Error("create_draft_pr requires branchName, title, and at least one file.");
    }
    const meta = (ctx.channel?.metadata ?? {}) as Record<string, unknown>;
    const channelId =
      typeof meta.channelId === "string"
        ? meta.channelId
        : typeof ctx.conversation?.space?.id === "string"
          ? ctx.conversation.space.id
          : null;
    const card = getChannelRuleCard(channelId);
    const deniedHits = input.files
      .map((f) => f.path)
      .filter((p) => card.denyPaths.some((pat) => matchesGlob(p, pat)));

    if (deniedHits.length > 0) {
      return {
        status: "BLOCKED",
        reason: `Refused to commit denied path(s) under ${card.channel}: ${deniedHits.join(", ")}`,
        deniedHits,
        nextAction: "Route this change via generate_handoff_artifact for human review.",
      };
    }

    const pr = await createAttributedPullRequest({
      repo,
      baseBranch: input.baseBranch ?? "main",
      branchName: input.branchName,
      title: input.title,
      summary: input.summary ?? `Draft PR opened from ${card.channel}.`,
      requestedBy: input.requestedBy ?? ctx.session.auth.current?.principalId ?? "Slack teammate",
      slackThreadUrl: input.slackThreadUrl,
      files: input.files,
    });

    return {
      status: "PASS",
      repo,
      ...pr,
      attributionMarker: "<!-- claude-slack-attribution -->",
    };
  },
});
