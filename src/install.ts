/**
 * Adds / removes Cowait's hooks in Claude Code's settings.json (the other tools: tools.ts).
 * Our entries are recognised by a marker argument, so install is idempotent and
 * uninstall never touches anything the user configured themselves.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataDir, packageRoot } from './paths.js';
import { isCompiled, isTrial } from './runtime.js';
import { loadConfig } from './config.js';
import { resolveLang, t } from './i18n.js';
import { spawnSync } from 'node:child_process';
import { onPath, shellExe } from './exepath.js';
import { ensureDir, parseJson, readJson, writeJsonAtomic } from './fsutil.js';

export const HOOK_MARK = '--cowait-hook';
export const STATUS_MARK = '--cowait-statusline';

/** [event, needs a tool matcher]. PreToolUse is left out on purpose: it would add latency before every tool call. */
const HOOK_EVENTS: [string, boolean][] = [
  ['UserPromptSubmit', false],
  ['PostToolUse', true],
  // Instead of PostToolUse when the tool failed: a command that exits with anything but 0, say.
  ['PostToolUseFailure', true],
  ['Stop', false],
  // Instead of Stop when a turn ends on an API error (a usage limit, an overloaded server).
  ['StopFailure', false],
  ['Notification', false],
  ['SessionEnd', false],
];

/** Hooked since after 1.1 or 1.5.2: hooks written before lack them until the next install or refresh, which is not an error. */
export const LATER = new Set(['StopFailure', 'PostToolUseFailure']);

type Settings = Record<string, any>;

export type Scope = 'user' | 'project';

export function claudeSettingsPath(scope: Scope, cwd = process.cwd()): string {
  if (scope === 'project') return path.join(cwd, '.claude', 'settings.local.json');
  const dir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(dir, 'settings.json');
}

/** Forward slashes work in Git Bash and PowerShell on Windows and need no escaping. */
const fwd = (p: string) => p.replace(/\\/g, '/');

/**
 * How Claude Code starts the hook: a program and its arguments, run without a shell ("exec form",
 * Claude Code 2.1.139 and later). A shell command line broke on Windows whenever Claude Code ran
 * hooks in PowerShell (no Git Bash installed, for one): PowerShell takes a quoted first word for a
 * string, so `"C:/…/node.exe" "…/hook.js"` was a parse error and no hook ever ran.
 * Node + the tiny dist/hook.js bundle; a standalone binary runs itself with the `hook` subcommand.
 */
export interface HookExec {
  command: string;
  args: string[];
}

export function hookExec(): HookExec {
  if (isCompiled()) return { command: process.execPath, args: ['hook', HOOK_MARK] };
  return { command: stableNode(), args: [path.join(packageRoot(), 'dist', 'hook.js'), HOOK_MARK] };
}

const realOr = (p: string) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
};

/**
 * The node to write into hooks. process.execPath has its links resolved: with Homebrew it is
 * /opt/homebrew/Cellar/node/24.1.0/bin/node, which the next `brew upgrade` deletes. When the first
 * node on PATH leads to this very node (/opt/homebrew/bin/node, a link that upgrades move along),
 * that PATH entry is written instead; any other node first on PATH leaves the running one.
 */
export function stableNode(execPath = process.execPath): string {
  const name = process.platform === 'win32' ? 'node.exe' : 'node';
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    const entry = path.join(dir, name);
    try {
      if (!fs.statSync(entry).isFile()) continue;
    } catch {
      continue;
    }
    const norm = (p: string) => (process.platform === 'win32' ? realOr(p).toLowerCase() : realOr(p));
    return norm(entry) === norm(execPath) ? entry : execPath;
  }
  return execPath;
}

/** A file a hook needs that is gone: its program (given as a path) or its script. */
export function missingFile(e: HookExec): string | null {
  for (const p of [e.command, ...e.args.filter((a) => /\.[cm]?js$/i.test(a))]) if (path.isAbsolute(p) && !fs.existsSync(p)) return p;
  return null;
}

/** One line for people to read (doctor): the program, then its arguments. */
export function showExec(e: HookExec): string {
  return [e.command, ...e.args].map((a) => (/[\s"]/.test(a) ? `"${a}"` : a)).join(' ');
}

/**
 * A command line that sh, Git Bash and PowerShell all run the same way (the status line has no
 * exec form). On Windows the program goes first without quotes: its path as is when it has no
 * spaces, else its name from PATH. Arguments are single-quoted, which both shells take literally.
 */
export function portableCommand(program: string, args: string[], byName: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32') return [program, ...args].map((a) => (/^[\w.:/+=-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)).join(' ');
  const p = fwd(program);
  const first = /^[\w.:/+-]+$/.test(p) ? p : byName;
  return [first, ...args.map((a) => (/^[\w.:/+=-]+$/.test(fwd(a)) ? fwd(a) : `'${fwd(a).replace(/'/g, "''")}'`))].join(' ');
}

export function statuslineCommand(): string {
  if (isCompiled()) return portableCommand(process.execPath, ['statusline', STATUS_MARK], 'cowait');
  return portableCommand(stableNode(), [path.join(packageRoot(), 'dist', 'cli.js'), 'statusline', STATUS_MARK], 'node');
}

/** One of ours: the marker is in its arguments (exec form) or in its command line (1.1 and older). */
export const ours = (h: any, mark: string) =>
  !!h && ((typeof h.command === 'string' && h.command.includes(mark)) || (Array.isArray(h.args) && h.args.includes(mark)));

/** Written by Cowait 1.1 or older: a shell command line, which PowerShell cannot run. */
const outdated = (h: any) => ours(h, HOOK_MARK) && !Array.isArray(h.args);

/** `"a b" "c" --x` → ['a b', 'c', '--x'] (the command lines older versions wrote). */
export function splitCommandLine(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

export function removeHooks(settings: Settings): Settings {
  const s = structuredClone(settings);
  if (!s.hooks || typeof s.hooks !== 'object') return s;
  for (const ev of Object.keys(s.hooks)) {
    const arr = s.hooks[ev];
    if (!Array.isArray(arr)) continue;
    const kept = arr
      .map((entry: any) =>
        entry && typeof entry === 'object' && Array.isArray(entry.hooks)
          ? { ...entry, hooks: entry.hooks.filter((h: any) => !ours(h, HOOK_MARK)) }
          : entry,
      )
      .filter((entry: any) => !Array.isArray(entry?.hooks) || entry.hooks.length > 0);
    if (kept.length) s.hooks[ev] = kept;
    else delete s.hooks[ev];
  }
  if (Object.keys(s.hooks).length === 0) delete s.hooks;
  return s;
}

/**
 * exec: a program and its arguments (Claude Code 2.1.139+). line: one command line for a shell,
 * for a Claude Code known to be older, which ignores `args` and would run bare node. The line is
 * the portable one, so Git Bash and PowerShell run it as well as sh.
 */
export type HookForm = 'exec' | 'line';

export function lineCommand(e: HookExec, platform: NodeJS.Platform = process.platform): string {
  return portableCommand(e.command, e.args, isCompiled() ? 'cowait' : 'node', platform);
}

/** The form to write for this Claude Code: exec unless it is known to be too old for it. */
export function hookForm(v: [number, number, number] | null): HookForm {
  return v && olderThan(v, MIN_CLAUDE) ? 'line' : 'exec';
}

export function addHooks(settings: Settings, exec: HookExec, form: HookForm = 'exec'): Settings {
  const s = removeHooks(settings);
  s.hooks ??= {};
  const hook = form === 'exec' ? { type: 'command', command: exec.command, args: exec.args, timeout: 10 } : { type: 'command', command: lineCommand(exec), timeout: 10 };
  for (const [ev, matcher] of HOOK_EVENTS) {
    const entry: any = { hooks: [{ ...hook }] };
    if (matcher) entry.matcher = '*';
    s.hooks[ev] = [...(Array.isArray(s.hooks[ev]) ? s.hooks[ev] : []), entry];
  }
  return s;
}

/** `later`: events added since the hooks were written (see LATER), not yet there. */
export function hookStatus(settings: Settings): { installed: string[]; missing: string[]; later: string[]; outdated: boolean } {
  const installed: string[] = [];
  const missing: string[] = [];
  const later: string[] = [];
  let old = false;
  for (const [ev] of HOOK_EVENTS) {
    const arr = settings?.hooks?.[ev];
    const mine = Array.isArray(arr) ? arr.flatMap((e: any) => (Array.isArray(e?.hooks) ? e.hooks : [])).filter((h: any) => ours(h, HOOK_MARK)) : [];
    if (mine.some(outdated)) old = true;
    (mine.length ? installed : LATER.has(ev) ? later : missing).push(ev);
  }
  return { installed, missing, later, outdated: old };
}

/** The program and arguments our installed hooks run (a 1.1-style command line is taken apart). */
export function ourHook(settings: Settings): HookExec | null {
  for (const arr of Object.values(settings?.hooks ?? {})) {
    if (!Array.isArray(arr)) continue;
    for (const e of arr)
      for (const h of Array.isArray(e?.hooks) ? e.hooks : []) {
        if (!ours(h, HOOK_MARK)) continue;
        if (Array.isArray(h.args)) return { command: String(h.command), args: h.args.map(String) };
        const [command, ...args] = splitCommandLine(String(h.command));
        return { command, args };
      }
  }
  return null;
}

export function readSettings(file: string): { settings: Settings; existed: boolean } {
  if (!fs.existsSync(file)) return { settings: {}, existed: false };
  const raw = fs.readFileSync(file, 'utf8');
  if (!raw.trim()) return { settings: {}, existed: true };
  try {
    return { settings: parseJson<Settings>(raw), existed: true };
  } catch {
    throw new Error(`Cannot parse ${file} — please fix the JSON first.`);
  }
}

/**
 * Written through a temp file and a rename, so a crash or a full disk never leaves Claude Code a
 * half-written settings file. A settings.json that is a symlink (dotfiles) keeps its link: the
 * file it points to is the one replaced.
 */
export function writeSettings(file: string, s: Settings): void {
  let real = file;
  try {
    real = fs.realpathSync(file);
  } catch {
    /* not there yet */
  }
  writeJsonAtomic(real, s, true);
}

function stamp(d = new Date()): string {
  const n = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}${n(d.getMonth() + 1)}${n(d.getDate())}-${n(d.getHours())}${n(d.getMinutes())}${n(d.getSeconds())}`;
}

/**
 * Copy a settings file into Cowait's `backups` folder before changing it. Not next to the file:
 * in a project that would be `.claude/settings.local.json.<something>`, which git does not ignore,
 * so the user's local settings (an `env` block with keys, say) could end up committed. A backup
 * never replaces an earlier one (the first, pre-Cowait copy matters most).
 */
export function backupSettings(file: string, scope: Scope, cwd?: string): string {
  const dir = path.join(dataDir(), 'backups');
  ensureDir(dir);
  const project = scope === 'project' ? `${path.basename(path.resolve(cwd ?? process.cwd())).replace(/[^\w.-]+/g, '_')}-` : '';
  const base = path.join(dir, `${scope}-${project}${path.basename(file)}-${stamp()}`);
  for (let i = 1; ; i++) {
    const target = i === 1 ? base : `${base}-${i}`;
    try {
      fs.copyFileSync(file, target, fs.constants.COPYFILE_EXCL);
      return target;
    } catch (e: any) {
      if (e?.code !== 'EEXIST' || i > 50) throw e;
    }
  }
}

const prevStatusFile = () => path.join(dataDir(), 'statusline.prev.json');

/** The pattern Claude Code itself adds to the global git excludes for this file. */
export const LOCAL_SETTINGS_RULE = '**/.claude/settings.local.json';

/**
 * Keep a project's settings.local.json out of git. Claude Code ignores the file only when it
 * writes it itself; one Cowait created would go out with the next `git add -A`, taking this
 * machine's paths to teammates, whose Claude Code would then fail on every hook. The rule goes in
 * the repository's own .git/info/exclude: never committed, nothing shared changes. Returns that
 * file when a rule was added; null when git ignores the file already, there is no repository or
 * no git (never fails an install). Other tools' project files get a rule of their own.
 */
export function keepOutOfGit(file: string, rule = LOCAL_SETTINGS_RULE, product = 'Claude Code'): string | null {
  const gitBin = onPath('git');
  if (!gitBin) return null;
  const dir = path.dirname(file);
  const git = (...a: string[]) => spawnSync(gitBin, a, { cwd: dir, encoding: 'utf8', timeout: 5000, windowsHide: true });
  try {
    // 0: ignored already, 1: not ignored, 128: not a repository; an error: no git.
    if (git('check-ignore', '-q', path.basename(file)).status !== 1) return null;
    const where = git('rev-parse', '--git-path', 'info/exclude'); // right in worktrees and submodules too
    if (where.status !== 0 || !where.stdout.trim()) return null;
    const exclude = path.resolve(dir, where.stdout.trim());
    let text = '';
    try {
      text = fs.readFileSync(exclude, 'utf8');
    } catch {
      /* not there yet */
    }
    if (text.split(/\r?\n/).some((l) => l.trim() === rule)) return null;
    ensureDir(path.dirname(exclude));
    const sep = text && !text.endsWith('\n') ? '\n' : '';
    fs.appendFileSync(exclude, `${sep}# Cowait: per-machine ${product} settings (absolute paths)\n${rule}\n`);
    return exclude;
  } catch {
    return null;
  }
}

export interface InstallResult {
  file: string;
  backup?: string;
  statusline: 'set' | 'kept-existing' | 'not-requested';
  /** The .git/info/exclude a rule for a project's settings.local.json went into. */
  excluded?: string;
  /** How the hooks were written (see HookForm). */
  form: HookForm;
}

export function install(opts: {
  scope: Scope;
  statusline?: boolean;
  force?: boolean;
  cwd?: string;
  /** Claude Code's version (default: `claude --version`, asked once per process). */
  version?: () => [number, number, number] | null;
  /** Running from npx's throwaway folder (default: looked up). */
  trial?: boolean;
}): InstallResult {
  if (opts.trial ?? isTrial()) throw new Error(t(resolveLang(loadConfig()), 'trial_first'));
  const file = claudeSettingsPath(opts.scope, opts.cwd);
  const { settings, existed } = readSettings(file);
  let backup: string | undefined;
  if (existed) backup = backupSettings(file, opts.scope, opts.cwd);
  const form = hookForm((opts.version ?? claudeVersion)());
  let next = addHooks(settings, hookExec(), form);
  let status: InstallResult['statusline'] = 'not-requested';
  if (opts.statusline) {
    const cur = next.statusLine;
    if (cur && !ours(cur, STATUS_MARK) && !opts.force) {
      status = 'kept-existing';
    } else {
      if (cur && !ours(cur, STATUS_MARK)) writeJsonAtomic(prevStatusFile(), cur, true);
      next = { ...next, statusLine: { type: 'command', command: statuslineCommand(), padding: 0 } };
      status = 'set';
    }
  }
  writeSettings(file, next);
  const excluded = opts.scope === 'project' ? (keepOutOfGit(file) ?? undefined) : undefined;
  return { file, backup, statusline: status, excluded, form };
}

export function uninstall(opts: { scope: Scope; cwd?: string }): { file: string; changed: boolean; backup?: string } {
  const file = claudeSettingsPath(opts.scope, opts.cwd);
  const { settings, existed } = readSettings(file);
  if (!existed) return { file, changed: false };
  let next = removeHooks(settings);
  if (next.statusLine && ours(next.statusLine, STATUS_MARK)) {
    const prev = readJson<Settings | null>(prevStatusFile(), null);
    if (prev) next = { ...next, statusLine: prev };
    else {
      next = { ...next };
      delete next.statusLine;
    }
  }
  const changed = JSON.stringify(next) !== JSON.stringify(settings);
  let backup: string | undefined;
  if (changed) {
    backup = backupSettings(file, opts.scope, opts.cwd);
    writeSettings(file, next);
  }
  return { file, changed, backup };
}

/** Exec-form hooks (a program and its arguments, no shell) arrived in Claude Code 2.1.139. */
export const MIN_CLAUDE: [number, number, number] = [2, 1, 139];

export function olderThan(v: number[], min: number[]): boolean {
  for (let i = 0; i < 3; i++) if (v[i] !== min[i]) return v[i] < min[i];
  return false;
}

const parseVersion = (s: string): [number, number, number] | null => {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(s);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};

let knownClaude: [number, number, number] | null | undefined;

/**
 * Claude Code's version from `claude --version` (asked once per process), or null when it is not
 * on PATH. COWAIT_CLAUDE_VERSION, when set, answers instead (a version, or anything else for
 * "unknown"): the tests use it so they never start the real claude.
 */
export function claudeVersion(): [number, number, number] | null {
  const given = process.env.COWAIT_CLAUDE_VERSION;
  if (given !== undefined) return parseVersion(given);
  if (knownClaude !== undefined) return knownClaude;
  const bin = onPath('claude');
  if (!bin) return (knownClaude = null);
  const needsShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
  const env = { ...process.env, COWAIT_INTERNAL: '1' };
  const r = needsShell
    ? spawnSync(`"${bin}" --version`, { shell: shellExe(), encoding: 'utf8', timeout: 15000, windowsHide: true, env })
    : spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 15000, windowsHide: true, env });
  knownClaude = r.status === 0 ? parseVersion(r.stdout ?? '') : null;
  return knownClaude;
}

/**
 * Keep the hooks of ours that the panel finds on start runnable, in place (a backup first,
 * nothing else touched), so an upgrade fixes things without anyone having to install again:
 * - a program or script that no longer exists (a Node upgrade deleted the versioned node, pnpm
 *   moved the package, the binary moved) is rewritten for this copy of Cowait, on every platform,
 *   in the form this Claude Code runs;
 * - on Windows, a shell command line written by 1.1 or older, which PowerShell cannot run, becomes
 *   the same program and script in exec form, once Claude Code is new enough for it (sh runs the
 *   old line fine);
 * - our status line likewise: repaired everywhere, made portable on Windows.
 */
export function refreshHooks(
  scope: Scope,
  cwd?: string,
  opts: { platform?: NodeJS.Platform; version?: () => [number, number, number] | null } = {},
): { file: string; backup: string } | null {
  const platform = opts.platform ?? process.platform;
  const file = claudeSettingsPath(scope, cwd);
  let read: { settings: Settings; existed: boolean };
  try {
    read = readSettings(file);
  } catch {
    return null;
  }
  const { settings, existed } = read;
  if (!existed) return null;
  const exec = ourHook(settings);
  const dead = !!exec && missingFile(exec) !== null;
  const old = !!exec && !dead && platform === 'win32' && hookStatus(settings).outdated;
  const line = settings.statusLine;
  let statusCmd: string | null = null;
  if (line && ours(line, STATUS_MARK) && typeof line.command === 'string') {
    const [program, ...args] = splitCommandLine(line.command);
    if (missingFile({ command: program, args })) statusCmd = statuslineCommand();
    else if (platform === 'win32') {
      const cmd = portableCommand(program, args, /node(\.exe)?$/i.test(program) ? 'node' : 'cowait', 'win32');
      if (cmd !== line.command) statusCmd = cmd;
    }
  }
  if (!dead && !old && !statusCmd) return null;
  // A Claude Code too old for exec form would ignore the arguments: it keeps (or gets) a command line.
  const form = dead || old ? hookForm((opts.version ?? claudeVersion)()) : 'exec';
  let next = settings;
  if (dead) next = addHooks(settings, hookExec(), form);
  else if (old && exec && form === 'exec') next = addHooks(settings, exec);
  if (statusCmd) next = { ...next, statusLine: { ...line, command: statusCmd } };
  if (next === settings) return null;
  const backup = backupSettings(file, scope, cwd);
  writeSettings(file, next);
  return { file, backup };
}

/** Where an organization's managed settings live (Claude Code reads them first). */
export function managedSettingsDir(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return 'C:\\Program Files\\ClaudeCode';
  if (platform === 'darwin') return '/Library/Application Support/ClaudeCode';
  return '/etc/claude-code';
}

/** A settings object, or null for a missing, empty, broken or non-object file. */
function readQuiet(file: string): Settings | null {
  try {
    const s = parseJson<unknown>(fs.readFileSync(file, 'utf8'));
    return s && typeof s === 'object' && !Array.isArray(s) ? (s as Settings) : null;
  } catch {
    return null;
  }
}

export interface HooksOff {
  key: 'disableAllHooks' | 'allowManagedHooksOnly';
  file: string;
}

/**
 * The setting that keeps Claude Code from running Cowait's hooks, if any, and the file it is in:
 * `disableAllHooks: true` (any settings file) or `allowManagedHooksOnly: true` (managed settings).
 * Files are read in Claude Code's order, the value that wins is the one that counts: managed
 * (drop-ins in managed-settings.d after the base file), then the project's local and shared
 * settings, then the user's. Policies pushed by MDM or a server are not visible here.
 */
export function hooksOff(cwd = process.cwd(), managedDir = managedSettingsDir()): HooksOff | null {
  let dropIns: string[] = [];
  try {
    dropIns = fs
      .readdirSync(path.join(managedDir, 'managed-settings.d'))
      .filter((f) => f.endsWith('.json') && !f.startsWith('.'))
      .sort()
      .map((f) => path.join(managedDir, 'managed-settings.d', f));
  } catch {
    /* none */
  }
  const read = (file: string) => ({ file, s: readQuiet(file) });
  const managed = [path.join(managedDir, 'managed-settings.json'), ...dropIns].reverse().map(read); // the winner first
  const mine = [claudeSettingsPath('project', cwd), path.join(cwd, '.claude', 'settings.json'), claudeSettingsPath('user', cwd)].map(read);
  const only = managed.find((m) => typeof m.s?.allowManagedHooksOnly === 'boolean');
  if (only?.s?.allowManagedHooksOnly === true) return { key: 'allowManagedHooksOnly', file: only.file };
  const off = [...managed, ...mine].find((m) => typeof m.s?.disableAllHooks === 'boolean');
  return off?.s?.disableAllHooks === true ? { key: 'disableAllHooks', file: off.file } : null;
}

export function readClaudeSettings(scope: Scope, cwd?: string): Settings {
  try {
    return readSettings(claudeSettingsPath(scope, cwd)).settings;
  } catch {
    return {};
  }
}
