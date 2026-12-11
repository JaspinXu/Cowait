# AGENTS.md — Cowait 接手指南

> 给接手这个项目的 AI agent / 新账号看的。读完这一份就能无缝继续。
> 来龙去脉在 `docs/history/`：
> [创立会话](docs/history/2026-11-01-founding-session.md)（市场调研、每个决定为什么这么做）、
> [第一轮整体优化](docs/history/2026-11-01-optimization-pass.md)（0.2.0）、
> [1.0.0 与开源](docs/history/2026-11-01-launch-pass.md)（按轮审阅、留存系统、三个游戏、打包分发；最后决定开源、不做付费）、
> [周五上线](docs/history/2026-12-07-friday-ship.md)（借鉴之前做过的网页视觉小说，做成终端里的像素视觉小说）、
> [鼠标与手机页](docs/history/2026-12-07-mouse-phone.md)（降低上手门槛、全鼠标操作、把手机投到面板旁边）、
> [发布前加固](docs/history/2026-12-08-release-hardening.md)（按“明天交给上万用户”的标准全面审查：83 条问题分 8 组并行修复，真实 Claude Code 端到端验证）、
> [手机放进手机页](docs/history/2026-12-09-phone-on-tab.md)（不 fork Pane，Cowait 自己的 iPhone 窗口；安卓模拟器实测）、
> [宣传片](docs/history/2026-12-10-promo-film.md)（76 秒，面板画面从真实面板录，官网和 README 都放了；另做了一条给抖音、小红书、B 站的中文配音竖屏版，用户看过觉得一般，暂不发）、
> [许可证复核](docs/history/2026-12-10-licenses.md)（MIT 仍最合适；补上打包进去的第三方库和 Bun 的许可证声明）、
> [Python 环境迁移](docs/history/2026-12-11-python-migration.md)（本机从 Anaconda 3.11 换到 Miniforge 3.13：宣传片的脚本都实测过）。
> 和用户沟通用**中文**。

---

## 1. 一句话

Cowait 是放在 Claude Code 旁边分屏里的终端面板，把等 Claude 干活的时间变成有用的时间。五个页面（键盘和鼠标都能操作）：
**审阅**（按 Claude 的“轮”列出改了哪些文件，`y`/`n`/`Y`，写一句话 Claude 下一步就看到）、
**游戏**（周五上线：像素视觉小说；捉虫地牢、栈机谜题、代码速打）、**学习**（抽认卡，含“用 Claude 刚写的代码出题”）、**手机**（把 iPhone/Android 投屏窗口摆到面板旁边，Claude 干完自动收起）、**我**（等级、连续天数、今日任务、成就、设置）。
经济：⚡ 能量靠你认真审代码/刷卡/任务赚、用来玩游戏（先审后玩；没看就过不算）；💰 金币只看 Claude 的成果（干活 +3、测试通过 +10）。
产品主线：审阅是核心，游戏和学习是奖励；激励必须对齐；审阅覆盖率必须可信；留存靠“每天都有理由回来”（连续天数、每日谜题、任务、周回顾），而不是挂机奖励。
**开源、免费、没有付费版**（MIT，用户 2026-11-01 决定，2026-12-10 复核过）：不要再加付费墙、许可证或“Pro”之类的东西，除非用户主动提出。

## 2. 当前状态（2026-12-11）

| 项 | 状态 |
|---|---|
| 版本 | **1.3.0**（2026-12-09：手机放进手机页、Windows 上 Cowait 自己的 iPhone 窗口（滚轮、手机按键、截图，真 iPhone 实测）、`/cowait` 插件和 `cowait close`、周五上线在窄面板也画立绘）；之前是 1.2.0（2026-12-08，鼠标、新欢迎页、手机页、发布前加固）、1.1.0（2026-12-07，周五上线）、1.0.0（2026-11-01）。之后的改动写进 `CHANGELOG.md` 的 Unreleased，用户没说发就不发 |
| 仓库 | **公开** `https://github.com/JaspinXu/Cowait`，MIT 开源（仓库名首字母大写是用户要求） |
| npm | 包名 **`cowait-cli`**（命令仍是 `cowait`），**1.3.0 已于 2026-12-09 发布**（用户本人两步验证；和 `v1.3.0` 标签逐字节一致，sha1 `c6317253…`；从 npm 装到干净目录实测 `--version`、hook、`close`、`doctor` 都通过）；1.2.0 是 2026-12-08，1.1.0 是 2026-12-07，1.0.0 是 2026-11-01。npm 页面上的 README 是发布时那一版，之后的改动要等下次发版才同步，1.0.0 从 npm 装到干净目录实测可用（`--version`、`doctor` 的 hook 实测都通过）。`cowait` 被 npm 拒了：和一个已有的空包 `co-wait` 太像（npm 防仿冒规则），用户选了 `cowait-cli`。npm 账号 `jaspin`，开了两步验证 |
| 测试 | 716 个（`npm test`，每个平台按平台跳过约 6 个）。UI 测试按坑 17/26 等画面再按键，2026-12-10 整套在本机连跑两次全过（修了手机页一个满载时会挂的用例：底栏比按钮行晚一帧）；CI 上失败的用例仍自动重试 2 次 |
| 分发渠道 | npm（见上）和从源码装（`git clone` + `npm install -g .`）。**官网已上线** https://jaspinxu.github.io/Cowait/ （Pages 用 Actions 部署，改 `site/` 或 `docs/media/` 就会自动发布；有 `llms.txt`、站点地图、schema.org 结构化数据）。**独立可执行文件已发布**：GitHub Release 最新是 `v1.3.0`（每版 5 个平台 + 安装脚本 + SHA256SUMS + THIRD_PARTY_LICENSES.txt（v1.3.0 的是 2026-12-10 补传的，那时打包内容和现在一致；npm 上的 1.3.0 没有，下次发版才带），Linux x64 和 macOS arm64 冒烟测试通过；1.0.0 的 Windows 版从 Release 用 install.ps1 装到测试目录实测通过）。发布标签：用户明确说"发"之后 Claude 可以推（1.1.0、1.2.0、1.3.0 都是这样），没说就不要推 |
| 可被找到 | 统一叫 “Cowait for Claude Code”；`docs/compare.md`（+ zh-CN）和同类工具对比；仓库描述、话题、主页都设好了。awesome-claude-code：用户 2026-12-07 本人提交了 [#3923](https://github.com/hesreallyhim/awesome-claude-code/issues/3923)（分类 Session Monitors，机器人验证通过，等维护者审核；**规则要求真人提交**，Claude 只能预填表单）；Product Hunt、Google/Bing 收录由用户本人做过 |
| 付费 | **没有**。1.0.0 开发中做过一版 Polar 许可证和 Pro/Team 方案，用户决定开源后整体删掉了（在 git 历史里，提交 `a99641e` 之后） |
| 独立可执行文件 | Bun 编译。Windows x64 版在用户电脑上实测通过（面板、hook、doctor、install）；Linux x64 和 macOS arm64 在 v1.0.0 的 release workflow 冒烟测试里运行通过；linux-arm64、darwin-x64 只编译过、没运行过（本机 WSL 坏了） |
| 用户电脑上的安装 | **2026-12-10 为做宣传片、2026-12-11 为适配 Python 环境迁移各重新 clone 过一次，每次做完都整体清理了（`G:\Cowait` 进了回收站）；没有全局链接、没装 hook、没有 `~/.cowait`。** 之前：**2026-12-09 项目暂告一段落，本地整体清理了**：`G:\Cowait`、全局 `cowait` 链接、测安卓用的 `G:\android`（SDK、模拟器、scrcpy）和 `~/.android`、Pane 审查材料 `G:\paneaudit`、旧会话记录都删了（不可再生的进了回收站）。**再开发时**：`git clone https://github.com/JaspinXu/Cowait G:\Cowait` → `npm install --cache G:\Cowait\.npm-cache` → `npm install -g G:\Cowait`（`cowait` 命令指向 clone）→ 在 `G:\Cowait` 里 `cowait install --project`。别同时 `npm i -g cowait-cli`：两个包都提供 `cowait` 命令会冲突 |
| 数据目录 | `G:\Cowait\data`（clone 安装数据跟着程序走；npm 和独立可执行文件用 `~/.cowait`） |
| **用户全局 Claude Code 配置** | **没装**。`C:\Users\19826\.claude\settings.json` 没动过；改全局之前必须再问用户 |
| 项目级安装 | 重新 clone 后在 `G:\Cowait` 里 `cowait install --project`（写 `.claude/settings.local.json`，已 gitignore） |
| 使用方式 | 用户在 Windows Terminal 里开 Claude Code，`cowait split`（或插件的 `/cowait`）把面板开在右边 40%，用 Cowait 开发 Cowait |
| `/cowait` 插件 | `plugin/`（Claude Code 插件，只有一个 hooks 模块 `plugin/hooks/register.ts`）+ 仓库根目录 `.claude-plugin/marketplace.json`，别人用 `/plugin install cowait --marketplace JaspinXu/Cowait` 装。`/cowait` 跑 `cowait split`、`/cowait close` 跑 `cowait close`（`$.process.run`，不经模型、不花 token，`immediate` 所以 Claude 干活时也能用）；Windows 上用全路径 `cmd.exe`（npm 装的是 `cowait.cmd`）并设 `NoDefaultCurrentDirectoryInExePath=1`；找不到命令时提示安装，1.2.0 没有 `close` 时提示更新。2026-12-08 在 Claude Code 2.1.337 + Windows Terminal 实测打开、关闭、已在运行、用法提示都对。插件有自己的版本（`plugin/.claude-plugin/plugin.json`），改了插件要升版本，别人 `claude plugin update` 才拿得到 |

## 3. 必须遵守的约定

- **产品名中英文都只叫 Cowait。**
- **改 `~/.claude/settings.json`（全局）之前必须得到用户明确同意。** 默认用 `--project`。
- **对外发布的动作一律先问用户**：npm publish、打 release tag、开 GitHub Pages。仓库是公开的：提交前确认没有密钥、本机隐私信息以外的东西（这份文件里的本机环境说明是用户同意公开的工作笔记）。
- **一切放 G 盘。** 用户 C 盘快满了。npm 缓存 `G:\Cowait\.npm-cache`；Bun 的跨平台运行时缓存在 `node_modules/.cache/bun`（约 380 MB，`compile.mjs` 设的）；录图临时文件在 `data/.media`（录完自动删）；草稿放 `data/scratch`（gitignore 了）。
- **npm**：实测 npm 上的包要装到一个有自己 `package.json` 的目录（`data/scratch` 里也要先建一个），否则 npm 往上找到 `G:\Cowait`，把包当依赖写进仓库的 `package.json`/lock（2026-12-09 踩过，已还原）。用户 registry 是 npmmirror，`npm install <包>` 会把 lock 里的 `resolved` 改成 npmmirror，提交前改回 `registry.npmjs.org`。在 Claude 桌面应用（`claude.exe`）里会遇到 `EALLOWSCRIPTS`，换到用户终端里的会话做。
- **`dist/` 已提交**：改了 `src/` 一定要 `npm run build`（或 `npm test`）并把 `src/` 和 `dist/` 一起提交；用户 `git pull` 就生效。
- **在 `G:\Cowait` 里开发 Cowait**：hook 就是本项目的 `dist\hook.js`，每次打包都会替换它。改坏了 `git checkout dist/`。正在运行的面板用的是启动时的代码，要看新效果得 `q` 再 `cowait split`（面板单实例，旧的不关新的起不来）。
- 每次改进后：跑测试 → 提交 → **推到 GitHub**。提交身份 `Zhaobin Xu <sea.xuo@gmail.com>`，加你所在环境要求的 AI 署名行。
- 仓库命名不要连字符/下划线；不留过程文件和一次性脚本；**删文件前先告诉用户删哪些**。
- README 保持双语风格（居中标题 + 动图 + 徽章 + 导航行 + 叙事开头 + 三列亮点表），中英文同步改；徽章和“开发”一节里的测试数跟着改。
- **配图**：浅色背景，不做暗色版本，不加角落小标注，能合并或删掉的就合并/删掉。`docs/media/` 全部由 `npm run media` 从真实面板录出来，界面改了就重录；例外是宣传片 `film-*`，由 `promo/` 渲染（见 `promo/README.md`），界面、功能或数字变了要核对台词、重录 `promo/film/panel.json` 再重渲。中文竖屏版（`render.mjs --cut zh`，中文旁白在 `promo/voice/zh/`、面板在 `panel.zh.json`）的成片和封面不进仓库；改了 `lib.js`/`film.js` 要抽帧核对英文片没变。官网 `site/` 也是浅色。
- **记录每轮标题是有意改变的隐私边界**：hook 只存你消息的第一行（最多 60 字），只在本机，`promptTitles=false` 时一个字都不存（有测试）。别再往日志里存更多 prompt 内容。
- **手机页只启动和摆放别人的程序**：不打包、不下载、不替用户运行 Pane.exe（GPL，用户自己下载），画面不经过 Cowait，这样 Cowait 才能保持 MIT。**打包进 `dist/` 的库**：`build.mjs` 把它们的许可证全文写进 `dist/THIRD_PARTY_LICENSES.txt`（随 npm 包发出），白名单（MIT/ISC/BSD/Apache-2.0/0BSD，`scripts/notices.mjs`）以外的许可证或拿不到许可证文本的包会让构建失败：加依赖撞上了就换库，别直接改白名单；npm 包里没有许可证文件的（如 `yoga-layout`）在 `COPYRIGHT` 里补版权行。Release 附带加了 Bun 一节的同名文件（`compile.mjs` 写）。宣传片配乐是 Pixabay Content License，不归 MIT（README 写了）。Pane 1.4.0 已做过静态审查（2026-12-07，结论见 README“关于 Pane”）：exe 与源码和官方 PyPI 包一致、不外传；发现一个本地服务的问题，**按 Pane 的 SECURITY.md 私下报告，细节不要写进这个公开仓库（2026-12-09 已用用户的 Gmail 私下发邮件给维护者：Pane 仓库没开 GitHub 私密报告；等对方回复；审查材料 `G:\paneaudit` 已随本地清理进了回收站，发出的邮件在用户 Gmail 的已发送里）**。Pane 出新版本时，README 里的版本和哈希要跟着重新核对。
- 用户偏好“能用浏览器做的就用浏览器做”；GitHub 操作用已登录的 `gh`（JaspinXu）；需要插画时用用户电脑上的 Codex。

## 4. 用户电脑环境（Windows 11）

| | |
|---|---|
| 用户目录 | `C:\Users\19826`（设备名 xusea） |
| Shell | Windows PowerShell **5.1**；Claude Code CLI 跑在 Windows Terminal 里（`WT_SESSION` 有值） |
| Node / npm | v24.22.1（`D:\nodejs`）/ npm 11.18.0，registry 是 npmmirror |
| git | 2.55，`core.autocrlf=true`（仓库有 `.gitattributes` 强制 LF） |
| 已装 | `gh`、`claude`、`codex`；ffmpeg（`D:\ffmpeg\bin`，在 PATH 里）；Python 3.13（Miniforge 的 `pytorch_env`，PATH 上的 `python` 就是它；2026-12-11 从 Anaconda 3.11 迁移，见 [docs/history/2026-12-11-python-migration.md](docs/history/2026-12-11-python-migration.md)）。**Bun 没装**，用 `npx --cache G:\Cowait\.npm-cache bun@1.4.4`（`compile.mjs` 会自己找）。WSL 的 Ubuntu 坏了（vhdx 丢了） |
| 浏览器 | Chrome 在 `%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe`；也有 Edge |
| 字体 | Consolas、微软雅黑、Segoe UI Emoji；没有 Cascadia |
| 磁盘 | G: 约 36 GB 空闲；C: 约 27 GB 空闲（2026-12-11） |

PowerShell 5.1 的坑：`Set-Content -Encoding utf8` 写 BOM（JSON 读取已兼容）；不支持 `<` 重定向；管道捕获的中文会乱码（真实终端正常）；`ConvertFrom-Json` 解析大 `state.json` 会失败（用 Node）；调 Claude Code 用 `claude.cmd`。
无头 Chrome 截图：要用 `Start-Process -Wait`（直接 `&` 调用会立刻返回）；窗口最小宽度约 500px，窄于这个的截图会被裁，不是页面的问题。

## 5. 架构

```
Claude Code ──hooks──▶ hook（dist/hook.js 或 cowait hook）──append──▶ data/events.jsonl ──poll 400ms──▶ 面板（Ink TUI）
     ▲                       │                                                                         │
     └── additionalContext / ┘◀── 按会话/项目原子认领 ── data/feedback/*.json ◀──────────────────── 你写的话（n / m）
         一次性拦 Stop
```

- **Hook 事件**：`UserPromptSubmit`、`PostToolUse`（matcher `*`）、`Stop`、`StopFailure`（API 出错停下：额度、过载等，面板立刻提示、这一轮不给金币）、`Notification`（只有 `permission_prompt`、`idle_prompt`、`elicitation_*` 才算“Claude 需要你”）、`SessionEnd`。Claude Code 自己送进来的消息（子代理回报 `<agent-message …>`、后台任务通知）也会触发 `UserPromptSubmit`：记成不带文字的 `sys` 事件，进行中的一轮不拆开。故意**不**挂 `PreToolUse`。参数里带标记 `--cowait-hook`，安装/卸载靠它识别。**写成 exec form**：`{"type":"command","command":"<node>","args":["<root>/dist/hook.js","--cowait-hook"]}`（独立可执行文件是 `"<exe>"` + `["hook","--cowait-hook"]`），Claude Code ≥ 2.1.139 不经 shell 直接启动。1.1 及以前写的是一行命令 `"<node>" "<hook.js>" --cowait-hook`：Claude Code 用 PowerShell 跑 hook 时（没装 Git Bash，本机装了也是）PowerShell 把带引号的第一个词当字符串，**一个 hook 都不跑**。面板启动时 `refreshHooks` 把旧写法原地升级（只在 Windows、Claude Code 够新时；备份进 `<数据目录>/backups`），`doctor` 会标出旧写法和太旧的 Claude Code。状态栏没有 exec form，用 `portableCommand`（Windows 上程序路径不加引号，有空格就用 PATH 里的名字），PowerShell 和 Git Bash 都能跑。所有 settings 备份都放 `<数据目录>/backups`，不放项目的 `.claude/` 里（git 不忽略，可能被提交）。
- **hook 的铁律**：无第三方依赖、永远 exit 0、4 秒硬超时、只在有留言要转达时才输出。`COWAIT_INTERNAL=1` 时什么都不做。Windows 上退出前要等 `stdout.write` 回调。`hook.ts` 的入口判断靠 esbuild define `__COWAIT_HOOK_ENTRY__`（否则 cli 包里也带着 hook 代码，每条命令都会触发一次 hook）。延迟：Windows 独立可执行文件约 32 ms，`node dist/hook.js` 约 50 ms。
- **命令改的文件**（`shelledits.ts`）：Claude 常用 Bash/PowerShell（`sed -i`、脚本、生成器）改文件，Edit 工具的 payload 里没有这些。`PostToolUse` 的 Bash/PowerShell 事件之后，hook 用 `git status --porcelain -z` 找 mtime 落在 `[现在 - duration_ms - 1.5 s, 现在 + 1.5 s]` 的文件，`git diff HEAD` 拿差异（新文件整个读），记进事件的 `edits`，面板给每个文件一张 `kind: shell` 卡（标“命令改的 · 对比上次提交”）。只读命令（`ls`/`cat`/`grep`/`git status`/`Get-Content`…，有 `>` 重定向、反引号、`$(`、`{` 就不算只读；`env`、`sort -o`、`uniq 入 出`、`xxd 入 出`、`tree -o`、`git --output` 这类“看着只读其实会写”的在 `WRITES_WITH` 里）不查；`git diff HEAD` 失败时只有确认没有 HEAD（`rev-parse --verify` 返回 1）才把已跟踪文件当新文件，其他失败（超时、对象坏了）这些文件不出卡，绝不把改动显示成新建；git 单次超时 2.5 秒、整次检查最多 3.2 秒；一小时内 `git status` 超时两次的仓库，这一小时里不再查（`<数据目录>/slowgit/` 记超时的时间点）。项目里未跟踪的子仓库（`?? dir/` 且里面有 `.git`，不是 submodule）也会查，最多 3 个，但只查 `plainRepo` 的：`.git` 是普通目录、config 里没有 fsmonitor/filter/include（解压来的压缩包可能带恶意 `.git/config`，git status 会执行 fsmonitor 和 clean filter，2026-12-08 本机复现过），查的时候还加 `-c core.fsmonitor=false`。状态循环用 `lstat`，命令建的符号链接不跟进去读。二进制文件出一张不显示内容的卡（`noText: 'binary'`）：git 只认含 0 字节的文件为二进制，所以另外用 `looksBinary` 看前 8 KB（有 0 字节，或超过三成是乱码/控制字符；Latin-1、GBK 这类别的编码的文本文件仍算文本）判断新文件和改过的文件；超过 256 KB 的新文件是 `noText: 'large'`。命令卡带文件的 `mtime`：同一轮里这个文件的卡最近一次记录时间（`last ?? t`）不早于它，说明是前一个 Edit/Write 写的、命令没再动，reducer 直接跳过（往前多看的 1.5 秒会把它带进来）。代价：Windows 上可能写文件的命令 hook 从约 80 ms 变成约 250 ms（主要是启动 git）。已知限制：命令删掉/改名的文件不出卡；差异对比的是上次提交，之前几轮没提交的改动会一起出现。
- **按轮审阅**（`engine/reducer.ts`、`ui/Review.tsx`）：`prompt` 事件开一个 `TurnMeta`（`key = sid@turnStart`，`title` 来自事件的 `p`），同一轮里同一个文件的修改合到一张卡的 `more` 里（每卡最多 20 处）。面板按轮分组、**最新的一轮在前**，选中项按卡片 id 记（不按下标，新改动进来光标不会跳）。旧版本存下的没有 `turn` 的卡片，`normalizeState` 按会话和 10 分钟静默切成轮。
- **诚实审阅**：`Review.tsx` 的模块级 `dwell` 累计每张卡当前内容（`id:处数`）**真正显示在屏幕上的时长**（切走、看帮助时暂停）。`y` 和 `Y` 都用 `isSkim(改动行数, 显示时长)` 判断：不够就算“没看就过”（通过但不加能量、不计覆盖率）。整轮每个文件都真看过 → `fullTurn`（每轮只奖励一次，`TurnMeta.full`）。放了 24 小时没人看的卡由 `sweep` 归档成跳过（`totals.expired`）。
- **进度**（`engine/progress.ts`）：调用方用 `track(s, 活动)` 记今天的 `DayStat`（`state.days`，留 120 天）和 XP；App 的 `update()` 之后调用 `settleProgress` 发放任务/成就/升级并返回事件（第一次 settle 时 `level === 0`，已经满足的成就静默发放，不刷屏）。连续天数只认“有用的一天”：审过 ≥1 个文件、刷 ≥5 张卡、或解出每日谜题。今日任务按日期哈希挑：审阅/学习/游戏各一个。周回顾：每周第一次打开时显示上周（`lastRecap` 记已显示的周）。
- **留言**：每条带 `cwd` 和 `sid`；`claimNotes(cwd, sid)`：认领靠 `wx` 独占创建 `.claim` 文件（几个工具同时跑也只送一次，60 秒没删的认领算过期）；带 `sid` 的留言只给那个会话，除非它已结束（`SessionEnd` 记在 `<数据目录>/ended/`）或留言超过 30 分钟；不带 `sid` 的只拿当前目录等于或在留言项目之内的，**不拿父目录的**；子代理（payload 里有 `agent_id`）**不拿**留言。hook 的输出写成功之后才删留言。解析失败改名 `*.unreadable`，绝不静默删除。送达：`PostToolUse`/`UserPromptSubmit` 用 `additionalContext`；`Stop` 时 `stop_hook_active` 为假就 block 一次。
- **面板外壳**（`ui/App.tsx`）：五个页面 + 三个浮层（欢迎页 `welcome`、周回顾 `recap`、帮助 `help`）。底栏只有一行：当前页面通过 `useHint` 上报的按键提示 + `? 帮助`；打字/速打时不显示 `? 帮助`。提示（toast）分两种：反馈（`✓ +1⚡`）立即替换上一条反馈；奖励（任务、成就、升级、新版本）排队，并且用 `setTimeout(0)` 排在调用方自己的反馈之后。完成提醒带 `turn` 时按 Enter 跳到那一轮（`focusTurn`）。每个页面第一次打开时顶上有一行黄色提示（`state.tips` 记看过的页面），第一次按键或点击就消失。欢迎页的 `d` 让 `cli.ts` 的 `runPanel` 先退出当前面板、在 `data/demo` 跑演示（`back` 模式），演示结束再打开真面板（`panelOnce` 循环）。
- **鼠标**（`ui/mouse.tsx`）：`installMouse` 打开 SGR 鼠标上报、给 stdin 的 `read` 打补丁，把 `ESC [ < b ; x ; y M` 从按键流里拆出来；`Click` 组件记下自己在屏幕上的矩形（Yoga 布局算出来的），`dispatchMouse` 先命中测试再通知 `watchMouse`（先后顺序不能反：提示消失会让布局上移）。没点中任何东西时滚轮 = 上下键、右键 = Esc。底栏的按键提示也能点（`pressKey` 把按键注入 stdin）。`cfg.mouse=false` 关掉（拖动才能选中文字）。
- **手机页**（`phone.ts`、`winctl.ts`、`ui/Phone.tsx`）：Windows + iPhone 用 Pane，Mac + iPhone 用 iPhone 镜像，Android 用 scrcpy（Linux 没有 iPhone 方案）。`detect` 查装没装、连没连（Apple 那项看的是 usbmuxd 的 27015 端口有没有人听，和 Pane 一样：商店版 Apple Devices 装了但没打开过时服务不跑，`appleIdle` 给出打开它的 `shell:AppsFolder\…!App`）（`phone.detect` 可替换，测试和录图用固定结果），`steps` 生成清单（ok/todo/manual）。`PhoneSession` 启动程序（detached）、等窗口出现、放进手机页（见下一条；做不到时摆到终端旁边：`dock` 先右边，再左边，都放不下才盖在面板上），跟着 Claude：`turn_done`/`attention` 收起，下一轮开始时只把**自己收起的**窗口不抢焦点地放回来。窗口控制 `winctl.ts`：Windows 是常驻的 PowerShell 助手（`Add-Type` 的 C#，按行收发命令，EnumWindows/SetWindowPos TOPMOST/ShowWindow），找面板所在终端靠 `AttachConsole(面板 pid)` → `GetConsoleWindow` → `GetAncestor(GA_ROOTOWNER)`；macOS 用 osascript（要辅助功能权限），Linux 用 xdotool（关窗口按 `windowquit` → `wmctrl -c` → `windowclose` 的顺序：Ubuntu 的 xdotool 3.20160805 没有 `windowquit`，`windowclose` 是销毁窗口、程序因 X 错误退出）。窗口标题用 Base64 传给助手（PowerShell 按控制台代码页读输入，Pane 标题里的“—”会变乱码）；Pane 按完整标题前缀 `Pane — ` 找（Chrome 的窗口类所有 Chromium/Electron 应用都用）。`PhoneSession` 的收起/放回/摆放/同步用 promise 链串行（Claude 干完又马上开工时两个操作会撞车）。用户选过的 Pane.exe 不见了就让用户重选，不自动换成别的下载。实测：Windows + Pane 用真 iPhone、Windows + scrcpy 用 Android 模拟器；macOS、Linux 没试过。
- **手机放进手机页**（2026-12-09，只在 Windows Terminal）：`Phone.tsx` 把按钮下面空白的格子范围（`slot`）报给 `PhoneSession`；助手用 UI Automation 找面板所在的 `TermControl`（第一行以 `Cowait` 开头、大小和面板差不多），由 `Cowait`/`owait` 两段文字的起点算出格子大小（**范围的矩形比文字宽一格**），`onPanel` 按手机宽高比算出像素位置（安卓读 `adb shell wm size`）。`Dock`：去掉标题栏和边框（浏览器自己画的边框用 `SetWindowRgn` 裁成圆角矩形，`inset` 是页面量出来的）、owner 设成终端窗口（跟着最小化、不盖住别的程序），跟随线程每 30 ms 对齐位置、**裁剪区域不见了就重新裁**（`GetWindowRgnBox`；2026-12-09 用户截图里出现过标题栏压在按钮上，没查出是谁清掉的，Chrome 对主题/设置/DWM/激活等消息都不会清，所以靠跟随线程兜底；`recuts` 命令可查重裁了几次）、约每秒三次看终端标签页还在不在前台。助手进程意外退出后 `WindowsCtl.lost()` 返回一次 true，`PhoneSession.sync` 据此重新 dock。手机页上面几行（`topRef`）的实际高度决定手机从哪一行开始（按键行窄屏会折成两行）。`x` 发 WM_CLOSE。面板退出前 `letGoOfWindows` 关掉助手的输入并等它退出：助手读到输入结束就把窗口放回成普通窗口、收到任务栏（Node 退出时会结束子进程，不等就来不及）。**iPhone 用 Cowait 自己的窗口**（`phoneview.ts`）：Pane 开始投屏后（本机 8766 端口的 `/codec` 能读），Cowait 在 127.0.0.1 起一个带随机口令路径的小服务（只认自己的 Host、Origin 只能没有或同源），把 Pane 推流服务的 `/codec`、`/stream.bin` 和触控/按键接口转给一个页面，用 Chrome/Edge 的 `--app` 窗口（独立 profile `<数据目录>/phone-window`）打开：WebCodecs 解码、按物理像素高质量缩放，右键 = Home；Pane 自己的窗口最小化。页面出不来就退回 Pane 的窗口。窗口比例用 `/codec` 报告的屏幕尺寸（`viewer.shape()`）。**滚轮**（`WHEEL_JS` 的 `wheelDrag`，单独可测）：手指每 16 ms 最多走屏幕 1.2%、滚轮停 120 ms 后原地按住约 100 ms 再抬起；直接跳到位再抬起会被 iOS 当成快速一划（实测旧方式抬起后画面又滑了 1100 多像素，短视频直接翻到下一条）。**手机按键**（`viewer.press`）：Node 直接 POST 到 Pane 推流服务的 `/button`（`{name, state:'press'}`），多任务 = Home 连按两次、通知/控制中心 = 从屏幕最顶边左/右往下划（`/touch`）；**截图**（`viewer.shot`）：页面通过 `events`（SSE）收到请求，把当前帧按手机原分辨率画成 PNG POST 回 `shot`，存到“图片/Cowait”（没有图片文件夹就放数据目录）。
- **周五上线**（`game/friday*.ts`、`ui/Friday.tsx`、`ui/Pixel.tsx`）：剧本是 `fridayScript.ts` 里的双语 DSL（`day`/`card`/`say`/`fx`/`opt`/`ending`，格式写在文件头注释），加载时由 `parseStory` 解析，出错报行号；`test/friday.test.ts` 检查 flag 有读必有写、`@card+N` 排的卡都标了 `later`、文案长度、平衡（蒙特卡洛：随机玩家约一半撑到周五，看洞察的玩家 >85%，1500×2 局里每个结局都出现过）。引擎是纯函数、带种子：一周 5 天、每班约 6 张卡（固定卡 + 到期的后果卡 + 加权抽卡 + 下午固定卡），每班结束 `DAILY_WORK` 进度 +1，任一指标归零立刻进对应结局。立绘是 28×28 像素（Codex image_gen 画；所有帧合在 `scripts/art/portraits.png` 一张图里，`python scripts/art/pixelate.py` 生成调色板数据 `fridayArt.ts`，别手改），用半块字符 `▀` 画（前景是上像素、背景是下像素），嘴型/眨眼是补丁坐标；没颜色（`NO_COLOR`、哑终端）就不画立绘。打字机用 `useRefState`（同坑 1），`cfg.motion=false` 时整行直接出来。界面：立绘在左、右边是这一拍说过的话（旧的变灰，放不下先丢最早的），选项在下面。立绘放哪由 `Friday.tsx` 的纯函数 `stageLayout` 决定，按顺序取第一个放得下的：完整立绘在左（≥ 54 列）→ 完整立绘在上、空一行再接对话（≥ 28 列；`cowait split` 默认 40% 在常见窗口下只有 40–50 列，2026-12-08 用户 45×30 的面板原来一个人都不画）→ 半尺寸小头像在左（14×7，≥ 36 列）→ 小头像在上；完整的最少 10 行、小的最少 5 行，从下往上裁（先裁肩膀），没颜色或实在放不下才不画。小头像是 `Pixel.tsx` 的 `miniFrame` 在运行时缩出来的：2×2 取权重最大的颜色，越少见的颜色权重越高（眼睛、嘴才不会被脸色盖掉），取样起点按基础图挑一次、所有帧共用（每帧各挑会抖）。指标条五格放不下（中文 43 列、英文 44 列）就改三格。每天第一班免费（`fridayFree`），再上一班 2⚡；当天认真审过 3 个文件开启洞察（选项显示 ▲▼）。结算在 `meta.ts` 的 `settleFriday`。
- **游戏页**：`Game.tsx` 是列表（周五上线排第一），`state.arcade` 记当前打开的游戏；`Dungeon.tsx`（原来的捉虫地牢，Esc 回列表，进度保留）、`Puzzle.tsx`（每日谜题按本地日期做种子，免费；练习 1⚡，不限次数）、`Sprint.tsx`（一轮 1⚡；**进行中占住整个键盘**：`setTyping(true)`，所以 `q`/`?`/Tab 都是普通字符；回合在 ref 里，暂停或结束时才写回 state，避免每个键都整份存盘）。游戏引擎都是纯函数、带种子、可序列化（`game/engine.ts`、`game/stack.ts`、`game/sprint.ts`）。
- **启动外部程序**：`src/exepath.ts` 在 `cli.ts`/`hook.ts` 最先 import，设 `NoDefaultCurrentDirectoryInExePath=1`（Windows 默认会先在当前目录找程序，别人仓库里的 `wt.exe`/`claude.bat` 会被执行）；Windows 自带工具用 `systemExe()` 全路径，`wt.exe` 用 `onPath()` 只在 PATH 的绝对目录里找，需要 shell 时用 `shellExe()`（全路径的 cmd.exe）。新加的 spawn 都要走这几个函数。AI 卡组的 `claude -p` 用 `--tools ""`、`--strict-mcp-config`、`--setting-sources user`、关掉 hooks 和自动记忆的 `--settings` 文件、`--no-session-persistence`，在 `mkdtemp` 建的私有临时目录里跑，跑完删掉。
- **其他**：事件日志 2 MB 滚动（面板关着时 hook 自己在 8 MB 时换成 `events.1.jsonl`）；状态文件写坏了从 `state.json.bak` 恢复（被杀毒软件等占着时先等最多 3 秒，不算损坏）；显示到终端的外来文字（改动、路径、标题、通知、模型写的抽认卡）都过 `events.ts` 的 `safeText`（终端转义变 `␛`，双向控制字符变 `⁇`）；macOS/Linux 上数据目录 0700、文件 0600；面板状态用户操作立即落盘、日志折叠的变化最多 3 秒一次；比现在早 15 秒以上的信号不提醒；面板单实例 `data/panel.lock`；`cowait close` 往数据目录写 `panel.quit`（`{pid}`，持锁面板的 PID），面板每次轮询第一件事就是取走它、像按 `q` 一样退出（先存盘），PID 不对的请求直接丢掉（上一个面板没取走的）。命令最多等 8 秒，**请求被取走并且锁释放**才算关掉（锁只是不见了或过期了不算：面板正切到演示、或者卡住了）；真数据目录没有面板时再看 `<数据目录>/demo`（演示有自己的锁），演示里收到关闭请求整个进程退出，不回到真面板（`panelOnce` 返回 `closed`）；数据目录 `COWAIT_HOME` > 独立可执行文件 `~/.cowait` > clone `<root>/data` > npm `~/.cowait`。
- **界面布局**：按 60 列窄分屏设计，测试里中英文各有一次 60×26 全界面溢出检查；预览脚本还查过 46 列。大段文字用 `Para`/`Labeled`（`text.ts` 的 `wrapText`）。

### 文件地图

```
src/
  hook.ts            hook 入口（runHookProcess）；dist/hook.js 和 `cowait hook` 共用
  events.ts          payload → 紧凑事件（含 promptTitle：第一行，最多 60 字）
  feedback.ts        留言队列
  shelledits.ts      Bash/PowerShell 命令改了哪些文件（git status + mtime 窗口 + git diff）
  testdetect.ts      测试命令识别（含 node:test、TAP、bun 的汇总行）
  install.ts         settings.json 合并/还原、状态栏
  runtime.ts         appVersion（构建时注入）、isCompiled、selfCommand、splitPlan（各终端怎么分屏）
  update.ts          installKind、latestVersion（npm registry）、updateCommand
  editor.ts          审阅页 `o`：找编辑器（设置 > $VISUAL/$EDITOR > 所在编辑器终端 > PATH），Windows 上 .cmd 经全路径 cmd.exe、每个词加引号
  report.ts          `cowait report`（HTML/Markdown）
  statusline.ts      可选状态栏（🔥⚡💰 + 待审数）
  config.ts / paths.ts / fsutil.ts / text.ts / i18n.ts（所有中英文案 + 帮助）
  engine/            state（类型、DayStat、TurnMeta、旧卡片迁移）、reducer（按轮分组）、economy（isSkim、applyVerdict、expireOld）、
                     progress（XP/等级/连续天数/任务/成就/周回顾）、predict（等待预测、自动选页面）、diff、store
  game/              friday（周五上线引擎）、fridayScript（剧本）、fridayArt（立绘数据，生成的）、engine（捉虫地牢，含加班模式）、
                     meta（结算）、stack（栈机谜题）、sprint（代码速打）
  learn/             srs、decks、llm（Haiku）、generate
  phone.ts           手机页：选哪个投屏工具、检测、清单、摆放位置、PhoneSession（打开/收起/跟着 Claude）
  phoneview.ts       Cowait 自己的 iPhone 窗口：本机代理 Pane 的推流 + 浏览器 --app 窗口里的解码页面
  winctl.ts          移动别的程序的窗口：Windows PowerShell 助手（含 UI Automation、放进手机页）、macOS osascript、Linux xdotool
  ui/                App、Review、Game（列表）、Friday、Pixel（半块像素画、立绘）、Dungeon、Puzzle、Sprint、Learn、Phone、Me、Today、common、mouse（鼠标）
  demo.ts            `cowait demo`（每轮带标题）；导出 CWD/EDITS/TITLES 给录图用
  cli.ts             所有子命令
scripts/
  build.mjs          esbuild 打包（define __COWAIT_VERSION__、__COWAIT_HOOK_ENTRY__），并写 dist/THIRD_PARTY_LICENSES.txt
  notices.mjs        第三方许可证：从 metafile 拼清单、白名单检查；Bun 运行时那一节（compile.mjs 用）
  compile.mjs        Bun 编五个平台的独立可执行文件到 release/（gitignore）
  install.sh / install.ps1   独立可执行文件安装脚本（校验 SHA256、装到用户目录、重复运行即升级）
  site.mjs           把 site/ 和 docs/media 拼成可发布的官网目录（默认 data/site）
  art/               portraits.png（立绘和表情帧，32×32 一格）+ pixelate.py（生成 fridayArt.ts，要 Pillow）
  media/             record.mjs + scenes.tsx：用真实面板录 README 配图（▀▄▌█ 等画成 CSS 形状，像素画才没有缝）
site/index.html      产品官网（中英双语、浅色、单文件）
.github/workflows/   ci.yml（三平台 × Node 20/24；另有一个 Xvfb + openbox 的 Linux 任务，用真 X 窗口跑 `test/x11.test.ts`）、release.yml（打 v* 标签：测试→编译→签名→Release→可选 npm publish）、pages.yml（官网，私有仓库时跳过）
test/                vitest（vitest.config.ts 只收 test/，否则会把 .claude/worktrees 里的副本也跑一遍）
plugin/              /cowait 的 Claude Code 插件（hooks/register.ts + register.test.ts；.claude-plugin/types/ 是引擎写的，已忽略）
.claude-plugin/      marketplace.json：让这个仓库本身就是插件市场，列出 plugin/
docs/media/          README 配图：demo-*.gif、review/friday/learn/phone/me-*.png（phone 只给官网用）；宣传片 film-en/zh.mp4 和封面
promo/               宣传片的源：capture（真实面板录成 panel.json）、film/（逐帧渲染的网页）、render.mjs、mix.py、旁白；音乐不进仓库
```

### 关键数字

- 经济：认真审过 +1⚡，针对文件留言 +2⚡，刷卡 +1⚡，今日任务 +2⚡，成就 +3⚡，每日首次打开 +5⚡，通关 / 撑到周五 +5⚡（加班模式 ×2），新结局 +3⚡。地牢 3⚡、速打 1⚡、练习谜题 1⚡、当天第二班起 2⚡；每日谜题和每天第一班免费。干活的一轮 +3💰，测试通过再 +10💰。
- XP：审过 10、标出问题 15、留言 5、刷卡 3、每日谜题 20 + 每星 5、练习 8、速打 10、地牢每层 5、通关 50、整轮看完 10、任务 20、上完一班 15、撑到周五 50。升级所需 `100 + 40 × (等级 - 1)`。称号：实习生 1 / 初级 3 / 工程师 6 / 高级 10 / 资深 15 / 首席 20 / 传奇 30。成就 24 个。
- 周五上线：指标 0–10、开局各 5，四个指标质量/进度/士气/信任；10 个结局（4 个归零坏结局 + 6 个周五结局，按剧本里的顺序取第一个满足的）。平衡（各 3000 周）：随机玩家撑到周五约 47%，看洞察的玩家约 98%。
- 手机窗口：距屏幕顶 44、边距 8（都乘 DPI 缩放）；宽高比 Pane 0.62、scrcpy 0.48、iPhone 镜像 0.46；等新窗口最多 25 秒，每 400 ms 看一次。
- 扫一眼：`min(4000, 600 + 80 × 改动行数)` ms 的**显示时长**；刷卡最短 1500 ms。
- 卡片：每卡最多 20 处、队列上限 150 张、24 小时归档。轮次元数据留 60 个，每日统计留 120 天。
- 栈机谜题：难度 1/2/3 = 4/5/6 个按钮、标准步数 3–4/4–5/5–7；周一二难度 1、周三四 2、周五到周日 3；编号从 2026-11-01 = #1 开始。用了提示最多两星。
- 代码速打：5 行；两次按键间隔最多算 3 秒；准确率 ≥ 90% 且 ≤ 250 WPM 才算纪录。
- 游戏平衡（贪心机器人）：裸装通关约 44%，满装备约 94%。加班模式：敌人血量 ×1.3、攻击 +2。

## 6. 常用命令

```bash
npm test              # 先打包再跑 716 个测试
npm run build         # tsc 类型检查 + esbuild 打包（改完 src 必须跑，并提交 dist）
npm run compile       # Bun 编独立可执行文件到 release/（--target bun-windows-x64 只编一个）
npm run media         # 重录 docs/media（中英 GIF + 4 张截图，约 2 分钟）；只要截图：npm run media -- png
node scripts/site.mjs # 拼出官网到 data/site，用浏览器打开 data/site/index.html 预览
node dist/cli.js demo --fast
cowait report --days 7   # 审阅报告，存到 <数据目录>/reports/
claude plugin test plugin   # /cowait 插件的 10 个测试（不在 npm test 里，要装 Claude Code）；claude plugin validate . 查插件市场和清单
```

## 7. 踩过的坑（改 UI/输入/hook 前先看）

1. **Ink 里连续按键会丢字/丢键**：按键处理里读的状态必须用 ref（`useLine`、`useRefState`）；模式切换用函数式 `setMode`；`setTyping` 要同步更新 ref。
2. **提醒弹出时吃掉按键**：打字时任何按键都归输入框（`typingRef`），子组件 `active = overlay === null && !noteOpen && (!alert || typing)`。
3. **测试用的假终端会合并紧挨着写入的按键**：`test/render.ts` 的 FakeStdin 只保留最后一次写入，连续 `stdin.write` 之间要 `sleep`（测试里的 `typeKeys`、录图脚本的 `keys` 都逐个按键加了间隔）。
4. **emoji 宽度**：🪙 换成 💰；带边框的盒子里不用 🛡 ⚔ ❓ 🌀 ✉；栈机谜题的乘号用 `*` 而不是 `×`（宽度不确定）。
5. **`normalizeState` 里 `...raw` 会把值为 undefined 的字段盖掉默认值**：新字段要在后面显式写 `raw.x ?? 默认值`（`level` 曾因此出 bug）。
6. **测试识别误判**：按命令段解析，去掉包装后再判断。
7. **Windows BOM**：所有 JSON 读取走 `parseJson`/`readJson`。
8. **`dist/cli.js` 换行符**：`.gitattributes` 强制 LF。
9. **Ink 的折行只在空格处断**：大段文字用 `Para`/`Labeled`。
10. **内容比面板高时 Yoga 会压扁中间的行**：`App` 内容区包了一层 `flexShrink={0}`，别去掉。帮助页要能放进 60×26。
11. **延时触发的自动切换要在触发时重新检查当前模式**。
12. **`ink-testing-library` 固定 100 列**：测窄屏用 `renderSized`。
13. **环境里有 `NO_COLOR`**：录图脚本会删掉它并设 `FORCE_COLOR=3`。截图里看不到颜色时，代码速打另起一行显示你打的字，没颜色也能看出哪里错了。
14. **这个 harness 里 bash heredoc 偶尔解析失败**（内容里有反引号或某些引号组合时）：大段替换先用 Write 写成文件再跑，或者直接用 Edit。
15. **vitest 会扫到 `.claude/worktrees/` 里 agent 的副本**：`vitest.config.ts` 只收 `test/`。
16. **无头 Chrome 偶尔不写截图就退出**：`record.mjs` 的截图会重试 3 次。
17. **刚切过去的页面，`useInput` 要等一拍才挂上**：屏幕上已经出现新页面，紧接着按的键可能还是旧页面收到的。测试里的 `press` 等到画面后再 `sleep(50)`，画面一点没动就重发一次（慢的 CI 机器上 20 ms 不够，2026-12-07 在 Node 20 的 macOS/Windows 上挂过）。切页面用 `press`，等状态变化用 `until`，别用固定 sleep。CI 上（`CI=true`）失败的测试会重试 2 次（`vitest.config.ts`），本机不重试：新的时序问题要在本机抓。1.1.0 发版时 Windows CI 挂过：关提醒后马上按的 Tab 被还没换掉的旧处理函数吞了（它读的 `alert` 是 state），所以 App 的 `alert`/`overlay` 改成了 `useRefState`（同坑 1，有回归测试）。
18. **改了剧本先跑 `test/friday.test.ts`**：它会抓出拼错的 flag、没标 `later` 的后果卡、超长文案；结局太容易或太难也会在平衡测试里失败。看界面用真实面板截图（`record.mjs` 的画法），别只看纯文本帧，半块字符和颜色在纯文本里看不出问题。
19. **在用户桌面上实测窗口/输入**：别用 SendKeys 发字母（中文输入法会吃掉），要往面板发键用 `AttachConsole` + `WriteConsoleInput`；后台程序抢不到前台（前台锁），点击可能落到用户自己的窗口里，看被挡住的窗口用 `PrintWindow(h, hdc, 2)` 截图；关 `cmd` 不会关它下面的 node，残留进程会占着 `panel.lock`，按 PID 关。
20. **Windows 上 spawn 的助手拿不到面板的终端**：所有 stdio 都是管道又 `windowsHide` 时 libuv 用 `CREATE_NO_WINDOW`，助手有自己的隐藏控制台，`GetConsoleWindow` 拿到的不是终端；要先 `FreeConsole` 再 `AttachConsole(面板 pid)`。调试窗口控制：设 `COWAIT_WINLOG=<文件>`，每条命令和回复都会记下来。
21. **定时器里读设置要走 ref**：按键改了设置（`setCfg`）之后，React 的重新渲染可能排在下一次轮询定时器后面，定时器拿到的还是旧 `cfg`。App 的轮询通过 `tickRef` 调最新一次渲染的 `tick`；要立刻生效的开关（跟着 Claude、响铃）从 `cfgRef` 读（`setCfg` 里同步更新）。统计测试是否稳定时，要数“每轮 N 个全部通过”，别只 grep 失败标记：文件加载失败时没有 ×。
22. **hook 能不能跑，要用真的 `claude -p` 验证**：单元测试直接 spawn `node hook.js` 测不出 shell 的问题。2026-12-07 实测：这台电脑装了 Git Bash，Claude Code 2.1.337 仍用 PowerShell 跑 hook，1.1 写的 `"<node>" "<hook.js>"` 一个都不跑（PowerShell 报“意外的标记”）。验证方法：临时项目 + `COWAIT_HOME=<临时目录>` + 一条留言，`claude -p` 之后看 `events.jsonl` 有没有 prompt/tool/stop，回答里有没有留言要求的词。测完把 `~/.claude/projects/` 里对应的会话目录移进回收站。
23. **UI 测试一个失败会连锁拖垮一片**：失败的用例走不到 `unmount`，它的面板还在后台轮询同一个数据目录、读按键。`test/setup.ts` 在每个用例后卸载所有面板（`ink-testing-library` 的 `cleanup` + `render.ts` 的 `unmountAll`），别去掉。等画面时别用页脚里本来就有的词（页脚一直有“m note to Claude”，等 `Note` 会立刻满足，字就打到了留言框外面）：等留言框自己的提示（`Tell Claude`），按键用 `press`。
24. **按审阅规则写测试**：卡片显示时长不够（`isSkim`）时，`y` 和留言都算“没看就过”，不加能量、不计 `flagged`/`reviewed`。测试里要先 `sleep` 够时间（两行改动约 800 ms）再按键，否则会一直等一个永远不会变的计数。
25. **Claude 不只用 Edit 改文件**：真实试玩时 Claude 一条 Bash 命令（`sed -i` + 新建文件 + `npm test`）改了 3 个文件，审阅页一张卡都没有，提醒说“改了 0 个文件”。单元测试只喂 Edit/Write 的 payload 测不出来；改 hook 或审阅逻辑后，用真实 `claude -p` 让它“用一条 shell 命令改文件”验证一次。
26. **等画面要等新画面独有的字**：UI 测试 `press`/`until` 等的文字如果旧画面上已经有（游戏列表里就有“Debug Dungeon”），会立刻满足、下一个键就送错了页面。等新画面才有的词（如“gear shop”）；用 `until` 等条件，别用固定 `sleep`。
27. **Ink 的 `useInput` 每次渲染都重新订阅（在 `useEffect` 里）**：渲染之后、effect 跑之前到的键，交给的是上一次渲染的处理函数，读到的是旧 state。2026-12-08 起所有页面用 `common.tsx` 的 `useKeys` 代替 `useInput`：它在 layout effect 里记下最新的处理函数和 isActive，按键总是交给最新一次提交的渲染（订阅顺序和以前一样）。新页面也要用 `useKeys`。新挂载的页面在 effect 跑之前仍然收不到键（坑 17）。
28. **玩家会一路狂按 Enter**：对话类界面在重要画面（结局、新一班的标题卡）出现时要有一小段冷静期（`Friday.tsx` 的 `CALM_MS = 700`），否则连按的 Enter 会直接跳过结局、开始下一周（第二班起要花能量）。
29. **从 Claude Code 里开的面板会带上 Claude Code 的环境变量**：它的命令窗口里有 `NO_COLOR=1`、`CLAUDECODE=1` 和会话标记（`CLAUDE_PID`、`CLAUDE_CODE_SESSION_*`、`CLAUDE_CODE_CHILD_*`），Windows Terminal 开新分屏时把调用者的环境原样带过去。2026-12-08 实测：这样开的面板立绘一个都不画（Ink 的文字颜色不受影响，chalk 不读 `NO_COLOR`，只有 Cowait 自己的 `colorAllowed` 读）。`cowait split` 用 `runtime.ts` 的 `panelEnv` 去掉这些再启动。验证某个进程实际拿到的环境变量，要读它的 PEB（`NtQueryInformationProcess` → `ProcessParameters` 偏移 0x80 是环境块、0x3F0 是长度），只打印变量名或白名单里的值。
30. **测 `/cowait` 这类会分屏的东西时，Windows Terminal 的 `wt -w 0` 是“最近用过的窗口”**：在后台往测试窗口发键（坑 19 的办法），面板会开到用户正在用的那个窗口里（2026-12-08 开进了用户另一个 Claude Code 窗口，马上用 `COWAIT_HOME=<临时目录> cowait close` 关掉了）。真人在哪个窗口里输入 `/cowait`，那个窗口就是最近用过的，所以不是产品的问题。从 Claude 的 Bash 里开测试用的 Claude Code：先 `env -u` 掉所有 `CLAUDE*`、`CLAUDECODE`、`NO_COLOR`（坑 29），`cmd /k` 要加 `MSYS_NO_PATHCONV=1`（Git Bash 会把 `/k` 改成 `K:/`）；测完把 `~/.claude/projects/` 和 `~/.claude/session-env/` 里那次会话的文件移进回收站。
31. **组件里按天判断要用面板传下来的 `now`，别用 `Date.now()`**：测试固定了时间，代码一半读 `now`、一半读真实时钟，就成了只在某几天能过的定时炸弹。2026-12-09 刚过午夜，“午夜前开始的每日谜题算前一天”的测试挂了：`Puzzle.tsx` 判断算不算当天用的是 `Date.now()`，测试固定在 12-07/12-08，真实日期一变就不对了。`Date.now()` 只用来记开始时间、当随机种子。
32. **摆别人的窗口，样式位和 SDL 都会坑你**（2026-12-09 用 scrcpy 实测）：改 `GWL_STYLE` 时只动自己要改的位（标题栏、边框），别把整份旧样式写回去：里面的 `WS_VISIBLE`、`WS_MINIMIZE` 会让窗口“被标成可见/最小化”却没真的显示或还原。scrcpy（SDL）一次 `ShowWindow` 只走一步：隐藏的窗口最小化只会被显示出来，隐藏+最小化的窗口第一次“显示”还是最小化（所以有 `Bring` 循环、`Release` 先设空区域再显示再最小化）。改完用 `IsWindowVisible`/`IsIconic` 真看一遍，别信返回值。
33. **Windows 助手的三个坑**：PowerShell 脚本太长放不进命令行（32767 字符，`spawn ENAMETOOLONG`），用环境变量 `COWAIT_WINCTL` + `Invoke-Expression` 传；`detached: true` 启动的 PowerShell 会自己开控制台、读不到管道输入，别用；调试脚本里调了 `FreeConsole` 的别在 Claude 的 PowerShell 工具里直接跑（那个会话的输出会断），从 Bash 里 `powershell.exe -File` 跑。
34. **在真机上测 iPhone 窗口**（2026-12-09）：别碰用户自己的面板，用 esbuild 把一个引用 `src/phoneview.ts`、`src/winctl.ts` 的小脚本打包再跑（`WindowsCtl` 的管道都 unref 了，脚本要 `setInterval` 保活，否则 node 直接退出）；`Dock` 只认 Windows Terminal，要在 `wt -w new` 开的窗口里跑，conhost 不行；用 CDP 把测试窗口标题改掉，免得和用户的 `Cowait iPhone` 混。判断画面动没动用截图的像素差和整体位移，不用看内容。手机上的操作测完要恢复：多任务里中间那张卡不一定是刚才的 App，先截图看清再点。

## 8. 路线图 / 还没做的

**发布清单**（仓库已经公开；下面每一步都要用户点头，用户没提之前不要做，也不要反复催）：
1. 发新版本（例如 1.1.1）：改 `package.json`、`package-lock.json`、`site/index.html` 的 `softwareVersion` 和 CHANGELOG → `npm test` → 提交推送 → 推 `v1.1.1` 标签（`git -C G:/Cowait tag -a v1.1.1 -m "Cowait 1.1.1"`、`git -C G:/Cowait push origin v1.1.1`），release workflow 编译、签名、发 GitHub Release（`--generate-notes`，之后用 `gh release edit --notes-file` 换成 CHANGELOG 的内容）。npm 那步只在仓库 Secrets 有 `NPM_TOKEN`（granular token）时自动发；没有就按第 3 条手动发。
2. 搜索收录：**已完成（2026-11-01）**。Google Search Console（网址前缀资源 `https://jaspinxu.github.io/Cowait/`，验证用的 meta 标签在 `site/index.html` 的 `<head>` 里，**别删**）和 Bing Webmaster Tools 都已验证，站点地图已提交，首页已请求收录。Bing 的 “AI Performance” 可以看 Copilot 等 AI 回答有没有引用官网。Product Hunt：用户已建好 https://www.producthunt.com/products/cowait ，预约 2026-11-02 太平洋时间 0:01（新加坡 16:01）上线，README、官网、llms.txt 都已链接。awesome-claude-code：已提交 #3923（见第 2 节）。被收录后可以在 README 加它的 "Mentioned in Awesome Claude Code" 徽章。
3. 手动发 npm 新版本：这台电脑上默认 registry 是 npmmirror，要加 `--registry https://registry.npmjs.org`；在 Claude 的命令通道里没法完成两步验证，要用户在自己的 PowerShell 窗口里运行 `npm publish --registry https://registry.npmjs.org`（测试刚跑过可以加 `--ignore-scripts`），按 Enter 打开浏览器确认。登录会过期（1.1.0 时就过期了）：先 `npm login --registry https://registry.npmjs.org`。可以用 `wt.exe -w new powershell -NoExit -File <脚本>` 给用户开一个窗口，里面依次运行登录和发布。**npm 从工作目录打包**：发完之前工作区要和标签一致，没提交的改动先 `git stash`。

**产品**（开源项目，按社区反馈来）：
- 手机页：2026-12-09 用户真机试用后提的三个问题（窗口和侧栏不协调、滚轮翻页、少了 Pane 的按键）已修，等用户再用真 iPhone 试一次新版（要重启面板）。复现窗口问题时设 `COWAIT_WINLOG=<文件>` 记下窗口助手的每条命令。iPhone 的声音：Pane 1.4.0 的 AirPlay 接收器（Shairport4w）在它的发布版里没有带（`/api/airplay/status` 是 `available: false`），可以考虑 Windows 的 AudioPlaybackConnection 把电脑当成 iPhone 的蓝牙音箱；macOS（iPhone 镜像）、Linux、真 Android 手机找机会验证。scrcpy 由面板 detached 启动时不会多出控制台窗口（2026-12-09 用模拟器确认：没有 conhost 子进程）。
- 多人审阅覆盖率汇总（例如 `cowait report --merge` 合并几个人导出的数据）。
- “提前问”假设队列（创立时的方向 B）：会改变 Claude 的行为，做之前和用户确认、做成可选。
- 更多每日内容：每日谜题的往期补做、周挑战；随 Claude 产出成长的基地经营。
- 更准的等待预测；VS Code 扩展形态；Windows arm64 构建；独立可执行文件体积（约 90–114 MB，Bun 运行时）可以考虑压缩包。
- 为什么不做付费：见 `docs/history/2026-11-01-launch-pass.md` 第 7 节（个人付费意愿低、门槛低易被替代、开源更能建立信任和传播；真正可能付费的是团队，但需要服务器端，且需求未验证）。

## 9. 可以清理的东西（删之前先问用户）

以前清理过什么见 `docs/history/`。以后再用 worktree 并行开发：工作区里的 `node_modules` 如果是指向主仓库的 junction，先单独删 junction（`cmd /c rmdir <工作区>\node_modules`），再 `git worktree remove`，否则可能把主仓库的依赖一起删了。`npm run compile` 会重新下载 Bun 缓存（约 380 MB，在 `node_modules/.cache/bun`）。C 盘 `%TEMP%` 里 0.2.0 之前测试留下的 `cowait-test-*`、`claude-cfg-*` 小文件夹（约 120 KB）可以请用户自己删：
`Get-ChildItem $env:TEMP -Directory | Where-Object Name -match '^(cowait-(test|frames)-|claude-cfg-)' | Remove-Item -Recurse -Force`
