/**
 * The event log is the contract between the hook (writer, runs inside Claude Code)
 * and the panel (reader). Keep this file dependency-free: the hook imports it and
 * must start fast.
 */
import { isTestCommand, testOutcome, type TestResult } from './testdetect.js';

export interface Hunk {
  old: string;
  new: string;
}

export interface PatchHunk {
  oldStart: number;
  newStart: number;
  lines: string[];
}

export interface EditInfo {
  file: string;
  kind: 'edit' | 'write' | 'multiedit' | 'notebook';
  /** Raw before/after text (Edit / MultiEdit / new files). */
  hunks?: Hunk[];
  /** Real unified-diff hunks with line numbers, when Claude Code provides them. */
  patch?: PatchHunk[];
  created?: boolean;
}

/** A shell command (Bash or PowerShell tool): was it a test run, and how did it go. */
export interface BashInfo {
  /** Logs from 1.1 and older (and the demo's made-up data). The hook no longer keeps command lines: they can hold tokens. */
  cmd?: string;
  test: boolean;
  result: TestResult;
}

export type IEvent =
  /** `p`: the first line of your message, shortened: the turn's title in the review tab. Stays local. */
  | { t: number; k: 'prompt'; sid: string; cwd: string; p?: string }
  | { t: number; k: 'tool'; sid: string; cwd: string; tool: string; edit?: EditInfo; bash?: BashInfo }
  /**
   * `err`: the turn ended on an API error (StopFailure): its type, e.g. rate_limit. `why`: the error
   * line Claude Code showed, e.g. "API Error: Rate limit reached" (an error string, not Claude's words).
   */
  | { t: number; k: 'stop'; sid: string; cwd: string; err?: string; why?: string }
  /** `nt`: Claude Code's notification_type (missing from older versions). */
  | { t: number; k: 'notify'; sid: string; cwd: string; msg: string; nt?: string }
  | { t: number; k: 'end'; sid: string }
  | { t: number; k: 'delivered'; sid: string; ids: string[] };

const MAX_TEXT = 4000;
const MAX_PATCH_LINES = 240;

/**
 * An escape sequence: CSI (`ESC [ … final`), a string command (OSC, DCS, PM, APC, SOS: `ESC ]`… up
 * to BEL or `ESC \`, never past a line end), or a short escape. OSC 52 sets the clipboard, OSC 8
 * hides a link, CSI moves the cursor or clears the screen.
 */
const ESC_SEQ = /\x1b(?:\[[0-?]*[ -/]*[@-~]?|[\]PX^_][^\x07\x1b\n]*(?:\x07|\x1b\\)?|[ -/]*[0-~]?)/g;
/** C0 controls but tab and newline, DEL, and C1 (0x80–0x9f, which some terminals read as ESC sequences). */
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/**
 * Text from Claude or from files, made safe to store and draw in a terminal: escape sequences
 * become a visible ␛ (so a reviewer sees something was there) and other control characters go.
 * Tabs stay. Newlines stay in `multiline` text (CRLF becomes LF), else they become spaces.
 */
export function safeText(s: string, multiline = false): string {
  const out = s.replace(ESC_SEQ, '␛');
  return (multiline ? out.replace(/\r\n?/g, '\n') : out.replace(/\r?\n/g, ' ')).replace(CONTROLS, '');
}

function clip(s: unknown, max = MAX_TEXT): string {
  const str = typeof s === 'string' ? s : '';
  return str.length > max ? str.slice(0, max) + '\n…' : str;
}

/** A clipped, safe multi-line text (file content, an edit's old or new string). */
const body = (s: unknown, max = MAX_TEXT) => safeText(clip(s, max), true);

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

const TITLE_MAX = 60;

/** A short, single-line title for a turn: the first non-empty line of the prompt. */
export function promptTitle(prompt: unknown): string | undefined {
  const line = str(prompt)
    .split(/\r?\n/)
    .map((x) => safeText(x).replace(/\s+/g, ' ').trim())
    .find(Boolean);
  if (!line) return undefined;
  const chars = Array.from(line);
  return chars.length > TITLE_MAX ? chars.slice(0, TITLE_MAX - 1).join('') + '…' : line;
}

function readPatch(resp: any): PatchHunk[] | undefined {
  const sp = resp?.structuredPatch;
  if (!Array.isArray(sp) || sp.length === 0) return undefined;
  const out: PatchHunk[] = [];
  let budget = MAX_PATCH_LINES;
  for (const h of sp) {
    if (!h || !Array.isArray(h.lines) || budget <= 0) continue;
    const lines = (h.lines as unknown[]).filter((l): l is string => typeof l === 'string').slice(0, budget);
    budget -= lines.length;
    out.push({ oldStart: Number(h.oldStart) || 1, newStart: Number(h.newStart) || 1, lines: lines.map((l) => safeText(clip(l, 400))) });
  }
  return out.length ? out : undefined;
}

function editInfo(tool: string, input: any, resp: any): EditInfo | undefined {
  const file = safeText(str(input?.file_path) || str(input?.notebook_path) || str(resp?.filePath));
  if (!file) return undefined;
  const patch = readPatch(resp);
  switch (tool) {
    case 'Edit':
      return { file, kind: 'edit', patch, hunks: patch ? undefined : [{ old: body(input?.old_string), new: body(input?.new_string) }] };
    case 'MultiEdit': {
      const edits = Array.isArray(input?.edits) ? input.edits : [];
      return {
        file,
        kind: 'multiedit',
        patch,
        hunks: patch ? undefined : edits.slice(0, 12).map((e: any) => ({ old: body(e?.old_string, 1500), new: body(e?.new_string, 1500) })),
      };
    }
    case 'Write': {
      const created = resp?.type === 'create';
      if (patch && !created) return { file, kind: 'write', patch };
      return { file, kind: 'write', created, hunks: [{ old: '', new: body(input?.content) }] };
    }
    case 'NotebookEdit':
      return { file, kind: 'notebook', hunks: [{ old: '', new: body(input?.new_source) }] };
    default:
      return undefined;
  }
}

function bashInfo(input: any, resp: any): BashInfo | undefined {
  const cmd = str(input?.command);
  if (!cmd) return undefined;
  const test = isTestCommand(cmd);
  let result: TestResult = 'unknown';
  if (test && !resp?.interrupted) {
    const out = typeof resp === 'string' ? resp : `${str(resp?.stdout)}\n${str(resp?.stderr)}\n${str(resp?.output)}`;
    result = testOutcome(out);
  }
  return { test, result };
}

/**
 * Notification types that mean Claude is stuck until you act: a permission prompt, an MCP form or
 * URL, a background agent asking, a usage-limit wait that needs Enter, or idle after an unfinished
 * turn. The rest are news (an answer was sent, Claude resumed by itself, a mod's message, sign-in).
 * Older Claude Code sent no type: those still count.
 */
const ASKS = new Set(['permission_prompt', 'idle_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input', 'quota_auto_resume_stale']);

export function asksForYou(type: string | undefined): boolean {
  return !type || ASKS.has(type);
}

/** Claude's shell tools: Bash, and PowerShell on Windows (the only one when Git Bash is missing). Same input and output fields. */
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);

/** Turn a Claude Code hook payload into a compact log event (or null to ignore it). */
export function toEvent(p: any, now: number, opts: { titles?: boolean } = {}): IEvent | null {
  if (!p || typeof p !== 'object') return null;
  const sid = str(p.session_id) || 'unknown';
  const cwd = safeText(str(p.cwd));
  switch (p.hook_event_name) {
    case 'UserPromptSubmit': {
      const ev: IEvent = { t: now, k: 'prompt', sid, cwd };
      const title = opts.titles === false ? undefined : promptTitle(p.prompt);
      if (title) ev.p = title;
      return ev;
    }
    case 'PostToolUse': {
      const tool = safeText(str(p.tool_name)) || 'tool';
      const ev: IEvent = { t: now, k: 'tool', sid, cwd, tool };
      const edit = editInfo(tool, p.tool_input, p.tool_response);
      if (edit) ev.edit = edit;
      if (SHELL_TOOLS.has(tool)) {
        const bash = bashInfo(p.tool_input, p.tool_response);
        if (bash) ev.bash = bash;
      }
      return ev;
    }
    case 'Stop':
      return { t: now, k: 'stop', sid, cwd };
    case 'StopFailure': {
      const err = str(p.error);
      const ev: IEvent = { t: now, k: 'stop', sid, cwd, err: /^[a-z_]{1,40}$/.test(err) ? err : 'unknown' };
      // For StopFailure this is the API error string itself, not Claude's words.
      const why = str(p.last_assistant_message)
        .split(/\r?\n/)
        .map((x) => safeText(x).trim())
        .find(Boolean);
      if (why) ev.why = Array.from(why).slice(0, 120).join('');
      return ev;
    }
    case 'Notification': {
      const ev: IEvent = { t: now, k: 'notify', sid, cwd, msg: safeText(clip(p.message, 200)) };
      const nt = str(p.notification_type);
      if (nt) ev.nt = nt.slice(0, 40);
      return ev;
    }
    case 'SessionEnd':
      return { t: now, k: 'end', sid };
    default:
      return null;
  }
}
