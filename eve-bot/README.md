# bravely-ship-eve-bot (Vercel `eve` + Vercel Connect Slack Bot)

A real Vercel **eve** (`eve@1.20.0`) + **Vercel Connect** (`@vercel/connect`) Slack Agent that implements per-channel `<=100`-line `AGENTS.md` guardrails (instead of a centralized Team Brain), `DESIGN.md` audits, interactive offline HTML Artifact handoffs, and Voice Studio generators.

## What's Inside

- `agent/channels/slack.ts`: Zero-secret Slack channel powered by `connectSlackCredentials` from `@vercel/connect/eve` + `/bravely` slash command.
- `agent/instructions/channel-rules.ts`: Dynamic per-Slack-channel guardrail injector (`defineDynamic`) reading `agent/lib/channel-registry.ts`.
- `agent/tools/`: Typed Zod tools (`channel_rules_lint`, `design_lock_audit`, `generate_handoff_artifact`, `generate_voice_studio`).
- `agent/skills/`: All 6 `bravely-ship` Agent Skills + 4 `handoff-artifact` Playbooks loaded on demand via `eve__skill`.

## Connect to Slack & Deploy on Vercel (Zero Manual Tokens)

```bash
cd eve-bot

# 1. Link project & pull Vercel AI Gateway credentials
npm exec -- eve link

# 2. Provision managed Slack app via Vercel Connect (no SLACK_BOT_TOKEN needed)
vercel connect create slack --name bravely-ship --triggers --trigger-path /eve/v1/slack

# 3. Deploy to Vercel production
npm exec -- eve deploy
```

## Local Development & Verification

```bash
npm run typecheck
npm run build
npm exec -- eve info
npm exec -- eve dev
```
