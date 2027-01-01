import React, { useEffect, useMemo, useRef, useState } from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { Box, Text } from 'ink';
import stringWidth from 'string-width';
import { busySessions, keyOf, partsOf, pendingCards, recordNote, turnByKey, type ReviewCard, type State, type TurnMeta } from '../engine/state.js';
import { movedBy } from '../engine/follow.js';
import { applyVerdict, isSkim, reopenCard } from '../engine/economy.js';
import { cardDiff, diffRows, diffStats, type DiffLine, type DiffRow } from '../engine/diff.js';
import { addNote, undoText, withdrawNote, type UndoWhat } from '../feedback.js';
import { editor } from '../editor.js';
import { dropChange, fileOf, mtimeOf, nameOf, stillHolds, undo, type HunkRef, type Refusal, type Undone } from '../undo.js';
import { hunksOf, isUntold, safeText } from '../events.js';
import { normPath } from '../paths.js';
import { errorCode } from '../fsutil.js';
import { AGENTS } from '../agents.js';
import { t, fmtAgo, fmtDur, type Key, type Lang } from '../i18n.js';
import { relaxed } from '../config.js';
import { InputLine, Para, fit, newNoteId, useDoneTyping, useHint, useLine, useRefState, type ModeProps, useKeys } from './common.js';
import { Click, KEY, pressKey } from './mouse.js';
import { TODAY_H, Today } from './Today.js';
import { PIP_H, WithPip } from './Pip.js';

// ---------------------------------------------------------------- honest reading time

/**
 * How long each card's current content has actually been on screen, summed over every visit, and which
 * of its changes were. Kept outside the component so it survives the review tab being swapped out (help,
 * other tabs). Only what you looked at counts as reviewed; a file approved unseen (by `y` in a blink, as
 * part of a whole turn, or with a change further down that you never scrolled to) is approved but not
 * counted.
 */
const dwell = new Map<string, number>();
const inSight = new Map<string, Set<string>>();
/** What was opened in the editor, and whether that was what the card is about: then what it leaves out was there to see. */
const opened = new Map<string, boolean>();
let showing: { key: string; since: number } | null = null;

function startDwell(key: string): void {
  stopDwell();
  showing = { key, since: Date.now() };
}

function stopDwell(): void {
  if (!showing) return;
  dwell.set(showing.key, (dwell.get(showing.key) ?? 0) + Date.now() - showing.since);
  showing = null;
  for (const all of [dwell, inSight, opened]) if (all.size > 500) all.delete(all.keys().next().value!);
}

/** What is on screen is new to you as of now. */
function restartDwell(): void {
  if (!showing) return;
  dwell.delete(showing.key);
  showing.since = Date.now();
}

function shownMs(key: string): number {
  return (dwell.get(key) ?? 0) + (showing?.key === key ? Date.now() - showing.since : 0);
}

/** Edits to the file in this turn, including older ones the card no longer shows. */
const parts = (c: ReviewCard) => 1 + (c.more?.length ?? 0) + (c.older ?? 0);
/**
 * A new edit folded into the card is new content: its reading clock starts over. The time of the
 * latest edit is part of it: a command's change takes the place of the one before, and the number
 * of edits stays the same. So is the number of changes: one of them can be taken back. And that of
 * the ones you have read, which are shown apart.
 */
const contentKey = (c: ReviewCard) => {
  const edits = partsOf(c);
  const hunks = edits.flatMap(hunksOf);
  const read = edits.filter((e) => e.seen).length + hunks.filter((h) => 'seen' in h && h.seen).length;
  return [c.id, parts(c), hunks.length, read, c.last ?? c.t].join(':');
};
/** What there is to read: all of it, or what is new since you last decided on the file. */
const toRead = (lines: DiffLine[]) => {
  const fresh = lines.filter((l) => !l.seen && l.type !== 'sep');
  return fresh.length ? fresh : lines;
};
/** A paragraph of a text is one line, and takes as long to read as the lines of code it would fill. */
const LINE = 100;
const changedLines = (c: ReviewCard) =>
  toRead(cardDiff(c)).reduce((n, l) => n + (l.hidden ? l.hidden.add + l.hidden.del : l.type === 'add' || l.type === 'del' ? Math.max(1, Math.ceil(l.text.length / LINE)) : 0), 0);

const nameIn = (x: { part?: number; hunk?: number }) => `${x.part}/${x.hunk}`;
/** The lines that show a change: those it put in or, where it put in none, those it took out. What was there before is not what is new. */
function telling(lines: DiffLine[]) {
  const puts = new Set(lines.filter((l) => l.type === 'add').map(nameIn));
  return (x: { type: string; part?: number; hunk?: number }) => x.hunk !== undefined && (x.type === 'add' || (x.type === 'del' && !puts.has(nameIn(x))));
}
/** A long line starts with what was there before: of one that has words marked as new, the rows with those. */
function newIn(rows: DiffRow[]) {
  const marked = new Set(rows.filter((r) => r.marks).map((r) => r.line));
  return (r: DiffRow) => r.type !== 'add' || !!r.marks || !marked.has(r.line);
}
/** The changes on a card, but for those you have read, that never were on screen. */
function unseen(c: ReviewCard): Set<string> {
  const seen = inSight.get(contentKey(c));
  const lines = cardDiff(c);
  return new Set(
    lines
      .filter(telling(lines))
      .filter((l) => !l.seen)
      .map(nameIn)
      .filter((x) => !seen?.has(x)),
  );
}

/** Not all of what is still to be read is on the card: too long for the log, not text, or an edit it had to let go of. */
const leavesOut = (c: ReviewCard) => !!c.missed || partsOf(c).some((e) => !e.seen && (e.clip || e.noText || e.patch?.some((h) => h.long && !h.seen)));

/** Decided on now, was it read? If not, why. */
function unreadBecause(c: ReviewCard): { why: Key; n: number } | null {
  if (c.rest) return { why: 'rv_unread', n: 0 };
  if (isSkim(changedLines(c), shownMs(contentKey(c)))) return { why: 'rv_skim', n: 0 };
  const n = unseen(c).size;
  if (n) return { why: 'rv_unseen', n };
  const o = leavesOut(c) ? opened.get(contentKey(c)) : true;
  return o ? null : { why: o === false ? 'rv_opened_later' : 'rv_unopened', n: 0 };
}

/** You have read what the card held when it was `was`: as much of it as was on screen, for long enough. What it leaves out is another matter. */
function readAlready(card: ReviewCard, was: ReviewCard): void {
  if (isSkim(changedLines(was), shownMs(contentKey(was)))) return;
  const not = unseen(was);
  const inFile = !!opened.get(contentKey(was)); // where all of it is
  const read = new Set(partsOf(was).flatMap((e, part) => hunksOf(e).flatMap((h, hunk) => (not.has(nameIn({ part, hunk })) || ('long' in h && h.long && !inFile) ? [] : [keyOf(e, h)]))));
  for (const e of partsOf(card)) {
    for (const h of e.patch ?? []) if (read.has(keyOf(e, h))) h.seen = true;
    const all = !(e.clip || e.noText) || inFile;
    if (all && hunksOf(e).length && hunksOf(e).every((h) => read.has(keyOf(e, h)))) e.seen = true;
  }
}

// ---------------------------------------------------------------- taking a change back

/** The last change taken back, for `u`. Outside the component, like the reading time. */
let taken: { card: ReviewCard; undone: Undone; what: UndoWhat; noteId?: string; /** What the card said you had written, after that. */ note?: string; t: number } | null = null;

/** A change was taken back just now: the panel stays on this tab a little longer, where `u` is. */
export const justUndone = (now = Date.now()) => !!taken && now - taken.t < 10_000;

/** Where `x` has got to: choosing one of several changes, then the reason. */
interface UndoStep {
  /** The card as you were looking at it: anything newer has to be seen first. */
  card: ReviewCard;
  /** The reason is being typed: for this change, or (no `pick`) for all of the file's. */
  why?: { pick?: HunkRef; no: Refusal | null; /** It goes back to the last commit. */ commit: boolean; /** Claude changed the file since you pressed Enter. */ again?: boolean };
}

/** Changed by a command: what is shown, and what goes, is all that differs from a commit. */
const byCommand = (c: ReviewCard) => partsOf(c).some((e) => e.kind === 'shell');

/** What to know before Enter: said right above the line you type on, where no message covers it. */
function undoWarnings(c: ReviewCard, why: NonNullable<UndoStep['why']>): Key[] {
  const command = why.pick ? partsOf(c)[why.pick.part].kind === 'shell' : byCommand(c);
  const scope: Key[] = why.no || !command ? [] : [!why.commit ? 'rv_undo_before' : why.pick ? 'rv_undo_part' : 'rv_undo_commit'];
  return why.again ? ['rv_undo_again', ...scope] : scope;
}

// ---------------------------------------------------------------- grouping

export interface TurnGroup {
  key: string;
  meta?: TurnMeta;
  /** Every card of the turn, reviewed or not, in the order the files were first touched. */
  cards: ReviewCard[];
  pending: ReviewCard[];
}

const turnKeyOf = (c: ReviewCard) => c.turn ?? `legacy:${c.sid}`;

/**
 * The line to open the file at: the first added line from where you have scrolled to (what you are
 * looking at), else the first added line, else the first numbered one.
 */
export function lineToOpen(rows: { type: string; no?: number; cont?: boolean }[], from: number): number {
  const numbered = (r: { type: string; no?: number; cont?: boolean }) => !r.cont && r.no !== undefined;
  const at = rows.slice(from).find((r) => r.type === 'add' && numbered(r)) ?? rows.find((r) => r.type === 'add' && numbered(r));
  return at?.no ?? rows.find((r) => (r.type === 'ctx' || r.type === 'del') && numbered(r))?.no ?? 1;
}

/** Turns that still have something to review, newest first: what Claude just did is freshest in mind. */
export function reviewGroups(s: State): TurnGroup[] {
  const pend = pendingCards(s);
  const keys = new Set(pend.map(turnKeyOf));
  const groups: TurnGroup[] = [];
  for (const key of keys) {
    const cards = s.review.filter((c) => turnKeyOf(c) === key).sort((a, b) => a.t - b.t);
    groups.push({ key, meta: turnByKey(s, key), cards, pending: cards.filter((c) => c.status === 'new') });
  }
  const start = (g: TurnGroup) => g.meta?.start ?? g.cards[0]?.t ?? 0;
  return groups.sort((a, b) => start(b) - start(a));
}

function rel(file: string, cwd: string): string {
  if (cwd && normPath(file).startsWith(normPath(cwd) + '/')) {
    const r = path.relative(cwd, file);
    if (r && !r.startsWith('..')) return r.replace(/\\/g, '/');
  }
  return file.replace(/\\/g, '/');
}

const short = (s: string, n: number) => (Array.from(s).length > n ? Array.from(s).slice(0, n - 1).join('') + '…' : s);

const baseName = (f: string) => safeText(f.replace(/\\/g, '/').split('/').pop() || f);

const MARK: Record<string, [string, string]> = {
  new: ['●', 'yellow'],
  ok: ['✓', 'green'],
  flag: ['✎', 'cyan'],
  skip: ['–', 'gray'],
  quick: ['·', 'gray'],
  undone: ['✗', 'red'],
};

type ChipRow = { card: ReviewCard; label: string }[];

/** Lay a turn's files out as chips on at most `maxLines` lines (the rest become "+N"). */
function layoutChips(cards: ReviewCard[], width: number, maxLines: number, nameOf: (c: ReviewCard) => string): { lines: ChipRow[]; hidden: number } {
  const lines: ChipRow[] = [[]];
  let used = 0;
  let hidden = 0;
  for (const card of cards) {
    const label = nameOf(card);
    const w = stringWidth(label) + 4;
    if (used + w > width - 4 && lines[lines.length - 1].length) {
      if (lines.length >= maxLines) {
        hidden++;
        continue;
      }
      lines.push([]);
      used = 0;
    }
    lines[lines.length - 1].push({ card, label });
    used += w;
  }
  return { lines, hidden };
}

/** A turn's files as chips; the current file is highlighted. A click opens that file. */
function Chips({ lines, hidden, current, pick }: { lines: ChipRow[]; hidden: number; current?: string; pick: (id: string) => void }) {
  return (
    <Box flexDirection="column">
      {lines.map((row, i) => (
        <Box key={i} height={1} overflow="hidden">
          {row.map(({ card, label }) => {
            const [mark, color] = MARK[card.undone ? 'undone' : card.quick ? 'quick' : card.status];
            const on = card.id === current;
            return (
              <Click key={card.id} flexShrink={0} onClick={() => pick(card.id)}>
                <Text>
                  <Text color={color}>{mark} </Text>
                  <Text inverse={on} bold={on} color={on ? 'cyan' : card.status === 'new' ? undefined : 'gray'}>
                    {label}
                  </Text>
                  {'  '}
                </Text>
              </Click>
            );
          })}
          {i === lines.length - 1 && hidden ? (
            <Box flexShrink={0}>
              <Text color="gray">+{hidden}</Text>
            </Box>
          ) : null}
        </Box>
      ))}
    </Box>
  );
}

/** Claude is still working on this turn (not just a turn that never got its Stop). */
function isRunning(m: TurnMeta | undefined, st: State): boolean {
  const session = m ? st.sessions[m.sid] : undefined;
  return !!m && !m.end && session?.status !== 'idle' && session?.turnStart === m.start;
}

function turnLine(g: TurnGroup, st: State, lang: Lang, now: number, manyProjects: boolean): string {
  const m = g.meta;
  const start = m?.start ?? g.cards[0].t;
  const bits: string[] = [];
  const running = isRunning(m, st);
  // Several coding agents in use: say whose turn it was.
  if (st.agents.length > 1) bits.push(AGENTS[m?.agent ?? 'claude'].name);
  bits.push(running ? t(lang, 'rv_running') : t(lang, 'rv_ago', { t: fmtAgo(now - (m?.end ?? g.cards[g.cards.length - 1].last ?? start), lang) }));
  if (m?.end) bits.push(t(lang, 'rv_took', { t: fmtDur(m.end - m.start) }));
  if (m?.pass) bits.push(t(lang, 'rv_pass'));
  else if (m?.fail) bits.push(t(lang, 'rv_fail'));
  bits.push(t(lang, 'rv_files', { n: g.cards.length }));
  if (manyProjects) bits.push(safeText(path.basename(g.cards[0].cwd)));
  return bits.join(' · ');
}

/** A line with its changed words standing out. */
function Words({ row }: { row: DiffRow }) {
  if (!row.marks || row.seen) return <>{row.text}</>;
  let at = 0;
  return (
    <>
      {row.marks.map(([from, to]) => {
        const before = row.text.slice(at, from);
        at = to;
        return (
          <React.Fragment key={from}>
            {before}
            <Text inverse>{row.text.slice(from, to)}</Text>
          </React.Fragment>
        );
      })}
      {row.text.slice(at)}
    </>
  );
}

// ---------------------------------------------------------------- component

export function Review({ st, update, cfg, lang, active, blocked, width, height, now, busy, setTyping, setup, setupCmd = 'cowait install', setupNotes, demoKey, toast, setHint, focusTurn, clearFocus, leave }: ModeProps) {
  const groups = useMemo(() => reviewGroups(st), [st.review, st.turns]);
  const flat = useMemo(() => groups.flatMap((g) => g.pending), [groups]);
  const [sel, setSel, selRef] = useRefState<string | null>(null);
  const [scroll, setScroll] = useState(0);
  const line = useLine();
  /** The card a note is being written on, as it was then. */
  const noteCard = useRef<{ card: ReviewCard; at?: string } | null>(null);
  const [undoing, setUndoing, undoingRef] = useRefState<UndoStep | null>(null);
  useDoneTyping(() => line.isOpen() || undoingRef.current !== null, setTyping);

  // "Claude finished → Enter": open that turn.
  useEffect(() => {
    if (!focusTurn) return;
    const g = groups.find((x) => x.key === focusTurn);
    if (g?.pending[0]) {
      setSel(g.pending[0].id);
      setScroll(0);
    }
    clearFocus();
  }, [focusTurn]);

  const card = flat.find((c) => c.id === sel) ?? flat[0];
  // Stay on the card that is on screen: a newer turn sorts before it, and the key you press for
  // this one must not land on that one.
  useEffect(() => {
    if (card && !flat.some((c) => c.id === selRef.current)) setSel(card.id);
  }, [card?.id]);
  const group = card ? groups.find((g) => g.key === turnKeyOf(card)) : undefined;
  const ck = card ? contentKey(card) : '';

  // Count reading time only while this card is on screen.
  useEffect(() => {
    if (!ck) return;
    startDwell(ck);
    return () => stopDwell();
  }, [ck]);

  const lines = useMemo(() => (card ? cardDiff(card) : []), [ck]);
  const stats = useMemo(() => diffStats(toRead(lines)), [lines]);
  const textW = Math.max(10, width - 8);
  const rows = useMemo(() => diffRows(lines, textW), [lines, textW]);
  const manyProjects = new Set(flat.map((c) => normPath(c.cwd))).size > 1;

  const restOf = (c: ReviewCard) => (c.rest ? t(lang, 'rv_rest_file', { n: c.rest.n }) : '');
  // Title, turn line and the file's name on top, what you said of it, and the other files of the turn when there is room for them.
  const under = height - 3 - (card?.note ? 1 : 0);
  const chips = group && group.cards.length > 1 && under >= 5 ? layoutChips(group.cards, width - 1, height >= 18 ? 2 : 1, (c) => restOf(c) || baseName(c.file)) : null;
  const space = under - (chips?.lines.length ?? 0);
  // The line below says that there is more, or is the one you type on. Never more rows than there are: what the
  // pane cuts off was not on screen.
  const warnings = undoing?.why ? undoWarnings(undoing.card, undoing.why) : [];
  const view = Math.max(0, space - 1 - warnings.length);
  const maxScroll = Math.max(0, rows.length - view);
  const sc = Math.min(scroll, maxScroll);
  const shownRows = rows.slice(sc, sc + view);

  // Claude changed the file while you had it open: what is new comes into sight, if that is further up.
  const before = useRef<{ id?: string; lines: DiffLine[] }>({ lines });
  const jumping = useRef(false);
  useEffect(() => {
    const was = before.current;
    before.current = { id: card?.id, lines };
    if (!card || was.id !== card.id || (line.isOpen() && !undoingRef.current)) return;
    const same = (a: DiffLine, b?: DiffLine) => a.type === b?.type && a.text === b.text && a.seen === b.seen;
    const first = rows.findIndex((r) => !same(lines[r.line], was.lines[r.line]));
    if (first >= 0 && first < sc) {
      jumping.current = true;
      setScroll(first);
    }
  }, [lines]);
  useEffect(() => {
    // Where it is about to jump away from never got to the screen.
    if (jumping.current) return void (jumping.current = false);
    if (ck) inSight.set(ck, new Set([...(inSight.get(ck) ?? []), ...shownRows.filter(telling(lines)).filter(newIn(rows)).map(nameIn)]));
  }, [ck, rows, sc, view]);

  /** The card to show after `id` leaves the queue: the next one, else the one before. */
  const neighbour = (id: string, list = flat): string | null => {
    const i = list.findIndex((c) => c.id === id);
    if (i < 0) return list[0]?.id ?? null;
    return list[i + 1]?.id ?? list[i - 1]?.id ?? null;
  };

  const go = (d: number) => {
    if (!card) return;
    const i = flat.findIndex((c) => c.id === card.id);
    const next = flat[Math.max(0, Math.min(flat.length - 1, i + d))];
    if (next) setSel(next.id);
    setScroll(0);
  };

  const goTurn = (d: number) => {
    if (!group) return;
    const gi = groups.findIndex((g) => g.key === group.key);
    const g = groups[Math.max(0, Math.min(groups.length - 1, gi + d))];
    if (g?.pending[0]) setSel(g.pending[0].id);
    setScroll(0);
  };

  /** o (or a click on the file's name): the file in your editor, at the change. */
  const openFile = () => {
    if (!card) return;
    const file = fileOf(card);
    if (card.rest) return toast(t(lang, 'rv_only_names'), 'yellow');
    if (card.odd || !fs.existsSync(file)) return toast(t(lang, 'rv_open_gone'), 'yellow');
    const at = lineToOpen(rows, sc);
    const cmd = editor.command(file, at, cfg.editor);
    if (!cmd) return toast(t(lang, 'rv_open_none'), 'yellow');
    void editor.open(cmd).then((r) => {
      if (r !== 'ok') return toast(t(lang, 'rv_open_fail', { name: cmd.name, line: at }), 'yellow');
      const newer = st.review.some((c) => c.id !== card.id && normPath(c.file) === normPath(card.file) && (c.last ?? c.t) >= (card.last ?? card.t));
      const same = !leavesOut(card) || stillHolds(card, newer);
      opened.set(ck, same);
      toast(t(lang, same ? 'rv_open_ok' : 'rv_open_later', { name: cmd.name, line: at }), same ? 'cyan' : 'yellow');
    });
  };

  // After a long session the queue can hold dozens of files. S twice clears it, counted as skipped
  // (not reviewed), so coverage stays honest. One S only asks; any other key forgets the request.
  const skipAllAsked = useRef(0);
  const skipAll = () => {
    if (Date.now() - skipAllAsked.current > 4000) {
      skipAllAsked.current = Date.now();
      toast(t(lang, 'rv_skip_all_ask', { n: flat.length }), 'yellow');
      return;
    }
    skipAllAsked.current = 0;
    const ids = flat.map((c) => c.id);
    update((s) => {
      for (const id of ids) applyVerdict(s, id, 'skip');
    });
    toast(t(lang, 'rv_skip_all_done', { n: ids.length }), 'gray');
    setScroll(0);
  };

  const verdict = (v: 'ok' | 'skip') => {
    if (!card) return;
    const unread = v === 'ok' ? unreadBecause(card) : null;
    let gain = 0;
    const next = neighbour(card.id);
    update((s) => {
      const c = s.review.find((x) => x.id === card.id);
      if (c && unread) readAlready(c, card);
      gain = applyVerdict(s, card.id, v, { quick: !!unread });
    });
    setSel(next);
    if (v === 'skip') toast(t(lang, 'rv_skip'), 'gray');
    else if (unread) toast(t(lang, unread.why, { n: unread.n }), 'yellow');
    else toast(gain ? t(lang, 'rv_ok', { n: gain }) : t(lang, 'rv_ok_paid'), 'green');
    setScroll(0);
  };

  /** Approve every waiting file of this turn. Files you have read count; unseen ones are approved unread. */
  const approveTurn = () => {
    if (!group) return;
    const todo = group.pending.map((c) => ({ id: c.id, was: c, quick: !!unreadBecause(c) }));
    const rest = flat.filter((c) => !todo.some((x) => x.id === c.id));
    const after = groups.slice(groups.findIndex((g) => g.key === group.key) + 1).find((g) => g.pending.length)?.pending[0]?.id;
    let gain = 0;
    update((s) => {
      for (const x of todo) {
        const c = s.review.find((y) => y.id === x.id);
        if (c && x.quick) readAlready(c, x.was);
        gain += applyVerdict(s, x.id, 'ok', { quick: x.quick });
      }
    });
    setSel(after ?? rest[0]?.id ?? null);
    const unread = todo.filter((x) => x.quick).length;
    const read = todo.length - unread;
    toast(
      !unread ? t(lang, 'rv_turn_all', { n: read, e: gain }) : !read ? t(lang, 'rv_turn_none', { n: unread }) : t(lang, 'rv_turn_some', { r: read, e: gain, q: unread }),
      unread ? 'yellow' : 'green',
    );
    setScroll(0);
  };

  const submitNote = (raw: string): void | false => {
    const text = raw.trim();
    const target = noteCard.current;
    setTyping(false);
    if (!target || !text) return;
    const { id, sid } = target.card;
    const file = rel(target.card.file, target.card.cwd);
    // Relay off: the flag and its note stay here. Nothing is queued, or Claude would get it
    // the day relaying is turned back on, attached to some unrelated task.
    const relay = cfg.feedback;
    const noteId = newNoteId();
    const at = Date.now();
    const cwd = target.card.cwd || undefined;
    if (relay)
      try {
        addNote({ id: noteId, t: at, text, file, at: target.at, cardId: id, cwd, sid });
      } catch (e) {
        setTyping(true);
        toast(t(lang, 'note_unsent', { e: errorCode(e) }), 'red');
        return false;
      }
    let gain = 0;
    let more = false;
    // The same rule as y: a note on a file you did not read all of is sent, not paid.
    const quick = !!unreadBecause(target.card);
    const next = neighbour(id);
    update((s) => {
      if (relay) recordNote(s, { id: noteId, t: at, text, file, cwd });
      const c = s.review.find((x) => x.id === id);
      more = !!c && c.status === 'new' && contentKey(c) !== contentKey(target.card);
      if (c) readAlready(c, target.card);
      // Told nobody, it is nowhere but on the card.
      const kept = relay || !c?.note ? text : `${c.note} · ${text}`;
      if (!more) gain = applyVerdict(s, id, 'flag', { note: kept, noteId: relay ? noteId : undefined, quick });
      else c!.note = kept;
    });
    setScroll(0);
    if (more) {
      // Claude changed the file while you were writing: that was not on screen yet when you began, and typing is not reading.
      restartDwell();
      return toast(t(lang, 'rv_queued_more'), 'yellow');
    }
    if (selRef.current === id) setSel(next);
    if (!relay) toast(t(lang, quick ? 'rv_flag_local_quick' : 'rv_flag_local', { n: gain }), 'yellow');
    else toastQueued(sid, quick, gain);
  };

  /** The note waits for the session that made the change, so that session decides when Claude sees it. */
  const toastQueued = (sid: string, quick: boolean, gain: number) => {
    const owner = sid ? st.sessions[sid] : undefined;
    const soon = owner ? owner.status !== 'idle' : busy;
    const whose = owner && (owner.agent ?? 'claude');
    if (quick) toast(t(lang, 'rv_queued_quick', {}, whose), 'yellow');
    else toast(t(lang, soon ? 'rv_queued_busy' : 'rv_queued_idle', { n: gain }, whose), 'cyan');
  };

  /**
   * The lines of a long change on screen right now, so that "why this?" says which: where they are by now, not
   * where they were before the next edit. Nothing when all of it fits, or when that cannot be told.
   */
  const onScreen = (): string | undefined => {
    if (!card || rows.length <= view) return undefined;
    const edits = partsOf(card);
    const spans: { of: string; from: number; to: number }[] = [];
    for (const r of shownRows) {
      if (r.no === undefined || r.part === undefined || (r.type !== 'add' && r.type !== 'ctx')) continue;
      const later = edits.slice(r.part + 1);
      const by = later.every((e, i) => e.from !== undefined && e.from === edits[r.part! + i].left) ? movedBy(later, r.no - 1, r.no - 1) : null;
      if (by === null) return undefined;
      const [of, no] = [`${r.part}/${r.hunk}`, r.no + by];
      const last = spans[spans.length - 1];
      if (last?.of === of) last.to = no;
      else spans.push({ of, from: no, to: no });
    }
    if (!spans.length) return undefined;
    const said = spans.map((s) => (s.from === s.to ? `${s.from}` : `${s.from}-${s.to}`));
    return `${said.length === 1 && !said[0].includes('-') ? 'line' : 'lines'} ${said.slice(0, 3).join(', ')}`;
  };

  // ---------------------------------------------------------------- x and u

  /** What you are writing, or about to undo, is about the file on screen: no click takes another one there meanwhile. */
  const busyHere = () => undoingRef.current !== null || line.isOpen();

  const endUndo = () => {
    setUndoing(null);
    setTyping(false);
  };

  /** The changes on screen that can be picked by number. A new file only goes as a whole. */
  const choices: HunkRef[] = [];
  if (undoing && !undoing.why && card?.id === undoing.card.id)
    for (const r of shownRows) {
      const e = r.part === undefined ? undefined : partsOf(card)[r.part];
      if (!e || r.part === undefined || r.hunk === undefined || e.created || isUntold(e) || choices.length === 9) continue;
      if (!choices.some((c) => c.part === r.part && c.hunk === r.hunk)) choices.push({ part: r.part, hunk: r.hunk });
    }

  /** x: one change goes straight on to the reason; of several, which one comes first. */
  const startUndo = () => {
    if (!card) return;
    if (card.rest) return toast(t(lang, 'rv_only_names'), 'yellow');
    if (partsOf(card).reduce((n, e) => n + (e.created ? 1 : hunksOf(e).length), 0) < 2) return askWhy(card);
    setUndoing({ card });
    setTyping(true);
  };

  const askWhy = (c: ReviewCard, pick?: HunkRef) => {
    if (!goWhy(c, pick)) return;
    line.open();
    setTyping(true);
  };

  /** On to the reason; `no`: Claude will have to do it. False when there is nothing to go on to: no file, or relay is off. */
  const goWhy = (c: ReviewCard, pick: HunkRef | undefined, { no, commit } = undo.look(c, pick), again = false): boolean => {
    if (no === 'gone' || (no && !cfg.feedback)) {
      endUndo();
      toast(t(lang, no === 'gone' ? 'rv_open_gone' : 'rv_undo_off'), 'yellow');
      return false;
    }
    setUndoing({ card: c, why: { pick, no, commit, again } });
    return true;
  };

  /** Claude changed the file again since `x`: the same change on the card as it is now, if it still has it. */
  const pickAgain = (was: ReviewCard, c: ReviewCard, pick: HunkRef): HunkRef | undefined => {
    const from = partsOf(was)[pick.part];
    const key = keyOf(from, hunksOf(from)[pick.hunk]);
    const same = partsOf(c).flatMap((e, part) => hunksOf(e).flatMap((h, hunk) => (keyOf(e, h) === key ? [{ part, hunk }] : [])));
    return same.length === 1 ? same[0] : undefined;
  };

  const submitUndo = (raw: string): void | false => {
    const step = undoingRef.current;
    const c = flat.find((x) => x.id === step?.card.id);
    if (!step?.why || !c) return endUndo();
    let { pick, no } = step.why;
    if (contentKey(c) !== contentKey(step.card)) {
      const now = pick && pickAgain(step.card, c, pick);
      if (pick && !now) {
        // Never the whole file in place of the one change that was picked.
        toast(t(lang, 'rv_undo_lost'), 'yellow');
        return endUndo();
      }
      return goWhy(c, now, undefined, true) ? false : undefined;
    }
    const r = no ? null : undo.apply(c, pick);
    if (r && !r.ok) {
      if (r.why === 'error') toast(t(lang, 'rv_undo_fail', { e: r.code }), 'red');
      else if (!goWhy(c, pick, { no: r.why, commit: false })) return;
      return false;
    }

    const why = raw.trim();
    const edits = partsOf(c);
    const what: UndoWhat = {
      did: r ? 'done' : 'ask',
      one: pick && nameOf(hunksOf(edits[pick.part])[pick.hunk], r?.line),
      created: !pick && !!c.created && !!c.left && !isUntold(c) && r?.after !== '',
      commit: !!r?.committed,
      still: !!r?.still,
      shell: pick && edits[pick.part].kind === 'shell',
      untold: !pick && (isUntold(c) || (!!c.created && !c.left)),
    };
    const at = Date.now();
    let noteId: string | undefined;
    let unsent = '';
    if (cfg.feedback)
      try {
        noteId = tell(c, what, why, at);
      } catch (e) {
        unsent = errorCode(e);
        if (!r) {
          toast(t(lang, 'note_unsent', { e: unsent }), 'red');
          return false;
        }
      }

    const ms = shownMs(contentKey(c));
    const quick = !!unreadBecause(c);
    const notYet = unseen(c);
    const next = neighbour(c.id);
    let gain = 0;
    let whole = true;
    let said: string | undefined;
    update((s) => {
      if (noteId) recordNote(s, { id: noteId, t: at, text: why, file: rel(c.file, c.cwd), cwd: c.cwd || undefined });
      if (r) wrote(s, r.undone.file, r.undone.now, r.undone.mtime);
      const x = s.review.find((y) => y.id === c.id);
      if (!x) return;
      const names = () => partsOf(x).flatMap((e, part) => hunksOf(e).map((h, hunk) => ({ h, name: nameIn({ part, hunk }) })));
      const left = names().filter((y) => notYet.has(y.name)).map((y) => y.h);
      // Told nobody, what you wrote is nowhere but on the card.
      const note = noteId || !x.note ? why : [x.note, why].filter(Boolean).join(' · ');
      if (pick && dropChange(x, pick, r ? { before: r.before, after: r.after ?? '' } : undefined)) {
        // The others are still to be decided on, and as read as they were.
        dwell.set(contentKey(x), ms);
        inSight.set(contentKey(x), new Set(names().filter((y) => !left.includes(y.h)).map((y) => y.name)));
        const o = opened.get(contentKey(c));
        if (o !== undefined) opened.set(contentKey(x), o);
        if (!noteId && why) x.note = note;
        said = x.note;
        whole = false;
        return;
      }
      if (r) x.now = r.undone.now ?? undefined;
      gain = applyVerdict(s, c.id, 'flag', { note: note || undefined, noteId, quick, undone: !!r });
      said = x.note;
    });
    if (r) taken = { card: c, undone: r.undone, what, noteId, note: said, t: at };
    endUndo();
    if (whole) {
      if (selRef.current === c.id) setSel(next);
      setScroll(0);
    }
    if (!r && whole) toastQueued(c.sid, quick, gain);
    else if (!r) toast(t(lang, 'rv_queued_one'), 'cyan');
    else if (unsent) toast(t(lang, 'rv_undone_unsent', { e: unsent }), 'red');
    else toast(t(lang, r.still ? 'rv_undone_still' : !whole ? 'rv_undone_one' : quick ? 'rv_undone_quick' : gain ? 'rv_undone' : 'rv_undone_paid', { n: gain }), whole && quick ? 'yellow' : 'green');
  };

  /** Tell the session that made the change what became of it. Returns the note's id. */
  const tell = (c: ReviewCard, what: UndoWhat, why: string, at: number): string => {
    const id = newNoteId();
    addNote({ id, t: at, text: undoText(what, why), panel: true, file: rel(c.file, c.cwd), cardId: c.id, cwd: c.cwd || undefined, sid: c.sid });
    return id;
  };

  /** Remember what the panel wrote (`now`, a hash), or a command running meanwhile would be taken to have changed the file. */
  const wrote = (s: State, file: string, now: string | null, mtime?: number) => {
    const { [normPath(file)]: _, ...rest } = s.wrote;
    s.wrote = now && mtime ? Object.fromEntries([...Object.entries(rest), [normPath(file), { now, mtime }] as const].slice(-50)) : rest;
  };

  /** u: the change last taken back returns, to the file and to the queue. */
  const putBack = () => {
    if (!taken) {
      const copy = undo.lastCopy();
      return toast(t(lang, copy ? 'rv_back_copy' : 'rv_back_none', { path: copy ?? '' }), 'yellow');
    }
    const { card: c, undone, what, noteId, note } = taken;
    const r = undo.putBack(undone);
    if (r !== 'ok') {
      if (r === 'changed') taken = null;
      return toast(t(lang, r === 'changed' ? 'rv_back_changed' : 'rv_back_fail', { e: r === 'changed' ? '' : r.code, path: undone.copy }), 'yellow');
    }
    taken = null;
    // Claude has not heard of it yet: then it need not. Otherwise it has to know.
    const untold = !!noteId && withdrawNote(noteId);
    const at = Date.now();
    let backId: string | undefined;
    if (noteId && !untold && cfg.feedback)
      try {
        backId = tell(c, { ...what, did: 'back' }, '', at);
      } catch {
        /* the file is what counts */
      }
    update((s) => {
      wrote(s, undone.file, undone.was, mtimeOf(undone.file));
      if (untold) s.notes = s.notes.filter((n) => n.id !== noteId);
      if (backId) recordNote(s, { id: backId, t: at, text: '', file: rel(c.file, c.cwd), cwd: c.cwd || undefined });
      const i = s.review.findIndex((x) => x.id === c.id);
      if (i < 0) return;
      const x = s.review[i];
      // Counted as read by now, the rest of it too: that is not paid for twice. What you wrote since then stays.
      const paid = x.paid || ((x.status === 'ok' || x.status === 'flag') && !x.quick);
      const since = x.note === note ? {} : { note: x.note, noteId: x.noteId };
      reopenCard(s, x, at);
      s.review[i] = { ...structuredClone(c), ...since, paid: paid || c.paid };
    });
    setSel(c.id);
    setScroll(0);
    toast(t(lang, 'rv_back'), 'green');
  };

  useKeys(
    (input, key) => {
      if (blocked()) return;
      if (line.isOpen()) {
        if (undoingRef.current) line.handle(input, key, submitUndo, endUndo);
        else line.handle(input, key, submitNote, () => setTyping(false));
        return;
      }
      const scrolled = key.downArrow || input === 'j' ? sc + 1 : key.upArrow || input === 'k' ? sc - 1 : key.pageDown || input === ' ' ? sc + view : key.pageUp ? sc - view : null;
      const step = undoingRef.current;
      if (step) {
        // The numbers are those of the card on screen, which may hold more than when `x` was pressed.
        const on = card?.id === step.card.id ? card : step.card;
        if (key.return) askWhy(on);
        else if (/^[1-9]$/.test(input) && choices[Number(input) - 1]) askWhy(on, choices[Number(input) - 1]);
        else if (key.escape || input === 'x') endUndo();
        else if (scrolled !== null) setScroll(Math.max(0, Math.min(maxScroll, scrolled)));
        return;
      }
      if (key.escape) return leave?.();
      if (input === 'u') return putBack();
      if (!card) return;
      if (input === 'S') return skipAll();
      skipAllAsked.current = 0;
      if (input === 'y') verdict('ok');
      else if (input === 'Y') approveTurn();
      else if (input === 's') verdict('skip');
      else if (input === 'n') {
        noteCard.current = { card, at: onScreen() };
        line.open();
        setTyping(true);
      } else if (input === 'x') startUndo();
      else if (key.rightArrow || input === 'l') go(1);
      else if (key.leftArrow || input === 'h') go(-1);
      else if (input === 'o') openFile();
      else if (input === ']') goTurn(1);
      else if (input === '[') goTurn(-1);
      else if (scrolled !== null) setScroll(Math.max(0, Math.min(maxScroll, scrolled)));
    },
    { isActive: active },
  );

  /** What Enter will do to the file, or why it has to be Claude. */
  const undoHint = ({ card: c, why }: UndoStep): Key => {
    if (!why) return 'rv_undo_which_keys';
    if (why.no) return why.no === 'partial' ? 'rv_undo_partial' : 'rv_undo_changed';
    if (!why.pick && c.created) return 'rv_undo_created';
    return cfg.feedback ? 'rv_undo_keys' : 'rv_undo_keys_local';
  };
  const keys = [t(lang, 'rv_keys'), t(lang, 'rv_keys_short'), t(lang, 'rv_keys_min')];
  const hint = undoing
    ? t(lang, undoHint(undoing), { k: choices.length > 1 ? `1–${choices.length}` : choices.length || '–' })
    : !card
      ? t(lang, 'rv_empty_keys')
      : line.value !== null
        ? t(lang, cfg.feedback && noteCard.current?.at ? 'rv_note_hint_at' : 'rv_note_hint', { at: noteCard.current?.at ?? '', l: noteCard.current?.at?.replace(/^\D+/, '') ?? '' })
        : fit(leave ? [...keys.map((k) => `${k} · ${t(lang, 'rv_leave')}`), keys[2]] : keys, width - 12);
  useHint(setHint, hint, active);

  const paraW = width - 1;

  // ---------------------------------------------------------------- nothing waiting
  if (!card || !group) {
    const found = [...st.turns].reverse().find((m) => m.files > 0);
    const last = found?.title ? { ...found, title: safeText(found.title) } : found;
    // A turn with no end may just have missed its Stop (Esc): only a live one is "still going".
    const lastAt = last ? (last.end ?? Math.max(last.start, ...st.review.filter((c) => c.turn === last.key).map((c) => c.last ?? c.t))) : 0;
    // Before the first change ever, the one thing that matters is how the first one gets here: level, streak
    // and quests (on the Me tab too) wait until there is something to show for them.
    const fresh = !!setup || (!last && st.totals.cards === 0);
    const working = !last && busySessions(st).length > 0;
    return (
      <Box flexDirection="column">
        {/* Pip only where today's block still fits underneath. */}
        <WithPip width={paraW} motion={cfg.motion !== false} mood={last ? 'smile' : 'neutral'} show={height >= PIP_H + (fresh ? 0 : 1 + TODAY_H)}>
          {(w) => (
            <>
              {setup === 'wait' ? (
                <>
                  <Text bold color="cyan">
                    {t(lang, 'rv_wait')}
                  </Text>
                  {(setupNotes ?? []).map((s) => (
                    <Para key={s} text={s} width={w} color="yellow" />
                  ))}
                  <Para text={t(lang, 'rv_wait_d')} width={w} color="gray" />
                </>
              ) : setup ? (
                <>
                  <Text bold color="yellow">
                    {t(lang, 'rv_setup')}
                  </Text>
                  {setup === 'hook' ? (
                    <Click onClick={() => pressKey('i')}>
                      <Para text={t(lang, 'rv_setup_cmd', { cmd: setupCmd })} width={w} />
                    </Click>
                  ) : (
                    <Para text={t(lang, 'rv_setup_home', { cmd: setupCmd })} width={w} />
                  )}
                  <Para text={t(lang, demoKey ? 'rv_setup_then_d' : 'rv_setup_then')} width={w} color="gray" />
                </>
              ) : (
                <>
                  <Text bold color={last ? 'green' : working ? 'cyan' : undefined}>
                    {t(lang, last ? 'rv_empty' : working ? 'rv_empty_working' : 'rv_empty_first')}
                  </Text>
                  {last ? (
                    <Para
                      text={
                        isRunning(last, st)
                          ? t(lang, 'rv_last_running', { title: short(last.title ?? t(lang, 'rv_untitled'), 16), n: last.files })
                          : t(lang, 'rv_last', { title: short(last.title ?? t(lang, 'rv_untitled'), 16), n: last.files, ago: fmtAgo(now - lastAt, lang) })
                      }
                      width={w}
                      color="gray"
                    />
                  ) : (
                    <Para text={t(lang, working ? 'rv_empty_working_d' : 'rv_empty_wait')} width={w} color="gray" />
                  )}
                </>
              )}
              {fresh && demoKey && !working && (
                <>
                  <Text> </Text>
                  <Click onClick={() => pressKey('d')}>
                    <Para text={t(lang, 'rv_demo')} width={w} color="magenta" />
                  </Click>
                </>
              )}
            </>
          )}
        </WithPip>
        {!fresh && (
          <>
            <Text> </Text>
            <Today st={st} lang={lang} width={paraW} now={now} relax={relaxed(cfg)} />
          </>
        )}
      </Box>
    );
  }

  // ---------------------------------------------------------------- a file of a turn
  const gi = groups.findIndex((g) => g.key === group.key);
  // Titles and paths saved by older versions can still hold raw control sequences.
  const title = safeText(group.meta?.title ?? t(lang, 'rv_untitled', {}, group.meta?.agent ?? 'claude'));
  const pos = groups.length > 1 ? t(lang, 'rv_turn', { i: gi + 1, n: groups.length }) : '';
  const file = restOf(card) || safeText(rel(card.file, card.cwd));
  const n = parts(card);
  /** While undoing: each change's number, then a cross on what goes. On its first line in sight. */
  const tagOf = (r: DiffRow, k: number): string => {
    const is = (x: { part?: number; hunk?: number }) => x.part === r.part && x.hunk === r.hunk;
    if (!undoing || r.part === undefined || r.hunk === undefined || shownRows.findIndex(is) !== k) return '';
    if (undoing.why) return !undoing.why.pick || is(undoing.why.pick) ? '✗' : '';
    const i = choices.findIndex(is);
    return i < 0 ? '' : `[${i + 1}]`;
  };
  const says = card.rest
    ? t(lang, 'rv_by_command')
    : card.gone || lines.some((l) => l.seen)
      ? t(lang, 'rv_again')
      : n > 1
        ? t(lang, 'rv_parts', { n })
        : isUntold(card) && !card.committed
          ? t(lang, 'rv_not_in_git')
          : card.created || isUntold(card)
            ? t(lang, 'rv_new_file')
            : t(lang, `${card.folded ? 'rv_folded' : `kind_${card.kind}`}${card.committed ? '_done' : ''}` as Key);
  // The line is cut from the front, for a long path. Where the name of the file would go too, less is said about the change.
  const room = paraW - stringWidth(path.basename(file)) - `   +${stats.add} -${stats.del} `.length;
  const kind = stringWidth(says) > room ? says.split(' · ')[0] : says;
  const below = rows.length - sc - view;
  return (
    <Box flexDirection="column">
      <Box width={paraW}>
        <Box flexGrow={1} flexShrink={1}>
          <Text bold wrap="truncate-end">
            {title}
          </Text>
        </Box>
        {pos ? (
          <Click flexShrink={0} marginLeft={1} onClick={() => busyHere() || goTurn(gi + 1 < groups.length ? 1 : -(groups.length - 1))}>
            <Text color="gray">{pos}</Text>
          </Click>
        ) : null}
      </Box>
      <Text color="gray" wrap="truncate-end">
        {turnLine(group, st, lang, now, manyProjects)}
      </Text>
      {chips ? (
        <Chips
          lines={chips.lines}
          hidden={chips.hidden}
          current={card.id}
          pick={(id) => {
            if (busyHere()) return;
            setSel(id);
            setScroll(0);
          }}
        />
      ) : null}
      <Click onClick={openFile}>
      <Text wrap="truncate-start">
        <Text color="cyan" bold>
          {file}
        </Text>
        <Text color="gray">
          {'  '}
          {kind}
          {/* A file shown without its text has no line counts: "+0 -0" would read as "nothing changed". */}
          {stats.add + stats.del === 0 && lines.some((l) => l.type === 'notext') ? null : (
            <>
              {' '}
              <Text color="green">+{stats.add}</Text> <Text color="red">-{stats.del}</Text>
            </>
          )}
        </Text>
      </Text>
      </Click>
      {card.note ? (
        <Text color="cyan" wrap="truncate-end">
          {t(lang, 'rv_said', { s: safeText(card.note) })}
        </Text>
      ) : null}
      {/* The wheel scrolls the change three lines at a time. */}
      <Click flexDirection="column" height={view} onScroll={(d) => setScroll(Math.max(0, Math.min(maxScroll, sc + d * 3)))}>
        {shownRows.map((r, k) => {
          const tag = tagOf(r, k);
          const tagColor = tag === '✗' ? 'red' : 'yellow';
          if (r.type === 'hunk')
            return (
              <Click key={k} height={1} onClick={tag && !undoing?.why ? () => askWhy(card, { part: r.part!, hunk: r.hunk! }) : undefined}>
                <Text wrap="truncate-end">
                  {tag ? (
                    <Text color={tagColor} bold>
                      {tag}{' '}
                    </Text>
                  ) : null}
                  <Text color="cyan" dimColor>
                    {r.text}
                    {r.out ? ` ${t(lang, 'rv_out')}` : ''}
                  </Text>
                </Text>
              </Click>
            );
          if (r.type === 'sep')
            return (
              <Text key={k} color={r.seen || r.text === 'seen' ? 'gray' : 'cyan'} wrap="truncate-end">
                {t(lang, ({ '': 'rv_part', new: 'rv_new_since', gone: 'rv_gone', same: 'rv_same', seen: 'rv_seen' } as Record<string, Key>)[r.text], { n: r.no ?? 0 })}
              </Text>
            );
          if (r.type === 'notext')
            return (
              <Text key={k} color="gray" wrap="truncate-end">
                {t(lang, ({ binary: 'rv_binary', empty: 'rv_empty_file', rest: 'rv_rest', more: 'rv_rest_more' } as Record<string, Key>)[r.text] ?? 'rv_large', { n: r.no ?? 0 })}
              </Text>
            );
          if (r.type === 'cut')
            return (
              <Text key={k} color="yellow" wrap="truncate-end">
                {t(lang, r.text === 'long' ? 'rv_long' : 'rv_cut', { n: r.no ?? 0 })}
              </Text>
            );
          const color = r.type === 'add' ? 'green' : r.type === 'del' ? 'red' : undefined;
          const sign = r.cont ? ' ' : r.type === 'add' ? '+' : r.type === 'del' ? '-' : ' ';
          const no = r.no !== undefined ? String(r.no).padStart(4) : '    ';
          return (
            <Text key={k} wrap="truncate-end">
              {tag ? (
                <Text color={tagColor} bold>
                  {tag.padStart(4)}{' '}
                </Text>
              ) : (
                <Text color="gray">{no} </Text>
              )}
              <Text color={color} dimColor={r.type === 'ctx' || r.seen || r.out}>
                {sign} <Words row={r} />
              </Text>
            </Text>
          );
        })}
      </Click>
      {warnings.map((k) => (
        <Text key={k} color="yellow" wrap="truncate-end">
          {t(lang, k)}
        </Text>
      ))}
      {line.value !== null ? (
        <InputLine prompt={t(lang, undoing ? (undoing.why?.no ? 'rv_undo_ask' : 'rv_undo_why') : cfg.feedback ? 'rv_note' : 'rv_note_local')} value={line.value} />
      ) : undoing ? (
        <Text color="yellow">{t(lang, 'rv_undo_which')}</Text>
      ) : below > 0 ? (
        <Click onClick={() => pressKey(KEY.space)}>
          <Text color="gray">{t(lang, 'rv_more', { n: below })}</Text>
        </Click>
      ) : (
        <Text> </Text>
      )}
    </Box>
  );
}
