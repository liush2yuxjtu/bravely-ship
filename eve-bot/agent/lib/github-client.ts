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
  tokenOverride?: string,
): Promise<{ ok: boolean; status: number; data: T }> {
  const token = tokenOverride || getGitHubConfig().token;
  if (!token) {
    throw new Error("GITHUB_TOKEN is not configured in the server environment.");
  }
  const res = await fetch(`${GITHUB_API}${path}`, {
    ...init,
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
