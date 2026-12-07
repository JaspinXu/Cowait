# Changelog

## Unreleased

**Your phone, next to the panel** (a fifth tab, Phone)
- Pick iPhone or Android once; the tab shows a checklist for your computer and ticks off what it can check by itself (the driver, the app, a connected device). Every step that needs a download has an [Open] or [Copy command] button.
- **Enter** (or click **▶ Open phone**) starts the mirroring app and puts its window beside the panel, or over the panel's side when the screen is full: [Pane](https://github.com/teyboxv1/pane-iphone-mirror-windows) for an iPhone on Windows, iPhone Mirroring on a Mac, scrcpy for Android. Cowait never handles the picture; it only starts the app and moves its window.
- **Follow Claude** (on by default): the phone steps aside when Claude finishes or needs you, so the "come and review" moment still reaches you, and comes back when you give Claude its next task (only if Cowait was the one that put it away).
- Tested end to end on Windows (window placement, following Claude); macOS and Android are built to the same plan but not yet tried on real hardware.
- Pane is only looked for under the names its download gets (`Pane.exe`, `Pane (1).exe`, `Pane-1.4.0.exe`), the tab shows which file it will run, and the one you open first is kept (**p** to change it). Pane 1.4.0's source and `Pane.exe` were checked before this shipped; see the README.

**Easier to start**
- **Mouse everywhere**: tabs, cards, buttons, game choices, settings and the key hints in the footer all take a click; the wheel moves through lists and a right click goes back. To select text by dragging, hold Shift, or turn mouse clicks off in Me → Settings.
- A new welcome screen: what Cowait is in three steps, one key (or click) to connect this project, and **d** for a two-minute demo that returns to the welcome screen when you're done.
- A one-line tip the first time you open each tab; it goes away on your first key or click.
- The help screen is shorter and fits a 60×26 pane.

**Fixes**
- **Windows: the hooks now run when Claude Code uses PowerShell for them** (it does when Git Bash isn't installed, and on some machines even when it is). The old hook was one command line starting with a quoted path, which PowerShell reads as a string: no hook ran, the panel never saw a change and notes were never delivered. Hooks are now written as a program and its arguments, which Claude Code (2.1.139 or newer) starts without any shell. Opening the panel updates hooks written by older versions in place (a backup goes to Cowait's `backups` folder); `cowait doctor` flags old hooks and a Claude Code that is too old. The optional status line is written so PowerShell and Git Bash both run it.
- A key pressed right after closing an alert or the help screen (Tab, say) is no longer swallowed.
- The footer no longer shows the previous tab's keys for a moment after switching; a new Claude turn no longer pulls you off the Phone tab in auto mode.
- Website: the language switch, install tabs, copy button and tab switcher work again (the page script stopped at its first line since 1.0.0).
- Turning **Follow Claude** off (or the bell) takes effect at once; before, the panel kept the setting it started with until you restarted it.
- Clicking the "Claude finished" alert while writing a note only closes the alert; it no longer sends the half-written note. Clicking "Tab" in the header no longer types a Tab into a running Code Sprint.
- While a text box or Code Sprint is open, a right click (Windows Terminal's paste) no longer cancels it and the wheel no longer types arrow keys into it.
- A mouse report split between two reads no longer turns into an Esc plus stray characters.
- The phone window is found by Pane's exact title, so a browser or app window whose title starts with "Pane" is never moved or hidden by mistake.
- When Claude finishes and a queued prompt starts at once, the phone comes back for the new turn instead of staying hidden.
- Switching between iPhone and Android with a phone window open puts the old window away; the Open button works right after switching.
- If the Pane.exe you chose is moved or deleted, Cowait asks you to choose again instead of running another Pane download it finds.
- A window helper that cannot start (PowerShell blocked by policy, say) no longer crashes the panel.
- The bundle leaves out Ink's developer-tools code (and the `ws` library it brought along): 130 KB smaller.
- After a panel was closed with its window (not with q), Cowait no longer refuses to start with "another panel is already running" when Windows has given that PID to some other program: a running panel refreshes its lock every 10 s, and a lock older than 30 s is ignored.
- `cowait split` no longer says ✓ when nothing opened: a panel already running for the same data folder is reported in your own pane (before, tmux, zellij, kitty and iTerm2 flashed a pane that closed at once), and a Windows Terminal that cannot be started is reported as a failure.
- `cowait split` works in tmux older than 3.1 (Ubuntu 20.04, Debian 10, RHEL 8), which rejected the split size with "-l invalid".
- `cowait split` gives the panel at least 40 columns when the window has room for both (40% of a 90-column window was too narrow to draw).
- Inside WSL, `cowait split` says how to open the pane instead of handing Windows Terminal Linux paths; from a VS Code or JetBrains terminal it no longer opens the panel in some other Windows Terminal window.
- Running `cowait` where it has no terminal (Claude Code's `!cowait`, a pipe, ssh without -t, Git Bash's own window) says to run it in a terminal pane or use `cowait split`, instead of crashing with Ink's "Raw mode is not supported" after spending the day's +5⚡.
- If the panel ever crashes, the error stays on screen with a link for reporting it; before, it was printed on the panel's own screen and wiped as the panel closed, so the panel just vanished.
- Closing the panel's window or pane, or stopping it with `kill`, `pkill node` or Ctrl+Break, now gives the lock back and restores the terminal (main screen, mouse reporting off, cursor on); before, a shell that outlived it was left in the panel's screen typing mouse codes at every click.
- In a shell that exports `CI` or `CONTINUOUS_INTEGRATION` (some dev containers do), the panel is drawn again instead of staying blank.
- In a pane narrower than 40 columns the panel shows one line, "Cowait needs at least 40 columns (now N): widen this pane", instead of a screen that wraps and scrolls into garbage; it comes back as you widen the pane. At 40 columns every tab stays in the header (the "auto Tab ⇄" hint steps aside).

## 1.1.0 · 2026-12-07

**Friday Ship, a pixel-art visual novel** (the first game on the Play list)
- A week at a five-person startup: you're the new engineer, and on Friday the first customer goes live. Six characters with pixel portraits that talk (the mouth moves while a line types out) and blink; one shift of about six scenes a day.
- Four meters (Code, Ship, Team, Trust). Choices come back days later (let Pip merge its own pull requests on Monday, meet the dropped table on Wednesday); ten endings to collect, shown in a gallery.
- The first shift each day is free, more cost 2⚡. **Insight**: after reading 3 of Claude's real changes in a day, each choice shows which way it moves the meters.
- The story is a bilingual script (`src/game/fridayScript.ts`) checked by tests: every flag that is read is set somewhere, every ending is reachable, and a simulated careful player makes it to Friday almost every time while a random one does about half the time.
- A new daily quest (work one shift) and three achievements (24 in all). Settings: **Animation** (typing, talking, blinking) can be turned off.

**Fixes**
- The README's command table and source tree had stray `>>>>` lines; the dungeon card "Ship on Friday" is now "Friday Deploy" (周五发版), so the name only means the game.

## 1.0.0 · 2026-11-01

The first version meant for other people, released as open source (MIT): every feature free, no account.

**Review**
- Changes are grouped by Claude turn: the turn's title (the first line of your message, kept on your machine), how long it took, whether tests passed, and its files as a row you move through.
- `Y` approves a whole turn. Only files that stayed on screen long enough count as reviewed; the rest are approved but not counted.
- Enter on the "Claude finished" alert jumps to that turn's unread files.
- Changes left unreviewed for more than a day are archived (counted as skipped).

**Play**
- The Play tab is a list of three games: Debug Dungeon, **Stack Puzzle** (one a day, the same for everyone, with a spoiler-free share line; practice puzzles too) and **Code Sprint** (type 5 lines, often the ones Claude just wrote).
- Debug Dungeon overtime mode: tougher bugs, double win reward.

**Progress**
- XP and levels, a daily streak (useful days only), three daily quests, 21 achievements, a weekly recap.
- A new **Me** tab: level, streak, quests, achievements, settings.

**First run and polish**
- A welcome screen that hooks Cowait into the current project with one key, and switches language with `L`.
- One footer line with the current tab's keys; feedback first, rewards after.
- Help fits a 60×26 pane; every screen is checked at 60 and 46 columns in both languages.

**Install and tools**
- `npm install -g cowait-cli` (the command is still `cowait`). Standalone binaries for Windows, macOS and Linux (no Node needed) on GitHub Releases, with install scripts that verify SHA-256 and update in place.
- `cowait hook` for binary installs (about 32 ms per call on Windows), `cowait update`, `cowait split` for zellij, WezTerm, kitty and iTerm2 too.
- `cowait report`: a light HTML (or Markdown) review report per day and project.
- A product page in `site/`; CI on Windows, macOS and Linux; tagged releases build, sign and publish automatically.

## 0.2.0 · 2026-11-01

One card per file, notes to Claude at any time, honest reviews (skims don't count), a narrow-pane layout.

## 0.1.0 · 2026-11-01

Review cards, Debug Dungeon, flashcards, the hook and the economy.
