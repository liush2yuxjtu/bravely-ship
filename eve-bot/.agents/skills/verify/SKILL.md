---
name: verify-eve-bot
description: 验证 bravely-ship Eve 机器人信道分流、Slack/DingTalk 契约、本地评分与类型检查。
---

# 验证 `eve-bot/`

## Shift-Left Gate (Phase 0)

所有 Eve 机器人验证脚本存放在 `eve-bot/.agents/skills/verify/scripts/`。每次修改机器人前先运行下列命令。

```sh
(cd eve-bot && node --test --test-concurrency=1 .agents/skills/verify/scripts/*.test.* && npm run typecheck)
```

1. 读回 Node 的 `pass`、`fail` 和 `skipped` 计数。
2. 比对空消息、对他人点名、Slack/DingTalk 交互卡片与未配置模型的分流结果。
3. 读回 `npm run typecheck` 的退出码为零。

## 运行读回

如需验证线上端点，运行 `node eve-bot/.agents/skills/verify/scripts/e2e-live.mjs --url <origin>` 并与离线 Phase 0 结果分开记录。
