# AGENTS.md — bravely-ship

- **Owner**: fullstack
- **Line Budget**: `<= 100` lines (enforced by `plugin/scripts/channel_rules.py --budget`)
- **Allowed Paths**: `plugin/**`, `eve-bot/agent/**`, `eve-bot/tests/**`, `README.md`, `AGENTS.md`
- **Denied Paths**: `.env*`, `.vercel/**`, `.github/workflows/**`, `infra/prod/**`

## Hard Rules

1. Keep `plugin/skills/` and `eve-bot/agent/skills/` YAML frontmatter valid (quote any `description:` containing `: `).
2. Never commit `.env.local`, `.vercel/`, `.eve/`, `.output/`, or secrets.
3. Run `python3 -B plugin/.agents/skills/verify/scripts/test_plugin_e2e.py` after any change in `plugin/`.
4. Run `cd eve-bot && npm run typecheck && npm run build && npm exec -- eve info` after any change in `eve-bot/`.
5. Keep this file at or below 100 lines.
