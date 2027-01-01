<div align="center">

# Cowait

**Claude 在干活，你歇会儿。**
放在 Claude Code 旁边分屏里的小面板。Claude 开工，你玩一局；Claude 干完，铃响一声，一句话告诉你干得怎么样。
想知道它改了什么，按一下就能看；不想要的改动，一个键撤掉。免费、开源，所有东西都留在你的电脑上。

[English](README.md) · **简体中文**

<img src="docs/media/demo-zh.gif" alt="Claude 干活时的 Cowait 面板：派完活，面板自己回到游戏；「周五上线」的第一场戏，像素角色边说边动，选了一个选项；铃响了，一句话说 Claude 改好了几个文件、测试通过；按 Enter 看一眼改动，没人让它改的那处按一个键撤掉；回去接着玩" width="100%">

<h3>
<a href="https://jaspinxu.github.io/Cowait/?lang=zh">先在网页上试试</a>&emsp;
<a href="#快速开始">安装</a>
</h3>

<p>
<a href="https://www.npmjs.com/package/cowait-cli"><img src="https://img.shields.io/npm/v/cowait-cli?logo=npm&amp;color=0b7a83&amp;style=flat-square" alt="npm"></a>
<a href="#支持哪些工具和终端"><img src="https://img.shields.io/badge/%E7%B3%BB%E7%BB%9F-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-5b6672?style=flat-square" alt="Windows、macOS、Linux"></a>
<a href="#支持哪些工具和终端"><img src="https://img.shields.io/badge/%E4%B9%9F%E6%94%AF%E6%8C%81-Codex%20%C2%B7%20Antigravity%20%C2%B7%20Gemini%20CLI%20%C2%B7%20Qwen%20Code-0b7a83?style=flat-square" alt="也支持 Codex、Antigravity、Gemini CLI、Qwen Code"></a>
<a href="https://github.com/JaspinXu/Cowait/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/JaspinXu/Cowait/ci.yml?branch=main&amp;label=%E6%B5%8B%E8%AF%95&amp;style=flat-square" alt="测试"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF%E8%AF%81-MIT-5b6672?style=flat-square" alt="MIT 许可证"></a>
</p>

</div>

## 快速开始

**先试玩。** 这条命令会放一段模拟的 Claude 会话，每个页面都能点一遍。不用安装，不用有 Claude Code，也不改任何设置：

```bash
npx cowait-cli demo
```

**再用到自己的项目上。** 需要 Node.js 20 或更高、Claude Code 2.1.139 或更高（`claude update` 升级）。

```bash
npm install -g cowait-cli     # 命令叫 cowait
cd 你的项目
cowait split                  # 在右边分屏打开面板
```

欢迎页上按 **Enter** 接入当前项目，再答一个问题：Claude 干活的时候，你想**歇会儿**，还是**顺便看改动**？然后给 Claude Code 派个活就行。已经开着的会话会自己用上 hook；哪个会话一直没动静，就新开一个。

- **会改什么：** 在这个项目的 `.claude/settings.local.json` 里加上 hook，在 git 仓库里还会让 git 忽略这个文件。项目以外的东西都不动，除非你选择接入所有项目（欢迎页按 **g**，或者直接运行 `cowait install`）：那会改 `~/.claude/settings.json`，改之前先备份。数据都在 `~/.cowait`。
- **怎么撤销：** `cowait uninstall`，再 `npm rm -g cowait-cli`。你自己的 hook 一个都不会动。
- **会不会拖慢 Claude？** hook 每个事件约 50 毫秒（shell 命令之后要问 git 改了什么，会多一点），永远以 0 退出，有 4 秒硬超时。
- **代码会不会传出去？** 不会。所有东西都在你的电脑上；只有两件事会联网：每天一次的版本检查（可以关掉），以及你主动让 AI 出题时，把主题或几处改动发给模型。见[隐私](#隐私)。
- **用的是 Codex、Antigravity、Gemini CLI 或 Qwen Code？** 在欢迎页按 **a** 改为接入它，或者运行 `cowait install codex`（Cowait 1.5 起）。见[支持哪些工具和终端](#支持哪些工具和终端)。
- **终端不能自动分屏？** `cowait split` 能在 Windows Terminal、tmux、zellij、WezTerm、kitty、iTerm2 和 macOS 上的 Ghostty 里直接分屏。别的地方（VS Code 的终端、JetBrains IDE）它会告诉你怎么手动分屏；macOS 自带的“终端”不能分屏，要另开一个窗口摆在旁边。然后在那里运行 `cowait`。面板按 60 列以上设计，最少要 40 列。
- **其他装法：** 不用 Node 的独立可执行文件、Claude Code 里的 `/cowait` 命令、从源码装。见[更多安装方式](#更多安装方式)。

## 为什么做它

你敲下一句 prompt，Claude Code 开始读文件、改代码、跑测试，而你盯着那个转圈的动画。三十秒、两分钟，有时候十分钟，一天几十次。

这段时间本来可以歇一下，可你不敢走开：它随时可能干完，也可能停下来等你点头。拿起手机刷一会儿，回来已经晚了五分钟，还忘了刚才让它干什么。

Cowait 就待在它旁边。等的时候玩一局，随时能停；Claude 一干完就叫你，用一句话说清结果：改了几个文件，测试过没过。你不用看代码，也知道它干得怎么样；想看，改动就在同一个面板里。

<img src="docs/media/wait.webp" alt="五格像素连环画，一次两分钟的等待：开发者敲下回车，小机器人 Pip 在屏幕边挥手；开发者往椅背上一靠，Pip 递来一台掌机；两个人并排拿着手柄打游戏；铃响了，Pip 举起一张打了勾的牌子；开发者端着杯子，随手指了指 Pip 手里那张改动单上的一行" width="100%">

### 两种用法，随时换

| | 歇会儿（默认） | 顺便看改动 |
|---|---|---|
| Claude 开工 | 面板回到游戏 | 它改一个文件，面板就摆出来一个 |
| 玩游戏 | 随便玩 | 认真看改动、刷卡攒 ⚡ 能量，用来玩 |
| 它改了东西 | 安静放着，想看再看 | 先看完，再玩 |
| 它干完了 | 响铃，一句话告诉你结果 | 响铃，带你去看没看的 |

第一次打开时会问你一次。以后想换：「我 → 设置」的第一行，或者 `cowait config style review`（换回来是 `relax`）。

和 Claude Code 自带的 `/diff`、会话监控工具、转圈小游戏有什么不同，什么时候它不适合你：见 [docs/compare.zh-CN.md](docs/compare.zh-CN.md)。

## 歇会儿

给 Claude 派完活，面板自己回到游戏；你正开着学习、手机或「我」那几页，它就不打扰。游戏都是随时能停、下次接着玩的。Claude 干完或者要你点头时响一声铃，顶上出现一句话，比如「Claude 改好了，动了 3 个文件，测试通过」：按 Enter 看改了什么，按别的键接着玩。不想让面板自己换页，按 `a` 关掉。

### 游戏

<img src="docs/media/friday-zh.png" alt="周五上线：周三上午，AI 编程搭档 Pip 承认它找到的 API 并不存在；两个选项，各自标着会让四个指标升还是降" width="80%">

- **周五上线**（一班 3 分钟，一天一班）：像素风视觉小说。你是五人创业公司新来的工程师，这周五要给第一家客户上线。一周里，CTO、CEO、值班运维、什么都见过的老后端、客户，还有**热情过头的 AI 编程搭档 Pip**，会轮流带着事来找你；你要让四个指标（质量、进度、士气、信任）都撑住不归零。选择会过几天才回来找你：周一让 Pip 自己合并 PR，周三你就知道它对数据库做了什么。10 个结局。每个选项都标着会让哪个指标升、哪个降。
- **捉虫地牢**（一局 10–20 分钟）：回合制卡牌闯关，往下打穿 6 层 Bug。**海森堡虫**没被 `console.log` 观测时会躲开你的第一下；手牌是**小黄鸭**、**git bisect**、**结对编程**、**周五发版**……想更难就按 `o` 开加班模式。
- **栈机谜题**（2–5 分钟）：一台只有栈的老机器，按按钮让栈正好变成目标的样子。**每天一道，所有人同一题**，解出来可以复制一行不剧透的战绩分享出去。
- **代码速打**（1 分钟）：照着打 5 行真实的代码，常常就是 Claude 刚写的代码，顺便又看了一遍。

### 学习

<img src="docs/media/learn-zh.png" alt="学习页：AI 根据 Claude 刚做的改动出的一张卡，已翻到答案面" width="80%">

间隔重复的抽认卡：内置 5 个中英双语卡组（Git 进阶、网络与 HTTP、操作系统与并发、LLM 与 Agent、系统设计），`t` 输入任意主题让 AI 出 12 张卡，`g` 让 AI 根据 **Claude 刚刚的改动**出题：改了什么、为什么改、哪里值得再确认。

AI 出题是 Cowait 唯一用到模型的地方：用便宜的小模型（Haiku），有 `ANTHROPIC_API_KEY` 就走 API（设了 `ANTHROPIC_BASE_URL` 网关就和 Claude Code 一样发到网关），没有就用你已经登录的 `claude` 命令。想一直用 claude 命令：`cowait config llm claude-cli`。

### 手机

反正都要拿起手机？「手机」页把安卓的画面放到页面上（在 Windows Terminal 里；别的终端里放在终端旁边），iPhone 摆在终端旁边，Claude 一干完手机就让开，你不会刷过头。Cowait 自己不投屏：它启动 [Pane](https://github.com/teyboxv1/pane-iphone-mirror-windows)（Windows 上的 iPhone）、iPhone 镜像（macOS）或 [scrcpy](https://github.com/Genymobile/scrcpy)（安卓），再摆放它们的窗口。需要准备什么、实测过哪些、接入 Pane 之前我们查过什么：[docs/phone.zh-CN.md](docs/phone.zh-CN.md)。

### 我，以及每天回来的理由

<img src="docs/media/me-zh.png" alt="“我”页：等级、连续 5 天、今日任务、本周 Claude 干了多少活、成就" width="80%">

- **连续天数 🔥**：玩完一局、刷 5 张卡或者看一个文件，这一天就算数。光开着面板不算。
- **今日任务**：每天三件小事，解今天的谜题、上一班「周五上线」之类的，每天不一样。选了「顺便看改动」时，其中一件是看代码。
- **等级和 24 个成就**：经验来自玩出的进展、学习和看改动，不看等了多久；从“实习生”一路升到“传奇工程师”。
- **每周回顾**：每周第一次打开时，告诉你上周 Claude 干了多少轮、改了多少文件。
- **设置**（歇会儿还是看改动、语言、响铃、自动切换、留言转达、记录标题、检查更新、动画、鼠标）也在「我」页里。

💰 **金币只看 Claude 的成果**：真正干活的一轮 +3，这一轮测试通过再 +10，用来给捉虫地牢买永久装备。只聊天不干活的一轮，等多久都是 0。

到处通用：`Tab`（或直接点页签）切换页面，`m` 给 Claude 留言，`a` 开关自动切换，`?` 看帮助，`q` 退出。鼠标也到处能用：点按钮、点卡片、点底栏的按键提示，滚轮翻页，右键返回。开着鼠标时想选中文字，按住 Shift 再拖（iTerm2 是 Option，macOS 自带的“终端”是 Fn），或者在「我 → 设置」里关掉鼠标。

## 想看看 Claude 改了什么

Claude 改的每个文件都在「审阅」页上摆好了。歇着的时候它不催你：没有待审数，也不跳出来，想看再看，不想要的撤掉，看完按 `Esc` 回到刚才玩的地方。选了「顺便看改动」，它改一个就摆一个，看完了再玩（[76 秒看看这种用法](https://jaspinxu.github.io/Cowait/?lang=zh#film)）。

<img src="docs/media/review-zh.png" alt="审阅页：这一轮的标题和两个文件，orders.ts 的两处修改合在一起，正在给 Claude 写一句话" width="80%">

一轮一组，最新的一轮在前。顶上是这一轮的标题（你当时说的那句话的第一行）、多久以前、用时、测试过没过，下面一排是这一轮改过的文件：`●` 待审、`✓` 通过、`✎` 写了留言、`✗` 撤掉、`·` 没看就过、`–` 跳过。同一个文件在这一轮里改了几次，就按“第 1 处”“第 2 处”依次排开；改完又跑了命令（比如格式化）的，只看最后的样子。一行里具体改了哪几个词会标出来。

| 按键 | 作用 |
|---|---|
| `y` | 这个文件没问题，跳到下一个 |
| `n` | 就这个文件给 Claude 写一句话 |
| `x` | 撤掉：把 Claude 的改动从文件里拿掉，可以全部，也可以只拿掉一处 |
| `u` | 把刚撤掉的放回去 |
| `o` | 在你的编辑器里打开这个文件，跳到改动处（点文件名也行） |
| `Y` | 整轮通过 |
| `s` / `S S` | 跳过这个文件 / 连按两次跳过全部 |
| `←→` `[ ]` `↑↓` | 换文件 / 换一轮 / 滚动 diff |
| `m` | 在任何页面给 Claude 写一句话，说什么都行 |
| `Esc` | 歇会儿时：回到刚才玩的那一局、那张卡 |

**留言不打断 Claude 也能送到。** 留言只送给改出这处改动的那个会话，Claude 下一次调用工具后就会读到。如果 Claude 正要收工，Cowait 会拦它一次，让它先处理留言（Claude 会多走一步）。如果 Claude 已经停了，留言跟着你的下一条消息一起送过去。送到了面板会告诉你。不想让留言发出去，在「我 → 设置」里关掉留言转达，留言就只留在面板里。

**不想要的改动，按 `x` 撤掉。** 磁盘上的文件回到原来的样子，不管 Claude 是编辑、新建、整个重写，还是用命令改的。卡片上有好几处改动时，按编号只撤那一处，按 Enter 全撤。Claude 会收到通知（你写了原因就一起带上），接着往下做，不会又改回去。已经提交了的也能撤：改的是磁盘上的文件，提交本身不动，面板会说明。只有能一字不差地还原时才会动文件：Claude 改完之后文件又变过（你也改了它，或者自动格式化跑过一遍），或者说不准命令动手之前是什么样（git 没有跟踪的文件），就一个字都不写，改为请 Claude 自己撤。

**看过之后又改了？** 新的部分排在最前面，已经看过的在下面，颜色变淡。

**没看的不会越堆越多。** 放了一天多没人看的改动会自动归档（算跳过）。

**看过的才算审过。** Cowait 记下每处改动有没有在屏幕上出现过、显示了多久。一眨眼就按下的、下面还有改动没翻到的，或者有内容这里放不下（几百行的改动、图片）又没按 `o` 打开看的，照样生效，但不算“看过”。写留言、撤掉也按这条算。所以你的审阅覆盖率（`cowait stats` 和 `cowait report` 里能看到，只在你自己的电脑上）说的就是 Claude 的代码你真正看了多少。

**⚡ 能量，只在「顺便看改动」时有。** 认真看是要花力气的，所以给点回报：看完再玩，玩得更踏实。

| | |
|---|---|
| 怎么赚 | 认真看过一个文件 +1，看过的文件给 Claude 写一句话 +2，刷一张卡 +1，今日任务 +2，成就 +3，每天第一次打开 +5，通关地牢或撑到周五 +5，第一次看到的结局再 +3。没看就过、一眨眼就打分的不算 |
| 怎么花 | 当天再上一班「周五上线」（2⚡）、开一局捉虫地牢（3⚡，加班模式通关奖励翻倍）、代码速打（1⚡）、练习谜题（1⚡）。每天第一班和每日谜题免费 |
| 洞察 | 「周五上线」的选项标不标升降，看你当天有没有认真看过 3 个文件 |

## 更多安装方式

更新 npm 安装的版本：`npm install -g cowait-cli@latest`。面板每天最多查一次新版本并提示你，`cowait update` 也会告诉你。

<details>
<summary>从源码安装</summary>

`dist/` 已经打包好并提交在仓库里，不用构建，也不用下载任何依赖：

```bash
git clone https://github.com/JaspinXu/Cowait.git
cd Cowait
npm install -g .      # 把 cowait 命令加到 PATH（也可以跳过，直接 node dist/cli.js）
```

以后升级：`cowait update --yes`（就是在安装目录里 `git pull`）。

</details>

没有 Node？用独立可执行文件（Windows、macOS、Linux），一条命令装好：

```bash
curl -fsSL https://github.com/JaspinXu/Cowait/releases/latest/download/install.sh | sh        # macOS / Linux
irm https://github.com/JaspinXu/Cowait/releases/latest/download/install.ps1 | iex             # Windows PowerShell
```

安装脚本会校验 SHA-256，装到用户目录（不需要管理员权限），重复运行就是升级。也可以在 [Releases](https://github.com/JaspinXu/Cowait/releases/latest) 下载文件，再带上 `install` 参数运行它，比如 `./cowait-darwin-arm64 install`。macOS 上下载的文件要先运行 `chmod +x cowait-darwin-arm64` 和 `xattr -d com.apple.quarantine cowait-darwin-arm64`（文件签了名但没有经过苹果公证，带隔离标记的会被 Gatekeeper 拦下；用安装脚本不需要这两步）。手动下载的文件要升级时，下载新的，再带 `install` 运行一次。

### 在 Claude Code 里用 `/cowait`

一个很小的 Claude Code 插件，加一条斜杠命令：`/cowait` 在 Claude Code 旁边分屏打开面板，`/cowait close` 关掉它。它直接运行你的 `cowait` 命令：不经过模型、不花 token，Claude 正在干活时也能用。在终端里的 Claude Code 输入框里装一次：

```
/plugin install cowait --marketplace JaspinXu/Cowait
```

问是否添加这个插件市场时按 `y`，再选范围（user：所有项目）。在 shell 里装：`claude plugin install cowait --marketplace JaspinXu/Cowait`。需要 PATH 里有 `cowait` 命令（上面任何一种装法都行），以及较新的 Claude Code（在 2.1.337 上测过）。卸载插件：`/plugin uninstall cowait`。

### 卸载

趁 `cowait` 命令还在，先把 hooks 拿掉：

```bash
cowait uninstall              # 用户配置和当前项目的 .claude/settings.local.json
npm rm -g cowait-cli          # 或者删掉独立可执行文件（见下）
```

`cowait uninstall` 会从 `~/.claude/settings.json` 和你所在的项目目录里移除 Cowait；其他项目也接入过的话，在每个项目里各运行一次。独立可执行文件：Windows 删掉 `%LOCALAPPDATA%\Programs\cowait` 并从用户 PATH 里去掉它；macOS、Linux 删掉 `~/.cowait/bin` 和链接 `~/.local/bin/cowait`。数据在 `~/.cowait`（克隆安装在它的 `data` 目录），不删就一直留着。

已经先删了 Cowait？那 Claude Code 每次触发 hook 都会报错，因为 hooks 指向的文件没了。重新装上 Cowait 再运行 `cowait uninstall`，或者从 `~/.claude/settings.json` 和项目的 `.claude/settings.local.json` 里删掉提到 `--cowait-hook` 的 hook（以及含 `--cowait-statusline` 的 `statusLine`）。

## 支持哪些工具和终端

**AI 编程工具。** Claude Code 支持得最全。其余几个从 Cowait 1.5 开始支持：同一个面板、同样的按键，面板里会用各自的名字称呼它们，几个可以同时用。

| 工具 | 怎么接入 | 要知道的 |
|---|---|---|
| Claude Code ≥ 2.1.139 | `cowait install` | 另外还有状态栏和 `/cowait` 命令 |
| Codex CLI | `cowait install codex` | 新加的 hook 要你信任后 Codex 才运行：在里面输入 `/hooks`。用真实会话完整跑通过（0.179） |
| Antigravity（CLI、App） | `cowait install antigravity` | 它没有“等你批准”的 hook，所以不会有这条提醒 |
| Gemini CLI | `cowait install gemini` | |
| Qwen Code | `cowait install qwen` | 只装到一个项目时，它下次启动会请你同意这几条 hook |

`cowait install all` 接入这台电脑上有的全部工具；加 `--project` 只对当前文件夹生效。最新版的 Gemini CLI 和 Qwen Code 每周在 Windows、macOS、Linux 上用真的程序测一遍，只有模型是假的：改文件、跑命令、留言都能送到。Antigravity（`agy` 1.6.4）在 Windows 上实测过真的一轮：改文件、新建文件、跑命令（包括失败的）、留言都能送到。哪里不对，[告诉我们](https://github.com/JaspinXu/Cowait/issues)。

**终端。** 只要能腾出 40 列，面板在哪个终端里都能跑。区别只在由谁来分屏：

| | |
|---|---|
| `cowait split` 直接分好 | Windows Terminal、tmux、zellij、WezTerm、kitty（要设 `allow_remote_control yes`）、iTerm2、macOS 上的 Ghostty 1.3+ |
| 告诉你按哪个键，你来分 | Linux 上的 Ghostty、Warp、Konsole、Terminator、Tilix、VS Code、Cursor、Windsurf、JetBrains IDE |
| 自己没有分屏：再开一个窗口，或者用 tmux | macOS 自带的“终端”、GNOME Terminal、Alacritty、Windows 老控制台 |

**Shell 和系统。** Windows、macOS、Linux（包括 WSL）。bash、zsh、fish、Nushell、PowerShell、cmd 都行：hook 和分屏都不依赖你的 shell 语法。有一个 [CI 任务](.github/workflows/terminals.yml)会真的打开这些终端（Linux 和 macOS 上的 tmux、zellij、WezTerm，Linux 上的 kitty，macOS 上的 iTerm2、Ghostty），在里面运行 `cowait split`，检查面板确实起来了。

## 命令

| 命令 | 作用 |
|---|---|
| `cowait` | 打开面板 |
| `cowait split` | 在右侧分屏打开面板（Windows Terminal、tmux、zellij、WezTerm、kitty、iTerm2、macOS 上的 Ghostty） |
| `cowait close` | 关掉正在运行的面板，和在面板里按 `q` 一样（在哪个终端里运行都行；Claude Code 里是 `/cowait close`） |
| `cowait install [工具…] [--project] [--statusline] [--yes]` | 先列出会改哪些东西，问你确认后才动手。默认装到 `~/.claude/settings.json`，`--project` 只装当前项目；工具可以是 `codex`、`antigravity`、`gemini`、`qwen` 或 `all`（见[支持哪些工具和终端](#支持哪些工具和终端)）；`--statusline` 同时启用状态栏（模型 · 目录 · 🔥💰；顺便看改动时还有 ⚡ 和待审数） |
| `cowait uninstall [工具…] [--global \| --project]` | 从每个工具的用户配置和当前项目移除 Cowait 的 hooks（写了工具名就只处理那几个），其他配置原样保留 |
| `cowait doctor` | 自检：hook 程序、每个工具的配置，并真的执行一次 hook |
| `cowait demo [--fast]` | 在临时数据目录里模拟一个 Claude 会话 |
| `cowait stats` | 统计：等级、连续天数、轮次、审阅覆盖率、游戏战绩 |
| `cowait report [--days 7] [--md] [--out 文件]` | 生成审阅报告：每天、每个项目，Claude 改了多少、你认真看了多少（项目表只含最近保留的 150 个改动，这段时间更多时会注明） |
| `cowait learn "主题" [-n 12]` | 在命令行里让 AI 出一组卡 |
| `cowait update [--yes]` | 检查新版本，给出对应安装方式的升级命令 |
| `cowait config [键 [值]]` | 查看全部配置、某一项，或修改一项 |

`cowait <命令> --help` 显示每个命令的说明，不会改动任何东西。

## 配置

大部分设置在面板的「我 → 设置」里直接切换。命令行：`cowait config <键>` 查看一项，`cowait config <键> <值>` 修改（不在允许范围内的值会被拒绝）。开关类的值写 `true` / `false` 或 `on` / `off`。

| 键 | 默认 | 含义 |
|---|---|---|
| `lang` | `auto` | `zh` / `en` / `auto`（跟随系统语言） |
| `style` | （未选） | Claude 干活时你想干什么：`relax` 歇会儿 / `review` 顺便看改动；没选过就按歇会儿，打开面板时会问一次（`none` 下次再问） |
| `autoMode` | `true` | 自动切换页面。歇会儿：Claude 一开工就回到游戏。顺便看改动：有改动先看，等得短刷卡，等得长玩游戏；Claude 在等你时停在审阅页 |
| `feedback` | `true` | 是否把留言转达给 Claude（关掉后 `n` 只在本地标出，不发送） |
| `bell` | `true` | Claude 完成或需要你时响铃 |
| `promptTitles` | `true` | 记录你每条消息的第一行作为这一轮的标题（只存本机） |
| `updateCheck` | `true` | 每天最多查一次 npm 上有没有新版本 |
| `runCost` | `3` | 顺便看改动时，开一局捉虫地牢要几 ⚡（`0` 免费）；歇会儿时都免费 |
| `shortWaitSec` | `45` | 顺便看改动时，预计等待短于这个秒数就用刷卡代替游戏 |
| `llm` | `auto` | AI 出题来源：`auto` / `anthropic` / `claude-cli` / `off` |
| `model` / `cliModel` | `claude-haiku-5-5` / `haiku` | AI 出题用的模型 |
| `motion` | `true` | 小动画：文字逐字打出、立绘眨眼和说话 |
| `mouse` | `true` | 鼠标点击和滚轮；关掉后直接拖动就能选中文字 |
| `phone` | （未设） | 「手机」页用哪种手机：`iphone` / `android`（`none` 清空） |
| `panePath` | （未设） | `Pane.exe` 的位置（不在“下载”或桌面时才需要；在「手机」页按 **p** 填它所在的文件夹也行） |
| `phoneFollow` | `true` | Claude 干完时收起手机，派下一个活时弹回来 |
| `editor` | （未设置） | 审阅页按 `o` 用什么打开文件，例如 `code -g {file}:{line}`、`idea --line {line} {file}`。不设置时：`$VISUAL` / `$EDITOR` 是带窗口的编辑器就用它，否则按 VS Code、Cursor、Windsurf、Zed、Sublime Text、JetBrains IDE 的顺序找 PATH 里有的 |

## 隐私

| 安装方式 | 数据目录 |
|---|---|
| npm、独立可执行文件 | `~/.cowait` |
| 从源码 clone | `<安装目录>/data` |
| 自定义 | 环境变量 `COWAIT_HOME` |

**存在本机的**：事件日志（面板开着时超过 2MB 自动清理；面板关着时 hook 在超过 8MB 时另起一个新文件，只留上一个）、面板状态、每一轮你消息的**第一行**（最多 60 个字，作为标题；可以关掉）、Claude 的改动（每处最多 800 行）、留言、AI 生成的卡组；另外为了让 `x` 和 `u` 能还原，会留几份文件副本：你撤过改动的文件（`undone/`，留 7 天），以及被 Claude 一次整个重写的文件和改过的 notebook 原来的样子（`before/`，留 2 天）。
**不会存的**：你消息的其余部分、Claude 读过的文件内容、Claude 运行的命令和命令输出（只记一条命令是不是在跑测试、过没过）。
**只有你自己能读**：macOS 和 Linux 上数据目录建成 `0700`、里面的文件 `0600`，同一台电脑上的其他账号读不到（旧版本建的、对别人开放的目录，打开面板时会收紧）。Windows 上由你的用户目录权限保证。

**会联网的只有这两件事，都可以不用**：每天最多一次去 npm 查新版本（`updateCheck`）；你让 AI 出题时把主题或最近几处 diff 发给模型（走 claude 命令时只是一次纯文本请求：不带工具、MCP 服务器和 hooks，也不留会话记录）。没有账号、没有统计、没有遥测、没有广告。

## 它是怎么工作的

```mermaid
flowchart LR
    CC["Claude Code"] -- "UserPromptSubmit · PostToolUse<br/>PostToolUseFailure · Stop · StopFailure<br/>Notification · SessionEnd" --> H["hook<br/>（永远以 0 退出）"]
    H -- 追加 --> L[("events.jsonl")]
    L -- "每 400ms 轮询" --> P["Cowait 面板<br/>游戏 · 学习 · 手机 · 审阅 · 我"]
    P -- "你写的话" --> Q[("feedback/")]
    Q -- "由对应的会话<br/>原子认领" --> H
    H -- "additionalContext，<br/>或一次性拦下 Stop" --> CC
```

- **hook** 是一个没有任何依赖的小程序，Claude Code 在 7 个事件上调用它，把 payload 压成一条紧凑的事件追加到日志里。它永远不会卡住或弄坏 Claude：始终以 0 退出，带 4 秒硬超时；唯一会拦 Claude 一下的情况是转交留言（见下）。在 Windows 上，独立可执行文件版本每次约 32 毫秒，Node 版本约 50 毫秒。
- **面板**把日志折叠成状态：会话忙/闲、每一轮的标题和文件、奖励结算、每天的统计。核心是一个纯函数 reducer，单独有测试。面板关着时发生的事，重新打开后会安静地补上，不响铃也不弹提醒。
- **你写给 Claude 的话**通过一个小文件夹传递，每条都标着它属于哪个项目、哪个 Claude 会话。改出这处代码的会话收到它；同一项目里的别的会话（另一个标签页、项目下面的 worktree 会话）要等那个会话结束、或者这条话等了 30 分钟才能接手；A 项目的话不会被送进 B 项目。子代理（Explore、Plan、后台代理）不会拿走留言，它会等主对话。工具调用之后，这些话以 `additionalContext` 送到 Claude 面前；如果 Claude 正要结束，Cowait 会**只拦一次** Stop 让它先处理；如果 Claude 已经闲着，就跟你下一条消息一起带过去。每条只送一次，hook 的回复写出去之后才删掉。
- **测试识别**：把每条 Bash 或 PowerShell 命令按 `&&`、`;`、`|` 拆成段逐段判断（`npm test`、`pnpm --filter api test`、`pytest`、`python manage.py test`、`bundle exec rspec`、`go test`、`cargo test`、`mix test` 等），再读测试框架的汇总行判断通过与否。

这套流程在 Linux 和 Windows 11 上都跟真实的 Claude Code 会话完整跑通过：留言送达后 Claude 照做了，Edit 带着真实行号进来，`npm test` 被判定为通过。

## 已知限制

- **需要第二个窗格。** Claude Code 占着自己的终端，Cowait 只能待在旁边。
- **在一轮快结束时留的话，会让 Claude 多走一步。** Stop hook 就是这样让它处理留言的。不想这样，可以在设置里关掉留言转达。
- **有自动格式化的项目，撤改动多半要靠 Claude 动手。** 比如装了 hook，Claude 每改完一个文件就跑一遍 prettier：文件已经不是 Claude 改完的样子，Cowait 不敢自己写，按 `x` 会改成请 Claude 撤。
- **命令改的文件，有几种看不到。** 命令删掉、改名，或者恢复成上次提交的（`git restore`）没有卡片，带着旧修改时间放进来的（`cp -p`、解压）也没有；一条命令改了超过 40 个文件时，多出来的只列名字。
- **别的工具给的信息少一些。** Codex 和 Antigravity 的改动不带行号，卡片上就只有改动本身。
- **被你中断的回合。** 按 Esc 打断时 Claude Code 不会发 Stop 事件，Cowait 会在静默 15 分钟后把会话标为空闲。
- **“看过”是启发式判断。** 只看改动有没有出现在屏幕上、停留了多久，不知道你的眼睛在看哪。
- **测试识别是启发式的。** 不认识的测试工具会被当成普通命令（不加奖励，也不扣）。
- **同一时间只能开一个面板。** 用锁文件防止第二个面板重复结算奖励。
- **「手机」页要挪动别的程序的窗口。** macOS 上要给终端开辅助功能权限，并允许它控制 System Events 和访达（第一次会弹窗问）；Linux 上要 X11 会话和 `xdotool`（再装上 `wmctrl`，按 `x` 就像点关闭按钮那样关掉 scrcpy；Ubuntu 自带的 xdotool 做不到）。移动不了窗口时，这一页会说明原因，而不是照样启动投屏程序。投屏本身由 Pane、iPhone 镜像或 scrcpy 负责。

## 开源

Cowait 完全开源（[MIT](LICENSE)），所有功能都免费，没有付费版，也没有账号。

欢迎一起改进它：

- **用着哪里别扭、想要什么功能**，开一个 [issue](https://github.com/JaspinXu/Cowait/issues)，说说当时在做什么、期望发生什么。
- **想直接改代码**，先跑一遍 `npm test`，再提 PR。界面改动请在 60 列宽的窄分屏里看一眼中英文两种语言，并用 `npm run media` 重录配图。
- **用 AI agent 开发**（Claude Code、Codex 等）：让它先读 [`AGENTS.md`](AGENTS.md)，约定、架构和踩过的坑都在里面。

觉得有用的话，给仓库点个 Star，能让更多用 Claude Code 的人看到它；去 [Product Hunt](https://www.producthunt.com/products/cowait) 说两句也行。

## 开发

用 AI agent（Claude Code、Codex 等）接手开发时，先读 [`AGENTS.md`](AGENTS.md)：约定、架构、踩过的坑、路线图都在里面。每一轮改进的完整经过在 [`docs/history/`](docs/history/)。

```bash
npm install       # 只装开发依赖（TypeScript、Ink、React、esbuild、Vitest）
npm test          # 先打包，再跑全部测试：hook 协议、留言路由、按轮审阅、进度系统、四个游戏、鼠标点击、手机窗口、60 列窄屏界面
npm run build     # 类型检查 + esbuild 打包成 dist/cli.js 和 dist/hook.js（已提交，clone 下来就能用）
npm run compile   # 用 Bun 编出五个平台的独立可执行文件到 release/
npm run media     # 用真实面板重新录制 docs/media 里的配图（需要 Chrome 或 Edge，以及 ffmpeg）
node dist/cli.js demo
claude plugin test plugin   # /cowait 插件自己的测试（要装 Claude Code）
```

打 `v*` 标签会触发 GitHub Actions：跑测试、编出 Windows / macOS / Linux 的独立可执行文件（macOS 的签名）、发布 Release，再发布到 npm（可信发布，不用 token，带来源证明）。

```
src/
  hook.ts / events.ts   Claude Code 调用的 hook（无依赖，快路径）和事件格式
  feedback.ts           留言队列：原子认领，按项目和会话投递
  engine/               reducer（按轮分组）、经济、进度（连续天数/任务/成就/回顾）、等待预测、存储
  game/                 周五上线（剧本、引擎、像素画）、捉虫地牢、栈机谜题、代码速打（纯函数、带种子、可序列化）
  learn/                间隔重复、内置卡组、AI 出题
  ui/                   Ink 组件：App、Review、Game（列表）、Friday、Pixel、Dungeon、Puzzle、Sprint、Learn、Phone、Me
  editor.ts             审阅页按 o：选编辑器、怎么安全启动
  report.ts             审阅报告（HTML / Markdown）
  agents.ts / tools.ts  别的 AI 编程工具：payload 适配、各工具的 hook 配置
  install.ts / update.ts / runtime.ts   接入 Claude Code、升级、独立可执行文件与分屏
scripts/                打包、编译、安装脚本、录制配图
```

## License

[MIT](LICENSE)

打包进 `dist/cli.js` 的第三方库（Ink、React 和它们的依赖）保留各自的许可证，都是 MIT、ISC 或 BSD；它们的版权声明在 [`dist/THIRD_PARTY_LICENSES.txt`](dist/THIRD_PARTY_LICENSES.txt)，由构建脚本生成并检查。独立可执行文件里还带着 Bun 运行时，每个 Release 附带的 `THIRD_PARTY_LICENSES.txt` 也包括它。宣传片的配乐是 melodyayresgriffiths 的[「Funky Friday Night」](https://pixabay.com/music/video-games-funky-friday-night-chiptune-upbeat-electronic-synth-90s-happy-160030/)，按 Pixabay Content License 使用，不在 MIT 许可范围内。

Cowait 是独立项目，和 Anthropic、Apple、Google 以及 Pane、scrcpy 的作者都没有关联，也没有得到他们的认可。Claude 和 Claude Code 是 Anthropic 的商标；iPhone 和 iPhone 镜像（iPhone Mirroring）是 Apple Inc. 的商标；Android 是 Google LLC 的商标。这里提到它们只是为了说明 Cowait 能和什么一起用。
