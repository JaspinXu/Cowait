# 维护者手册：发布、渠道、本机环境

> 只有发版、查渠道、在用户这台电脑上干活时才需要读。日常改代码看 [AGENTS.md](../AGENTS.md)。
> 这里的本机环境说明是用户同意公开的工作笔记。

## 发布和渠道的现状

| 项 | 状态 |
|---|---|
| 版本 | **1.7.0**（2027-01-01：默认歇会儿、审阅自愿）；之前是 1.6.2（2026-12-25，修 git 偏慢时漏卡）；1.6.1（同一天，只有文字）；1.6.0（2026-12-25：按 `x` 撤掉改动、看过之后又改的先看新的、标出改了哪几个词）；之前是 1.5.4（2026-12-24，只有修复：日志换代不漏、留言不给错项目、安装脚本）；之前是 1.5.3（2026-12-24，只有修复：失败的命令改的文件有卡片、以最后一次测试为准、面板锁；老用户要再跑一次 `cowait install`）；之前是 1.5.2（2026-12-24，只有修复：命令第二次改同一个文件时卡片会重画、中途提交过的改动不再消失、留言和设置写不进去时不丢）；之前是 1.5.1（2026-12-24，只有修复：Linux、macOS 的手机页，Gemini CLI 的留言多开一轮）；之前是 1.5.0（2026-12-23：Codex、Antigravity、Gemini CLI、Qwen Code 也能接；Ghostty 分屏，分屏命令不再挑 shell；Pip 欢迎页、一周打卡、npx 护栏）；之前是 1.4.0（2026-12-12：审阅页按 `o` 在编辑器里打开、真正的审阅优先、新用户的第一屏和 `d` 演示、分不了屏时说怎么手动分、合并的奖励提示、Pane 不让读画面时的退路、README 重写）；之前是 1.3.0（2026-12-09：手机放进手机页、Windows 上 Cowait 自己的 iPhone 窗口（滚轮、手机按键、截图，真 iPhone 实测）、`/cowait` 插件和 `cowait close`、周五上线在窄面板也画立绘）；之前是 1.2.0（2026-12-08，鼠标、新欢迎页、手机页、发布前加固）、1.1.0（2026-12-07，周五上线）、1.0.0（2026-11-01）。之后的改动写进 `CHANGELOG.md` 的 Unreleased，用户没说发就不发 |
| 仓库 | **公开** `https://github.com/JaspinXu/Cowait`，MIT 开源（仓库名首字母大写是用户要求） |
| npm | 包名 **`cowait-cli`**（命令仍是 `cowait`）。**从 1.6.0 起推标签就自动发布**（可信发布，带来源证明，不用两步验证；四版的 7 个文件都和标签逐字节一致，sha1：1.6.0 `d3310bdb…`、1.6.1 `db2312f5…`、1.6.2 `51819344…`、1.7.0 `a5be7f75…`；发布后 npm 要等几分钟才查得到）。更早的：**1.5.4 已于 2026-12-24 发布**（用户本人两步验证；从 npm 装到干净目录，7 个文件和 `v1.5.4` 标签逐字节一致，sha1 `270d05ae…`，`--version` 和 hook 都对）；1.5.3 是同一天（用户本人两步验证；从 npm 装到干净目录，7 个文件和 `v1.5.3` 标签逐字节一致，sha1 `bd58fe35…`，`--version` 和 hook 都对）；1.5.2 是同一天（用户本人两步验证；从 npm 装到干净目录，`dist/`、两份 README、`package.json` 和 `v1.5.2` 标签逐字节一致，sha1 `831883ad…`，`--version` 对）；1.5.1 是同一天（用户本人两步验证；从 npm 装到干净目录，`dist/`、两份 README 和 `v1.5.1` 标签逐字节一致，`--version`、hook 都对）；1.5.0 是 2026-12-23（用户本人两步验证；从 npm 装到干净目录，`dist/cli.js`、`dist/hook.js` 和仓库逐字节一致，`--version` 是 1.5.0）；1.4.0 是 2026-12-12（用户本人两步验证；打包时工作区里包含的文件和 `v1.4.0` 标签一致，sha1 `d9ce319e…`；从 npm 装到干净目录实测 `--version`、hook、`close`、`doctor` 都通过，npm 页面的 README 和 13 张图都正常）；1.3.0 是 2026-12-09，1.2.0 是 2026-12-08，1.1.0 是 2026-12-07，1.0.0 是 2026-11-01。npm 页面上的 README 是发布时那一版，之后的改动要等下次发版才同步，1.0.0 从 npm 装到干净目录实测可用（`--version`、`doctor` 的 hook 实测都通过）。`cowait` 被 npm 拒了：和一个已有的空包 `co-wait` 太像（npm 防仿冒规则），用户选了 `cowait-cli`。npm 账号 `jaspin`，开了两步验证 |
| 测试 | 跑 `npm test`；数字不写死（README 用 CI 徽章）。UI 测试按坑 17/26 等画面再按键；CI 上失败的用例自动重试 2 次，本机不重试 |
| 分发渠道 | npm（见上）和从源码装（`git clone` + `npm install -g .`）。**官网已上线** https://jaspinxu.github.io/Cowait/ （Pages 用 Actions 部署，改 `site/` 或 `docs/media/` 就会自动发布；有 `llms.txt`、站点地图、schema.org 结构化数据）。**独立可执行文件已发布**：GitHub Release 最新是 `v1.7.0`（2027-01-01，release workflow 自动发布，说明换成了 CHANGELOG；每版 5 个平台 + 安装脚本 + SHA256SUMS + THIRD_PARTY_LICENSES.txt；Windows 版从 Release 下载后核对了 SHA256，`--version`、`doctor`、hook 都实测通过），Linux x64 和 macOS arm64 冒烟测试通过；1.0.0 的 Windows 版从 Release 用 install.ps1 装到测试目录实测通过）。发布标签：用户明确说"发"之后 Claude 可以推（1.1.0、1.2.0、1.3.0 都是这样），没说就不要推 |
| 可被找到 | 统一叫 “Cowait for Claude Code”；`docs/compare.md`（+ zh-CN）和同类工具对比；仓库描述、话题、主页都设好了。awesome-claude-code：用户 2026-12-07 本人提交了 [#3923](https://github.com/hesreallyhim/awesome-claude-code/issues/3923)（分类 Session Monitors，机器人验证通过，等维护者审核；**规则要求真人提交**，Claude 只能预填表单）；Product Hunt、Google/Bing 收录由用户本人做过 |
| 付费 | **没有**。1.0.0 开发中做过一版 Polar 许可证和 Pro/Team 方案，用户决定开源后整体删掉了（在 git 历史里，提交 `a99641e` 之后） |
| 独立可执行文件 | Bun 编译。Windows x64 版在用户电脑上实测通过（面板、hook、doctor、install）；Linux x64 和 macOS arm64 在 v1.0.0 的 release workflow 冒烟测试里运行通过；linux-arm64、darwin-x64 只编译过、没运行过（本机 WSL 坏了） |
| 用户电脑上的安装 | **2026-12-12 起 `G:\Cowait` 留着**（打磨那一轮重新 clone 的，`npm install` 过，可以直接 `npm test`、`node dist/cli.js demo`）；没有全局 `cowait` 链接，全局 settings 没装 hook，没有 `~/.cowait`，`data/scratch` 里的试验数据清掉了。2026-12-23 核对过：还是这样，`data/` 里只剩能重新生成的东西；2026-12-24 应用户要求撤掉了这个 clone 里的项目级 hook（`.claude/` 现在是空的）；这个 clone 的本地 git 身份设成了 `Zhaobin Xu`（全局是 `JaspinXu`）。之前几次（12-09、12-10、12-11）都是做完整体移进回收站。**接着开发**：`npm install -g G:\Cowait`（`cowait` 命令指向 clone）→ 在 `G:\Cowait` 里 `cowait install --project`。别同时 `npm i -g cowait-cli`：两个包都提供 `cowait` 命令会冲突 |
| 数据目录 | `G:\Cowait\data`（clone 安装数据跟着程序走；npm 和独立可执行文件用 `~/.cowait`） |
| **用户全局 Claude Code 配置** | **没装**。`C:\Users\19826\.claude\settings.json` 没动过；改全局之前必须再问用户 |
| 项目级安装 | 重新 clone 后在 `G:\Cowait` 里 `cowait install --project`（写 `.claude/settings.local.json`，已 gitignore） |
| 使用方式 | 用户在 Windows Terminal 里开 Claude Code，`cowait split`（或插件的 `/cowait`）把面板开在右边 40%，用 Cowait 开发 Cowait |
| `/cowait` 插件 | `plugin/`（Claude Code 插件，只有一个 hooks 模块 `plugin/hooks/register.ts`）+ 仓库根目录 `.claude-plugin/marketplace.json`，别人用 `/plugin install cowait --marketplace JaspinXu/Cowait` 装。`/cowait` 跑 `cowait split`、`/cowait close` 跑 `cowait close`（`$.process.run`，不经模型、不花 token，`immediate` 所以 Claude 干活时也能用）；Windows 上用全路径 `cmd.exe`（npm 装的是 `cowait.cmd`）并设 `NoDefaultCurrentDirectoryInExePath=1`；找不到命令时提示安装，1.2.0 没有 `close` 时提示更新。2026-12-08 在 Claude Code 2.1.337 + Windows Terminal 实测打开、关闭、已在运行、用法提示都对。插件有自己的版本（`plugin/.claude-plugin/plugin.json`），改了插件要升版本，别人 `claude plugin update` 才拿得到 |

## 在等别人的

- awesome-claude-code [#3923](https://github.com/hesreallyhim/awesome-claude-code/issues/3923)：用户本人提交（规则要求真人），等维护者审核。
- Pane：发现的本地服务问题已按它的 SECURITY.md 私下报告，维护者已回复；修复随 Pane 1.5.0（2026-12-20）发布，发行说明公开致谢了用户。2026-12-23 在本机复测通过（`G:\Pane\Pane.exe`，校验和与构建来源都核对过）：外来 Origin、伪造 Host 一律 403，没有会话的接口 401。2026-12-24 又用真 iPhone 试了手机页：启动、摆放、收起、弹出、关闭都对，要在 Pane 里点一次 Start mirroring。新版 Pane 不让别的程序读它的画面（401），Cowait 已做退路：手机页不再一直等，手机留在 Pane 自己的窗口。

## 发布清单

**发布清单**（仓库已经公开；下面每一步都要用户点头，用户没提之前不要做，也不要反复催）：
1. 发新版本（例如 1.1.1）：改 `package.json`、`package-lock.json`、`site/index.html` 的 `softwareVersion` 和 CHANGELOG → `npm run media`（重录一遍，`git status docs/media` 有变化的图看过再一起提交：截图里的旧文案搜字搜不到）→ `npm test` → 提交推送 → 推 `v1.1.1` 标签（`git -C G:/Cowait tag -a v1.1.1 -m "Cowait 1.1.1"`、`git -C G:/Cowait push origin v1.1.1`），release workflow 编译、签名、发 GitHub Release（`--generate-notes`，之后用 `gh release edit --notes-file` 换成 CHANGELOG 的内容）。最后的 `npm` 任务自动发到 npm：**可信发布**（2026-12-24 配好，npm 的包设置里信任 `JaspinXu/Cowait` 的 `release.yml`，允许直接 `npm publish`），不用 token，也不再要用户按 Windows Hello。**新配置要在 2 天内成功发布一次才生效**，这一条的期限是 2026-12-26 23:30（新加坡时间），npm 上还写着 Pending validation 就是没发过；过期了要用户在包设置里删掉重建（要按两次 Windows Hello），再在 2 天内发一次。所以**推标签就等于发布到 npm，收不回来**。`release.yml` 改名、仓库改名都会断掉，要到 npm 上删了重建。这个任务不装依赖、不跑脚本，发的就是标签里的 `dist/`；失败了用 `gh run rerun <id> --failed` 单独重跑，已经发过的版本会跳过。
2. 搜索收录：**已完成（2026-11-01）**。Google Search Console（网址前缀资源 `https://jaspinxu.github.io/Cowait/`，验证用的 meta 标签在 `site/index.html` 的 `<head>` 里，**别删**）和 Bing Webmaster Tools 都已验证，站点地图已提交，首页已请求收录。Bing 的 “AI Performance” 可以看 Copilot 等 AI 回答有没有引用官网。Product Hunt：用户已建好 https://www.producthunt.com/products/cowait ，预约 2026-11-02 太平洋时间 0:01（新加坡 16:01）上线，README、官网、llms.txt 都已链接。awesome-claude-code：已提交 #3923（见上面“在等别人的”）。被收录后可以在 README 加它的 "Mentioned in Awesome Claude Code" 徽章。
3. 手动发 npm 新版本（自动那条走不通时才用）：命令里照样写 `--registry https://registry.npmjs.org`（这台电脑现在默认就是它，以前是 npmmirror，写上不会错）；在 Claude 的命令通道里没法完成两步验证，要用户在自己的 PowerShell 窗口里运行 `npm publish --registry https://registry.npmjs.org`（测试刚跑过可以加 `--ignore-scripts`），按 Enter 打开浏览器确认。登录会过期（1.1.0、1.4.0、1.5.1 时都过期了）：先 `npm login --registry https://registry.npmjs.org`，**登录后用 `npm whoami` 确认是 `jaspin` 再发**：令牌过期时 `npm publish` 报的是 404 不是 401，很容易看错（1.4.0 第一次就是用户睡着了、登录没完成，发布被拒）。从 PowerShell 开窗口用 `Start-Process wt.exe -ArgumentList '-w','<起个名字>','new-tab','--title','"带空格的标题要自己加引号"','powershell.exe','-NoExit','-File','"<脚本>"'`（`-w new` 在这里什么都不开；先去掉 `CLAUDE*` 环境变量），里面依次运行登录、确认、发布。用户不在电脑前时别开。**登录链接约 5 分钟没人确认就失效**，npm 会退回问 `Username:` 然后自己报错退出（1.5.1 第一次就是这样）：脚本先等用户按一次 Enter 再开始登录，失败了能重来；别用管道给 `npm login` 喂输入，它不是接着终端时不会开浏览器。**npm 的两步验证是存在 Windows Hello 里的通行密钥**：1.5.0 那次点「Use security key」没反应，是 Windows Hello 的 PIN 没设（设置 → 账户 → 登录选项 → PIN，要用这台电脑登记的账号验证），设好就能用；开窗口前可以先调 `WebAuthNIsUserVerifyingPlatformAuthenticatorAvailable` 看是不是 true。**`npm publish` 成功后 npm 还要处理几分钟**（1.5.0 约 4 分钟），这期间 `latest` 仍是旧版，别重发。**npm 从工作目录打包**：发完之前工作区要和标签一致，没提交的改动先 `git stash`。发完在 `G:\Cowait` 以外的目录试 `npx cowait-cli demo`：在 clone 里跑会失败，npx 把 clone 当成了这个包。

## 用户电脑环境（Windows 11）

| | |
|---|---|
| 用户目录 | `C:\Users\19826`（设备名 xusea） |
| Shell | Windows PowerShell **5.1**；Claude Code CLI 跑在 Windows Terminal 里（`WT_SESSION` 有值） |
| Node / npm | v24.22.1（`D:\nodejs`）/ npm 11.18.0，默认 registry 是 npmjs.org（`~/.npmrc`；以前是 npmmirror），缓存在 `D:\DevCache\npm` |
| git | 2.55，`core.autocrlf=true`（仓库有 `.gitattributes` 强制 LF） |
| 已装 | `gh`、`claude`、`codex`、`agy`（Antigravity CLI 1.6.4，2026-12-24 起账号能用，没装 Cowait 的 hook）；ffmpeg（`D:\ffmpeg\bin`，在 PATH 里）；Python 3.13（Miniforge 的 `pytorch_env`，PATH 上的 `python` 就是它；2026-12-11 从 Anaconda 3.11 迁移，见 [docs/history/2026-12-11-python-migration.md](history/2026-12-11-python-migration.md)）。**Bun 没装**，用 `npx --cache G:\Cowait\.npm-cache bun@1.4.4`（`compile.mjs` 会自己找）。WSL 的 Ubuntu 坏了（vhdx 丢了） |
| 浏览器 | Chrome 在 `%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe`；也有 Edge |
| 字体 | Consolas、微软雅黑、Segoe UI Emoji；没有 Cascadia |
| 磁盘 | G: 约 43 GB 空闲；C: 约 64 GB 空闲（2026-12-23） |

PowerShell 5.1 的坑：`Set-Content -Encoding utf8` 写 BOM（JSON 读取已兼容）；不支持 `<` 重定向；管道捕获的中文会乱码（真实终端正常）；`ConvertFrom-Json` 解析大 `state.json` 会失败（用 Node）；调 Claude Code 用 `claude.cmd`。
无头 Chrome 截图：要用 `Start-Process -Wait`（直接 `&` 调用会立刻返回）；窗口最小宽度约 500px，窄于这个的截图会被裁，不是页面的问题。

## 可以清理的东西（删之前先说删哪些）

以前清理过什么见 `docs/history/`。以后再用 worktree 并行开发：工作区里的 `node_modules` 如果是指向主仓库的 junction，先单独删 junction（`cmd /c rmdir <工作区>\node_modules`），再 `git worktree remove`，否则可能把主仓库的依赖一起删了。`npm run compile` 会重新下载 Bun 缓存（约 380 MB，在 `node_modules/.cache/bun`）。C 盘 `%TEMP%` 里 0.2.0 之前测试留下的 `cowait-test-*`、`claude-cfg-*` 小文件夹（约 120 KB）可以请用户自己删：
`Get-ChildItem $env:TEMP -Directory | Where-Object Name -match '^(cowait-(test|frames)-|claude-cfg-)' | Remove-Item -Recurse -Force`
