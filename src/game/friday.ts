/**
 * Friday Ship (周五上线): a week at a tiny startup, staged like a visual novel.
 *
 * Monday to Friday, one shift a day. In a shift a handful of people come to your desk, each with
 * a situation; you answer with one of two or three actions. Four meters move (code quality,
 * progress, team morale, customer trust); one at zero ends the week early. Some choices come
 * back days later (a visual-novel lesson: what a choice leads to plays out later, not at once).
 * On Friday the week ends in one of several endings.
 *
 * The story is data (fridayScript.ts), parsed once at load. The run is pure, seeded and
 * serialisable like the other games: every key is one step, so it can be dropped the moment
 * Claude finishes and picked up on the next wait.
 */
import type { L } from './engine.js';
import { SCRIPT } from './fridayScript.js';

export type Meter = 'q' | 'p' | 'm' | 't';
export const METERS: Meter[] = ['q', 'p', 'm', 't'];
export const METER_MAX = 10;
export const METER_START = 5;
export const DAYS = 5;
/** Cards in a shift, counting the fixed ones; consequences may add more. */
export const SHIFT_CARDS = 6;
/** What the team gets done in a day besides your choices, added at the end of each shift before Friday's. */
export const DAILY_WORK: Partial<Record<Meter, number>> = { p: 1 };

export const CAST = ['pip', 'lin', 'jay', 'mia', 'zhou', 'ho'] as const;
export type Who = (typeof CAST)[number] | '-';
export const MOODS = ['neutral', 'smile', 'frown'] as const;
export type Mood = (typeof MOODS)[number];

const l = (zh: string, en: string): L => ({ zh, en });

/** Who is who at Lighthouse (小灯塔). Colours are the name tags'. */
export const CAST_INFO: Record<Exclude<Who, '-'>, { name: L; role: L; color: string }> = {
  pip: { name: l('Pip', 'Pip'), role: l('AI 编程搭档', 'AI coding agent'), color: '#3fb8a9' },
  lin: { name: l('林曼', 'Lin'), role: l('CTO', 'CTO'), color: '#3d8f5c' },
  jay: { name: l('阿杰', 'Jay'), role: l('CEO', 'CEO'), color: '#e07000' },
  mia: { name: l('米娅', 'Mia'), role: l('运维 · 值班', 'SRE, on call'), color: '#2a9d9d' },
  zhou: { name: l('老周', 'Zhou'), role: l('资深后端', 'Senior backend'), color: '#b0413e' },
  ho: { name: l('何总', 'Ms Ho'), role: l('客户 · 运营总监', 'Customer, ops director'), color: '#b4587a' },
};

export const METER_NAME: Record<Meter, L> = {
  q: l('质量', 'Code'),
  p: l('进度', 'Ship'),
  m: l('士气', 'Team'),
  t: l('信任', 'Trust'),
};

export const WEEKDAY: L[] = [l('周一', 'Mon'), l('周二', 'Tue'), l('周三', 'Wed'), l('周四', 'Thu'), l('周五', 'Fri')];

// ---------------------------------------------------------------- the parsed story

export type Cond =
  | { kind: 'flag'; flag: string; not: boolean }
  | { kind: 'cmp'; key: Meter | 'day'; op: '<' | '<=' | '>' | '>=' | '='; n: number };

export interface Line {
  who: Who;
  mood: Mood;
  text: L;
  if: Cond[];
}

export interface Fx {
  delta: Partial<Record<Meter, number>>;
  set: string[];
  clear: string[];
  later: { card: string; days: number }[];
  if: Cond[];
}

export interface Option {
  label: L;
  fx: Fx[];
  lines: Line[];
}

export interface Card {
  id: string;
  /** Days it may be drawn on (inclusive); null = any day. */
  days: [number, number] | null;
  fixed: boolean;
  pm: boolean;
  later: boolean;
  if: Cond[];
  weight: number;
  /** Applied when the card comes up. */
  fx: Fx[];
  lines: Line[];
  options: Option[];
}

export interface Ending {
  id: string;
  title: L;
  over: Meter | null;
  if: Cond[];
  lines: Line[];
}

export interface Story {
  days: Record<number, L>;
  cards: Record<string, Card>;
  order: string[];
  endings: Ending[];
}

// ---------------------------------------------------------------- parsing

function bilingual(raw: string, at: string): L {
  const i = raw.indexOf('|');
  if (i < 0) throw new Error(`${at}: needs "zh | en"`);
  const zh = raw.slice(0, i).trim();
  const en = raw.slice(i + 1).trim();
  if (!zh || !en) throw new Error(`${at}: empty text`);
  return { zh, en };
}

function parseConds(raw: string, at: string): Cond[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s): Cond => {
      const m = /^(q|p|m|t|day)(<=|>=|<|>|=)(\d+)$/.exec(s);
      if (m) return { kind: 'cmp', key: m[1] as Meter | 'day', op: m[2] as any, n: Number(m[3]) };
      const f = /^(!?)([a-z][a-z0-9_]*)$/.exec(s);
      if (f) return { kind: 'flag', flag: f[2], not: f[1] === '!' };
      throw new Error(`${at}: bad condition "${s}"`);
    });
}

function parseFx(tokens: string[], at: string): Fx {
  const fx: Fx = { delta: {}, set: [], clear: [], later: [], if: [] };
  for (const tok of tokens) {
    let m: RegExpExecArray | null;
    if ((m = /^([qpmt])([+-]\d+)$/.exec(tok))) fx.delta[m[1] as Meter] = (fx.delta[m[1] as Meter] ?? 0) + Number(m[2]);
    else if ((m = /^\+([a-z][a-z0-9_]*)$/.exec(tok))) fx.set.push(m[1]);
    else if ((m = /^-([a-z][a-z0-9_]*)$/.exec(tok))) fx.clear.push(m[1]);
    else if ((m = /^@([a-z][a-z0-9_]*)\+(\d+)$/.exec(tok))) fx.later.push({ card: m[1], days: Number(m[2]) });
    else if (tok.startsWith('if=')) fx.if = parseConds(tok.slice(3), at);
    else throw new Error(`${at}: bad effect "${tok}"`);
  }
  return fx;
}

function parseLine(rest: string, at: string): Line {
  const toks = rest.split(/\s+/);
  const who = toks.shift() as Who;
  if (who !== '-' && !CAST.includes(who as any)) throw new Error(`${at}: unknown speaker "${who}"`);
  let mood: Mood = 'neutral';
  if (MOODS.includes(toks[0] as Mood)) mood = toks.shift() as Mood;
  let cond: Cond[] = [];
  if (toks[0]?.startsWith('if=')) cond = parseConds(toks.shift()!.slice(3), at);
  return { who, mood, if: cond, text: bilingual(toks.join(' '), at) };
}

export function parseStory(src: string): Story {
  const story: Story = { days: {}, cards: {}, order: [], endings: [] };
  let card: Card | null = null;
  let ending: Ending | null = null;
  let opt: Option | null = null;
  src.split('\n').forEach((raw, i) => {
    const at = `script line ${i + 1}`;
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const sp = line.indexOf(' ');
    const head = sp < 0 ? line : line.slice(0, sp);
    const rest = sp < 0 ? '' : line.slice(sp + 1).trim();
    switch (head) {
      case 'day': {
        const m = /^(\d+)\s+(.*)$/.exec(rest);
        if (!m) throw new Error(`${at}: day N zh | en`);
        story.days[Number(m[1])] = bilingual(m[2], at);
        return;
      }
      case 'card': {
        const [id, ...attrs] = rest.split(/\s+/);
        if (!/^[a-z][a-z0-9_]*$/.test(id) || story.cards[id]) throw new Error(`${at}: bad or repeated card id "${id}"`);
        card = { id, days: null, fixed: false, pm: false, later: false, if: [], weight: 1, fx: [], lines: [], options: [] };
        ending = null;
        opt = null;
        for (const a of attrs) {
          let m: RegExpExecArray | null;
          if (a === 'fixed' || a === 'pm' || a === 'later') card[a] = true;
          else if (a === 'day=any') card.days = null;
          else if ((m = /^day=(\d)(?:-(\d))?$/.exec(a))) card.days = [Number(m[1]), Number(m[2] ?? m[1])];
          else if ((m = /^w=(\d+)$/.exec(a))) card.weight = Number(m[1]);
          else if (a.startsWith('if=')) card.if = parseConds(a.slice(3), at);
          else throw new Error(`${at}: bad card attribute "${a}"`);
        }
        story.cards[id] = card;
        story.order.push(id);
        return;
      }
      case 'ending': {
        const [id, ...attrs] = rest.split(/\s+/);
        ending = { id, title: { zh: '', en: '' }, over: null, if: [], lines: [] };
        card = null;
        opt = null;
        for (const a of attrs) {
          const m = /^over=([qpmt])$/.exec(a);
          if (m) ending.over = m[1] as Meter;
          else if (a.startsWith('if=')) ending.if = parseConds(a.slice(3), at);
          else throw new Error(`${at}: bad ending attribute "${a}"`);
        }
        story.endings.push(ending);
        return;
      }
      case 'title':
        if (!ending) throw new Error(`${at}: title outside an ending`);
        ending.title = bilingual(rest, at);
        return;
      case 'opt':
        if (!card) throw new Error(`${at}: opt outside a card`);
        opt = { label: bilingual(rest, at), fx: [], lines: [] };
        card.options.push(opt);
        return;
      case 'fx':
        if (!card) throw new Error(`${at}: fx outside a card`);
        (opt ? opt.fx : card.fx).push(parseFx(rest.split(/\s+/), at));
        return;
      case 'say': {
        const l = parseLine(rest, at);
        if (ending) ending.lines.push(l);
        else if (opt) opt.lines.push(l);
        else if (card) card.lines.push(l);
        else throw new Error(`${at}: say outside a card`);
        return;
      }
      default:
        throw new Error(`${at}: unknown statement "${head}"`);
    }
  });
  return story;
}

export const STORY = parseStory(SCRIPT);

// ---------------------------------------------------------------- the run

export type Phase = 'intro' | 'card' | 'react' | 'report' | 'ending';

export interface Pick {
  card: string;
  choice: number;
  delta: Partial<Record<Meter, number>>;
}

export interface FridayRun {
  seed: number;
  rng: number;
  /** 1 = Monday … 5 = Friday. */
  day: number;
  meters: Record<Meter, number>;
  flags: string[];
  /** Cards already played this week. */
  used: string[];
  /** Consequences waiting for their day. */
  queue: { card: string; day: number }[];
  /** Cards still to come in this shift (the current one excluded). */
  deck: string[];
  /** Cards in this shift so far, the current one included (for "3/6"). */
  pos: number;
  total: number;
  card: string | null;
  choice: number | null;
  /** What the current card did when it came up (for the screen). */
  shown: Partial<Record<Meter, number>>;
  phase: Phase;
  /** This shift's choices, for the end-of-day report. */
  today: Pick[];
  /** The meters when this shift started. */
  start: Record<Meter, number>;
  /** What the day's own work added at the end of the shift (DAILY_WORK, as far as the meters had room). */
  worked?: Partial<Record<Meter, number>>;
  ending: string | null;
}

/** mulberry32, with its state kept in the run so saves replay identically. */
function rand(run: FridayRun): number {
  run.rng = (run.rng + 0x6d2b79f5) >>> 0;
  let t = run.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function holds(run: Pick_<FridayRun, 'flags' | 'meters' | 'day'>, conds: Cond[]): boolean {
  return conds.every((c) => {
    if (c.kind === 'flag') return run.flags.includes(c.flag) !== c.not;
    const v = c.key === 'day' ? run.day : run.meters[c.key];
    switch (c.op) {
      case '<':
        return v < c.n;
      case '<=':
        return v <= c.n;
      case '>':
        return v > c.n;
      case '>=':
        return v >= c.n;
      default:
        return v === c.n;
    }
  });
}
type Pick_<T, K extends keyof T> = { [P in K]: T[P] };

const clamp = (n: number) => Math.max(0, Math.min(METER_MAX, n));

/** Apply effects whose conditions hold; returns what the meters actually moved by. */
function apply(run: FridayRun, fxs: Fx[]): Partial<Record<Meter, number>> {
  const moved: Partial<Record<Meter, number>> = {};
  // Conditions are read before any of these effects lands (an option's two branches never both fire).
  const live = fxs.filter((fx) => holds(run, fx.if));
  for (const fx of live) {
    for (const m of METERS) {
      const d = fx.delta[m];
      if (!d) continue;
      const before = run.meters[m];
      run.meters[m] = clamp(before + d);
      moved[m] = (moved[m] ?? 0) + run.meters[m] - before;
    }
    for (const f of fx.set) if (!run.flags.includes(f)) run.flags.push(f);
    run.flags = run.flags.filter((f) => !fx.clear.includes(f));
    for (const l of fx.later) {
      if (l.days === 0) run.deck.unshift(l.card);
      else run.queue.push({ card: l.card, day: run.day + l.days });
    }
  }
  for (const m of METERS) if (moved[m] === 0) delete moved[m];
  return moved;
}

export function newWeek(seed: number): FridayRun {
  const meters = { q: METER_START, p: METER_START, m: METER_START, t: METER_START };
  return {
    seed,
    rng: seed >>> 0,
    day: 1,
    meters,
    flags: [],
    used: [],
    queue: [],
    deck: [],
    pos: 0,
    total: 0,
    card: null,
    choice: null,
    shown: {},
    phase: 'intro',
    today: [],
    start: { ...meters },
    ending: null,
  };
}

/** The cards of today's shift: fixed ones, consequences due today, then random ones; fixed pm cards last. */
function buildDeck(run: FridayRun): string[] {
  const cards = STORY.order.map((id) => STORY.cards[id]);
  const onDay = (c: Card) => !c.days || (run.day >= c.days[0] && run.day <= c.days[1]);
  const ok = (c: Card) => onDay(c) && holds(run, c.if) && !run.used.includes(c.id);
  const am = cards.filter((c) => c.fixed && !c.pm && ok(c)).map((c) => c.id);
  const pm = cards.filter((c) => c.fixed && c.pm && ok(c)).map((c) => c.id);
  const due = run.queue.filter((q) => q.day <= run.day).map((q) => q.card);
  run.queue = run.queue.filter((q) => q.day > run.day);
  const later = [...new Set(due)].filter((id) => STORY.cards[id] && holds(run, STORY.cards[id].if));
  const pool = cards.filter((c) => !c.fixed && !c.later && ok(c));
  const picked: string[] = [];
  let room = SHIFT_CARDS - am.length - pm.length - later.length;
  while (room-- > 0 && pool.length) {
    const sum = pool.reduce((a, c) => a + c.weight, 0);
    let r = rand(run) * sum;
    const i = Math.max(
      0,
      pool.findIndex((c) => (r -= c.weight) < 0),
    );
    picked.push(pool.splice(i, 1)[0].id);
  }
  return [...am, ...later, ...picked, ...pm];
}

/** Start today's shift (the caller has paid for it). */
export function beginShift(run: FridayRun): void {
  if (run.phase !== 'intro') return;
  run.deck = buildDeck(run);
  run.total = run.deck.length;
  run.pos = 0;
  run.today = [];
  run.start = { ...run.meters };
  nextCard(run);
}

function nextCard(run: FridayRun): void {
  run.choice = null;
  run.shown = {};
  while (run.deck.length) {
    const id = run.deck.shift()!;
    const c = STORY.cards[id];
    // Something earlier today may have changed whether this card still makes sense.
    if (!c || run.used.includes(id) || !holds(run, c.if)) {
      run.total = Math.max(run.pos, run.total - 1);
      continue;
    }
    run.used.push(id);
    run.card = id;
    run.pos++;
    run.total = Math.max(run.total, run.pos + run.deck.length);
    run.phase = 'card';
    run.shown = apply(run, c.fx);
    // A consequence alone can end the week.
    if (zeroed(run)) finish(run);
    return;
  }
  run.card = null;
  if (run.day >= DAYS) return finish(run);
  run.worked = apply(run, [{ delta: DAILY_WORK, set: [], clear: [], later: [], if: [] }]);
  run.phase = 'report';
}

function zeroed(run: FridayRun): Meter | null {
  return METERS.find((m) => run.meters[m] <= 0) ?? null;
}

function finish(run: FridayRun): void {
  run.ending = endingFor(run).id;
  run.phase = 'ending';
}

export function endingFor(run: FridayRun): Ending {
  const z = zeroed(run);
  if (z) return STORY.endings.find((e) => e.over === z)!;
  return STORY.endings.find((e) => !e.over && holds(run, e.if))!;
}

/** Choose option `i` of the current card. Returns false if there is no such option. */
export function choose(run: FridayRun, i: number): boolean {
  if (run.phase !== 'card' || !run.card) return false;
  const c = STORY.cards[run.card];
  const o = c.options[i];
  if (!o) return false;
  const delta = apply(run, o.fx);
  run.choice = i;
  run.today.push({ card: c.id, choice: i, delta });
  run.phase = 'react';
  return true;
}

/** After what a choice led to: the next card, the end of the shift, or the end of the week. */
export function advance(run: FridayRun): void {
  if (run.phase === 'card' && run.card && !STORY.cards[run.card].options.length) {
    run.phase = 'react';
  }
  if (run.phase !== 'react') return;
  if (zeroed(run)) return finish(run);
  nextCard(run);
}

/** From the end-of-day report to the next morning (the next shift is begun separately). */
export function nextDay(run: FridayRun): void {
  if (run.phase !== 'report') return;
  run.day++;
  run.phase = 'intro';
  run.card = null;
  run.choice = null;
}

/** The lines to show now: the card's, or what the chosen option led to. Conditions read the run as it is. */
export function linesNow(run: FridayRun): Line[] {
  if (run.phase === 'ending' && run.ending) return STORY.endings.find((e) => e.id === run.ending)!.lines.filter((l) => holds(run, l.if));
  if (!run.card) return [];
  const c = STORY.cards[run.card];
  const lines = run.phase === 'react' && run.choice !== null ? c.options[run.choice].lines : c.lines;
  return lines.filter((l) => holds(run, l.if));
}

/** Which meters an option touches (no matter which branch), and how, for the hint beside it. */
export function optionMeters(run: FridayRun, card: string, i: number): Partial<Record<Meter, number>> {
  const o = STORY.cards[card]?.options[i];
  const out: Partial<Record<Meter, number>> = {};
  if (!o) return out;
  for (const fx of o.fx) {
    if (!holds(run, fx.if)) continue;
    for (const m of METERS) if (fx.delta[m]) out[m] = (out[m] ?? 0) + fx.delta[m]!;
  }
  return out;
}

/** A clock time for card `pos` of `total` in a 09:00–18:00 shift, in steps of ten minutes. */
export function clockAt(pos: number, total: number): string {
  const n = Math.max(1, total);
  const mins = 9 * 60 + 15 + Math.round(((Math.max(1, pos) - 1) * (8.5 * 60)) / n / 10) * 10;
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

export function endingById(id: string | null): Ending | undefined {
  return STORY.endings.find((e) => e.id === id);
}

/**
 * A saved week checked against the script as it is now: a release can rename or remove a card or
 * an option, and a save keeps a week for days. Unknown ids that nothing reads any more are dropped
 * quietly; a shift that cannot go on restarts at the beginning of its day ('restarted'); a week
 * that makes no sense any more is dropped ('dropped'). Returns a copy when anything changed.
 */
export function checkRun(run: FridayRun | null): { run: FridayRun | null; fixed: 'restarted' | 'dropped' | null } {
  if (!run) return { run, fixed: null };
  const known = (id: unknown) => typeof id === 'string' && !!STORY.cards[id];
  const pickOk = (p: Pick | undefined) => !!p && known(p.card) && !!STORY.cards[p.card].options[p.choice];
  const meters = (m: unknown) => !!m && METERS.every((k) => typeof (m as any)[k] === 'number');
  if (typeof run !== 'object' || !Number.isInteger(run.day) || run.day < 1 || run.day > DAYS || !meters(run.meters) || !meters(run.start)) return { run: null, fixed: 'dropped' };
  const flagsOk = Array.isArray(run.flags) && run.flags.every((f) => typeof f === 'string');
  if (run.phase === 'ending') {
    if (!endingById(run.ending)) return { run: null, fixed: 'dropped' };
    if (flagsOk) return { run, fixed: null };
    const r: FridayRun = structuredClone(run);
    r.flags = Array.isArray(r.flags) ? r.flags.filter((f): f is string => typeof f === 'string') : [];
    return { run: r, fixed: null };
  }
  const today = Array.isArray(run.today) ? run.today : [];
  const lists = [run.used, run.queue, run.deck];
  const tidy = flagsOk && lists.every(Array.isArray) && run.used.every(known) && run.queue.every((q) => known(q?.card)) && run.deck.every(known);
  const shiftOk =
    run.phase === 'intro' ||
    (run.phase === 'report' && today.every(pickOk)) ||
    ((run.phase === 'card' || run.phase === 'react') &&
      known(run.card) &&
      today.every(pickOk) &&
      (run.phase === 'card' || (run.choice !== null && !!STORY.cards[run.card!].options[run.choice])));
  if (tidy && shiftOk && Array.isArray(run.today)) return { run, fixed: null };
  const r: FridayRun = structuredClone(run);
  r.flags = Array.isArray(r.flags) ? r.flags.filter((f): f is string => typeof f === 'string') : [];
  r.used = (Array.isArray(r.used) ? r.used : []).filter(known);
  r.queue = (Array.isArray(r.queue) ? r.queue : []).filter((q) => known(q?.card));
  r.deck = (Array.isArray(r.deck) ? r.deck : []).filter(known);
  r.today = today;
  if (r.phase === 'report') {
    // The day is over: only its summary names the cards, so the unknown picks just leave it.
    r.today = today.filter(pickOk);
    return { run: r, fixed: null };
  }
  if (shiftOk) return { run: r, fixed: null };
  // The shift cannot go on: back to the morning of the same day, with the meters it started with.
  // Its cards are dealt again (flags it set stay: they are a few and only ever unlock cards).
  const played = new Set([...today.map((p) => p?.card), r.card]);
  r.used = r.used.filter((id) => !played.has(id));
  Object.assign(r, { meters: { ...r.start }, phase: 'intro', card: null, choice: null, deck: [], pos: 0, total: 0, shown: {}, today: [], worked: undefined });
  return { run: r, fixed: 'restarted' };
}

export const ENDINGS = STORY.endings.map((e) => e.id);
