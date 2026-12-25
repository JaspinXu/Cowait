# The Phone tab

[简体中文](phone.zh-CN.md)

<img src="media/phone-en.png" alt="Phone: an iPhone with everything Cowait can check in place, one click from opening" width="80%">

Plenty of people pick up their phone while Claude works. The Phone tab brings it onto the screen instead, so the "Claude is done, come and look" moment still reaches you. Pick your phone once and follow the checklist the tab shows (it ticks off what it can check by itself). Then **Enter**, or click **▶ Open phone**: Cowait starts the mirroring app and places its window for you. For **Android** in Windows Terminal, scrcpy sits right on the Phone tab under its buttons (no title bar, moving and minimizing with the terminal, out of sight while you are on another tab of Cowait or Windows Terminal); in other terminals it goes beside the terminal. For **iPhone**, the mirroring window (Pane on Windows, iPhone Mirroring on macOS) goes beside the terminal (on its right, else on its left, over the panel's side only when neither has room). With **Follow Claude** on, the phone steps aside when Claude finishes or needs you, and comes back when you give Claude its next task. **x** closes it, as its own close button would. Quitting the panel puts a phone on the tab on the taskbar; Cowait's own iPhone window closes, and other windows stay open.

| Phone | Computer | Mirrored by | What you need |
|---|---|---|---|
| iPhone | Windows | [Pane](https://github.com/teyboxv1/pane-iphone-mirror-windows) (open source, GPL-3.0; download `Pane.exe` yourself) | iOS 27 or newer with Developer Mode on, the Apple Devices app (opened once: its phone service starts with it), a cable the first time |
| iPhone | macOS | iPhone Mirroring (built into macOS 15+) | iOS 18+, the same Apple Account; Accessibility permission for your terminal so Cowait can move the window |
| Android | any | [scrcpy](https://github.com/Genymobile/scrcpy) (open source) | USB debugging on; on a Mac also adb (`brew install --cask android-platform-tools`); on Linux an X11 session and `xdotool` |

Cowait mirrors nothing itself: it starts the app, finds its window, and moves, hides and shows it. Android's scrcpy goes on the tab itself in Windows Terminal; it scrolls with the wheel and, on Android 11 and later, plays the phone's **sound on the computer**. The iPhone stays in Pane's own window, beside the terminal: press **Start mirroring** there once (keep the phone unlocked), click to tap, drag to swipe, right-click for Home; Pane's toolbar has the other buttons. An iPhone's sound stays on the iPhone.

(With Pane 1.4 Cowait could show the iPhone in a bare window on the tab. Pane 1.5.0 keeps its picture to its own window, which is the safer choice, so the tab says so and uses that window.)

What has been tried: on Windows, a real iPhone with Pane 1.5.0 (starting it from the tab, placing, hiding, showing and closing it, 2026-12-24), and Android with an Android emulator. On Linux (X11) and macOS, Android with an emulator: on Linux with Ubuntu's own scrcpy and the latest, on macOS with the latest. Those checks run on GitHub each time this code changes. iPhone Mirroring on macOS has not been tried yet.

**Use Pane 1.5.0 or newer.** In older versions a web page you visited could control the mirrored iPhone; we reported it, and [1.5.0](https://github.com/teyboxv1/pane-iphone-mirror-windows/releases/tag/v1.5.0) refuses such requests (checked on 2026-12-23).

**About Pane.** Pane is a young project by one developer, and `Pane.exe` is not code-signed. Before pointing Cowait at it, we read Pane 1.4.0's source and took its `Pane.exe` apart (SHA-256 `c909bc3d…cbc099b9`, the one in its release): it is built from the tagged source and unmodified PyPI packages, and it talks only to the phone, except the first time, when it downloads the developer disk image from GitHub and has Apple's signing server approve it for your phone, as Xcode does. Two habits are still worth keeping: while Pane runs it keeps a local service that can operate the phone, so **close the phone window when you are done** instead of only hiding it; and turn Developer Mode off on the iPhone when you stop mirroring for a while. When it looks for Pane by itself, Cowait only takes a file named like Pane's download (`Pane.exe`, `Pane (1).exe`, `Pane-1.4.0.exe`), shows which one, and keeps using the one you opened first (**p** to change it).

[Back to the README](../README.md#phone)
