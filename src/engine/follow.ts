/** Where lines of a file are after a change to it, and where they were before: counted, from what the change replaced. */
import { hunksOf, lineKey, type EditInfo, type Hunk, type PatchHunk } from '../events.js';

/** Lines around a change that belong to it: as many as a card shows, and as `git apply` wants to find. */
const AROUND = 3;

/** `m` lines at `old` of the file before, in whose place are `n` at `now` of the file after. Counted from 0. */
interface Span {
  old: number;
  m: number;
  now: number;
  n: number;
}

/** What an edit replaced, from the top down, without the lines around it. Null when not all of that is in the log. */
function spansOf(e: EditInfo): Span[] | null {
  if (e.clip || e.noText || (!e.patch && !e.hunks?.every((h) => h.at))) return null;
  const out: Span[] = [];
  for (const h of e.patch ?? []) {
    let [old, now] = [Math.max(0, h.oldStart - 1), Math.max(0, h.newStart - 1)];
    let open: Span | undefined;
    for (const l of h.lines) {
      if (l[0] === '\\') continue;
      if (l[0] !== '+' && l[0] !== '-') {
        open = undefined;
        old++;
        now++;
        continue;
      }
      if (!open) out.push((open = { old, m: 0, now, n: 0 }));
      if (l[0] === '+') {
        open.n++;
        now++;
      } else {
        open.m++;
        old++;
      }
    }
  }
  // A before/after pair says where its new lines are.
  let by = 0;
  for (const h of e.patch ? [] : [...e.hunks!].sort((a, b) => a.at! - b.at!)) {
    const [now, n, m] = [h.at! - 1, h.new.split('\n').length, h.old.split('\n').length];
    out.push({ old: now - by, m, now, n });
    by += n - m;
  }
  return out;
}

/**
 * By how many lines the ones from `from` to `to` moved over these edits, one made right after the other
 * (`back`: from the last of them to the first, given in that order). Null when one of the lines is not the
 * same any more, when something came between two of them, or when it cannot be told.
 */
export function movedBy(edits: EditInfo[], from: number, to: number, back = false): number | null {
  let by = 0;
  for (const e of edits) {
    const spans = spansOf(e);
    if (!spans) return null;
    let here = 0;
    for (const s of spans) {
      const [at, len] = back ? [s.now, s.n] : [s.old, s.m];
      if (at > to + by) break;
      if (at + len > from + by) return null;
      here += back ? s.m - s.n : s.n - s.m;
    }
    by += here;
  }
  return by;
}

/**
 * Of a hunk whose first line is `first`: what it changed is from line `at` up to line `end`, and it reaches
 * from line `from` to line `to`, with AROUND lines on both sides (past the ends of the file, near those).
 */
export function reach(lines: string[], first: number): { at: number; end: number; from: number; to: number } {
  const left = lines.filter((l) => l[0] !== '\\');
  const above = left.findIndex((l) => l[0] !== ' ');
  const below = [...left].reverse().findIndex((l) => l[0] !== ' ');
  const n = left.filter((l) => l[0] !== '-').length;
  const [at, end] = [first + above, first + n - below];
  return { at, end, from: at - AROUND, to: end - 1 + AROUND };
}

/**
 * Of edits to one file, in order: the first one made once it held `version` (a digest), which one of them
 * started from or left behind; `start` is what the first of them found. What came after that is all in the
 * difference between `version` and the file. -1 when it never held that, as far as they tell.
 */
export function firstSince(version: string | undefined, edits: EditInfo[], start?: string): number {
  if (!version) return -1;
  if (start === version) return 0;
  const p = edits.findIndex((e) => e.from === version || e.left === version);
  return p < 0 || edits[p].from === version ? p : p + 1;
}

/**
 * The lines a change added ('+') or removed ('-'), to compare with others (see lineKey). Not blank ones and lone
 * brackets: those are everywhere. Three quotes, or what opens a comment, count: they turn the lines after them
 * into something else.
 */
export function tellingLines(h: PatchHunk | Hunk, tag: '+' | '-'): string[] {
  let lines: string[];
  if ('lines' in h) lines = h.lines.flatMap((l, k) => (l[0] === tag ? [h.ids?.[k] ?? lineKey(l.slice(1))] : []));
  else {
    const [its, other] = (tag === '+' ? [h.new, h.old] : [h.old, h.new]).map((x) => x.split('\n'));
    lines = its.filter((l) => !other.includes(l)).map(lineKey);
  }
  return lines.filter((l) => /[^\s()[\]{},;]/.test(l));
}

/**
 * Of edits made to a file since it was as committed (`version`, the digest of that; undefined when not known),
 * those changes that took out a line of yours which was never committed. `whole`: the file's difference from
 * the commit after them. As long as nobody else wrote to the file, there is no such line. From there on they
 * are counted, as the same one can stand in a file more than once: all that the edits took out they had put
 * in themselves, or the commit had it and it is gone, or it was somebody else's.
 */
export function tookYours(edits: EditInfo[], version: string | undefined, whole: EditInfo): Set<PatchHunk | Hunk> {
  let alone = 0;
  for (let at = version; alone < edits.length && at && edits[alone].kind !== 'shell' && edits[alone].from === at; alone++) at = edits[alone].left;
  const left = new Map<string, number>();
  const count = (e: EditInfo, tag: '+' | '-', by: number) => {
    for (const h of hunksOf(e)) for (const l of tellingLines(h, tag)) left.set(l, (left.get(l) ?? 0) + by);
  };
  for (const e of edits) {
    if (e.kind === 'shell') continue;
    count(e, '-', 1);
    count(e, '+', -1);
  }
  count(whole, '-', -1);
  count(whole, '+', 1);
  const took = (h: PatchHunk | Hunk) => tellingLines(h, '-').some((l) => left.get(l)! > 0);
  return new Set(edits.flatMap((e, p) => (e.kind === 'shell' ? [] : hunksOf(e).filter((h) => h.yours || (p >= alone && took(h))))));
}
