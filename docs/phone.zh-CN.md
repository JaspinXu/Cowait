# 手机页

[English](phone.md)

<img src="media/phone-zh.png" alt="手机页：iPhone，Cowait 能检查的都已就绪，点一下就能打开" width="80%">

很多人等 Claude 时会拿起手机。「手机」页干脆把手机搬到屏幕上，这样 Claude 一干完，就能把你叫回来。第一次先选 iPhone 还是 Android，再照着页面上的清单做（能自动检查的会自己打勾），然后按 **Enter** 或点 **▶ 打开手机**：Cowait 会启动投屏软件并帮你摆好窗口。**Android** 在 Windows Terminal 里会把 scrcpy 直接嵌进「手机」页按钮下面的空白里（没有标题栏，跟着终端移动、最小化，切到别的页面或标签页时自动藏起来）；在其他终端里摆在终端旁边。**iPhone** 则把投屏窗口（Windows 上是 Pane 自己的窗口，macOS 上是系统自带的 iPhone 镜像）摆在终端旁边（先放右边，放不下就放左边，两边都放不下才盖在面板那一侧）。打开 **跟着 Claude** 后，Claude 干完或需要你时手机自动收起，你给它派下一个活时再弹回来。按 **x** 关掉手机窗口，和点它自己的关闭按钮一样。退出面板时：放在页面上的手机窗口最小化到任务栏，Cowait 的 iPhone 窗口跟着关闭，其余窗口原样留着。

| 手机 | 电脑 | 投屏工具 | 需要准备 |
|---|---|---|---|
| iPhone | Windows | [Pane](https://github.com/teyboxv1/pane-iphone-mirror-windows)（开源，GPL-3.0；`Pane.exe` 自己下载） | iOS 27 或更高并打开开发者模式、Apple Devices 应用（要打开过一次，连接手机的服务才会运行）、第一次用数据线连 |
| iPhone | macOS | iPhone 镜像（macOS 15+ 自带） | iOS 18+、同一个 Apple 账户；给终端开辅助功能权限，Cowait 才能摆放窗口 |
| 安卓 | 都行 | [scrcpy](https://github.com/Genymobile/scrcpy)（开源） | 打开 USB 调试；Mac 上还要装 adb（`brew install --cask android-platform-tools`）；Linux 上要 X11 会话和 `xdotool` |

Cowait 自己不投屏：它只负责启动投屏软件、找到窗口、摆放、收起和弹出。安卓的 scrcpy 在 Windows Terminal 里直接放到「手机」页上，能用滚轮滑动，Android 11 及以上还会把手机的**声音放到电脑上**。iPhone 留在 Pane 自己的窗口里，摆在终端旁边：在里面点一次 **Start mirroring**（手机保持解锁），点就是点，拖动是滑动，右键回主屏幕，别的按键在 Pane 的工具栏上。iPhone 的声音还在手机上。

（用 Pane 1.4 时，Cowait 能把 iPhone 放进页面上一个只有屏幕的窗口。Pane 1.5.0 只让自己的窗口显示画面，这样更安全，所以这一页会说明，并用它的窗口。）

实测情况：Windows 上，真 iPhone + Pane 1.5.0（从这一页启动、摆放、收起、弹出、关闭，2026-12-24）；安卓用 Android 模拟器试过。Linux（X11）和 macOS 上，安卓也用模拟器试过：Linux 用 Ubuntu 自带的和最新的 scrcpy，macOS 用最新的。每次改到这部分代码都会在 GitHub 上再跑一遍。macOS 的 iPhone 镜像还没试过。

**请用 Pane 1.5.0 或更新的版本。** 旧版本里，你打开的网页有可能操作正在投屏的 iPhone；我们报告了这个问题，[1.5.0](https://github.com/teyboxv1/pane-iphone-mirror-windows/releases/tag/v1.5.0) 起会拒绝这类请求（2026-12-23 实测）。

**关于 Pane。** Pane 是一位开发者的新项目，`Pane.exe` 没有代码签名。接入之前我们读过 Pane 1.4.0 的源码，也把它 Release 里的 `Pane.exe`（SHA-256 `c909bc3d…cbc099b9`）拆开核对过：它确实由标签对应的源码和未改动的 PyPI 包打包而成，除了和手机通信不往任何地方发数据（第一次用时会从 GitHub 下载开发者磁盘镜像，再请苹果的签名服务器为这台手机签名，Xcode 也是这么做的）。有两个习惯还是值得保持：Pane 开着时，本机一直有一个能操作手机的服务，所以**用完请关掉手机窗口**，不要只是收起；长时间不投屏时，在 iPhone 上关掉开发者模式。Cowait 自动找 Pane 时只认它的下载名（`Pane.exe`、`Pane (1).exe`、`Pane-1.4.0.exe`），会显示要运行的是哪一个，之后一直用你第一次打开的那个（按 **p** 可以换成别的）。

[回到 README](../README.zh-CN.md#手机)
