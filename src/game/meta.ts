/** Bridges a run's outcome into the persistent stats, economy and progress. */
import { ECON } from '../engine/economy.js';
import { track, unlock } from '../engine/progress.js';
import type { State } from '../engine/state.js';
import type { Phase } from './engine.js';
import { endingById, type Phase as FridayPhase } from './friday.js';

export type Before = { phase: Phase; floor: number } | null;

export function snapshot(s: State): Before {
  return s.game ? { phase: s.game.phase, floor: s.game.floor } : null;
}

export function settleRun(s: State, before: Before, now = Date.now()): 'won' | 'lost' | null {
  const g = s.game;
  if (!g) return null;
  s.totals.bestFloor = Math.max(s.totals.bestFloor, g.floor);
  // A fight was just won (the reward screen, or the final victory).
  if (before?.phase === 'battle' && (g.phase === 'reward' || g.phase === 'victory')) track(s, 'floor', now);
  if (g.phase === 'victory' && before?.phase !== 'victory') {
    s.totals.wins++;
    s.energy += ECON.winEnergy * (g.overtime ? 2 : 1);
    track(s, 'win', now);
    if (s.relics.length === 0) unlock(s, 'dungeon_bare', now);
    if (g.overtime) unlock(s, 'dungeon_overtime', now);
    return 'won';
  }
  if (g.phase === 'dead' && before?.phase !== 'dead') return 'lost';
  return null;
}

// ---------------------------------------------------------------- Friday Ship

export type FridayOutcome = { shift: boolean; ending: string | null; fresh: boolean; survived: boolean; energy: number };

/**
 * After a Friday Ship step: a shift played to its end counts (XP, the daily quest); an ending
 * reached pays once per week, more for making it to Friday and for an ending never seen before.
 */
export function settleFriday(s: State, before: FridayPhase | null, now = Date.now()): FridayOutcome {
  const out: FridayOutcome = { shift: false, ending: null, fresh: false, survived: false, energy: 0 };
  const r = s.friday;
  if (!r || !before || before === r.phase) return out;
  const playing = before === 'card' || before === 'react';
  if (playing && (r.phase === 'report' || (r.phase === 'ending' && r.card === null))) {
    out.shift = true;
    s.totals.shifts++;
    track(s, 'shift', now);
  }
  if (r.phase === 'ending' && r.ending) {
    out.ending = r.ending;
    s.totals.weeks++;
    out.fresh = !s.endings[r.ending];
    if (out.fresh) {
      s.endings[r.ending] = now;
      out.energy += ECON.endingEnergy;
    }
    out.survived = !endingById(r.ending)?.over;
    if (out.survived) {
      s.totals.survived++;
      out.energy += ECON.winEnergy;
      track(s, 'week', now);
      unlock(s, 'friday_ship', now);
    }
    if (r.ending === 'note') unlock(s, 'friday_note', now);
    s.energy += out.energy;
  }
  return out;
}
