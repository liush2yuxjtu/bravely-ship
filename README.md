# bravely-ship

Per-channel `<=100`-line `AGENTS.md` guardrails, `DESIGN.md` audits, independent runtime verification, Claude-Design-style single-file HTML Artifact handoffs, JSON-driven Human-Voice Studio, and a live Vercel `eve` + Vercel Connect Slack Bot.

## Repository Layout

- `plugin/` — Multi-skill Agent Plugin (`6` skills, `4` handoff playbooks, `5` deterministic Python CLI/HTML generators, JSON schemas, examples, and E2E test suite).
- `eve-bot/` — Production Vercel `eve` (`eve@1.20.0`) + `@vercel/connect` Slack Bot powered by DeepSeek Official API (`@ai-sdk/deepseek`, default `deepseek-flash`) with Claude Tag Slack teammate behavior (`5` tools including `no_reply`, dynamic per-channel guardrail injector, all `6` skills, and live HTTP E2E test).

## Quick Verification

```bash
# 1. Plugin E2E test (all 6 groups)
python3 -B plugin/.agents/skills/verify/scripts/test_plugin_e2e.py

# 2. Eve bot tests, typecheck, build, and metadata
(cd eve-bot && node --test --test-concurrency=1 .agents/skills/verify/scripts/*.test.* && npm run typecheck && npm run build && npm exec -- eve info --json)

# 3. Live production HTTP E2E test
(cd eve-bot && node .agents/skills/verify/scripts/e2e-live.mjs --url https://bravely-ship-eve.vercel.app)
```

## Live Deployment & Slack Workspace

- **Vercel Project**: `bravely-ship-eve` (`prj_0yxH2q2NBQT8t9Kd5WqRfEhLf4GJ`)
- **Production URL**: `https://bravely-ship-eve.vercel.app`
- **Vercel Connect Slack UID**: `slack/bravely-ship-eve-temp` (`scl_ncZ932whfCb2M4bAHEADzQ`)
- **Slack Workspace**: `bravely-ship-lab` (`T0CTD9KAANB`) · Channel: `#all-bravely-ship-lab` (`C0CTYC1DVCL`)
