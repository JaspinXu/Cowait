/** Turn a review card into displayable diff lines. */
import { structuredPatch } from 'diff';
import { fitLines, isUntold, safeText, type EditInfo, type Hunk } from '../events.js';
import { splitByWidth } from '../text.js';
import { changedWords, type Span } from './words.js';

export interface DiffLine {
  /**
   * `sep` starts the next edit on a card that holds several edits to one file; with `text` it opens
   * what is 'new' since you decided on the card, or what you had 'seen' by then ('same': and there is
   * nothing else), or says that `no` changes of those are 'gone'. `cut` ends an edit too large to log
   * whole: `no` lines of it are not shown, or ('long') not all that changed in them. `notext` stands for a
   * file shown without its text; `text` says why ('binary', 'large' or 'empty'), or that these are the names
   * of `no` files ('rest'), and `no` 'more'.
   */
  type: 'add' | 'del' | 'ctx' | 'hunk' | 'sep' | 'cut' | 'notext';
  text: string;
  /** Line number in the new file (or old file for deletions), when known. For `sep`: the edit's number. */
  no?: number;
  /** For `cut`: the added and removed lines not shown, so `diffStats` gives the real totals. */
  hidden?: { add: number; del: number };
  /** Which change it belongs to: the edit on the card, and the hunk of that (see HunkRef in undo.ts). */
  part?: number;
  hunk?: number;
  /** You read it before Claude changed the file again. */
  seen?: boolean;
  /** What it added is no longer part of the file's change (PatchHunk.out). */
  out?: true;
}

function fromPatchLines(oldStart: number, newStart: number, lines: string[], out: DiffLine[]): void {
  let o = oldStart;
  let n = newStart;
  out.push({ type: 'hunk', text: `@@ -${oldStart} +${newStart} @@` });
  for (const raw of lines) {
    const tag = raw[0];
    const text = raw.slice(1);
    if (tag === '+') out.push({ type: 'add', text, no: n++ });
    else if (tag === '-') out.push({ type: 'del', text, no: o++ });
    else if (tag === '\\') continue; // "\ No newline at end of file"
    else {
      out.push({ type: 'ctx', text, no: n++ });
      o++;
    }
  }
}

/**
 * Every edit on the card, in order; later edits to the same file each start with a `sep` line.
 * A card that no longer shows its `older` first edits starts with the number of the first one it does.
 * Changed again after you decided on it, it starts with what is new; what you have read comes last.
 */
export function cardDiff(card: EditInfo & { more?: EditInfo[]; older?: number; gone?: number }): DiffLine[] {
  const skipped = card.older ?? 0;
  const fresh: DiffLine[] = [];
  const read: DiffLine[] = [];
  [card, ...(card.more ?? [])].forEach((e, part) => {
    const seen = (d: DiffLine) => !!(e.seen || (d.hunk !== undefined && e.patch?.[d.hunk]?.seen));
    const lines = editDiff(e).map((d) => ({ ...d, part }));
    for (const [out, some] of [
      [fresh, lines.filter((d) => !seen(d))],
      [read, lines.filter(seen)],
    ]) {
      if (some.length && (part || skipped)) out.push({ type: 'sep', text: '', no: skipped + part + 1 });
      out.push(...some);
    }
  });
  if (!read.length && !card.gone) return fresh;
  if (fresh[0]?.type === 'sep') fresh.shift(); // "new since" says it
  const seen = read.map((d) => ({ ...d, seen: true }));
  const gone: DiffLine[] = card.gone ? [{ type: 'sep', text: 'gone', no: card.gone }] : [];
  // Here again, and nothing new in it: a command took out some of what it had shown, or changed the line breaks.
  if (!fresh.length) return [...gone, { type: 'sep', text: 'same' }, ...seen];
  return [...gone, { type: 'sep', text: 'new' }, ...fresh, ...(seen.length ? [{ type: 'sep', text: 'seen' } as const, ...seen] : [])];
}

/** An edit's lines; one too large to log whole ends with a `cut` line. */
export function editDiff(card: EditInfo): DiffLine[] {
  const out = shownDiff(card);
  if (card.noText) out.push({ type: 'notext', text: card.noText, no: card.rest?.n });
  for (const text of card.rest?.files ?? []) out.push({ type: 'ctx', text });
  if (card.rest && card.rest.n > card.rest.files.length) out.push({ type: 'notext', text: 'more', no: card.rest.n - card.rest.files.length });
  const c = card.clip;
  if (c) out.push(c.add + c.del > 0 ? { type: 'cut', text: '', no: c.add + c.del, hidden: { add: c.add, del: c.del } } : { type: 'cut', text: 'long', no: 1 });
  return out;
}

function shownDiff(card: EditInfo): DiffLine[] {
  const made = isUntold(card) && !card.committed ? '@@ not in git @@' : '@@ new file @@';
  // A file git does not know, after a command: shown whole, as nothing says what the command changed in it,
  // or whether it made it.
  if (card.patch?.length)
    return card.patch.flatMap((h, hunk) => {
      const out: DiffLine[] = [];
      fromPatchLines(h.oldStart, h.newStart, h.lines, out);
      if (hunk === 0 && (card.created || isUntold(card))) out[0].text = made;
      if (h.long) out.push({ type: 'cut', text: 'long', no: h.long });
      return out.map((d) => ({ ...d, hunk, ...(h.out ? { out: h.out } : {}) }));
    });
  // A file made with nothing in it: Write says so with an empty text, and of a command's there is nothing to log.
  if ((card.created || isUntold(card)) && !card.noText && !card.clip && !card.hunks?.some((h) => h.old || h.new)) return [{ type: 'hunk', text: made }, { type: 'notext', text: 'empty' }];
  return (card.hunks ?? []).flatMap((h, hunk) => pairDiff(h, !!card.created).map((d) => ({ ...d, hunk, ...(h.out ? { out: h.out } : {}) })));
}

/** A before/after pair. */
function pairDiff(h: Hunk, created: boolean): DiffLine[] {
  if (!h.old) {
    // New content (new file or a Write without a diff): show it all as additions.
    // A file ends with a line break: that is not one more (empty) line.
    const added = h.new.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
    if (added.length > 1 && added[added.length - 1] === '') added.pop();
    return [{ type: 'hunk', text: created ? '@@ new file @@' : '@@ written @@' }, ...added.map((text, i): DiffLine => ({ type: 'add', text, no: i + 1 }))];
  }
  // Pieces of a file mostly end without a line break, which is not a change. Where only one side does, it is.
  const end = h.old.endsWith('\n') && h.new.endsWith('\n') ? '' : '\n';
  const p = structuredPatch('a', 'b', h.old + end, h.new + end, '', '', { context: 3 });
  const out: DiffLine[] = [];
  for (const hk of p.hunks) fromPatchLines(hk.oldStart, hk.newStart, fitLines(hk.lines).lines, out);
  // Line numbers are relative to the edited snippet, not the file, so leave them out.
  return out.map((d) => (d.type === 'hunk' ? { type: 'hunk', text: '@@' } : { ...d, no: undefined }));
}

export interface DiffRow {
  type: DiffLine['type'];
  text: string;
  /** Which of the lines it is, or a part of. */
  line: number;
  /** Set on the first row of a line only. */
  no?: number;
  /** A wrapped continuation of the line above. */
  cont?: boolean;
  part?: number;
  hunk?: number;
  seen?: boolean;
  out?: true;
  /** The words that changed, on a line that was edited rather than added or removed. */
  marks?: Span[];
}

/**
 * The changed words of every line: removed lines are compared with the added ones right after them. A line
 * that only had its tabs turned into spaces, or the other way round, would look the same twice: there the
 * tabs are drawn (in `texts`).
 */
function marksOf(lines: DiffLine[], texts: string[]): Map<number, Span[]> {
  const out = new Map<number, Span[]>();
  for (let i = 0; i < lines.length; ) {
    let d = i;
    while (lines[d]?.type === 'del') d++;
    let a = d;
    while (lines[a]?.type === 'add') a++;
    if (d > i && a > d) {
      const its = new Set(texts.slice(i, d));
      const both = new Set(texts.slice(d, a).filter((x) => its.has(x)));
      for (let k = i; k < a; k++) if (both.has(texts[k]) && lines[k].text.includes('\t')) texts[k] = safeText(lines[k].text).replace(/\t/g, '→ ');
      const m = changedWords(texts.slice(i, d), texts.slice(d, a));
      [...m.del, ...m.add].forEach((spans, k) => spans.length && out.set(i + k, spans));
    }
    i = Math.max(a, i + 1);
  }
  return out;
}

/**
 * Lay diff lines out as screen rows `width` columns wide. Long lines wrap instead of being
 * cut off: in a narrow side panel the end of a line is often the part worth reviewing.
 */
export function diffRows(lines: DiffLine[], width: number): DiffRow[] {
  const out: DiffRow[] = [];
  const code = (d: DiffLine) => d.type === 'add' || d.type === 'del' || d.type === 'ctx';
  // safeText again: cards saved by older versions still hold raw control sequences.
  const texts = lines.map((d) => (code(d) ? safeText(d.text).replace(/\t/g, '  ') : d.text));
  const marks = marksOf(lines, texts);
  lines.forEach((d, i) => {
    const row: Omit<DiffRow, 'text'> = { type: d.type, line: i };
    if (d.part !== undefined) row.part = d.part;
    if (d.hunk !== undefined) row.hunk = d.hunk;
    if (d.seen) row.seen = true;
    if (d.out) row.out = true;
    if (!code(d)) return void out.push({ ...row, text: texts[i], no: d.no });
    let from = 0;
    splitByWidth(texts[i], width).forEach((text, k) => {
      const to = from + text.length;
      const here = (marks.get(i) ?? []).filter(([a, b]) => a < to && b > from).map(([a, b]): Span => [Math.max(a, from) - from, Math.min(b, to) - from]);
      out.push({ ...row, text, ...(k ? { cont: true } : { no: d.no }), ...(here.length ? { marks: here } : {}) });
      from = to;
    });
  });
  return out;
}

export function diffStats(lines: DiffLine[]): { add: number; del: number } {
  let add = 0;
  let del = 0;
  for (const d of lines) {
    if (d.type === 'add') add++;
    else if (d.type === 'del') del++;
    else if (d.hidden) {
      add += d.hidden.add;
      del += d.hidden.del;
    }
  }
  return { add, del };
}

/** Plain-text rendering, used when asking a model to write flashcards about recent changes. */
export function diffText(file: string, lines: DiffLine[], maxChars: number): string {
  let s = `### ${file}\n`;
  for (const d of lines) {
    if (d.type === 'sep') {
      s += `--- edit #${d.no} ---\n`;
      continue;
    }
    if (d.type === 'cut') {
      s += d.text === 'long' ? `… ${d.no} long lines cut here\n` : `… ${d.no} more changed lines not shown\n`;
      continue;
    }
    if (d.type === 'notext') {
      s += `(${d.text === 'binary' ? 'binary file' : d.text === 'empty' ? 'empty file' : 'file too large to show'})\n`;
      continue;
    }
    const prefix = d.type === 'add' ? '+' : d.type === 'del' ? '-' : d.type === 'hunk' ? '' : ' ';
    s += prefix + d.text + '\n';
    if (s.length > maxChars) return s.slice(0, maxChars) + '\n…\n';
  }
  return s;
}
