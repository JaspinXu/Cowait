/**
 * Two currencies, earned in two different ways:
 *   ⚡ energy — earned by YOU doing something useful (reviewing Claude's changes, flashcards).
 *              Spent to start a game run, by those who chose to follow Claude's changes. While you
 *              rest (the default, see `style` in config.ts) games cost nothing and ⚡ is not shown.
 *   💰 coins  — earned by Claude's OUTCOMES, never by waiting time: a turn that actually
 *              did work, and a bonus when tests pass. Spent on permanent game gear.
 * Rewarding outcomes instead of minutes means a 20-minute run that goes nowhere pays nothing extra.
 */
import { relaxed, type Config } from '../config.js';
import { dayOf, localDay, turnByKey, type CardStatus, type ReviewCard, type State } from './state.js';
import { track } from './progress.js';

export { localDay };

export const ECON = {
  reviewOk: 1,
  reviewFlag: 2,
  learnCard: 1,
  dailyBonus: 5,
  coinWorkTurn: 3,
  coinTestsPass: 10,
  winEnergy: 5,
  /** A Code Sprint round, and a practice Stack Puzzle (the daily puzzle is free). */
  sprintCost: 1,
  practiceCost: 1,
  /** A Friday Ship shift after the day's free one. */
  shiftCost: 2,
  /** An ending reached for the first time. */
  endingEnergy: 3,
  maxCards: 150,
  /** Changes left unreviewed this long are archived (counted as skipped), so the queue never becomes a guilt pile. */
  expireMs: 24 * 60 * 60 * 1000,
  /** A flashcard rated sooner than this after it appeared earns nothing. */
  minStudyMs: 1500,
};

/** What a game costs: nothing while you rest, energy you earned by reading when you follow the changes. */
export const price = (cfg: Pick<Config, 'style'>, energy: number): number => (relaxed(cfg) ? 0 : energy);

export function turnCoins(tools: number, pass: boolean): number {
  if (tools === 0) return 0; // a chat-only turn did no work
  return ECON.coinWorkTurn + (pass ? ECON.coinTestsPass : 0);
}

/**
 * Was this approval too fast to be a real review? A glance needs a moment, plus a little
 * per changed line, but never more than a few seconds: the rule catches key-mashing,
 * not careful readers. Pressing `y` faster than this still approves, it just earns nothing.
 */
export function isSkim(changedLines: number, shownMs: number): boolean {
  const needed = Math.min(4000, 600 + 80 * Math.max(0, changedLines));
  return shownMs < needed;
}

/** Apply a review verdict. Returns the energy gained. */
export function applyVerdict(
  s: State,
  cardId: string,
  verdict: Exclude<CardStatus, 'new'>,
  opts: { note?: string; noteId?: string; quick?: boolean; now?: number; undone?: boolean } = {},
): number {
  const card = s.review.find((c) => c.id === cardId);
  if (!card || card.status !== 'new') return 0;
  const now = opts.now ?? Date.now();
  card.status = verdict;
  let gain = 0;
  const xp = [s.xp, dayOf(s, now).xp];
  if (verdict === 'ok' && opts.quick) {
    // Rubber-stamping is not reviewing: it must not pay, or count toward coverage.
    card.quick = true;
    s.totals.skimmed++;
    track(s, 'skimmed', now);
  } else if (verdict === 'ok') {
    s.totals.reviewed++;
    gain = ECON.reviewOk;
    track(s, 'reviewed', now);
  } else if (verdict === 'flag') {
    card.note = opts.note;
    card.noteId = opts.noteId;
    card.undone = opts.undone || undefined;
    if (opts.quick) {
      // A note written without reading all of the change still goes to Claude, but it is not a review:
      // same rule as an unread `y`, no energy or XP, and not counted as read.
      card.quick = true;
      s.totals.skimmed++;
      track(s, 'skimmed', now);
      dayOf(s, now).notes++;
    } else {
      s.totals.flagged++;
      gain = ECON.reviewFlag;
      track(s, 'flagged', now);
      track(s, 'note', now);
    }
  } else {
    s.totals.skipped++;
    track(s, 'skipped', now);
  }
  // Read: should Claude change the file again in this turn, only what is new then comes first.
  card.gone = undefined;
  if (verdict !== 'skip' && !opts.quick) {
    card.missed = undefined;
    for (const e of [card, ...(card.more ?? [])]) e.seen = true;
  }
  if (card.paid) {
    gain = 0;
    [s.xp, dayOf(s, now).xp] = xp;
  }
  s.energy += gain;
  checkFullTurn(s, card.turn, now);
  return gain;
}

/**
 * A turn that is over, with every one of its files read (none skimmed, skipped or dropped unread),
 * was reviewed in full: rewarded once. Checked when a verdict lands and when the turn ends, since
 * files that have not arrived yet cannot have been read. Returns whether it was granted now.
 */
export function checkFullTurn(s: State, key: string | undefined, now: number): boolean {
  const meta = turnByKey(s, key);
  if (!meta || meta.full || meta.end === undefined || meta.lost) return false;
  const mates = s.review.filter((c) => c.turn === key);
  if (!mates.length || !mates.every((c) => (c.status === 'ok' || c.status === 'flag') && !c.quick)) return false;
  meta.full = true;
  track(s, 'fullTurn', now);
  return true;
}

/**
 * Claude changed a file again after you decided on it, in the same turn: the card is waiting
 * again, and the earlier decision no longer counts (the next one does), so each file is counted
 * once. Energy and XP already earned for reading the earlier version stay earned.
 */
export function reopenCard(s: State, card: ReviewCard, now: number): void {
  if (card.status === 'new') return;
  const take = (k: 'reviewed' | 'flagged' | 'skimmed' | 'skipped', today = true) => {
    s.totals[k] = Math.max(0, s.totals[k] - 1);
    if (today) dayOf(s, now)[k] = Math.max(0, dayOf(s, now)[k] - 1);
  };
  if (card.expired) {
    // Archived by the clock (counted in the totals only, see expireOld).
    take('skipped', false);
    s.totals.expired = Math.max(0, s.totals.expired - 1);
  } else if (card.quick) take('skimmed');
  else if (card.status === 'ok') take('reviewed');
  else if (card.status === 'flag') take('flagged');
  else take('skipped');
  card.status = 'new';
  card.quick = undefined;
  card.expired = undefined;
  card.undone = undefined;
}

/** Archive changes nobody looked at for a day. Returns how many were archived. */
export function expireOld(s: State, now: number): number {
  let n = 0;
  for (const c of s.review) {
    if (c.status !== 'new' || now - (c.last ?? c.t) < ECON.expireMs) continue;
    c.status = 'skip';
    c.expired = true;
    s.totals.skipped++;
    s.totals.expired++;
    n++;
  }
  return n;
}

/** First panel launch of the day gives a little energy. Returns the bonus granted. */
export function grantDaily(s: State, now: number): number {
  const today = localDay(now);
  if (s.lastDaily === today) return 0;
  const first = s.lastDaily === '';
  s.lastDaily = today;
  if (first) return 0; // brand-new state already starts with energy
  s.energy += ECON.dailyBonus;
  return ECON.dailyBonus;
}
