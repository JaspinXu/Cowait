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
- A damaged progress file (a power cut mid-save, a full disk) no longer resets your level, streak, achievements and flashcards: each save keeps the last good copy as `state.json.bak`, the panel restores it and tells you, and the damaged file is kept as `state.json.corrupt-<time>`. Saves are flushed to disk before they replace the old file.
- Windows: a save no longer rewrites `state.json` in place when another program (the status line, an antivirus scan) has it open; it waits a moment and replaces it whole. A save that still fails (a full disk, say) no longer crashes the panel: it says so and tries again.
- macOS/Linux: the data folder (Claude's diffs, your prompt titles and notes) is now private to your account: created `0700` with `0600` files, also by the install script, and a folder an older version left readable by other accounts is closed up when the panel starts.
- Leaving a permission prompt unanswered for more than 15 minutes no longer splits the turn into a titled half and an untitled one with the wrong duration, and a Stop right after such a wait is no longer ignored (no "finished" alert, no coins).
- A turn interrupted with Esc is closed when you send your next message (or after 15 quiet minutes), so the empty Review tab no longer says it is "still going" hours later.
- "Whole turn reviewed" (its XP, the daily quest and the "Nothing Missed" achievement) is granted only once the turn has ended, not after reading the first file while Claude is still writing the rest.
- When more than 150 changes wait, the oldest unread ones that have to make room are counted as archived (so `cowait stats` adds up), the panel says how many, and their turn can no longer count as read in full.
- A turn whose files still wait for review keeps its title and its full-turn credit, however many turns come after it.
- A file Claude edits more than 20 times in a turn stays one card (the latest 20 edits are shown), and a file it changes again after you approved it reopens its card: "N files changed" and coverage count each file once.
- A note on a file follows the same reading-time rule as `y`: written before the change could have been read, it still goes to Claude but earns no ⚡ or XP and does not count toward review coverage (the toast says so).
- `cowait report`: the per-project table can only show the changes still in the review queue (the latest 150); when the period had more, it now says so instead of silently disagreeing with the totals above it.
- `cowait stats` and `cowait report` now include what Claude did since the panel last ran (they used to show 0 turns after an afternoon with the panel closed). They only read: the panel still counts those turns, with their rewards, when it next opens.
- `cowait learn "topic"` with the panel open: the new deck now becomes the current one in the panel (with a toast) instead of being undone by the panel's next save.
- A panel left open overnight now gets the new day's +5⚡ and streak line, and on a new week last week's recap, without a restart (it waits until you finish what you are typing or playing).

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
