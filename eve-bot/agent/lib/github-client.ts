/**
 * GitHub REST API client for:
 * 1. Publishing interactive HTML Artifacts to GitHub Pages (stable URL per slug)
 * 2. Reading repository files and opening attributed Pull Requests from Slack
 */

const GITHUB_API = "https://api.github.com";

export function getGitHubConfig() {
  return {
    token: process.env.GITHUB_TOKEN ?? "",
    artifactsRepo:
      process.env.GITHUB_ARTIFACTS_REPO ?? "liush2yuxjtu/bravely-ship",
    artifactsBranch: process.env.GITHUB_ARTIFACTS_BRANCH ?? "gh-pages",
    targetRepo: process.env.GITHUB_TARGET_REPO ?? "liush2yuxjtu/bravely-ship",
  };
}

function slugify(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || "artifact";
}

async function ghFetch<T = unknown>(
  path: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; data: T }> {
  const { token, targetRepo, artifactsRepo } = getGitHubConfig();
  const url = new URL(`${GITHUB_API}${path}`);
  const [, resource, owner, repo] = url.pathname.split("/", 4);
  const requestedRepo = `${owner}/${repo}`.toLowerCase();
  if (
    url.origin !== GITHUB_API ||
    resource !== "repos" ||
    ![targetRepo, artifactsRepo].some(configured => configured.toLowerCase() === requestedRepo)
  ) {
    throw new Error("Repository is not configured for the shared GitHub connection.");
  }
  if (!token) {
    throw new Error("GITHUB_TOKEN is not configured in the server environment.");
  }
  const res = await fetch(url, {
    ...init,
    redirect: "error",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "bravely-ship-eve",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  return { ok: res.ok, status: res.status, data: data as T };
}

export interface PublishedArtifact {
  published: boolean;
  pagesUrl: string;
  repoUrl: string;
  commitSha: string;
  slug: string;
  error?: string;
}

export async function publishArtifactToGitHubPages(params: {
  title: string;
  slug?: string;
  html: string;
  kind: "handoff" | "voice-studio";
}): Promise<PublishedArtifact> {
  const { token, artifactsRepo, artifactsBranch } = getGitHubConfig();
  const slug = slugify(params.slug ?? `${params.kind}-${params.title}`);
  const [owner, repo] = artifactsRepo.split("/");
  const filePath = `artifacts/${slug}/index.html`;
  const pagesUrl = `https://${owner}.github.io/${repo}/artifacts/${slug}/`;
  const repoUrl = `https://github.com/${artifactsRepo}/blob/${artifactsBranch}/${filePath}`;

  if (!token) {
    return {
      published: false,
      pagesUrl,
      repoUrl,
      commitSha: "",
      slug,
      error: "GITHUB_TOKEN not set; returned local HTML metadata only.",
    };
  }

  const contentB64 = Buffer.from(params.html, "utf8").toString("base64");
  let lastStatus = 0;
  let lastMessage = "unknown error";

  for (let attempt = 0; attempt < 4; attempt++) {
    let existingSha: string | undefined;
    const check = await ghFetch<{ sha?: string }>(
      `/repos/${artifactsRepo}/contents/${filePath}?ref=${encodeURIComponent(artifactsBranch)}`,
      { method: "GET" },
    );
    if (check.ok && check.data?.sha) {
      existingSha = check.data.sha;
    }

    const put = await ghFetch<{ commit?: { sha?: string }; message?: string }>(
      `/repos/${artifactsRepo}/contents/${filePath}`,
      {
        method: "PUT",
        body: JSON.stringify({
          message: `artifact(${params.kind}): publish ${slug}`,
          content: contentB64,
          branch: artifactsBranch,
          ...(existingSha ? { sha: existingSha } : {}),
        }),
      },
    );

    if (put.ok) {
      return {
        published: true,
        pagesUrl,
        repoUrl,
        commitSha: put.data?.commit?.sha ?? "",
        slug,
      };
    }

    lastStatus = put.status;
    lastMessage = put.data?.message ?? "unknown error";
    if (put.status !== 409 && put.status !== 422) {
      break;
    }
    // Retry on concurrent gh-pages branch head update (e.g. parallel artifact tool calls)
    await new Promise((r) => setTimeout(r, 250 * (attempt + 1) + Math.floor(Math.random() * 200)));
  }

  return {
    published: false,
    pagesUrl,
    repoUrl,
    commitSha: "",
    slug,
    error: `GitHub Pages publish failed (HTTP ${lastStatus}): ${lastMessage}`,
  };
}

export async function listRepoContents(repo: string, path = "", ref?: string) {
  const qs = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const cleanPath = path.replace(/^\/+/, "");
  const endpoint = cleanPath
    ? `/repos/${repo}/contents/${cleanPath}${qs}`
    : `/repos/${repo}/contents${qs}`;
  const res = await ghFetch<Array<{ name: string; path: string; type: string; size?: number }> | { message?: string }>(
    endpoint,
  );
  if (!res.ok) {
    throw new Error(`GitHub list failed (HTTP ${res.status}): ${JSON.stringify(res.data)}`);
  }
  return Array.isArray(res.data)
    ? res.data.map((item) => ({ name: item.name, path: item.path, type: item.type, size: item.size ?? 0 }))
    : [];
}

export async function readRepoTextFile(repo: string, path: string, ref?: string) {
  const qs = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const cleanPath = path.replace(/^\/+/, "");
  const res = await ghFetch<{ content?: string; encoding?: string; sha?: string; message?: string }>(
    `/repos/${repo}/contents/${cleanPath}${qs}`,
  );
  if (!res.ok || !res.data.content) {
    throw new Error(`GitHub read failed (HTTP ${res.status}): ${res.data?.message ?? "not found"}`);
  }
  const content = Buffer.from(res.data.content.replace(/\n/g, ""), "base64").toString("utf8");
  return { path: cleanPath, sha: res.data.sha ?? "", content };
}

export async function createAttributedPullRequest(params: {
  repo: string;
  baseBranch?: string;
  branchName: string;
  title: string;
  summary: string;
  requestedBy: string;
  slackThreadUrl?: string;
  files: Array<{ path: string; content: string; commitMessage?: string }>;
}) {
  const baseBranch = params.baseBranch ?? "main";
  const refRes = await ghFetch<{ object?: { sha?: string }; message?: string }>(
    `/repos/${params.repo}/git/ref/heads/${encodeURIComponent(baseBranch)}`,
  );
  if (!refRes.ok || !refRes.data.object?.sha) {
    throw new Error(`Could not resolve base branch ${baseBranch}: HTTP ${refRes.status}`);
  }
  const baseSha = refRes.data.object.sha;

  const createRef = await ghFetch<{ message?: string }>(`/repos/${params.repo}/git/refs`, {
    method: "POST",
    body: JSON.stringify({ ref: `refs/heads/${params.branchName}`, sha: baseSha }),
  });
  if (!createRef.ok && createRef.status !== 422) {
    throw new Error(`Could not create branch ${params.branchName}: ${createRef.data?.message ?? createRef.status}`);
  }

  for (const file of params.files) {
    const cleanPath = file.path.replace(/^\/+/, "");
    const existing = await ghFetch<{ sha?: string }>(
      `/repos/${params.repo}/contents/${cleanPath}?ref=${encodeURIComponent(params.branchName)}`,
    );
    const put = await ghFetch<{ message?: string }>(
      `/repos/${params.repo}/contents/${cleanPath}`,
      {
        method: "PUT",
        body: JSON.stringify({
          message: file.commitMessage ?? `chore(bravely-ship): update ${cleanPath}`,
          content: Buffer.from(file.content, "utf8").toString("base64"),
          branch: params.branchName,
          ...(existing.ok && existing.data.sha ? { sha: existing.data.sha } : {}),
        }),
      },
    );
    if (!put.ok) {
      throw new Error(`Failed updating ${cleanPath}: HTTP ${put.status} ${put.data?.message ?? ""}`);
    }
  }

  const attributionLines = [
    params.summary.trim(),
    "",
    "---",
    "<!-- claude-slack-attribution -->",
    params.slackThreadUrl
      ? `Requested by **${params.requestedBy}** in [Slack thread](${params.slackThreadUrl}) via \`@bravely-ship\`.`
      : `Requested by **${params.requestedBy}** via \`@bravely-ship\`.`,
  ];

  const prRes = await ghFetch<{ number?: number; html_url?: string; state?: string; message?: string }>(
    `/repos/${params.repo}/pulls`,
    {
      method: "POST",
      body: JSON.stringify({
        title: params.title,
        head: params.branchName,
        base: baseBranch,
        body: attributionLines.join("\n"),
        draft: true,
      }),
    },
  );
  if (!prRes.ok) {
    throw new Error(`PR creation failed (HTTP ${prRes.status}): ${prRes.data?.message ?? JSON.stringify(prRes.data)}`);
  }

  return {
    number: prRes.data.number ?? 0,
    url: prRes.data.html_url ?? "",
    state: prRes.data.state ?? "open",
    draft: true,
    branch: params.branchName,
    baseBranch,
  };
}

export async function getCommitDiff(repo: string, sha = "HEAD") {
  const endpoint =
    sha === "HEAD"
      ? `/repos/${repo}/commits?per_page=5`
      : `/repos/${repo}/commits/${encodeURIComponent(sha)}`;
  const res = await ghFetch<unknown>(endpoint);
  if (!res.ok) {
    throw new Error(`GitHub commit lookup failed (HTTP ${res.status})`);
  }
  if (Array.isArray(res.data)) {
    return {
      commits: res.data.slice(0, 5).map((c: Record<string, unknown>) => {
        const commit = (c.commit ?? {}) as Record<string, unknown>;
        const author = (commit.author ?? {}) as Record<string, unknown>;
        return {
          sha: String(c.sha ?? "").slice(0, 7),
          message: String(commit.message ?? "").split("\n")[0],
          date: String(author.date ?? ""),
          url: String(c.html_url ?? ""),
        };
      }),
    };
  }
  const c = res.data as Record<string, unknown>;
  const commit = (c.commit ?? {}) as Record<string, unknown>;
  const stats = (c.stats ?? {}) as { additions?: number; deletions?: number };
  const files = Array.isArray(c.files)
    ? (c.files as Array<Record<string, unknown>>).slice(0, 20).map((f) => ({
        path: String(f.filename ?? ""),
        status: String(f.status ?? ""),
        additions: Number(f.additions ?? 0),
        deletions: Number(f.deletions ?? 0),
        patch: String(f.patch ?? "").slice(0, 1200),
      }))
    : [];
  return {
    sha: String(c.sha ?? "").slice(0, 7),
    message: String(commit.message ?? ""),
    diffStat: `+${stats.additions ?? 0} -${stats.deletions ?? 0}`,
    files,
  };
}

export async function getPullRequestStatus(repo: string, prNumber: number) {
  const prRes = await ghFetch<Record<string, unknown>>(`/repos/${repo}/pulls/${prNumber}`);
  if (!prRes.ok) {
    throw new Error(`GitHub PR #${prNumber} lookup failed (HTTP ${prRes.status})`);
  }
  const pr = prRes.data;
  const head = (pr.head ?? {}) as { sha?: string; ref?: string };
  let ciState = "unknown";
  let checkRuns: Array<{ name: string; status: string; conclusion: string | null }> = [];
  if (head.sha) {
    const checksRes = await ghFetch<{
      check_runs?: Array<{ name?: string; status?: string; conclusion?: string | null }>;
    }>(`/repos/${repo}/commits/${encodeURIComponent(head.sha)}/check-runs`);
    if (checksRes.ok && Array.isArray(checksRes.data.check_runs)) {
      checkRuns = checksRes.data.check_runs.map((r) => ({
        name: r.name ?? "check",
        status: r.status ?? "unknown",
        conclusion: r.conclusion ?? null,
      }));
      if (checkRuns.length > 0) {
        const allGreen = checkRuns.every((r) => r.conclusion === "success" || r.conclusion === "skipped");
        const anyFailed = checkRuns.some((r) => r.conclusion === "failure" || r.conclusion === "timed_out");
        ciState = anyFailed ? "CI failed" : allGreen ? "CI green" : "CI running";
      }
    }
  }
  const additions = Number(pr.additions ?? 0);
  const deletions = Number(pr.deletions ?? 0);
  return {
    number: Number(pr.number ?? prNumber),
    title: String(pr.title ?? ""),
    url: String(pr.html_url ?? ""),
    draft: Boolean(pr.draft),
    state: String(pr.state ?? "open"),
    diffStat: `+${additions} -${deletions}`,
    ciState,
    checkRuns,
  };
}

export function resolveCodeOwnerFromText(codeownersText: string, filePath: string): string[] {
  const clean = filePath.replace(/^\/+/, "");
  let matchedOwners: string[] = [];
  for (const rawLine of codeownersText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const [pattern, ...owners] = line.split(/\s+#/, 1)[0].split(/\s+/);
    if (pattern.startsWith("!")) continue;
    const pat = pattern.replace(/^\/+/, "");
    const anchored = pattern.startsWith("/") || pat.replace(/\/$/, "").includes("/");
    const glob = pat.replace(/\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\]/g, token => {
      if (token === "**/") return "(?:.*/)?";
      if (token === "**") return ".*";
      if (token === "*") return "[^/]*";
      if (token === "?") return "[^/]";
      return `\\${token}`;
    });
    const start = anchored ? "^" : "(?:^|/)";
    const end = pat.endsWith("/") ? "" : "(?:/|$)";
    if (new RegExp(`${start}${glob}${end}`).test(clean)) {
      matchedOwners = owners;
    }
  }
  return matchedOwners;
}
