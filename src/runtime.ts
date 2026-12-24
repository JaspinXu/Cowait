/**
 * How this copy of Cowait is running: its version, where it lives, and whether it is a
 * standalone binary (`bun build --compile`) or Node running the dist/*.js bundles.
 *
 * Kept free of other Cowait imports: the hook bundle pulls this in through paths.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Replaced with the package.json version by scripts/build.mjs (esbuild `define`). */
declare const __COWAIT_VERSION__: string | undefined;

/** Folder that contains package.json (dist/ and src/ both sit one level below it). */
export function packageRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
}

/**
 * Bun mounts the code of a compiled executable on a virtual file system:
 * `/$bunfs/root/<name>` on macOS/Linux and `B:/~BUN/root/<name>` on Windows
 * (`import.meta.url` percent-encodes the tilde: `file:///B:/%7EBUN/root/<name>`).
 */
const BUNFS = /^\/?(?:\$bunfs[\\/]|b:[\\/]~bun[\\/])/i;

export function isBunfsPath(p: string): boolean {
  let s = p;
  if (s.startsWith('file:')) {
    try {
      s = decodeURIComponent(s.replace(/^file:\/\//, ''));
    } catch {
      s = s.replace(/^file:\/\//, '');
    }
  }
  return BUNFS.test(s);
}

let compiledOverride: boolean | null = null;

/** Tests only: pretend to be (or not be) a compiled binary. `null` restores detection. */
export function setCompiledForTests(v: boolean | null): void {
  compiledOverride = v;
}

/** True inside a Bun single-file executable, false under Node (and under plain `bun dist/cli.js`). */
export function isCompiled(): boolean {
  if (compiledOverride !== null) return compiledOverride;
  if (!process.versions.bun) return false;
  const main = (globalThis as { Bun?: { main?: unknown } }).Bun?.main;
  return [typeof main === 'string' ? main : '', import.meta.url, process.argv[1] ?? ''].some((p) => p && isBunfsPath(p));
}

/** The Cowait version: baked in at build time, else read from package.json (tests, unbundled runs). */
export function appVersion(): string {
  if (typeof __COWAIT_VERSION__ === 'string' && __COWAIT_VERSION__) return __COWAIT_VERSION__;
  try {
    return JSON.parse(fs.readFileSync(path.join(packageRoot(), 'package.json'), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
}

/**
 * Run from a package runner's throwaway folder (npx, pnpm dlx, bunx): fine for a look round, but hooks
 * written from here would point into a cache that gets cleaned, and then fail on every tool call.
 */
export function isTrial(root = packageRoot()): boolean {
  return !isCompiled() && /[\\/](_npx|dlx(-[^\\/]*)?|bunx-[^\\/]*)[\\/]/.test(root);
}

/** argv that starts this Cowait again: the binary itself, or Node + dist/cli.js. */
export function selfCommand(): string[] {
  if (isCompiled()) return [process.execPath];
  return [process.execPath, path.join(packageRoot(), 'dist', 'cli.js')];
}

// ------------------------------------------------------------------ cowait split

export interface SplitPlan {
  /** Which terminal or multiplexer was detected. */
  via: 'tmux' | 'zellij' | 'wezterm' | 'kitty' | 'iterm2' | 'ghostty' | 'windows-terminal';
  bin: string;
  args: string[];
  /** Run in the background and return at once (Windows Terminal), instead of waiting for the launcher. */
  detached?: boolean;
}

/** POSIX shell quoting: one argument, single-quoted. */
export function shQuote(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * A line to type into whatever shell the user has: sh does the work, inside one single-quoted word,
 * so `cd … && exec …` is never read by fish, Nushell or PowerShell. How to put a single quote (or a
 * backslash) into such a word is where they all differ, so there is none in it: a path with anything
 * but plain characters goes in as octal codes that printf turns back. `exit` closes the pane with the
 * panel; `exec` would be shorter, but not every shell has it.
 */
export function typedLine(cwd: string, cmd: string[]): string {
  const octal = (c: string) => [...Buffer.from(c)].map((b) => `\\0${b.toString(8).padStart(3, '0')}`).join('');
  const q = (s: string) => {
    if (/^[\w@%+=:,./-]+$/.test(s)) return s;
    return /["$`\\!'\n]/.test(s) ? `"$(printf %b "${s.replace(/["$`\\!'\n]/g, octal)}")"` : `"${s}"`;
  };
  return `/bin/sh -c '${`cd ${q(cwd)} && exec ${cmd.map(q).join(' ')}`}'; exit`;
}

/** iTerm2: split the current session side by side and type the line given there. */
const ITERM_SCRIPT = [
  'on run argv',
  '  tell application "iTerm2"',
  '    tell current session of current window',
  '      set newSession to (split vertically with same profile)',
  '    end tell',
  '    tell newSession to write text (item 1 of argv)',
  '  end tell',
  'end run',
];

/** Ghostty 1.3 and later on macOS: a split to the right running the command (item 2, for sh) in the folder (item 1). */
const GHOSTTY_SCRIPT = [
  'on run argv',
  '  tell application "Ghostty"',
  '    set cfg to new surface configuration',
  '    set initial working directory of cfg to (item 1 of argv)',
  '    set command of cfg to (item 2 of argv)',
  '    split (focused terminal of selected tab of front window) direction right with configuration cfg',
  '  end tell',
  'end run',
];

/** Narrower than this, the panel cannot lay itself out (it asks to be widened instead). */
export const PANEL_MIN_COLS = 40;

/**
 * How much of the current pane (percent) the panel's split takes: 40%, or more when 40% would be
 * narrower than the panel needs and the pane has room for both (Claude Code keeps at least half).
 * `cols` is the width of the pane being split; unknown (output is not a terminal) means 40%.
 */
export function splitPercent(cols: number | undefined): number {
  if (!cols || cols <= 0) return 40;
  // +1 column for the divider and for rounding down.
  const need = Math.ceil((100 * (PANEL_MIN_COLS + 1)) / cols);
  return need > 40 && need <= 50 ? need : 40;
}

/** tmux 3.1 added percentages to split-window -l; older tmux only takes -p (still accepted, deprecated). */
function tmuxTakesPercentL(version: string | undefined): boolean {
  const m = /(\d+)\.(\d+)/.exec(version ?? '');
  if (!m) return false; // unknown: -p works on every tmux
  const [major, minor] = [Number(m[1]), Number(m[2])];
  return major > 3 || (major === 3 && minor >= 1);
}

export interface SplitContext {
  /** What `tmux -V` printed (only asked inside tmux), e.g. "tmux 3.0a". */
  tmuxVersion?: string;
  /** Width of the pane being split, when known. */
  cols?: number;
  /** Running inside WSL (see isWsl). */
  wsl?: boolean;
}

/** A Linux program inside WSL: Windows Terminal's WT_SESSION leaks in, but wt.exe can't run Linux paths. */
export function isWsl(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, procVersion: string): boolean {
  return platform === 'linux' && (!!env.WSL_DISTRO_NAME || /microsoft/i.test(procVersion));
}

/** An IDE's built-in terminal: a WT_SESSION there was inherited from the tab that started the IDE. */
const ideTerminal = (env: NodeJS.ProcessEnv) => env.TERM_PROGRAM === 'vscode' || /^JetBrains/i.test(env.TERMINAL_EMULATOR ?? '');

/** Session markers Claude Code puts in the shells it runs commands in (seen on 2.1.337), and other tools' own. */
const AGENT_SHELL_MARKER = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_CODE_SESSION_.*|CLAUDE_CODE_CHILD_.*|CODEX_CI|CODEX_THREAD_ID|CODEX_SANDBOX.*|GEMINI_CLI|QWEN_CODE)$/;

/** What Codex sets so that command output stays plain: a dumb terminal, no colour, no pager, the C locale. */
const CODEX_PLAIN: Record<string, string> = { TERM: 'dumb', COLORTERM: '', PAGER: 'cat', GIT_PAGER: 'cat', GH_PAGER: 'cat', LANG: 'C.UTF-8', LC_CTYPE: 'C.UTF-8', LC_ALL: 'C.UTF-8' };

/**
 * The environment for the panel `cowait split` opens. Run from inside Claude Code (Claude ran it, or `! cowait split`),
 * the shell has NO_COLOR=1 and Claude Code's session markers, and Windows Terminal hands the new pane that environment:
 * Friday Ship drew no portraits, flashcards showed their backticks, and the panel's own `claude -p` (AI decks) looked
 * like part of the session. Claude Code always sets NO_COLOR there, so it says nothing about the user; outside Claude
 * Code it is kept. Codex, Gemini CLI and Qwen Code do the same in their way.
 */
export function panelEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (!env.CLAUDECODE && !env.CODEX_CI && !env.GEMINI_CLI && !env.QWEN_CODE) return env;
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (k === 'NO_COLOR' || AGENT_SHELL_MARKER.test(k)) continue;
    if (env.CODEX_CI && CODEX_PLAIN[k] === v) continue;
    out[k] = v;
  }
  return out;
}

/**
 * When `cowait split` cannot open the pane itself: how to do it by hand in the terminal it runs in.
 * Claude Code often runs in an IDE's terminal (VS Code, Cursor, JetBrains), and none of them can be
 * split from the command line, but each has a button or key for it.
 */
export function manualSplit(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, zh: boolean): string {
  const mac = platform === 'darwin';
  if (env.TERM_PROGRAM === 'vscode') {
    const ide = env.CURSOR_TRACE_ID ? 'Cursor' : 'VS Code';
    const key = mac ? '⌘\\' : 'Ctrl+Shift+5';
    return zh
      ? `在 ${ide} 的终端里：点终端面板右上角的「拆分终端」（或按 ${key}），在新的一半里运行：cowait`
      : `In ${ide}'s terminal: click Split Terminal at the top right of the terminal panel (or press ${key}), then run this in the new half: cowait`;
  }
  if (/^JetBrains/i.test(env.TERMINAL_EMULATOR ?? ''))
    return zh ? '在 IDE 的终端里：右键终端标签页 →「Split Right」，在新的一半里运行：cowait' : "In the IDE's terminal: right-click the terminal tab → Split Right, then run this in the new half: cowait";
  if (env.TERM_PROGRAM === 'Apple_Terminal')
    return zh
      ? 'macOS 自带的「终端」不能分屏：按 ⌘N 开一个新窗口，摆在这个窗口旁边，在里面进入项目目录运行：cowait（iTerm2、WezTerm、kitty 和 tmux 里 cowait split 能直接分屏）'
      : "macOS Terminal cannot split panes: press ⌘N for a new window, put it beside this one, and run this in your project folder there: cowait (in iTerm2, WezTerm, kitty or tmux, cowait split opens the pane for you)";
  // Terminals with a split of their own, and its default key.
  const own: [boolean, string, string][] = [
    [env.TERM_PROGRAM === 'ghostty', 'Ghostty', mac ? '⌘D' : 'Ctrl+Shift+O'],
    [env.TERM_PROGRAM === 'WarpTerminal', 'Warp', mac ? '⌘D' : 'Ctrl+Shift+D'],
    [!!env.KONSOLE_VERSION, 'Konsole', 'Ctrl+('],
    [!!env.TERMINATOR_UUID, 'Terminator', 'Ctrl+Shift+E'],
    [!!env.TILIX_ID, 'Tilix', 'Ctrl+Alt+R'],
  ];
  const split = own.find(([here]) => here);
  if (split) {
    const [, name, key] = split;
    return zh ? `在 ${name} 里按 ${key} 向右分出一个窗格，在里面运行：cowait` : `Press ${key} to split this ${name} window to the right, then run this in the new pane: cowait`;
  }
  const single = env.GNOME_TERMINAL_SCREEN ? 'GNOME Terminal' : env.ALACRITTY_WINDOW_ID ? 'Alacritty' : '';
  if (single)
    return zh
      ? `${single} 自己不能分屏：再开一个窗口摆在旁边，在项目目录里运行：cowait（在 tmux 或 zellij 里，cowait split 能直接分屏）`
      : `${single} has no split panes: open a second window beside this one and run this in your project folder: cowait (inside tmux or zellij, cowait split opens the pane for you)`;
  if (platform === 'win32' && !env.WT_SESSION)
    return zh
      ? '这个控制台窗口不能分屏。在 Windows Terminal 里运行 cowait split 就能直接分屏；或者再开一个窗口，在项目目录里运行：cowait'
      : 'This console window cannot split. In Windows Terminal, cowait split opens the pane for you; or open a second window and run this in your project folder: cowait';
  return zh
    ? '没检测到能自动分屏的终端（Windows Terminal、tmux、zellij、WezTerm、kitty、iTerm2、macOS 上的 Ghostty）。请自己开一个新终端窗口或分屏，运行：cowait'
    : 'No terminal that Cowait can split was detected (Windows Terminal, tmux, zellij, WezTerm, kitty, iTerm2, Ghostty on macOS). Open another pane and run: cowait';
}

/**
 * How to open the panel in a split next to the current pane, or null when no supported
 * terminal is detected. Multiplexers come first: tmux inside WezTerm should split the tmux window.
 * Every launcher gets the command as separate arguments, never as one concatenated shell string:
 * the user's shell may be fish, Nushell or PowerShell. Only iTerm2 (which types) and Ghostty (which
 * runs its command through sh) take a line, and both are given one for sh. `platform`: Ghostty can be
 * scripted on macOS only.
 */
export function splitPlan(cmd: string[], cwd: string, env: NodeJS.ProcessEnv = process.env, ctx: SplitContext = {}, platform: NodeJS.Platform = process.platform): SplitPlan | null {
  const pct = splitPercent(ctx.cols);
  if (env.TMUX) {
    // Two arguments or more run directly; a single one goes through the user's shell, hence env.
    // `-l 40%` fails on tmux before 3.1 (Ubuntu 20.04, Debian 10, RHEL 8) with "create pane failed: -l invalid".
    const size = tmuxTakesPercentL(ctx.tmuxVersion) ? ['-l', `${pct}%`] : ['-p', String(pct)];
    return { via: 'tmux', bin: 'tmux', args: ['split-window', '-h', ...size, '-c', cwd, ...(cmd.length > 1 ? cmd : ['/usr/bin/env', ...cmd])] };
  }
  if (env.ZELLIJ)
    return { via: 'zellij', bin: 'zellij', args: ['run', '--direction', 'right', '--close-on-exit', '--name', 'cowait', '--cwd', cwd, '--', ...cmd] };
  if (env.WEZTERM_PANE)
    return { via: 'wezterm', bin: 'wezterm', args: ['cli', 'split-pane', '--right', '--percent', String(pct), '--cwd', cwd, '--', ...cmd] };
  // Needs remote control (allow_remote_control in kitty.conf); vsplit needs the splits layout.
  if (env.KITTY_WINDOW_ID) return { via: 'kitty', bin: 'kitty', args: ['@', 'launch', '--location=vsplit', `--bias=${pct}`, `--cwd=${cwd}`, ...cmd] };
  // osascript hands the arguments after the -e lines to `on run argv`; cwd and cmd are absolute paths.
  if (env.TERM_PROGRAM === 'iTerm.app') return { via: 'iterm2', bin: 'osascript', args: [...ITERM_SCRIPT.flatMap((l) => ['-e', l]), typedLine(cwd, cmd)] };
  if (env.TERM_PROGRAM === 'ghostty' && platform === 'darwin')
    return { via: 'ghostty', bin: 'osascript', args: [...GHOSTTY_SCRIPT.flatMap((l) => ['-e', l]), cwd, cmd.map(shQuote).join(' ')] };
  if (env.WT_SESSION && !ctx.wsl && !ideTerminal(env))
    // wt takes a ; for the start of its next command, even inside an argument (a folder's name).
    return { via: 'windows-terminal', bin: 'wt.exe', args: ['-w', '0', 'sp', '-V', '-s', String(pct / 100), '-d', ...[cwd, ...cmd].map((a) => a.replace(/;/g, '\\;'))], detached: true };
  return null;
}
