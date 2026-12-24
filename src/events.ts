/**
 * The event log is the contract between the hook (writer, runs inside Claude Code)
 * and the panel (reader). Keep this file dependency-free: the hook imports it and
 * must start fast.
 */
import { isTestCommand, onlyTests, testOutcome, type TestResult } from './testdetect.js';
import type { AgentId, Payload } from './agents.js';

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
  /** `shell`: a file a Bash or PowerShell command changed, compared with the last commit (see shelledits.ts). */
  kind: 'edit' | 'write' | 'multiedit' | 'notebook' | 'shell';
  /** Raw before/after text (Edit / MultiEdit / new files). */
  hunks?: Hunk[];
  /** Real unified-diff hunks with line numbers, when Claude Code provides them. */
  patch?: PatchHunk[];
  created?: boolean;
  /**
   * Lines of the change left out because it was too large to log (the patch past its line limit, a
   * MultiEdit's later edits, the end of a long text). The panel says so and counts them.
   */
  clip?: { add: number; del: number };
  /** Shown without its text (only a command's changes): a binary file, or a new file too large to log. */
  noText?: 'binary' | 'large';
  /**
   * A command's change only: when the file was last modified. Not after the time an Edit or Write of
   * the same file was logged means the command did not touch it (it was only near the command's start).
   */
  mtime?: number;
  /**
   * A command's change only: the committed version it is compared with (git's id for its contents).
   * Left out for a new file. Two changes with the same one overlap: the later holds the earlier.
   */
  base?: string;
}

/** A shell command (Bash or PowerShell tool): was it a test run, and how did it go. */
export interface BashInfo {
  /** Logs from 1.1 and older (and the demo's made-up data). The hook no longer keeps command lines: they can hold tokens. */
  cmd?: string;
  test: boolean;
  result: TestResult;
}

/** `a`: which coding agent it came from (left out for Claude Code, and in logs from 1.4 and older). */
export type IEvent = { a?: AgentId } & (
  /** `p`: the first line of your message, shortened: the turn's title in the review tab. Stays local. */
  | { t: number; k: 'prompt'; sid: string; cwd: string; p?: string; sys?: boolean }
  /** `edits`: the files one call changed: a shell command (Bash, PowerShell), or a patch over several files. */
  | { t: number; k: 'tool'; sid: string; cwd: string; tool: string; edit?: EditInfo; edits?: EditInfo[]; bash?: BashInfo }
  /**
   * `err`: the turn ended on an API error (StopFailure): its type, e.g. rate_limit. `why`: the error
   * line Claude Code showed, e.g. "API Error: Rate limit reached" (an error string, not Claude's words).
   */
  | { t: number; k: 'stop'; sid: string; cwd: string; err?: string; why?: string }
  /** `nt`: Claude Code's notification_type (missing from older versions). */
  | { t: number; k: 'notify'; sid: string; cwd: string; msg: string; nt?: string }
  | { t: number; k: 'end'; sid: string }
  | { t: number; k: 'delivered'; sid: string; ids: string[] }
);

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
/** Bidi embeddings, overrides and isolates (Trojan Source), and Unicode line/paragraph separators. */
const BIDI = /[\u202a-\u202e\u2066-\u2069\u2028\u2029]/g;

/**
 * Text from Claude or from files, made safe to store and draw in a terminal: escape sequences
 * become a visible ␛ (so a reviewer sees something was there) and other control characters go.
 * Tabs stay. Newlines stay in `multiline` text (CRLF becomes LF), else they become spaces. Bidi
 * overrides become a visible ⁇, so a line on screen reads the way the code runs.
 */
export function safeText(s: string, multiline = false): string {
  const out = s.replace(ESC_SEQ, '␛');
  return (multiline ? out.replace(/\r\n?/g, '\n') : out.replace(/\r?\n/g, ' ')).replace(CONTROLS, '').replace(BIDI, '⁇');
}

function clip(s: unknown, max = MAX_TEXT): string {
  const str = typeof s === 'string' ? s : '';
  return str.length > max ? str.slice(0, max) + '\n…' : str;
}

const lineCount = (s: string) => (s ? s.split('\n').length : 0);

/**
 * File content or an edit's old or new string, made safe and cut to `max` characters at a line end;
 * `cut`: how many of its lines were left out.
 */
function body(s: unknown, max = MAX_TEXT): { text: string; cut: number } {
  const full = str(s);
  if (full.length <= max) return { text: safeText(full, true), cut: 0 };
  const end = full.lastIndexOf('\n', max);
  const kept = end > 0 ? full.slice(0, end) : full.slice(0, max) + '…';
  return { text: safeText(kept, true), cut: lineCount(full) - lineCount(kept) };
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

const TITLE_MAX = 60;

/** Wrappers Claude Code puts around the messages it delivers itself, rather than ones the user typed. */
const MACHINE = /^\s*<(agent-message|task-notification|cross-session-message|teammate-message)[\s>]/;

/** Did Claude Code send this "prompt" itself (a subagent's report, a background task finishing)? */
export function machinePrompt(prompt: unknown): boolean {
  return MACHINE.test(str(prompt));
}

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

type Cut = { add: number; del: number };

/** Claude Code's patch, up to MAX_PATCH_LINES lines; the added and removed lines past that go into `cut`. */
export function readPatch(resp: any, cut: Cut): PatchHunk[] | undefined {
  const sp = resp?.structuredPatch;
  if (!Array.isArray(sp) || sp.length === 0) return undefined;
  const out: PatchHunk[] = [];
  let budget = MAX_PATCH_LINES;
  for (const h of sp) {
    if (!h || !Array.isArray(h.lines)) continue;
    const all = (h.lines as unknown[]).filter((l): l is string => typeof l === 'string');
    const lines = all.slice(0, Math.max(0, budget));
    budget -= lines.length;
    for (const l of all.slice(lines.length)) {
      if (l[0] === '+') cut.add++;
      else if (l[0] === '-') cut.del++;
    }
    if (lines.length) out.push({ oldStart: Number(h.oldStart) || 1, newStart: Number(h.newStart) || 1, lines: lines.map((l) => safeText(clip(l, 400))) });
  }
  return out.length ? out : undefined;
}

/** A before/after pair, cut like `body`; lines left out of each side go into `cut`. */
function hunk(old: unknown, next: unknown, cut: Cut, max = MAX_TEXT): Hunk {
  const o = body(old, max);
  const n = body(next, max);
  cut.del += o.cut;
  cut.add += n.cut;
  return { old: o.text, new: n.text };
}

function editInfo(tool: string, input: any, resp: any): EditInfo | undefined {
  const file = safeText(str(input?.file_path) || str(input?.notebook_path) || str(resp?.filePath));
  if (!file) return undefined;
  const cut: Cut = { add: 0, del: 0 };
  const patch = readPatch(resp, cut);
  let info: EditInfo;
  switch (tool) {
    case 'Edit':
      info = { file, kind: 'edit', patch, hunks: patch ? undefined : [hunk(input?.old_string, input?.new_string, cut)] };
      break;
    case 'MultiEdit': {
      const edits: any[] = Array.isArray(input?.edits) ? input.edits : [];
      if (!patch)
        for (const e of edits.slice(12)) {
          // Not diffed here (the hook has no diff library): every line counts, an upper bound.
          cut.del += lineCount(str(e?.old_string));
          cut.add += lineCount(str(e?.new_string));
        }
      info = { file, kind: 'multiedit', patch, hunks: patch ? undefined : edits.slice(0, 12).map((e) => hunk(e?.old_string, e?.new_string, cut, 1500)) };
      break;
    }
    case 'Write': {
      const created = resp?.type === 'create';
      if (patch && !created) info = { file, kind: 'write', patch };
      else {
        cut.add = cut.del = 0; // the patch is not used
        info = { file, kind: 'write', created, hunks: [hunk('', input?.content, cut)] };
      }
      break;
    }
    case 'NotebookEdit':
      cut.add = cut.del = 0;
      info = { file, kind: 'notebook', hunks: [hunk('', input?.new_source, cut)] };
      break;
    default:
      return undefined;
  }
  if (cut.add || cut.del) info.clip = cut;
  return info;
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
export const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);

/** Turn a hook payload in Claude Code's shape (see agents.ts) into a compact log event, or null to ignore it. */
export function toEvent(p: Payload | any, now: number, opts: { titles?: boolean } = {}): IEvent | null {
  if (!p || typeof p !== 'object') return null;
  const sid = str(p.session_id) || 'unknown';
  const cwd = safeText(str(p.cwd));
  switch (p.hook_event_name) {
    case 'UserPromptSubmit': {
      // Claude Code also sends its own messages this way (a subagent reporting back, a finished
      // background task): logged without any of their text, so they don't start a turn of their own.
      if (machinePrompt(p.prompt)) return { t: now, k: 'prompt', sid, cwd, sys: true };
      const ev: IEvent = { t: now, k: 'prompt', sid, cwd };
      const title = opts.titles === false ? undefined : promptTitle(p.prompt);
      if (title) ev.p = title;
      return ev;
    }
    case 'PostToolUse': {
      const tool = safeText(str(p.tool_name)) || 'tool';
      const ev: IEvent = { t: now, k: 'tool', sid, cwd, tool };
      // Another agent's call, already split into the files it changed.
      const parts: EditInfo[] = Array.isArray(p.edits)
        ? p.edits.map((e: any) => editInfo(str(e?.tool_name), e?.tool_input, e?.tool_response)).filter((e: EditInfo | undefined) => e !== undefined)
        : [];
      const edit = parts.length === 1 ? parts[0] : editInfo(tool, p.tool_input, p.tool_response);
      if (parts.length > 1) ev.edits = parts;
      else if (edit) ev.edit = edit;
      if (SHELL_TOOLS.has(tool)) {
        const bash = bashInfo(p.tool_input, p.tool_response);
        if (bash) ev.bash = bash;
      }
      return ev;
    }
    // The tool failed. An edit that failed changed nothing; a command may have changed files before
    // it did (the hook looks), and failing tests come this way: they exit with 1.
    case 'PostToolUseFailure': {
      const tool = safeText(str(p.tool_name)) || 'tool';
      const ev: IEvent = { t: now, k: 'tool', sid, cwd, tool };
      const bash = SHELL_TOOLS.has(tool) ? bashInfo(p.tool_input, { output: str(p.error), interrupted: p.is_interrupt === true }) : undefined;
      if (bash) ev.bash = bash;
      // Tests that never got to a summary (a file that does not parse), or passed below the coverage asked for.
      if (bash?.test && !p.is_interrupt && /^Exit code [1-9]/.test(str(p.error)) && !/^Command timed out/m.test(str(p.error)) && onlyTests(str(p.tool_input?.command))) bash.result = 'fail';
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
