# 踩过的坑

> 编号固定（AGENTS.md、代码注释和历史记录都按编号引用），新的坑接在最后。[AGENTS.md](../AGENTS.md) 第 8 节是按场景归好类的短版。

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
35. **脚本写文件时，普通字符串里的 `\b`、`\a` 会变成看不见的控制字符**（2026-12-12 发现）：官网语言脚本的正则 `/[?&]lang=(zh|en)\b/` 里的 `\b` 被写成了退格符（U+0008），`?lang=en`/`?lang=zh` 从此一个都不匹配，README 里的宣传片链接只按浏览器语言打开；AGENTS.md 里的 `G:\android` 也变成了 `G:` + 响铃符 + `ndroid`。Python 里写含反斜杠的内容用原始字符串 `r'...'`，或者直接用 Edit/Write。`test/hygiene.test.ts` 会查官网、README、docs 里的控制字符。
36. **Git Bash 会把以 `/` 开头的参数改成 Windows 路径**：`/model haiku` 发给测试用的 Claude Code 变成了 `D:/Git/model haiku`（被当成 prompt 发给了模型），`gh api /markdown` 变成 `D:/Git/markdown`。往别的程序传这类参数前 `export MSYS_NO_PATHCONV=1`，`gh api` 的路径不写开头的 `/`。往 Claude Code 发 prompt 时，文字和回车要分两次写入（一次写进去的回车会被它当成粘贴的一部分，不提交）。
37. **Codex 项目里的 hooks 不报错也不跑**（2026-12-23 用 0.179.0 实测）：项目没被信任时 `.codex/hooks.json` 直接不加载；信任了项目，新的或改过的 hook 还要在 `/hooks` 里再信任一次。脚本里验证：`codex exec -c "projects={'<Windows 路径>'={trust_level=\"trusted\"}}" --dangerously-bypass-hook-trust --skip-git-repo-check …`，只影响这一次，不改用户的 `~/.codex/config.toml`。
38. **一行命令要同时过 cmd 和 PowerShell**：`"C:\Program Files\nodejs\node.exe" x` 在 PowerShell 里是一个字符串，`C:/nodejs/node.exe` 在 cmd 里不是程序，单引号 cmd 不认。所以 `shellLine` 让程序名裸着、用反斜杠，有空格就写 `node`。`test/tools.test.ts` 在本机有的每个 shell 里真跑一遍。
39. **别同时开几个 vitest 进程**（2026-12-24）：它们抢 `node_modules/.vitest-cache`，在 Windows 上其中一个会在启动时以 EPERM 退出，看起来像“没有失败的用例”，其实一个都没跑。一个进程自己就会并行；看结果要看用例总数，不只看有没有 FAIL。
40. **失败的命令不发 `PostToolUse`**（2026-12-24，Claude Code 2.1.358 实测）：命令以非 0 退出时只来 `PostToolUseFailure`，输出在 `error` 里（第一行 `Exit code N`），没有 `tool_response`。从 1.0 起一直没挂它，所以“改了文件但测试没过”的那条命令改的文件一张卡都没有，红的测试也看不到。Qwen Code 同名；Gemini CLI 不分，都走 `AfterTool`。这个事件也收 `additionalContext`。加新事件时把名字放进 `install.ts` 的 `LATER`：老用户的 hook 里没有它，要提示再装一次，不能算坏了。
