/**
 * Files a shell command changed: Claude often edits with Bash or PowerShell (`sed -i`, `cat > f <<EOF`,
 * a one-off Python script, a formatter) instead of the Edit tool. For Edit and Write, Claude Code hands
 * the hook the change itself; for a shell command it only says how long the command ran (`duration_ms`).
 * So: ask git which files differ from the last commit, keep those modified while the command ran, and
 * show each one's difference from the last commit.
 *
 * Runs in the hook, after the command: it adds a git status (and a git diff when something changed) to
 * the commands that may write. Commands that only read (ls, cat, grep, git log…) skip it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { onPath } from './exepath.js';
import { readPatch, safeText, type EditInfo } from './events.js';
import { dataDir } from './paths.js';

/** Files of one command shown as cards; a formatter run over a whole repo shows its most recent ones. */
export const MAX_SHELL_FILES = 40;
/** A file written just before the command was timed still counts (and file times can be coarse). */
const SLACK_MS = 1500;
const GIT_TIMEOUT_MS = 1200;
/** A repository where git status was too slow is left alone this long: no command should wait on it again. */
const SLOW_FOR_MS = 24 * 3600_000;
/** Status lines looked at: past this, a command that touches thousands of files is not worth timing. */
const MAX_STATUS = 2000;
/** A new file larger than this is shown as created, without its text. */
const MAX_NEW_BYTES = 256 * 1024;

// ------------------------------------------------------------------ which commands only read

const READERS = new Set(
  [
    'ls', 'dir', 'cat', 'type', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'fd', 'wc',
    'echo', 'printf', 'pwd', 'cd', 'pushd', 'popd', 'which', 'where', 'whoami', 'hostname', 'date', 'env', 'printenv',
    'tree', 'stat', 'file', 'du', 'df', 'sort', 'uniq', 'cut', 'tr', 'jq', 'diff', 'cmp', 'sleep', 'true', 'false',
    'test', '[', 'basename', 'dirname', 'realpath', 'readlink', 'nl', 'column', 'od', 'xxd', 'hexdump', 'md5sum',
    'sha1sum', 'sha256sum', 'ps', 'tasklist', 'uname', 'id', 'exit',
    // PowerShell
    'get-childitem', 'gci', 'get-content', 'gc', 'select-string', 'sls', 'test-path', 'get-item', 'gi', 'get-location',
    'gl', 'write-output', 'write-host', 'measure-object', 'select-object', 'where-object', 'sort-object', 'format-table',
    'format-list', 'out-string', 'resolve-path', 'get-command', 'gcm', 'get-process', 'gps', 'get-date', 'set-location',
    'sl', 'get-filehash', 'get-itemproperty', 'split-path', 'join-path', 'out-null', 'out-host', 'foreach-object', '%', '?',
  ].map((x) => x.toLowerCase()),
);
/** git subcommands that leave the working tree alone. */
const GIT_READERS = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'blame', 'grep', 'describe', 'shortlog', 'reflog', 'remote', 'fetch', 'branch', 'tag', 'cat-file', 'rev-list', 'merge-base', 'config', 'help', 'version', 'whatchanged']);

/** Redirections that write nowhere (or only to the screen). Anything else with `>` may write a file. */
const HARMLESS_REDIRECT = /\d?>\s*(?:&\s*\d|\/dev\/null|\$null|nul\b)/gi;

/** Every part of the command only reads: no file can have changed. Unsure means no. */
export function readOnlyCommand(command: string): boolean {
  const cmd = command.replace(HARMLESS_REDIRECT, ' ');
  if (!cmd.trim() || /[>`]|\$\(/.test(cmd)) return false;
  for (const part of cmd.split(/&&|\|\||;|\||\n/)) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    while (words.length && (/^\w+=/.test(words[0]) || words[0] === 'command' || words[0] === 'time')) words.shift();
    if (!words.length) continue;
    const [w0, ...rest] = words;
    const name = w0.toLowerCase().replace(/^.*[\\/]/, '').replace(/\.exe$/, '');
    if (name === 'git') {
      const sub = rest.find((w) => !w.startsWith('-'));
      if (!sub || !GIT_READERS.has(sub)) return false;
      continue;
    }
    if (name === 'sed') {
      if (rest.some((w) => /^-[a-z]*i/i.test(w) || w === '--in-place')) return false;
      continue;
    }
    if (name === 'find') {
      if (rest.some((w) => /^-(delete|exec|execdir|ok|fprint)/.test(w))) return false;
      continue;
    }
    if (!READERS.has(name)) return false;
  }
  return true;
}

// ------------------------------------------------------------------ git

/** The working tree root of the git repository holding `dir`, or null. */
export function gitRoot(dir: string): string | null {
  let d = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
}

function gitCommand(): string | null {
  if (process.platform !== 'win32') return 'git';
  // Only a real program: a git.cmd shim would need a shell, and none is started here.
  const exe = onPath('git');
  return exe && /\.(exe|com)$/i.test(exe) ? exe : null;
}

interface Status {
  rel: string;
  untracked: boolean;
}

/** `git status --porcelain=v1 -z` entries: two status letters, a space, the path. */
export function parseStatus(out: string): Status[] {
  const list: Status[] = [];
  for (const e of out.split('\0')) {
    if (e.length < 4) continue;
    const xy = e.slice(0, 2);
    if (xy.includes('D')) continue; // gone: nothing to show (and no time to tell when)
    list.push({ rel: e.slice(3), untracked: xy === '??' });
  }
  return list;
}

/** The file a `diff --git` section is about, from its `+++ b/…` line (C-quoted when the name is unusual). */
function diffPath(line: string): string {
  let p = line.slice(4).trim();
  if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1).replace(/\\(["\\])/g, '$1');
  return p.replace(/^b\//, '');
}

/** A unified diff from git, by file: Claude Code's structuredPatch shape. Binary files have no hunks. */
export function parseDiff(out: string): Map<string, { oldStart: number; newStart: number; lines: string[] }[]> {
  const files = new Map<string, { oldStart: number; newStart: number; lines: string[] }[]>();
  let hunks: { oldStart: number; newStart: number; lines: string[] }[] | null = null;
  let cur: { oldStart: number; newStart: number; lines: string[] } | null = null;
  for (const raw of out.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line.startsWith('diff --git ')) {
      hunks = null;
      cur = null;
      continue;
    }
    if (!cur && line.startsWith('+++ ')) {
      if (line.startsWith('+++ /dev/null')) continue;
      hunks = [];
      files.set(diffPath(line), hunks);
      continue;
    }
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (h && hunks) {
      cur = { oldStart: Number(h[1]), newStart: Number(h[2]), lines: [] };
      hunks.push(cur);
      continue;
    }
    if (cur && /^[ +\-\\]/.test(line)) cur.lines.push(line);
  }
  return files;
}

// ------------------------------------------------------------------ the changes

/**
 * The files the command that just finished changed, as edits for review cards; null when it cannot
 * tell (no duration from an older Claude Code, not a git repository, no git, git too slow).
 */
export function shellEdits(cwd: string, durationMs: unknown, now: number, command = '', timeoutMs = GIT_TIMEOUT_MS): EditInfo[] | null {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) return null;
  if (readOnlyCommand(command)) return [];
  const root = gitRoot(cwd);
  const git = root && gitCommand();
  if (!root || !git) return null;
  const slow = path.join(dataDir(), 'slowgit', createHash('sha1').update(path.resolve(root).toLowerCase()).digest('hex').slice(0, 16));
  try {
    if (now - fs.statSync(slow).mtimeMs < SLOW_FOR_MS) return null;
  } catch {
    /* not marked slow */
  }
  const run = (args: string[]) =>
    spawnSync(git, ['-c', 'core.quotepath=off', ...args], {
      cwd: root,
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 16 << 20,
      // Never take index.lock: Claude may be running git at the same moment.
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
    });
  const st = run(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
  if (st.error || st.signal) {
    // Too slow (a huge repository): Claude waits for this hook, so stop asking for a day.
    try {
      fs.mkdirSync(path.dirname(slow), { recursive: true });
      fs.writeFileSync(slow, root);
    } catch {
      /* next time, then */
    }
    return null;
  }
  if (st.status !== 0 || typeof st.stdout !== 'string') return null;

  const since = now - durationMs - SLACK_MS;
  const changed: (Status & { mtime: number; size: number })[] = [];
  for (const s of parseStatus(st.stdout).slice(0, MAX_STATUS)) {
    try {
      const m = fs.statSync(path.join(root, s.rel));
      if (m.isFile() && m.mtimeMs >= since && m.mtimeMs <= now + SLACK_MS) changed.push({ ...s, mtime: m.mtimeMs, size: m.size });
    } catch {
      /* gone again */
    }
  }
  if (!changed.length) return [];
  changed.sort((a, b) => b.mtime - a.mtime);
  const shown = changed.slice(0, MAX_SHELL_FILES);

  // One diff for every tracked file; with no commit yet (no HEAD), they read as new files.
  const tracked = shown.filter((c) => !c.untracked);
  let diffs = new Map<string, { oldStart: number; newStart: number; lines: string[] }[]>();
  let noHead = false;
  if (tracked.length) {
    const d = run(['diff', '--no-ext-diff', '--no-textconv', '--no-color', '-U3', 'HEAD', '--', ...tracked.map((c) => c.rel)]);
    if (d.status === 0 && typeof d.stdout === 'string') diffs = parseDiff(d.stdout);
    else noHead = true;
  }

  const edits: EditInfo[] = [];
  for (const c of shown) {
    const file = safeText(path.join(root, c.rel));
    const cut = { add: 0, del: 0 };
    let info: EditInfo;
    if (c.untracked || noHead) {
      if (c.size > MAX_NEW_BYTES) {
        info = { file, kind: 'shell', created: true };
      } else {
        let text: string;
        try {
          text = fs.readFileSync(path.join(root, c.rel), 'utf8');
        } catch {
          continue;
        }
        if (text.includes('\0')) continue; // binary
        const lines = text.split(/\r?\n/);
        if (lines.length && lines[lines.length - 1] === '') lines.pop();
        const patch = readPatch({ structuredPatch: [{ oldStart: 0, newStart: 1, lines: lines.map((l) => '+' + l) }] }, cut);
        info = { file, kind: 'shell', created: true, patch };
      }
    } else {
      const hunks = diffs.get(c.rel);
      if (!hunks?.length) continue; // binary, or back to what was committed
      info = { file, kind: 'shell', patch: readPatch({ structuredPatch: hunks }, cut) };
    }
    if (cut.add || cut.del) info.clip = cut;
    edits.push(info);
  }
  return edits;
}
