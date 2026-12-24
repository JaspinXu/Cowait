# 2026-12-24：全面可靠性、安全性、性能与文档同步优化

本轮在不变更对外版本号（保持 `1.5.2`）、不触碰全局配置、不改动依赖白名单的前提下，对核心引擎、安全边界、UI 渲染、边界容错、CI 脚本与官网/文档进行了一轮系统性加固。

## 主要改动与技术取舍

### 1. 并发锁、日志补读与路径安全（P0）
- **原子单实例锁（`src/engine/store.ts` `acquireLock`）**：原实现先 `lockHolder()` 再 `writeJsonAtomic()`，存在 TOCTOU 竞态。改为 `fs.writeFileSync(..., { flag: 'wx', mode: privateMode(...) })` 原子建锁；遇到 `EEXIST` 时检查 `lockHolder()`，若持有者过期或进程已退出则删除旧锁并重试（最多 3 次），最后复读校验 PID 归属。
- **`currentState()` 完整排空日志（`src/engine/store.ts`）**：原实现只调一次 `readNewEvents()`，当 hook 触发 8 MB 轮转或积压超过 4 MB（`READ_MAX`）时，`cowait stats` / `cowait report` 会漏读后续事件。改为上限 20 轮的排空循环，直到既无新事件且 `offset` 不再变化。
- **路径穿越归一化（`src/paths.ts` `normPath`）**：改用 `path.posix.normalize()` 规范 `.` / `..`，并单独处理 Windows 盘符前缀（保证 `C:\`、`C:\proj\..\..` 均归为 `c:`），确保 `within('/proj/../other', '/proj') === false`。
- **`statusLine` 防终端注入（`src/statusline.ts`）**：对 `model` 和目录名调用 `safeText()`，避免恶意仓库目录名或模型名注入 ANSI/OSC 转义序列。
- **外部程序安全启动（`src/exepath.ts`、`src/install.ts`、`src/tools.ts`、`src/cli.ts`、`src/learn/llm.ts`、`src/phone.ts`）**：`SYSTEM` 补齐 `taskkill`，POSIX 下 `onPath()` 改用 `fs.statSync(file).isFile()` + `fs.accessSync(file, fs.constants.X_OK)`（Windows 保留 `lstatSync` 兼容 `wt.exe` 应用别名）；`install.ts`（`git`、`claude`）、`tools.ts`（`git`）、`cli.ts`（`tmux`、`git`）改走 `onPath()`，`llm.ts` 改用 `systemExe('taskkill')`，`phone.ts` 的 `findBin()` 复用 `onPath()` 并校验 `isFile()`。
- **配置严格校验与损坏隐私兜底（`src/config.ts`）**：`loadConfig()` 按 `SETTING_RULES` 校验枚举、整数边界和非空文本，越界项回退默认值；文件损坏时同步关闭 `promptTitles`、`updateCheck`、`feedback`。

### 2. 超时、断管与平台助手容错（P0）
- **`viaApi()` 请求超时（`src/learn/llm.ts`、`src/i18n.ts`）**：通过 `AbortController` + `setTimeout`（默认 120 s）覆盖请求与响应体读取，超时抛 `AiError('timeout')`；同步更新中英文 `ai_timeout` 文案以同时适用于 API 与 CLI。
- **终端与剪贴板断管容错（`src/ui/mouse.tsx`、`src/phone.ts`、`src/cli.ts`）**：`setMouseReporting()` 外包 `try/catch` 避免退出清理时因 EPIPE 跳过 `releaseLock()`；`copyText()` 监听 `p.stdin.on('error')` 并防重复 resolve；`cmdStatusline` 给 `stdin` 补 `error` 监听。
- **Windows / macOS 窗口助手稳定性（`src/winctl.ts`）**：`WindowsCtl.fail()` 清空残余 `this.buf`；C# 声明 `gdi32.dll` `DeleteObject`，当 `SetWindowRgn` 返回 `0` 时释放区域防 GDI 句柄泄漏；`MacCtl` 的 `q()` 同步剥离 `\r` 与 `\n`。

### 3. 类型安全、时钟注入与 TUI/工具细节（P1）
- **时钟注入（坑 31）**：`chooseMode(s, cfg, predictedMs, now = Date.now())` 透传 `now`；`Friday.tsx` 与 `Learn.tsx` 的按天判断和记录改用传入的 `now`（`Learn.tsx` 的快速翻面防刷仍保留真实经过时间 `Date.now() - flippedAt.current` 避免受时钟节流影响）。
- **强类型与状态清洗（`src/engine/state.ts`、`src/game/friday.ts`、`src/ui/Puzzle.tsx`、`src/ui/Sprint.tsx`）**：消除 `State.puzzle` / `State.sprint` 的 `any` 与多余断言；`normalizeState()` 对数字和字符串原语字段加 `Number.isFinite` 与类型兜底；`checkRun()` 归一化 `flags`。
- **渲染与回调优化（`src/ui/App.tsx`、`src/ui/Pixel.tsx`、`src/ui/Review.tsx`、`src/ui/Today.tsx`）**：`App.tsx` 中 `onSignals`、1.5s 自动切页延时回调与按键处理统一读 `cfgRef.current` / 复检 `autoRef.current`，空闲时将 `setNow` 降频至 15s（忙时保持 1s），并增加 `aliveRef` 防止组件卸载后异步 toast 泄漏定时器；`PixelArt` / `Portrait` 使用 `React.memo` 与 `useMemo`，`Review.tsx` 将 `diffStats(lines)` 放入 `useMemo`，`Today.tsx` 的 `barW` 改用 `stringWidth(head)`。
- **AI 卡片截断抢救与空卡组防护（`src/learn/generate.ts`）**：`wholeCards()` 先过 `fixControlChars` 再定位首个 `/\[\s*\{/`，避免正文中的 `[note]` 干扰；`tidy()` 后为空时抛明确错误，禁止写入空卡组。
- **其他边界修复**：`cmdUninstall` 的 `all` 展开为 `AGENT_IDS`；`removeHooks()` 防护非数组 `entry.hooks`；`shelledits.ts` 优化 `overflowed` 重跑条件、去重 `'printenv'`、`plainRepo()` 拦截 `worktree`、`git config -f/--file` 视为可能写入；`feedback.ts` `endedFile(sid)` 限制长度 120；`PhoneViewer.open()` 在浏览器提前退出/报错时立即唤醒 waiters；`Phone.tsx` `tidyPath` 改用 `within()`；`report.ts` 统一 HTML/Markdown 表格“已读”口径并转义项目名中的 `|`。

### 4. 官网、文档、CI 与行尾统一（P2）
- 同步 `site/index.html`（手机页对齐 Pane 1.5.0、JSON-LD 多 Agent、终端快捷键大小写不敏感与防重复建输入框）、`site/llms.txt`、中英文 `README` 与 `docs/phone*.md`。
- `.github/workflows/ci.yml` 增加 Linux 下 `git diff --exit-code dist/` 校验；`scripts/site.mjs` 改用 `fileURLToPath`；`scripts/install.sh` 的 `awk` 兼容 CRLF `SHA256SUMS`。
- 将 `src/engine/predict.ts`、`test/engine.test.ts`、`docs/history/2026-12-23-pip-and-first-run.md` 统一为 LF。
- 补齐多子进程并发竞争 `panel.lock`（`test/lock.test.ts`）、POSIX 非可执行文件跳过（`test/exepath.test.ts`）、日志轮转排空、`within()` 路径穿越、`loadConfig()` 校验与损坏兜底、`viaApi()` 超时等回归测试。
