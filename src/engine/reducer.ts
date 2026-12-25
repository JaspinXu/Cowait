/** Folds hook events into panel state. Pure: no I/O, so it is easy to test. */
import type { AgentId } from '../agents.js';
import { asksForYou, hunksOf, linesOf, newSide, tabsIn, untab, type EditInfo, type Hunk, type IEvent, type PatchHunk } from '../events.js';
import { normPath } from '../paths.js';
import { checkFullTurn, ECON, expireOld, reopenCard, turnCoins } from './economy.js';
import { firstSince, tellingLines, movedBy, reach, tookYours } from './follow.js';
import { dayOf, editOf, MAX_TURNS, partsOf, setFirstEdit, turnByKey, type ReviewCard, type Session, type State, type TurnMeta } from './state.js';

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
  const parts = partsOf(card);
  if (edit.kind === 'shell') {
    edit = { ...edit, patch: edit.patch?.map((h) => ({ ...h })) };
    standIn(card, parts, edit);
  }
  parts.push(edit);
  if (parts.length > MAX_PARTS) {
    if (!parts.shift()!.seen) card.missed = true;
    card.older = (card.older ?? 0) + 1;
  }
  if (parts[0] !== card) setFirstEdit(card, parts[0]);
  card.more = parts.length > 1 ? parts.slice(1) : undefined;
}

/**
 * A command's change is the file's whole difference from the last commit, so it stands in for the `parts`
 * that say some of the same: all that was done to it since it was as committed, and since an earlier command
 * told the difference from that commit. The card shows what is in the file now, once. What stays:
 * - what is from before that commit (you can commit in the middle of a turn);
 * - all of it, when the file was not as committed at any point the card knows of: you had changes of your own;
 * - an edit that took out a line which was never committed: no other part would say that yours is gone.
 */
function standIn(card: ReviewCard, parts: EditInfo[], edit: EditInfo): void {
  if (edit.rest) return; // names of files: each command has its own
  const same = markRead(parts, edit);
  const first = edit.patch?.length && !edit.clip ? firstSince(edit.from, parts, card.start) : -1;
  const yours = first < 0 ? new Set() : tookYours(parts.slice(first), edit.from, edit);
  const words = (h: PatchHunk | Hunk) => tellingLines(h, '+').filter((l) => /[\p{L}\p{N}]/u.test(l));
  const now = new Set(edit.patch?.flatMap(words));
  /** What an edit added is not there any more, or it is what the commit says anyway. */
  const isOut = (h: PatchHunk | Hunk) => {
    const added = words(h);
    return !!edit.base && !edit.clip && !edit.noText && added.length > 0 && !added.some((l) => now.has(l));
  };
  let [folded, gone] = [0, 0];
  const read = (e: EditInfo, h: PatchHunk | Hunk) => !!e.seen || ('seen' in h && !!h.seen);
  const marked = <T extends PatchHunk | Hunk>(e: EditInfo, all?: T[]) =>
    all?.map((h): T => {
      const out = isOut(h) || undefined;
      if (out && !h.out && read(e, h)) gone++;
      return { ...h, out };
    });
  const left = parts.flatMap((e, p) => {
    if (p < first) return [e];
    if (first < 0 && (e.kind !== 'shell' || e.base !== edit.base)) return e.kind === 'shell' ? [e] : [{ ...editOf(e), patch: marked(e, e.patch), hunks: marked(e, e.hunks) }];
    gone += hunksOf(e).filter((h) => read(e, h) && !same.has(h) && !yours.has(h)).length;
    if (e.kind !== 'shell') folded++;
    const keep = <T extends PatchHunk | Hunk>(all?: T[]) => marked(e, all?.filter((h) => yours.has(h)))?.map((h) => ({ ...h, yours: true as const }));
    // With some of it gone, it no longer tells what it made of the file.
    return hunksOf(e).some((h) => yours.has(h)) ? [{ ...editOf(e), patch: keep(e.patch), hunks: keep(e.hunks), left: undefined, whole: undefined }] : [];
  });
  parts.splice(0, parts.length, ...left);
  if (folded) card.folded = (card.folded ?? 0) + folded;
  if (gone) card.gone = (card.gone ?? 0) + gone;
  if (!first && card.start === edit.from) card.older = card.missed = undefined; // those as well
}

/**
 * Marks the hunks of a command's change that you have read on this card already, and returns the ones that
 * told you. They have to be where they were, and to have stood there until the command ran: the same lines
 * somewhere else are not those, nor are ones that were gone and that it brought back. That can be told as
 * long as the card has every change made to the file since the commit.
 */
function markRead(parts: EditInfo[], edit: EditInfo): Set<PatchHunk | Hunk> {
  const same = new Set<PatchHunk | Hunk>();
  let first = parts.length - 1;
  while (first > 0 && parts[first].from && parts[first].from !== edit.from && parts[first].from === parts[first - 1].left) first--;
  if (!edit.from || !edit.patch || parts[first].from !== edit.from) return same;
  const since = parts.slice(first);
  /** A hunk, and where it starts in the commit. An edit's shows its tabs as spaces, a command's as they are. */
  const id = (h: PatchHunk, at: number, kind: string) => JSON.stringify([at, kind === 'shell' ? h.lines : h.lines.map((l) => l[0] + untab(l.slice(1))), h.ids, h.sum]);
  const its = Object.fromEntries(['shell', 'edit'].map((kind) => [kind, new Map(edit.patch!.map((h) => [id(h, h.oldStart, kind), h]))]));
  since.forEach((e, p) => {
    for (const h of e.patch ?? []) {
      if (!e.seen && !h.seen) continue;
      const { from, to } = reach(h.lines, h.newStart - 1);
      if (movedBy(since.slice(p + 1), from, to) === null) continue;
      const n = h.lines.filter((l) => l[0] === '-' || l[0] === ' ').length;
      const by = movedBy(since.slice(0, p).reverse(), h.oldStart - 1, h.oldStart + n - 2, true);
      const kind = e.kind === 'shell' ? 'shell' : 'edit';
      const now = by === null ? undefined : its[kind].get(id(h, h.oldStart + by, kind));
      // An edit's patch shows tabs as spaces: it says apart whether they still are what was there.
      if (!now || (kind === 'edit' && tabsOf(now) !== h.tabs)) continue;
      now.seen = true;
      same.add(h);
    }
  });
  return same;
}

/** The tabs in what a command's hunk left. */
const tabsOf = (h: PatchHunk) => h.tabs ?? tabsIn(newSide(h));

/** Did the command leave the file as the card knows it? It lists every file modified since a little before it started. */
function untouched(card: ReviewCard, edit: EditInfo): boolean {
  if (card.now && edit.whole) return edit.whole.now === card.now;
  // What one of them held is not known. The time can still tell: last changed before the card's latest edit was
  // logged. But then that may have been a formatter, right after the edit, and what it did is not on the card. So
  // each change has to be there, with the lines around it: the same one in another place is not that one.
  if (!(typeof edit.mtime === 'number' && edit.mtime <= (card.last ?? card.t))) return false;
  const ids = (e: EditInfo) => {
    // A new file from Write is its text, not a patch.
    const made = (e.created ? (e.hunks ?? []) : []).map((h) => linesOf(h.new.replace(/\n$/, '')));
    return [
      ...(e.patch ?? []).map((h) => ({ lines: h.lines, ids: h.ids, tabs: e.kind === 'shell' ? tabsOf(h) : h.tabs })),
      ...made.map((lines) => ({ lines: lines.map((l) => `+${l}`), ids: undefined, tabs: tabsIn(lines) })),
    ].map((h) => JSON.stringify([h.lines.map((l) => l[0] + untab(l.slice(1))), h.ids, h.tabs]));
  };
  const shown = partsOf(card).flatMap(ids);
  return ids(edit).every((h) => {
    const at = shown.indexOf(h);
    if (at >= 0) shown.splice(at, 1);
    return at >= 0;
  });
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
          if (edit.kind === 'shell') {
            // Not a change it made: what the panel wrote meanwhile, taking one back, and nobody has written to the file since.
            if (edit.whole && s.wrote[file]?.now === edit.whole.now && s.wrote[file].mtime === edit.mtime) continue;
            if (card && untouched(card, edit)) continue;
          }
          delete s.wrote[file];
          x.edits++;
          newCards++;
          lastEdit = e.t;
          if (card) {
            const undone = card.undone;
            reopenCard(s, card, e.t);
            card.paid = undefined;
            if (undone) {
              // What it held is no longer in the file: this is a new change to it.
              setFirstEdit(card, edit);
              card.more = card.older = card.missed = card.folded = card.gone = undefined;
              card.start = edit.from;
            } else addPart(card, edit);
            card.now = edit.whole?.now;
            card.last = e.t;
          } else {
            s.seq++;
            s.review.push({ ...edit, start: edit.from, now: edit.whole?.now, id: e.t.toString(36) + '-' + s.seq, t: e.t, sid: e.sid, cwd: x.cwd, turn: turn.key, status: 'new' });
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
