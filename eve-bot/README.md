# bravely-ship-eve-bot (Vercel `eve` + Vercel Connect Slack Bot)

A real Vercel **eve** (`eve@1.20.0`) + **Vercel Connect** (`@vercel/connect`) Slack Agent that implements per-channel `<=100`-line `AGENTS.md` guardrails (instead of a centralized Team Brain), `DESIGN.md` audits, interactive offline HTML Artifact handoffs, Voice Studio generators, and **Claude Tag** Slack teammate behavior powered by the official **DeepSeek API** (`https://api.deepseek.com`).

## What's Inside

- `agent/agent.ts`: Direct official DeepSeek API provider via `@ai-sdk/deepseek` (`DEEPSEEK_API_KEY`, default model `deepseek-v4-pro`, configurable via `DEEPSEEK_MODEL`, `reasoning: "high"`).
- `agent/instructions.md`: Claude Tag Slack teammate behavioral prompt (adapted from `asgeirtj/system_prompts_leaks/Anthropic/claude-tag.md` — silence-first posture, reader-first brevity, silent 10+2 zero-tell self-check, verification gate, composure under stakes, and DeepSeek verbosity guardrails).
- `agent/instructions/channel-rules.ts`: Dynamic per-Slack-channel guardrail injector (`defineDynamic`) reading `agent/lib/channel-registry.ts`.
- `agent/channels/slack.ts`: Zero-secret Slack channel powered by `connectSlackCredentials` from `@vercel/connect/eve`, Claude Tag-style `onMessage` silence/deferred-thread routing, `messageContext: { users: true }`, and `/bravely` slash command.
- `agent/tools/`: Typed Zod tools (`channel_rules_lint`, `design_lock_audit`, `generate_handoff_artifact`, `generate_voice_studio`, `no_reply`).
- `agent/skills/`: All 6 `bravely-ship` Agent Skills + 4 `handoff-artifact` Playbooks loaded on demand via `eve__skill`.

## Required Environment Variable

Set your official DeepSeek API key from `https://platform.deepseek.com/api_keys`:

- Locally in `eve-bot/.env.local` (gitignored): `DEEPSEEK_API_KEY=sk-...`
- On Vercel (`bravely-ship-eve`): `vercel env add DEEPSEEK_API_KEY production`

Optional overrides:
- `DEEPSEEK_MODEL` (default: `deepseek-v4-pro`; also supports `deepseek-flash`)
- `DEEPSEEK_BASE_URL` (default: `https://api.deepseek.com`)

## Local Development & Verification

```bash
npm run typecheck
npm run build
npm exec -- eve info
node tests/e2e-live.mjs --url https://bravely-ship-eve.vercel.app
```
