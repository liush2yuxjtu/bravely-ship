# bravely-ship-eve-bot (Vercel `eve` + Vercel Connect Slack Bot)

A production Vercel **eve** (`eve@1.20.0`) + **Vercel Connect** (`@vercel/connect`) Slack Agent achieving full 12-dimension **Claude Tag** parity powered by the official **DeepSeek API** (`https://api.deepseek.com`, default `deepseek-flash`).

## 12-Dimension Claude Tag Architecture

- `agent/agent.ts`: Direct official DeepSeek API (`@ai-sdk/deepseek`, default `deepseek-flash`, `reasoning: "high"`) + `limits.sessionUsage` window spend cap (`200k` uncached input / `25k` output tokens, 7-day timeout).
- `agent/instructions.md`: Claude Tag teammate behavioral prompt (silence-first gate, 10+2 zero-tell self-check, verification gate, composure under stakes) + dynamic per-channel `<=100`-line guardrail card (`agent/instructions/channel-rules.ts`).
- `agent/channels/slack.ts`: Zero-secret Vercel Connect Slack channel with `!help` / `!status` / `!rules` / `!mute` / `!unmute` / `!budget` / `!model` bang commands, multiplayer steering (`turnPolicy: { mode: "steer", principal: "retain" }`), unmentioned thread follow-up (`status: "deferred"` + `no_reply`), and top-level ambient listening (`agent/lib/ambient/goals.ts` + `filter.ts`).
- `agent/memory/channel.ts`: Persistent per-Slack-channel memory backed by private Vercel Blob (`EVE_MEMORY_BLOB`).
- `agent/tools/generate_handoff_artifact.ts` & `generate_voice_studio.ts`: Self-contained HTML Artifacts auto-published to **GitHub Pages** (`https://liush2yuxjtu.github.io/bravely-ship-artifacts/<slug>/` on `gh-pages` branch).
- `agent/tools/github_repo_pr.ts`: GitHub repo read/list, Vercel Linux Cloud Sandbox command execution (`ctx.getSandbox()`), and Draft PR creation with `<!-- claude-slack-attribution -->` footer & denied-path blocking.
- `agent/schedules/routines.ts`: Dynamic Slack routines (`channel` & `personal` scopes, cron/delay/single).
- `agent/connections/personal-github.ts`: Per-user isolated GitHub MCP OAuth connection via Vercel Connect (`principalType: "user"`).
- `evals/`: Anthropic `build-eval.md` + `eval-audit.md` benchmark suite (`npm run benchmark:deepseek`) & native `eve eval`.

## Required Environment Variables

- `DEEPSEEK_API_KEY` (Secret) — Official DeepSeek API key (`https://platform.deepseek.com/api_keys`)
- `GITHUB_TOKEN` (Secret) — GitHub token for the configured artifact and target repositories
- `GITHUB_ARTIFACTS_REPO` (default: `liush2yuxjtu/bravely-ship`)
- `GITHUB_ARTIFACTS_BRANCH` (default: `gh-pages`)
- `GITHUB_TARGET_REPO` (default: `liush2yuxjtu/bravely-ship`)
- `EVE_MEMORY_BLOB_STORE_ID` — Provisioned automatically via `eve integration setup file-memory`
- Optional: `DEEPSEEK_MODEL` (`deepseek-flash` | `deepseek-v4-pro`), `VERCEL_CONNECT_GITHUB_UID`

## Verification

```bash
node --test --test-concurrency=1 .agents/skills/verify/scripts/*.test.*
npm run typecheck && npm run build && npm exec -- eve info --json
node .agents/skills/verify/scripts/e2e-live.mjs --url https://bravely-ship-eve.vercel.app
npm run benchmark:deepseek -- --self-test
```
