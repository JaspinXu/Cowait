# AGENTS.md — Cowait 接手指南

> 给接手这个项目的 AI agent 和开发者：先读这一份。细节在 `docs/`：
> - [docs/architecture.md](docs/architecture.md)：每一块怎么做、为什么这么做（hook、按轮审阅、留言、手机页、周五上线……），以及关键数字
> - [docs/pitfalls.md](docs/pitfalls.md)：踩过的坑全文，按编号引用（下面第 8 节是短版）
> - [docs/maintainer.md](docs/maintainer.md)：发版清单，npm / Release / 官网的现状，用户电脑环境
> - [docs/roadmap.md](docs/roadmap.md)：还没做的
> - [docs/history/](docs/history/)：每一轮工作的来龙去脉和当时的决定
>
> 和用户沟通用**中文**。

## 1. Cowait 是什么

放在 Claude Code（1.5 起也可以是 Codex、Antigravity、Gemini CLI、Qwen Code）旁边分屏里的终端面板：**Claude 干活，你歇会儿**。它开工，面板回到游戏；它干完，响铃，一句话说清结果；想看改了什么、想撤掉哪一处，也在这个面板里。第一次打开问一句「歇会儿，还是顺便看改动？」（设置 `style`），默认歇会儿。五个页面，键盘和鼠标都能用：

- **审阅**：按轮分组的改动卡片，`y`/`n`/`x`/`Y`/`s`/`o`；`x` 真的把改动从文件里撤掉；只有每处都出现在屏幕上、停够时间的才算“看过”
- **游戏**：周五上线（像素视觉小说）、捉虫地牢、栈机谜题、代码速打
- **学习**：间隔重复抽认卡，含 AI 用 Claude 刚写的代码出题
- **手机**：把 iPhone/Android 投屏窗口放进页面里，Claude 干完自动让开
- **我**：等级、连续天数、今日任务、成就、设置

两种用法（`style`，代码里用 `relaxed(cfg)` 判断）：**歇会儿**（默认）游戏全免费、不显示 ⚡ 和未审数量、改动来了不切页；**顺便看改动**就是 1.6 以前的样子，先看改动再玩，⚡ 靠认真看和刷卡赚。💰 金币两种都只看 Claude 的成果（干活 +3、测试通过 +10），从不按等待时长给。

**产品主线**（用户 2027-01-01 定）：**默认放松，审阅自愿。** 来的人是想歇一下的，不看代码也要用得舒服，别催、别记账；同时让他不用看代码就知道 Claude 干得怎么样，这是它比纯小游戏多出来的。审阅仍然要可信（没看过不算）、撤改动仍然要一个字节不差。新功能先问：歇着的人会不会觉得被催？会的话，只放在「顺便看改动」里。在有真实用户的反馈之前，先别忙着加新游戏。

**开源、免费、没有付费版**（MIT，用户 2026-11-01 决定、2026-12-10 复核）：不要加付费墙、许可证或 “Pro”，除非用户主动提。

## 2. 当前状态（2027-01-01）

| 项 | 状态 |
|---|---|
| 版本 | **1.7.0**（2027-01-01；npm `cowait-cli`、GitHub Release 五个平台、官网）：默认歇会儿、审阅自愿，经过见 `docs/history/2027-01-01-rest-first.md`。1.6.2（2026-12-25）修掉 `git status` 慢时命令改的文件不出卡（坑 52）。1.6.0（同一天）：审阅页按 `x` 撤掉 Claude 的改动、`u` 放回去，看过之后又改的先看新的，标出一行里改了哪几个词，经过见 `docs/history/2026-12-25-take-back.md`。1.5.1–1.5.4（2026-12-24）只有修复；老用户要再跑一次 `cowait install` 才能看到失败的命令改的文件（1.5.3 起）。各版内容见 `CHANGELOG.md`，之后的改动写进它的 `## Unreleased` |
| 仓库 | 公开 https://github.com/JaspinXu/Cowait （MIT；仓库名首字母大写是用户要求） |
| 官网 | https://jaspinxu.github.io/Cowait/ ，首屏先问同一句话，选「歇会儿」玩两段周五上线再收到那一句结果，选「顺便看改动」按 `y`/`n`/`x` 审一轮（`site/` 或 `docs/media/` 推到 main 就自动部署） |
| 测试 | `npm test`；CI 是三平台 × Node 20/24，外加一个 Xvfb 的 X11 任务；`terminals.yml` 在真的终端里跑 `cowait split`（改了 `runtime.ts` 才跑）；`agents.yml` 用真的 Gemini CLI、Qwen Code 加假模型跑一轮（改了相关代码跑，每周也跑）；`phone.yml` 在 Linux 和 Mac 上用安卓模拟器 + 真的 scrcpy 测手机页（改了 `phone.ts` / `winctl.ts` 才跑）。README 用 CI 徽章，测试数不写死 |
| 用户全局配置 | `~/.claude/settings.json` 没装 Cowait |
| 在等别人的、本机装了什么 | 见 [docs/maintainer.md](docs/maintainer.md) |

## 3. 开发上手

```bash
git clone https://github.com/JaspinXu/Cowait && cd Cowait
npm install                  # 只有开发依赖（用户电脑上：clone 到 G:\Cowait，加 --cache G:\Cowait\.npm-cache）
npm test                     # 先打包（dist/），再跑全部测试
npm run typecheck            # 只做类型检查
npm run build                # 类型检查 + 打包 dist/cli.js、dist/hook.js（改了 src 必须跑，dist 一起提交）
npx vitest run test/ui.test.tsx -t "用例名的一部分"   # 单个文件或用例；cli/hook 的测试跑的是 dist，先 build
node dist/cli.js demo --fast # 不用 Claude Code，假数据把每个页面走一遍
npm run media                # 从真实面板重录 docs/media（中英 GIF + 截图）；只要截图：npm run media -- png
node scripts/site.mjs        # 拼出官网到 data/site，浏览器打开 data/site/index.html 预览
claude plugin test plugin    # /cowait 插件自己的测试（不在 npm test 里）
```

- **在这个仓库里用 Cowait 开发 Cowait**：`npm install -g G:\Cowait`（命令指向 clone），在仓库里 `cowait install --project`。hook 就是本仓库的 `dist/hook.js`，每次打包都会被替换，改坏了 `git checkout dist/`；正在跑的面板用的是启动时的代码，看新效果要 `q` 再 `cowait split`。别同时 `npm i -g cowait-cli`（两个包都提供 `cowait`）。
- **在 60 列下看自己的改动**：把终端窗格拉到 60 列跑 `node dist/cli.js demo --fast`；或者照 `test/narrow.test.tsx` 写 `renderSized(<App … />, 60, 26)`，打印 `lastFrame()`。
- 草稿和试验数据放 `data/scratch`（已 gitignore），别放仓库根目录。

## 4. 必须遵守的约定

- **产品名中英文都只叫 Cowait。**
- **改 `~/.claude/settings.json`（全局）之前必须得到用户明确同意。** 默认用 `--project`。别的工具的全局配置（`~/.codex/hooks.json` 等）一样。
- **对外发布的动作先问用户**：npm publish、打 release tag、改 GitHub Pages 设置。改 `site/` 或 `docs/media` 推到 main 是正常提交（会自动部署）。发版流程见 [docs/maintainer.md](docs/maintainer.md)。
- **仓库是公开的**：提交前确认没有密钥和隐私信息。Pane 那个问题已随 Pane 1.5.0 公开，只写它发行说明里有的内容，不写复现步骤。
- **用户电脑上一切放 G 盘**：npm 缓存 `G:\Cowait\.npm-cache`，录图临时文件 `data/.media`，草稿 `data/scratch`。
- **`dist/` 已提交**：`src/` 和 `dist/` 一起提交，用户 `git pull` 就生效。
- 每次改进：测试 → 提交 → **推到 GitHub**。提交身份 `Zhaobin Xu <sea.xuo@gmail.com>`，加你所在环境要求的 AI 署名行。
- 仓库保持干净：不留过程文件和一次性脚本；删文件时说清删了哪些。
- **README 中英文同步改**，结构是：一句话做什么 → 快速开始（会改什么、怎么撤销）→ 两种用法 → 歇会儿（游戏、学习、手机、我）→ 想看看 Claude 改了什么 → 参考（安装方式、命令、配置、隐私、原理、限制、开发）。手机页细节在 `docs/phone.md`（+ zh-CN）。
- README 顶上留一排徽章，每个回答访客的一个问题：npm 版本、能在哪些系统上跑、还支持哪些工具、测试、许可证。`flat-square`、用项目自己的颜色、标签跟 README 的语言；能取实时数据的不写死，不放技术栈，star 少的时候不放 star 数。重排 README 时别弄丢。支持的工具变了要改第三个。
- **配图**：浅色背景，不做暗色版本，不加角落小标注，能合并或删掉的就合并/删掉。`docs/media/` 由 `npm run media` 从真实面板录，界面变了就重录（发版前也录一遍，没变的图会逐字节一样）；例外是 `wait.webp`（五格连环画，README 和官网的时间线共用，官网按 480px 一格取图）和 `day.webp`，由 Codex 以 `scripts/art/portraits.png` 里的 Pip 为参考画的；宣传片 `film-*` 由 `promo/` 渲染（见 `promo/README.md`），讲的是「顺便看改动」那种用法，官网和 README 都放在那一节；歇会儿的片子还没做。界面、功能或数字变了要核对台词再重渲。
- **隐私边界**：hook 只存你消息的第一行（最多 60 字，作为这一轮的标题），只在本机，`promptTitles=false` 时一个字都不存（有测试）。别往日志里存更多 prompt 内容。
- **手机页只启动和摆放别人的程序**：不打包、不下载、不替用户运行 Pane.exe（GPL），这样 Cowait 才能保持 MIT。打包进 `dist/` 的库只能是白名单许可证（`scripts/notices.mjs`），撞上了就换库，别改白名单。
- **启动外部程序都走 `src/exepath.ts`**：`systemExe()`（Windows 自带工具的全路径）、`onPath()`（只在 PATH 的绝对目录里找）、`shellExe()`（全路径 cmd.exe）。Windows 默认会先在当前目录找程序，别人仓库里的 `wt.exe` 会被执行。
- 用户的偏好：能用浏览器做的就用浏览器做；GitHub 操作用已登录的 `gh`（JaspinXu）；需要插画时用用户电脑上的 Codex。

## 5. 代码地图

```
src/
  hook.ts            hook 入口（runHookProcess）；dist/hook.js 和 `cowait hook` 共用。无依赖、永远 exit 0
  agents.ts          别的 AI 工具的 payload ↔ Claude Code 的形状（`--agent=`）；Codex 补丁
  events.ts          payload → 紧凑事件（promptTitle：第一行，最多 60 字）；safeText 清掉终端转义
  feedback.ts        留言队列：按项目和会话原子认领
  shelledits.ts      Bash/PowerShell 命令改了哪些文件（git status + mtime 窗口 + git diff；命令自己提交的看 reflog）
  undo.ts            审阅页 `x` / `u`：把改动从磁盘上撤掉、放回去（一个字节不差，或者一个字都不写）
  testdetect.ts      测试命令识别
  install.ts         Claude Code 的 settings.json 合并/还原、状态栏
  tools.ts           每个工具的配置文件、检测、安装/卸载/修复、给各种 shell 的命令行
  runtime.ts         版本、独立可执行文件、isTrial（npx 试玩不写 hook）、splitPlan（各终端怎么分屏）、manualSplit（分不了时怎么手动分）
  exepath.ts         安全地找程序（见第 4 节）；cli.ts、hook.ts 最先 import
  editor.ts          审阅页 `o`：找编辑器、算命令、Windows 上 .cmd 怎么安全启动
  update.ts / report.ts / statusline.ts / config.ts / paths.ts / fsutil.ts / text.ts
  i18n.ts            所有中英文案和帮助页
  engine/            state（类型、迁移）、reducer（日志 → 状态，按轮分组）、economy（isSkim、奖励）、
                     progress（XP、连续天数、任务、成就、周回顾）、predict（等待预测、自动选页面）、diff、words（一行里改了哪几个词）、
                     follow（后面的改动让一处改动挪了几行、文件从哪一次起和提交一样、哪一处删了你没提交的行）、store
  game/              friday（周五上线引擎）、fridayScript（剧本 DSL）、fridayArt（生成的立绘数据，别手改）、
                     engine（捉虫地牢）、meta（结算）、stack（栈机谜题）、sprint（代码速打）
  learn/             srs、decks、llm（Haiku）、generate
  phone.ts / phoneview.ts / winctl.ts   手机页：选工具、检测、摆窗口；Cowait 自己的 iPhone 窗口；各系统的窗口控制
  ui/                App（外壳、轮询、浮层、提示）、Pip（面板的脸）、Review、Game（列表）、Friday、Pixel、Dungeon、Puzzle、Sprint、
                     Learn、Phone、Me、Today（今日进度块）、common（useKeys、useHint、Para…）、mouse
  demo.ts            `cowait demo`；也给录图脚本提供数据
  cli.ts             所有子命令
scripts/             build.mjs（esbuild + 第三方许可证）、notices.mjs、compile.mjs（Bun 独立可执行文件）、
                     install.sh / install.ps1、site.mjs、art/（立绘源图 + pixelate.py）、media/（录 README 配图）
site/index.html      官网（中英双语、浅色、单文件）
test/                vitest；render.ts（renderSized、clickOn、widest）、helpers.ts（临时目录）、setup.ts（每个用例后卸载面板）；
                     press/until 这类等画面的小函数在各个 UI 测试文件里
plugin/ + .claude-plugin/   /cowait 的 Claude Code 插件和插件市场清单；改了插件要升 plugin.json 的版本
promo/               宣传片的源（见 promo/README.md）
```

**要改什么，去哪：**

| 想改 | 改这里 | 再看 |
|---|---|---|
| 某个页面的界面或按键 | `src/ui/<页面>.tsx` | `test/ui.test.tsx`、`narrow.test.tsx`（60 列）、`mouse.test.tsx` |
| 文案（中英） | `src/i18n.ts`：`S.zh` 和 `S.en` 各加同名的键，用 `t(lang, 'key', { n })`；`{n:file\|files}` 是英文单复数 | 帮助页也在这里（`helpContent`），改了按键要同步 |
| 歇会儿时说什么、显示什么 | `src/i18n.ts` 的 `REST`（同名的键换一句话，`+N⚡` 自动去掉）和 `restHelp`；`engine/predict.ts` 的 `modesFor`、`engine/economy.ts` 的 `price` | `test/rest.test.tsx`（会检查歇着时没有一句提 ⚡ 或「不算审过」）；别的测试都显式写 `style: 'review'` |
| 一个设置 | `src/config.ts`（类型、默认值、`SETTING_RULES`），`ui/Me.tsx` 的 `toggles` | 两份 README 的配置表（`test/cli.test.ts` 会查） |
| 奖励和数字 | `engine/economy.ts`、`engine/progress.ts`、`game/*.ts` | `docs/architecture.md` 的关键数字，README 的货币表 |
| hook 记什么 | `src/events.ts`、`src/hook.ts` | 用真的 `claude -p` 验证（坑 22、25） |
| 支持一个新的 AI 工具 | `src/agents.ts`、`src/tools.ts` 的表 | `test/agents.test.ts`、架构文档那一节；能换模型地址的加进 `test/agents.real.test.ts`（真的程序 + 假模型），不能的用真的会话验证（坑 37） |
| 支持一个新的终端 | `runtime.ts` 的 `splitPlan` / `manualSplit` | `test/terminals.test.ts`（真终端，CI 里跑） |
| 审阅怎么分组 | `engine/reducer.ts` | `test/turns.test.tsx`、`test/review.test.ts` |
| 撤掉改动、卡片上剩什么 | `undo.ts`（纯函数 `without`、`dropChange`）、`engine/follow.ts`、`engine/reducer.ts` 的 `standIn` / `markRead`、`events.ts` 的 `leftBy` / `keepExact`、`Review.tsx` | 先读架构文档“撤掉一处改动”和坑 41、42；`test/undo.test.ts`（改完跑 `UNDO_RUNS=30000`，约 6 分钟）、`test/takeback.test.tsx`；给 Claude 的话改了要用真的 `claude -p` 跑 |
| 自动切到哪一页 | `engine/predict.ts` 的 `chooseMode` | `test/engine.test.ts` |
| 周五上线的剧情 | `game/fridayScript.ts` | 先跑 `test/friday.test.ts`（坑 18） |

## 6. 改界面的做法和完成标准

- 按键用 `common.tsx` 的 `useKeys`（不要 `useInput`），底栏提示用 `useHint`；按键处理里读的状态走 ref（`useRefState`、`useLine`）。
- 按 60 列窄分屏设计，最少 40 列；大段文字用 `Para`/`Labeled`（Ink 只在空格处折行）。
- **加一个新页面**：`App.tsx` 的页面列表、页签和 `TIPS`（第一次打开的提示），`i18n.ts` 的页签名、提示和帮助页一节，`useKeys` + `useHint`，`test/narrow.test.tsx` 的 60×26 溢出检查，两份 README。
- 文字和终端：emoji 宽度不可靠（坑 4），显示外来文字前过 `safeText`。
- **Pip 是 Cowait 的脸**：面板对用户说话的地方（欢迎、等第一处改动、全部看完）用 `ui/Pip.tsx` 的 `WithPip`，一屏最多一个，窄于 56 列或没有颜色时让位给文字；正在审代码的画面里不放。官网的 Pip 是 `fridayArt.ts` 同一份像素转成的 SVG。能按的东西画成键帽。
- **先玩到再安装**：对外第一条命令是 `npx cowait-cli demo`。npx / dlx / bunx 里跑的（`runtime.ts` 的 `isTrial`）不写 hook，因为路径会指到会被清掉的缓存。
- 测试：`renderSized` 测窄屏；换页面用 `press`、等状态用 `until`，等新画面才有的字，不用固定 `sleep`；按 `y` 之前要让卡片显示够时间（`isSkim`）。组件里按天判断用传下来的 `now`。
- **完成标准**：`npm test` 全过 → `CHANGELOG.md` 的 Unreleased 写一条（用户看得到的变化）→ 用户看得到的就同步两份 README → 界面变了就 `npm run media` → `src/` 和 `dist/` 一起提交 → 推送 → 看 CI（`gh run watch`）。改了 hook 或审阅逻辑，再用真实 Claude Code 跑一轮。

## 7. 架构一屏

```
Claude Code ──hooks──▶ hook ──append──▶ <数据目录>/events.jsonl ──每 400ms 轮询──▶ 面板（Ink TUI，纯函数 reducer）
     ▲                   │                                                              │
     └ additionalContext ┘◀── 按会话/项目原子认领 ── <数据目录>/feedback/*.json ◀──── 你写的话（n / m）
       或一次性拦 Stop
```

- **hook**：7 个事件（`UserPromptSubmit`、`PostToolUse`、`PostToolUseFailure`、`Stop`、`StopFailure`、`Notification`、`SessionEnd`），故意不挂 `PreToolUse`。写成 exec form（Claude Code ≥ 2.1.139 不经 shell）。无依赖、永远 exit 0、4 秒硬超时、只在有留言时才输出。
- **面板**：把日志折叠成状态（会话忙闲、每轮的标题和文件、奖励、每天统计），关着时发生的事打开后安静补上。单实例（`panel.lock`）。
- **留言**：只给改出那处改动的会话；子代理不拿；送达后面板提示。工具调用后用 `additionalContext`，要停时拦一次 Stop，空闲时跟着下一条消息走。
- **数据目录**：`COWAIT_HOME` > 独立可执行文件 `~/.cowait` > clone 的 `<root>/data` > npm 的 `~/.cowait`。
- 每一块的细节（命令改的文件、诚实审阅、进度、手机窗口、周五上线、自动切换、编辑器……）见 [docs/architecture.md](docs/architecture.md)。

## 8. 坑（短版，全文和编号见 [docs/pitfalls.md](docs/pitfalls.md)）

- **Ink 和输入**：连续按键会丢，按键处理里读 ref（1）；打字时所有键归输入框（2）；新挂载的页面要等一拍才收键（17）；`useKeys` 代替 `useInput`（27）；定时器里读设置走 `cfgRef`（21）；重要画面前加冷静期，玩家会狂按 Enter（28）；延时切换在触发时重新检查（11）。
- **布局**：折行用 `Para`（9）；内容区的 `flexShrink={0}` 别去掉（10）；emoji 宽度（4）。
- **测试**：假终端会合并紧挨着的写入（3）；`ink-testing-library` 固定 100 列，窄屏用 `renderSized`（12）；一个失败会连锁拖垮一片，`setup.ts` 每个用例后卸载（23）；先等够显示时间再审（24）；等新画面独有的字（26）；按天判断用 `now`（31）；时序问题在本机抓，CI 会重试 2 次（17）；别同时开几个 vitest 进程（39）；随机测试要把“用户也在改”放进去（46）；空行和没有拼起来一样，比行要连个数一起比（47）；修完把审查的复现脚本全部重跑（48）；“出现过”按真的画出来的行算（50）；截断先问截掉的是不是正好是改了的那部分（51）。
- **状态和文件**：`normalizeState` 新字段要显式给默认值（5）；JSON 读取走 `parseJson`（BOM，7）；`dist/cli.js` 强制 LF（8）。
- **真实验证**：hook 能不能跑要用真的 `claude -p` 测（22）；Claude 也用 shell 命令改文件（25）；失败的命令走另一个事件（40）；hook 给的改动不是文件的原样，要写回磁盘先逐行核对（41）；文件又变过以后证明不了哪一处是 Claude 写的，只认整份文件的哈希（42）；十几万行的数组别展开成参数（43）；修改时间一样不代表内容没变，比哈希（44）；命令改完就提交的，`git status` 是干净的，要看 reflog（45）；从截止时间往回扣出来的预留，前一步一慢就变成零（52）；给模型的话写成事实，别下命令、别强调身份，改了要用真会话重测（49）；从 Claude Code 里开的面板带着它的环境变量（29）。
- **在用户的 Windows 桌面上实测**（真终端、窗口、手机）：先读 19、20、29、30、32–34、36。
- **别的 AI 工具**：Codex 的 hook 没被信任时不报错也不跑（37）；一行命令要同时过 cmd 和 PowerShell（38）。文案里照旧写 Claude，`t()` 会换名字；说单个会话的新文案，键名用 `i18n.ts` 里 `ABOUT_NOW` 的前缀。
- **用脚本写文件**：Python 普通字符串里的 `\b`、`\a` 会变成看不见的控制字符（35）。

## 9. 会话结束前

- 更新第 2 节的状态；这一轮的经过和决定写进 `docs/history/<日期>-<主题>.md`。
- 测试用的 Claude Code 会话：把 `~/.claude/projects/` 和 `~/.claude/session-env/` 里那次会话的目录移进回收站；关掉自己开的终端窗口和进程（按 PID）。
- 本机的 clone 留不留、全局链接和 hook 装没装，写进 [docs/maintainer.md](docs/maintainer.md) 的“用户电脑上的安装”。
