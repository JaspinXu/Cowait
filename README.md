<div align="center">

# Cowait

**Cowait for Claude Code.** Half of working with Claude Code is waiting. Cowait is a small panel in the pane next to it that spends that time on the thing most worth doing: seeing what each Claude turn actually changed. The reward for reading is a pixel-art visual novel, a quick game, a daily puzzle or a few flashcards.

**English** · [简体中文](README.zh-CN.md)

<img src="docs/media/demo-en.gif" alt="The Cowait panel while Claude works: a turn's files as they come in, two edits to one file folded together, a note Claude receives on its next step, Enter on the 'finished' alert jumps to that turn, approving the turn, the first scene of a Friday Ship week with pixel-art characters talking, the Me tab with level and streak" width="100%">

<p>
<a href="https://www.npmjs.com/package/cowait-cli"><img src="https://img.shields.io/npm/v/cowait-cli?logo=npm&color=CB3837" alt="npm"></a>
<a href="https://www.producthunt.com/products/cowait"><img src="https://img.shields.io/badge/Product%20Hunt-Cowait-DA552F?logo=producthunt&logoColor=white" alt="Cowait on Product Hunt"></a>
<img src="https://img.shields.io/badge/Claude%20Code-hooks-D97757?logo=anthropic&logoColor=white" alt="Claude Code hooks">
<img src="https://img.shields.io/badge/OS-Windows%20%7C%20macOS%20%7C%20Linux-555" alt="Windows, macOS, Linux">
<img src="https://img.shields.io/badge/open%20source-free-2ea44f" alt="Open source and free">
<img src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
<img src="https://img.shields.io/badge/TUI-Ink%20%2B%20React-61DAFB?logo=react&logoColor=black" alt="Ink + React">
<img src="https://img.shields.io/badge/UI-English%20%2F%20%E4%B8%AD%E6%96%87-6543ee" alt="English / Chinese">
<img src="https://img.shields.io/badge/tests-716%20passing-2ea44f" alt="716 tests passing">
<a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License"></a>
</p>

<h3>
<a href="https://jaspinxu.github.io/Cowait/?lang=en#film">▶ The film</a> ·
<a href="#install">Install</a> ·
<a href="#the-five-tabs">The five tabs</a> ·
<a href="#a-reason-to-come-back-every-day">Every day</a> ·
<a href="#open-source">Open source</a> ·
<a href="#privacy">Privacy</a>
</h3>

<a href="https://jaspinxu.github.io/Cowait/?lang=en#film"><img src="docs/media/film-en.jpg" alt="Watch the 76-second Cowait film" width="640"></a>

</div>

<br>

You type a prompt, Claude Code starts reading, editing, running tests, and you… watch the spinner.
Thirty seconds, two minutes, sometimes ten. It happens dozens of times a day, and the time goes nowhere.

A wave of tools has noticed. Some turn the spinner into a game, some sell it as ad inventory, some
teach you trivia in a side pane. They share one blind spot: **they pull you away from the work**,
and most of them reward you for *waiting longer*, so a run that spins for twenty minutes and produces
nothing still feels great.

Cowait starts from the other end. The most valuable thing you can do while Claude works is **look at
what it is doing**: AI-written code nobody reads is the real cost of agentic coding. So after every
Claude turn, the side panel lists that turn's files, titled with what you asked for. Approve with one
key, or type one line ("keep the 200, the frontend depends on it") and **Claude sees it on its very
next step, without being interrupted**. Once you are through, the same panel has four games built
for waiting (one of them a pixel-art visual novel about a week with an AI coding agent) and
flashcards, and the energy to play is earned by actually reviewing.

How it compares with Claude Code's built-in `/diff`, claudemon, sidequest, session monitors and others: [docs/compare.md](docs/compare.md).

> [!TIP]
> No Claude Code needed to try it: `cowait demo` runs a simulated Claude session so you can click
> through every tab. Cowait runs locally: hooks write to a log on your disk and the panel reads it;
> your code and diffs never leave your machine.

<details>
<summary><b>Contents</b></summary>

- [Highlights](#highlights)
- [Install](#install)
- [First run](#first-run)
- [The five tabs](#the-five-tabs)
- [A reason to come back every day](#a-reason-to-come-back-every-day)
- [Two currencies](#two-currencies)
- [Open source](#open-source)
- [How it works](#how-it-works)
- [Commands](#commands)
- [Configuration](#configuration)
- [Privacy](#privacy)
- [Development](#development)
- [Known limitations](#known-limitations)
- [License](#license)

</details>

---

## Highlights

<table>
<tr>
<td width="33%" valign="top"><b>Review by turn</b><br>Each turn has a title (what you asked for), how long it took and whether tests passed, then its files. Several edits to one file are read together. <code>y</code> approves a file, <code>Y</code> the whole turn.</td>
<td width="33%" valign="top"><b>Steer without interrupting</b><br>Write a line about a file (<code>n</code>) or about anything (<code>m</code>). Claude sees it after its next tool call, only in the session or project it is for, and the panel tells you when it arrived.</td>
<td width="33%" valign="top"><b>Only what you read counts</b><br>A change counts as reviewed only if it stayed on screen long enough. An approval in the blink of an eye still approves, but earns nothing and does not count toward coverage, so the number a team lead sees means something.</td>
</tr>
<tr>
<td width="33%" valign="top"><b>Four games built for waiting</b><br>Friday Ship (a pixel-art visual novel, one shift a day), Debug Dungeon (card roguelike), Stack Puzzle (one a day, the same for everyone) and Code Sprint (type real code, often what Claude just wrote). One key per step; stop any time.</td>
<td width="33%" valign="top"><b>A reason to come back every day</b><br>A daily streak, three daily quests, a free Friday Ship shift, levels and 24 achievements, a weekly recap. All earned by real reviewing and studying, never by idling.</td>
<td width="33%" valign="top"><b>Understand what Claude just wrote</b><br>Five built-in decks, AI decks on any topic, or a quiz on the code Claude just changed.</td>
</tr>
<tr>
<td width="33%" valign="top"><b>Rewards for results, not minutes</b><br>💰 coins only come from Claude's results: +3 for a turn that did work, +10 more when its tests pass. Waiting longer never pays more.</td>
<td width="33%" valign="top"><b>One key to set up, runs anywhere</b><br>Windows, macOS and Linux. The first run hooks up your project with one key; <code>cowait split</code> opens the pane in Windows Terminal, tmux, zellij, WezTerm, kitty and iTerm2.</td>
<td width="33%" valign="top"><b>Safe to install</b><br>Backs up <code>settings.json</code> before touching it, never touches your own hooks, uninstalls cleanly. The hook always exits 0 within milliseconds and cannot block Claude.</td>
</tr>
<tr>
<td width="33%" valign="top"><b>Your phone, in the panel</b><br>Reaching for your phone anyway? The Phone tab puts your iPhone or Android screen right on the tab. When Claude finishes, the phone steps aside and the panel calls you back to review.</td>
<td width="33%" valign="top"><b>Click or type</b><br>Every tab, button, card and game works with the mouse too: click, scroll, right-click to go back. The keyboard shortcuts all stay.</td>
<td width="33%" valign="top"><b>An easy first run</b><br>A three-step welcome, a demo with made-up data you can open right from it, and a one-line tip the first time you open each tab.</td>
</tr>
</table>

## Install

Works with Claude Code 2.1.139 or newer (`claude update` brings it up to date). Needs Node.js 20 or newer:

```bash
npm install -g cowait-cli     # the command is cowait
```

To update later: `npm install -g cowait-cli@latest`. The panel looks for a new version at most once a day and tells you; so does `cowait update`.

<details>
<summary>Install from source</summary>

`dist/` is prebuilt and committed, so there is no `npm install` and nothing to download:

```bash
git clone https://github.com/JaspinXu/Cowait.git
cd Cowait
npm install -g .      # puts the cowait command on your PATH (or skip it and run node dist/cli.js)
```

To update later: `cowait update --yes` (a `git pull` in the install folder).

</details>

No Node? Use a standalone binary (Windows, macOS, Linux), one line to install:

```bash
curl -fsSL https://github.com/JaspinXu/Cowait/releases/latest/download/install.sh | sh        # macOS / Linux
irm https://github.com/JaspinXu/Cowait/releases/latest/download/install.ps1 | iex             # Windows PowerShell
```

The install scripts check SHA-256 sums, install into your user folder (no admin rights) and update in place when run again. Or download a file from [Releases](https://github.com/JaspinXu/Cowait/releases/latest) and run `cowait install` with it. On macOS a downloaded file first needs `chmod +x cowait-darwin-arm64` and `xattr -d com.apple.quarantine cowait-darwin-arm64` (the binaries are signed but not notarized, so Gatekeeper blocks a quarantined one; the install script needs neither step). To update a file downloaded by hand, download the new one and run `cowait install` with it again.

### `/cowait` in Claude Code (optional)

A small Claude Code plugin adds a slash command: `/cowait` opens the panel in a split beside Claude Code, `/cowait close` quits it. It runs your `cowait` command straight away: no turn of the model, no tokens, and it works while Claude is busy. Install it once, at the prompt of a Claude Code session in a terminal:

```
/plugin install cowait --marketplace JaspinXu/Cowait
```

Answer `y` to add the marketplace, then pick a scope (user: every project). From a shell: `claude plugin install cowait --marketplace JaspinXu/Cowait`. It needs the `cowait` command on your PATH (any install above) and a recent Claude Code (tested with 2.1.337). `/cowait close` needs a Cowait newer than 1.2.0 (from source now, on npm with the next release); until then press `q` in the panel. To remove it: `/plugin uninstall cowait`.

### Uninstall

Take the hooks out first, while the `cowait` command still exists:

```bash
cowait uninstall              # your user settings and this project's .claude/settings.local.json
npm rm -g cowait-cli          # or delete the standalone binary (below)
```

`cowait uninstall` removes Cowait from `~/.claude/settings.json` and from the project folder you run it in; if you hooked up other projects too, run it in each of them. A standalone binary: delete `%LOCALAPPDATA%\Programs\cowait` and take it off your user PATH (Windows), or delete `~/.cowait/bin` and the `~/.local/bin/cowait` link (macOS, Linux). Your data stays in `~/.cowait` (a clone: its `data` folder) until you delete it.

Removed Cowait first? Then Claude Code shows a hook error on every event, because the hooks point at a file that is gone. Install Cowait again and run `cowait uninstall`, or delete the hooks that mention `--cowait-hook` (and a `statusLine` with `--cowait-statusline`) from `~/.claude/settings.json` and the project's `.claude/settings.local.json`.

## First run

Run `cowait split` in your project folder (or type `/cowait` in Claude Code, with the plugin above) and the panel opens in a pane to the right of Claude Code (in other terminals, and inside WSL, open a pane in your project folder and run `cowait`; the layout is designed for a narrow pane, 60 columns and up, and needs at least 40).

The first time, a welcome screen asks:

- **Enter**: hook up this project only (writes the project's `.claude/settings.local.json`; in a git repository Cowait adds that file to `.git/info/exclude`, so it is never committed). In your home folder, where a new pane often opens, there is no project to hook up: the screen asks you to run `cowait` in your project folder, or press **g**
- **g**: hook up every project (backs up `~/.claude/settings.json` first)
- **d**: see the demo first (made-up data, changes nothing; `q` brings you back here)
- **Esc** (or **q**): later; `cowait install` works any time

Every line on it is also a button. Give Claude Code a task and the panel comes alive: sessions already running pick up the hooks by themselves (tried with Claude Code 2.1.341); if one stays quiet, start a new session. `cowait doctor` checks everything, including a real run of the hook.

## The five tabs

`Tab` (or a click on the tab) switches tabs, `m` writes Claude a note, `a` toggles auto-switching, `?` help, `q` quit. The mouse works everywhere: click buttons, cards and the keys in the footer, scroll with the wheel, right-click to go back. To select text while mouse support is on, hold a key as you drag: Shift in Windows Terminal and most Linux terminals, Option in iTerm2, Fn in macOS Terminal. Or turn the mouse off in Me → Settings.

### Review

<img src="docs/media/review-en.png" alt="Review: this turn's title and two files, two edits to orders.ts folded together, a note to Claude being typed" width="80%">

One group per turn, newest first. On top: the turn's title (the first line of your message), how long ago, how long it took, whether tests passed; then a row of the turn's files:
`●` waiting, `✓` approved, `✎` noted, `·` approved unread, `–` skipped. Several edits to one file in a turn are shown in order as "edit 1", "edit 2", …

| Key | Does |
|---|---|
| `y` | this file is fine, next one |
| `n` | write Claude one line (it sees it on its next step) |
| `Y` | approve the whole turn: files you read count, unread ones are approved but not counted |
| `o` | open the file in your editor at the change (or click its name) |
| `s` / `S S` | skip this file / press twice to skip everything |
| `←→` `[ ]` `↑↓` | other file / other turn / scroll the diff |

When Claude finishes a turn, the panel rings and says what happened (time, files, tests, coins); **Enter** jumps to that turn's unread files.
Changes nobody looked at for over a day are archived (counted as skipped), so the queue never becomes a guilt pile.

### Play

<img src="docs/media/friday-en.png" alt="Friday Ship: Wednesday morning, Pip the AI coding agent admits the API it found doesn't exist; two choices, each showing which way it moves the four meters" width="80%">

Four games, one key per step, drop them the moment Claude is done:

- **Friday Ship** (3 min a shift, one shift a day): a pixel-art visual novel. You're the new engineer at a five-person startup, and on Friday the first customer goes live. All week the CTO, the CEO, the on-call engineer, a senior who has seen it all, the customer and **Pip, the team's eager AI coding agent** bring you decisions, and you keep four meters (Code, Ship, Team, Trust) above zero. Choices come back days later: let Pip merge its own pull requests on Monday, and on Wednesday you find out what it did to the database. Ten endings to collect. The first shift each day is free, and **Insight** (each choice shows which way it moves the meters) turns on once you have read 3 of Claude's real changes that day.
- **Debug Dungeon** (10–20 min a run): a turn-based card roguelike. Fight down 6 floors of bugs and fix the Stack Overflow. The **Heisenbug** dodges your first hit unless you `console.log` it first, the **Memory Leak Blob** grows every turn; your hand is **Rubber Duck**, **git bisect**, **Pair Programming**, **Friday Deploy**… A greedy bot wins about 44% bare, 94% fully geared. Beat it and there is a harder overtime mode (press `o`).
- **Stack Puzzle** (2–5 min): an old machine with only a stack; press buttons until the stack is exactly the goal. **One puzzle a day, the same for everyone**, with a spoiler-free result line to share; `h` gives a hint. Practice puzzles too.
- **Code Sprint** (1 min): type 5 real lines of code. When there is material, the lines are **the code Claude just wrote**, one more look at it. Pauses don't count against your speed.

### Learn

<img src="docs/media/learn-en.png" alt="Learn: a flashcard the AI wrote about Claude's latest change, flipped" width="80%">

Spaced-repetition flashcards with five built-in bilingual decks: Git, networking and HTTP, OS and concurrency, LLMs and agents, system design.

- `t`: any topic, the AI writes 12 cards.
- `g`: a quiz on **Claude's latest changes**: what changed, why, and what is worth double-checking.

AI decks use a small, cheap model (Haiku): through `ANTHROPIC_API_KEY` if set (at `ANTHROPIC_BASE_URL` when you use a gateway, like Claude Code), otherwise your signed-in `claude` CLI. To always use the CLI: `cowait config llm claude-cli`.

### Phone

Plenty of people pick up their phone while Claude works. The Phone tab brings it onto the screen instead, so the "Claude is done, come and look" moment still reaches you. Pick your phone once and follow the checklist the tab shows (it ticks off what it can check by itself). Then **Enter**, or click **▶ Open phone**: Cowait starts the mirroring app and puts the phone on the tab itself, in the space under its buttons: no title bar, moving and minimizing with the terminal, out of sight while you are on another tab (of Cowait or of Windows Terminal). That is in Windows Terminal; elsewhere the window goes beside the terminal (on its right, else on its left, over the panel's side only when neither has room). With **Follow Claude** on, the phone steps aside when Claude finishes or needs you, and comes back when you give Claude its next task. **x** closes it, as its own close button would; quitting the panel puts it on the taskbar.

| Phone | Computer | Mirrored by | What you need |
|---|---|---|---|
| iPhone | Windows | [Pane](https://github.com/teyboxv1/pane-iphone-mirror-windows) (open source, GPL-3.0; download `Pane.exe` yourself) | iOS 27 or newer with Developer Mode on, the Apple Devices app (opened once: its phone service starts with it), a cable the first time |
| iPhone | macOS | iPhone Mirroring (built into macOS 15+) | iOS 18+, the same Apple Account; Accessibility permission for your terminal so Cowait can move the window |
| Android | any | [scrcpy](https://github.com/Genymobile/scrcpy) (open source) | USB debugging on; on a Mac also adb (`brew install --cask android-platform-tools`); on Linux an X11 session and `xdotool` |

Cowait mirrors nothing itself: it starts the app, finds its window, and moves, hides and shows it. One exception, for a sharper and simpler iPhone on Windows: once Pane mirrors (Cowait presses its Start mirroring for you), Cowait shows Pane's picture in a window of its own (a bare Chrome or Edge app window) on the tab, shaped exactly like the phone's screen with its rounded corners and scaled at full quality. The **mouse wheel scrolls** as a finger would, and stops where you stop (it never flicks the page on); a right click goes Home and the keyboard types. A row above the phone has the iPhone's buttons: Home, App Switcher, Notifications, Control Center, volume, Lock, and Screenshot (a PNG at the phone's full resolution, in Pictures/Cowait); keys **1**–**4**, **-**/**+**, **l** and **s** do the same. Pane's own window, with its extra controls, goes to the taskbar and must stay open (it is what talks to the phone). The picture goes from Pane to that window on this computer only, through a local address with a random key that other programs and web pages cannot use. If that window cannot come up (no Chrome or Edge, a Pane that serves its picture differently), Pane's own window is used as before. Android's scrcpy already scrolls with the wheel and, on Android 11 and later, plays the phone's **sound on the computer**; an iPhone's sound stays on the iPhone with Pane.

What has been tried: on Windows, an iPhone with Pane, Cowait's own iPhone window included (on a real iPhone: the picture, the wheel, every button, screenshots), and Android with an Android emulator. macOS and Linux follow the tools' documentation and have not been tried on a device yet.

**About Pane.** Pane is a young project by one developer, and `Pane.exe` is not code-signed. Before pointing Cowait at it, we read Pane 1.4.0's source and took its `Pane.exe` apart (SHA-256 `c909bc3d…cbc099b9`, the one in its release): it is built from the tagged source and unmodified PyPI packages, and it sends nothing anywhere except to the phone (the first time, it downloads the developer disk image from GitHub and has Apple's signing server approve it for your phone, as Xcode does). Two habits are still worth keeping: while Pane runs it keeps a local service that can operate the phone, so **close the phone window when you are done** instead of only hiding it; and turn Developer Mode off on the iPhone when you stop mirroring for a while. Cowait only runs a file named like Pane's download (`Pane.exe`, `Pane (1).exe`, `Pane-1.4.0.exe`), shows which one, and keeps using the one you opened first (**p** to change it).

### Me

<img src="docs/media/me-en.png" alt="Me: level, a 5-day streak, today's quests, this week's review numbers, achievements" width="80%">

Level and XP, your streak, today's quests, how much Claude did this week and how much of it you read, achievements, and settings (language, bell, auto-switching, note relay, turn titles, update checks) without remembering commands.

## A reason to come back every day

- **Streak 🔥**: a day counts when you read one changed file, study 5 cards or solve the daily puzzle. Playing alone does not count. The 🔥 in the header turns grey while today is still open.
- **Daily quests**: three a day, one each for reviewing, learning and playing, +2⚡ each.
- **Levels and achievements**: XP only comes from useful things (files read, problems flagged, cards studied, puzzles solved, shifts worked), from Intern to Legendary Engineer; 24 achievements from "First Look" to "Second Nature".
- **Weekly recap**: the first time you open the panel in a new week, it tells you how many turns Claude worked last week, how much of it you actually read and how many problems you caught.

## Two currencies

| | Earned by | Spent on |
|---|---|---|
| ⚡ **Energy** | **You**: +1 per file actually read, +2 for a note about a file you read, +1 per flashcard (once a card a day), +2 per daily quest, +3 per achievement, +5 on the first open of the day, +5 for beating the dungeon or making it to Friday, +3 for a new ending. Unread approvals, notes on changes you didn't read and instant ratings earn nothing | A second Friday Ship shift in a day (2⚡), a Debug Dungeon run (3⚡), a Code Sprint round (1⚡), a practice puzzle (1⚡). The first shift and the daily puzzle are free |
| 💰 **Coins** | **Claude's results only**: +3 for a turn that used tools, +10 more when its tests pass. A chat-only turn earns 0 however long it takes | Permanent Debug Dungeon gear: ergonomic chair, noise-cancelling headphones, espresso machine, second monitor, mechanical keyboard |

## Open source

Cowait is fully open source ([MIT](LICENSE)). Every feature is free; there is no paid tier and no account.

Help make it better:

- **Something feels off, or you want a feature?** Open an [issue](https://github.com/JaspinXu/Cowait/issues) and say what you were doing and what you expected.
- **Want to change the code?** Run `npm test`, then send a PR. For UI changes, look at both languages in a 60-column pane and re-record the pictures with `npm run media`.
- **Working with an AI agent** (Claude Code, Codex, …)? Point it at [`AGENTS.md`](AGENTS.md) first: conventions, architecture and known pitfalls.

If Cowait helps you, a star on the repository helps other Claude Code users find it.

## How it works

```mermaid
flowchart LR
    CC["Claude Code"] -- "UserPromptSubmit · PostToolUse<br/>Stop · StopFailure<br/>Notification · SessionEnd" --> H["hook<br/>(always exits 0)"]
    H -- append --> L[("events.jsonl")]
    L -- "poll every 400ms" --> P["Cowait panel<br/>review · play · learn · me"]
    P -- "your notes" --> Q[("feedback/")]
    Q -- "claimed atomically<br/>by the right session" --> H
    H -- "additionalContext,<br/>or blocks Stop once" --> CC
```

- **The hook** is a tiny dependency-free program Claude Code runs on 6 events. It squeezes each payload into one compact log event. It can never block Claude: it always exits 0, with a hard 4-second timeout. On Windows the standalone binary takes about 32 ms per call, the Node version about 50 ms.
- **The panel** folds the log into state: sessions busy or idle, each turn's title and files, rewards, per-day stats. The core is a pure reducer with its own tests. Whatever happened while the panel was closed is caught up quietly, without bells or alerts.
- **Your notes** travel through a small folder, each tagged with the project and Claude session it is for. The session that made the change gets the note; another session in the same project (a second tab, a worktree session below it) takes it only once that session has ended or the note has waited 30 minutes, and project A's notes never land in project B. Subagents (Explore, Plan, background agents) never take one: it waits for the main conversation. After a tool call notes reach Claude as `additionalContext`; if Claude is about to stop, Cowait **blocks Stop once** so it handles them first; if Claude is idle, they go along with your next message. Each note is handed over exactly once, and removed only after the hook's reply is out.
- **Test detection** splits each shell command (Bash or PowerShell) at `&&`, `;` and `|`, recognises test runners (`npm test`, `pnpm --filter api test`, `pytest`, `python manage.py test`, `bundle exec rspec`, `go test`, `cargo test`, `mix test`, …) and reads the summary line for pass or fail.

The whole loop has run end to end with real Claude Code sessions on Linux and Windows 11: Claude received a note and acted on it, Edits arrived with real line numbers, and `npm test` was recognised as passing.

## Commands

| Command | Does |
|---|---|
| `cowait` | open the panel |
| `cowait split` | open the panel in a split (Windows Terminal, tmux, zellij, WezTerm, kitty, iTerm2) |
| `cowait close` | quit the running panel, as `q` in it does (from any terminal; `/cowait close` in Claude Code) |
| `cowait install [--project] [--statusline] [--yes]` | shows exactly what will change and asks first. Installs into `~/.claude/settings.json`, or only the current project with `--project`; `--statusline` also enables a status line (model · folder · 🔥⚡💰 · waiting files) |
| `cowait uninstall [--global \| --project]` | remove Cowait's hooks from your user settings and this project's (or only one of them), nothing else |
| `cowait doctor` | check the setup, including a real run of the hook |
| `cowait demo [--fast]` | a simulated Claude session in a throwaway data folder |
| `cowait stats` | level, streak, turns, review coverage, game records |
| `cowait report [--days 7] [--md] [--out file]` | a review report: per day and per project, what Claude changed and what you read (the project table covers the latest 150 changes, and says so when the period had more) |
| `cowait learn "topic" [-n 12]` | have AI write a deck from the command line |
| `cowait update [--yes]` | check for a newer version and print the update command for your install |
| `cowait config [key [value]]` | show all settings, one setting, or change one |

`cowait <command> --help` explains each command and changes nothing.

## Configuration

Most settings can be switched in the panel under Me → Settings. From the command line: `cowait config <key>` shows one, `cowait config <key> <value>` changes it (a value outside the allowed ones is refused). Booleans take `true` / `false` or `on` / `off`.

| Key | Default | Meaning |
|---|---|---|
| `lang` | `auto` | `zh` / `en` / `auto` (system language) |
| `autoMode` | `true` | switch tabs automatically: changes first, short waits learn, long waits play; while Claude waits for you, the panel stays on Review |
| `feedback` | `true` | relay your notes to Claude (off: `n` still flags the file, nothing is sent) |
| `bell` | `true` | ring when Claude finishes or needs you |
| `promptTitles` | `true` | keep the first line of each message as the turn's title (local only) |
| `updateCheck` | `true` | look for a newer version on npm at most once a day |
| `runCost` | `3` | ⚡ per Debug Dungeon run, `0` for free play |
| `shortWaitSec` | `45` | waits predicted shorter than this get flashcards instead of a game |
| `llm` | `auto` | where AI decks come from: `auto` / `anthropic` / `claude-cli` / `off` |
| `model` / `cliModel` | `claude-haiku-5-5` / `haiku` | model for AI decks |
| `motion` | `true` | small animations: text typed out, portraits that blink and talk |
| `mouse` | `true` | clicks and the wheel; off lets a plain drag select text |
| `phone` | (unset) | your phone on the Phone tab: `iphone` / `android` (`none` unsets it) |
| `panePath` | (unset) | where `Pane.exe` is, if not in Downloads or on the Desktop (**p** on the Phone tab also takes the folder it is in) |
| `phoneFollow` | `true` | hide the phone when Claude finishes, bring it back on the next task |
| `editor` | (unset) | what `o` on the Review tab opens a file with, e.g. `code -g {file}:{line}` or `idea --line {line} {file}`. Unset: `$VISUAL` / `$EDITOR` when it is an editor with a window, else VS Code, Cursor, Windsurf, Zed, Sublime Text or a JetBrains IDE, whichever is on your PATH |

## Privacy

| Install | Data folder |
|---|---|
| npm, standalone binary | `~/.cowait` |
| git clone | `<install folder>/data` |
| custom | the `COWAIT_HOME` environment variable |

**Kept on your machine**: the event log (trimmed past 2 MB while the panel runs; while it is closed, the hook starts a new file past 8 MB and keeps only the previous one), panel state, the **first line** of each message you send Claude (up to 60 characters, as the turn's title; can be switched off), Claude's changes (clipped to a few thousand characters), your notes, AI-written decks.
**Never kept**: the rest of your messages, file contents Claude read, the commands Claude runs and their output (only whether a command was a test run, and whether it passed).
**Private to your account**: on macOS and Linux the data folder is created `0700` and its files `0600`, so other accounts on a shared machine can't read them (a folder left open by an older version is closed up when the panel starts). On Windows your user profile's permissions do the same.

**The only network calls, both optional**: at most one npm lookup a day for a newer version (`updateCheck`); when you ask the AI for a deck, the topic or your last few diffs go to the model (through the `claude` CLI that is a single text request: no tools, MCP servers or hooks, and no saved session). No account, no analytics, no telemetry, no ads.

## Development

Picking this up with an AI agent (Claude Code, Codex, …)? Start with [`AGENTS.md`](AGENTS.md): conventions, architecture, pitfalls and roadmap. The story of each round of work is in [`docs/history/`](docs/history/).

```bash
npm install       # dev dependencies only (TypeScript, Ink, React, esbuild, Vitest)
npm test          # build, then 716 tests: hook protocol, note routing, turn-based review, progress, the four games, mouse clicks, the phone window, the 60-column UI
npm run build     # typecheck + esbuild into dist/cli.js and dist/hook.js (committed, so a clone just works)
npm run compile   # standalone binaries for five platforms into release/, with Bun
npm run media     # re-record docs/media from the real panel (needs Chrome or Edge, and ffmpeg)
node dist/cli.js demo
claude plugin test plugin   # the /cowait plugin's own tests (needs Claude Code)
```

Pushing a `v*` tag runs GitHub Actions: tests, standalone binaries for Windows / macOS / Linux (macOS ones signed), a GitHub Release, and an npm publish when `NPM_TOKEN` is set.

```
src/
  hook.ts / events.ts   the hook Claude Code runs (no dependencies, fast path) and the event format
  feedback.ts           note queue: atomic claims, routed by project and session
  engine/               reducer (turn grouping), economy, progress (streak/quests/achievements/recap), wait prediction, storage
  game/                 Friday Ship (story script, engine, pixel art), Debug Dungeon, Stack Puzzle, Code Sprint (pure, seeded, serialisable)
  learn/                spaced repetition, built-in decks, AI decks
  ui/                   Ink components: App, Review, Game (list), Friday, Pixel, Dungeon, Puzzle, Sprint, Learn, Me
  report.ts             review report (HTML / Markdown)
  install.ts / update.ts / runtime.ts   hooking into Claude Code, updates, standalone binaries
scripts/                build, compile, install scripts, media recording
```

## Known limitations

- **It needs a second pane.** Claude Code owns its terminal, so Cowait lives next to it.
- **A note left as a turn ends makes Claude run one more step.** That is how the Stop hook lets it act on your note. Turn note relay off in settings if you'd rather not.
- **Interrupted turns.** When you press Esc, Claude Code sends no Stop event; Cowait marks the session idle after 15 quiet minutes.
- **"Read" is a heuristic.** It knows how long a change was on screen, not where your eyes were.
- **Test detection is a heuristic.** Unknown test runners count as ordinary commands (no bonus, no penalty).
- **One panel at a time.** A lock file keeps a second panel from settling rewards twice.
- **The Phone tab moves another app's window.** On macOS that needs Accessibility permission for your terminal, and its permission to control System Events and Finder (macOS asks the first time); on Linux it needs an X11 session and `xdotool` (with `wmctrl` too, `x` closes scrcpy as its close button does; Ubuntu's xdotool can't). When it can't move windows, the tab says why instead of starting the app. The mirroring itself is up to Pane, iPhone Mirroring or scrcpy.

## License

[MIT](LICENSE)

The libraries bundled into `dist/cli.js` (Ink, React and their dependencies) keep their own licenses, all MIT, ISC or BSD; their notices are in [`dist/THIRD_PARTY_LICENSES.txt`](dist/THIRD_PARTY_LICENSES.txt), which the build writes and checks. The standalone executables also carry the Bun runtime: each release has a `THIRD_PARTY_LICENSES.txt` that covers it too. The music in the promo film is [“Funky Friday Night”](https://pixabay.com/music/video-games-funky-friday-night-chiptune-upbeat-electronic-synth-90s-happy-160030/) by melodyayresgriffiths, used under the Pixabay Content License; it is not part of the MIT license.

Cowait is an independent project, not affiliated with or endorsed by Anthropic, Apple, Google, or the makers of Pane and scrcpy. Claude and Claude Code are trademarks of Anthropic; iPhone and iPhone Mirroring are trademarks of Apple Inc.; Android is a trademark of Google LLC. They are named here only to say what Cowait works with.
