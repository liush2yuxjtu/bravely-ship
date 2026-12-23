---
name: verify-plugin
description: 验证 bravely-ship 插件命令、交接生成与端到端脚本行为。
---

# 验证 `plugin/`

## Shift-Left Gate (Phase 0)

所有插件验证脚本存放在 `plugin/.agents/skills/verify/scripts/`。每次修改插件前先运行下列命令。

```sh
python3 -B plugin/.agents/skills/verify/scripts/test_plugin_e2e.py
```

1. 读回插件输出的 JSON 回执。
2. 核对 `status` 为 `PASS` 与 `groups` 为 `6`。
3. 确认未残留临时文件。
