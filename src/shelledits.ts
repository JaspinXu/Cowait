/**
 * Files a shell command changed: Claude often edits with Bash or PowerShell (`sed -i`, `cat > f <<EOF`,
 * a one-off Python script, a formatter) instead of the Edit tool. For Edit and Write, Claude Code hands
 * the hook the change itself; for a shell command it only says how long the command ran (`duration_ms`).
 * So: ask git which files differ from the last commit, keep those modified while the command ran, and
 * show each one's difference from the last commit (from the one before it, when the command committed too).
 *
 * Runs in the hook, after the command: it adds a git status (and a git diff when something changed) to
 * the commands that may write. Commands that only read (ls, cat, grep, git log…) skip it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { onPath } from './exepath.js';
import { beforePatch, digest, linesOf, plain, readPatch, safeText, type EditInfo, type PatchHunk } from './events.js';
import { dataDir } from './paths.js';
import { readJson, writeJsonAtomic } from './fsutil.js';

/** Files of one command that get a card each; a formatter run over a whole repo: its most recent ones, and one card for the rest. */
const MAX_SHELL_FILES = 40;
/** Names on that one card. */
const MAX_NAMES = 100;
/** A file written just before the command was timed still counts (and file times can be coarse). */
const SLACK_MS = 1500;
/**
 * How long one git status may take. A cold git on a loaded Windows machine took over 1.2 s in real
 * use (18 Claude sessions at once), so this leaves room; all the git work of one command stays under
 * GIT_BUDGET_MS, well inside the hook's 4 s.
 */
const GIT_TIMEOUT_MS = 2500;
const GIT_BUDGET_MS = 3200;
/**
 * A repository whose git status timed out twice within this long is left alone until the older
 * timeout is this old: one slow moment (a busy machine) must not turn the feature off for long.
 */
const SLOW_WINDOW_MS = 3600_000;
/** Repositories inside the one Claude works in (not submodules: git lists those itself) looked into. */
const MAX_NESTED = 3;
/** Time kept for reading and comparing the files, when git lists so many that looking at each takes long. */
const READ_MS = 1000;
/** Time to look at them in any case: a git that took nearly all of its 2.5 s must not lose what it then said. */
const LOOK_MS = 300;
/**
 * How long before the command was timed a commit of its can have been made: the log has the end of the command,
 * its length, and not how long the hook took to start. One that says it commits is given more.
 */
const COMMIT_SLACK_MS = 300;
const COMMITS = /(?<!(?:^|\s)-[\w-]*)\b(commit|revert|cherry-pick|version|release|publish)\b/i; // `npm version`, `standard-version`; not `--version`
/** Git's name for a commit with nothing in it, by the length of its ids. */
const NOTHING: Record<number, string> = { 40: '4b825dc642cb6eb9a060e54bf8d69288fbee4904', 64: '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321' };
/** A new file larger than this is shown as created, without its text. */
const MAX_NEW_BYTES = 256 * 1024;
/** Larger files, and all of them together past the second, are shown but cannot be taken back: nothing says what they held. */
const MAX_HASHED = 16 << 20;
const MAX_HASHED_ALL = 64 << 20;
/** All the text looked at line by line: past this a card cannot tell what an earlier edit on it has in common with the command's change. */
const MAX_READ = 8 << 20;

// ------------------------------------------------------------------ which commands only read

const READERS = new Set(
  [
    'ls', 'dir', 'cat', 'type', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'fd', 'wc',
    'echo', 'printf', 'pwd', 'cd', 'pushd', 'popd', 'which', 'where', 'whoami', 'hostname', 'date', 'env', 'printenv',
    'tree', 'stat', 'file', 'du', 'df', 'sort', 'uniq', 'cut', 'tr', 'jq', 'diff', 'cmp', 'sleep', 'true', 'false',
    'test', '[', 'basename', 'dirname', 'realpath', 'readlink', 'nl', 'column', 'od', 'xxd', 'hexdump', 'md5sum',
    'sha1sum', 'sha256sum', 'ps', 'tasklist', 'uname', 'id', 'exit', 'sed', 'find', 'git',
    // PowerShell (not ForEach-Object / %: `% Delete` calls a method on every file)
    'get-childitem', 'gci', 'get-content', 'gc', 'select-string', 'sls', 'test-path', 'get-item', 'gi', 'get-location',
    'gl', 'write-output', 'write-host', 'measure-object', 'select-object', 'where-object', 'sort-object', 'format-table',
    'format-list', 'out-string', 'resolve-path', 'get-command', 'gcm', 'get-process', 'gps', 'get-date', 'set-location',
    'sl', 'get-filehash', 'get-itemproperty', 'split-path', 'join-path', 'out-null', 'out-host', '?',
  ].map((x) => x.toLowerCase()),
);
/** git subcommands that leave the working tree alone. */
const GIT_READERS = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'blame', 'grep', 'describe', 'shortlog', 'reflog', 'remote', 'fetch', 'branch', 'tag', 'cat-file', 'rev-list', 'merge-base', 'config', 'help', 'version', 'whatchanged']);

/** One sed command that only prints: `10,20p`, `$d`, `/x/p`, `s/a/b/g`. */
const PLAIN_SED = /^(['"]?)(?:(?:(?:\d+|\$)(?:,(?:\d+|\$))?|\/[^/\\]*\/)?[pdq=]|s\/(?:[^/\\]|\\.)*\/(?:[^/\\]|\\.)*\/[gpI\d]*)\1$/;

const operands = (args: string[]) => args.filter((w) => !w.startsWith('-'));
/** Readers that write a file after all when given these arguments. */
const WRITES_WITH: Record<string, (args: string[]) => boolean> = {
  fd: (args) => args.some((w) => /^-[a-z]*x|^--exec/i.test(w)), // -x, -X: a command for every file found
  git: (args) => {
    const sub = operands(args)[0] ?? '';
    if (!GIT_READERS.has(sub) || args.some((w) => w.startsWith('--output'))) return true;
    if (sub === 'config' && args.some((w) => w === '-f' || w === '--file' || w.startsWith('--file='))) return true;
    return false;
  },
  // `w out.txt`, `s/a/b/w out.txt` and GNU's `e` hide in the script itself: only the plain forms are sure to read.
  sed: (args) => args.some((w) => w.startsWith('-') && !/^-[nEru]+$/.test(w)) || !PLAIN_SED.test(operands(args)[0] ?? ''),
  find: (args) => args.some((w) => /^-(delete|exec|execdir|ok|fprint|fls)/.test(w)),
  sort: (args) => args.some((w) => /^-[a-z]*o|^--output/i.test(w)),
  tree: (args) => args.includes('-o'),
  uniq: (args) => operands(args).length > 1, // uniq IN OUT
  xxd: (args) => operands(args).length > 1, // xxd IN OUT
};

/** Redirections that write nowhere (or only to the screen). Anything else with `>` may write a file. */
const HARMLESS_REDIRECT = /\d?>\s*(?:&\s*\d|\/dev\/null|\$null|nul\b)/gi;

/** Every part of the command only reads: no file can have changed. Unsure means no. */
export function readOnlyCommand(command: string): boolean {
  const cmd = command.replace(HARMLESS_REDIRECT, ' ');
  // `{`: a PowerShell script block (`? { ... }`) can do anything.
  if (!cmd.trim() || /[>`{]|\$\(/.test(cmd)) return false;
  for (const part of cmd.split(/&&|\|\||[;|&\n]/)) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    // Prefixes that run the rest as its own command: `FOO=1 env -i BAR=2 time ls` is `ls`. Other env options: unsure.
    while (words.length && /^(?:\w+=.*|command|time|env|-i|--ignore-environment)$/.test(words[0])) words.shift();
    if (!words.length) continue;
    const [w0, ...rest] = words;
    const name = w0.toLowerCase().replace(/^.*[\\/]/, '').replace(/\.exe$/, '');
    if (!READERS.has(name) || WRITES_WITH[name]?.(rest)) return false;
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

export function gitCommand(): string | null {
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

/** A path git C-quoted because the name is unusual (quotes, backslashes), as it really is. */
const unquote = (p: string) => p.replace(/\\(["\\])/g, '$1');

/** The file a `diff --git` section is about, from its `+++ b/…` line. */
function diffPath(line: string): string {
  let p = line.slice(4).trim();
  if (p.startsWith('"') && p.endsWith('"')) p = unquote(p.slice(1, -1));
  return p.replace(/^b\//, '');
}

type DiffHunk = Pick<PatchHunk, 'oldStart' | 'newStart' | 'lines'>;

/**
 * A unified diff from git, by file: Claude Code's structuredPatch shape; 'binary' for a binary file.
 * `bases` gets each file's committed version (the first id on its `index` line; none for a new file).
 */
export function parseDiff(out: string, bases = new Map<string, string>()): Map<string, DiffHunk[] | 'binary'> {
  const files = new Map<string, DiffHunk[] | 'binary'>();
  let hunks: DiffHunk[] | null = null;
  let cur: DiffHunk | null = null;
  let base = '';
  let name = '';
  const add = (file: string, what: DiffHunk[] | 'binary') => {
    files.set(file, what);
    if (base) bases.set(file, base);
  };
  for (const raw of out.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line.startsWith('diff --git ')) {
      hunks = null;
      cur = null;
      base = '';
      name = line.slice(11); // `a/x b/x`, the same path twice
      continue;
    }
    // Nothing more comes for an empty one: the name on the first line is all there is.
    if (!hunks && line.startsWith('new file mode ')) add(diffPath(`+++ ${name.slice((name.length + 1) / 2)}`), []);
    const index = !hunks && /^index ([0-9a-f]+)\.\./.exec(line);
    if (index) {
      base = /^0+$/.test(index[1]) ? '' : index[1].slice(0, 12);
      continue;
    }
    const bin = /^Binary files (?:"?a\/.*|\/dev\/null) and "?b\/(.*?)"? differ$/.exec(line);
    if (bin && !hunks) {
      add(unquote(bin[1]), 'binary');
      continue;
    }
    if (!cur && line.startsWith('+++ ')) {
      if (line.startsWith('+++ /dev/null')) continue;
      hunks = [];
      add(diffPath(line), hunks);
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

/** Bytes looked at to tell a binary file from text. */
const SNIFF_BYTES = 8192;

/**
 * Not text to show: a NUL byte, or mostly bytes that are not UTF-8 (random bytes, most images). git
 * looks only for NUL, and 16 random bytes have none 94% of the time (real Claude Code made exactly
 * such a file, and its card showed garbage). A text file in another encoding (Latin-1, GBK) is still
 * text: its few non-UTF-8 characters show as �, the code around them stays readable.
 */
export function looksBinary(buf: Uint8Array): boolean {
  if (buf.includes(0)) return true;
  // stream: a character cut off at the end of a partial read is not an error.
  const text = new TextDecoder('utf-8').decode(buf, { stream: true });
  let chars = 0;
  let bad = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    chars++;
    if (c === 0xfffd || c === 0x7f || (c < 0x20 && c !== 9 && c !== 10 && c !== 13)) bad++;
  }
  return bad > chars * 0.3;
}

/** The start of a file on disk, judged by looksBinary. */
function headIsBinary(file: string): boolean {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(SNIFF_BYTES);
    return looksBinary(buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0)));
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// ------------------------------------------------------------------ slow repositories

/** The file that records when git status timed out in this repository. */
function slowMarker(root: string): string {
  return path.join(dataDir(), 'slowgit', createHash('sha1').update(path.resolve(root).toLowerCase()).digest('hex').slice(0, 16));
}

/** When git status timed out here within the last SLOW_WINDOW_MS. */
function recentTimeouts(root: string, now: number): number[] {
  const times = readJson<unknown>(slowMarker(root), []);
  return Array.isArray(times) ? times.filter((t): t is number => typeof t === 'number' && now - t < SLOW_WINDOW_MS) : [];
}

const isSlow = (root: string, now: number) => recentTimeouts(root, now).length >= 2;

function recordTimeout(root: string, now: number): void {
  try {
    writeJsonAtomic(slowMarker(root), [...recentTimeouts(root, now), now]);
  } catch {
    /* next time, then */
  }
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
  // Every git call ends by `end`: the hook as a whole has 4 s, and Claude waits for it.
  const ctx: Ctx = {
    git,
    since: now - durationMs - SLACK_MS,
    commits: now - durationMs - (COMMITS.test(command) ? SLACK_MS : COMMIT_SLACK_MS),
    now,
    timeoutMs,
    end: Date.now() + Math.max(GIT_BUDGET_MS, timeoutMs),
  };
  const found = editsIn(ctx, root, MAX_NESTED);
  if (!found) return null;
  const edits = found.edits.slice(0, MAX_SHELL_FILES);
  const rest = [...found.edits.slice(MAX_SHELL_FILES).map((e) => e.file), ...found.rest];
  if (rest.length) edits.push({ file: path.join(root, '…'), kind: 'shell', noText: 'rest', rest: { n: rest.length, files: rest.slice(0, MAX_NAMES).map((f) => safeText(path.relative(root, f)).replace(/\\/g, '/')) } });
  return edits;
}

interface Found {
  edits: EditInfo[];
  /** Files changed as well, past the number that get a card. */
  rest: string[];
}

interface Ctx {
  git: string;
  /** Files modified in [since, now + SLACK_MS] count, and commits made from `commits` on. */
  since: number;
  commits: number;
  now: number;
  timeoutMs: number;
  end: number;
}

interface Changed extends Status {
  /** The command committed it. */
  committed?: boolean;
  mtime: number;
  size: number;
  born: number;
  /** What it held right after the command: its hash, and all of it if that is little enough to look at. */
  now?: string;
  bytes?: Buffer;
}

/**
 * A repository inside the project that git can look at without running anything its own settings
 * name: its .git is a plain folder, and its config sets no fsmonitor, filter or included file. An
 * unpacked archive can carry a .git/config, and nothing else runs git there: the hook would be first.
 */
function plainRepo(dir: string): boolean {
  try {
    const gitDir = path.join(dir, '.git');
    if (!fs.lstatSync(gitDir).isDirectory()) return false;
    return !/fsmonitor|filter|include|worktree\s*=|worktreeconfig/i.test(fs.readFileSync(path.join(gitDir, 'config'), 'utf8'));
  } catch {
    return false;
  }
}

/**
 * Where HEAD was before the commits made since then, or null when there are none. `npm version`, `sed -i … &&
 * git commit -am …` and a hook that formats what is committed change files and commit them in one go: git status
 * has nothing to say then. Git keeps a log of where HEAD was, and why it moved. What came from elsewhere (a pull,
 * a merge, a rebase, another branch) is not a change to look at.
 */
export function headBefore(root: string, since: number): string | null {
  let fd: number | undefined;
  try {
    let dir = path.join(root, '.git');
    // A worktree, a submodule: a file that says where.
    if (fs.statSync(dir).isFile()) dir = path.resolve(root, /^gitdir: (.+)$/m.exec(fs.readFileSync(dir, 'utf8'))![1].trim());
    const shared = path.join(dir, 'commondir');
    const objects = path.join(fs.existsSync(shared) ? path.resolve(dir, fs.readFileSync(shared, 'utf8').trim()) : dir, 'objects');
    /** The log has whole seconds. The commit's own file has the moment: one of yours just before is not the command's. */
    const made = (id: string, seconds: string) =>
      Math.min(Number(seconds) * 1000 + 999, fs.statSync(path.join(objects, id.slice(0, 2), id.slice(2)), { throwIfNoEntry: false })?.mtimeMs ?? Infinity);
    fd = fs.openSync(path.join(dir, 'logs', 'HEAD'), 'r');
    const { size } = fs.fstatSync(fd);
    const end = Buffer.alloc(Math.min(size, 16 * 1024));
    fs.readSync(fd, end, 0, end.length, size - end.length);
    let before: string | null = null;
    for (const line of end.toString('utf8').trimEnd().split('\n').reverse()) {
      const [, was, is, at] = /^([0-9a-f]{40,}) ([0-9a-f]{40,}) .*> (\d+) [+-]\d{4}\t(?:commit(?: \((?:amend|initial)\))?|revert|cherry-pick): /.exec(line) ?? [];
      if (!was || made(is, at) < since) break;
      before = /^0+$/.test(was) ? NOTHING[was.length] : was;
    }
    return before;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * Changed files of one repository, and of up to `nestedMax` repositories inside it. In those (`inner`)
 * git also gets fsmonitor turned off: the project's own repository is one Claude Code runs git in anyway.
 */
function editsIn(ctx: Ctx, root: string, nestedMax: number, inner = false): Found | null {
  if (isSlow(root, ctx.now)) return null;
  const run = (args: string[]) =>
    spawnSync(ctx.git, ['-c', 'core.quotepath=off', ...(inner ? ['-c', 'core.fsmonitor=false'] : []), ...args], {
      cwd: root,
      encoding: 'utf8',
      timeout: Math.max(1, Math.min(ctx.timeoutMs, ctx.end - Date.now())),
      windowsHide: true,
      maxBuffer: 16 << 20,
      // Never take index.lock: Claude may be running git at the same moment.
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
    });
  if (ctx.end - Date.now() < 100) return null;
  const st = run(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
  if (st.error || st.signal) {
    // Too slow (a huge repository, or a busy machine): twice within an hour, and it is left alone a while.
    recordTimeout(root, ctx.now);
    return null;
  }
  if (st.status !== 0 || typeof st.stdout !== 'string') return null;

  const changed: Changed[] = [];
  const nested: string[] = [];
  const consider = (s: Status, committed = false) => {
    try {
      // lstat: a symbolic link is not a file to show, and what it points to may be outside the project.
      const m = fs.lstatSync(path.join(root, s.rel));
      if (m.isFile() && m.mtimeMs >= ctx.since && m.mtimeMs <= ctx.now + SLACK_MS) changed.push({ ...s, committed, mtime: m.mtimeMs, size: m.size, born: m.birthtimeMs });
    } catch {
      /* gone again */
    }
  };
  /** Until when the files git named are looked at, from now on. */
  const lookUntil = () => Math.max(ctx.end - READ_MS, Date.now() + LOOK_MS);
  const before = headBefore(root, ctx.commits);
  const inIt = new Set<string>();
  if (before) {
    const r = run(['diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', '--diff-filter=AM', before, 'HEAD']);
    if (r.status === 0) for (const rel of r.stdout.split('\0').filter(Boolean)) inIt.add(rel);
    const until = lookUntil();
    for (const rel of inIt) if (Date.now() < until) consider({ rel, untracked: false }, true);
  }
  const until = lookUntil();
  for (const s of parseStatus(st.stdout)) {
    if (Date.now() > until) break; // tens of thousands of files never committed: show what was found
    // A repository inside this one shows as one untracked folder: git does not look into it.
    if (s.untracked && s.rel.endsWith('/')) {
      if (nested.length < nestedMax && plainRepo(path.join(root, s.rel))) nested.push(path.join(root, s.rel));
      continue;
    }
    if (!inIt.has(s.rel)) consider(s);
  }
  changed.sort((a, b) => b.mtime - a.mtime);
  const shown = changed.slice(0, MAX_SHELL_FILES);
  // Before git compares them: what is written in between then shows as a change that does not fit, not as part of this one.
  // The small ones first: a few videos must not leave a source file without its text.
  let [room, toRead] = [MAX_HASHED_ALL, MAX_READ];
  for (const c of [...shown].sort((a, b) => a.size - b.size)) {
    if (c.size > Math.min(room, MAX_HASHED)) continue;
    room -= c.size;
    try {
      const bytes = fs.readFileSync(path.join(root, c.rel));
      c.now = createHash('sha1').update(bytes).digest('hex');
      toRead -= c.size;
      if (toRead >= 0) c.bytes = bytes;
    } catch {
      /* gone again */
    }
  }

  const tooLarge = new Set<string>();
  /** What these files hold that the commit does not, and what that has instead (`bases`); null when git cannot say. */
  const compare = (commit: string, files: Changed[]): { diffs: Map<string, DiffHunk[] | 'binary'>; bases: Map<string, string> } | null => {
    const bases = new Map<string, string>();
    if (!files.length) return { diffs: new Map(), bases };
    // Spelled out: your git config can change the prefixes, leave out the space of an empty line, or show one file as a copy of another.
    const diff = (some: Changed[]) =>
      run(['-c', 'diff.suppressBlankEmpty=false', 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--full-index', '--src-prefix=a/', '--dst-prefix=b/', '-U3', commit, '--', ...some.map((c) => c.rel)]);
    let d = diff(files);
    // One rewritten data file or lockfile can be more than fits: the others are still shown whole.
    if (overflowed(d)) {
      for (const c of files) if (c.size > MAX_NEW_BYTES) tooLarge.add(c.rel);
      const others = files.filter((c) => !tooLarge.has(c.rel));
      if (others.length && others.length < files.length) d = diff(others);
      if (overflowed(d)) {
        for (const c of others) tooLarge.add(c.rel);
        return { diffs: new Map(), bases };
      }
    }
    return d.status === 0 && typeof d.stdout === 'string' ? { diffs: parseDiff(d.stdout, bases), bases } : null;
  };
  // One diff for every tracked file; with no commit yet (no HEAD), they read as new files.
  // Any other failure (out of time, an unreadable object) leaves them out: never a changed file shown as new.
  const tracked = shown.filter((c) => !c.untracked);
  const last = compare('HEAD', tracked);
  const past = compare(before ?? 'HEAD', tracked.filter((c) => c.committed));
  // Committed, and back to what it was before that: what there is to see is how it differs from the commit.
  for (const c of tracked) if (c.committed && past && !past.diffs.has(c.rel) && last?.diffs.has(c.rel)) c.committed = false;
  const noHead = !last && run(['rev-parse', '--verify', '--quiet', 'HEAD']).status === 1;

  const edits: EditInfo[] = [];
  for (const c of shown) {
    const those = c.committed ? past : last;
    const info =
      c.untracked || noHead
        ? newFileEdit(root, c, ctx.since)
        : tooLarge.has(c.rel)
          ? { ...cardBase(root, c), noText: 'large' as const }
          : those
            ? those.diffs.get(c.rel)?.length === 0
              ? newFileEdit(root, c, ctx.since) // empty, and git has it by now
              : changedFileEdit(root, c, those.diffs.get(c.rel), those.bases.get(c.rel))
            : null;
    if (info) edits.push(info);
  }
  const rest = changed.slice(MAX_SHELL_FILES).map((c) => path.join(root, c.rel));
  for (const dir of nested) {
    const inside = editsIn(ctx, dir, 0, true);
    edits.push(...(inside?.edits ?? []));
    rest.push(...(inside?.rest ?? []));
  }
  return { edits, rest };
}

/** git had more to say than the hook reads (maxBuffer). */
const overflowed = (r: { error?: Error }) => (r.error as { code?: string } | undefined)?.code === 'ENOBUFS';

function cardBase(root: string, c: Changed): Pick<EditInfo, 'file' | 'kind' | 'mtime' | 'whole' | 'odd' | 'committed'> {
  const name = path.join(root, c.rel);
  const file = safeText(name);
  return { file, kind: 'shell', mtime: Math.floor(c.mtime), ...(c.now ? { whole: { now: c.now } } : {}), ...(file === name ? {} : { odd: true }), ...(c.committed ? { committed: true } : {}) };
}

/**
 * A card for a file git does not know: all of it, or why it is not shown. Null if it is gone again. It is
 * called new when it was made while the command ran. (One written anew through a second file, as sed -i
 * does, looks the same, so such a card is never taken back: undo.ts.)
 */
function newFileEdit(root: string, c: Changed, since: number): EditInfo | null {
  const base = { ...cardBase(root, c), ...(c.born >= since ? { created: true } : {}) };
  // Too much of it, or with the other new files.
  if (c.size > MAX_NEW_BYTES || (c.now && !c.bytes)) return { ...base, noText: 'large' };
  if (!c.bytes) return null;
  if (looksBinary(c.bytes.subarray(0, SNIFF_BYTES))) return { ...base, noText: 'binary' };
  const now = linesOf(c.bytes.toString('utf8'));
  const lines = now[now.length - 1] === '' ? now.slice(0, -1) : now;
  return withPatch(base, [{ oldStart: 0, newStart: 1, lines: lines.map((l) => '+' + l) }], now);
}

/** A card for a tracked file, from its diff against the last commit. Null if it is back to that. */
function changedFileEdit(root: string, c: Changed, hunks: DiffHunk[] | 'binary' | undefined, against?: string): EditInfo | null {
  const base = { ...cardBase(root, c), ...(against ? { base: against } : {}) };
  // git calls a file binary only for a NUL byte: random bytes or an image without one come out as text.
  if (hunks === 'binary' || (hunks?.length && headIsBinary(path.join(root, c.rel)))) return { ...base, noText: 'binary' };
  if (!hunks?.length) return null;
  return withPatch(base, hunks, c.bytes && linesOf(c.bytes.toString('utf8')));
}

/** The card with its patch, saying how much of it was cut to keep the log small. */
export function withPatch(base: EditInfo, hunks: DiffHunk[], now?: string[]): EditInfo {
  const cut = { add: 0, del: 0 };
  const info: EditInfo = { ...base, patch: readPatch({ structuredPatch: hunks, asIs: true }, cut) };
  if (cut.add || cut.del) info.clip = cut;
  // Is that the file git spoke of?
  const holds = (h: DiffHunk) => h.lines.filter((l) => l[0] !== '-' && l[0] !== '\\').every((l, k) => now?.[h.newStart - 1 + k] === plain(l.slice(1)));
  if (now && hunks.every(holds)) {
    info.left = digest(now.join('\n'));
    if (base.base) info.from = digest(beforePatch(now, hunks).join('\n'));
  }
  return info;
}
