/**
 * Which coding agents are on this machine, and Cowait's hooks in the settings of each.
 *
 * Claude Code's settings (and the status line only it has) are install.ts. This file is the table for
 * the others and the functions that treat all of them alike: find, install, look, repair, remove.
 * The same promises hold everywhere: nothing of the user's is touched, a copy is made first, and our
 * entries are found again by the marker in their command line.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { AGENT_FLAG, AGENT_IDS, AGENTS, type AgentId } from './agents.js';
import { ensureDir } from './fsutil.js';
import { onPath, systemExe } from './exepath.js';
import { isCompiled, isTrial, shQuote } from './runtime.js';
import {
  backupSettings,
  claudeSettingsPath,
  hookExec,
  HOOK_MARK,
  hookStatus,
  install,
  keepOutOfGit,
  missingFile,
  ourHook,
  ours,
  readClaudeSettings,
  readSettings,
  LATER,
  refreshHooks,
  removeHooks,
  splitCommandLine,
  uninstall,
  writeSettings,
  type HookExec,
  type InstallResult,
  type Scope,
} from './install.js';
import { loadConfig } from './config.js';
import { resolveLang, t, type Key, type Lang } from './i18n.js';

type Settings = Record<string, any>;
type Other = Exclude<AgentId, 'claude'>;

/** A home folder that a variable can move (tests, dotfile setups). */
const home = (env: NodeJS.ProcessEnv, name: string, fallback: string) => env[name] || path.join(os.homedir(), fallback);

interface Tool {
  /** Programs that mean it is installed. */
  bins: string[];
  /** Folders only this tool makes: an app or an editor extension leaves no program on PATH. */
  traces(env: NodeJS.ProcessEnv): string[];
  user(env: NodeJS.ProcessEnv): string;
  /** Its settings inside a project. */
  project: string[];
  /** [event, needs a tool matcher, seconds it may take]. */
  events: [string, boolean, number][];
  /** `exec`: program and arguments, no shell. `line`: one command line for the tool's own shell. */
  form: 'exec' | 'line';
  /** Its timeouts are in this many per second. */
  perSecond: 1 | 1000;
  /** The file holds nothing but hooks: once ours are out and it is empty, it can go. */
  onlyHooks: boolean;
}

const OTHERS: Record<Other, Tool> = {
  codex: {
    bins: ['codex'],
    traces: (env) => [home(env, 'CODEX_HOME', '.codex')],
    user: (env) => path.join(home(env, 'CODEX_HOME', '.codex'), 'hooks.json'),
    project: ['.codex', 'hooks.json'],
    // SessionEnd may take three seconds at most: a longer timeout is refused.
    events: [
      ['UserPromptSubmit', false, 10],
      ['PostToolUse', true, 10],
      ['PermissionRequest', true, 10],
      ['Stop', false, 10],
      ['SessionEnd', false, 3],
    ],
    form: 'line',
    perSecond: 1,
    onlyHooks: true,
  },
  antigravity: {
    bins: ['agy', 'antigravity'],
    traces: () => ['antigravity-cli', 'antigravity', 'antigravity-ide'].map((d) => path.join(os.homedir(), '.gemini', d)),
    user: () => path.join(os.homedir(), '.gemini', 'config', 'hooks.json'),
    project: ['.agents', 'hooks.json'],
    events: [
      ['PreInvocation', false, 10],
      ['PostToolUse', true, 10],
      ['Stop', false, 10],
    ],
    form: 'line',
    perSecond: 1,
    onlyHooks: true,
  },
  gemini: {
    bins: ['gemini'],
    traces: () => [], // ~/.gemini is Antigravity's too
    user: () => path.join(os.homedir(), '.gemini', 'settings.json'),
    project: ['.gemini', 'settings.json'],
    events: [
      ['BeforeAgent', false, 10],
      ['AfterTool', true, 10],
      ['AfterAgent', false, 10],
      ['Notification', false, 10],
      ['SessionEnd', false, 10],
    ],
    form: 'line',
    perSecond: 1000,
    onlyHooks: false,
  },
  qwen: {
    bins: ['qwen'],
    traces: () => [path.join(os.homedir(), '.qwen')],
    user: () => path.join(os.homedir(), '.qwen', 'settings.json'),
    project: ['.qwen', 'settings.json'],
    events: [
      ['UserPromptSubmit', false, 10],
      ['PostToolUse', true, 10],
      ['PostToolUseFailure', true, 10],
      ['Stop', false, 10],
      ['StopFailure', false, 10],
      ['Notification', false, 10],
      ['SessionEnd', false, 10],
    ],
    form: 'exec',
    perSecond: 1,
    onlyHooks: false,
  },
};

/** Names people type for each tool. */
const ALIASES: Record<string, AgentId> = {
  claude: 'claude',
  'claude-code': 'claude',
  codex: 'codex',
  'codex-cli': 'codex',
  antigravity: 'antigravity',
  agy: 'antigravity',
  gemini: 'gemini',
  'gemini-cli': 'gemini',
  qwen: 'qwen',
  'qwen-code': 'qwen',
};

export const toolNamed = (word: string): AgentId | undefined => ALIASES[word.toLowerCase()];

/**
 * The tools on this machine. COWAIT_TOOLS, when set, answers instead ("claude,codex", or empty for
 * none): the tests use it so they never depend on what the computer has.
 */
export function foundTools(env: NodeJS.ProcessEnv = process.env): AgentId[] {
  if (env.COWAIT_TOOLS !== undefined) return AGENT_IDS.filter((id) => env.COWAIT_TOOLS!.split(',').includes(id));
  return AGENT_IDS.filter((id) => {
    const bins = id === 'claude' ? ['claude'] : OTHERS[id].bins;
    const traces = id === 'claude' ? [env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')] : OTHERS[id].traces(env);
    return bins.some((b) => onPath(b, env)) || traces.some((d) => fs.existsSync(d));
  });
}

/** The tool a plain `cowait install` means: Claude Code when it is here (or nothing is), else the ones that are. */
export function defaultTools(found: AgentId[]): AgentId[] {
  return found.includes('claude') || !found.length ? ['claude'] : found;
}

/** What the welcome screen's key goes through: the default, each other tool alone, then all of them. */
export function toolChoices(found: AgentId[]): AgentId[][] {
  const first = defaultTools(found);
  if (found.length < 2) return [first];
  const singles = found.map((id) => [id]);
  return [first, ...singles, found].filter((x, i, all) => all.findIndex((y) => y.join() === x.join()) === i);
}

export function toolSettingsPath(id: AgentId, scope: Scope, cwd = process.cwd(), env: NodeJS.ProcessEnv = process.env): string {
  if (id === 'claude') return claudeSettingsPath(scope, cwd);
  return scope === 'project' ? path.join(cwd, ...OTHERS[id].project) : OTHERS[id].user(env);
}

/** The same file as a person would write it: ~/.codex/hooks.json, or .codex/hooks.json in a project. */
export function toolSettingsName(id: AgentId, scope: Scope): string {
  if (scope === 'project') return id === 'claude' ? '.claude/settings.local.json' : OTHERS[id].project.join('/');
  const file = toolSettingsPath(id, 'user');
  const rel = path.relative(os.homedir(), file);
  return rel.startsWith('..') || path.isAbsolute(rel) ? file : `~/${rel.replace(/\\/g, '/')}`;
}

/** "Claude Code and Codex", as the user reads it. */
export function toolNames(ids: AgentId[], lang: Lang): string {
  const names = ids.map((id) => AGENTS[id].product);
  if (lang === 'zh') return names.join('、');
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? '');
}

/** The settings file hooking this up changes; a list of three paths would tell nobody anything. */
export function toolFiles(ids: AgentId[], scope: Scope, lang: Lang): string {
  if (ids.length > 1) return t(lang, 'wl_files');
  // A path in Chinese text takes a space; words do not.
  return (lang === 'zh' ? ' ' : '') + toolSettingsName(ids[0], scope);
}

/** What the tool still asks of the user before it runs hooks it has not seen (Claude Code and Gemini CLI ask nothing). */
export function trustStep(id: AgentId, scope: Scope): Key | null {
  if (id === 'codex') return 'trust_codex';
  if (id === 'qwen' && scope === 'project') return 'trust_qwen';
  if (id === 'antigravity' && scope === 'project') return 'trust_antigravity';
  return null;
}

/**
 * One command line that every shell these tools use runs the same way. On Windows that is cmd.exe
 * (Codex, Antigravity) or PowerShell (Gemini CLI): PowerShell takes a quoted first word for a string,
 * and cmd neither knows single quotes nor starts a program written with forward slashes. So the
 * program goes first without quotes (its name, when its path has a space), and an argument gets
 * double quotes only when it needs them. Elsewhere it is sh's quoting, which every shell reads.
 */
export function shellLine(e: HookExec, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32') return [e.command, ...e.args].map(shQuote).join(' ');
  const plain = /^[\w.:\\/+=~-]+$/;
  const back = (p: string) => (/^[a-z]:[\\/]/i.test(p) ? p.replace(/\//g, '\\') : p);
  const program = back(e.command);
  return [plain.test(program) ? program : isCompiled() ? 'cowait' : 'node', ...e.args.map(back).map((a) => (plain.test(a) ? a : `"${a}"`))].join(' ');
}

/** What runs for this tool: the usual hook, told whose payload it gets. */
export function toolExec(id: AgentId): HookExec {
  const e = hookExec();
  return id === 'claude' ? e : { command: e.command, args: [...e.args, AGENT_FLAG + id] };
}

function entryFor(id: Other, seconds: number): Settings {
  const tool = OTHERS[id];
  const exec = toolExec(id);
  const timeout = seconds * tool.perSecond;
  if (tool.form === 'exec') return { type: 'command', name: 'cowait', command: exec.command, args: exec.args, timeout };
  return { type: 'command', ...(id === 'gemini' ? { name: 'cowait' } : {}), command: shellLine(exec), timeout };
}

/** Antigravity keeps hooks under a name of their own; the others under `hooks`, by event, as Claude Code does. */
const BLOCK = 'cowait';

export function removeToolHooks(id: Other, settings: Settings): Settings {
  if (id !== 'antigravity') return removeHooks(settings);
  const s = structuredClone(settings);
  delete s[BLOCK];
  return s;
}

export function addToolHooks(id: Other, settings: Settings): Settings {
  const s = removeToolHooks(id, settings);
  if (id === 'antigravity') {
    s[BLOCK] = Object.fromEntries(OTHERS[id].events.map(([ev, matcher, sec]) => [ev, matcher ? [{ matcher: '*', hooks: [entryFor(id, sec)] }] : [entryFor(id, sec)]]));
    return s;
  }
  s.hooks ??= {};
  for (const [ev, matcher, sec] of OTHERS[id].events)
    s.hooks[ev] = [...(Array.isArray(s.hooks[ev]) ? s.hooks[ev] : []), { ...(matcher ? { matcher: '*' } : {}), hooks: [entryFor(id, sec)] }];
  return s;
}

export interface ToolStatus {
  id: AgentId;
  file: string;
  installed: string[];
  missing: string[];
  /** Added to Cowait since these hooks were written: not there yet, and not an error. */
  later: string[];
  /** What the installed hooks run. */
  exec: HookExec | null;
  /** Part of that is no longer on disk: the hooks fail on every event. */
  gone: string | null;
}

export function toolStatus(id: AgentId, scope: Scope, cwd = process.cwd()): ToolStatus {
  const file = toolSettingsPath(id, scope, cwd);
  if (id === 'claude') {
    const s = readClaudeSettings(scope, cwd);
    const st = hookStatus(s);
    const exec = ourHook(s);
    return { id, file, installed: st.installed, missing: st.missing, later: st.later, exec, gone: exec && missingFile(exec) };
  }
  let s: Settings = {};
  try {
    s = readSettings(file).settings;
  } catch {
    /* broken JSON: nothing of ours can be running from it */
  }
  const byEvent = id === 'antigravity' ? s[BLOCK] : s.hooks;
  let exec: HookExec | null = null;
  const installed: string[] = [];
  const missing: string[] = [];
  const later: string[] = [];
  for (const [ev] of OTHERS[id].events) {
    const entries = Array.isArray(byEvent?.[ev]) ? byEvent[ev] : [];
    const mine = entries.flatMap((e: any) => (Array.isArray(e?.hooks) ? e.hooks : [e])).find((h: any) => ours(h, HOOK_MARK));
    (mine ? installed : LATER.has(ev) ? later : missing).push(ev);
    if (mine && !exec) {
      if (Array.isArray(mine.args)) exec = { command: String(mine.command), args: mine.args.map(String) };
      else {
        const [command, ...args] = splitCommandLine(String(mine.command));
        exec = { command, args };
      }
    }
  }
  return { id, file, installed, missing, later, exec, gone: exec && missingFile(exec) };
}

/**
 * The settings file still runs Cowait's hooks, and it is not plain JSON (Gemini CLI, for one, allows
 * comments): Cowait can neither see nor remove them without losing what else is written there.
 */
export function unreadableHooks(id: AgentId, scope: Scope, cwd = process.cwd()): string | null {
  const file = toolSettingsPath(id, scope, cwd);
  try {
    readSettings(file);
    return null;
  } catch {
    try {
      return fs.readFileSync(file, 'utf8').includes(HOOK_MARK) ? file : null;
    } catch {
      return null;
    }
  }
}

const SCOPES: Scope[] = ['user', 'project'];

/** The tools whose hooks are in the user's settings or this project's. */
export function hookedTools(cwd = process.cwd()): AgentId[] {
  return AGENT_IDS.filter((id) => SCOPES.some((sc) => toolStatus(id, sc, cwd).installed.length > 0));
}

/** The project's file is in git: hooks with this machine's paths would land in everyone's checkout. */
function sharedInGit(file: string): boolean {
  if (!fs.existsSync(file)) return false;
  const git = onPath('git');
  if (!git) return false;
  const r = spawnSync(git, ['ls-files', '--error-unmatch', path.basename(file)], { cwd: path.dirname(file), stdio: 'ignore', timeout: 5000, windowsHide: true });
  return r.status === 0;
}

export interface ToolResult {
  id: AgentId;
  file: string;
  backup?: string;
  /** The .git/info/exclude a rule for a project's file went into. */
  excluded?: string;
  /** Claude Code only. */
  claude?: InstallResult;
}

export function installTool(id: AgentId, opts: { scope: Scope; cwd?: string; statusline?: boolean; force?: boolean; trial?: boolean }): ToolResult {
  const own = toolSettingsPath(id, opts.scope, opts.cwd);
  if (opts.scope === 'project' && sharedInGit(own)) {
    const shown = id === 'claude' ? '.claude/settings.local.json' : OTHERS[id].project.join('/');
    throw new Error(t(resolveLang(loadConfig()), 'i_shared', { file: shown, cmd: `cowait install ${id}` }));
  }
  if (id === 'claude') {
    const r = install(opts);
    return { id, file: r.file, backup: r.backup, excluded: r.excluded, claude: r };
  }
  const lang = resolveLang(loadConfig());
  if (opts.trial ?? isTrial()) throw new Error(t(lang, 'trial_first'));
  const file = own;
  const { settings, existed } = readSettings(file);
  const backup = existed ? backupSettings(file, opts.scope, opts.cwd) : undefined;
  ensureDir(path.dirname(file));
  writeSettings(file, addToolHooks(id, settings));
  const excluded = opts.scope === 'project' ? (keepOutOfGit(file, `**/${OTHERS[id].project.join('/')}`, AGENTS[id].product) ?? undefined) : undefined;
  return { id, file, backup, excluded };
}

export function uninstallTool(id: AgentId, opts: { scope: Scope; cwd?: string }): { file: string; changed: boolean; backup?: string } {
  if (id === 'claude') return uninstall(opts);
  const file = toolSettingsPath(id, opts.scope, opts.cwd);
  const { settings, existed } = readSettings(file);
  if (!existed) return { file, changed: false };
  const next = removeToolHooks(id, settings);
  if (JSON.stringify(next) === JSON.stringify(settings)) return { file, changed: false };
  const backup = backupSettings(file, opts.scope, opts.cwd);
  if (OTHERS[id].onlyHooks && Object.keys(next).length === 0) fs.rmSync(file, { force: true });
  else writeSettings(file, next);
  return { file, changed: true, backup };
}

/**
 * Hooks that point at a program or script that is gone (a Node upgrade, a moved package) are written
 * again for this copy, as refreshHooks does for Claude Code. Returns the tools that were repaired.
 */
export function refreshTools(cwd = process.cwd()): AgentId[] {
  const done: AgentId[] = [];
  for (const id of AGENT_IDS)
    for (const scope of SCOPES) {
      try {
        if (id === 'claude') {
          if (refreshHooks(scope, cwd)) done.push(id);
        } else {
          const st = toolStatus(id, scope, cwd);
          if (!st.gone) continue;
          backupSettings(st.file, scope, cwd);
          writeSettings(st.file, addToolHooks(id, readSettings(st.file).settings));
          done.push(id);
        }
      } catch {
        /* read-only or broken settings: doctor says so */
      }
    }
  return [...new Set(done)];
}

/** Run this tool's hook the way the tool would: through its shell, or without one. */
export function runToolHook(id: AgentId, payload: string, env: NodeJS.ProcessEnv, timeout = 15000) {
  const exec = toolExec(id);
  const opts = { input: payload, env, encoding: 'utf8' as const, timeout, windowsHide: true };
  if (id === 'claude' || OTHERS[id].form === 'exec') return spawnSync(exec.command, exec.args, opts);
  const line = shellLine(exec);
  if (process.platform !== 'win32') return spawnSync('/bin/sh', ['-c', line], opts);
  if (id === 'gemini') return spawnSync(systemExe('powershell'), ['-NoProfile', '-Command', line], opts);
  return spawnSync(systemExe('cmd'), ['/d', '/s', '/c', `"${line}"`], { ...opts, windowsVerbatimArguments: true });
}

/** A payload each tool would send at the start of a turn (doctor's check). */
export function samplePrompt(id: AgentId, cwd: string, text: string): string {
  if (id === 'antigravity') return JSON.stringify({ hookEventName: 'PreInvocation', conversationId: text, rootConversationId: text, cwd, lastUserInput: text, invocationNum: 0 });
  return JSON.stringify({ hook_event_name: id === 'gemini' ? 'BeforeAgent' : 'UserPromptSubmit', session_id: text, cwd, prompt: text });
}
