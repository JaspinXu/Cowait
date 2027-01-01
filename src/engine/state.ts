import type { AgentId } from '../agents.js';
import type { EditInfo, Hunk, PatchHunk } from '../events.js';
import type { Run } from '../game/engine.js';
import type { FridayRun } from '../game/friday.js';
import type { PuzzleRun } from '../game/stack.js';
import type { Sprint } from '../game/sprint.js';

export type SessionStatus = 'busy' | 'idle' | 'attention';

export interface Session {
  cwd: string;
  /** Which coding agent it is (left out for Claude Code). */
  agent?: AgentId;
  status: SessionStatus;
  turnStart?: number;
  lastAt: number;
  /** Tool calls in the current turn. */
  tools: number;
  edits: number;
  pass: boolean;
  fail: boolean;
}

export type CardStatus = 'new' | 'ok' | 'flag' | 'skip';

export interface ReviewCard extends EditInfo {
  id: string;
  /** When the first edit on this card arrived. */
  t: number;
  sid: string;
  cwd: string;
  /** The Claude turn this change belongs to (see TurnMeta.key). */
  turn?: string;
  status: CardStatus;
  note?: string;
  noteId?: string;
  delivered?: boolean;
  /** Later edits to the same file in the same turn, folded in while the card was still waiting. */
  more?: EditInfo[];
  /** When the latest folded-in edit arrived. */
  last?: number;
  /** Approved without having been read: no energy, not counted as reviewed. */
  quick?: boolean;
  /** Left unreviewed for over a day and archived (counted as skipped). */
  expired?: boolean;
  /** Earlier edits no longer on the card: it keeps the latest 20 of a file's edits in one turn. */
  older?: number;
  /** One of those had to go before you had read it. */
  missed?: true;
  /** Edits not on the card because a later command's change holds them (see standIn in reducer.ts). */
  folded?: number;
  /** Changes you had read that are no longer in the file, or changed: a command has been at it since you decided on the card. */
  gone?: number;
  /** You took the change back (`x`): the file on disk no longer holds it. */
  undone?: boolean;
  /** All of the file's text before the first change on the card (its digest, see EditInfo.from). */
  start?: string;
  /** What the file holds as far as the card knows: the hash of all of it, byte for byte, as Claude's last change left it, or as taking one back did. */
  now?: string;
  /** Decided on before, then put back (`u`): deciding on it again pays nothing. */
  paid?: boolean;
}

/** One Claude turn: from your message to Claude stopping. Review is grouped by turn. */
export interface TurnMeta {
  /** `${sid}@${start}` */
  key: string;
  sid: string;
  cwd: string;
  /** Which coding agent did it (left out for Claude Code). */
  agent?: AgentId;
  start: number;
  end?: number;
  /** First line of your message, shortened. Stays on this machine. */
  title?: string;
  pass?: boolean;
  fail?: boolean;
  /** Files changed (cards opened) in this turn. */
  files: number;
  /** Every file of this turn was read (rewarded once). */
  full?: boolean;
  /** Files of this turn dropped unread from a full review queue: it can no longer be read in full. */
  lost?: number;
}

export interface Totals {
  turns: number;
  testsPassed: number;
  cards: number;
  reviewed: number;
  flagged: number;
  skipped: number;
  /** Approvals given without reading the change. */
  skimmed: number;
  /** Cards archived after sitting unreviewed for a day (also counted in `skipped`). */
  expired: number;
  delivered: number;
  learned: number;
  runs: number;
  wins: number;
  bestFloor: number;
  puzzles: number;
  sprints: number;
  /** Friday Ship: shifts played to their end, weeks finished (an ending reached), weeks that made it to Friday. */
  shifts: number;
  weeks: number;
  survived: number;
}

/** What happened on one local calendar day: drives streaks, quests, the weekly recap and reports. */
export interface DayStat {
  /** Claude turns that did work. */
  turns: number;
  /** Files Claude changed (new cards). */
  files: number;
  reviewed: number;
  flagged: number;
  skimmed: number;
  skipped: number;
  /** Notes you sent Claude (on a card or free-form). */
  notes: number;
  learned: number;
  /** Stars on the daily puzzle (0 = not solved). */
  puzzle: number;
  practice: number;
  sprints: number;
  floors: number;
  wins: number;
  /** Friday Ship shifts played to their end. */
  shifts: number;
  /** Turns whose every file you actually read. */
  fullTurns: number;
  xp: number;
}

export interface SrsEntry {
  box: number;
  due: number;
  seen: number;
}

export interface TurnRecord {
  cwd: string;
  ms: number;
  t: number;
}

/** A note the user sent Claude from the panel (about a card, or free-form with `m`). */
export interface NoteRecord {
  id: string;
  t: number;
  text: string;
  file?: string;
  cwd?: string;
  delivered?: boolean;
}

export type Arcade = 'friday' | 'dungeon' | 'puzzle' | 'sprint';

const MAX_NOTES = 30;
export const MAX_TURNS = 60;
const MAX_DAYS = 120;

export interface State {
  v: 1;
  /** Bytes of events.jsonl already folded into this state. */
  offset: number;
  /** Which log file `offset` is in (see `headOf` in store.ts): '' before any, null when an older version saved it. */
  logHead: string | null;
  energy: number;
  coins: number;
  seq: number;
  lastDaily: string;
  totals: Totals;
  sessions: Record<string, Session>;
  /** The coding agents heard from so far, in the order they came. */
  agents: AgentId[];
  history: TurnRecord[];
  turns: TurnMeta[];
  review: ReviewCard[];
  notes: NoteRecord[];
  srs: Record<string, SrsEntry>;
  learnDeck: string;
  relics: string[];
  /** Debug Dungeon run in progress (or just finished). */
  game: Run | null;
  /** Which game the Play tab shows; null = the game list. */
  arcade: Arcade | null;
  /** Stack Puzzle in progress (see game/stack.ts). */
  puzzle: PuzzleRun | null;
  /** Code Sprint round in progress (see game/sprint.ts). */
  sprint: Sprint | null;
  best: { wpm: number };
  /** Friday Ship week in progress (or just ended, until its ending is dismissed). */
  friday: FridayRun | null;
  /** The local day whose free Friday Ship shift has been used. */
  fridayFree: string;
  /** Friday Ship ending id → when it was first reached. */
  endings: Record<string, number>;
  days: Record<string, DayStat>;
  xp: number;
  /** Highest level already announced (0 = not known yet: the next settle sets it quietly). */
  level: number;
  bestStreak: number;
  /** Daily quests already rewarded today. */
  /** `relax`: the day's three are those for taking a break (see restingDay in progress.ts). */
  quests: { day: string; done: string[]; relax?: boolean };
  /** Achievement id → when it was unlocked. */
  achievements: Record<string, number>;
  /** The week (Monday's date) whose recap was last shown. */
  lastRecap: string;
  /** The welcome screen has been dismissed. */
  onboarded: boolean;
  /** Tabs whose first-visit tip has been seen. */
  tips: string[];
  /** Files the panel itself wrote (`x` and `u` on the review tab): the hash of what it left, and when, as the file has it. */
  wrote: Record<string, { now: string; mtime: number }>;
}

export function newState(): State {
  return {
    v: 1,
    offset: 0,
    logHead: '',
    energy: 10,
    coins: 0,
    seq: 0,
    lastDaily: '',
    totals: {
      turns: 0,
      testsPassed: 0,
      cards: 0,
      reviewed: 0,
      flagged: 0,
      skipped: 0,
      skimmed: 0,
      expired: 0,
      delivered: 0,
      learned: 0,
      runs: 0,
      wins: 0,
      bestFloor: 0,
      puzzles: 0,
      sprints: 0,
      shifts: 0,
      weeks: 0,
      survived: 0,
    },
    sessions: {},
    agents: [],
    history: [],
    turns: [],
    review: [],
    notes: [],
    srs: {},
    learnDeck: 'all',
    relics: [],
    game: null,
    arcade: null,
    puzzle: null,
    sprint: null,
    best: { wpm: 0 },
    friday: null,
    fridayFree: '',
    endings: {},
    days: {},
    xp: 0,
    level: 0,
    bestStreak: 0,
    quests: { day: '', done: [] },
    achievements: {},
    lastRecap: '',
    onboarded: false,
    tips: [],
    wrote: {},
  };
}

/** The edits on a card: the first is its own fields. */
export const partsOf = (c: ReviewCard): EditInfo[] => [c, ...(c.more ?? [])];

/**
 * Tells one change from another: what it says, and where. For a command's that is where in the commit, which
 * changes further up do not move; for an edit's, where in the file it left.
 */
export const keyOf = (e: EditInfo, h: PatchHunk | Hunk): string => JSON.stringify([e.kind === 'shell' ? e.base : e.left, 'lines' in h ? [h.oldStart, h.lines, h.ids] : [h.at, h.old, h.new], h.sum]);

/** All there can be in an edit, but for the file and the kind. Typed by EditInfo, so that a field added there and forgotten here does not compile. */
const NONE: Record<Exclude<keyof EditInfo, 'file' | 'kind'>, undefined> = {
  hunks: undefined,
  patch: undefined,
  created: undefined,
  clip: undefined,
  noText: undefined,
  rest: undefined,
  mtime: undefined,
  base: undefined,
  committed: undefined,
  seen: undefined,
  whole: undefined,
  odd: undefined,
  from: undefined,
  left: undefined,
};

/** An edit by itself: the first one on a card is the card, which has more to it. */
export function editOf(e: EditInfo): EditInfo {
  const its = Object.entries(e).filter(([k, v]) => k in NONE && v !== undefined);
  return { file: e.file, kind: e.kind, ...Object.fromEntries(its) };
}

/** A card's own fields hold the first edit it shows: put another one there. */
export function setFirstEdit(card: ReviewCard, edit: EditInfo): void {
  Object.assign(card, NONE, editOf(edit), { file: card.file });
}

/**
 * Cards from before review was grouped by turn: split each session's cards wherever Claude was
 * quiet for 10 minutes, and give each group a turn of its own.
 */
function groupLegacyCards(s: State): State {
  const loose = s.review.filter((c) => !c.turn).sort((a, b) => a.t - b.t);
  const open: Record<string, { key: string; last: number }> = {};
  for (const c of loose) {
    const cur = open[c.sid];
    const at = c.last ?? c.t;
    if (!cur || c.t - cur.last > 10 * 60 * 1000) {
      const key = c.sid + '@' + c.t;
      open[c.sid] = { key, last: at };
      if (!s.turns.some((m) => m.key === key)) s.turns.push({ key, sid: c.sid, cwd: c.cwd, start: c.t, end: at, files: 0 });
    } else cur.last = Math.max(cur.last, at);
    c.turn = open[c.sid].key;
    const m = s.turns.find((x) => x.key === c.turn)!;
    m.files++;
    m.end = Math.max(m.end ?? 0, at);
  }
  if (loose.length) s.turns.sort((a, b) => a.start - b.start);
  return s;
}

/** Fill in fields added by newer versions so old state files keep loading. */
export function normalizeState(raw: Partial<State> | null | undefined): State {
  const base = newState();
  if (!raw || typeof raw !== 'object') return base;
  const num = (v: unknown, def: number) => (typeof v === 'number' && Number.isFinite(v) ? v : def);
  const str = (v: unknown, def: string) => (typeof v === 'string' ? v : def);
  const offset = Math.max(0, num(raw.offset, base.offset));
  return groupLegacyCards({
    ...base,
    ...raw,
    offset,
    logHead: typeof raw.logHead === 'string' ? raw.logHead : null,
    energy: num(raw.energy, base.energy),
    coins: num(raw.coins, base.coins),
    seq: Math.max(0, num(raw.seq, base.seq)),
    lastDaily: str(raw.lastDaily, base.lastDaily),
    totals: { ...base.totals, ...(raw.totals ?? {}) },
    sessions: raw.sessions ?? {},
    // Before other tools were read, everything came from Claude Code.
    agents: raw.agents ?? (offset || raw.totals?.turns || raw.totals?.cards ? ['claude'] : []),
    history: raw.history ?? [],
    turns: raw.turns ?? [],
    review: raw.review ?? [],
    notes: raw.notes ?? [],
    srs: raw.srs ?? {},
    learnDeck: str(raw.learnDeck, base.learnDeck),
    relics: raw.relics ?? [],
    game: raw.game ?? null,
    arcade: raw.arcade ?? null,
    puzzle: raw.puzzle ?? null,
    sprint: raw.sprint ?? null,
    best: { wpm: Math.max(0, num(raw.best?.wpm, base.best.wpm)) },
    friday: raw.friday ?? null,
    fridayFree: str(raw.fridayFree, base.fridayFree),
    endings: raw.endings ?? {},
    days: raw.days ?? {},
    // Upgrading from a version without XP: earlier honest work still counts.
    xp: Math.max(0, num(raw.xp, backfillXp(raw.totals))),
    level: Math.max(0, num(raw.level, base.level)),
    bestStreak: Math.max(0, num(raw.bestStreak, base.bestStreak)),
    quests: raw.quests ?? base.quests,
    achievements: raw.achievements ?? {},
    lastRecap: str(raw.lastRecap, base.lastRecap),
    // Anyone upgrading already knows the panel: no welcome screen for them.
    onboarded: raw.onboarded ?? (raw.totals?.turns ?? 0) + (raw.totals?.cards ?? 0) > 0,
    // Same for the first-visit tips: whoever used an earlier version has seen these tabs.
    tips: raw.tips ?? (raw.onboarded || (raw.totals?.turns ?? 0) + (raw.totals?.cards ?? 0) > 0 ? ['review', 'game', 'learn', 'me'] : []),
    wrote: raw.wrote ?? {},
  });
}

function backfillXp(t: Partial<Totals> | undefined): number {
  if (!t) return 0;
  return (t.reviewed ?? 0) * 10 + (t.flagged ?? 0) * 15 + (t.learned ?? 0) * 3 + (t.wins ?? 0) * 50;
}

export function pendingCards(s: State): ReviewCard[] {
  return s.review.filter((c) => c.status === 'new');
}

export function recordNote(s: State, note: NoteRecord): void {
  s.notes.push(note);
  if (s.notes.length > MAX_NOTES) s.notes = s.notes.slice(-MAX_NOTES);
}

/** Notes Claude has not picked up yet. */
export function waitingNotes(s: State): NoteRecord[] {
  return s.notes.filter((n) => !n.delivered);
}

export function busySessions(s: State): [string, Session][] {
  return Object.entries(s.sessions).filter(([, x]) => x.status !== 'idle');
}

/** Share of Claude's changed files you actually read (skims, skips and expired cards don't count). */
export function coverage(s: State): number | null {
  const done = s.totals.reviewed + s.totals.flagged;
  return s.totals.cards > 0 ? done / s.totals.cards : null;
}

export function localDay(now: number): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function emptyDay(): DayStat {
  return {
    turns: 0,
    files: 0,
    reviewed: 0,
    flagged: 0,
    skimmed: 0,
    skipped: 0,
    notes: 0,
    learned: 0,
    puzzle: 0,
    practice: 0,
    sprints: 0,
    floors: 0,
    wins: 0,
    shifts: 0,
    fullTurns: 0,
    xp: 0,
  };
}

/** The stats bucket for the local day containing `now` (created on first use; old days pruned). */
export function dayOf(s: State, now: number): DayStat {
  const key = localDay(now);
  let d = s.days[key];
  if (!d) {
    d = emptyDay();
    s.days[key] = d;
    const keys = Object.keys(s.days).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_DAYS))) delete s.days[k];
  } else {
    // Days written by an older version may lack newer counters.
    for (const [k, v] of Object.entries(emptyDay())) if ((d as any)[k] === undefined) (d as any)[k] = v;
  }
  return d;
}

export function turnByKey(s: State, key: string | undefined): TurnMeta | undefined {
  return key ? s.turns.find((x) => x.key === key) : undefined;
}
