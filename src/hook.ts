#!/usr/bin/env node
/**
 * Claude Code hook entry point. Claude Code runs this on UserPromptSubmit,
 * PostToolUse, Stop, StopFailure, Notification and SessionEnd, passing the payload on stdin.
 * StopFailure (a turn ended on an API error) is logged like Stop; its output is ignored by
 * Claude Code, so no note is handed over there.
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
import { paths } from './paths.js';
import { appendLine, readJson } from './fsutil.js';
import { SHELL_TOOLS, toEvent, type IEvent } from './events.js';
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
    appendLine(file, JSON.stringify(ev));
    if (fs.statSync(file).size > LOG_CAP) fs.renameSync(file, paths.eventsPrev());
  } catch {
    /* losing a log line is fine; losing what the user wrote is not */
  }
}

/** Same: bookkeeping that must never stop the hook. */
function tryTo(fn: () => void): void {
  try {
    fn();
  } catch {
    /* ignore */
  }
}

/** The two settings the hook cares about, read once per call. */
function hookConfig(): { relay: boolean; titles: boolean } {
  const c = readJson<{ feedback?: boolean; promptTitles?: boolean }>(paths.config(), {});
  return { relay: c.feedback !== false, titles: c.promptTitles !== false };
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

const nothing = (): HookReply => ({ out: null, delivered: () => undefined, failed: () => undefined });

/** Process one payload and settle it at once. Returns what to print on stdout, or null. */
export function handleHook(raw: string, now = Date.now()): string | null {
  const r = hookReply(raw, now);
  r.delivered();
  return r.out;
}

export function hookReply(raw: string, now = Date.now()): HookReply {
  let p: any;
  try {
    p = JSON.parse(raw);
  } catch {
    return nothing();
  }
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
  // Files a shell command changed: Claude Code does not say which, so look (shelledits.ts).
  if (ev?.k === 'tool' && name === 'PostToolUse' && SHELL_TOOLS.has(ev.tool) && cwd) {
    tryTo(() => {
      const edits = shellEdits(cwd, p.duration_ms, now, typeof p.tool_input?.command === 'string' ? p.tool_input.command : '');
      if (edits?.length) ev.edits = edits;
    });
  }
  // Notes written for a session that has ended go to the next session in its project.
  if (!inSubagent && typeof p?.session_id === 'string') {
    if (name === 'SessionEnd') tryTo(() => sessionEnded(sid, now));
    else if (name === 'UserPromptSubmit') tryTo(() => sessionActive(sid));
  }

  /** The reply carrying these notes; they are logged as delivered (and removed) once it is out. */
  const carry = (claim: Claim, out: string, onFail?: () => void): HookReply => ({
    out,
    delivered: () => {
      claim.done();
      log({ t: now, k: 'delivered', sid, ids: claim.notes.map((n) => n.id) });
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
      // Not blocked after all (the reply never got out): the turn did end.
      if (claim.notes.length) return carry(claim, JSON.stringify({ decision: 'block', reason: formatNotes(claim.notes) }), () => ev && log(ev));
      claim.release();
    }
    if (ev) log(ev);
    return nothing();
  }

  if (ev) log(ev);

  if (relay && (name === 'PostToolUse' || name === 'UserPromptSubmit')) {
    const claim = takeNotes(cwd, sid, now);
    if (claim.notes.length) return carry(claim, JSON.stringify({ hookSpecificOutput: { hookEventName: name, additionalContext: formatNotes(claim.notes, name === 'UserPromptSubmit' ? 'prompt' : 'working') } }));
    claim.release();
  }
  return nothing();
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
  const reply = hookReply(raw);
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
