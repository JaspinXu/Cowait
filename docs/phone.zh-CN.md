# 手机页

[English](phone.md)

<img src="media/phone-zh.png" alt="手机页：iPhone，Cowait 能检查的都已就绪，点一下就能打开" width="80%">

很多人等 Claude 时会拿起手机。「手机」页干脆把手机搬到屏幕上，这样“Claude 干完了，回来看看”这一刻还能叫到你。第一次选好手机型号，照着页面上的清单做（能自动检查的会自己打勾），然后按 **Enter** 或点 **▶ 打开手机**：Cowait 会启动投屏软件，把手机直接放进「手机」页按钮下面的空白里：没有标题栏，跟着终端移动、最小化，切到别的页面（Cowait 的或 Windows Terminal 的标签页）时自动藏起来。这是在 Windows Terminal 里；在别的终端里，窗口摆到终端旁边（先放右边，放不下就放左边，两边都放不下才盖在面板那一侧）。打开 **跟着 Claude** 后，Claude 干完或需要你时手机自动收起，你给它派下一个活时再弹回来。按 **x** 关掉手机，和点它自己的关闭按钮一样；退出面板时手机收到任务栏。

| 手机 | 电脑 | 投屏工具 | 需要准备 |
|---|---|---|---|
| iPhone | Windows | [Pane](https://github.com/teyboxv1/pane-iphone-mirror-windows)（开源，GPL-3.0；`Pane.exe` 自己下载） | iOS 27 或更高并打开开发者模式、Apple Devices 应用（要打开过一次，连接手机的服务才会运行）、第一次用数据线连 |
| iPhone | macOS | iPhone 镜像（macOS 15+ 自带） | iOS 18+、同一个 Apple 账户；给终端开辅助功能权限，Cowait 才能摆放窗口 |
| 安卓 | 都行 | [scrcpy](https://github.com/Genymobile/scrcpy)（开源） | 打开 USB 调试；Mac 上还要装 adb（`brew install --cask android-platform-tools`）；Linux 上要 X11 会话和 `xdotool` |

Cowait 自己不投屏：它只负责启动投屏软件、找到窗口、摆放、收起和弹出。只有一个例外，为了让 Windows 上的 iPhone 更清楚、更简洁：Pane 开始投屏后（Pane 允许的话，Cowait 会替你按它的 Start mirroring），Cowait 用自己的窗口（一个什么都没有的 Chrome 或 Edge 应用窗口）把 Pane 的画面放进「手机」页，窗口和手机屏幕一样的比例和圆角，高质量缩放。**鼠标滚轮像手指一样滑动**，滚轮停在哪画面就停在哪（不会一甩就翻过去）；右键回主屏幕，键盘可以打字。手机上面一排是 iPhone 的按键：主屏幕、多任务、通知、控制中心、音量、锁屏，还有截图（手机原分辨率的 PNG，存在“图片/Cowait”）；按 **1**–**4**、**-**/**+**、**l**、**s** 也一样。Pane 自己那个带一堆按钮的窗口收到任务栏，但要一直开着（和手机通信的是它）。画面只在这台电脑里从 Pane 转到这个窗口，走的是带随机口令的本机地址，别的程序和网页用不了。这个窗口出不来时（没有 Chrome 或 Edge，或者 Pane 换了推画面的方式、不让别的程序显示它的画面），照旧用 Pane 自己的窗口，这一页也会直接说明，不会一直等。安卓的 scrcpy 本来就能用滚轮滑动，Android 11 及以上还会把手机的**声音放到电脑上**；iPhone 用 Pane 时声音还在手机上。

实测情况：Windows 上，iPhone + Pane（包括 Cowait 自己的 iPhone 窗口）用真 iPhone 试过：画面、滚轮、每个按键和截图；安卓用 Android 模拟器试过。macOS 和 Linux 按工具文档实现，还没在真机上试过。

**请用 Pane 1.5.0 或更新的版本。** 旧版本里，你打开的网页有可能操作正在投屏的 iPhone；我们报告了这个问题，[1.5.0](https://github.com/teyboxv1/pane-iphone-mirror-windows/releases/tag/v1.5.0) 起会拒绝这类请求（2026-12-23 实测）。

**关于 Pane。** Pane 是一位开发者的新项目，`Pane.exe` 没有代码签名。接入之前我们读过 Pane 1.4.0 的源码，也把它 Release 里的 `Pane.exe`（SHA-256 `c909bc3d…cbc099b9`）拆开核对过：它确实由标签对应的源码和未改动的 PyPI 包打包而成，除了和手机通信不往任何地方发数据（第一次用时会从 GitHub 下载开发者磁盘镜像，再请苹果的签名服务器为这台手机签名，Xcode 也是这么做的）。有两个习惯还是值得保持：Pane 开着时，本机一直有一个能操作手机的服务，所以**用完请关掉手机窗口**，不要只是收起；长时间不投屏时，在 iPhone 上关掉开发者模式。Cowait 只会运行按 Pane 下载名命名的文件（`Pane.exe`、`Pane (1).exe`、`Pane-1.4.0.exe`），会显示要运行的是哪一个，并且之后一直用你第一次打开的那个（按 **p** 可以换）。

[回到 README](../README.zh-CN.md#手机)
