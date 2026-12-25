/**
 * `x` on the review tab: a change of Claude's taken back on disk, exactly or not at all.
 *
 * The rule: the file has to be, byte for byte, what the last change on its card left. Then nobody has written
 * to it since, there is nothing to guess, and every change is where it says it is. Going back over several,
 * each step has to land on the very version the change before it left. Has anyone else written to the file
 * (you, a formatter), or is not all of a change known, it is refused, and the panel offers to ask Claude
 * instead: what a line says never proves whose it is. Only a file the agent's own tool says it made is ever
 * removed. What the file held goes to `<data>/undone` first, so `u` can put it back.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { digest, hunksOf, isExact, isUntold, lineKey, plain, safeText, textDigest, untab, type EditInfo, type Hunk, type PatchHunk } from './events.js';
import { firstSince, tellingLines, movedBy, reach, tookYours } from './engine/follow.js';
import { partsOf, setFirstEdit, type ReviewCard } from './engine/state.js';
import { ensureDir, errorCode, keepCopy, lastCopy } from './fsutil.js';
import { dataDir, normPath } from './paths.js';
import { gitCommand, gitRoot } from './shelledits.js';

/** `gone`: no such file. `changed`: it is not what the change left any more. `partial`: the card does not hold all it takes. */
export type Refusal = 'gone' | 'changed' | 'partial';

/** One change on a card: which of its edits (0 is the card's own fields, then `more`), and which hunk of that. */
export interface HunkRef {
  part: number;
  hunk: number;
}


// ---------------------------------------------------------------- lines

interface Line {
  text: string;
  /** '\n', '\r\n', or '' for a last line without one. */
  eol: string;
}

function split(text: string): Line[] {
  const out = text.split('\n').map((s, i, all): Line => {
    if (i === all.length - 1) return { text: s, eol: '' };
    return s.endsWith('\r') ? { text: s.slice(0, -1), eol: '\r\n' } : { text: s, eol: '\n' };
  });
  if (out[out.length - 1].text === '') out.pop();
  return out;
}

/** The kind of line break a file uses, when it has none left to tell by: half a character, which no file read as text has. */
const UNKNOWN = '\ud800';

/** The lines as text again; null when a line break is needed and nothing says which kind. */
function join(lines: Line[], eol: string): string | null {
  const out = lines.map((l, i) => l.text + (l.eol || (i < lines.length - 1 ? eol : '')));
  return out.some((l) => l.endsWith(UNKNOWN)) ? null : out.join('');
}

/** Could this line of the file be the one the card shows: without its control characters, and only a part of a long one? */
function looksLike(line: string, shown: string): boolean {
  const [a, b] = [safeText(untab(line)), untab(shown)];
  return a === b || (/^… | …$/.test(b) && a.includes(b.replace(/^… /, '').replace(/ …$/, '')));
}

/** Are these lines the ones wanted, to the letter? `sum`: their digest, when the card does not show them so. */
function same(lines: Line[], want: string[], sum?: string): boolean {
  if (lines.length !== want.length) return false;
  if (sum === undefined) return want.every((w, k) => untab(lines[k].text) === untab(w));
  return want.every((w, k) => looksLike(lines[k].text, w)) && digest(lines.map((l) => untab(l.text)).join('\n')) === sum;
}

/** The lines a change left: the first one (from 0), how many, and whether these are those. */
function windowOf(h: PatchHunk | Hunk): { first: number; n: number; is: (lines: Line[]) => boolean } {
  if ('lines' in h) {
    const want = h.lines.flatMap((l) => (l[0] === '\\' || l[0] === '-' ? [] : [l.slice(1)]));
    return { first: Math.max(0, h.newStart - 1), n: want.length, is: (at) => same(at, want, h.sum) };
  }
  return { first: h.at! - 1, n: h.new.split('\n').length, is: (at) => digest(at.map((l) => l.text).join('\n')) === h.sum };
}

/** What the lines of a change were before it, the first of those it left being line `at`. */
function takeOutPatch(lines: Line[], h: PatchHunk, at: number, eol: string): Line[] {
  const out: Line[] = [];
  let i = at;
  // A file can have both kinds of line break: the line in its place now, or the one before, tells.
  const near = () => lines[i]?.eol || out[out.length - 1]?.eol || lines[at - 1]?.eol || eol;
  h.lines.forEach((l, k) => {
    if (l[0] === '+') i++;
    else if (l[0] === '-') out.push({ text: h.raw?.[k] ?? l.slice(1), eol: h.lines[k + 1]?.[0] === '\\' ? '' : near() });
    else if (l[0] !== '\\') out.push(lines[i++]);
  });
  return out;
}

/** With the empty line that follows a last line break: a before/after pair can reach into it. */
const withEnd = (lines: Line[]): Line[] => (lines.length && lines[lines.length - 1].eol ? [...lines, { text: '', eol: '' }] : lines);

function takeOutText(lines: Line[], h: Hunk, at: number, eol: string): Line[] {
  const { n } = windowOf(h);
  const those = lines.slice(at, at + n);
  const text = those.map((l) => l.text).join('\n');
  const from = text.indexOf(h.new);
  const now = text.slice(0, from) + h.old + text.slice(from + h.new.length);
  const fresh = now.split('\n').map((t): Line => ({ text: t, eol: those[0].eol || lines[at - 1]?.eol || eol }));
  fresh[fresh.length - 1].eol = those[n - 1].eol;
  return fresh;
}

/** The lines without these changes, which stand `by` lines further down than they say. Null when one of them is not there as it was made. */
function takeOut(lines: Line[], hunks: (PatchHunk | Hunk)[], eol: string, by = 0): Line[] | null {
  // From the bottom up: what is above stays where it is.
  for (const h of [...hunks].reverse().sort((a, b) => windowOf(b).first - windowOf(a).first)) {
    const { first, n, is } = windowOf(h);
    const at = first + by;
    const all = 'lines' in h ? lines : withEnd(lines);
    if (!is(all.slice(at, at + n))) return null; // also when two before/after pairs share a line
    lines = [...all.slice(0, at), ...('lines' in h ? takeOutPatch(all, h, at, eol) : takeOutText(all, h, at, eol)), ...all.slice(at + n)];
    if (lines.length && !lines[lines.length - 1].text && !lines[lines.length - 1].eol) lines.pop();
  }
  return lines;
}

// ---------------------------------------------------------------- text

const BOM = '\ufeff';
const hash = (s: string | Uint8Array) => createHash('sha1').update(s).digest('hex');
/** Of a text that may not be known. */
const digestOf = (text: string | null) => (text === null ? undefined : textDigest(text));

/** The text of a file on its way back, one change at a time. `kept` reads a copy the hook made. */
function rewind(text: string, kept: (name: string) => string | null) {
  let bom = text.startsWith(BOM) ? BOM : '';
  let lines = split(text.slice(bom.length));
  const eol = lines.find((l) => l.eol)?.eol ?? UNKNOWN;
  const now = () => {
    const s = join(lines, eol);
    return s === null ? null : bom + s;
  };
  return {
    now,
    lines: () => lines.map((l) => l.text),
    /** Is it, byte for byte, what this change left? */
    is(e: EditInfo): boolean {
      const text = e.whole?.now ? now() : null;
      return text !== null && hash(text) === e.whole!.now;
    },
    /** All of a change taken out. Null when that went well. */
    back(e: EditInfo): Refusal | null {
      if (isUntold(e) || e.created) return 'partial';
      if (e.whole?.was && !isExact(e)) {
        const was = kept(e.whole.was);
        if (was === null || eol === UNKNOWN || lines.some((l) => l.eol && l.eol !== eol)) return 'partial';
        bom = was.startsWith(BOM) ? BOM : '';
        lines = split(was.slice(bom.length)).map((l) => ({ ...l, eol: l.eol && eol }));
        return null;
      }
      return isExact(e) ? this.drop(hunksOf(e)) : 'partial';
    },
    /** Some of its changes taken out, which have moved by as many lines since. */
    drop(hunks: (PatchHunk | Hunk)[], by = 0): Refusal | null {
      const left = takeOut(lines, hunks, eol, by);
      if (!left) return 'changed';
      lines = left;
      return null;
    },
  };
}

type Kept = (name: string) => string | null;

/**
 * Where the change `pick` is in the file: from line `first` (from 0) on it shows, up to line `end` it changed,
 * as its edit left it. In what each later edit on the card left, all that is `by` lines further down.
 */
function trail(text: string, card: ReviewCard, pick: HunkRef, kept: Kept): { first: number; end: number; by: number[] } | Refusal {
  const parts = partsOf(card);
  const file = rewind(text, kept);
  // The last change left on the card, that is: with a later one taken back, the file is what that one had found.
  if (!file.is(parts[parts.length - 1])) return 'changed';
  for (let p = parts.length - 1; p > pick.part; p--) {
    const no = isExact(parts[p]) ? file.back(parts[p]) : 'changed';
    if (no) return no;
    if (!file.is(parts[p - 1])) return 'changed';
  }
  const h = hunksOf(parts[pick.part])[pick.hunk];
  const { first, n } = windowOf(h);
  const { at, end, from, to } = 'lines' in h ? reach(h.lines, first) : reach(h.new.split('\n').map((l) => `+${l}`), first);
  const by: number[] = [];
  for (let p = pick.part; p < parts.length; p++) {
    const moved = movedBy(parts.slice(pick.part + 1, p + 1), from, to);
    const spans = (x: PatchHunk | Hunk) => windowOf(x).first < end + moved! && at + moved! < windowOf(x).first + windowOf(x).n;
    // Not when a later one changed those lines or the ones around them, or lies on both sides: they go together.
    if (moved === null || (p > pick.part && (!n || hunksOf(parts[p]).some(spans)))) return 'changed';
    by.push(moved);
  }
  return { first, end, by };
}

/**
 * `text`, which has to be what the card's last change left (see plan), without the change `pick`, or (when
 * none is picked) without any of them. `null` for a file the card created, which goes. Or why that cannot be
 * done. `line`: where that change is.
 */
export function without(text: string, card: ReviewCard, pick?: HunkRef, kept: Kept = () => null): { text: string | null; line?: number } | Refusal {
  const parts = partsOf(card);
  const file = rewind(text, kept);

  if (pick) {
    const e = parts[pick.part];
    const h = e && hunksOf(e)[pick.hunk];
    if (!h?.exact || e.created || isUntold(e)) return 'partial';
    const at = trail(text, card, pick, kept);
    if (typeof at === 'string') return at;
    const by = at.by[at.by.length - 1];
    const no = file.drop([h], by);
    const now = file.now();
    return no ?? (now === null ? 'partial' : { text: now, line: at.first + by + 1 });
  }

  if (card.older) return 'partial'; // its first edits are no longer on the card
  /** Is it what the first change on the card found? */
  const started = () => !!card.start && digestOf(file.now()) === card.start;
  let last: EditInfo | undefined;
  for (let p = parts.length - 1; p >= 0 && !started(); p--) {
    // Which one left it like this? Any after that one are out of it already: a command's change is from the last
    // commit on, and those made since went with it; or you had put the file back yourself.
    while (p >= 0 && !file.is(parts[p])) p--;
    const e = parts[p];
    if (!e) return last?.kind === 'shell' ? 'partial' : 'changed'; // it held something that is not Claude's
    if (!p && e.created && e.left && !isUntold(e)) return { text: null };
    const no = file.back(e);
    if (no) return no;
    last = e;
  }
  const now = file.now();
  return now === null ? 'partial' : card.start && !started() ? 'changed' : { text: now };
}

// ---------------------------------------------------------------- the card afterwards

/** The same lines out and in: what it changed is something a patch does not show. */
const saysNothing = (h: PatchHunk | Hunk) => {
  if (!('lines' in h)) return h.old === h.new;
  const [was, is] = ['-', '+'].map((tag) => h.lines.filter((l) => l[0] === tag).map((l) => l.slice(1)));
  return was.length === is.length && was.every((l, k) => l === is[k]);
};

/**
 * Takes `pick` off the card: Claude was asked to undo it, or (`now`) it is out of the file. The rest of the
 * card is then as if it had never been made: the later lines have moved, and every version is without it.
 * Returns false when nothing is left to review on the card.
 */
export function dropChange(card: ReviewCard, pick: HunkRef, now?: { before: string; after: string }): boolean {
  const parts = partsOf(card);
  const from = parts[pick.part];
  const h = hunksOf(from)[pick.hunk];
  const at = now && trail(now.before, card, pick, kept);
  for (const list of [from.patch, from.hunks]) list?.splice(pick.hunk, 1);
  if (now && typeof at === 'object') {
    const count = (tag: string) => ('lines' in h ? h.lines.filter((l) => l[0] === tag).length : (tag === '-' ? h.old : h.new).split('\n').length);
    /** The line this one is on, `i` edits later, without the change. */
    const moved = (line: number, i: number) => (line - 1 >= at.end + at.by[i] ? line + count('-') - count('+') : line);
    parts.slice(pick.part).forEach((e, i) => {
      for (const x of hunksOf(e)) {
        if ('lines' in x) {
          x.newStart = moved(x.newStart, i);
          if (i) x.oldStart = moved(x.oldStart, i - 1);
        } else if (x.at) x.at = moved(x.at, i);
      }
    });
    card.now = hash(now.after);
    const file = rewind(now.after, kept);
    for (let p = parts.length - 1; p >= pick.part; p--) {
      const text = file.now();
      parts[p].left = digestOf(text);
      parts[p].whole = text === null ? undefined : { ...parts[p].whole, now: hash(text) };
      if (p > pick.part && !file.back(parts[p])) parts[p].from &&= digestOf(file.now());
    }
    const is = textDigest(now.after);
    if (is === card.start) {
      // As the card found it: done, but for a line of yours that is still out, or a byte order mark that is still in.
      const yours = tookYours(parts, card.start, { ...from, patch: [], hunks: undefined });
      for (const x of yours) x.yours = true;
      const stays = (x: PatchHunk | Hunk) => yours.has(x) || saysNothing(x);
      for (const e of parts) [e.patch, e.hunks, e.clip, e.noText] = [e.patch?.filter(stays), e.hunks?.filter(stays), undefined, undefined];
    } else if (from.kind !== 'shell') {
      // Back at what an earlier edit found: that one and those after it are out of the file as well.
      const back = parts.findIndex((e, p) => p <= pick.part && e.from === is && parts.slice(p).every((x) => x.kind !== 'shell'));
      if (back >= 0) parts.length = back;
    } else if (!file.back(from)) {
      // A command's change is from the last commit on: what there is of the edits made since then is in it, and
      // now that some of it is gone, only it says what. All but a line of yours they took out, never committed.
      const its = new Set(file.lines().map(lineKey));
      const before = parts.slice(0, pick.part);
      const first = firstSince(from.from, before, card.start);
      // An earlier command's change is from an earlier commit: that and what came before it is not in this one's.
      const since = before.map((e) => e.kind).lastIndexOf('shell') + 1;
      const yours = tookYours(before.slice(Math.max(0, first)), from.from, { ...from, patch: [...(from.patch ?? []), h as PatchHunk] });
      before.forEach((e, p) => {
        const stays = (x: PatchHunk | Hunk) => {
          if (p < Math.max(first, since)) return true;
          if (first >= 0) return yours.has(x);
          // When not known, it may have been committed, unless none of it can have been.
          const fresh = tellingLines(x, '+');
          return yours.has(x) || !fresh.length || fresh.some((l) => its.has(l));
        };
        if (hunksOf(e).every(stays)) return;
        e.patch = e.patch?.filter(stays);
        e.hunks = e.hunks?.filter(stays);
        e.left = e.whole = undefined; // that was with all of them
      });
    }
  }
  const left = parts.filter((e) => e.patch?.length || e.hunks?.length || e.noText || e.clip);
  if (!left.length) return false;
  if (left[0] !== card) {
    // Then all of it taken back is what the first one left on it found.
    if (now && left[0].from) card.start = left[0].from;
    setFirstEdit(card, left[0]);
  }
  card.more = left.length > 1 ? left.slice(1) : undefined;
  return true;
}

/** Where a change is and how it starts, to tell Claude which of several is meant. `at`: the line it starts at by now. */
export function nameOf(h: PatchHunk | Hunk, at?: number): string {
  const quote = (s: string) => {
    const text = s.replace(/^… | …$/g, '').trim(); // the marks where a long line is not shown are not in the file
    return `\`${text.length > 60 ? `${text.slice(0, 59)}…` : text}\``;
  };
  if (!('lines' in h)) {
    const was = new Set(h.old.split('\n'));
    const added = h.new.split('\n').filter((l) => l.trim() && !was.has(l));
    return `the one ${added.length > 1 ? 'that starts with' : 'with'} ${quote(added[0] ?? h.new)}`;
  }
  let no = at ?? h.newStart;
  const added: { no: number; text: string }[] = [];
  /** Lines removed with nothing in their place, and the line that is there now. */
  const gone: { no: number; lines: string[] }[] = [];
  h.lines.forEach((l, k) => {
    if (l[0] === '+') added.push({ no: no++, text: l.slice(1) });
    else if (l[0] === ' ') no++;
    else if (l[0] === '-') {
      if (h.lines[k - 1]?.[0] !== '-') gone.push({ no, lines: [] });
      gone[gone.length - 1].lines.push(l.slice(1));
      const next = h.lines.slice(k + 1).find((x) => x[0] !== '\\');
      if (next?.[0] === '+' || h.lines[k - 1]?.[0] === '+') gone.pop();
    }
  });
  // All of it: told only where it starts, Claude takes the rest to be still there.
  const first = added.find((l) => l.text.trim());
  const [from, to] = [added[0]?.no, added[added.length - 1]?.no];
  const said = [
    ...(first ? [from === to ? `line ${from}, ${quote(first.text)}` : `lines ${from}–${to}, from ${quote(first.text)} on`] : []),
    ...gone.map((g) => {
      const what = quote(g.lines.find((l) => l.trim()) ?? '');
      return `line ${g.no}, where ${g.lines.length > 1 ? `${g.lines.length} lines from ${what} on were` : `${what} was`} removed`;
    }),
  ];
  return said.slice(0, 3).join(', and ') || `line ${at ?? h.newStart}`;
}

// ---------------------------------------------------------------- on disk

/** What `u` needs to put a change back. */
export interface Undone {
  file: string;
  /** The file as it was, kept a week in `<data>/undone`, and its hash. */
  copy: string;
  was: string;
  /** What was written in its place (its hash), or null when the file was removed. */
  now: string | null;
  /** When that was, as the file has it (State.wrote). */
  mtime?: number;
}

/** When a file was last written, as an event has it (EditInfo.mtime). */
export function mtimeOf(file: string): number | undefined {
  try {
    return Math.floor(fs.statSync(file).mtimeMs);
  } catch {
    return undefined;
  }
}

/** A formatter, right after an edit: what it made of it is still that edit. */
const FORMAT_MS = 10_000;

/** Is the file what this card is about, for someone who opens it now? Not once it was written to again, later on. `again`: Claude did, and there is a newer card for it. */
export function stillHolds(card: ReviewCard, again = false): boolean {
  const file = fileOf(card);
  const [at, last] = [mtimeOf(file), card.last ?? card.t];
  if (at === undefined) return false;
  const soon = !again && at <= last + FORMAT_MS;
  if (!card.now) return soon;
  try {
    return (soon && at > last) || hash(fs.readFileSync(file)) === card.now;
  } catch {
    return false;
  }
}

/**
 * `committed`: the file, or the one part of it, is now as the last commit has it. `still`: what is gone from the
 * file is in the last commit, and stays there. `line`: where that part was.
 */
export type UndoResult =
  | { ok: true; undone: Undone; before: string; after: string | null; committed: boolean; still?: boolean; line?: number }
  | { ok: false; why: Refusal }
  | { ok: false; why: 'error'; code: string };

const MAX_BYTES = 16 << 20;

export const fileOf = (c: ReviewCard) => (path.isAbsolute(c.file) ? c.file : path.resolve(c.cwd || '.', c.file));

/** Git, on a file of the project this session works in: never with another repository's settings. Null when it cannot be asked. */
function askGit(file: string, cwd: string, args: (rel: string) => string[]) {
  const root = gitRoot(path.dirname(file));
  const git = gitCommand();
  const home = gitRoot(cwd || '.');
  if (!root || !git || !home || normPath(root) !== normPath(home)) return null;
  const r = spawnSync(git, args(path.relative(root, file).replace(/\\/g, '/')), { cwd: root, windowsHide: true, timeout: 10_000, maxBuffer: 4 * MAX_BYTES });
  return r.error ? null : r;
}

/** What it says, when all went well. */
function gitOn(file: string, cwd: string, args: (rel: string) => string[]): Buffer | null {
  const r = askGit(file, cwd, args);
  return r?.status === 0 ? r.stdout : null;
}

/** Git's id for what the last commit has in the file: '' when it has no such file, null when that cannot be told (another repository's file, say). */
function committed(file: string, cwd: string): string | null {
  if (!gitRoot(path.dirname(file))) return '';
  const r = askGit(file, cwd, (rel) => ['rev-parse', '--verify', '--quiet', `HEAD:${rel}`]);
  return r?.status === 0 ? r.stdout.toString().trim() : r?.status === 1 ? '' : null;
}

const lf = (b: Buffer) => Buffer.from(b.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
const crlf = (b: Buffer) => Buffer.from(lf(b).toString('latin1').replace(/\n/g, '\r\n'), 'latin1');

/** Does git turn CRLF into LF here when it takes a file in? Then its copy does not say which of them the file had. */
function normalizes(file: string, cwd: string): boolean {
  const auto = gitOn(file, cwd, () => ['config', '--get', '--default', 'false', 'core.autocrlf'])?.toString().trim();
  const set = gitOn(file, cwd, (rel) => ['check-attr', 'text', 'eol', '--', rel])?.toString() ?? '';
  return auto !== 'false' || set.split('\n').some((l) => l && !/: (unspecified|unset)$/.test(l));
}

/**
 * The file as it was on disk with the contents `id`. Null when git does not have those, or cannot say which
 * line breaks it had: on Windows git mostly checks out LF as CRLF, but a file a program wrote with LF stays
 * so, and with `autocrlf=input` one with CRLF does. Git's index tells, by the size the file had when git last
 * saw it hold just that.
 */
function fromGit(file: string, cwd: string, id: string): Buffer | null {
  const stored = gitOn(file, cwd, () => ['cat-file', 'blob', id]);
  const out = stored && gitOn(file, cwd, (rel) => ['cat-file', '--filters', `--path=${rel}`, id]);
  if (!stored || !out) return null;
  if (stored.includes('\r\n') || !lf(out).equals(stored)) return out; // CRLF in the commit too, or more than line breaks between them
  const [, blob, size] = /^\d+ ([0-9a-f]+) 0\t[^]*?^\s*size: (\d+)/m.exec(gitOn(file, cwd, (rel) => ['ls-files', '--stage', '--debug', '--', rel])?.toString() ?? '') ?? [];
  const was = blob?.startsWith(id) && [stored, crlf(stored)].find((b) => b.length === Number(size));
  return was || (out.equals(stored) && !normalizes(file, cwd) ? stored : null);
}

/** The kinds of line break in it. */
const breaks = (b: Buffer) => [b.includes('\r\n') && 'crlf', /(^|[^\r])\n/.test(b.toString('latin1')) && 'lf'].filter(Boolean).join();

/**
 * `next`, a whole file taken back, with the line breaks it had. When an edit changed all of them, nothing
 * says so: Claude Code's Write turns CRLF into LF (2.1.358), so does many a command, and git's patches
 * pass over it. The last commit has them, for a file that says the same. Null when that cannot be told:
 * the line breaks may have been yours.
 */
function withItsLineBreaks(next: Buffer, file: string, card: ReviewCard): Buffer | null {
  const parts = partsOf(card);
  const command = parts.find((e) => e.kind === 'shell');
  if (!command && !parts.some((e) => e.kind === 'write')) return next;
  const id = command ? command.base : committed(file, card.cwd);
  if (id === '') return next; // Claude's own Write, of a file git does not have
  const was = id ? fromGit(file, card.cwd, id) : null;
  if (!was) return null;
  // A command can have changed the byte order mark as well, or nothing but that.
  if (command && plain(was.toString('utf8')) === plain(next.toString('utf8'))) return was;
  const same = lf(was).equals(lf(next));
  if (breaks(next) === breaks(was) || !breaks(next)) return next;
  // Where git turns them itself, it knew how the file had them the last time it held just this.
  return same && normalizes(file, card.cwd) ? was : null;
}

/** Does the last commit have this in the file, line breaks aside? */
function headHas(file: string, cwd: string, what: Buffer): boolean {
  const last = gitOn(file, cwd, (rel) => ['cat-file', 'blob', `HEAD:${rel}`]);
  return !!last && lf(last).equals(lf(what));
}

/** Does taking this back leave the file, or the one part picked, as the last commit has it? Only a command's change does, and not once it is committed. */
function isCommitted(card: ReviewCard, pick: HunkRef | undefined, next: Buffer | null): boolean {
  const parts = partsOf(card);
  if (!next || !(pick ? [parts[pick.part]] : parts).some((e) => e.kind === 'shell')) return false;
  const file = fileOf(card);
  return pick ? !!committed(file, card.cwd)?.startsWith(parts[pick.part].base ?? '-') : headHas(file, card.cwd, next);
}

/** A copy the hook made of a file before an edit. */
function kept(name: string): string | null {
  try {
    return fs.readFileSync(path.join(dataDir(), 'before', path.basename(name)), 'utf8');
  } catch {
    return null;
  }
}

interface Plan {
  bytes: Buffer;
  /** Null: the file goes. */
  next: Buffer | null;
  line?: number;
}

/** What the file is to hold, worked out from what it holds now. Slow (git) and harmless: nothing is written. */
function plan(card: ReviewCard, pick?: HunkRef): Plan | Refusal {
  const file = fileOf(card);
  const parts = partsOf(card);
  if (parts.some((e) => e.odd)) return 'partial';
  let bytes: Buffer;
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return 'gone';
    if (st.size > MAX_BYTES) return 'partial';
    bytes = fs.readFileSync(file);
  } catch (e) {
    if (errorCode(e) === 'ENOENT') return 'gone';
    throw e;
  }
  if (!card.now) return 'partial'; // someone wrote to it before the hook could look, or all of it was too much to read
  if (card.now !== hash(bytes)) return 'changed';
  let text: string | null = null;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    // Another encoding, or not text: only git can say what it was.
  }
  const last = parts[parts.length - 1];
  const r = text === null ? 'partial' : without(text, card, pick, kept);
  if (typeof r === 'string') {
    // More than the card holds (a lockfile, an image): the commit has it, if that is what the first change found, or if commands alone changed it.
    if (pick || r !== 'partial' || !last.base) return r;
    const was = fromGit(file, card.cwd, last.base);
    const only = !card.older && parts.every((e) => e.kind === 'shell' && e.base === last.base);
    return was && (only || textDigest(was.toString('utf8')) === card.start) ? { bytes, next: was } : r;
  }
  if (r.text === null) {
    // In the last commit all the same: it was there, empty (Claude Code calls that new), or you have committed it since.
    const id = committed(file, card.cwd);
    if (id === '') return { bytes, next: null };
    return id && gitOn(file, card.cwd, () => ['cat-file', 'blob', id])?.length === 0 ? { bytes, next: Buffer.alloc(0) } : 'partial';
  }
  const next = Buffer.from(r.text, 'utf8');
  if (pick) return { bytes, next, line: r.line };
  const whole = withItsLineBreaks(next, file, card);
  // The same as now: what it changed is nothing the card can tell.
  return whole && !whole.equals(bytes) ? { bytes, next: whole } : 'partial';
}

/** In place: the file keeps its mode, and a link stays a link. A disk full halfway leaves it as it was. */
function overwrite(file: string, bytes: Buffer, was: Buffer): void {
  try {
    fs.writeFileSync(file, bytes);
  } catch (e) {
    try {
      fs.writeFileSync(file, was);
    } catch {
      /* the copy in <data>/undone is what is left */
    }
    throw e;
  }
}

/** Replaced as a whole in tests and in the demo, whose files do not exist. */
export const undo = {
  /** Can it be taken back here, and if not, why? `commit`: that would leave it as the last commit has it. Changes nothing. */
  look(card: ReviewCard, pick?: HunkRef): { no: Refusal | null; commit: boolean } {
    try {
      const p = plan(card, pick);
      if (typeof p === 'string') return { no: p, commit: false };
      return { no: null, commit: isCommitted(card, pick, p.next) };
    } catch {
      return { no: 'changed', commit: false };
    }
  },

  apply(card: ReviewCard, pick?: HunkRef): UndoResult {
    try {
      const file = fileOf(card);
      const p = plan(card, pick);
      if (typeof p === 'string') return { ok: false, why: p };
      const { bytes, next, line } = p;
      const committed = isCommitted(card, pick, next);
      const still = !committed && headHas(file, card.cwd, bytes);
      const copy = keepCopy('undone', path.basename(file), bytes);
      // All that takes time is done. Someone who wrote to the file meanwhile (your editor, a formatter, Claude) would lose that.
      if (!fs.readFileSync(file).equals(bytes)) {
        fs.rmSync(copy, { force: true });
        return { ok: false, why: 'changed' };
      }
      if (next === null) fs.unlinkSync(file);
      else overwrite(file, next, bytes);
      return { ok: true, undone: { file, copy, was: hash(bytes), now: next && hash(next), mtime: mtimeOf(file) }, before: bytes.toString('utf8'), after: next && next.toString('utf8'), committed, still, line };
    } catch (e) {
      return errorCode(e) === 'ENOENT' ? { ok: false, why: 'gone' } : { ok: false, why: 'error', code: errorCode(e) };
    }
  },

  /** Where the file last taken back is kept as it was, also from before this panel was started. */
  lastCopy: (): string | null => lastCopy('undone'),

  /** Put it back, unless the file has changed since: then the copy is left to pick from by hand. */
  putBack(u: Undone): 'ok' | 'changed' | { code: string } {
    try {
      const was = fs.readFileSync(u.copy);
      if (hash(was) !== u.was) return 'changed'; // the copy: you may have tried something in it
      let now: Buffer | null = null;
      try {
        now = fs.readFileSync(u.file);
      } catch (e) {
        if (errorCode(e) !== 'ENOENT') throw e;
      }
      if ((now && hash(now)) !== u.now) return 'changed';
      ensureDir(path.dirname(u.file));
      if (now) overwrite(u.file, was, now);
      else fs.writeFileSync(u.file, was, { flag: 'wx' });
      fs.rmSync(u.copy, { force: true });
      return 'ok';
    } catch (e) {
      return { code: errorCode(e) };
    }
  },
};
