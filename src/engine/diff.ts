/** Turn a review card into displayable diff lines. */
import { structuredPatch } from 'diff';
import { safeText, type EditInfo } from '../events.js';
import { splitByWidth } from '../text.js';

export interface DiffLine {
  /**
   * `sep` starts the next edit on a card that holds several edits to one file. `cut` ends an edit
   * too large to log whole: `no` lines of it are not shown. `notext` stands for a file shown without
   * its text; `text` says why ('binary' or 'large').
   */
  type: 'add' | 'del' | 'ctx' | 'hunk' | 'sep' | 'cut' | 'notext';
  text: string;
  /** Line number in the new file (or old file for deletions), when known. For `sep`: the edit's number. */
  no?: number;
  /** For `cut`: the added and removed lines not shown, so `diffStats` gives the real totals. */
  hidden?: { add: number; del: number };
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
 */
export function cardDiff(card: EditInfo & { more?: EditInfo[]; older?: number }): DiffLine[] {
  const skipped = card.older ?? 0;
  const out: DiffLine[] = skipped ? [{ type: 'sep', text: '', no: skipped + 1 }] : [];
  out.push(...editDiff(card));
  (card.more ?? []).forEach((e, i) => {
    out.push({ type: 'sep', text: '', no: skipped + i + 2 });
    out.push(...editDiff(e));
  });
  return out;
}

/** An edit's lines; one too large to log whole ends with a `cut` line. */
function editDiff(card: EditInfo): DiffLine[] {
  const out = shownDiff(card);
  if (card.noText) out.push({ type: 'notext', text: card.noText });
  const c = card.clip;
  if (c && c.add + c.del > 0) out.push({ type: 'cut', text: '', no: c.add + c.del, hidden: { add: c.add, del: c.del } });
  return out;
}

function shownDiff(card: EditInfo): DiffLine[] {
  const out: DiffLine[] = [];
  if (card.patch?.length) {
    for (const h of card.patch) fromPatchLines(h.oldStart, h.newStart, h.lines, out);
    // A new file a command made: the same header as one Claude wrote with its Write tool.
    if (card.created && out[0]?.type === 'hunk') out[0] = { type: 'hunk', text: '@@ new file @@' };
    return out;
  }
  for (const h of card.hunks ?? []) {
    if (!h.old) {
      // New content (new file or a Write without a diff): show it all as additions.
      out.push({ type: 'hunk', text: card.created ? '@@ new file @@' : '@@ written @@' });
      // A file ends with a line break: that is not one more (empty) line.
      const added = h.new.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
      if (added.length > 1 && added[added.length - 1] === '') added.pop();
      added.forEach((text, i) => out.push({ type: 'add', text, no: i + 1 }));
      continue;
    }
    const p = structuredPatch('a', 'b', h.old.endsWith('\n') ? h.old : h.old + '\n', h.new.endsWith('\n') ? h.new : h.new + '\n', '', '', { context: 3 });
    // Line numbers are relative to the edited snippet, not the file, so leave them out.
    for (const hk of p.hunks) {
      const tmp: DiffLine[] = [];
      fromPatchLines(hk.oldStart, hk.newStart, hk.lines, tmp);
      out.push(...tmp.map((d) => (d.type === 'hunk' ? { type: 'hunk' as const, text: '@@' } : { ...d, no: undefined })));
    }
  }
  return out;
}

export interface DiffRow {
  type: DiffLine['type'];
  text: string;
  /** Set on the first row of a line only. */
  no?: number;
  /** A wrapped continuation of the line above. */
  cont?: boolean;
}

/**
 * Lay diff lines out as screen rows `width` columns wide. Long lines wrap instead of being
 * cut off: in a narrow side panel the end of a line is often the part worth reviewing.
 */
export function diffRows(lines: DiffLine[], width: number): DiffRow[] {
  const out: DiffRow[] = [];
  for (const d of lines) {
    if (d.type === 'hunk' || d.type === 'sep' || d.type === 'cut' || d.type === 'notext') {
      out.push({ type: d.type, text: d.text, no: d.no });
      continue;
    }
    // safeText again: cards saved by older versions still hold raw control sequences.
    splitByWidth(safeText(d.text).replace(/\t/g, '  '), width).forEach((text, i) =>
      out.push(i === 0 ? { type: d.type, text, no: d.no } : { type: d.type, text, cont: true }),
    );
  }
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
      s += `… ${d.no} more changed lines not shown\n`;
      continue;
    }
    if (d.type === 'notext') {
      s += `(${d.text === 'binary' ? 'binary file' : 'file too large to show'})\n`;
      continue;
    }
    const prefix = d.type === 'add' ? '+' : d.type === 'del' ? '-' : d.type === 'hunk' ? '' : ' ';
    s += prefix + d.text + '\n';
    if (s.length > maxChars) return s.slice(0, maxChars) + '\n…\n';
  }
  return s;
}
