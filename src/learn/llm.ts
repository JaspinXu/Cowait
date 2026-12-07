/**
 * Where AI-written flashcards come from:
 *   - ANTHROPIC_API_KEY set  → Messages API with a small, cheap model.
 *   - otherwise `claude` CLI → `claude -p` in print mode, using the account you are already signed in with.
 * Our own `claude -p` call runs with COWAIT_INTERNAL=1 so the Cowait hook ignores it.
 */
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import { DEFAULT_CONFIG, type Config } from '../config.js';
import { t, type Lang } from '../i18n.js';

export type Provider = 'anthropic' | 'claude-cli';

let cliAvailable: boolean | undefined;

export function hasClaudeCli(): boolean {
  if (cliAvailable === undefined) {
    // On Windows `claude` is a .cmd shim, which needs a shell; pass one command string, not an args array.
    const r =
      process.platform === 'win32'
        ? spawnSync('claude --version', { shell: true, timeout: 10000, stdio: 'ignore', windowsHide: true })
        : spawnSync('claude', ['--version'], { timeout: 10000, stdio: 'ignore' });
    cliAvailable = r.status === 0;
  }
  return cliAvailable;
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

export function detectProvider(cfg: Config): Provider | null {
  if (cfg.llm === 'off') return null;
  if ((cfg.llm === 'auto' && apiKey()) || (cfg.llm === 'anthropic' && (apiKey() || authToken()))) return 'anthropic';
  if ((cfg.llm === 'auto' || cfg.llm === 'claude-cli') && hasClaudeCli()) return 'claude-cli';
  // A gateway token alone: the signed-in CLI above already goes through that gateway, so it comes first.
  if (cfg.llm === 'auto' && authToken()) return 'anthropic';
  return null;
}

/** The model to ask for: the configured one, or what Claude Code maps "haiku" to on this machine. */
function apiModel(cfg: Config): string {
  const mapped = process.env.ANTHROPIC_DEFAULT_HAIKU_MODEL;
  return cfg.model === DEFAULT_CONFIG.model && mapped ? mapped : cfg.model;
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

async function viaApi(prompt: string, cfg: Config): Promise<Reply> {
  // The same endpoint and credentials Claude Code uses: a gateway or relay in ANTHROPIC_BASE_URL
  // must get the request (and its key), not api.anthropic.com.
  const base = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '');
  const headers: Record<string, string> = { 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
  if (apiKey()) headers['x-api-key'] = apiKey();
  if (authToken()) headers.authorization = `Bearer ${authToken()}`;
  let res: Response;
  try {
    res = await fetch(`${base}/v1/messages`, {
      method: 'POST',
      headers,
      body: JSON.stringify(apiRequest(prompt, cfg)),
    });
  } catch (e: any) {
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
}

function viaCli(prompt: string, cfg: Config): Promise<string> {
  return new Promise((resolve, reject) => {
    const model = /^[\w.-]+$/.test(cfg.cliModel) ? cfg.cliModel : 'haiku';
    const args = ['-p', '--model', model, '--output-format', 'text'];
    const opts = { cwd: os.tmpdir(), env: { ...process.env, COWAIT_INTERNAL: '1' }, windowsHide: true };
    // The prompt goes over stdin, so the command line only ever holds these fixed, validated words.
    const child = process.platform === 'win32' ? spawn(['claude', ...args].join(' '), { ...opts, shell: true }) : spawn('claude', args, opts);
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('claude -p timed out'));
    }, 180_000);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(err.trim().slice(0, 200) || `claude exited with code ${code}`));
    });
    child.stdin.end(prompt);
  });
}

export async function complete(prompt: string, cfg: Config): Promise<Reply> {
  const p = detectProvider(cfg);
  if (!p) throw new Error('NO_PROVIDER');
  return p === 'anthropic' ? viaApi(prompt, cfg) : { text: await viaCli(prompt, cfg), cut: false };
}
