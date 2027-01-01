# Changelog

## Unreleased

- `cowait --help` says what the panel is for now.

## 1.7.0 · 2027-01-01

**Take a break: the panel is for resting first, and reading the changes is up to you**
- **One question when you open it: while Claude works, do you want to take a break or follow what it changes?** A break is the default. After updating you are asked once too; change your mind in the first row of Me → Settings or with `cowait config style relax|review`.
- **Taking a break:** when Claude starts, the panel goes back to the games by itself, and every game is free, as often as you like. What Claude changed waits on its tab without a number and without popping up.
- **When Claude is done, one line says how it went:** "Claude is done: 3 files changed, tests pass". Enter shows what changed and Esc takes you back to where you were; any other key plays on. It says so, too, when the tests fail.
- **Follow what it changes** is Cowait as it was: changes first, ⚡ for reading, games after.
- **A day counts towards your streak when you finish anything here:** a game, 5 cards or one change. Games alone used not to count. While you take a break, none of the daily quests is about reading code.
- **Friday Ship keeps your place:** leave in the middle of a scene, for another tab or the game list, and you come back to the same line. It used to start the scene over.
- If Cowait is not connected to Claude Code yet, the games tab says how.

## 1.6.2 · 2026-12-25

- **Fixed: what a command changed could be missing from the panel when git was slow.** If `git status` took between 2.2 and 2.5 seconds (a very large repository, a busy machine), the files a command had written were left out without a word. New in 1.6.0; if you are on 1.6.0 or 1.6.1, update.

## 1.6.1 · 2026-12-25

- **Clearer wording, in both languages.** Lines that were wrong or confusing (how ⚡ is earned, splitting in macOS Terminal, what goes on the network, the warnings around undo) now say what Cowait does.

## 1.6.0 · 2026-12-25

**Take a change back with one key**
- **`x` undoes Claude's change to a file, on disk.** Edited, created, rewritten or changed by a command: the file goes back to exactly what it was. With several changes on the card, press the number of the one that should go (or click it); Enter takes them all. **`u` puts it back.**
- **Claude is told, and does not redo it.** Your reason goes along if you type one. Tried in 57 real sessions, with a change taken back while Claude was working: it never redid one.
- **Exactly, or not at all.** Cowait writes only while the file is byte for byte what Claude left, and only when it knows what was there before. If you or a formatter have been in it since, or a command wrote to a file git does not track, nothing is written and Claude is asked to undo it instead. In all 50 real sessions we tried, Claude did undo it, even though the user's message had asked for that very change. On 88 files from the history of three projects, every change it took back came out as `git apply -R` makes it. What the file held before `x` is kept for a week.
- **Committed already? It can still go.** The file on disk goes back, the commit stays as it is, and both you and Claude are told so.

**Reading is quicker**
- **The words that changed are highlighted** inside edited lines.
- **A long line shows the part that changed.** A paragraph of a README, a prompt or a line of JSON is one line of hundreds of characters. The card stopped after the first 400, so a change further on could not be seen, and still counted as read. Now it shows what changed, with a few words on both sides.
- **Tabs turned into spaces show up.** Claude Code's own diff passes over them, yet they break a Makefile. The tab is drawn as `→`.
- **A file Claude edited and then ran a command on is shown once,** as it is now, not first as edited and then again as formatted.
- **Changed again after you read it?** The new part comes first; what you have already read is below it, dimmed, and does not have to be read twice. A command that writes a file again without changing it no longer puts it back in the queue, and one that takes out something you had read says so.
- **Notes say which lines you mean.** A note on a change that does not fit the screen carries the line numbers you were looking at.

**Nothing slips through**
- **What you never saw is not counted as read.** `y` on a long file with changes further down still approves it, and says how many you did not get to. The same goes for what does not fit on a card (a change of many hundred lines, an image) until you open the file with `o`, and for a note or an undo in place of the `y`. Only lines that were really on screen count, however short the pane, and seeing just the old lines of a change is not enough.
- **Large changes are shown to 800 lines a file, up from 240.**
- **A command that changes files and commits them in one go gets cards** (`sed -i … && git commit`, `npm version`). They were missing: git has nothing to report by then. The first commit of a new repository counts too.
- **A command that changes more than 40 files names the others.** They used to be left out without a word.
- **With notes kept to yourself, what you wrote stays on the card** when the file changes again, and when you undo it.

Fixed: a change that arrived while you were typing a note no longer counts as read. A command that rewrote a great many files at once, or thousands of places in one, could leave no card at all. A file that git does not track is no longer called new when a command wrote to it: it may have been yours. A byte order mark no longer shows up as part of a file's first line. The quiz on Claude's latest changes leaves out the ones you undid.

## 1.5.4 · 2026-12-24

**Nothing missed, nothing sent to the wrong place**

- **A long stretch of work with the panel closed is all there when you open it.** Past 8 MB the hook starts a new log; if the panel had read everything before it closed, the full log was skipped, and its changes never got a card.
- **A note goes to the session you were writing to.** When another session started, or yours ended, while you were typing, the note could leave for the other project. And a note file another program had open for a moment could be handed to a session in any project.
- **Files written by `sed`'s own `w` command get a card.** `sed -n 'w copy.js'` and `s/a/b/w out.txt` passed for commands that only read.
- Windows: the install script works in a Windows PowerShell 5.1 started from PowerShell 7 (it could not find `Get-FileHash` there and stopped). Two installs running at the same time no longer delete each other's download, and if the new `cowait.exe` cannot be put in place, the old one goes back.
- Three panels started at the same moment as one that had crashed could still end up with two running: a running panel's lock is now never moved at all.
- Winning the Debug Dungeon in overtime says +10⚡, which is what it always paid. The help no longer describes iPhone buttons that only an old version of Pane has.

## 1.5.3 · 2026-12-24

**What Claude's commands did, all of it**
- **Files changed by a command that then failed get a card.** Claude Code reports a command that exits with anything but 0 (failing tests after a fix, a build that stops half way) as a separate event, and Cowait never listened to it: those files were missing from the review, and the failed test run was not shown. **Run `cowait install` once more to add it to hooks you already have**; `cowait doctor` says when it is not there yet.
- **A turn's tests count as they ended.** Red, then fixed, then green is green, and earns the coins. "0 errors" in a passing run, or the word "failed" in a test's name, no longer reads as a failure.
- **The card on your screen stays there.** When Claude started its next turn while you were reading, the newest file took the place of the one you were about to approve.
- **Windows: `cowait split` works in a folder with `;` in its path.** Windows Terminal read it as the start of another command.

**Reliability & security**
- **Antigravity is tried for real** (`agy` 1.6.4, on Windows): edits, a new file, a command that failed and a note all arrive.
- **Two panels started at once can no longer both run**, nor both take over what a crashed one left behind: the lock is put in place, and taken away, in one step.
- **API flashcard requests now time out** (120 s default) instead of hanging indefinitely if a gateway or network stalls; timeout messages now cover both API and CLI providers.
- **Safer external binary lookups & terminal output**: `git`, `claude`, `tmux`, `taskkill`, and phone tools resolve strictly through `src/exepath.ts` (`onPath` / `systemExe`), and `cowait statusline` strips terminal escape sequences from model names and directory names.
- **Stricter config & state validation**: `loadConfig()` validates enum membership, integer bounds, and non-empty strings against `SETTING_RULES`, and turns `promptTitles` and `updateCheck` off while `config.json` is damaged (notes keep going out); `normalizeState()` and Friday Ship `checkRun()` guard corrupt fields.
- **Path containment normalises `.` and `..`**: `within()` resolves relative segments while preserving Windows drive roots.
- **Complete log catch-up in `cowait stats` / `cowait report`**: `currentState()` drains rotated logs (`events.1.jsonl` + `events.jsonl`) and backlogs over 4 MB without losing events.
- **Resilience polish**: guarded terminal mouse shutdown against broken pipes, guarded clipboard `stdin` errors, cleared partial buffers and freed failed GDI regions in Windows window control, escaped `\r`/`\n` in macOS AppleScript quoting, woke `PhoneViewer.open()` immediately on early browser exit, guarded empty AI decks and improved truncated JSON card rescue.
- **Reports & UI polish**: unified HTML and Markdown daily table "read" counts, escaped `|` in Markdown project tables, memoised pixel portraits and diff stats, fixed `Today` progress bar width for CJK titles, and expanded `cowait uninstall all` across all supported agents.

## 1.5.2 · 2026-12-24

**What is on the card is what you approve**
- **A second command on the same file is shown before it counts as seen.** When Claude changed a file with a command and then again with another, the card kept the first change on screen while you could already approve both. It now redraws, and the time it has to be on screen starts over.
- **A change Claude committed halfway through the turn stays on the card.** The next command on that file replaced it with what came after the commit.
- **One very large changed file no longer hides the others.** The diff ran into its size limit and every file of that command came without its lines; now only the large one does.
- Commands run by `fd -x` / `fd --exec`, and those before a single `&`, count as commands that can change files. Personal git settings for diff prefixes (`diff.noprefix`, `diff.mnemonicPrefix`) no longer change what a card shows.

**Nothing you typed is lost**
- **A note that cannot be saved stays in the line**, and the panel says so. A full disk or a locked folder used to close the panel. A setting that cannot be saved says so too.
- **A slip in `config.json` no longer turns prompt titles back on.** With the file unreadable, Cowait used its defaults, and those keep the first line of your messages. It now keeps none until the file is fixed, `cowait doctor` says what is wrong, and changing a setting in the panel first saves your file as `config.json.broken`.

**Install and uninstall**
- **`cowait uninstall` and `cowait doctor` say when a settings file with Cowait's hooks in it cannot be edited** (comments, a trailing comma), instead of reporting that all is removed. One tool's broken file no longer stops the others from being cleaned up.
- Claude Code's project settings are not written to either when they are committed to git, as with the other tools.

## 1.5.1 · 2026-12-24

- **Gemini CLI: a note that catches it as it stops no longer opens a turn of its own.** Gemini CLI hands such a note back as a new message, and the panel showed it as one of yours, titled "[Cowait] While you were working…". The real Gemini CLI and Qwen Code now run in Cowait's tests, with a stand-in for the model.
- **Linux: the phone opens with Ubuntu's own scrcpy.** scrcpy 3.3.4 crashed as it started, because Cowait resized its window before the phone's first picture was there. Cowait now waits until scrcpy shows it.
- **Linux: the phone comes back without taking the keyboard.** When you gave Claude its next task and Follow Claude brought the phone back, what you typed next went to the phone.
- **macOS: an Android phone lands beside the terminal, and closing it works.** Cowait placed the window before scrcpy had one, so it stayed wherever it opened; and scrcpy ignored the request to quit, so its window stayed. Cowait now waits for the window, and closes it with its own button. When the phone steps aside, the keyboard goes back to the terminal; it went to Finder.
- **The Phone tab is tried on Linux and macOS**, with a running Android (an emulator) and the real scrcpy, each time its code changes: opening beside the terminal, stepping aside, coming back, closing.
- **The Phone tab says what happens with Pane 1.5.0**: press Start mirroring in Pane once, and the iPhone stays in Pane's own window beside the terminal. The texts still described the window Cowait showed with older versions.

## 1.5.0 · 2026-12-23

**Not only Claude Code**
- **Codex, Antigravity, Gemini CLI and Qwen Code can be hooked up too**: `cowait install codex` (or `antigravity`, `gemini`, `qwen`, `all`), or `a` on the welcome screen when more than one is on your machine. Turns, files, notes, coins and tests work as they do with Claude Code. The panel calls each agent by its name and says which one finished; totals over several of them say "AI". `uninstall` and `doctor` know them all, and doctor runs the hook through the same shell the tool uses.
- **Codex asks you to trust new hooks**: the panel and `cowait install` say so (`/hooks` in Codex). A project's settings file that is committed to git is never written to.
- Tried end to end with a real Codex session on Windows: a patch over several files, files changed by a command, and a note Codex acted on mid-turn. The other three are built and tested from their documentation.

**Splits that work whatever your shell**
- **`cowait split` opens the pane in Ghostty on macOS** (1.3 or newer).
- **tmux and iTerm2 no longer read the command with your shell**: fish, Nushell and PowerShell users could get an error instead of a panel, and so could anyone with a quote in the folder's name.
- **More terminals say their own key**: Ghostty on Linux, Warp, Konsole, Terminator, Tilix; GNOME Terminal and Alacritty, which have no panes, point to a second window or tmux.
- A panel opened from a shell that Codex, Gemini CLI or Qwen Code started no longer comes up without colours.

**Pip shows you around**
- **The welcome screen has a face and one question.** Pip, the robot from Friday Ship, says in a line what the panel does; the choices are key caps, and under Enter it says which file hooking up changes. In a pane under 56 columns or without colours the text has the whole width.
- **Pip is there while you wait for Claude's first change, and smiles when everything is read.**
- **The last seven days under your streak** (Me tab and the cleared Review tab): which of them counted, and whether today does yet.

**Try it without installing**
- **`npx cowait-cli demo`** is now the first line of the README and the website. When the demo ends it says how to go on: install, `cd` into a project, `cowait split`.
- **Hooks are never written from an npx run** (or `pnpm dlx`, `bunx`). They would have pointed into a cache that gets cleaned, and failed on every tool call from then on. Such a run offers the demo and the install command instead.
- **The website opens with a turn to review yourself**: press y and n in a terminal on the page, and a made-up Claude picks up your note.
- **The website keeps the demo command within reach**: scroll past the first screen and it stays in the bar at the top; on a phone, where nothing can be installed, that button sends the page to your computer instead.

## 1.4.0 · 2026-12-12

**Open the change in your editor**
- **`o` on the Review tab opens the file in your own editor, at the line that changed** (or click the file's name). A narrow pane shows the change; your editor shows it in its file. Cowait uses the `editor` setting if you set one (`cowait config editor "code -g {file}:{line}"`), else `$VISUAL` / `$EDITOR` when it names an editor with a window, else the editor whose terminal the panel runs in, else the first of VS Code, Cursor, Windsurf, Zed, Sublime Text and the JetBrains IDEs on your PATH. Terminal editors are passed over: they would take over the panel. Tried on Windows with VS Code from a real panel.

**Easier first run**
- **`cowait split` in a terminal it cannot split says how to do it there.** In VS Code's or Cursor's terminal (where many people run Claude Code) it points to the Split Terminal button and its key; in a JetBrains IDE to Split Right; in macOS Terminal to a second window; in Ghostty and Warp to their own split; in a plain Windows console to Windows Terminal. It used to list the terminals it supports and stop there.
- **The first Review screen says one thing.** Until the first change arrives (or while Cowait still needs hooking up), the tab shows only what happens next; level, streak and quests appear once there is something behind them. While Claude works on its first turn, it says the files will show up there as Claude goes, instead of "Nothing to review yet".
- **`d` on the empty Review tab opens the demo** until the first real change arrives: a made-up Claude at work, every tab to try, and `q` comes back to the real panel. It was only on the welcome screen.
- **Rewards that arrive together show together.** A quest, the achievement it unlocks and a level-up used to queue for 3.5 seconds each, hiding the footer's keys; while they fit on two lines they now share one toast.
- **A shorter first tip on Review**, and English punctuation after an emoji or Chinese no longer wraps onto a line of its own.

**Review first, really**
- **Changes made while the panel was closed come first.** Open the panel after Claude has worked without it, and it now opens on Review with those changes. It used to pick its first tab from the saved state, before reading what Claude had done, so a morning backlog opened on the game list with "Review 6" waiting in the corner.
- **No game while Claude waits for you.** Once you have read everything and Claude is waiting for your next message, the panel stays on Review instead of switching to the game list: the next thing to do is give Claude its next task. As soon as Claude starts on it, the panel picks something for the wait as before (flashcards for a short one, a game for a long one).
- The README no longer says to restart Claude Code after installing: running sessions pick up the hooks by themselves (tried with Claude Code 2.1.341).

**Phone**
- **A Pane that keeps its picture to itself no longer leaves the Phone tab waiting.** If Pane's stream turns Cowait away, the tab stops saying the picture will come onto it, and says the phone stays in Pane's own window (with its buttons in Pane's toolbar). Cowait's own iPhone window is used wherever Pane still allows it.

**Licenses**
- **Third-party license notices.** `dist/cli.js` bundles Ink, React and 35 other libraries (MIT, ISC and BSD), and the build used to drop their copyright notices. The build now writes them all to `dist/THIRD_PARTY_LICENSES.txt` (in the npm package too), and stops if a bundled library is under any other license or ships no license text, so a copyleft dependency cannot slip in. Releases add a `THIRD_PARTY_LICENSES.txt` that also covers the Bun runtime inside the standalone executables (JavaScriptCore is LGPL-2: it says how to rebuild with your own). The README says the promo film's music is under the Pixabay Content License, not MIT.

## 1.3.0 · 2026-12-09

**Your phone on the Phone tab**
- **The phone sits on the Phone tab itself** (Windows Terminal). It used to be a separate window floating over the terminal. Now it goes in the space under the tab's buttons, without a title bar, at the phone's own shape (Android's from `adb shell wm size`). It moves and minimizes with the terminal and is out of sight while you are on another Cowait tab or another Windows Terminal tab. In other terminals it still goes beside the terminal. **x** closes the phone, as its own close button would. Quitting the panel puts the phone on the taskbar, also when it was put away (hidden) at that moment. A new panel picks the phone up from there.
- **iPhone on Windows: a sharper, simpler picture you can scroll.** Once Pane mirrors (Cowait presses its Start mirroring for you), Cowait shows Pane's picture in a window of its own on the tab: a bare Chrome or Edge app window, decoded in the browser and scaled at full quality. The **mouse wheel scrolls**, a right click goes Home and the keyboard types. Pane's own window, with controls Cowait does not need, goes to the taskbar; Pane stays open, since it is what talks to the phone. The picture goes from Pane to that window on this computer only, through a local address with a random key that checks who is asking, so other programs and web pages cannot use it. Without Chrome or Edge, or with a Pane that serves its picture differently, Pane's own window is used as before. Sound stays on the iPhone, since Pane does not bring it to Windows.
- **The iPhone on the tab, after a try with a real iPhone.**
  - **The wheel scrolls instead of turning pages.** Each notch used to jump the finger, which then lifted at speed, so iOS took it for a flick and the page flew on (a short-video feed went to the next video). Now the finger glides after the wheel a little at a time and holds still before it lifts, so the page stops where the wheel left it. Measured on a real iPhone: after the lift nothing moves; the old way slid on another 1,100 px in half a second.
  - **No more title bar over the tab's buttons.** The cut that hides the browser's own frame could go missing, and the window then showed its title bar over the row above it. Cowait now keeps it up, putting it back within 30 ms if anything clears it, with a phone's rounded corners. If Cowait's window helper restarts, the phone goes back on the tab at the next check instead of staying an ordinary window. The window has the shape of the phone's screen (as the picture says), so no black bars beside it.
  - **The iPhone's buttons, in a row above it**: Home, App Switcher, Notifications, Control Center, volume down and up, Lock, and Screenshot (the screen at its full resolution, saved as a PNG in Pictures/Cowait). Keys: **1**–**4**, **-** and **+**, **l**, **s**. Tried on a real iPhone, each of them.
- **Android: scrolls with the wheel and plays its sound on the computer** (scrcpy's own, Android 11 and later). Tried on Windows with an Android emulator: placed exactly on the tab, following the terminal and Claude, closed with **x**.
- **Phone tab, from a first try with a real iPhone.** The phone window goes on the terminal's left when only that side has room (a terminal in the middle of the screen), instead of over the panel. And the checklist knew only whether Apple Devices was installed: from the Store, its phone service runs only once the app has been opened, so the step said done while Pane said "Apple Mobile Device Service is not running". The step now checks the service itself, and when it is not running says to open Apple Devices, with a click that opens it.

**Open and close the panel from Claude Code**
- **`/cowait` in Claude Code.** A small Claude Code plugin in this repository (`/plugin install cowait --marketplace JaspinXu/Cowait`): `/cowait` opens the panel in a split beside Claude Code and `/cowait close` quits it. It runs your `cowait` command directly, with no turn of the model, and works while Claude is busy. When the command is missing it says how to install Cowait.
- **`cowait close`** quits the running panel from any terminal, exactly as `q` in it does (it saves first), the demo included. It says "closed" only once the panel has taken the request and let go of its lock. With no panel running it says so and leaves nothing behind. The "already running" message of `cowait split` now mentions it.
- **`cowait split` run from inside Claude Code** (Claude opening the panel for you, or `! cowait split`): the new pane no longer inherits the `NO_COLOR=1` and session markers Claude Code puts in its shells, so Friday Ship draws its portraits again, flashcards show code names in colour, and the panel's own `claude -p` (AI decks) is not tied to that session.

**Friday Ship**
- **Friday Ship draws its cast in any panel size.** The portrait used to need 54 columns, so the default split of a laptop-sized window (40–50 columns) showed nobody. Now it goes above the words in a narrow panel, and when even that does not fit, a half-size portrait (shrunk so eyes and mouths survive) sits beside them. The four meters drop to three cells each when five do not fit, instead of cutting off Trust.

## 1.2.0 · 2026-12-08

**Your phone, next to the panel** (a fifth tab, Phone)
- Pick iPhone or Android once; the tab shows a checklist for your computer and ticks off what it can check by itself (the driver, the app, a connected device). Every step that needs a download has an [Open] or [Copy command] button.
- **Enter** (or click **▶ Open phone**) starts the mirroring app and puts its window beside the panel, or over the panel's side when the screen is full: [Pane](https://github.com/teyboxv1/pane-iphone-mirror-windows) for an iPhone on Windows, iPhone Mirroring on a Mac, scrcpy for Android. Cowait never handles the picture; it only starts the app and moves its window.
- **Follow Claude** (on by default): the phone steps aside when Claude finishes or needs you, so the "come and review" moment still reaches you, and comes back when you give Claude its next task (only if Cowait was the one that put it away).
- Tested end to end on Windows (window placement, following Claude); macOS and Android are built to the same plan but not yet tried on real hardware.
- Pane is only looked for under the names its download gets (`Pane.exe`, `Pane (1).exe`, `Pane-1.4.0.exe`), the tab shows which file it will run, and the one you open first is kept (**p** to change it). Pane 1.4.0's source and `Pane.exe` were checked before this shipped; see the README.

**Easier to start**
- **Mouse everywhere**: tabs, cards, buttons, game choices, settings and the key hints in the footer all take a click; the wheel moves through lists and a right click goes back. To select text by dragging, hold Shift (Option in iTerm2, Fn in macOS Terminal; the help screen names the one for your terminal), or turn mouse clicks off in Me → Settings.
- A new welcome screen: what Cowait is in three steps, one key (or click) to connect this project, and **d** for a two-minute demo that returns to the welcome screen when you're done.
- A one-line tip the first time you open each tab; it goes away on your first key or click.
- The help screen is shorter and fits a 60×26 pane.

**Changes made by commands reach Review**
- Claude often changes files with a Bash or PowerShell command (`sed -i`, a script, a generator, `npm version`) instead of its Edit tool. Those changes never reached the panel: Review stayed empty and the alert said "changed 0 files". Now, after a command that may write, the hook asks git which files changed while it ran and adds a card for each, with the diff against the last commit (a new file is shown whole). Read-only commands (`ls`, `cat`, `grep`, `git status`, `Get-Content` …) skip the check; one that only looks read-only is checked anyway (`env … sed -i`, `sort -o`, `uniq in out`, `sed --in-place=.bak`, a PowerShell `% { … }` or `% Delete`, `git diff --output`). If git cannot produce the diff (out of time, a damaged object) the changed files are left out rather than shown as new files. Binary files get a card that says so (including ones with no zero byte that git would diff as text, like the random bytes Claude wrote in a real run; no "+0 -0" line count on them; a text file in another encoding, like Latin-1 or GBK, is still shown as text). A file Claude wrote with Write a moment before a command started is not shown again as that command's change, and a repository inside the project (not a submodule) is looked into too, unless its own settings would run a program when git looks at it (fsmonitor, filters, included config: an unpacked archive can carry those). A symbolic link a command made is never followed. Needs a git repository; one where `git status` takes over 2.5 s twice within an hour is skipped until the hour is up (one slow moment on a busy machine no longer turns it off for a day).

**Measured on the real thing, then improved** (real Claude Code, real test runners, the Anthropic API)
- AI flashcards are shorter and stick to what is in the change: a question in one sentence, an answer in at most two (answers went from 4.4 to 3.0 lines in a 60-column pane, and none runs past 9), no guessing at intent, no two cards on the same idea. In a judged comparison the "recent changes" decks went from 3.9 to 4.4 of 5 for accuracy, and `claude -p` decks are written in half the time (10 s instead of 19 s).
- A model answer with a stray bracket before the cards, a trailing comma, a line break inside a string or an answer cut off partway no longer loses the whole deck: the cards that came through are kept. Names in backticks are drawn in a colour instead of between backticks.
- **g** on the same changes again switches to the deck already written for them instead of asking the same questions in other words.
- More test runs are read right: `node --test` (it was not recognised at all), a runner behind `timeout`, TAP's `not ok`, a mocha file that fails to load, `pytest -qq`; a run where every test was skipped (`0 passing`, `OK (skipped=1)`) no longer counts as passed.
- A note waiting for your next message is now introduced as written before that message, so if the two disagree Claude follows the message. Notes that arrive while Claude works keep their wording: Claude followed them in every run, even against a prompt that said MUST.
- Friday Ship ignores Enter and Space for a moment when the week's ending appears, and again when a shift's title card comes up: pressing Enter through the dialogue no longer skips the ending unread or starts another (paid) week.
- A file written with Write no longer shows an extra empty "+" line for its last line break (and counts one line fewer); a new file a command made gets the same "new file" header.
- Learn and `cowait learn` say which model is writing a deck (`API · claude-haiku-…` or `claude -p · …`), so you know what is being used and paid for.
- Code Sprint no longer asks you to type sentences Claude added to a README or a text file: only lines from code files.
- `cowait doctor` says the last event came "2m ago" instead of "2:04 ago"; `cowait stats` leaves out "best 0 WPM" before there is a Code Sprint record; `doctor`, `install` and the other commands print no colour codes into a pipe or a file (and follow `NO_COLOR`).
- The Debug Dungeon reward screen says which keys choose a card.
- A key pressed the moment the screen changes (a new card, a finished deck, a closed help screen) acts on what is on screen: every page now reads keys through one helper that always uses the latest state, instead of a few pages patching the same problem one by one.
- `cowait report`'s day-by-day chart has a scale (0 / 10 / 20), stacks what you read under what you did not with a gap between them, prints only as many dates as fit (30 or 120 days no longer overlap or scroll sideways), says what each number is when you point at a day, and has the numbers as a table under it. A period with no changes says so instead of drawing an empty chart.
- Website: only the shown language's demo GIF is downloaded (about 430 KB less per visit) and it is fetched first; the page opens in your language without flashing the other one; the 44-second demo can be paused, and starts as a still for reduced motion; the tab rows work with arrow keys, Home and End; find in page reaches the text of hidden tabs and opens them; copying twice no longer leaves the button stuck on "Copied", and where the clipboard is not available the command is selected instead; the install box no longer shows a scrollbar on Windows; the Windows install command shows a `>` prompt.
- Debug Dungeon in a 60-column pane: the end-of-turn damage warning gets its own line instead of being cut to "⚠ ending turn co…", and an attack your block stops says "fully blocked" instead of "you lose 0 HP".

**Fixes**
- Test runs that print node:test, TAP or bun summaries (`ℹ pass 12`, `# fail 1`, ` 3 pass`) now count as passed or failed.
- A note written while no Claude session is running keeps the project it was written for (the last turn's folder); it used to be offered to any project.
- The "Claude finished" alert starts with ✓ instead of ✔, which Windows Terminal draws two cells wide and pushed the line out of the box.
- A Code Sprint round that sets no record says why (accuracy under 90%, or faster than 250 WPM) instead of only "no record".
- Debug Dungeon starts a run with Enter, as the other games do (it took only **n**).
- `dist/` is marked as generated in `.gitattributes`, so diffs and GitHub's language stats skip the bundles.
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
- Hooking up one project inside a git repository no longer leaves `.claude/settings.local.json` for `git add -A` to commit (with this machine's paths in it): Cowait adds it to the repository's `.git/info/exclude`, which is never committed.
- With a Claude Code older than 2.1.139 (which ignores a hook's separate arguments), `cowait install` writes the hooks as one command line it can run, and says to run `claude update`; the panel switches them to the new form once Claude Code is new enough.
- Hooks keep working when Homebrew upgrades Node (or nvm, mise, pnpm remove the old folder): they name node the way PATH does (`/opt/homebrew/bin/node`, not the versioned folder), opening the panel repairs hooks whose node or script is gone, and `cowait doctor` names the missing file and says to run `cowait install`.
- `cowait doctor` only runs Cowait's own hook for its check, never a command it finds in a project's settings, and its error text is readable on Chinese, Japanese and Korean Windows.
- `cowait install` and `cowait doctor` say so, naming the file, when `"disableAllHooks": true` (or an organization's `allowManagedHooksOnly`) keeps Claude Code from running any hook; before, everything looked green and the panel just stayed empty.
- `cowait uninstall` removes Cowait from your user settings **and** this project's `.claude/settings.local.json` (where the welcome screen's Enter puts it); `--global` or `--project` limits it to one. Before, it only looked at the user settings and said there was nothing to remove.
- `--help` (or `-h`) after any command prints that command's help and does nothing else; `cowait uninstall --help` used to remove the hooks at once. `install` and `uninstall` refuse options they don't know instead of ignoring them.
- `cowait config <key>` shows that setting instead of switching it off, and `cowait config <key> <value>` refuses a value outside the allowed ones (and says which are allowed) instead of saving `null` or a typo. A value saved wrong by an older version falls back to the default. The README's settings table now lists `motion`.
- The update command fits how Cowait was installed: pnpm, yarn and bun global installs get their own command instead of `npm i -g` (which made a second copy), and a standalone binary in a folder of your choosing gets that folder passed to the installer, so the copy the hooks run is the one replaced. For a binary downloaded by hand, `cowait update` says to run `cowait install` with the new copy.
- The README now says how to uninstall (`cowait uninstall` before `npm rm -g cowait-cli` or deleting the binary, and how to clean up if you didn't), and what a macOS binary downloaded from Releases needs before it runs (`chmod +x`, `xattr -d com.apple.quarantine`).
- A note written while Claude was running a subagent (Explore, Plan, a background agent) now reaches the main conversation; the subagent's next tool call used to take it, and the main agent never saw it.
- A note on one session's change waits for that session: a second Claude tab, a worktree session or a `claude -p` script in the same project no longer takes it (it may once that session has ended, or after 30 minutes). The "Noted" message now says when that session will see it.
- Windows: a note is no longer handed to Claude two or more times when Claude runs several tools at once.
- A note is removed only after the hook's reply has been written: a full disk or a failed write no longer loses it at the end of a turn.
- Windows: tests Claude runs through its PowerShell tool now count ("tests passed" and the +10💰 bonus), like those run through Bash.
- The event log no longer keeps the command lines Claude runs (they can hold tokens or passwords); only whether a command was a test run and whether it passed.
- More test runs are recognised: `pnpm vitest`, `yarn jest`, monorepo forms (`pnpm --filter api test`, `pnpm -r test`, `npm -w core test`), `bundle exec rspec`, `python manage.py test`, `mix test`, `swift test`, `flutter test` and `dart test`.
- "Claude needs you" (with the bell) only comes for notifications that ask for you: a permission prompt, an MCP form or link, a background agent's question. An answered MCP question, Claude resuming after a usage limit or a mod's message no longer ring.
- When a turn ends on an API error (a usage limit, an overloaded server, a billing problem), the panel says so at once ("Claude stopped on an error: …", with one bell) instead of showing "Claude is working" for 15 minutes. Such a turn earns no coins. Cowait now also hooks StopFailure: on Windows opening the panel adds it to older hooks; elsewhere run `cowait install` again (`cowait doctor` says when it's missing).
- The event log stays small even if you never open the panel: past 8 MB the hook starts a new file and keeps only the previous one. A very large log left by an older version no longer stops the panel from starting ("Cannot create a string longer than…"); the panel reads the log in small pieces.
- Terminal control sequences inside a changed file, a path, a turn title or a notification are shown as `␛` instead of reaching your terminal: a file with an OSC 52 sequence could set your clipboard (Windows Terminal, kitty) when its card was shown.
- The Learn tab's flashcards go through the same filter: a repository's own text can steer the model that writes them, so a card could otherwise have carried a control sequence. Hidden direction marks (Unicode bidi overrides, the "Trojan Source" trick that makes a line read differently from how it runs) show as `⁇` in changes and cards.
- The Learn tab's API mode refuses a redirect instead of following it, which would have sent your API key to the other host.
- macOS/Linux: rewriting a settings file (`cowait install`, the hook upgrade) keeps its permissions; a `0600` `~/.claude/settings.json` holding keys no longer comes out readable by other accounts.
- Windows: a `state.json` another program has open for a moment (an antivirus scan, the status line) is waited for when the panel starts. It used to be set aside as damaged and the last backup used instead, losing what was saved since; if it stays locked, the panel now says so and stops without saving anything.
- A deck picked with `cowait learn` at the moment the panel reads the request is taken on the next look instead of being lost.
- After progress was reset, the welcome screen no longer says Cowait is hooked into Claude Code when the hooks have been removed.
- An AI deck being written survives switching tabs (or the panel switching to Review for you): its result or its error is shown when you come back, and a second `g` or `t` meanwhile says one is already being written instead of starting another `claude -p`.
- A card past 20 edits no longer keeps the "… N more lines not shown" row of an edit it no longer shows.
- A change too large to keep whole (a rewrite of a big file, a MultiEdit with many edits, a long new file) now ends with "… N more lines not shown (open the file)", and the card's +/− counts and the "really read it" timer use its real size. It used to be cut without a word, so the card looked smaller than the change.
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
- English counts use the singular for one: "1 file", "1 turn", "1 more line" (it said "1 files").
- The weekly recap says "last week" (it said "this week" about last week) and no longer praises learning in a week without flashcards. The Me tab's first tip points to **s** for settings, and the Pane path box shows its keys (Enter save · Esc cancel).
- Clicking **Enter** in the Play list footer opens the selected game (it moved the cursor down).
- Settings in a narrow pane: long labels wrap instead of being cut and running into their value ("drag selecton").
- With **Relay notes to Claude** off, **n** flags the file and keeps your note in Cowait, and says it was not sent. Before, it queued the note anyway, said Claude would see it, and delivered it whenever relaying was turned back on.
- Messages at the bottom wrap instead of being cut off: clicking ⚡💰 now explains both in two short lines, and the new-version notice says `cowait update` when the update command is too long to read there.
- A pane under 40 columns shows one line asking for a wider pane instead of a screen that wraps into garbage; at 40 columns all five tabs fit in the header ("auto Tab ⇄" shrinks to "⇄").
- The welcome screen shows all its choices (Esc later, L language) in a 60×26 split and an 80×24 terminal, in English too; **q** closes it like Esc. In a shorter pane it drops the introduction rather than the choices.
- Opened in your home folder (where a new pane usually starts) or a drive root, the welcome screen no longer offers to hook up "this project", which no Claude Code session would read: it says to run `cowait` in your project folder or press **g** for every project. **i** on the Review tab does the same.
- AI decks over the API go where Claude Code goes: `ANTHROPIC_BASE_URL` (a gateway or relay) and `ANTHROPIC_AUTH_TOKEN` are honoured, so a gateway key is no longer sent to api.anthropic.com; an API error says how to switch to the `claude` CLI, and `cowait doctor` names the gateway.
- Large AI decks (`cowait learn "topic" -n 30`, Chinese decks) are no longer lost when the answer runs long: there is room for 30 cards, and an answer cut off partway keeps the cards that came through whole. A refusal says so instead of "bad JSON".
- AI decks through the `claude` CLI run as one plain text request: no tools, no MCP servers, none of your hooks, no project settings, no auto-memory and no saved session, in a fresh private folder removed afterwards (on Linux it used to run in the shared /tmp, where another account could plant settings).
- When `claude -p` fails, the Learn tab shows what it said (stdout too) and suggests `/login` when the sign-in has expired, instead of "claude exited with code 1".
- AI decks: Chinese cards no longer get garbled characters (�) when the answer arrives in pieces; a `claude -p` that runs past 3 minutes is stopped together with what it started (on Windows it kept running); the first check for the `claude` CLI no longer freezes the panel for up to 10 seconds.
- Friday Ship: a week saved with a card or choice the script no longer has no longer crashes the panel at every wait; that shift starts over the same morning (free), or the week ends with a note. Any game that cannot draw its save shows a message instead of closing the panel, and Esc goes back to the list.
- The daily Stack Puzzle no longer vanishes at midnight: a puzzle you are playing stays on screen and counts for the day you started it, and the next day the menu offers to finish it (**y**).
- A "quiz on recent changes" deck is titled with your local time, not UTC (in Singapore it showed the previous day before 8 am).
- Flashcards pay ⚡ once per card per day: rating a card "again" over and over (it comes back after a minute) no longer earns endless ⚡ and XP. The 1.5-second moment to think now starts when the answer shows, not the question.
- A phone window you minimized yourself no longer pops back over the panel when you give Claude its next task.
- Linux: a minimized phone window now counts as hidden, so the Phone tab no longer flips back to "open" a few seconds after hiding it, and Follow Claude brings it back on the next task.
- When Cowait can't move windows (Linux without xdotool or X11, macOS without permission to control System Events and Finder, PowerShell blocked on Windows), the Phone tab says so and what to do, instead of waiting 25 seconds and asking whether the phone is plugged in. Linux has a checklist step for xdotool.
- Pressing Enter again no longer starts a second copy of the phone app while the first one still runs; an app that won't start or quits at once is reported right away.
- Switching to the other phone while one is still opening stops that one: its window is no longer put on top beside the panel and kept following Claude.
- Android: with an emulator running, or the phone connected over Wi-Fi as well as the cable, scrcpy is told to show the phone on the cable (it used to quit every time). When Cowait can't tell which device is your phone, the checklist names the devices in the way.
- macOS + Android: the checklist now checks adb on its own and offers `brew install --cask android-platform-tools` (Homebrew's scrcpy doesn't include it), and finds Android Studio's adb in `~/Library/Android/sdk` even when it isn't on PATH.
- The Pane path prompt (**p**) takes the folder Pane.exe is in and uses the Pane.exe inside; a folder without one, or a file that isn't an .exe, is refused with the reason instead of "✓ Found Pane.exe" and a 25-second wait.
- Windows: Pane.exe is found on a Desktop that OneDrive backs up, and in a Downloads folder moved to another drive, as the checklist promises.
- Windows with screens at different scaling (say a laptop at 150% and a monitor at 100%): a phone window moved onto the terminal's screen is placed a second time, so it no longer lands at the wrong size. Not yet tried on such a setup.
- **Windows: Cowait no longer runs programs from the folder you start it in.** A repository with a `wt.exe`, `claude.bat` or `powershell.exe` at its root could have had it run by `cowait split`, `cowait doctor`, the Learn tab or the Phone tab. Windows' own tools now go by their full path, Windows Terminal is looked up in PATH only, and Cowait turns off Windows' current-folder search for itself and everything it starts. A relative folder in PATH (such as `.`) no longer leads the Learn tab to a `claude.exe` in the current folder.
- A subagent reporting back to Claude (Explore, Plan, a background agent) no longer starts a turn of its own in the middle of yours, titled `<agent-message from=…>`: the turn stays whole, and none of the report's text is kept.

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
