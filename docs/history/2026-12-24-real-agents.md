# 2026-12-24：用真的程序验证

用户要求把上一轮说“还没验证”的都解决并测完：Antigravity、Gemini CLI、Qwen Code 的适配，手机页在 macOS 和 Linux 上。

## Antigravity（`agy` 1.6.3，装在用户电脑上）

- 项目里的 `.agents/hooks.json` 会加载，hook 会跑；真实的 `SessionStart`、`PreInvocation`、`Stop`（`terminationReason: "ERROR"`）和 `fromAntigravity` 对得上，日志里是一条 `prompt` 和一条带原因的 `stop`。
- 没验到：`PostToolUse`（改文件、命令）、中途的留言、停下时的留言。用户的两个账号都没有可用的订阅，模型一步都不肯走。用户决定以后再测。
- 补验的办法：在一个草稿项目里 `cowait install antigravity --project`，`COWAIT_HOME` 指到草稿目录，`agy -p "…"` 让它改一个文件、跑一条命令，看 `events.jsonl`。

## Gemini CLI、Qwen Code：真的程序 + 假的模型

- **为什么这样测**：两个都能把模型地址指到本机。一个小服务按剧本回答（改文件、新建文件、跑命令、说完了），CLI、hook、`cowait install`、数据文件全是真的，不要账号、不花钱，能放进 CI。用户目录也指到测试自己的文件夹，不碰本机的配置。
- **抓到一个文档里看不出的错**：Gemini CLI 被 `deny` 留住以后，把理由当成新消息再发一次 `BeforeAgent`，面板多出一轮，标题是“[Cowait] While you were working…”。先写了会失败的测试再修。
- Qwen Code 交互时会弹框请你同意项目里的 hook（和我们写的一致）；无人值守时要在它自己的设置里打开文件夹信任。
- Gemini CLI 在 GitHub 的机器上（看 `GITHUB_SHA`）会藏起大部分环境变量，hook 拿不到 `COWAIT_HOME`：只影响测试，测试里去掉了 `GITHUB_*`。
- `agents.yml` 在三个系统上跑，改了相关代码跑，每周也跑一次：这些工具更新快，hook 变了我们要先知道。

## 手机页：真的安卓系统 + 真的 scrcpy，在 Linux 和 Mac 上

- `phone.yml` 在 GitHub 的 Linux 机器上启动安卓模拟器（有 KVM），在 Xvfb + openbox 里用 Cowait 自己的代码把 scrcpy 打开、收起、弹出、关闭，并截图。两组：Ubuntu 自带的 scrcpy 3.3.4 + Android 13，最新 scrcpy + Android 15。
- **抓到两个错**，之前的测试用的是假的 `xdotool`，都看不出：
  - 用 Ubuntu 自带的 scrcpy 根本打不开手机：窗口刚建好、还没画面时就被我们改了大小，scrcpy 除以零退出（gdb 里看到 `SIGFPE`）。现在等它自己把窗口显示出来（有 `WM_STATE`）再动。
  - Claude 开工、手机弹回来时抢走键盘，接着打的字进了手机。现在弹回来以后把键盘还给原来的窗口。
- macOS：GitHub 的 Intel Mac 能跑模拟器，只是慢（Android 13 八分钟没起来，Android 11 六分钟）。又抓到三个：scrcpy 进程刚起来、还没有窗口时就去摆放，结果窗口停在它自己打开的地方；`quit` 对 scrcpy 不起作用，关不掉；收起手机以后 macOS 把键盘给了 Finder，不是终端，接着按 `y`/`n` 没反应。都先看到真的失败再修，最后一个是两个版本同时跑、一红一绿确认的。
- `test/mac.test.ts` 用 TextEdit 代替手机，在新的 macOS 上半分钟测一遍窗口控制，改这块时先看它。
- 没验到的：macOS 的 iPhone 镜像要一台 Mac 配一部 iPhone，没有条件测，界面上照旧说明还没在真机上试过；真的安卓手机（用的都是模拟器）。
