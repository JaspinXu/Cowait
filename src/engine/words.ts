/** Which words of a changed line changed, so the eye goes there first (like git's diff-highlight). */
import { diffArrays } from 'diff';

/** Start and end of a changed stretch, as offsets into the line. */
export type Span = [from: number, to: number];

/** White space, then a word: identifiers and numbers whole, Chinese and Japanese by the character, all else one by one. */
const TOKEN = /(\s*)([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[\p{L}\p{M}\p{N}_$])+|\S|$)/gu;

interface Word {
  text: string;
  /** Where its white space starts, where the word does, and where that ends. */
  gap: number;
  from: number;
  to: number;
}

interface Line {
  text: string;
  words: Word[];
  /** How often each two characters in a row come up, white space aside. */
  pairs: Map<string, number>;
  size: number;
}

/** Lines less alike than this are two different lines, not one line edited. */
const ALIKE = 0.5;
/** Once this much of a line is new, marking it says nothing. */
const MOSTLY = 0.8;
/** Blocks past this many pairs of lines are left unmarked: nobody compares them word by word. */
const MAX_PAIRS = 2500;
/** So is a line with more words than this that came or went. Finding them takes the square of it: 8,000 held the panel up for 5 s. */
const MAX_WORDS = 300;

function read(s: string): Line {
  const words: Word[] = [];
  for (const m of s.matchAll(TOKEN)) {
    const from = m.index + m[1].length;
    if (m[0]) words.push({ text: m[2], gap: m.index, from, to: from + m[2].length });
  }
  const pairs = new Map<string, number>();
  const chars = Array.from(`\0${s.replace(/\s+/g, '')}\0`);
  for (let i = 1; i < chars.length; i++) pairs.set(chars[i - 1] + chars[i], (pairs.get(chars[i - 1] + chars[i]) ?? 0) + 1);
  return { text: s, words, pairs, size: chars.length - 1 };
}

/**
 * Two lines too long to show, cut to what changed in them and a little on both sides (fitLines in events.ts):
 * they start or end with the same words, and a mark. That is one line edited, however much of what is left is new.
 */
function sameLine(a: Line, b: Line): boolean {
  const [x, y] = [a.text, b.text];
  return (x.startsWith('… ') && x.slice(0, CONTEXT) === y.slice(0, CONTEXT)) || (x.endsWith(' …') && x.slice(-CONTEXT) === y.slice(-CONTEXT));
}
const CONTEXT = 60;

/** 0 to 1 (Dice's coefficient on character pairs). */
function alike(a: Line, b: Line): number {
  let same = 0;
  for (const [p, n] of a.pairs) same += Math.min(n, b.pairs.get(p) ?? 0);
  return (2 * same) / (a.size + b.size);
}

/** Which removed line became which added one: in order, as alike as can be. */
function match(del: Line[], add: Line[]): [number, number][] {
  if (del.length * add.length > MAX_PAIRS) return [];
  const score = del.map((d) => add.map((a) => alike(d, a) + (sameLine(d, a) ? 1 : 0))).map((row) => row.map((x) => (x >= ALIKE ? x : 0)));
  const best = Array.from({ length: del.length + 1 }, () => new Array<number>(add.length + 1).fill(0));
  for (let i = del.length - 1; i >= 0; i--) {
    for (let j = add.length - 1; j >= 0; j--) best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], score[i][j] ? score[i][j] + best[i + 1][j + 1] : 0);
  }
  const out: [number, number][] = [];
  for (let i = 0, j = 0; i < del.length && j < add.length; ) {
    if (score[i][j] && best[i][j] === score[i][j] + best[i + 1][j + 1]) out.push([i++, j++]);
    else if (best[i][j] === best[i + 1][j]) i++;
    else j++;
  }
  return out;
}

const ink = (words: Word[]) => words.reduce((n, w) => n + w.to - w.from, 0);

/** Where a run of words is. White space at the end of a line has no word after it, and is all there is to mark. */
const stretch = (run: Word[]): Span => [run[0].text ? run[0].from : run[0].gap, run[run.length - 1].to];

function compare(a: Line, b: Line): { del: Span[]; add: Span[] } {
  const del: Span[] = [];
  const add: Span[] = [];
  let [i, j, gone, come] = [0, 0, 0, 0];
  for (const p of diffArrays(a.words, b.words, { comparator: (x, y) => x.text === y.text, maxEditLength: MAX_WORDS }) ?? []) {
    const n = p.value.length;
    if (p.removed) {
      const run = a.words.slice(i, i + n);
      gone += ink(run);
      del.push(stretch(run));
      i += n;
    } else if (p.added) {
      const run = b.words.slice(j, j + n);
      come += ink(run);
      add.push(stretch(run));
      j += n;
    } else
      for (let k = 0; k < n; k++) {
        // The same word, set further in or out: mark the difference in white space, not all of it.
        // (Next to a word that came or went, the space belongs to that one.)
        const beside = k === 0 && i + j > 0;
        const [x, y] = [a.words[i++], b.words[j++]];
        if (beside) continue;
        const [gx, gy] = [x.from - x.gap, y.from - y.gap];
        if (gx > gy) del.push([x.gap + gy, x.from]);
        else if (gy > gx) add.push([y.gap + gx, y.from]);
      }
  }
  return !sameLine(a, b) && (gone > MOSTLY * ink(a.words) || come > MOSTLY * ink(b.words)) ? { del: [], add: [] } : { del, add };
}

/** A run of removed lines and the added ones in their place: the changed stretches of each line. */
export function changedWords(del: string[], add: string[]): { del: Span[][]; add: Span[][] } {
  const out = { del: del.map((): Span[] => []), add: add.map((): Span[] => []) };
  if (!del.length || !add.length) return out;
  const x = del.map(read);
  const y = add.map(read);
  for (const [i, j] of match(x, y)) {
    const m = compare(x[i], y[j]);
    out.del[i] = m.del.filter((s) => s[1] > s[0]);
    out.add[j] = m.add.filter((s) => s[1] > s[0]);
  }
  return out;
}
