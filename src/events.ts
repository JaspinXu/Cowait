/**
 * The event log is the contract between the hook (writer, runs inside Claude Code)
 * and the panel (reader). Keep this file dependency-free: the hook imports it and
 * must start fast.
 */
import { createHash } from 'node:crypto';
import { isTestCommand, onlyTests, testOutcome, type TestResult } from './testdetect.js';
import type { AgentId, Payload } from './agents.js';

/*
 * What is shown is not enough to write to a file by: long lines are cut, control characters are gone.
 * So a change that can be taken back (`exact`, undo.ts) also says, in digests, what it left to the letter.
 */

export interface Hunk {
  old: string;
  new: string;
  /** Both sides are whole and as they were, and `sum` says where: the change can be taken back. */
  exact?: true;
  /** The lines of the file that hold `new`, all of them, as the edit left them, and the first one's number (see pinDown). */
  sum?: string;
  at?: number;
  /** Both sides are whole lines (Codex's patches), not any piece of text. */
  full?: true;
  yours?: true;
  out?: true;
}

export interface PatchHunk {
  oldStart: number;
  newStart: number;
  lines: string[];
  /** The hunk is whole and every line it removed is known as it was: it can be taken back. */
  exact?: true;
  /** The lines it left, when `lines` does not show them to the letter. */
  sum?: string;
  /** Those lines as the file has them, when it has tabs that `lines` does not show: an edit's are spaces there, and a long line is cut. */
  tabs?: string;
  /** Removed lines that `lines` shows differently (tabs, a long line cut), as they were: index in `lines` → text. */
  raw?: Record<number, string>;
  /** Changed lines too long to be sure they are shown whole: index in `lines` → what stands for all of it (see lineKey). */
  ids?: Record<number, string>;
  /** In how many of those more changed than is shown. The panel says so, as it does of `clip`. */
  long?: number;
  /** Read already, in what an earlier command left of the file (see addPart in reducer.ts). */
  seen?: true;
  /** It took out a line of yours that was never committed: a later command's change does not tell of it (see standIn). */
  yours?: true;
  /** What it added is not in the file's difference from the last commit any more, as of the last command. */
  out?: true;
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
   * Digests of all of the file's text (see plain): as the change found it, and as it left it. When one's
   * `from` is another's `left`, nobody wrote to the file in between. A command's change is from the last
   * commit on, whatever the file held when the command started.
   */
  from?: string;
  left?: string;
  /**
   * Lines of the change left out because it was too large to log (the patch past its line limit, a
   * MultiEdit's later edits, the end of a long text). The panel says so and counts them.
   */
  clip?: { add: number; del: number };
  /** Shown without its text (only a command's changes): a binary file, a new file too large to log, or `rest`. */
  noText?: 'binary' | 'large' | 'rest';
  /** Not one file: those a command changed past the number that get a card each. How many, and the first of their names. */
  rest?: { n: number; files: string[] };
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
  /** The command committed it as well: `base` is from the commit before. */
  committed?: true;
  /** You have read all of it, and decided on the card (see applyVerdict). */
  seen?: true;
  /**
   * `now`: the hash of the whole file this change left, byte for byte; left out when someone had written to
   * it again by the time the hook looked. `was`: when the change is more than fits here, or not known to the
   * letter, the copy of the file from before that the hook kept (in `<data>/before`). A command's change has
   * no copy: the last commit is one.
   */
  whole?: { was?: string; now: string };
  /** The file's name has characters that are not safe to show, so `file` is not it: nothing is written there. */
  odd?: true;
}

/** All of the change is in the log, to the letter: it can be taken back from that alone (undo.ts). */
export const isExact = (e: EditInfo): boolean => !e.clip && !e.noText && !!(e.patch ?? e.hunks)?.every((h) => h.exact);

/** The changes of an edit, whichever way it has them. */
export const hunksOf = (e: EditInfo): (PatchHunk | Hunk)[] => e.patch ?? e.hunks ?? [];

/**
 * A file git does not know, after a command: what it held before, or whether it was there at all, nothing
 * says. So such a change is shown, and never taken back here: it could be your own file that goes.
 */
export const isUntold = (e: EditInfo): boolean => e.kind === 'shell' && !e.base;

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

/** How much of one change is shown: past that, the card says how many lines it leaves out. */
const MAX_TEXT = 24_000;
const MAX_PATCH_LINES = 800;
/** A changed line longer than this is shown in part: what changed in it, and this much on both sides. */
const LONG_LINE = 400;
const BESIDE = 100;
/** Of a line that stayed, for orientation: a paragraph of a text is one line. */
const STAYED = 200;
/**
 * No more than this of what changed in one line; and of all of them in an edit together, on top of LONG_LINE each.
 * (In 235 long lines changed over the history of three projects, none changed over more than 3,500 characters.)
 */
const MAX_CHANGED = 4000;
const MAX_LONG = 64 * 1024;
/** Past this many pairs of lines, each is compared with the one in its place only, if there are as many of both. */
const MAX_LINE_PAIRS = 400;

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

/** A break at the end ends the last line; it does not start one more. */
const lineCount = (s: string) => (s ? s.split('\n').length - (s.endsWith('\n') ? 1 : 0) : 0);

/**
 * File content or an edit's old or new string, made safe and cut to `max` characters at a line end;
 * `cut`: how many of its lines were left out, 0 when that is only the rest of the last one.
 */
function body(s: unknown, max = MAX_TEXT): { text: string; cut?: number } {
  const full = str(s);
  if (full.length <= max) return { text: safeText(full, true) };
  const end = full.lastIndexOf('\n', max);
  const kept = end > 0 ? full.slice(0, end) : full.slice(0, max) + '…';
  const left = lineCount(full) - lineCount(kept);
  return { text: safeText(kept, true), cut: left || end <= 0 ? left : undefined };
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

type Cut = { add: number; del: number; /** Something was left out, if only the rest of a line. */ any?: boolean };

/** Enough of a hash to tell one text from another. */
export const digest = (s: string): string => createHash('sha1').update(s).digest('hex').slice(0, 16);

/** A file's text without what an edit does not show: the kind of line break and the byte order mark. */
export const plain = (s: string): string => s.replace(/^\ufeff/, '').replace(/\r\n/g, '\n');

/** Removed lines kept a second time, as they were, per edit: past this the change is shown but cannot be taken back. */
const MAX_RAW = 64 * 1024;

/** Leading tabs as two spaces each: Claude Code's patches show them that way, in place of what is in the file. */
export const untab = (s: string) => s.replace(/^\t+/, (tabs) => '  '.repeat(tabs.length));

/**
 * Notes on a hunk what it takes to put its removed lines back exactly. What is shown is not enough:
 * Claude Code turns leading tabs into spaces in its patches, and long lines are cut here. `before` is
 * the whole file before the edit (`originalFile`). A patch that is `asIs` (from git, or Gemini CLI)
 * has the lines themselves; Gemini CLI's may still pass over a change of white space, hence the check
 * of every line against `before` when there is one. Returns the room left of MAX_RAW.
 */
function keepExact(h: PatchHunk, given: string[], before: string[] | null, asIs: boolean, room: number): number {
  if ((!before && !asIs) || room < 0) return room;
  const raw: Record<number, string> = {};
  let no = h.oldStart;
  for (const [i, l] of given.entries()) {
    if (l[0] === '+' || l[0] === '\\') continue;
    const shown = l.slice(1);
    const was = before ? before[no - 1] : shown;
    // Not the line the patch speaks of, or a file in another encoding: better not taken back than put back wrong.
    if (was === undefined || (asIs ? was !== shown : untab(was) !== untab(shown)) || was.includes('\ufffd')) return room;
    if (l[0] === '-' && was !== h.lines[i].slice(1)) {
      room -= was.length;
      if (room < 0) return room;
      raw[i] = was;
    }
    no++;
  }
  // What it was and what it is, with the patch's own mark on a last line without a line break.
  const without = (tag: string) => given.flatMap((l, i) => (l[0] === tag || l[0] === '\\' ? [] : [l.slice(1) + (given[i + 1]?.[0] === '\\' ? '\0' : '')])).join('\n');
  if (without('+') === without('-')) return room; // only line endings changed, and those are not in a patch
  h.exact = true;
  if (Object.keys(raw).length) h.raw = raw;
  const stays = given.flatMap((l) => (l[0] === '-' || l[0] === '\\' ? [] : [untab(l.slice(1))]));
  if (given.some((l, i) => l[0] !== '-' && l[0] !== '\\' && l !== h.lines[i])) h.sum = digest(stays.join('\n'));
  return room;
}

export const linesOf = (text: string): string[] => plain(text).split('\n');

/** The lines a hunk leaves. */
export const newSide = (h: Pick<PatchHunk, 'lines'>): string[] => h.lines.filter((l) => l[0] !== '-' && l[0] !== '\\').map((l) => l.slice(1));

/** What tells these lines from the same ones with other indentation; nothing when none of them starts with a tab. */
export const tabsIn = (lines: string[]): string | undefined => (lines.some((l) => l[0] === '\t') ? digest(lines.join('\n')) : undefined);

/** A file's text (EditInfo.from and left). */
export const textDigest = (text: string): string => digest(plain(text));

/** The lines a file had before a patch of git's that left it as `now` (both as linesOf has them). In one go: there can be thousands of hunks. */
export function beforePatch(now: string[], hunks: Pick<PatchHunk, 'newStart' | 'lines'>[]): string[] {
  const out: string[] = [];
  let at = 0;
  const copyTo = (n: number) => {
    while (at < Math.min(n, now.length)) out.push(now[at++]);
  };
  let ends = 0; // the line break at the very end: the patch lost it (1), or added it (-1)
  for (const h of hunks) {
    const n = h.lines.filter((l) => l[0] !== '-' && l[0] !== '\\').length;
    copyTo(n ? h.newStart - 1 : h.newStart); // with none of the new lines, git counts the one before it
    h.lines.forEach((l, k) => {
      if (l[0] === '\\') ends += h.lines[k - 1]?.[0] === '+' ? 1 : h.lines[k - 1]?.[0] === '-' ? -1 : 0;
      else if (l[0] !== '+') out.push(plain(l.slice(1)));
    });
    at += n;
  }
  copyTo(now.length);
  return ends > 0 ? [...out, ''] : ends < 0 ? out.slice(0, -1) : out;
}

/**
 * What the tool says it left of the file it found as `was`. Null when it does not say. `whole`: with the line
 * break of a line whose text it deleted, which Claude Code takes along.
 */
export function leaves(tool: string, input: any, resp: any, was: string, whole = false): string | null {
  if (typeof resp?.newFile === 'string') return resp.newFile;
  if (tool === 'Write') return typeof input?.content === 'string' ? input.content : null;
  if (tool === 'NotebookEdit') return typeof resp?.updated_file === 'string' ? resp.updated_file : null;
  let text = was;
  for (const e of tool === 'MultiEdit' && Array.isArray(input?.edits) ? input.edits : [input]) {
    let old = resp?.oldString ?? e?.old_string;
    const next = resp?.newString ?? e?.new_string;
    if (typeof old !== 'string' || typeof next !== 'string' || !text.includes(old) || (!old && text)) return null;
    if (whole && !next && !old.endsWith('\n') && text.includes(`${old}\n`)) old += '\n';
    text = e?.replace_all ? text.split(old).join(next) : text.replace(old, () => next);
  }
  return text;
}

/** A line of a patch over a whole file: taken out ('-'), put in ('+') or left (' '). `bare`: no line break after it. */
interface Op {
  tag: string;
  text: string;
  bare?: boolean;
}

/**
 * The lines an edit left, as the file has them, and its patch. The tool says what it wrote, and the patch shows
 * it: the two have to lead to the same lines, or this is undefined. A patch can pass over white space: Claude
 * Code's shows a tab at the start of a line as two spaces, so one turned into the other is not in it, and in a
 * Makefile or in Python that is a change to see. A line that differs in nothing else is put into the patch.
 */
function leftBy(tool: string, input: any, resp: any): { after: string[]; patch: unknown[] } | undefined {
  if (typeof resp?.originalFile !== 'string' || !Array.isArray(resp.structuredPatch)) return undefined;
  const before = linesOf(resp.originalFile);
  const ops: Op[] = [];
  let i = 0;
  // One at a time: a large file has more lines than a call takes arguments.
  const copyTo = (n: number) => {
    while (i < n) ops.push({ tag: ' ', text: before[i++] });
  };
  let ends = 0; // the line break at the very end: added (1) or lost (-1)
  for (const h of resp.structuredPatch) {
    const lines: string[] = (Array.isArray(h?.lines) ? h.lines : []).filter((l: unknown) => typeof l === 'string').map(noBom);
    const was = lines.filter((l) => l[0] !== '+' && l[0] !== '\\').length;
    // A hunk with none of the old lines: as text (`asIs`), a patch counts the one before it.
    const at = Number(h?.oldStart) - (was || !resp.asIs ? 1 : 0);
    if (!(at >= i && at + was <= before.length)) return undefined;
    copyTo(at);
    lines.forEach((l, k) => {
      if (l[0] === '\\') {
        ends += lines[k - 1]?.[0] === '-' ? 1 : lines[k - 1]?.[0] === '+' ? -1 : 0;
        if (ops.length) ops[ops.length - 1].bare = true;
      } else if (l[0] === '+') ops.push({ tag: '+', text: l.slice(1) });
      else if (l[0] === '-') {
        ops.push({ tag: '-', text: l.slice(1) });
        i++;
      } else copyTo(i + 1);
    });
  }
  copyTo(before.length);
  /** The empty text after the last line break: not a line, and in no patch. */
  const end = before[before.length - 1] === '' && ops[ops.length - 1]?.tag === ' ' ? ops.pop() : undefined;
  const left = ops.filter((o) => o.tag !== '-');
  if (ends > 0 || (end && !(ends < 0))) left.push({ tag: ' ', text: '' });
  const alike = (a: string, b: string) => a === b || a.replace(/\s+/g, '') === b.replace(/\s+/g, '');
  for (const whole of [false, true]) {
    const said = leaves(tool, input, resp, resp.originalFile, whole);
    const after = said === null ? [] : linesOf(said);
    if (after.length !== left.length || !after.every((l, k) => (left[k].tag === '+' ? untab(l) === untab(left[k].text) : alike(l, left[k].text)))) continue;
    /** What the patch leaves out, by the line it speaks of. */
    const missed = new Map<Op, string>();
    after.forEach((l, k) => left[k].tag === ' ' && l !== left[k].text && missed.set(left[k], l));
    return { after, patch: missed.size ? patchOf(ops, missed, !!resp.asIs, !end) : resp.structuredPatch };
  }
  return undefined;
}

/** The patch these lines make, with three lines around each change. `now`: lines that are shown as left, and what they really are by now. */
function patchOf(ops: Op[], now: Map<Op, string>, asIs: boolean, bare: boolean): { oldStart: number; newStart: number; lines: string[] }[] {
  const all: Op[] = [];
  for (let k = 0; k < ops.length; ) {
    const from = k;
    while (k < ops.length && now.has(ops[k])) k++;
    const run = ops.slice(from, k);
    if (!run.length) all.push(ops[k++]);
    else for (const [tag, text] of [['-', (o: Op) => o.text], ['+', (o: Op) => now.get(o)!]] as const) all.push(...run.map((o) => ({ tag, text: text(o), bare: bare && o === ops[ops.length - 1] })));
  }
  const near = new Uint8Array(all.length);
  all.forEach((o, k) => o.tag !== ' ' && near.fill(1, Math.max(0, k - 3), k + 4));
  const out: { oldStart: number; newStart: number; lines: string[] }[] = [];
  let [was, is] = [0, 0];
  all.forEach((o, k) => {
    if (near[k]) {
      if (!near[k - 1]) out.push({ oldStart: was + 1, newStart: is + 1, lines: [] });
      out[out.length - 1].lines.push(o.tag + o.text, ...(o.bare ? ['\\ No newline at end of file'] : []));
    }
    if (o.tag !== '+') was++;
    if (o.tag !== '-') is++;
  });
  if (asIs)
    for (const h of out) {
      if (!h.lines.some((l) => l[0] === '-' || l[0] === ' ')) h.oldStart--;
      if (!h.lines.some((l) => l[0] === '+' || l[0] === ' ')) h.newStart--;
    }
  return out;
}

/** The one place in `text` where a pair's new side stands. Null when it has none, or several. */
function onlyPlace(text: string, h: Hunk): number | null {
  if (!h.new) return null;
  let found: number | null = null;
  for (let at = text.indexOf(h.new); at >= 0; at = text.indexOf(h.new, at + 1)) {
    const end = at + h.new.length;
    if (h.full && ((at > 0 && text[at - 1] !== '\n') || (end < text.length && text[end] !== '\n'))) continue;
    if (found !== null) return null;
    found = at;
  }
  return found;
}

/**
 * A before/after pair has no line numbers, and its text can turn up inside another line later on. So the
 * hook notes which whole lines hold it, and where, in the file as the edit left it (`text`). A pair it
 * cannot find there, or finds twice, is shown and never taken back. `asFound`: the tool did not say what
 * it left, so `text` is what the file holds by now. Someone may have saved it in between, and the pair's
 * text alone could be somebody else's: it has to come with the lines around the change.
 */
export function pinDown(e: EditInfo, text: string | null, asFound: boolean): void {
  if (e.created) return;
  const file = text === null ? '' : plain(text);
  for (const h of e.hunks ?? []) {
    const from = h.exact ? onlyPlace(file, h) : null;
    const [old, next] = [h.old.split('\n'), h.new.split('\n')];
    const known = !asFound || ((from === 0 || old[0] === next[0]) && (!file.slice((from ?? 0) + h.new.length).trim() || old[old.length - 1] === next[next.length - 1]));
    if (from === null || !known) {
      delete h.exact;
      continue;
    }
    h.at = file.slice(0, from).split('\n').length;
    h.sum = digest(file.split('\n').slice(h.at - 1, h.at - 1 + next.length).join('\n'));
  }
}

/** A byte order mark comes along as part of the first line, in a patch too. It is no change to show. */
const noBom = (s: string) => s.replace(/^([ +-]?)\ufeff/, '$1');

/** A line, to compare with others: one that may not be shown whole goes by its digest. */
export function lineKey(line: string): string {
  const s = untab(line);
  return s.length > LONG_LINE ? `\0${digest(s)}` : s;
}

/** `s` from `from` to `to`, not half a character or (where there are spaces) half a word, with a mark where some of it is left out. */
function piece(s: string, from: number, to: number): string {
  if (from > 0) from += s.slice(from, from + 20).search(/\s/) + 1 || (/[\udc00-\udfff]/.test(s[from] ?? '') ? 1 : 0);
  if (to < s.length) {
    const near = s.slice(Math.max(0, to - 20), to);
    const gap = near.search(/\s\S*$/);
    to -= gap >= 0 ? near.length - gap : /[\ud800-\udbff]/.test(s[to - 1] ?? '') ? 1 : 0;
  }
  return `${from > 0 ? '… ' : ''}${s.slice(from, to)}${to < s.length ? ' …' : ''}`;
}

/** How much two texts have in common, from the start and from the end. */
function common(a: string, b: string): [number, number] {
  const n = Math.min(a.length, b.length);
  let [head, tail] = [0, 0];
  while (head < n && a.charCodeAt(head) === b.charCodeAt(head)) head++;
  while (tail < n - head && a.charCodeAt(a.length - 1 - tail) === b.charCodeAt(b.length - 1 - tail)) tail++;
  return [head, tail];
}

const isLong = (line: string) => untab(line.slice(1)).length > LONG_LINE;

/** Of the lines a block took out and put in: what each long one has in common with the one it became, or was. */
function counterparts(del: string[], add: string[]): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  const inAll = del.length * add.length <= MAX_LINE_PAIRS;
  const pairs = del.flatMap((d, i) =>
    (inAll ? add : del.length === add.length ? [add[i]] : []).flatMap((a) => (isLong(d) || isLong(a) ? [{ d, a, both: common(d.slice(1), a.slice(1)) }] : [])),
  );
  // Those with most in common first, each with one other: a new line that only starts like another one is all new.
  for (const { d, a, both } of pairs.sort((x, y) => y.both[0] + y.both[1] - x.both[0] - x.both[1])) if (!out.has(d) && !out.has(a)) out.set(d, both).set(a, both);
  return out;
}

/**
 * A hunk's lines as they are shown. A long one is not shown whole, or a word changed at the end of a paragraph
 * would be past what you see of it: of a line that stayed this is how it starts, of one that changed what
 * changed in it (up to `max` of that). `room`: how much longer than LONG_LINE they may still get, all in all.
 */
export function fitLines(lines: string[], room = { left: Infinity }, max = Infinity): Pick<PatchHunk, 'lines' | 'ids' | 'long'> {
  const out = lines.slice();
  const ids: Record<number, string> = {};
  let long = 0;
  const stayed = (l: string | undefined) => !l || !/^[-+\\]/.test(l);
  for (let k = 0; k < lines.length; k++) {
    if (stayed(lines[k])) {
      // Leading tabs count as they are shown: Claude Code's patch and git's are to come out the same.
      const text = lines[k].slice(1);
      const tabs = untab(text).length - text.length;
      if (text.length + tabs > STAYED + 40) out[k] = lines[k][0] + piece(text, 0, STAYED - tabs);
      continue;
    }
    const from = k;
    while (k + 1 < lines.length && !stayed(lines[k + 1])) k++;
    const block = lines.slice(from, k + 1);
    if (!block.some((l) => l[0] !== '\\' && isLong(l))) continue;
    const shares = counterparts(block.filter((l) => l[0] === '-'), block.filter((l) => l[0] === '+'));
    block.forEach((l, i) => {
      if (l[0] === '\\' || !isLong(l)) return;
      const text = l.slice(1);
      const [head, tail] = shares.get(l) ?? [0, 0];
      const most = room.left > 0 ? max : LONG_LINE;
      const all = text.length - tail - head <= most;
      if (!all) long++;
      const shown = piece(text, Math.max(0, head - BESIDE), all ? Math.min(text.length, text.length - tail + BESIDE) : head + most);
      room.left -= Math.max(0, shown.length - LONG_LINE);
      out[from + i] = l[0] + shown;
      ids[from + i] = lineKey(text);
    });
  }
  return { lines: out, ...(Object.keys(ids).length ? { ids } : {}), ...(long ? { long } : {}) };
}

/** Claude Code's patch, up to MAX_PATCH_LINES lines; the added and removed lines past that go into `cut`. */
export function readPatch(resp: any, cut: Cut, asIs = resp?.asIs === true): PatchHunk[] | undefined {
  const sp = resp?.structuredPatch;
  if (!Array.isArray(sp) || sp.length === 0) return undefined;
  const out: PatchHunk[] = [];
  let budget = MAX_PATCH_LINES;
  const more = { left: MAX_LONG };
  const before = typeof resp.originalFile === 'string' ? noBom(resp.originalFile).split(/\r?\n/) : null;
  // In another encoding, and read as UTF-8: what the file held is not in here, whichever lines changed.
  let room = before?.some((l) => l.includes('\ufffd')) ? -1 : MAX_RAW;
  for (const h of sp) {
    if (!h || !Array.isArray(h.lines)) continue;
    const given = (h.lines as unknown[]).filter((l): l is string => typeof l === 'string');
    const all = given.map(noBom);
    const lines = all.slice(0, Math.max(0, budget));
    budget -= lines.length;
    for (const l of all.slice(lines.length)) {
      if (l[0] === '+') cut.add++;
      else if (l[0] === '-') cut.del++;
    }
    if (!lines.length) continue;
    const { lines: shown, ...about } = fitLines(lines, more, MAX_CHANGED);
    const kept: PatchHunk = { oldStart: Number(h.oldStart) || 1, newStart: Number(h.newStart) || 1, lines: shown.map((l) => safeText(l)), ...about };
    if (asIs && lines.some((l, k) => l !== shown[k])) kept.tabs = tabsIn(newSide({ lines }));
    const marked = (tag: string) => given.some((l) => l.startsWith(`${tag}\ufeff`));
    if (lines.length === all.length && marked('-') === marked('+')) room = keepExact(kept, lines, before, asIs, room);
    out.push(kept);
  }
  return out.length ? out : undefined;
}

/**
 * A before/after pair, cut like `body`; lines left out of each side go into `cut`. `under`: the agent named a
 * line above it, as its own lines do not say which place in the file is meant. Then it is only shown.
 */
function hunk({ old_string: old, new_string: next, under }: { old_string?: unknown; new_string?: unknown; under?: boolean }, cut: Cut, max = MAX_TEXT, full = false): Hunk {
  const o = body(old, max);
  const n = body(next, max);
  cut.del += o.cut ?? 0;
  cut.add += n.cut ?? 0;
  cut.any ||= o.cut !== undefined || n.cut !== undefined;
  const same = (given: unknown, kept: string) => str(given).replace(/\r\n?/g, '\n') === kept && !kept.includes('\ufffd');
  // Nothing before: that can also mean it is not known what was.
  const exact = !under && o.text && same(old, o.text) && same(next, n.text);
  return { old: o.text, new: n.text, ...(exact ? { exact: true as const, ...(full ? { full: true as const } : {}) } : {}) };
}

function editInfo(tool: string, input: any, resp: any): EditInfo | undefined {
  const given = str(input?.file_path) || str(input?.notebook_path) || str(resp?.filePath);
  if (!given) return undefined;
  const file = safeText(given);
  const cut: Cut = { add: 0, del: 0 };
  let told: ReturnType<typeof leftBy>;
  try {
    told = leftBy(tool, input, resp);
  } catch {
    /* shown all the same: it only cannot be taken back */
  }
  const patch = readPatch(told ? { ...resp, structuredPatch: told.patch } : resp, cut);
  let after = patch && told?.after;
  let info: EditInfo;
  switch (tool) {
    case 'Edit':
      info = { file, kind: 'edit', patch, hunks: patch ? undefined : [hunk(input ?? {}, cut, MAX_TEXT, input?.whole_lines)] };
      // Claude Code makes a new file when there is no text to replace.
      if (patch && input?.old_string === '' && resp?.originalFile === '') info.created = true;
      break;
    case 'MultiEdit': {
      const edits: any[] = Array.isArray(input?.edits) ? input.edits : [];
      if (!patch)
        for (const e of edits.slice(12)) {
          // Not diffed here (the hook has no diff library): every line counts, an upper bound.
          cut.del += lineCount(str(e?.old_string));
          cut.add += lineCount(str(e?.new_string));
        }
      info = { file, kind: 'multiedit', patch, hunks: patch ? undefined : edits.slice(0, 12).map((e) => hunk(e ?? {}, cut, 1500, input?.whole_lines)) };
      break;
    }
    case 'Write': {
      const created = resp?.type === 'create';
      if (patch && !created) info = { file, kind: 'write', patch };
      else {
        cut.add = cut.del = 0; // the patch is not used
        info = { file, kind: 'write', created, hunks: [hunk({ new_string: input?.content }, cut)] };
        // Codex says so of a file it wrote over, too: then nothing shows that it was not there.
        after = created && !resp.unsure && typeof input?.content === 'string' ? linesOf(input.content) : undefined;
      }
      break;
    }
    case 'NotebookEdit':
      cut.add = cut.del = 0;
      // The cell's text is not how the file has it: the pair is for reading, never for taking back.
      info = { file, kind: 'notebook', hunks: [{ ...hunk({ old_string: input?.edit_mode === 'insert' ? '' : resp?.old_source, new_string: input?.new_source }, cut), exact: undefined }] };
      break;
    default:
      return undefined;
  }
  if (cut.add || cut.del || cut.any) info.clip = { add: cut.add, del: cut.del };
  if (after) {
    info.left = digest(after.join('\n'));
    if (info.patch) info.from = textDigest(resp.originalFile);
    for (const h of info.patch ?? []) h.tabs = tabsIn(after.slice(h.newStart - 1, h.newStart - 1 + newSide(h).length));
  } else if (info.patch && typeof resp?.originalFile === 'string') {
    // Not all it did is in the patch: the lines it shows are no way back to the file as it was.
    for (const h of info.patch) delete h.exact;
  }
  if (file !== given) info.odd = true;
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
