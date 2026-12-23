# 2026-12-23：不只 Claude Code，也不挑终端和 shell

用户问：能不能保证 Windows、Linux、macOS，Ghostty、Kitty、iTerm2 这些终端，不同的 shell，还有 Claude Code、Codex CLI、Antigravity 这些 AI 终端工具都能用？能做就适配。

## 当时的情况

- 三个系统有 CI，面板本身在哪个终端都能跑。Ghostty 只有一句“自己分屏”的提示。
- tmux 和 iTerm2 的分屏命令经过用户的 shell：fish、Nushell、PowerShell 的语法和 sh 不一样，文件夹名里有引号也会出错。
- AI 工具只认 Claude Code。

## 决定

- **适配器，而不是到处 if。** 各家的 hook 事件其实很像（Codex、Qwen Code 几乎照着 Claude Code 做）。把别人的 payload 翻成 Claude Code 的形状，后面的代码一行不用改；代价是别人特有的信息（比如 Antigravity 的步骤号）用不上。
- **不做“看 git 变化”的通用退路。** 什么工具都能用，但分不出一轮、送不了留言，丢掉的正好是 Cowait 的核心。
- **先做五个里有正式 hook 文档的四个。** Copilot CLI 会同时读仓库里的 `.claude/settings*.json`，可能重复触发，先不做。
- **单个工具叫它的名字，累计的叫 “AI”。** 不改几百条文案，在 `t()` 里换。
- **不替用户过信任这一关。** Codex 有跳过信任的参数，只在我们自己的验证里用；给用户的是一句“去 `/hooks` 里信任”。
- **真终端的测试放 CI。** 以前只测参数表，参数对了终端不认也看不出来。单独一个 workflow，改到分屏代码才跑。

## 验证到什么程度

- Codex 0.179.0（Windows，真实会话）：一个补丁改两个文件、一条命令改文件、留言在中途送到并照做、Stop、SessionEnd 都对；`doctor`、`stats`、`uninstall` 也在那个项目里跑过。
- 真终端（`terminals.yml`，每个终端一个 job）：tmux、zellij、WezTerm 在 Linux 和 macOS，kitty 在 Linux，iTerm2、Ghostty 在 macOS，都打开过、分过屏、看到面板在跑。kitty 在 macOS 上没测：它要 OpenGL，GitHub 的 Mac 没有。Windows Terminal 靠单元测试和以前的手工实测。
- 这组测试第一次跑就抓到一个参数表看不出的错：敲进 iTerm2 的那一行，文件夹名里有单引号时，fish、Nushell、PowerShell 都读不懂。现在那一行里不会出现引号套引号：特殊字符写成八进制，由 `printf %b` 还原。
- Antigravity、Gemini CLI、Qwen Code：没有装，用文档里的 payload 测，hook 命令在它们会用的 shell 里真跑过。README 里照实写了。
