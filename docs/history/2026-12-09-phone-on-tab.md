# 2026-12-09 · 手机放进手机页

用户第一次用真 iPhone 在 Windows 上跑通 Pane 之后的原话：“这只是在 win 连 ios 成功了，我手头没有安卓手机，有 mac 但短期内用不到，所以其他几种情况希望你能搞定，另外，目前这个 pane 窗口是浮于终端窗口之上的另一个窗口，且他的 pane 窗口多了一堆我们并不需要的功能，且不够清晰也没有接到右边侧边栏手机面板里面，且无法使用滚轮滑动屏幕，声音也是在原手机上，我们是否可以改造 pane repo 的代码，来实现更适配于我们这个项目的效果”。

结果：手机放进了手机页（Windows Terminal 里），iPhone 改用 Cowait 自己的窗口显示 Pane 的画面，安卓在模拟器上实测通过。没有 fork Pane。还没发版（CHANGELOG 的 Unreleased）。

## 1. 为什么不 fork Pane

改 Pane 的代码能做到所有要求，但代价是：

- Pane 是 GPL-3.0。fork 后要么 Cowait 带着一个 GPL 程序发（影响 MIT），要么单独维护一个 GPL 仓库和一个没签名的 exe 让用户再下载一次，用户还得从官方 Pane 换成我们的版本。
- Pane 在快速迭代（一位开发者的新项目），fork 要一直追上游。

而用户的问题其实都在“显示”这一层：多余的按钮、缩放不清楚、不能滚轮、不在手机页里。Pane 内部有一个本机推流服务（pymobiledevice3 的 ScreenStreamServer，127.0.0.1:8766）：`/codec` 给解码参数，`/stream.bin` 是长度前缀的 H.264/HEVC 帧，`/touch`、`/button`、`/key` 收触控和按键。这是 Pane 自己的网页界面在用的接口，Cowait 可以做一个自己的“显示器”接上去，Pane 照旧负责和手机通信。所以决定：**用户继续用官方 Pane，Cowait 只做显示窗口**（`src/phoneview.ts`）。

声音做不到：Pane 的 AirPlay 音频要 shairport，官方 exe 里没有，而且 iPhone 镜像的音频（AAC-ELD）在 Windows 上解不了。记在路线图里的备选：Windows 的 AudioPlaybackConnection 可以把电脑当成 iPhone 的蓝牙音箱。

## 2. 手机放进手机页

难点是“手机页按钮下面那块空白在屏幕上的哪里”。终端不告诉程序自己的字格在哪，但 Windows Terminal 支持 UI Automation：每个分屏是一个 `TermControl`，有 TextPattern。助手找第一行以 `Cowait` 开头的那个，取 `Cowait` 和 `owait` 两段文字的矩形，起点之差就是一格宽、矩形高就是一格高（**范围的矩形比文字宽一格**，直接用宽度除以字数会偏两格，这是第一次实测时手机偏右两格的原因）。

放进去用的是普通的 Win32：去掉标题栏和边框，owner 设成终端窗口（跟着终端最小化、只盖在终端上不盖别的程序），一个后台线程每 30 ms 对齐位置，约每秒三次看终端当前显示的是不是面板所在的标签页，不是就藏起来。为什么不用 SetParent 把它变成终端的子窗口：跨进程的子窗口输入和焦点问题多，scrcpy 和 Chrome 都可能出问题；owner 关系不改变窗口本身。

iPhone 窗口是 Chrome 或 Edge 的 `--app` 窗口（每台 Windows 都有 Edge），页面用 WebCodecs 解码、按物理像素高质量缩放（缩小一半以上时分两步缩，避免锯齿）。滚轮变成一次拖动（停 140 ms 松手），右键回主屏幕，键盘按 HID 码发送。浏览器自己画的标题栏和边框由页面量出来（`outerWidth/innerWidth` × 像素比），用 `SetWindowRgn` 裁掉。本机小服务带随机口令路径，只认自己的 Host、Origin 只能没有或同源，所以别的网页不能借它操作手机。

## 3. 验证

- 安卓：本机装了 Android 模拟器 + scrcpy，在 Windows Terminal 里实测：位置和大小正好（按 `adb shell wm size` 的比例，188×418 居中）、跟着终端移动、切 Cowait 页面和终端标签页时藏起来、跟着终端最小化和还原、窗口变大时重新摆、跟着 Claude 收起/弹出、`h`/Enter/`x`、面板重开后接管已经开着的 scrcpy。
- iPhone 窗口：没有手机时，用 ffmpeg 生成一段竖屏 H.264 测试视频，按 Pane 的协议（`/codec` + 长度前缀帧）做了一个假的推流服务，打开真的 PhoneViewer 和 Chrome 窗口贴进测试面板：画面正常解码，视口正好 192×418 和手机页留的空一致，滚轮变成从下往上的四个触点再松开，点击、右键（Home）、按键都到了推流服务。**还没接真 iPhone**，要用户试。
- 测试：684 个通过（新增 `test/phoneview.test.ts` 和手机页的十几个用例，包括安全检查、浏览器参数、帧尺寸、真助手在 Windows 上编译 UI Automation 并在输入结束后自己退出）。

## 4. 实测时抓到的问题

- 助手的 PowerShell 脚本放进 UI Automation 后超过命令行长度（`spawn ENAMETOOLONG`）：改成用环境变量传。
- 手机偏右两格：见上面“矩形比文字宽一格”。
- 安卓画面上下有黑边：模拟器的屏幕比例和预设的 0.47 不一样，改成读 `adb shell wm size`（有 Override 用 Override）。
- **收起手机后退出面板，手机窗口一直隐藏、没有任务栏按钮，下次还会再开一个 scrcpy**：Node 退出时会结束所有子进程，助手来不及把窗口放回去。改成面板退出前关掉助手的输入并等它退出（`letGoOfWindows`，最多 1.5 秒）；试过让助手 detached 启动，PowerShell 会自己开控制台、读不到管道输入，不行。
- 放回窗口时把整份旧样式写回去，里面的 `WS_VISIBLE` 让隐藏的窗口“被标成可见”；接管时把带 `WS_MINIMIZE` 的旧样式写回去，窗口刚还原又变回最小化。改成只动标题栏和边框两位。
- scrcpy（SDL）的窗口一次 `ShowWindow` 只走一步：隐藏的窗口最小化只会被显示出来。放回任务栏时先把可见区域设成空、显示、再最小化（不闪）；还原时最多重复三次直到真的可见且不是最小化。

## 5. 审查之后又修的

让一个子代理独立审查新代码（只读）：安全部分没发现问题（Host/Origin/口令、路径白名单、CSP、浏览器启动方式都对）。指出的正确性问题修了：

- Pane 推流中途断开时，Cowait 转给页面的请求不会结束，页面会一直等、不重连：上游不是正常结束就把页面的请求也断掉。触控等其他请求 5 秒超时；页面里每个触控请求 3 秒超时，一个卡住不会堵住后面的。
- iPhone 窗口还在打开时退出面板或切走，浏览器会留下来：开始打开就登记（面板退出时关掉），切走时立刻关掉正在打开的窗口，不再排队等它 15 秒。Cowait 的服务没了（面板被强制结束、另一个 Chrome 接管了窗口）时，页面连不上 5 次就自己关窗口（实测 4.5 秒）。
- 窗口助手的跟随线程在拿着锁的时候调用 UI Automation（跨进程，终端忙时会慢），会让其他命令一起等：改成锁外调用。只往 Windows Terminal 上贴、绝不贴到自己身上；面板换了分屏时忘掉旧的 UIA 元素。
- Linux 上关窗口先用 xdotool 的 `windowquit`（像点关闭按钮），没有这个命令的老版本才用 `windowclose`。CI 加了一个 Xvfb + openbox 的任务，用真 X 窗口测找窗口、摆放、最小化、显示、关闭。

## 6. 还剩什么

- 用户用真 iPhone 试 Cowait 的 iPhone 窗口。
- iPhone 的声音（见第 1 节）。
- macOS（iPhone 镜像）、Linux（scrcpy + xdotool）、真 Android 手机：代码按工具文档实现，没在真机上跑过。
- 在别的终端里（不是 Windows Terminal）手机仍然摆在终端旁边：别的终端没有 UI Automation 的文字接口，算不出格子位置。
