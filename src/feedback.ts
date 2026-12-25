/**
 * Review notes travel from the panel to Claude through a folder of small files.
 * The panel writes one file per note. A hook claims a note by creating `<note>.claim` exclusively
 * (O_EXCL, atomic on every OS), so parallel hook processes never deliver a note twice, and removes
 * the note only once its reply has been written, so a failed write never loses one.
 */
import fs from 'node:fs';
import path from 'node:path';
import { dataDir, paths, within } from './paths.js';
import { ensureDir, parseJson, privateMode, renamePatiently } from './fsutil.js';

export interface Note {
  id: string;
  t: number;
  text: string;
  file?: string;
  /** What of the change was on screen when it was written ("lines 20-41"). */
  at?: string;
  /** Written by the panel, about something you did there (see undoText), not in your words. */
  panel?: boolean;
  cardId?: string;
  /** The project the note is about: a Claude session working in it (or below it) receives the note. */
  cwd?: string;
  /** The Claude session the note was written for: it always receives it, whatever folder it is in now. */
  sid?: string;
}

/** A note for one session waits this long for it before another session in the project may take it. */
export const NOTE_WAIT_MS = 30 * 60 * 1000;
/** A claim this old belongs to a hook that died (each one is killed after 4 s): anyone may take over. */
export const STALE_CLAIM_MS = 60 * 1000;
const ENDED_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

const endedDir = () => path.join(dataDir(), 'ended');
const endedFile = (sid: string) => path.join(endedDir(), sid.replace(/[^\w.-]/g, '_').slice(0, 120));

/**
 * A session ended (/exit, /clear, a /resume switch): the notes written for it may now go to the next
 * session in its project. Markers older than a week are forgotten.
 */
export function sessionEnded(sid: string, now = Date.now()): void {
  ensureDir(endedDir());
  fs.writeFileSync(endedFile(sid), '');
  for (const f of fs.readdirSync(endedDir())) {
    try {
      const file = path.join(endedDir(), f);
      if (now - fs.statSync(file).mtimeMs > ENDED_KEEP_MS) fs.unlinkSync(file);
    } catch {
      /* gone already */
    }
  }
}

/** A session that ended came back (`claude --resume` keeps its id): its notes are its own again. */
export function sessionActive(sid: string): void {
  fs.rmSync(endedFile(sid), { force: true });
}

/**
 * Should a hook running in session `sid`, working in `cwd`, hand this note over? Its own session
 * always. A note for another session waits for that one, unless it has ended or the note has waited
 * half an hour. Otherwise only a session inside the note's project, never one in a parent folder
 * (that would let a session opened in ~/code swallow notes meant for ~/code/shop-api). Notes without
 * a project, or a payload without a cwd, keep the old behaviour: anyone may take them.
 */
function isFor(note: Note, cwd: string | undefined, sid: string | undefined, now: number): boolean {
  if (note.sid && sid) {
    if (note.sid === sid) return true;
    if (now - note.t < NOTE_WAIT_MS && !fs.existsSync(endedFile(note.sid))) return false;
  }
  if (!note.cwd || !cwd) return true;
  return within(cwd, note.cwd);
}

/** Throws when the note cannot be written (a full disk, say): the panel keeps the text and says so. */
export function addNote(note: Note): void {
  const dir = paths.feedback();
  ensureDir(dir);
  const file = path.join(dir, `${note.t}-${note.id}.json`);
  const tmp = file + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(note), { mode: privateMode(tmp, 'file') });
    renamePatiently(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

function noteFiles(): string[] {
  try {
    return fs
      .readdirSync(paths.feedback())
      .filter((f) => f.endsWith('.json'))
      .sort();
  } catch {
    return [];
  }
}

export function pendingNotes(): Note[] {
  const out: Note[] = [];
  for (const f of noteFiles()) {
    try {
      out.push(parseJson<Note>(fs.readFileSync(path.join(paths.feedback(), f), 'utf8')));
    } catch {
      /* skip broken file */
    }
  }
  return out;
}

/**
 * Own the note file `src`: true when this process created its claim. A claim left by a hook that
 * died is taken over after a minute, by exactly one process: the takeover marker is named after
 * that claim's token, and creating it is exclusive too.
 */
function takeClaim(src: string): boolean {
  const claim = `${src}.claim`;
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(claim, token, { flag: 'wx' });
    return true;
  } catch (e: any) {
    if (e?.code !== 'EEXIST') return false;
  }
  try {
    // Token first, age second: a claim taken over in between looks fresh and is left alone.
    const old = fs.readFileSync(claim, 'utf8').replace(/[^\w-]/g, '').slice(0, 40);
    if (Date.now() - fs.statSync(claim).mtimeMs < STALE_CLAIM_MS) return false; // being delivered right now
    fs.writeFileSync(`${claim}.${old || 'empty'}`, '', { flag: 'wx' });
    fs.writeFileSync(claim, token); // fresh again: nobody else takes it over
    return true;
  } catch {
    return false;
  }
}

/** Remove a note file and everything claiming it. */
function removeNote(dir: string, f: string): void {
  fs.rmSync(path.join(dir, f), { force: true });
  for (const x of fs.readdirSync(dir)) if (x.startsWith(`${f}.claim`)) fs.rmSync(path.join(dir, x), { force: true });
}

/** Take back a note no hook has picked up yet. False when one has: Claude is seeing it. */
export function withdrawNote(id: string): boolean {
  const f = noteFiles().find((x) => x.endsWith(`-${id}.json`));
  if (!f || !takeClaim(path.join(paths.feedback(), f))) return false;
  const waiting = fs.existsSync(path.join(paths.feedback(), f));
  removeNote(paths.feedback(), f);
  return waiting;
}

/** Notes this process has claimed: remove them once the reply carrying them is out, or put them back. */
export interface Claim {
  notes: Note[];
  /** The reply was written: the notes are gone for good. */
  done(): void;
  /** The reply could not be written: the next hook takes them. */
  release(): void;
}

/**
 * Take ownership of the waiting notes meant for this session (see `isFor`; all of them when the
 * caller passes no session). They stay on disk, claimed, until `done` or `release`. Notes are
 * tiny and rare: when there are none this is one directory read.
 */
export function takeNotes(cwd?: string, sid?: string, now = Date.now()): Claim {
  const dir = paths.feedback();
  const notes: Note[] = [];
  const files: string[] = [];
  for (const f of noteFiles()) {
    const src = path.join(dir, f);
    let note: Note | null = null;
    try {
      note = parseJson<Note>(fs.readFileSync(src, 'utf8'));
    } catch {
      // Unreadable, or delivered by another hook a moment ago: the claim below sorts it out.
    }
    if (note && typeof note.text === 'string' && !isFor(note, cwd, sid, now)) continue;
    if (!takeClaim(src)) continue; // another hook process is handing it over
    // Read again now that it is ours: another hook may have delivered it since the read above.
    let text: string;
    try {
      text = fs.readFileSync(src, 'utf8');
    } catch (e: any) {
      if (e?.code === 'ENOENT') removeNote(dir, f);
      else fs.rmSync(`${src}.claim`, { force: true }); // busy (a virus scanner, say): next time
      continue;
    }
    try {
      note = parseJson<Note>(text);
      if (!note || typeof note.text !== 'string') throw new Error('not a note');
      // The first read can fail (a scanner had the file open), and then nobody has asked whose it is.
      if (!isFor(note, cwd, sid, now)) {
        fs.rmSync(`${src}.claim`, { force: true });
        continue;
      }
      notes.push(note);
      files.push(f);
    } catch {
      // Never silently lose what the user wrote: set unreadable files aside instead of deleting them.
      try {
        fs.renameSync(src, `${src}.unreadable`);
      } catch {
        /* ignore */
      }
      fs.rmSync(`${src}.claim`, { force: true });
    }
  }
  let open = true;
  const finish = (fn: (f: string) => void) => {
    if (!open) return;
    open = false;
    for (const f of files) {
      try {
        fn(f);
      } catch {
        /* a stale claim is taken over after a minute */
      }
    }
  };
  return {
    notes,
    done: () => finish((f) => removeNote(dir, f)),
    release: () => finish((f) => fs.rmSync(path.join(dir, `${f}.claim`), { force: true })),
  };
}

/** Claim the notes for this session and remove them at once (the demo, and callers with nothing to write). */
export function claimNotes(cwd?: string, sid?: string, now = Date.now()): Note[] {
  const c = takeNotes(cwd, sid, now);
  c.done();
  return c.notes;
}

/** What you did with a change of Claude's on the review tab. */
export interface UndoWhat {
  /**
   * `done`: taken back on disk. `ask`: that could not be done from the panel, so Claude should.
   * `back`: put back after all, once Claude had been told it was gone.
   */
  did: 'done' | 'ask' | 'back';
  /** One change of several on the card (see nameOf in undo.ts); left out for all of them. */
  one?: string;
  /** The file was new: taking the change back removed it. */
  created?: boolean;
  /** The file, or `one`, is now as the last commit has it. */
  commit?: boolean;
  /** It was committed: the last commit goes on having it. */
  still?: boolean;
  /** `one` is what a command left, shown from a commit on: edits of the user's own can be in it. */
  shell?: boolean;
  /** Nothing says what the file held before, or whether it was there: a command's change to one that is not in git, say (see isUntold). */
  untold?: boolean;
}

/** The same for Claude: what you did and how the file is by now, then your reason in your words. Facts, no orders: see formatNotes. */
export function undoText(what: UndoWhat, why = ''): string {
  const { did, one, created, commit, still, shell, untold } = what;
  const only = still ? `Only in the file on disk: the last commit still has ${one ? 'it' : 'them'}.` : 'Nothing else in the file was touched.';
  const stale = 'It is not as you last read it, and they do not want';
  let said: string;
  if (did === 'back') {
    const it = one ? `${shell ? 'that part of' : 'one of your changes to'} this file (${one})` : created ? 'this new file' : 'your changes to this file';
    said = `the user put ${it} back after all: ${shell ? 'it is as you had left it' : created ? 'it is there' : one ? 'it is in the file' : 'they are in the file'} again.`;
  } else if (did === 'ask') {
    // Not as it was left, or not known how it was: something in the file can be the user's own.
    said = one
      ? `the user undid one of your changes to this file (${one} when you made it). The panel could not take it out itself, so it is still in the file on disk. The user wants it gone, and the rest of the file left as it is.`
      : untold
        ? 'the user undid what you did to this file, what your commands did to it included. The panel could not take it out itself: it cannot tell what the file held before, or whether it was there. The user wants what you wrote or changed gone, and what the file held before left as it is. The file itself goes only if you created it.'
        : created
          ? 'the user does not want this file, which you created. It has changed since, so the panel did not remove it, and it is still on disk. The user wants it gone, unless something in it is not yours: then only what you wrote.'
          : 'the user undid your changes to this file. The panel could not take them out itself, so they are still in the file on disk. The user wants them gone, and everything that is not yours left as it is.';
    // Asked to undo a file it had committed, Claude (Haiku 5.5) dropped the whole commit. `git reset` could take the user's own work along.
    said += ' This is about the file on disk: every commit stays as it is.';
  } else if (created) said = 'the user removed this file, which you had created. They do not want it created again unless they ask for it.';
  else if (one && shell) said = `the user put one part of this file back to how ${commit ? 'the last commit' : 'an earlier commit'} has it (${one}). Nothing else in the file was touched. ${stale} that part changed again unless they ask for it.`;
  else if (one) said = `the user undid one of your changes to this file (${one}). ${only} ${stale} that change made again unless they ask for it.`;
  else said = `the user undid your changes to this file. ${commit ? 'It is now as in the last commit.' : only} ${stale} those changes made again unless they ask for it.`;
  const reason = why.replace(/\s+/g, ' ').trim();
  return reason ? `${said} Their reason: "${reason}"` : said;
}

/**
 * The message Claude sees. Written in English so it works for any model prompt language.
 *
 * It says what you did, and tells Claude nothing to do. Text a hook adds reaches the model next to the result
 * of a tool, where an order looks like somebody's attempt to steer it (docs/pitfalls.md, 49). Measured with
 * real Claude Code (2.1.358, Haiku 5.5, 20 runs each), with a note that undoes what your message had just asked
 * for: these words were followed every time; "Take them into account now", 15 times; saying that this really is
 * the user and no tool result, 9 times. A note waiting for the next message (UserPromptSubmit) was written
 * before that message, so the message wins a conflict, and the wording says so.
 */
export function formatNotes(notes: Note[], when: 'working' | 'prompt' = 'working'): string {
  const lines = notes.map((n) => {
    const text = n.text.replace(/\s+/g, ' ').trim();
    return `- ${n.file ? `${n.file}${n.at ? ` (${n.at})` : ''}: ` : ''}${n.panel ? text : `the user wrote: "${text}"`}`;
  });
  const head =
    when === 'working'
      ? '[Cowait] The user reviews your changes in a side panel while you work. What they did there just now, after the message you are working on:'
      : '[Cowait] The user reviews your changes in a side panel. What they did there before sending this message (where the two differ, the message is newer):';
  return [head, ...lines].join('\n');
}
