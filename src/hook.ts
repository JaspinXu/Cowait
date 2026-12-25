#!/usr/bin/env node
/**
 * Hook entry point. Claude Code runs this on UserPromptSubmit, PostToolUse(Failure), Stop, StopFailure,
 * Notification and SessionEnd, passing the payload on stdin. StopFailure (a turn ended on an API
 * error) is logged like Stop; its output is ignored by Claude Code, so no note is handed over there.
 * Codex, Antigravity, Gemini CLI and Qwen Code run it with `--agent=<id>`: agents.ts turns their
 * payloads into Claude Code's shape and the answers back, so everything below reads one kind.
 *
 * Rules: never block the agent, never fail loudly. Always exit 0, finish in
 * milliseconds, and only print when there is a review note to hand to Claude.
 *
 * Two ways in, same code: `node dist/hook.js` (its own tiny bundle, used by clone and
 * npm installs) and `cowait hook` (the standalone binary, which has no separate hook file).
 */
// First: on Windows, never look for a program in the current folder (the hook starts none today).
import './exepath.js';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { dataDir, paths } from './paths.js';
import { appendLine, ensureDir, keepCopy, readEdited } from './fsutil.js';
import { agentFromArgs, conversationOf, noteReply, quietReply, readPayload, takesNotes, type AgentId, type Phase } from './agents.js';
import { isExact, leaves, pinDown, plain, SHELL_TOOLS, textDigest, toEvent, type EditInfo, type IEvent } from './events.js';
import { shellEdits } from './shelledits.js';
import { formatNotes, sessionActive, sessionEnded, takeNotes, type Claim } from './feedback.js';

/** Past this size the log moves to events.1.jsonl (replacing the one before) and a new file starts. */
export const LOG_CAP = 8 * 1024 * 1024;

/**
 * Best effort: a full disk, a read-only file or a Windows lock costs a log line, never a note on its
 * way to Claude. The panel trims the log while it runs; the cap keeps it bounded while it does not
 * (it reads the moved file's unread tail when it opens).
 */
function log(ev: IEvent): void {
  try {
    const file = paths.events();
    for (const e of inLines(ev)) appendLine(file, JSON.stringify(e));
    if (fs.statSync(file).size > LOG_CAP) fs.renameSync(file, paths.eventsPrev());
  } catch {
    /* losing a log line is fine; losing what the user wrote is not */
  }
}

/** The panel reads at most READ_MAX bytes of the log at once (engine/store.ts), and a line has to fit. */
const LINE_MAX = 1024 * 1024;

/** A command that rewrote many files takes several lines. */
function inLines(ev: IEvent): IEvent[] {
  if (ev.k !== 'tool' || !ev.edits) return [ev];
  const out = [{ ...ev, edits: [] as EditInfo[] }];
  let size = 0;
  for (const e of ev.edits) {
    const more = JSON.stringify(e).length;
    if (size && size + more > LINE_MAX) {
      out.push({ ...ev, bash: undefined, edits: [] });
      size = 0;
    }
    out[out.length - 1].edits.push(e);
    size += more;
  }
  return out;
}

/** Same: bookkeeping that must never stop the hook. */
function tryTo(fn: () => void): void {
  try {
    fn();
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------------------------ what the last hook left

/**
 * Only Claude Code and Qwen Code say how long a command ran, and Antigravity does not say when a
 * turn begins. For the others each conversation keeps one tiny file: its phase, and when its last
 * hook ran. What a command changed was modified after that.
 */
const marksDir = () => path.join(dataDir(), 'marks');
const markFile = (sid: string) => path.join(marksDir(), sid.replace(/[^\w.-]/g, '_').slice(0, 120));
const MARK_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

function readMark(sid: string): { phase: Phase; at?: number } {
  try {
    const [phase, at] = fs.readFileSync(markFile(sid), 'utf8').split(' ');
    return { phase: (['idle', 'busy', 'kept'] as const).find((x) => x === phase), at: Number(at) || undefined };
  } catch {
    return { phase: undefined };
  }
}

function writeMark(sid: string, phase: Phase, now: number): void {
  tryTo(() => {
    ensureDir(marksDir());
    fs.writeFileSync(markFile(sid), `${phase} ${now}`);
  });
}

/** Conversations nobody came back to for a week. Looked at once a turn. */
function forgetMarks(now: number): void {
  tryTo(() => {
    for (const f of fs.readdirSync(marksDir())) {
      const file = path.join(marksDir(), f);
      if (now - fs.statSync(file).mtimeMs > MARK_KEEP_MS) fs.unlinkSync(file);
    }
  });
}

const MAX_BEFORE = 4 * 1024 * 1024;
/** Between a file being made and the hook hearing of it. */
const NEW_MS = 60_000;

/**
 * What it takes to undo an edit that its payload does not hold (undo.ts). A pair without line numbers
 * is looked up in the file. For a rewrite too large for the log, or a notebook, what the file was is
 * kept for two days (a change waits one for you). Someone else may have written to the file since the
 * tool did (a formatter, you): then it is not that edit's result any more, and no copy is kept.
 */
function forUndo(edit: EditInfo, from: any, at: number): void {
  if (edit.odd) return;
  let now: Buffer | null = null;
  try {
    const st = fs.statSync(edit.file);
    // Not new after all: Codex's "Add File" writes over a file that is there, and Claude Code calls an empty one new.
    if (edit.created && at - st.birthtimeMs > NEW_MS) edit.created = edit.left = undefined;
    if (st.size <= MAX_BEFORE) now = fs.readFileSync(edit.file);
  } catch {
    /* gone again */
  }
  const resp = from?.tool_response;
  const was: unknown = resp?.originalFile ?? resp?.original_file;
  const known = typeof was === 'string';
  const found = now && now.toString('utf8');
  if (!edit.created) {
    const said = known ? [false, true].map((whole) => leaves(String(from?.tool_name), from?.tool_input, resp, was, whole)) : [found];
    const text = said.find((s) => s !== null && found !== null && plain(s) === plain(found)) ?? said[0];
    if (!edit.patch) pinDown(edit, text, !known);
    if (text !== null && !edit.left && (known || !edit.patch)) {
      edit.left = textDigest(text);
      if (known) edit.from = textDigest(was);
    }
  }
  if (!now || found === null || textDigest(found) !== edit.left) return;
  edit.whole = { now: createHash('sha1').update(now).digest('hex') };
  if (isExact(edit) || edit.created || !known || was.length > MAX_BEFORE || was.includes('\ufffd')) return;
  if (found.startsWith('\ufeff') && !was.startsWith('\ufeff')) return; // the byte order mark is someone else's
  tryTo(() => {
    edit.whole!.was = path.basename(keepCopy('before', path.basename(edit.file), was));
  });
}

/** The two settings the hook cares about, read once per call. */
function hookConfig(): { relay: boolean; titles: boolean } {
  const { value: c, broken } = readEdited<{ feedback?: boolean; promptTitles?: boolean }>(paths.config());
  // Unreadable after a hand edit: it may say promptTitles: false, so not a word of yours is kept.
  return { relay: c?.feedback !== false, titles: !broken && c?.promptTitles !== false };
}

/**
 * What to print for one payload, plus what to do once it is out: the notes it carries are removed
 * only after the reply has been written (`delivered`); if it could not be (`failed`), the next
 * hook delivers them.
 */
export interface HookReply {
  out: string | null;
  delivered(): void;
  failed(): void;
}

const nothing = (out: string | null = null): HookReply => ({ out, delivered: () => undefined, failed: () => undefined });

/** Process one payload and settle it at once. Returns what to print on stdout, or null. */
export function handleHook(raw: string, now = Date.now(), agent: AgentId = 'claude'): string | null {
  const r = hookReply(raw, now, agent);
  r.delivered();
  return r.out;
}

export function hookReply(raw: string, now = Date.now(), agent: AgentId = 'claude'): HookReply {
  let given: any;
  try {
    given = JSON.parse(raw);
  } catch {
    return nothing();
  }
  const conversation = agent === 'claude' ? '' : conversationOf(given);
  const mark = conversation ? readMark(conversation) : { phase: undefined as Phase };
  const p: any = readPayload(agent, given, mark.phase);
  // Not for Cowait (a subagent's own steps, say): some tools still want an answer.
  if (!p) return nothing(quietReply(agent, given?.hookEventName));
  const name: string = p?.hook_event_name ?? '';
  const sid: string = typeof p?.session_id === 'string' ? p.session_id : 'unknown';
  const cwd: string | undefined = typeof p?.cwd === 'string' && p.cwd ? p.cwd : undefined;
  const config = hookConfig();
  // Tool calls inside a subagent (Explore, Plan, the Agent tool, background agents, teammates) fire
  // the same hooks with the parent's session_id plus an agent_id, and what we print lands in the
  // subagent's own context. Leave notes for the main agent: its PostToolUse on the Agent tool when
  // the subagent returns, its Stop, or the next prompt. Not agent_type: `claude --agent x` sets it
  // on the main session too.
  const inSubagent = typeof p?.agent_id === 'string' && p.agent_id !== '';
  const relay = config.relay && !inSubagent;
  const ev = toEvent(p, now, { titles: config.titles });
  if (ev && agent !== 'claude') ev.a = agent;
  if (ev?.k === 'tool' && !SHELL_TOOLS.has(ev.tool)) {
    if (ev.edit) tryTo(() => forUndo(ev.edit!, p.edits?.length === 1 ? p.edits[0] : p, now));
    else for (const e of ev.edits ?? []) tryTo(() => forUndo(e, null, now));
  }
  const phase = (x: Phase) => conversation && !inSubagent && writeMark(conversation, x, now);
  // Files a shell command changed: Claude Code does not say which, so look (shelledits.ts).
  if (ev?.k === 'tool' && (name === 'PostToolUse' || name === 'PostToolUseFailure') && SHELL_TOOLS.has(ev.tool) && cwd) {
    tryTo(() => {
      const took = typeof p.duration_ms === 'number' ? p.duration_ms : mark.at !== undefined ? now - mark.at : undefined;
      const edits = shellEdits(cwd, took, now, typeof p.tool_input?.command === 'string' ? p.tool_input.command : '');
      if (edits?.length) ev.edits = edits;
    });
  }
  // Notes written for a session that has ended go to the next session in its project.
  if (!inSubagent && typeof p?.session_id === 'string') {
    if (name === 'SessionEnd') tryTo(() => sessionEnded(sid, now));
    else if (name === 'UserPromptSubmit') tryTo(() => sessionActive(sid));
  }

  if (name === 'UserPromptSubmit' && conversation) forgetMarks(now);
  if (name === 'SessionEnd') tryTo(() => conversation && fs.rmSync(markFile(conversation), { force: true }));
  else if (name !== 'Stop' && name !== 'StopFailure') phase('busy');

  /** The reply carrying these notes; they are logged as delivered (and removed) once it is out. */
  const carry = (claim: Claim, out: string, onFail?: () => void): HookReply => ({
    out,
    delivered: () => {
      claim.done();
      log({ t: now, k: 'delivered', sid, ids: claim.notes.map((n) => n.id), ...(agent === 'claude' ? {} : { a: agent }) });
    },
    failed: () => {
      claim.release();
      onFail?.();
    },
  });

  if (name === 'Stop') {
    // Notes left while Claude was working: keep Claude going so it can address them.
    // stop_hook_active means we already did that once this turn; never loop.
    if (relay && !p.stop_hook_active) {
      const claim = takeNotes(cwd, sid, now);
      if (claim.notes.length) {
        phase('kept');
        // Not blocked after all (the reply never got out): the turn did end.
        return carry(claim, noteReply(agent, name, formatNotes(claim.notes)), () => {
          phase('idle');
          if (ev) log(ev);
        });
      }
      claim.release();
    }
    phase('idle');
    if (ev) log(ev);
    return nothing(quietReply(agent, name));
  }
  if (name === 'StopFailure') phase('idle');

  if (ev) log(ev);

  if (relay && takesNotes(agent, name)) {
    const claim = takeNotes(cwd, sid, now);
    if (claim.notes.length) return carry(claim, noteReply(agent, name, formatNotes(claim.notes, name === 'UserPromptSubmit' ? 'prompt' : 'working')));
    claim.release();
  }
  // StopFailure is one tool's Stop (see agents.ts): it is answered as that.
  return nothing(quietReply(agent, name === 'StopFailure' ? 'Stop' : name));
}

function readStdin(timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    let data = '';
    const done = () => resolve(data);
    const timer = setTimeout(done, timeoutMs);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (data += c));
    process.stdin.on('end', () => {
      clearTimeout(timer);
      done();
    });
    process.stdin.on('error', () => {
      clearTimeout(timer);
      done();
    });
  });
}

async function main(): Promise<void> {
  // Our own background `claude -p` calls (flashcard generation) must not feed back into the log.
  if (process.env.COWAIT_INTERNAL) return;
  const raw = await readStdin(2000);
  const reply = hookReply(raw, Date.now(), agentFromArgs(process.argv));
  if (!reply.out) return;
  // Pipes are asynchronous on Windows: wait for the write before exiting, and only then let the
  // notes go (a reply that never got out leaves them for the next hook).
  const written = await new Promise<boolean>((resolve) => {
    process.stdout.on('error', () => resolve(false)); // EPIPE: Claude Code stopped listening
    try {
      process.stdout.write(reply.out!, (err) => resolve(!err));
    } catch {
      resolve(false);
    }
  });
  if (written) reply.delivered();
  else reply.failed();
}

/** Handle one hook call as a whole process: read stdin, maybe print, and always exit 0 within 4 s. */
export function runHookProcess(): void {
  const guard = setTimeout(() => process.exit(0), 4000);
  main()
    .catch(() => undefined)
    .finally(() => {
      clearTimeout(guard);
      process.exit(0);
    });
}

/**
 * scripts/build.mjs sets this to true for dist/hook.js and false for dist/cli.js: the CLI bundle
 * contains this module too, and there import.meta.url is the CLI's own file, so the argv check
 * alone would start a hook run inside every `cowait` command.
 */
declare const __COWAIT_HOOK_ENTRY__: boolean | undefined;
const entryBundle = typeof __COWAIT_HOOK_ENTRY__ === 'undefined' || __COWAIT_HOOK_ENTRY__;
const isEntry = entryBundle && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) runHookProcess();
