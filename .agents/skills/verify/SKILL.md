---
name: verify
description: 验证 bravely-ship 插件命令与 Eve 机器人行为。
---

# 验证 bravely-ship

## 嵌套验证技能（按目录）

- `eve-bot/.agents/skills/verify/SKILL.md` — Eve 机器人信道分流、Slack/DingTalk 交互与类型检查（脚本位于 `eve-bot/.agents/skills/verify/scripts/`）
- `plugin/.agents/skills/verify/SKILL.md` — 插件规则与交接生成端到端验收（脚本位于 `plugin/.agents/skills/verify/scripts/`）

## Shift-Left Gate (Phase 0)

每次验证必须先在仓库根目录运行两条命令。使用 Node.js 26、Python 3 和已安装的本地依赖。所有验证脚本保存在各自目录的 `.agents/skills/verify/scripts/` 下（不再保留独立 `tests/` 目录）。

```sh
(cd eve-bot && node --test --test-concurrency=1 .agents/skills/verify/scripts/*.test.* && npm run typecheck)
python3 -B plugin/.agents/skills/verify/scripts/test_plugin_e2e.py
```

1. 读回 Node 的 `pass`、`fail` 和 `skipped` 计数。
2. 比对空消息、对他人点名和未配置模型的分流结果。
3. 读回插件的 JSON 回执。
4. 核对 `status` 为 `PASS` 与 `groups` 为 `6`。

任一失败或跳过均阻断运行验收。先修复首个失败项。禁止用实时模型评测绕过本地评分失败。缺少本地依赖时标记「未验证」。

## 运行读回

涉及 Eve 运行行为时按 [AGENTS.md](../../../AGENTS.md) 检查类型和构建。通过 `eve info --json` 读回受影响的频道与工具注册。比对路由并确认诊断错误为零。

涉及真实收发时，仅在获授权的测试工作区运行对应信道的测试。

1. 读回机器人收到的测试消息。
2. 比对已寻址消息的会话和回复线程。
3. 读回一条无关消息的静默判定。
4. 读回插件的实际退出码和生成的交接文件。

保留项。保留应用发现结果和测试回执。

排除项。Phase 0 排除实时模型、生产信道和浏览器。

用途。先发现规则、交接和机器人分流的回归。

格式依据。按 Node 的测试计数与插件的 JSON 回执验收。
