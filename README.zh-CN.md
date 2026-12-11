<div align="center">

# Cowait

**Cowait for Claude Code。** 用 Claude Code 写代码，一半时间都在等。Cowait 是放在旁边分屏里的小面板：把这段时间花在最值得的事上，看懂 Claude 每一轮改了什么。看完的奖励，是一段像素视觉小说、一局小游戏、一道每日谜题或几张抽认卡。

[English](README.md) · **简体中文**

<img src="docs/media/demo-zh.gif" alt="Claude 干活时的 Cowait 面板：一轮改动按文件列出、同一个文件的两处修改合在一起、给 Claude 的留言在它下一步就送达、完成提醒里按 Enter 直接去看、整轮通过、「周五上线」一周的第一场戏（像素角色边说边动）、“我”页的等级和连续天数" width="100%">

<p>
<a href="https://www.npmjs.com/package/cowait-cli"><img src="https://img.shields.io/npm/v/cowait-cli?logo=npm&color=CB3837" alt="npm"></a>
<a href="https://www.producthunt.com/products/cowait"><img src="https://img.shields.io/badge/Product%20Hunt-Cowait-DA552F?logo=producthunt&logoColor=white" alt="Cowait on Product Hunt"></a>
<img src="https://img.shields.io/badge/Claude%20Code-hooks-D97757?logo=anthropic&logoColor=white" alt="Claude Code hooks">
<img src="https://img.shields.io/badge/%E7%B3%BB%E7%BB%9F-Windows%20%7C%20macOS%20%7C%20Linux-555" alt="Windows, macOS, Linux">
<img src="https://img.shields.io/badge/%E5%BC%80%E6%BA%90-%E5%85%8D%E8%B4%B9-2ea44f" alt="开源、免费">
<img src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
<img src="https://img.shields.io/badge/%E7%BB%88%E7%AB%AF%E7%95%8C%E9%9D%A2-Ink%20%2B%20React-61DAFB?logo=react&logoColor=black" alt="Ink + React">
<img src="https://img.shields.io/badge/%E7%95%8C%E9%9D%A2-%E4%B8%AD%E6%96%87%20%2F%20English-6543ee" alt="中文 / English">
<img src="https://img.shields.io/badge/%E6%B5%8B%E8%AF%95-716%20%E9%80%9A%E8%BF%87-2ea44f" alt="716 个测试通过">
<a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License"></a>
</p>

<h3>
<a href="https://jaspinxu.github.io/Cowait/?lang=zh#film">▶ 宣传片</a> ·
<a href="#安装">安装</a> ·
<a href="#五个页面">五个页面</a> ·
<a href="#每天都有理由回来">每天都有理由回来</a> ·
<a href="#开源">开源</a> ·
<a href="#隐私">隐私</a>
</h3>

<a href="https://jaspinxu.github.io/Cowait/?lang=zh#film"><img src="docs/media/film-zh.jpg" alt="观看 76 秒的 Cowait 宣传片（英文旁白，中文字幕）" width="640"></a>

</div>

<br>

你敲下一句 prompt，Claude Code 开始读文件、改代码、跑测试，而你……盯着那个转圈的动画。
三十秒、两分钟，有时候十分钟。一天几十次，这些时间就这么没了。

已经有一波工具盯上了这段时间：有的把它做成小游戏，有的当成广告位卖，有的在旁边教你冷知识。
但它们有同一个盲点：**都在把你从工作里拉走**，而且大多按“等了多久”给奖励，
一个空转二十分钟、什么都没干成的回合，反而让人最爽。

Cowait 反过来想。等 Claude 干活时，最有价值的事是**看看它在干什么**：没人看过的 AI 代码，才是 agent 编程真正的隐性成本。
所以 Claude 每干一轮，旁边的面板就按文件列出这一轮改了什么，标题就是你当时说的那句话。
按一个键说“没问题”，或者打一句话（“这里别改成 201，前端依赖 200”），**Claude 下一步操作时就会看到，不用打断它**。
看完了，同一个面板里有四个为等待设计的小游戏（其中一个是和 AI 编程搭档共事一周的像素视觉小说）和抽认卡，而开游戏的能量，靠认真审代码来赚。

和 Claude Code 自带的 `/diff`、claudemon、sidequest、会话监控工具等有什么不同：见 [docs/compare.zh-CN.md](docs/compare.zh-CN.md)。

> [!TIP]
> 没装 Claude Code 也能先试：`cowait demo` 会模拟一个正在干活的 Claude，每个页面都能点一遍。
> Cowait 在本地运行：hook 把事件写进你硬盘上的日志，面板去读它，代码和改动不会离开你的电脑。

<details>
<summary><b>目录</b></summary>

- [功能亮点](#功能亮点)
- [安装](#安装)
- [第一次打开](#第一次打开)
- [五个页面](#五个页面)
- [每天都有理由回来](#每天都有理由回来)
- [两种货币](#两种货币)
- [开源](#开源)
- [它是怎么工作的](#它是怎么工作的)
- [命令](#命令)
- [配置](#配置)
- [隐私](#隐私)
- [开发](#开发)
- [已知限制](#已知限制)
- [License](#license)

</details>

---

## 功能亮点

<table>
<tr>
<td width="33%" valign="top"><b>按轮审阅</b><br>每一轮一个标题（你当时说的那句话）、用时、测试过没过，下面是这一轮改过的文件。同一个文件改了几次就合在一起看。<code>y</code> 通过，<code>Y</code> 整轮通过。</td>
<td width="33%" valign="top"><b>不打断也能纠偏</b><br>针对某个文件写一句（<code>n</code>），或者随时想到什么就写（<code>m</code>）。Claude 下一次调用工具时就会看到，只送给对应项目里的会话，送达后面板会告诉你。</td>
<td width="33%" valign="top"><b>看过的才算审过</b><br>只有在屏幕上停留够久的改动才算“审过”。还没看清就按下的通过照样生效，但不加能量、不计入覆盖率。团队负责人看到的数字才可信。</td>
</tr>
<tr>
<td width="33%" valign="top"><b>为等待设计的四个游戏</b><br>周五上线（像素视觉小说，一天一班）、捉虫地牢（卡牌闯关）、栈机谜题（每天一道，人人同题）、代码速打（打的可以是 Claude 刚写的代码）。一个键一步，随时能停。</td>
<td width="33%" valign="top"><b>每天都有理由回来</b><br>连续天数、三个今日任务、每天一班免费的「周五上线」、等级和 24 个成就、每周一份回顾。全都来自真实的审阅和学习，不来自挂机。</td>
<td width="33%" valign="top"><b>看懂 Claude 刚写的代码</b><br>5 个内置卡组、AI 按任意主题出题，或者直接用 Claude 刚改的代码出题考你。</td>
</tr>
<tr>
<td width="33%" valign="top"><b>按成果给奖励，不按时长</b><br>💰 金币只看 Claude 的成果：真正干活的一轮 +3，测试通过再 +10。等再久也不会多给。</td>
<td width="33%" valign="top"><b>按一个键接入，到处能跑</b><br>Windows、macOS、Linux 都能用。第一次打开按一下 Enter 就接入当前项目；<code>cowait split</code> 能在 Windows Terminal、tmux、zellij、WezTerm、kitty、iTerm2 里自动分屏。</td>
<td width="33%" valign="top"><b>放心安装</b><br>改 <code>settings.json</code> 前先备份，不碰你自己的 hooks，卸载得干干净净。hook 永远以 0 退出、几十毫秒内结束，不可能卡住 Claude。</td>
</tr>
<tr>
<td width="33%" valign="top"><b>手机就在面板里</b><br>反正都要拿起手机？「手机」页把 iPhone 或安卓的画面直接放进面板里刷。Claude 一干完，手机自动收起，面板叫你回来看改动。</td>
<td width="33%" valign="top"><b>鼠标键盘都行</b><br>每个页面、按钮、卡片和游戏都能用鼠标：点、滚轮翻、右键返回。原来的快捷键一个不少。</td>
<td width="33%" valign="top"><b>上手不费劲</b><br>三步说清楚的欢迎页，能直接打开的演示（假数据），每个页面第一次打开时有一行提示。</td>
</tr>
</table>

## 安装

配合 Claude Code 2.1.139 或更新版本使用（`claude update` 可以升级）。需要 Node.js 20 或更新版本：

```bash
npm install -g cowait-cli     # 装好后命令是 cowait
```

以后升级：`npm install -g cowait-cli@latest`。面板每天最多查一次有没有新版本，有的话会提示你；`cowait update` 也会告诉你。

<details>
<summary>从源码安装</summary>

`dist/` 已经打包好并提交在仓库里，不需要 `npm install`，也不用下载任何依赖：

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

安装脚本会校验 SHA-256，装到用户目录（不需要管理员权限），重复运行就是升级。也可以在 [Releases](https://github.com/JaspinXu/Cowait/releases/latest) 下载文件，再用它运行 `cowait install`。macOS 上下载的文件要先运行 `chmod +x cowait-darwin-arm64` 和 `xattr -d com.apple.quarantine cowait-darwin-arm64`（文件签了名但没有经过苹果公证，带隔离标记的会被 Gatekeeper 拦下；用安装脚本不需要这两步）。手动下载的文件要升级时，下载新的，再用它运行一次 `cowait install`。

### 在 Claude Code 里用 `/cowait`（可选）

一个很小的 Claude Code 插件，加一条斜杠命令：`/cowait` 在 Claude Code 旁边分屏打开面板，`/cowait close` 关掉它。它直接运行你的 `cowait` 命令：不经过模型、不花 token，Claude 正在干活时也能用。在终端里的 Claude Code 输入框里装一次：

```
/plugin install cowait --marketplace JaspinXu/Cowait
```

问是否添加这个插件市场时按 `y`，再选范围（user：所有项目）。在 shell 里装：`claude plugin install cowait --marketplace JaspinXu/Cowait`。需要 PATH 里有 `cowait` 命令（上面任何一种装法都行），以及较新的 Claude Code（在 2.1.337 上测过）。`/cowait close` 需要比 1.2.0 新的 Cowait（现在从源码装，npm 要等下一版）；在那之前在面板里按 `q`。卸载插件：`/plugin uninstall cowait`。

### 卸载

趁 `cowait` 命令还在，先把 hooks 拿掉：

```bash
cowait uninstall              # 用户配置和当前项目的 .claude/settings.local.json
npm rm -g cowait-cli          # 或者删掉独立可执行文件（见下）
```

`cowait uninstall` 会从 `~/.claude/settings.json` 和你所在的项目目录里移除 Cowait；其他项目也接入过的话，在每个项目里各运行一次。独立可执行文件：Windows 删掉 `%LOCALAPPDATA%\Programs\cowait` 并从用户 PATH 里去掉它；macOS、Linux 删掉 `~/.cowait/bin` 和链接 `~/.local/bin/cowait`。数据在 `~/.cowait`（克隆安装在它的 `data` 目录），不删就一直留着。

已经先删了 Cowait？那 Claude Code 每次触发 hook 都会报错，因为 hooks 指向的文件没了。重新装上 Cowait 再运行 `cowait uninstall`，或者从 `~/.claude/settings.json` 和项目的 `.claude/settings.local.json` 里删掉提到 `--cowait-hook` 的 hook（以及含 `--cowait-statusline` 的 `statusLine`）。

## 第一次打开

在你的项目目录里运行 `cowait split`（装了上面的插件的话，在 Claude Code 里输入 `/cowait` 也行），面板会在 Claude Code 右边分屏打开（其他终端里和 WSL 里，自己开一个窗格，在项目目录里运行 `cowait` 就行；界面按窄分屏设计，60 列以上都能用，最少要 40 列）。

第一次打开会看到欢迎页：

- **Enter**：只为这个项目接入（写入这个项目的 `.claude/settings.local.json`；在 git 仓库里会把它加进 `.git/info/exclude`，不会被提交）。新窗格常常从用户主目录打开，那里没有项目可接：欢迎页会提示你到项目目录里运行 `cowait`，或者按 **g**
- **g**：为所有项目接入（先备份 `~/.claude/settings.json` 再改）
- **d**：先看演示（假数据，不改任何设置；按 `q` 回到这里）
- **Esc**（或 **q**）：以后再说；随时可以运行 `cowait install`

每一行也都能直接用鼠标点。接入后给 Claude Code 派个活，面板就动起来了：已经在运行的会话会自己加载 hooks（Claude Code 2.1.341 实测），哪个会话没反应就新开一个。`cowait doctor` 会自检一遍（真的跑一次 hook）。

## 五个页面

`Tab`（或直接点页签）切换页面，`m` 给 Claude 留言，`a` 开关自动切换，`?` 帮助，`q` 退出。鼠标到处都能用：点按钮、点卡片、点底栏的按键提示，滚轮翻页，右键返回。开着鼠标时想选中文字，按住一个键再拖：Windows Terminal 和大多数 Linux 终端是 Shift，iTerm2 是 Option，macOS 自带的“终端”是 Fn；或者在「我 → 设置」里关掉鼠标。

### 审阅

<img src="docs/media/review-zh.png" alt="审阅页：这一轮的标题和两个文件，orders.ts 的两处修改合在一起，正在给 Claude 写一句话" width="80%">

一轮一组，最新的一轮在前。顶上是这一轮的标题（你当时说的那句话的第一行）、多久以前、用时、测试过没过，下面一排是这一轮改过的文件：
`●` 待审、`✓` 通过、`✎` 写了留言、`·` 没看就过、`–` 跳过。同一个文件在这一轮里改了几次，就按“第 1 处”“第 2 处”依次排开。

| 按键 | 作用 |
|---|---|
| `y` | 这个文件没问题，跳到下一个 |
| `n` | 写一句话给 Claude（它下一步就会看到） |
| `Y` | 整轮通过：看过的文件算审过，没看的照样通过但不算 |
| `o` | 在你的编辑器里打开这个文件，跳到改动处（点文件名也行） |
| `s` / `S S` | 跳过这个文件 / 连按两次跳过全部 |
| `←→` `[ ]` `↑↓` | 换文件 / 换一轮 / 滚动 diff |

Claude 干完一轮时，面板响铃并弹出提醒（用时、改了几个文件、测试结果、拿了多少金币），按 **Enter** 直接跳到这一轮还没看的文件。
放了一天多没人看的改动会自动归档（算跳过），待审列表不会越堆越多。

### 游戏

<img src="docs/media/friday-zh.png" alt="周五上线：周三上午，AI 编程搭档 Pip 承认它找到的 API 并不存在；两个选项，各自标着会让四个指标升还是降" width="80%">

四个游戏，都是一个键一步、随时能停，Claude 一干完就能放下：

- **周五上线**（一班 3 分钟，一天一班）：像素风视觉小说。你是五人创业公司新来的工程师，这周五要给第一家客户上线。一周里，CTO、CEO、值班运维、什么都见过的老后端、客户，还有**热情过头的 AI 编程搭档 Pip**，会轮流带着事来找你；你要让四个指标（质量、进度、士气、信任）都撑住不归零。选择会过几天才回来找你：周一让 Pip 自己合并 PR，周三你就知道它对数据库做了什么。一共 10 个结局可以收集。每天第一班免费；当天认真看过 3 个 Claude 真实的改动，就会开启**洞察**：每个选项都标出会让指标升还是降。
- **捉虫地牢**（一局 10–20 分钟）：回合制卡牌闯关，往下打穿 6 层 Bug，最后修好「栈溢出」。**海森堡虫**没被 `console.log` 观测时会躲开你的第一下，**内存泄漏团**每回合都在长大；手牌是**小黄鸭**、**git bisect**、**结对编程**、**周五发版**……裸装通关率约 44%，满装备约 94%。打通了还有更难的「加班模式」（按 `o`）。
- **栈机谜题**（2–5 分钟）：一台只有栈的老机器，按按钮让栈正好变成目标的样子。**每天一道，所有人同一题**，解出来可以复制一行不剧透的战绩分享出去；卡住了按 `h` 看提示。另外还能做练习题。
- **代码速打**（1 分钟）：照着打 5 行真实的代码。只要有素材，打的就是 **Claude 刚写的代码**，顺便又看了一遍。停下的时间不算进速度。

### 学习

<img src="docs/media/learn-zh.png" alt="学习页：AI 根据 Claude 刚做的改动出的一张卡，已翻到答案面" width="80%">

间隔重复的抽认卡，内置 5 个中英双语卡组：Git 进阶、网络与 HTTP、操作系统与并发、LLM 与 Agent、系统设计。

- `t`：输入任意主题，AI 出 12 张卡。
- `g`：AI 根据 **Claude 刚刚的改动**出题：改了什么、为什么改、哪里值得再确认。

AI 出题用便宜的小模型（Haiku）：有 `ANTHROPIC_API_KEY` 就走 API（设了 `ANTHROPIC_BASE_URL` 网关就和 Claude Code 一样发到网关），没有就用你已经登录的 `claude` 命令。想一直用 claude 命令：`cowait config llm claude-cli`。

### 手机

很多人等 Claude 时会拿起手机。「手机」页干脆把手机搬到屏幕上，这样“Claude 干完了，回来看看”这一刻还能叫到你。第一次选好手机型号，照着页面上的清单做（能自动检查的会自己打勾），然后按 **Enter** 或点 **▶ 打开手机**：Cowait 会启动投屏软件，把手机直接放进「手机」页按钮下面的空白里：没有标题栏，跟着终端移动、最小化，切到别的页面（Cowait 的或 Windows Terminal 的标签页）时自动藏起来。这是在 Windows Terminal 里；在别的终端里，窗口摆到终端旁边（先放右边，放不下就放左边，两边都放不下才盖在面板那一侧）。打开 **跟着 Claude** 后，Claude 干完或需要你时手机自动收起，你给它派下一个活时再弹回来。按 **x** 关掉手机，和点它自己的关闭按钮一样；退出面板时手机收到任务栏。

| 手机 | 电脑 | 投屏工具 | 需要准备 |
|---|---|---|---|
| iPhone | Windows | [Pane](https://github.com/teyboxv1/pane-iphone-mirror-windows)（开源，GPL-3.0；`Pane.exe` 自己下载） | iOS 27 或更高并打开开发者模式、Apple Devices 应用（要打开过一次，连接手机的服务才会运行）、第一次用数据线连 |
| iPhone | macOS | iPhone 镜像（macOS 15+ 自带） | iOS 18+、同一个 Apple 账户；给终端开辅助功能权限，Cowait 才能摆放窗口 |
| 安卓 | 都行 | [scrcpy](https://github.com/Genymobile/scrcpy)（开源） | 打开 USB 调试；Mac 上还要装 adb（`brew install --cask android-platform-tools`）；Linux 上要 X11 会话和 `xdotool` |

Cowait 自己不投屏：它只负责启动投屏软件、找到窗口、摆放、收起和弹出。只有一个例外，为了让 Windows 上的 iPhone 更清楚、更简洁：Pane 开始投屏后（Cowait 会替你按它的 Start mirroring），Cowait 用自己的窗口（一个什么都没有的 Chrome 或 Edge 应用窗口）把 Pane 的画面放进「手机」页，窗口和手机屏幕一样的比例和圆角，高质量缩放。**鼠标滚轮像手指一样滑动**，滚轮停在哪画面就停在哪（不会一甩就翻过去）；右键回主屏幕，键盘可以打字。手机上面一排是 iPhone 的按键：主屏幕、多任务、通知、控制中心、音量、锁屏，还有截图（手机原分辨率的 PNG，存在“图片/Cowait”）；按 **1**–**4**、**-**/**+**、**l**、**s** 也一样。Pane 自己那个带一堆按钮的窗口收到任务栏，但要一直开着（和手机通信的是它）。画面只在这台电脑里从 Pane 转到这个窗口，走的是带随机口令的本机地址，别的程序和网页用不了。这个窗口出不来时（没有 Chrome 或 Edge、Pane 换了推画面的方式），照旧用 Pane 自己的窗口。安卓的 scrcpy 本来就能用滚轮滑动，Android 11 及以上还会把手机的**声音放到电脑上**；iPhone 用 Pane 时声音还在手机上。

实测情况：Windows 上，iPhone + Pane（包括 Cowait 自己的 iPhone 窗口）用真 iPhone 试过：画面、滚轮、每个按键和截图；安卓用 Android 模拟器试过。macOS 和 Linux 按工具文档实现，还没在真机上试过。

**关于 Pane。** Pane 是一位开发者的新项目，`Pane.exe` 没有代码签名。接入之前我们读过 Pane 1.4.0 的源码，也把它 Release 里的 `Pane.exe`（SHA-256 `c909bc3d…cbc099b9`）拆开核对过：它确实由标签对应的源码和未改动的 PyPI 包打包而成，除了和手机通信不往任何地方发数据（第一次用时会从 GitHub 下载开发者磁盘镜像，再请苹果的签名服务器为这台手机签名，Xcode 也是这么做的）。有两个习惯还是值得保持：Pane 开着时，本机一直有一个能操作手机的服务，所以**用完请关掉手机窗口**，不要只是收起；长时间不投屏时，在 iPhone 上关掉开发者模式。Cowait 只会运行按 Pane 下载名命名的文件（`Pane.exe`、`Pane (1).exe`、`Pane-1.4.0.exe`），会显示要运行的是哪一个，并且之后一直用你第一次打开的那个（按 **p** 可以换）。

### 我

<img src="docs/media/me-zh.png" alt="“我”页：等级、连续 5 天、今日任务、本周审阅情况、成就" width="80%">

等级和经验、连续天数、今日任务、本周 Claude 干了多少活而你看了多少、成就，还有设置（语言、响铃、自动切换、留言转达、记录标题、检查更新），不用再记命令。

## 每天都有理由回来

- **连续天数 🔥**：认真审过一个文件、刷 5 张卡或者解出每日谜题，这一天就算数。只是玩游戏不算。今天还没打卡时，标题栏的 🔥 会变灰提醒你。
- **今日任务**：每天三个，一个关于审阅、一个关于学习、一个关于游戏，完成各 +2⚡。
- **等级和成就**：经验只来自有用的事（审过的文件、标出的问题、刷的卡、解出的谜题、上完的班），从“实习生”一路升到“传奇工程师”；24 个成就，从「第一眼」到「习惯成自然」。
- **每周回顾**：每周第一次打开时，告诉你上周 Claude 干了多少轮、你认真看了其中多少、标出了几个问题。

## 两种货币

| | 怎么赚 | 怎么花 |
|---|---|---|
| ⚡ **能量** | **靠你自己**：认真审过一个文件 +1，看过的文件给 Claude 写一句话 +2，刷一张卡 +1（每张卡每天只算一次），今日任务 +2，成就 +3，每天第一次打开 +5，通关地牢或撑到周五 +5，新结局 +3。没看就过、没看就写的留言、一眨眼就打分的不算 | 当天再上一班「周五上线」（2⚡）、开一局捉虫地牢（3⚡）、代码速打（1⚡）、练习谜题（1⚡）。每天第一班和每日谜题免费 |
| 💰 **金币** | **只看 Claude 的成果**：真正干活的一轮 +3，这一轮测试通过再 +10。只聊天不干活的一轮，等多久都是 0 | 捉虫地牢的永久装备：人体工学椅、降噪耳机、意式咖啡机、双显示器、机械键盘 |

## 开源

Cowait 完全开源（[MIT](LICENSE)），所有功能都免费，没有付费版，也没有账号。

欢迎一起改进它：

- **用着哪里别扭、想要什么功能**，开一个 [issue](https://github.com/JaspinXu/Cowait/issues)，说说当时在做什么、期望发生什么。
- **想直接改代码**，先跑一遍 `npm test`，再提 PR。界面改动请在 60 列宽的窄分屏里看一眼中英文两种语言，并用 `npm run media` 重录配图。
- **用 AI agent 开发**（Claude Code、Codex 等）：让它先读 [`AGENTS.md`](AGENTS.md)，约定、架构和踩过的坑都在里面。

觉得有用的话，给仓库点个 Star，能让更多用 Claude Code 的人看到它。

## 它是怎么工作的

```mermaid
flowchart LR
    CC["Claude Code"] -- "UserPromptSubmit · PostToolUse<br/>Stop · StopFailure<br/>Notification · SessionEnd" --> H["hook<br/>（永远以 0 退出）"]
    H -- 追加 --> L[("events.jsonl")]
    L -- "每 400ms 轮询" --> P["Cowait 面板<br/>审阅 · 游戏 · 学习 · 我"]
    P -- "你写的话" --> Q[("feedback/")]
    Q -- "由对应的会话<br/>原子认领" --> H
    H -- "additionalContext，<br/>或一次性拦下 Stop" --> CC
```

- **hook** 是一个没有任何依赖的小程序，Claude Code 在 6 个事件上调用它，把 payload 压成一条紧凑的事件追加到日志里。它永远不会卡住 Claude：始终以 0 退出，带 4 秒硬超时。在 Windows 上，独立可执行文件版本每次约 32 毫秒，Node 版本约 50 毫秒。
- **面板**把日志折叠成状态：会话忙/闲、每一轮的标题和文件、奖励结算、每天的统计。核心是一个纯函数 reducer，单独有测试。面板关着时发生的事，重新打开后会安静地补上，不响铃也不弹提醒。
- **你写给 Claude 的话**通过一个小文件夹传递，每条都标着它属于哪个项目、哪个 Claude 会话。改出这处代码的会话收到它；同一项目里的别的会话（另一个标签页、项目下面的 worktree 会话）要等那个会话结束、或者这条话等了 30 分钟才能接手；A 项目的话不会被送进 B 项目。子代理（Explore、Plan、后台代理）不会拿走留言，它会等主对话。工具调用之后，这些话以 `additionalContext` 送到 Claude 面前；如果 Claude 正要结束，Cowait 会**只拦一次** Stop 让它先处理；如果 Claude 已经闲着，就跟你下一条消息一起带过去。每条只送一次，hook 的回复写出去之后才删掉。
- **测试识别**：把每条 Bash 或 PowerShell 命令按 `&&`、`;`、`|` 拆成段逐段判断（`npm test`、`pnpm --filter api test`、`pytest`、`python manage.py test`、`bundle exec rspec`、`go test`、`cargo test`、`mix test` 等），再读测试框架的汇总行判断通过与否。

这套流程在 Linux 和 Windows 11 上都跟真实的 Claude Code 会话完整跑通过：留言送达后 Claude 照做了，Edit 带着真实行号进来，`npm test` 被判定为通过。

## 命令

| 命令 | 作用 |
|---|---|
| `cowait` | 打开面板 |
| `cowait split` | 在右侧分屏打开面板（Windows Terminal、tmux、zellij、WezTerm、kitty、iTerm2） |
| `cowait close` | 关掉正在运行的面板，和在面板里按 `q` 一样（在哪个终端里运行都行；Claude Code 里是 `/cowait close`） |
| `cowait install [--project] [--statusline] [--yes]` | 先列出会改哪些东西，问你确认后才动手。默认装到 `~/.claude/settings.json`，`--project` 只装当前项目；`--statusline` 同时启用状态栏（模型 · 目录 · 🔥⚡💰 · 待审数） |
| `cowait uninstall [--global \| --project]` | 从用户配置和当前项目移除 Cowait 的 hooks（或只处理其中一处），其他配置原样保留 |
| `cowait doctor` | 自检：hook 程序、配置，并真的执行一次 hook |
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
| `autoMode` | `true` | 自动切换页面：有改动先审，等得短刷卡，等得长玩游戏；Claude 在等你时停在审阅页 |
| `feedback` | `true` | 是否把留言转达给 Claude（关掉后 `n` 只在本地标出，不发送） |
| `bell` | `true` | Claude 完成或需要你时响铃 |
| `promptTitles` | `true` | 记录你每条消息的第一行作为这一轮的标题（只存本机） |
| `updateCheck` | `true` | 每天最多查一次 npm 上有没有新版本 |
| `runCost` | `3` | 开一局捉虫地牢要几 ⚡，`0` 为免费畅玩 |
| `shortWaitSec` | `45` | 预计等待短于这个秒数时用刷卡代替游戏 |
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

**存在本机的**：事件日志（面板开着时超过 2MB 自动清理；面板关着时 hook 在超过 8MB 时另起一个新文件，只留上一个）、面板状态、每一轮你消息的**第一行**（最多 60 个字，作为标题；可以关掉）、Claude 的改动（截断到几千字以内）、留言、AI 生成的卡组。
**不会存的**：你消息的其余部分、Claude 读过的文件内容、Claude 运行的命令和命令输出（只记一条命令是不是在跑测试、过没过）。
**只有你自己能读**：macOS 和 Linux 上数据目录建成 `0700`、里面的文件 `0600`，同一台电脑上的其他账号读不到（旧版本建的、对别人开放的目录，打开面板时会收紧）。Windows 上由你的用户目录权限保证。

**会联网的只有这两件事，都可以不用**：每天最多一次去 npm 查新版本（`updateCheck`）；你让 AI 出题时把主题或最近几处 diff 发给模型（走 claude 命令时只是一次纯文本请求：不带工具、MCP 服务器和 hooks，也不留会话记录）。没有账号、没有统计、没有遥测、没有广告。

## 开发

用 AI agent（Claude Code、Codex 等）接手开发时，先读 [`AGENTS.md`](AGENTS.md)：约定、架构、踩过的坑、路线图都在里面。每一轮改进的完整经过在 [`docs/history/`](docs/history/)。

```bash
npm install       # 只装开发依赖（TypeScript、Ink、React、esbuild、Vitest）
npm test          # 先打包，再跑 716 个测试：hook 协议、留言路由、按轮审阅、进度系统、四个游戏、鼠标点击、手机窗口、60 列窄屏界面
npm run build     # 类型检查 + esbuild 打包成 dist/cli.js 和 dist/hook.js（已提交，clone 下来就能用）
npm run compile   # 用 Bun 编出五个平台的独立可执行文件到 release/
npm run media     # 用真实面板重新录制 docs/media 里的配图（需要 Chrome 或 Edge，以及 ffmpeg）
node dist/cli.js demo
claude plugin test plugin   # /cowait 插件自己的测试（要装 Claude Code）
```

打 `v*` 标签会触发 GitHub Actions：跑测试、编出 Windows / macOS / Linux 的独立可执行文件并签名、发布 Release，配置了 `NPM_TOKEN` 时同时发布到 npm。

```
src/
  hook.ts / events.ts   Claude Code 调用的 hook（无依赖，快路径）和事件格式
  feedback.ts           留言队列：原子认领，按项目和会话投递
  engine/               reducer（按轮分组）、经济、进度（连续天数/任务/成就/回顾）、等待预测、存储
  game/                 周五上线（剧本、引擎、像素画）、捉虫地牢、栈机谜题、代码速打（纯函数、带种子、可序列化）
  learn/                间隔重复、内置卡组、AI 出题
  ui/                   Ink 组件：App、Review、Game（列表）、Friday、Pixel、Dungeon、Puzzle、Sprint、Learn、Me
  report.ts             审阅报告（HTML / Markdown）
  install.ts / update.ts / runtime.ts   接入 Claude Code、升级、独立可执行文件
scripts/                打包、编译、安装脚本、录制配图
```

## 已知限制

- **需要第二个窗格。** Claude Code 占着自己的终端，Cowait 只能待在旁边。
- **在一轮快结束时留的话，会让 Claude 多跑一轮。** Stop hook 就是这样让它处理你的意见的。不想要可以在设置里关掉留言转达。
- **被你中断的回合。** 按 Esc 打断时 Claude Code 不会发 Stop 事件，Cowait 会在静默 15 分钟后把会话标为空闲。
- **“看过”是启发式判断。** 只看改动在屏幕上停留了多久，不知道你的眼睛在看哪。
- **测试识别是启发式的。** 不认识的测试工具会被当成普通命令（不加奖励，也不扣）。
- **同一时间只能开一个面板。** 用锁文件防止第二个面板重复结算奖励。
- **「手机」页要挪动别的程序的窗口。** macOS 上要给终端开辅助功能权限，并允许它控制 System Events 和访达（第一次会弹窗问）；Linux 上要 X11 会话和 `xdotool`（再装上 `wmctrl`，按 `x` 就像点关闭按钮那样关掉 scrcpy；Ubuntu 自带的 xdotool 做不到）。移动不了窗口时，这一页会说明原因，而不是照样启动投屏程序。投屏本身由 Pane、iPhone 镜像或 scrcpy 负责。

## License

[MIT](LICENSE)

打包进 `dist/cli.js` 的第三方库（Ink、React 和它们的依赖）保留各自的许可证，都是 MIT、ISC 或 BSD；它们的版权声明在 [`dist/THIRD_PARTY_LICENSES.txt`](dist/THIRD_PARTY_LICENSES.txt)，由构建脚本生成并检查。独立可执行文件里还带着 Bun 运行时，每个 Release 附带的 `THIRD_PARTY_LICENSES.txt` 也包括它。宣传片的配乐是 melodyayresgriffiths 的[「Funky Friday Night」](https://pixabay.com/music/video-games-funky-friday-night-chiptune-upbeat-electronic-synth-90s-happy-160030/)，按 Pixabay Content License 使用，不在 MIT 许可范围内。

Cowait 是独立项目，和 Anthropic、Apple、Google 以及 Pane、scrcpy 的作者都没有关联，也没有得到他们的认可。Claude 和 Claude Code 是 Anthropic 的商标；iPhone 和 iPhone 镜像（iPhone Mirroring）是 Apple Inc. 的商标；Android 是 Google LLC 的商标。这里提到它们只是为了说明 Cowait 能和什么一起用。
