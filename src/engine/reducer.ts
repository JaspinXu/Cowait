/** Folds hook events into panel state. Pure: no I/O, so it is easy to test. */
import type { AgentId } from '../agents.js';
import { asksForYou, type EditInfo, type IEvent } from '../events.js';
import { normPath } from '../paths.js';
import { checkFullTurn, ECON, expireOld, reopenCard, turnCoins } from './economy.js';
import { dayOf, MAX_TURNS, turnByKey, type ReviewCard, type Session, type State, type TurnMeta } from './state.js';

/**
 * What the UI may react to. `t` is when it happened, so a panel catching up on old events can stay
 * quiet; `agent`: whose session it was (left out for Claude Code).
 */
export type Signal =
  | { type: 'turn_start'; t: number; sid: string; cwd: string }
  /** `err`/`why`: the turn ended on an API error (see the stop event). */
  | { type: 'turn_done'; t: number; sid: string; cwd: string; turn: string; ms: number; coins: number; pass: boolean; fail: boolean; edits: number; err?: string; why?: string; agent?: AgentId }
  | { type: 'attention'; t: number; sid: string; cwd: string; msg: string; agent?: AgentId }
  | { type: 'new_card'; t: number; count: number }
  | { type: 'delivered'; t: number; count: number; agent?: AgentId }
  /** Unread changes pushed out of a full review queue (archived as skipped). */
  | { type: 'dropped'; t: number; count: number };

const STALE_BUSY_MS = 15 * 60 * 1000;
const FORGET_IDLE_MS = 24 * 60 * 60 * 1000;
/** Edits one card shows: past this, a file's oldest edits in the turn are no longer shown (but counted). */
const MAX_PARTS = 20;

function session(s: State, sid: string, cwd: string, t: number, agent?: AgentId): Session {
  if (!s.agents.includes(agent ?? 'claude')) s.agents.push(agent ?? 'claude');
  let x = s.sessions[sid];
  if (!x) {
    x = { cwd, status: 'idle', lastAt: t, tools: 0, edits: 0, pass: false, fail: false };
    s.sessions[sid] = x;
  }
  if (cwd) x.cwd = cwd;
  if (agent) x.agent = agent;
  return x;
}

/**
 * Turn metadata is capped, but never at the expense of a turn that still has a card in the queue
 * (its title and its "every file read" credit) or one a session is in right now.
 */
function trimTurns(s: State): void {
  let extra = s.turns.length - MAX_TURNS;
  if (extra <= 0) return;
  const keep = new Set<string | undefined>(s.review.map((c) => c.turn));
  for (const [sid, x] of Object.entries(s.sessions)) if (x.turnStart !== undefined) keep.add(sid + '@' + x.turnStart);
  s.turns = s.turns.filter((m) => !(extra > 0 && !keep.has(m.key) && extra-- > 0));
}

/** The turn a session is in, created on first sight (an edit may arrive without its prompt event). */
function turnOf(s: State, sid: string, x: Session, t: number): TurnMeta {
  const start = x.turnStart ?? t;
  const key = sid + '@' + start;
  let m = turnByKey(s, key);
  if (!m) {
    m = { key, sid, cwd: x.cwd, start, files: 0, ...(x.agent ? { agent: x.agent } : {}) };
    s.turns.push(m);
    trimTurns(s);
  }
  return m;
}

/** The session's latest turn, if it never ended (no Stop came). */
function openTurn(s: State, sid: string): TurnMeta | undefined {
  for (let i = s.turns.length - 1; i >= 0; i--) if (s.turns[i].sid === sid) return s.turns[i].end === undefined ? s.turns[i] : undefined;
  return undefined;
}

/**
 * A turn that ended without a Stop (Esc in Claude Code, a closed terminal): it is over as of the
 * session's last event. Coins and the turn count stay for turns Claude finished.
 */
function closeTurn(s: State, sid: string, x: Session): void {
  const m = x.turnStart !== undefined ? turnByKey(s, sid + '@' + x.turnStart) : openTurn(s, sid);
  if (!m || m.end !== undefined) return;
  m.end = Math.max(m.start, x.lastAt);
  checkFullTurn(s, m.key, x.lastAt);
}

/** Add an edit to a card, keeping the latest MAX_PARTS (older ones are counted, not shown). */
function addPart(card: ReviewCard, edit: EditInfo): void {
  if (edit.kind === 'shell') {
    // A command's change is the file's whole difference from the last commit: it stands in for the
    // ones an earlier command in this turn left, instead of showing the same lines twice. Not for one
    // from before a commit of the file (another base): the new difference no longer holds it.
    if (card.more) card.more = card.more.filter((p) => p.kind !== 'shell' || p.base !== edit.base);
    if (card.kind === 'shell' && card.base === edit.base) {
      Object.assign(card, { hunks: undefined, patch: undefined, created: undefined, clip: undefined, noText: undefined }, edit, { file: card.file });
      return;
    }
  }
  const more = (card.more ??= []);
  more.push(edit);
  if (more.length < MAX_PARTS) return;
  // The card's own fields hold its first edit shown: move the next one up into its place.
  const next = more.shift()!;
  Object.assign(card, { hunks: undefined, patch: undefined, created: undefined, clip: undefined, noText: undefined, base: undefined }, next, { file: card.file });
  card.older = (card.older ?? 0) + 1;
}

/** Returns how many unread cards had to go. */
function trimCards(s: State): number {
  if (s.review.length <= ECON.maxCards) return 0;
  // Drop the oldest reviewed cards first, then the oldest unreviewed ones.
  const overflow = s.review.length - ECON.maxCards;
  const doneIdx = s.review.map((c, i) => (c.status !== 'new' ? i : -1)).filter((i) => i >= 0);
  const drop = new Set(doneIdx.slice(0, overflow));
  let unread = 0;
  for (let i = 0; i < s.review.length && drop.size < overflow; i++) {
    if (drop.has(i)) continue;
    drop.add(i);
    // Archived unread, like a card that waited a day: counted as skipped, and its turn can no
    // longer be "every file read".
    const c = s.review[i];
    s.totals.skipped++;
    s.totals.expired++;
    const m = turnByKey(s, c.turn);
    if (m) m.lost = (m.lost ?? 0) + 1;
    unread++;
  }
  s.review = s.review.filter((_, i) => !drop.has(i));
  return unread;
}

export function applyEvents(s: State, events: IEvent[]): Signal[] {
  const out: Signal[] = [];
  let newCards = 0;
  let lastEdit = 0;
  let dropped = 0;
  for (const e of events) {
    switch (e.k) {
      case 'prompt': {
        const x = session(s, e.sid, e.cwd, e.t, e.a);
        // A message Claude Code delivers itself mid-turn (a subagent reporting back): the turn goes on.
        if (e.sys && x.status !== 'idle' && x.turnStart !== undefined) {
          x.lastAt = e.t;
          break;
        }
        // The previous turn never got its Stop (Esc): it ended with its last event.
        closeTurn(s, e.sid, x);
        Object.assign(x, { status: 'busy', turnStart: e.t, lastAt: e.t, tools: 0, edits: 0, pass: false, fail: false });
        const m = turnOf(s, e.sid, x, e.t);
        if (e.p) m.title = e.p;
        out.push({ type: 'turn_start', t: e.t, sid: e.sid, cwd: x.cwd });
        break;
      }
      case 'tool': {
        const x = session(s, e.sid, e.cwd, e.t, e.a);
        if (x.status !== 'busy') {
          // Back from a permission prompt (the turn goes on), or a turn whose prompt we never saw.
          x.status = 'busy';
          x.turnStart ??= e.t;
        }
        x.lastAt = e.t;
        x.tools++;
        if (e.bash?.test) {
          // The last run counts: tests that passed before an edit say nothing about the edit.
          if (e.bash.result === 'pass' || e.bash.result === 'fail') Object.assign(x, { pass: e.bash.result === 'pass', fail: e.bash.result === 'fail' });
        }
        // `edits`: the files a shell command changed, each like an edit of its own.
        for (const edit of [...(e.edit ? [e.edit] : []), ...(Array.isArray(e.edits) ? e.edits : [])]) {
          // Claude often edits one file many times in a turn: one file per turn is one card, one
          // decision, all the context. Changed again after you decided on it: it waits again.
          const file = normPath(edit.file);
          const turn = turnOf(s, e.sid, x, e.t);
          let card: ReviewCard | undefined;
          for (let i = s.review.length - 1; i >= 0 && !card; i--) if (s.review[i].turn === turn.key && normPath(s.review[i].file) === file) card = s.review[i];
          // A command lists files modified a little before it started: one last changed no later than
          // this card's latest edit was logged is that edit, not a change the command made.
          if (edit.kind === 'shell' && card && typeof edit.mtime === 'number' && edit.mtime <= (card.last ?? card.t)) continue;
          x.edits++;
          newCards++;
          lastEdit = e.t;
          if (card) {
            reopenCard(s, card, e.t);
            addPart(card, edit);
            card.last = e.t;
          } else {
            s.seq++;
            s.review.push({ ...edit, id: e.t.toString(36) + '-' + s.seq, t: e.t, sid: e.sid, cwd: x.cwd, turn: turn.key, status: 'new' });
            s.totals.cards++;
            turn.files++;
            dayOf(s, e.t).files++;
            dropped += trimCards(s);
          }
        }
        break;
      }
      case 'stop': {
        const x = session(s, e.sid, e.cwd, e.t, e.a);
        // A turn kept open across a long wait (permission prompt) ends here, even if an older
        // version already timed the session out.
        const m = x.turnStart !== undefined ? turnOf(s, e.sid, x, e.t) : openTurn(s, e.sid);
        if (m) {
          const ms = Math.max(0, e.t - m.start);
          // A turn cut short by an API error is no outcome: no coins, and its length says nothing about the next wait.
          const coins = e.err ? 0 : turnCoins(x.tools, x.pass);
          s.coins += coins;
          s.totals.turns++;
          if (x.pass) s.totals.testsPassed++;
          if (x.tools > 0) {
            if (!e.err) {
              s.history.push({ cwd: x.cwd, ms, t: e.t });
              if (s.history.length > 200) s.history = s.history.slice(-200);
            }
            dayOf(s, e.t).turns++;
          }
          Object.assign(m, { end: e.t, pass: x.pass || undefined, fail: x.fail || undefined });
          checkFullTurn(s, m.key, e.t);
          const sig: Signal = { type: 'turn_done', t: e.t, sid: e.sid, cwd: x.cwd, turn: m.key, ms, coins, pass: x.pass, fail: x.fail, edits: x.edits };
          if (x.agent) sig.agent = x.agent;
          if (e.err) Object.assign(sig, { err: e.err, why: e.why });
          out.push(sig);
        }
        Object.assign(x, { status: 'idle', turnStart: undefined, lastAt: e.t });
        break;
      }
      case 'notify': {
        const x = session(s, e.sid, e.cwd, e.t, e.a);
        // Notifications also fire for "waiting for your input" after a finished turn; the
        // turn_done alert already covered that. Only a busy session needing approval matters,
        // and only a notification that asks for you (not "your answer was sent").
        if (x.status === 'busy' && asksForYou(e.nt)) {
          x.status = 'attention';
          x.lastAt = e.t;
          out.push({ type: 'attention', t: e.t, sid: e.sid, cwd: x.cwd, msg: e.msg, ...(x.agent ? { agent: x.agent } : {}) });
        }
        break;
      }
      case 'end': {
        const x = s.sessions[e.sid];
        if (x) closeTurn(s, e.sid, x);
        delete s.sessions[e.sid];
        break;
      }
      case 'delivered': {
        const ids = new Set(e.ids);
        for (const c of s.review) if (c.noteId && ids.has(c.noteId)) c.delivered = true;
        for (const n of s.notes) if (ids.has(n.id)) n.delivered = true;
        s.totals.delivered += e.ids.length;
        if (e.ids.length) out.push({ type: 'delivered', t: e.t, count: e.ids.length, ...(e.a ? { agent: e.a } : {}) });
        break;
      }
    }
  }
  if (newCards) out.push({ type: 'new_card', t: lastEdit, count: newCards });
  if (dropped) out.push({ type: 'dropped', t: lastEdit, count: dropped });
  return out;
}

/**
 * Expire sessions that went silent (e.g. the user pressed Esc, so no Stop event ever came), and
 * archive changes that have waited more than a day.
 */
export function sweep(s: State, now: number): boolean {
  let changed = expireOld(s, now) > 0;
  for (const [sid, x] of Object.entries(s.sessions)) {
    const quiet = now - x.lastAt;
    if (x.status === 'busy' && quiet > STALE_BUSY_MS) {
      // No Stop is coming (Esc in Claude Code): the turn ended with its last event.
      closeTurn(s, sid, x);
      Object.assign(x, { status: 'idle', turnStart: undefined });
      changed = true;
    } else if (x.status === 'attention' && quiet > STALE_BUSY_MS) {
      // Claude asked for permission and you are away: the header stops saying "needs you", but the
      // turn stays open, so answering an hour later carries on with the same turn.
      x.status = 'idle';
      changed = true;
    } else if (x.status === 'idle' && quiet > FORGET_IDLE_MS) {
      closeTurn(s, sid, x);
      delete s.sessions[sid];
      changed = true;
    }
  }
  return changed;
}
