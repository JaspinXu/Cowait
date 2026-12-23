# 路线图 / 还没做的

> 开源项目，按社区反馈来。做之前看 [AGENTS.md](../AGENTS.md) 第 1 节的产品主线，会改变 Claude 行为的功能先和用户确认、做成可选。

- 手机页：2026-12-24 用真 iPhone + Pane 1.5.0 试过，从启动到关闭都正常；画面只在 Pane 自己的窗口里，所以 2026-12-09 修的那三个问题（Cowait 自己的 iPhone 窗口）在新版 Pane 上遇不到了。那个窗口的代码（`phoneview.ts`）只对旧版 Pane 有用，Pane 不再开放画面的话可以删。复现窗口问题时设 `COWAIT_WINLOG=<文件>` 记下窗口助手的每条命令。iPhone 的声音：Pane 1.4.0 的 AirPlay 接收器（Shairport4w）在它的发布版里没有带（`/api/airplay/status` 是 `available: false`），可以考虑 Windows 的 AudioPlaybackConnection 把电脑当成 iPhone 的蓝牙音箱；Linux、macOS 上的 scrcpy 由 `phone.yml` 用安卓模拟器测；macOS 的 iPhone 镜像（要一台 Mac 和一部 iPhone）、真 Android 手机找机会验证。scrcpy 由面板 detached 启动时不会多出控制台窗口（2026-12-09 用模拟器确认：没有 conhost 子进程）。
- 别的 AI 工具（2026-12-23 起支持 Codex、Antigravity、Gemini CLI、Qwen Code，见 `docs/architecture.md`）：Gemini CLI、Qwen Code 由 `agents.yml` 每周用真的程序 + 假模型测；Antigravity 2026-12-24 用 `agy` 1.6.3 验过 hook 加载和一轮的开始、结束，`PostToolUse`（改文件、命令）和留言还没验（账号没有可用的订阅），有订阅后照 `docs/history/2026-12-24-real-agents.md` 补上。候选：Copilot CLI（也读仓库的 `.claude/settings*.json`，要先弄清会不会重复触发）、Cursor、OpenCode（插件而不是 hook）；没有 hook 的工具可以考虑只看 git 变化的退路，但分不出“一轮”，先不做。
- 多人审阅覆盖率汇总（例如 `cowait report --merge` 合并几个人导出的数据）。
- “提前问”假设队列（创立时的方向 B）：会改变 Claude 的行为，做之前和用户确认、做成可选。
- 更多每日内容：每日谜题的往期补做、周挑战；随 Claude 产出成长的基地经营。
- 更准的等待预测；VS Code 扩展形态；Windows arm64 构建；独立可执行文件体积（约 90–114 MB，Bun 运行时）可以考虑压缩包。
- 为什么不做付费：见 `docs/history/2026-11-01-launch-pass.md` 第 7 节（个人付费意愿低、门槛低易被替代、开源更能建立信任和传播；真正可能付费的是团队，但需要服务器端，且需求未验证）。
