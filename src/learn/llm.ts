/**
 * Where AI-written flashcards come from:
 *   - ANTHROPIC_API_KEY set  → Messages API with a small, cheap model.
 *   - otherwise `claude` CLI → `claude -p` in print mode, using the account you are already signed in with.
 * `claude -p` here is one text completion, not an agent: no tools, no MCP servers, no hooks, no
 * project settings, no saved session, in a fresh private folder (the prompt can hold diff text that
 * Claude copied from anywhere). It also runs with COWAIT_INTERNAL=1 so the Cowait hook ignores it.
 */
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CONFIG, type Config } from '../config.js';
import { t, type Lang } from '../i18n.js';
import { shellExe, systemExe } from '../exepath.js';

export type Provider = 'anthropic' | 'claude-cli';

/** How to start `claude`: a program, or (a batch file we cannot see through) a command line for cmd.exe. */
export interface ClaudeCommand {
  file: string;
  shell: boolean;
}

/**
 * The program an npm shim (`claude.cmd`) runs, when it is a real executable: Claude Code 2.x's npm
 * package ships claude.exe and its shim only forwards the arguments to it.
 */
export function shimTarget(text: string, dir: string): string | null {
  // Only claude.exe: an older shim also names "%dp0%\node.exe", which must never get claude's arguments.
  const m = /"%~?dp0%?\\((?:[^"%]*\\)?claude\.exe)"/i.exec(text);
  return m ? path.join(dir, m[1]) : null;
}

/**
 * Find `claude` the way the shell would. On Windows, prefer starting the executable itself (the
 * native installer's claude.exe, or the one an npm shim points at): then no cmd.exe parses our
 * arguments, and stopping the process stops claude itself.
 */
export function claudeCommand(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): ClaudeCommand | null {
  if (platform !== 'win32') return { file: 'claude', shell: false };
  const dirs = (env.PATH ?? env.Path ?? '')
    .split(';')
    .map((d) => d.trim().replace(/^"(.*)"$/, '$1'))
    // Only absolute folders: "." or any relative entry would find a claude.exe in the current folder.
    .filter((d) => d && path.win32.isAbsolute(d));
  const exts = (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      const file = path.join(dir, 'claude' + ext.toLowerCase());
      if (!fs.existsSync(file)) continue;
      if (/\.(exe|com)$/i.test(file)) return { file, shell: false };
      if (!/\.(cmd|bat)$/i.test(file)) continue;
      let target: string | null = null;
      try {
        target = shimTarget(fs.readFileSync(file, 'utf8'), dir);
      } catch {
        /* unreadable: run it through cmd */
      }
      return target && fs.existsSync(target) ? { file: target, shell: false } : { file, shell: true };
    }
  }
  return null;
}

/** One argument on a cmd.exe line. Ours are fixed words and a path; an empty one must stay "". */
const cmdArg = (a: string) => (/^[\w.:\\/,=-]+$/.test(a) ? a : `"${a}"`);

function spawnClaude(cmd: ClaudeCommand, args: string[], opts: SpawnOptions): ChildProcess {
  if (!cmd.shell) return spawn(cmd.file, args, opts);
  return spawn([`"${cmd.file}"`, ...args.map(cmdArg)].join(' '), { ...opts, shell: shellExe() });
}

/** Stop claude and anything it started: on Windows `kill` would only reach the cmd.exe in front of it. */
function stopTree(child: ChildProcess): void {
  if (process.platform === 'win32' && child.pid) {
    spawn(systemExe('taskkill'), ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
  } else child.kill();
}

let cliCheck: { path: string; ok: Promise<boolean> } | undefined;

/** Is a working `claude` on PATH? Asked once per PATH, without ever blocking the panel's thread. */
export function hasClaudeCli(): Promise<boolean> {
  const key = process.env.PATH ?? '';
  if (!cliCheck || cliCheck.path !== key) cliCheck = { path: key, ok: probeCli() };
  return cliCheck.ok;
}

function probeCli(): Promise<boolean> {
  const cmd = claudeCommand();
  if (!cmd) return Promise.resolve(false);
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawnClaude(cmd, ['--version'], { stdio: 'ignore', windowsHide: true, env: { ...process.env, COWAIT_INTERNAL: '1' } });
    } catch {
      return resolve(false);
    }
    const timer = setTimeout(() => {
      stopTree(child);
      resolve(false);
    }, 10_000);
    child.on('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}

/** Why an AI deck could not be written, in a form the panel and `cowait learn` can explain. */
export class AiError extends Error {
  constructor(
    public kind: 'api' | 'cut' | 'refusal' | 'cli' | 'timeout',
    public detail = '',
  ) {
    super(detail ? `${kind}: ${detail}` : kind);
  }
}

/** The error as one or two sentences for the user. */
export function aiErrorText(e: unknown, lang: Lang): string {
  if (e instanceof AiError) {
    if (e.kind === 'api') return `${e.detail} · ${t(lang, 'ai_try_cli')}`;
    if (e.kind === 'cut') return t(lang, 'ai_cut');
    if (e.kind === 'refusal') return t(lang, 'ai_refusal');
    if (e.kind === 'timeout') return t(lang, 'ai_timeout');
    // Expired or missing sign-in: say what fixes it, not just what claude printed.
    if (/\/login|not logged in|log ?in again|sign ?in|oauth|invalid api key|authenticat/i.test(e.detail)) return `${e.detail} · ${t(lang, 'ai_login')}`;
    return e.detail || String(e.message);
  }
  const m = String((e as any)?.message ?? e);
  if (m === 'NO_PROVIDER') return t(lang, 'ln_no_provider');
  if (m === 'NO_CHANGES') return t(lang, 'ln_no_changes');
  return m;
}

/** Credentials Claude Code itself reads: an API key (x-api-key) or a gateway's token (Bearer). */
const apiKey = () => process.env.ANTHROPIC_API_KEY || '';
const authToken = () => process.env.ANTHROPIC_AUTH_TOKEN || '';

/** The host AI decks go to when it is not Anthropic's own (a gateway or relay in ANTHROPIC_BASE_URL). */
export function apiHost(): string | null {
  const base = process.env.ANTHROPIC_BASE_URL;
  if (!base) return null;
  try {
    return new URL(base).host;
  } catch {
    return base;
  }
}

export async function detectProvider(cfg: Config): Promise<Provider | null> {
  if (cfg.llm === 'off') return null;
  if ((cfg.llm === 'auto' && apiKey()) || (cfg.llm === 'anthropic' && (apiKey() || authToken()))) return 'anthropic';
  if ((cfg.llm === 'auto' || cfg.llm === 'claude-cli') && (await hasClaudeCli())) return 'claude-cli';
  // A gateway token alone: the signed-in CLI above already goes through that gateway, so it comes first.
  if (cfg.llm === 'auto' && authToken()) return 'anthropic';
  return null;
}

/** The model to ask for: the configured one, or what Claude Code maps "haiku" to on this machine. */
function apiModel(cfg: Config): string {
  const mapped = process.env.ANTHROPIC_DEFAULT_HAIKU_MODEL;
  return cfg.model === DEFAULT_CONFIG.model && mapped ? mapped : cfg.model;
}

/** Which way a deck is being written, for the panel: an API key costs money, `claude -p` uses the subscription. */
export function providerLabel(p: Provider, cfg: Config): string {
  return p === 'anthropic' ? `API · ${apiModel(cfg)}` : `claude -p · ${/^[\w.-]+$/.test(cfg.cliModel) ? cfg.cliModel : 'haiku'}`;
}

/** Claude 5 models and later take an effort level; older ones (and other vendors' models behind a gateway) may reject it. */
function takesEffort(model: string): boolean {
  const m = /^claude-(?:[a-z]+-)?(\d+)/.exec(model);
  return !!m && Number(m[1]) >= 5;
}

function apiRequest(prompt: string, cfg: Config): object {
  const model = apiModel(cfg);
  // Thinking tokens count against max_tokens: 16000 leaves room for 30 cards in Chinese plus some
  // thinking, and low effort keeps the thinking short (flashcards need little of it).
  return {
    model,
    max_tokens: 16000,
    ...(takesEffort(model) ? { output_config: { effort: 'low' } } : {}),
    messages: [{ role: 'user', content: prompt }],
  };
}

/** What the model said, and whether it stopped at max_tokens (cut off partway). */
export interface Reply {
  text: string;
  cut: boolean;
}

async function viaApi(prompt: string, cfg: Config, timeoutMs = 120_000): Promise<Reply> {
  // The same endpoint and credentials Claude Code uses: a gateway or relay in ANTHROPIC_BASE_URL
  // must get the request (and its key), not api.anthropic.com.
  const base = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '');
  const headers: Record<string, string> = { 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
  if (apiKey()) headers['x-api-key'] = apiKey();
  if (authToken()) headers.authorization = `Bearer ${authToken()}`;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  timer.unref?.();
  try {
    let res: Response;
    try {
      res = await fetch(`${base}/v1/messages`, {
        method: 'POST',
        headers,
        body: JSON.stringify(apiRequest(prompt, cfg)),
        // A redirect would carry x-api-key to another host (fetch keeps it): refuse instead.
        redirect: 'error',
        signal: ac.signal,
      });
    } catch (e: any) {
      if (ac.signal.aborted || e?.name === 'AbortError') throw new AiError('timeout');
      // Behind a proxy or firewall Node's fetch fails here, while the claude CLI may get through.
      throw new AiError('api', `${apiHost() ?? 'api.anthropic.com'}: ${String(e?.cause?.code ?? e?.cause?.message ?? e?.message ?? e)}`);
    }
    if (!res.ok) {
      const body = await res.text();
      let why = body;
      try {
        why = JSON.parse(body)?.error?.message ?? body;
      } catch {
        /* not JSON */
      }
      throw new AiError('api', `API ${res.status}: ${why.slice(0, 160)}`);
    }
    const json: any = await res.json();
    if (json.stop_reason === 'refusal') throw new AiError('refusal');
    const text = (json.content ?? [])
      .filter((b: any) => b.type === 'text')
      .map((b: any) => b.text)
      .join('');
    return { text, cut: json.stop_reason === 'max_tokens' };
  } catch (e: any) {
    if (e instanceof AiError) throw e;
    if (ac.signal.aborted || e?.name === 'AbortError') throw new AiError('timeout');
    throw new AiError('api', `${apiHost() ?? 'api.anthropic.com'}: ${String(e?.cause?.code ?? e?.cause?.message ?? e?.message ?? e)}`);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Settings for our own `claude -p`: none of the user's hooks run for a flashcard request, and no
 * auto-memory (Claude Code would make a memory folder under ~/.claude/projects for each temp folder).
 */
const CLI_SETTINGS = JSON.stringify({ disableAllHooks: true, autoMemoryEnabled: false });

/** Why `claude -p` failed: what it said on stderr, else the end of what it printed, else its exit code. */
export function cliFailure(stderr: string, stdout: string, code: number | null): string {
  const said = stderr.trim() || stdout.trim().split(/\r?\n/).slice(-3).join(' ').trim();
  return said ? said.slice(-300) : `claude exited with code ${code}`;
}

function viaCli(prompt: string, cfg: Config, timeoutMs: number): Promise<string> {
  const cmd = claudeCommand();
  if (!cmd) return Promise.reject(new AiError('cli', 'claude is not on PATH'));
  // A fresh folder only this user can open (mkdtemp makes it 0700), so no one else's
  // .claude/settings.json or .mcp.json can be waiting in it, as they could in a shared /tmp.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cowait-cards-'));
  const settings = path.join(dir, 'cowait-settings.json');
  fs.writeFileSync(settings, CLI_SETTINGS);
  const model = /^[\w.-]+$/.test(cfg.cliModel) ? cfg.cliModel : 'haiku';
  // One text answer and nothing else: no built-in tools, no MCP servers, only the user's own
  // settings (for sign-in) with hooks off, and no session left behind. The prompt goes over stdin,
  // so the command line only holds these fixed words and our own file (relative, through cmd.exe,
  // where a % in the temp path could be read as a variable).
  const args = ['-p', '--model', model, '--output-format', 'text', '--tools', '', '--strict-mcp-config', '--setting-sources', 'user', '--settings', cmd.shell && settings.includes('%') ? path.basename(settings) : settings, '--no-session-persistence'];
  const cleanup = () => {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* the OS cleans its temp folder */
    }
  };
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawnClaude(cmd, args, { cwd: dir, env: { ...process.env, COWAIT_INTERNAL: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }, windowsHide: true });
    } catch (e: any) {
      cleanup();
      return reject(new AiError('cli', String(e?.message ?? e)));
    }
    let out = '';
    let err = '';
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      stopTree(child);
      finish(() => reject(new AiError('timeout')));
    }, timeoutMs);
    // Decode as one stream: a character split between two pipe reads must not turn into U+FFFD.
    child.stdout!.setEncoding('utf8');
    child.stderr!.setEncoding('utf8');
    child.stdout!.on('data', (d: string) => (out += d));
    child.stderr!.on('data', (d: string) => (err += d));
    child.stdin!.on('error', () => undefined);
    child.on('error', (e) => {
      cleanup();
      finish(() => reject(new AiError('cli', String(e?.message ?? e))));
    });
    child.on('close', (code) => {
      cleanup();
      finish(() => (code === 0 ? resolve(out) : reject(new AiError('cli', cliFailure(err, out, code)))));
    });
    child.stdin!.end(prompt);
  });
}

export async function complete(prompt: string, cfg: Config, opts: { timeoutMs?: number } = {}): Promise<Reply> {
  const p = await detectProvider(cfg);
  if (!p) throw new Error('NO_PROVIDER');
  return p === 'anthropic' ? viaApi(prompt, cfg, opts.timeoutMs ?? 120_000) : { text: await viaCli(prompt, cfg, opts.timeoutMs ?? 180_000), cut: false };
}
