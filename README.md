<div align="center">

# Cowait

**Claude is working. Take a break.**
A small panel in the pane beside Claude Code. Claude starts, you play a round; Claude finishes, a bell rings and one line says how it went.
Curious what it changed? One key away, and another takes back what you don't want. Free, open source, everything stays on your machine.

**English** · [简体中文](README.zh-CN.md)

<img src="docs/media/demo-en.gif" alt="The Cowait panel while Claude works: you give it a task and the panel goes back to the games by itself; the first scene of a Friday Ship week, pixel-art characters talking, a choice made; a bell, and one line: files changed, tests pass; Enter for a look at the changes, one nobody asked for taken back out of its file; on with the game" width="100%">

<h3>
<a href="https://jaspinxu.github.io/Cowait/?lang=en">Try it in your browser</a>&emsp;
<a href="#quick-start">Install</a>
</h3>

<p>
<a href="https://www.npmjs.com/package/cowait-cli"><img src="https://img.shields.io/npm/v/cowait-cli?logo=npm&amp;color=0b7a83&amp;style=flat-square" alt="npm"></a>
<a href="#works-with"><img src="https://img.shields.io/badge/runs%20on-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-5b6672?style=flat-square" alt="Runs on Windows, macOS and Linux"></a>
<a href="#works-with"><img src="https://img.shields.io/badge/also%20works%20with-Codex%20%C2%B7%20Antigravity%20%C2%B7%20Gemini%20CLI%20%C2%B7%20Qwen%20Code-0b7a83?style=flat-square" alt="Also works with Codex, Antigravity, Gemini CLI and Qwen Code"></a>
<a href="https://github.com/JaspinXu/Cowait/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/JaspinXu/Cowait/ci.yml?branch=main&amp;label=tests&amp;style=flat-square" alt="Tests"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-5b6672?style=flat-square" alt="MIT license"></a>
</p>

</div>

## Quick start

**Look first.** This plays a made-up Claude session you can click through. No install, no Claude Code needed, no setting changed:

```bash
npx cowait-cli demo
```

**Then use it on your own project.** You need Node.js 20 or newer and Claude Code 2.1.139 or newer (`claude update`).

```bash
npm install -g cowait-cli     # the command is cowait
cd your-project
cowait split                  # opens the panel in a pane to the right
```

On the welcome screen press **Enter** to hook up this project and answer one question: while Claude works, do you want to **take a break** or **follow what it changes**? Then give Claude Code a task. Sessions already running pick up the hooks by themselves; if one stays quiet, start a new one.

- **What it changes:** it adds hooks to this project's `.claude/settings.local.json` and tells git to ignore that file. Nothing outside the project, unless you choose every project (**g** on the welcome screen, or plain `cowait install`): that changes `~/.claude/settings.json`, backed up first. Your data stays in `~/.cowait`.
- **Undo:** `cowait uninstall`, then `npm rm -g cowait-cli`. Hooks of your own are never touched.
- **Does it slow Claude down?** The hook takes about 50 ms per event (a little more after a shell command, when it asks git what changed), always exits 0 and has a hard 4-second limit.
- **Does my code go anywhere?** No. Everything stays on your machine; the only network calls are a daily version check you can turn off and the AI flashcards when you ask for them. See [Privacy](#privacy).
- **Using Codex, Antigravity, Gemini CLI or Qwen Code?** Press **a** on the welcome screen to hook up that one instead, or run `cowait install codex` (from Cowait 1.5). See [Works with](#works-with).
- **Terminal can't split by itself?** `cowait split` opens the pane in Windows Terminal, tmux, zellij, WezTerm, kitty, iTerm2 and, on macOS, Ghostty. Anywhere else it tells you what to do by hand: split VS Code's or a JetBrains IDE's terminal, or open a second window where there are no panes (macOS Terminal); then run `cowait` there. The panel is laid out for 60 columns or more and needs at least 40.
- **Other ways in:** a standalone binary without Node, a `/cowait` command inside Claude Code, or a git clone. See [More ways to install](#more-ways-to-install).

## Why

You type a prompt, Claude Code starts reading, editing and running tests, and you watch the spinner. Thirty seconds, two minutes, sometimes ten, dozens of times a day.

You could rest for a moment, but you don't dare to leave: it may finish any second, or stop and wait for your go-ahead. So you pick up your phone, and when you look up, five minutes are gone and you have forgotten what you asked for.

Cowait sits right beside it. Play a round while it works, stop any time; the moment Claude is done it calls you and says how it went in one line: how many files, whether tests pass. You know how it is going without reading a line of code, and if you want to look, the changes are in the same panel.

<img src="docs/media/wait.webp" alt="A five-panel pixel comic, one two-minute wait: a developer presses Enter while Pip, a small robot, waves from beside the monitor; the developer leans back and Pip hands over a game console; the two sit side by side with controllers; a bell rings and Pip holds up a card with a tick; mug in hand, the developer points at one line of the change list Pip is holding" width="100%">

### Two ways to use it, switch any time

| | Take a break (default) | Follow what it changes |
|---|---|---|
| Claude starts | the panel goes back to the games | each file it changes is laid out as it lands |
| Playing | as much as you like | reading changes and studying cards earn ⚡ energy, which pays for it |
| It changed something | waits quietly until you feel like looking | read first, then play |
| It is done | a bell, and one line on how it went | a bell, and straight to what you have not read |

The panel asks once, the first time you open it. Change your mind in the first row of Me → Settings, or with `cowait config style review` (and back with `relax`).

How it compares with Claude Code's own `/diff`, session monitors and spinner games, and when it is not the right tool: [docs/compare.md](docs/compare.md).

## Take a break

Once Claude has its task, the panel goes back to the games by itself; if you have Learn, Phone or Me open, it leaves you there. Every game can be dropped at any moment and picked up later. When Claude finishes or needs your go-ahead a bell rings and one line appears on top, such as "Claude is done: 3 files changed, tests pass": Enter shows what changed, any other key plays on. Press `a` if the panel should not switch by itself.

### Play

<img src="docs/media/friday-en.png" alt="Friday Ship: Wednesday morning, Pip the AI coding agent admits the API it found doesn't exist; two choices, each showing which way it moves the four meters" width="80%">

- **Friday Ship** (3 min a shift, one shift a day): a pixel-art visual novel. You're the new engineer at a five-person startup, and on Friday the first customer goes live. All week the CTO, the CEO, the on-call engineer, a senior who has seen it all, the customer and **Pip, the team's eager AI coding agent** bring you decisions, and you keep four meters (Code, Ship, Team, Trust) above zero. Choices come back days later: let Pip merge its own pull requests on Monday, and on Wednesday you find out what it did to the database. Ten endings. Each choice shows which meters go up and which go down.
- **Debug Dungeon** (10–20 min a run): a turn-based card roguelike down 6 floors of bugs. The **Heisenbug** dodges your first hit unless you `console.log` it first; your hand is **Rubber Duck**, **git bisect**, **Pair Programming**, **Friday Deploy**… For a harder run there is overtime (`o`).
- **Stack Puzzle** (2–5 min): an old machine with only a stack; press buttons until the stack is exactly the goal. **One puzzle a day, the same for everyone**, with a spoiler-free result line to share.
- **Code Sprint** (1 min): type 5 real lines of code, often the code Claude just wrote: one more look at it.

### Learn

<img src="docs/media/learn-en.png" alt="Learn: a flashcard the AI wrote about Claude's latest change, flipped" width="80%">

Spaced-repetition flashcards: five built-in bilingual decks (Git, networking and HTTP, OS and concurrency, LLMs and agents, system design), `t` for 12 AI-written cards on any topic, and `g` for a quiz on **Claude's latest changes**: what changed, why, and what is worth double-checking.

AI decks are the only part of Cowait that uses a model: a small, cheap one (Haiku), through `ANTHROPIC_API_KEY` if set (by way of your gateway if `ANTHROPIC_BASE_URL` names one), otherwise your signed-in `claude` CLI. To always use the CLI: `cowait config llm claude-cli`.

### Phone

Reaching for your phone anyway? The Phone tab puts your Android screen on the tab itself (in Windows Terminal; beside the terminal elsewhere) or your iPhone right beside the terminal, and when Claude finishes, the phone steps aside, so you do not scroll past it. Cowait mirrors nothing itself: it starts [Pane](https://github.com/teyboxv1/pane-iphone-mirror-windows) (iPhone on Windows), iPhone Mirroring (macOS) or [scrcpy](https://github.com/Genymobile/scrcpy) (Android) and moves their window. What you need, what has been tried, and what we checked in Pane before pointing Cowait at it: [docs/phone.md](docs/phone.md).

### Me, and a reason to come back every day

<img src="docs/media/me-en.png" alt="Me: level, a 5-day streak, today's quests, how much Claude did this week, achievements" width="80%">

- **Streak 🔥**: a day counts when you finish a game, study 5 cards or read one change. Just leaving the panel open does not.
- **Daily quests**: three small things a day, such as solving the puzzle or working a Friday Ship shift, different from day to day. If you follow the changes, one of them is about reading code.
- **Levels and 24 achievements**: from Intern to Legendary Engineer. XP comes from getting somewhere in the games, studying and reading changes, never from how long you waited.
- **Weekly recap**: the first time you open the panel in a new week, how many turns Claude worked last week and how many files it changed.
- **Settings** (break or follow, language, bell, auto-switching, note relay, turn titles, update checks, motion, mouse) are on the Me tab too.

💰 **Coins come from Claude's results only**: +3 for a turn that used tools, +10 more when its tests pass. They buy permanent Debug Dungeon gear. A chat-only turn earns 0 however long it takes.

Everywhere: `Tab` (or a click on the tab) switches tabs, `m` writes Claude a note, `a` toggles auto-switch, `?` opens the help, `q` quits. The mouse works too: click buttons, cards and the keys in the footer, scroll with the wheel, right-click to go back. To select text, hold Shift as you drag (Option in iTerm2, Fn in macOS Terminal), or turn the mouse off in Me → Settings.

## Look at what Claude changed

Every file Claude changes is laid out on the Review tab. While you take a break it never nags: no count, nothing pops up. Look if you feel like it, take back what you don't want, and `Esc` brings you back to what you were playing. If you chose to follow the changes, each one comes up as it lands, and play comes after ([what that looks like, in 76 seconds](https://jaspinxu.github.io/Cowait/?lang=en#film)).

<img src="docs/media/review-en.png" alt="Review: this turn's title and two files, two edits to orders.ts folded together, a note to Claude being typed" width="80%">

One group per turn, newest first. On top: the turn's title (the first line of your message), how long ago, how long it took and whether tests passed; then a row of the turn's files: `●` waiting, `✓` approved, `✎` noted, `✗` undone, `·` approved unread, `–` skipped. Several edits to one file in a turn are read together, as "edit 1", "edit 2", …; when a command such as a formatter went over them, you read what came out of it, once. The words that changed in a line are highlighted.

| Key | Does |
|---|---|
| `y` | this file is fine, next one |
| `n` | write Claude one line about this file |
| `x` | undo: take Claude's change back out of the file, all of it or one part |
| `u` | put back what you just undid |
| `o` | open the file in your editor at the change (or click its name) |
| `Y` | approve the whole turn |
| `s` / `S S` | skip this file / press twice to skip everything |
| `←→` `[ ]` `↑↓` | other file / other turn / scroll the diff |
| `m` | write Claude a line about anything, from any tab |
| `Esc` | while you take a break: back to the game or the card you came from |

**Notes reach Claude without stopping it.** A note goes to the session that made the change, and Claude reads it after its next tool call. If Claude is about to finish, Cowait holds it back once so it handles the note first (Claude takes one more step). If Claude is already done, the note goes along with your next message. The panel tells you when it arrived. To keep notes to yourself, switch off **Relay notes to Claude** in Me → Settings.

**Don't want a change? `x` takes it back.** The file on disk goes back to what it was, whether Claude edited it, created it, rewrote it or changed it with a command. With several changes on the card, press the number of the one that should go, or Enter for all of them. Claude is told, with your reason if you type one, so it carries on from there instead of redoing it. What is committed already can go back too: the file on disk changes, the commit does not, and the panel says so. A file is only touched when it can be restored exactly. If it has changed since Claude last touched it (you edited it too, or a formatter ran), or there is no record of what a command overwrote (a file git does not track), nothing is written and Claude is asked to undo it instead.

**Changed again after you read it?** What is new comes first; what you have already read is below it, dimmed.

**Nothing piles up.** Changes nobody looked at for a day are archived as skipped.

**Only what you read counts.** Cowait knows which changes were on screen, and for how long. If you approve in the blink of an eye, without scrolling to every change, or without opening (`o`) what the card can't show (an image, a change of many hundred lines), the file is approved but not counted as read. The same goes for a note or an undo. So your review coverage (in `cowait stats` and `cowait report`, on your own machine) says how much of Claude's code you actually looked at.

**⚡ Energy is only for those who follow the changes.** Reading takes effort, so it gives something back: read first, then play.

| | |
|---|---|
| Earned by | +1 per file actually read, +2 for a note about a file you read, +1 per flashcard, +2 per daily quest, +3 per achievement, +5 on the first open of the day, +5 for beating the dungeon or making it to Friday, +3 for an ending you had not seen. Unread approvals and instant ratings earn nothing |
| Spent on | a second Friday Ship shift in a day (2⚡), a Debug Dungeon run (3⚡; overtime pays double for a win), a Code Sprint round (1⚡), a practice puzzle (1⚡). The first shift and the daily puzzle are free |
| Insight | whether Friday Ship's choices show which way they move the meters: once you have read 3 changed files that day |

## More ways to install

To update an npm install: `npm install -g cowait-cli@latest`. The panel looks for a new version at most once a day and tells you; so does `cowait update`.

<details>
<summary>Install from source</summary>

`dist/` is prebuilt and committed, so there is nothing to build and no dependencies to download:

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

The install scripts check SHA-256 sums, install into your user folder (no admin rights) and update in place when run again. Or download a file from [Releases](https://github.com/JaspinXu/Cowait/releases/latest) and run it with `install`, for example `./cowait-darwin-arm64 install`. On macOS a downloaded file first needs `chmod +x cowait-darwin-arm64` and `xattr -d com.apple.quarantine cowait-darwin-arm64` (the binaries are signed but not notarized, so Gatekeeper blocks a quarantined one; the install script needs neither step). To update a file downloaded by hand, download the new one and run it with `install` again.

### `/cowait` in Claude Code

A small Claude Code plugin adds a slash command: `/cowait` opens the panel in a split beside Claude Code, `/cowait close` quits it. It runs your `cowait` command straight away: no model call, no tokens, and it works while Claude is busy. Install it once, at the prompt of a Claude Code session in a terminal:

```
/plugin install cowait --marketplace JaspinXu/Cowait
```

Answer `y` to add the marketplace, then pick a scope (user: every project). From a shell: `claude plugin install cowait --marketplace JaspinXu/Cowait`. It needs the `cowait` command on your PATH (any install above) and a recent Claude Code (tested with 2.1.337). To remove it: `/plugin uninstall cowait`.

### Uninstall

Take the hooks out first, while the `cowait` command still exists:

```bash
cowait uninstall              # your user settings and this project's .claude/settings.local.json
npm rm -g cowait-cli          # or delete the standalone binary (below)
```

`cowait uninstall` removes Cowait from `~/.claude/settings.json` and from the project folder you run it in; if you hooked up other projects too, run it in each of them. A standalone binary: delete `%LOCALAPPDATA%\Programs\cowait` and take it off your user PATH (Windows), or delete `~/.cowait/bin` and the `~/.local/bin/cowait` link (macOS, Linux). Your data stays in `~/.cowait` (a clone: its `data` folder) until you delete it.

Removed Cowait first? Then Claude Code shows a hook error on every event, because the hooks point at a file that is gone. Install Cowait again and run `cowait uninstall`, or delete the hooks that mention `--cowait-hook` (and a `statusLine` with `--cowait-statusline`) from `~/.claude/settings.json` and the project's `.claude/settings.local.json`.

## Works with

**Coding agents.** Claude Code came first and gets everything. The others are new in Cowait 1.5: the same panel, the same keys, and the panel calls each one by its name. Several can run at once.

| Agent | Hook it up | What to know |
|---|---|---|
| Claude Code ≥ 2.1.139 | `cowait install` | status line and the `/cowait` command, too |
| Codex CLI | `cowait install codex` | Codex skips new hooks until you trust them: type `/hooks` in it. Tried end to end with a real session (0.179) |
| Antigravity (CLI, app) | `cowait install antigravity` | it has no hook for "needs your approval", so that alert never comes |
| Gemini CLI | `cowait install gemini` | |
| Qwen Code | `cowait install qwen` | for a single project it asks you to approve the hooks on its next start |

`cowait install all` hooks up every one on your machine; add `--project` for this folder only. The latest Gemini CLI and Qwen Code are tested every week as the real programs, on Windows, macOS and Linux, with a stand-in for the model: edits, commands and notes all arrive. With Antigravity (`agy` 1.6.4), a real turn was tried on Windows: edits, a new file, commands (one that failed too) and a note all arrive. If something is off, [tell us](https://github.com/JaspinXu/Cowait/issues).

**Terminals.** The panel runs in any terminal with 40 columns to spare. What differs is who opens the pane:

| | |
|---|---|
| `cowait split` opens it | Windows Terminal, tmux, zellij, WezTerm, kitty (with `allow_remote_control yes`), iTerm2, Ghostty 1.3+ on macOS |
| It tells you the key, you split | Ghostty on Linux, Warp, Konsole, Terminator, Tilix, VS Code, Cursor and Windsurf, JetBrains IDEs |
| No panes: a second window, or tmux | macOS Terminal, GNOME Terminal, Alacritty, the plain Windows console |

**Shells and systems.** Windows, macOS and Linux (WSL too). bash, zsh, fish, Nushell, PowerShell and cmd all work: neither the hooks nor the split depends on your shell's syntax. A [CI job](.github/workflows/terminals.yml) opens the real thing (tmux, zellij and WezTerm on Linux and macOS, kitty on Linux, iTerm2 and Ghostty on macOS), runs `cowait split` in it and checks that the panel is there.

## Commands

| Command | Does |
|---|---|
| `cowait` | open the panel |
| `cowait split` | open the panel in a split (Windows Terminal, tmux, zellij, WezTerm, kitty, iTerm2, Ghostty on macOS) |
| `cowait close` | quit the running panel, as `q` in it does (from any terminal; `/cowait close` in Claude Code) |
| `cowait install [tool…] [--project] [--statusline] [--yes]` | shows exactly what will change and asks first. Installs into `~/.claude/settings.json`, or only the current project with `--project`; `tool`: `codex`, `antigravity`, `gemini`, `qwen` or `all` (see [Works with](#works-with)); `--statusline` also enables a status line (model · folder · 🔥💰; with ⚡ and the files waiting if you follow the changes) |
| `cowait uninstall [tool…] [--global \| --project]` | remove Cowait's hooks from every tool's user settings and this project's (or only the ones you name), nothing else |
| `cowait doctor` | check the setup of each tool, including a real run of the hook |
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
| `style` | (not chosen) | what you want to do while Claude works: `relax` (take a break) or `review` (follow what it changes). Until you choose it counts as `relax`, and the panel asks once when it opens (`none` to be asked again) |
| `autoMode` | `true` | switch tabs automatically. Taking a break: back to the games when Claude starts. Following the changes: changes first, then flashcards for a short wait or a game for a long one; while Claude waits for you, the panel stays on Review |
| `feedback` | `true` | relay your notes to Claude (off: `n` still flags the file, nothing is sent) |
| `bell` | `true` | ring when Claude finishes or needs you |
| `promptTitles` | `true` | keep the first line of each message as the turn's title (local only) |
| `updateCheck` | `true` | look for a newer version on npm at most once a day |
| `runCost` | `3` | ⚡ per Debug Dungeon run when you follow the changes (`0` for free); taking a break, every game is free |
| `shortWaitSec` | `45` | when you follow the changes, waits predicted shorter than this get flashcards instead of a game |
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

**Kept on your machine**: the event log (trimmed past 2 MB while the panel runs; while it is closed, the hook starts a new file past 8 MB and keeps only the previous one), panel state, the **first line** of each message you send Claude (up to 60 characters, as the turn's title; can be switched off), Claude's changes (up to 800 lines of each), your notes, AI-written decks; and, so that `x` and `u` can restore them, copies of files: the ones you undid a change in (`undone/`, a week), and what a file was before Claude rewrote it in one go or edited it as a notebook (`before/`, two days).
**Never kept**: the rest of your messages, file contents Claude read, the commands Claude runs and their output (only whether a command was a test run, and whether it passed).
**Private to your account**: on macOS and Linux the data folder is created `0700` and its files `0600`, so other accounts on a shared machine can't read them (a folder left open by an older version is closed up when the panel starts). On Windows your user profile's permissions do the same.

**The only network calls, both optional**: at most one npm lookup a day for a newer version (`updateCheck`); when you ask the AI for a deck, the topic or your last few diffs go to the model (through the `claude` CLI that is a single text request: no tools, MCP servers or hooks, and no saved session). No account, no analytics, no telemetry, no ads.

## How it works

```mermaid
flowchart LR
    CC["Claude Code"] -- "UserPromptSubmit · PostToolUse<br/>PostToolUseFailure · Stop · StopFailure<br/>Notification · SessionEnd" --> H["hook<br/>(always exits 0)"]
    H -- append --> L[("events.jsonl")]
    L -- "poll every 400ms" --> P["Cowait panel<br/>play · learn · phone · review · me"]
    P -- "your notes" --> Q[("feedback/")]
    Q -- "claimed atomically<br/>by the right session" --> H
    H -- "additionalContext,<br/>or blocks Stop once" --> CC
```

- **The hook** is a tiny dependency-free program Claude Code runs on 7 events. It squeezes each payload into one compact log event. It can never hang or break Claude: it always exits 0, with a hard 4-second timeout, and it only ever holds Claude back to hand over a note (below). On Windows the standalone binary takes about 32 ms per call, the Node version about 50 ms.
- **The panel** folds the log into state: sessions busy or idle, each turn's title and files, rewards, per-day stats. The core is a pure reducer with its own tests. Whatever happened while the panel was closed is caught up quietly, without bells or alerts.
- **Your notes** travel through a small folder, each tagged with the project and Claude session it is for. The session that made the change gets the note; another session in the same project (a second tab, or one in a worktree inside it) takes it only after that session has ended or the note has waited 30 minutes, and project A's notes never land in project B. Subagents (Explore, Plan, background agents) never take one: it waits for the main conversation. After a tool call notes reach Claude as `additionalContext`; if Claude is about to stop, Cowait **blocks Stop once** so it handles them first; if Claude is idle, they go along with your next message. Each note is handed over exactly once, and removed only after the hook's reply is out.
- **Test detection** splits each shell command (Bash or PowerShell) at `&&`, `;` and `|`, recognises test runners (`npm test`, `pnpm --filter api test`, `pytest`, `python manage.py test`, `bundle exec rspec`, `go test`, `cargo test`, `mix test`, …) and reads the summary line for pass or fail.

The whole loop has run end to end with real Claude Code sessions on Linux and Windows 11: Claude received a note and acted on it, Edits arrived with real line numbers, and `npm test` was recognised as passing.

## Known limitations

- **It needs a second pane.** Claude Code owns its terminal, so Cowait lives next to it.
- **A note left as a turn ends makes Claude run one more step.** That is how the Stop hook lets it act on your note. If you don't want that, switch off **Relay notes to Claude** in Me → Settings.
- **With auto-formatting, undoing is mostly left to Claude.** Say a hook runs prettier after each of Claude's edits: the file is no longer what Claude left, Cowait will not write to it, and `x` asks Claude to undo it.
- **Some of what commands do to files is not shown.** Files a command deleted, renamed or put back as last committed (`git restore`) get no card, nor do those that keep an old date (`cp -p`, an unpacked archive); when one command changes more than 40 files, the others are only named.
- **Other agents tell less.** Codex and Antigravity send no line numbers with an edit, so the card shows the change without them.
- **Interrupted turns.** When you press Esc, Claude Code sends no Stop event; Cowait marks the session idle after 15 quiet minutes.
- **"Read" is a heuristic.** It knows whether a change was on screen and for how long, not where your eyes were.
- **Test detection is a heuristic.** Unknown test runners count as ordinary commands (no bonus, no penalty).
- **One panel at a time.** A lock file keeps a second panel from settling rewards twice.
- **The Phone tab moves another app's window.** On macOS that needs Accessibility permission for your terminal, and its permission to control System Events and Finder (macOS asks the first time); on Linux it needs an X11 session and `xdotool` (with `wmctrl` too, `x` closes scrcpy as its close button does; Ubuntu's xdotool can't). When it can't move windows, the tab says why instead of starting the app. The mirroring itself is up to Pane, iPhone Mirroring or scrcpy.

## Open source

Cowait is fully open source ([MIT](LICENSE)). Every feature is free; there is no paid tier and no account.

Help make it better:

- **Something feels off, or you want a feature?** Open an [issue](https://github.com/JaspinXu/Cowait/issues) and say what you were doing and what you expected.
- **Want to change the code?** Run `npm test`, then send a PR. For UI changes, look at both languages in a 60-column pane and re-record the pictures with `npm run media`.
- **Working with an AI agent** (Claude Code, Codex, …)? Point it at [`AGENTS.md`](AGENTS.md) first: conventions, architecture and known pitfalls.

If Cowait helps you, a star on the repository helps other Claude Code users find it. So does a word on [Product Hunt](https://www.producthunt.com/products/cowait).

## Development

Picking this up with an AI agent (Claude Code, Codex, …)? Start with [`AGENTS.md`](AGENTS.md): conventions, architecture, pitfalls and roadmap. The story of each round of work is in [`docs/history/`](docs/history/).

```bash
npm install       # dev dependencies only (TypeScript, Ink, React, esbuild, Vitest)
npm test          # build, then every test: hook protocol, note routing, turn-based review, progress, the four games, mouse clicks, the phone window, the 60-column UI
npm run build     # typecheck + esbuild into dist/cli.js and dist/hook.js (committed, so a clone just works)
npm run compile   # standalone binaries for five platforms into release/, with Bun
npm run media     # re-record docs/media from the real panel (needs Chrome or Edge, and ffmpeg)
node dist/cli.js demo
claude plugin test plugin   # the /cowait plugin's own tests (needs Claude Code)
```

Pushing a `v*` tag runs GitHub Actions: tests, standalone binaries for Windows / macOS / Linux (macOS ones signed), a GitHub Release, and an npm publish with provenance (trusted publishing, no token).

```
src/
  hook.ts / events.ts   the hook Claude Code runs (no dependencies, fast path) and the event format
  feedback.ts           note queue: atomic claims, routed by project and session
  engine/               reducer (turn grouping), economy, progress (streak/quests/achievements/recap), wait prediction, storage
  game/                 Friday Ship (story script, engine, pixel art), Debug Dungeon, Stack Puzzle, Code Sprint (pure, seeded, serialisable)
  learn/                spaced repetition, built-in decks, AI decks
  ui/                   Ink components: App, Review, Game (list), Friday, Pixel, Dungeon, Puzzle, Sprint, Learn, Phone, Me
  editor.ts             o on the Review tab: which editor, and how to start it
  report.ts             review report (HTML / Markdown)
  agents.ts / tools.ts  the other coding agents: their payloads, and where each keeps its hooks
  install.ts / update.ts / runtime.ts   hooking into Claude Code, updates, standalone binaries and splits
scripts/                build, compile, install scripts, media recording
```

## License

[MIT](LICENSE)

The libraries bundled into `dist/cli.js` (Ink, React and their dependencies) keep their own licenses, all MIT, ISC or BSD; their notices are in [`dist/THIRD_PARTY_LICENSES.txt`](dist/THIRD_PARTY_LICENSES.txt), which the build writes and checks. The standalone executables also carry the Bun runtime: each release has a `THIRD_PARTY_LICENSES.txt` that covers it too. The music in the promo film is [“Funky Friday Night”](https://pixabay.com/music/video-games-funky-friday-night-chiptune-upbeat-electronic-synth-90s-happy-160030/) by melodyayresgriffiths, used under the Pixabay Content License; it is not part of the MIT license.

Cowait is an independent project, not affiliated with or endorsed by Anthropic, Apple, Google, or the makers of Pane and scrcpy. Claude and Claude Code are trademarks of Anthropic; iPhone and iPhone Mirroring are trademarks of Apple Inc.; Android is a trademark of Google LLC. They are named here only to say what Cowait works with.
