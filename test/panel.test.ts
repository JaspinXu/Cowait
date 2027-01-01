/**
 * The real panel process (dist/cli.js, built by `npm test`), in a fake terminal: start, crash,
 * signals, lock. stdout and stderr go to one file, so the bytes are in the order a terminal shows them.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tempDir } from './helpers.js';

const cliJs = path.resolve(__dirname, '../dist/cli.js');
const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

// Make stdout/stderr (and stdin unless told not to) look like a terminal of COLS x ROWS, so the panel
// takes its interactive path (alternate screen, mouse, raw keys) while writing to a file.
// A signal is delivered the way Node does when the OS sends one: its signal wrap calls process.emit(sig, sig).
const PRELOAD = `
const cols = Number(process.env.T_COLS || 60), rows = Number(process.env.T_ROWS || 26);
if (process.env.T_STDOUT_TTY !== '0')
  for (const s of [process.stdout, process.stderr]) {
    Object.defineProperty(s, 'isTTY', { value: true, configurable: true });
    Object.defineProperty(s, 'columns', { value: cols, configurable: true });
    Object.defineProperty(s, 'rows', { value: rows, configurable: true });
  }
if (process.env.T_STDIN_TTY !== '0') {
  Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
  process.stdin.setRawMode = function () {
    if (process.env.T_RAW_FAIL) throw new Error('raw mode broke (test)');
    return this;
  };
}
const trigger = process.env.T_SIGNAL_FILE;
if (trigger) {
  const fs = await import('node:fs');
  const t = setInterval(() => {
    let sig = '';
    try { sig = fs.readFileSync(trigger, 'utf8'); } catch { return; }
    if (!sig) return; // the test has created the file but not written it yet
    clearInterval(t);
    process.emit(sig, sig);
  }, 25);
  t.unref();
}
`;

/** A scratch data folder, HOME and project folder; nothing points at the developer's real ones. */
function sandbox(state?: object) {
  const root = tempDir('cowait-panel-');
  const home = path.join(root, 'data');
  const user = path.join(root, 'user'); // HOME and Claude's config: never the developer's real ~/.claude
  const proj = path.join(root, 'proj');
  for (const d of [home, user, proj]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ lang: 'en', updateCheck: false }));
  if (state) fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify(state));
  const preload = path.join(root, 'tty.mjs');
  fs.writeFileSync(preload, PRELOAD);
  const env = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => {
    const e: NodeJS.ProcessEnv = { ...process.env, COWAIT_HOME: home, HOME: user, USERPROFILE: user, CLAUDE_CONFIG_DIR: path.join(user, '.claude'), ...extra };
    for (const k of ['CI', 'CONTINUOUS_INTEGRATION', 'NO_COLOR']) if (!(k in extra)) delete e[k];
    return e;
  };
  return { root, home, proj, env, nodeArgs: ['--import', pathToFileURL(preload).href, cliJs] };
}

interface Panel {
  child: ChildProcess;
  home: string;
  /** Everything written to stdout and stderr so far. */
  out: () => string;
  waitFor: (pred: () => boolean, ms?: number) => Promise<boolean>;
  exited: Promise<number | null | 'still running'>;
  signal: (sig: string) => void;
  /** Another `cowait` command, run as the user would in another terminal (same data folder). */
  cli: (args: string[]) => ReturnType<typeof spawnSync>;
}

function startPanel(opts: { env?: Record<string, string>; state?: object; args?: string[] } = {}): Panel {
  const { root, home, proj, env, nodeArgs } = sandbox(opts.state);
  const outFile = path.join(root, 'out.txt');
  const fd = fs.openSync(outFile, 'w');
  const trigger = path.join(root, 'signal');
  const child = spawn(process.execPath, [...nodeArgs, ...(opts.args ?? [])], { cwd: proj, env: env({ T_SIGNAL_FILE: trigger, ...opts.env }), stdio: ['pipe', fd, fd] });
  fs.closeSync(fd);
  const done = new Promise<number | null>((res) => child.on('exit', (code) => res(code)));
  // Its exit code, or 'still running' 15 s after the test starts waiting (a red run must fail, not hang the test).
  // Counted from the wait, not the spawn: on a loaded machine starting the panel alone can take most of 15 s.
  let exited: Promise<number | null | 'still running'> | undefined;
  const out = () => fs.readFileSync(outFile, 'utf8');
  const waitFor = async (pred: () => boolean, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (pred()) return true;
      await sleep(50);
    }
    return pred();
  };
  return {
    child,
    home,
    out,
    waitFor,
    get exited() {
      return (exited ??= Promise.race([done, sleep(15000).then(() => 'still running' as const)]));
    },
    signal: (sig) => fs.writeFileSync(trigger, sig),
    cli: (args) => spawnSync(process.execPath, [cliJs, ...args], { cwd: proj, env: env(), encoding: 'utf8', timeout: 20000 }),
  };
}

/** Stop a panel a test left running (a red run of a test that expected it to quit). */
function stop(p: Panel) {
  if (p.child.exitCode === null) p.child.kill();
}

const MOUSE_ON = '\x1b[?1000h';

/** After the panel quit: mouse reporting off, main screen back, cursor on, lock released. */
const expectRestored = (p: Panel) => {
  const out = p.out();
  const on = out.lastIndexOf(MOUSE_ON);
  expect(out.lastIndexOf('\x1b[?1000l'), out).toBeGreaterThan(on);
  expect(out.lastIndexOf('\x1b[?1049l')).toBeGreaterThan(on);
  expect(out.lastIndexOf('\x1b[?25h')).toBeGreaterThan(on);
  expect(fs.existsSync(path.join(p.home, 'panel.lock'))).toBe(false);
};

describe('cowait close', () => {
  // `/cowait close` in Claude Code, or `cowait close` in any terminal: the panel quits as if q were pressed.
  it('asks the running panel to quit, and it leaves the terminal as q does', async () => {
    const p = startPanel();
    try {
      expect(await p.waitFor(() => p.out().includes(MOUSE_ON)), p.out()).toBe(true);
      const r = p.cli(['close']);
      expect(String(r.stdout) + String(r.stderr)).toMatch(/Closed the Cowait panel/);
      expect(r.status).toBe(0);
      expect(await p.exited).toBe(0);
      expectRestored(p);
      expect(fs.readdirSync(p.home)).not.toContain('panel.quit'); // the request is used up
    } finally {
      stop(p);
    }
  }, 30000);

  it('closes the demo too (cowait demo keeps its own data folder)', async () => {
    const p = startPanel({ args: ['demo', '--fast'] });
    try {
      expect(await p.waitFor(() => p.out().includes(MOUSE_ON)), p.out()).toBe(true);
      const r = p.cli(['close']);
      expect(String(r.stdout) + String(r.stderr)).toMatch(/Closed the Cowait panel/);
      expect(await p.exited).toBe(0);
    } finally {
      stop(p);
    }
  }, 30000);

  it('closes a demo opened from the welcome screen, and the real panel does not come back', async () => {
    const p = startPanel();
    try {
      expect(await p.waitFor(() => p.out().includes('small games')), p.out()).toBe(true);
      await sleep(300);
      p.child.stdin.write('d');
      expect(await p.waitFor(() => fs.existsSync(path.join(p.home, 'demo', 'panel.lock'))), p.out()).toBe(true);
      const r = p.cli(['close']);
      expect(String(r.stdout) + String(r.stderr)).toMatch(/Closed the Cowait panel/);
      expect(await p.exited).toBe(0);
      expect(fs.existsSync(path.join(p.home, 'panel.lock'))).toBe(false);
    } finally {
      stop(p);
    }
  }, 30000);

  it('a demo run on its own says how to go on once it is over, back on the ordinary screen', async () => {
    const p = startPanel({ args: ['demo', '--fast'] });
    try {
      expect(await p.waitFor(() => p.out().includes(MOUSE_ON)), p.out()).toBe(true);
      await sleep(300);
      p.child.stdin.write('q');
      expect(await p.exited).toBe(0);
      const after = p.out().slice(p.out().lastIndexOf('\x1b[?1049l'));
      expect(after).toContain('cowait split');
      // This copy is not a throwaway npx run: nothing to install first.
      expect(after).not.toContain('npm install');
    } finally {
      stop(p);
    }
  }, 30000);

  it('never says closed when the panel did not take the request, and leaves no request behind', async () => {
    const { home, proj, env } = sandbox();
    const lock = path.join(home, 'panel.lock');
    // Holds the lock, then lets it go without ever reading the request: a panel switching to the demo,
    // or one too busy to answer. Only a panel that took the request and quit counts as closed.
    const other = spawn(process.execPath, ['-e', 'setTimeout(() => require("fs").rmSync(process.argv[1], { force: true }), 1000); setTimeout(() => {}, 60000)', lock]);
    try {
      fs.writeFileSync(lock, JSON.stringify({ pid: other.pid, t: Date.now() }));
      const r = spawnSync(process.execPath, [cliJs, 'close'], { cwd: proj, env: env(), encoding: 'utf8', timeout: 20000 });
      expect(r.stdout).toMatch(/did not answer/);
      expect(r.status).toBe(1);
      expect(fs.readdirSync(home)).not.toContain('panel.quit');
    } finally {
      other.kill();
    }
  }, 30000);

  it('says so when no panel is running, and leaves no request behind for the next one', () => {
    const { home, proj, env } = sandbox();
    const r = spawnSync(process.execPath, [cliJs, 'close'], { cwd: proj, env: env(), encoding: 'utf8', timeout: 20000 });
    expect(r.stdout).toMatch(/No Cowait panel is running/);
    expect(r.status).toBe(0);
    expect(fs.readdirSync(home)).not.toContain('panel.quit');
  });
});

describe('cowait without a terminal', () => {
  // Claude Code's Bash tool, `!cowait`, `echo | cowait`, ssh without -t and Git Bash in mintty give the panel pipes.
  const cases: [string, string[], Record<string, string>][] = [
    ['input and output are pipes', [], { T_STDIN_TTY: '0', T_STDOUT_TTY: '0' }],
    ['input is a pipe', [], { T_STDIN_TTY: '0' }],
    ['output is a pipe', [], { T_STDOUT_TTY: '0' }],
    ['the demo, input is a pipe', ['demo', '--fast'], { T_STDIN_TTY: '0' }],
  ];
  it.each(cases)('%s: says how to open it, exits 1 and saves nothing', (_name, args, tty) => {
    // A returning user: today's first open is worth the daily bonus, which must still be there next time.
    const state = JSON.stringify({ onboarded: true, energy: 10, lastDaily: '2000-01-01' });
    const sb = sandbox(JSON.parse(state));
    const r = spawnSync(process.execPath, [...sb.nodeArgs, ...args], { cwd: sb.proj, env: sb.env(tty), input: '', encoding: 'utf8', timeout: 20000 });
    expect(r.status, r.stdout + r.stderr).toBe(1);
    expect(r.stderr).toMatch(/interactive terminal[\s\S]*cowait split/);
    expect(r.stdout + r.stderr).not.toMatch(/Raw mode|\x1b\[\?1049h/);
    expect(fs.readFileSync(path.join(sb.home, 'state.json'), 'utf8')).toBe(state);
    expect(fs.readdirSync(sb.home).sort()).toEqual(['config.json', 'state.json']); // no lock, no demo folder
  }, 30000);
});

describe('panel crash', () => {
  it('leaves the alternate screen before printing the error, so the user can read it and report it', async () => {
    // Ink catches an error in any render or effect and rejects waitUntilExit: here its own raw-mode call throws.
    const p = startPanel({ env: { T_RAW_FAIL: '1' } });
    try {
      expect(await p.exited).toBe(1);
      const out = p.out();
      expect(out).toContain('\x1b[?1049h');
      const leave = out.lastIndexOf('\x1b[?1049l');
      expect(leave, out).toBeGreaterThan(0);
      // Switching back to the main screen discards what was drawn on the alternate one: the message must come after.
      const after = out.slice(leave);
      expect(after).toContain('raw mode broke (test)');
      expect(after).toContain('github.com/JaspinXu/Cowait/issues');
      expect(after).not.toContain('\x1b[?1000h');
      expect(fs.existsSync(path.join(p.home, 'panel.lock'))).toBe(false);
    } finally {
      stop(p);
    }
  }, 30000);
});

describe('panel killed by a signal', () => {
  // SIGHUP: its window or pane was closed (on Windows too: Node turns the console's close event into SIGHUP).
  // SIGTERM: kill / pkill. SIGINT: kill -INT. SIGBREAK: Ctrl+Break on Windows.
  const signals = ['SIGHUP', 'SIGTERM', 'SIGINT', ...(process.platform === 'win32' ? ['SIGBREAK'] : [])];
  it.each(signals)('%s restores the terminal and releases the lock', async (sig) => {
    const p = startPanel();
    try {
      expect(await p.waitFor(() => p.out().includes(MOUSE_ON)), p.out()).toBe(true);
      expect(fs.existsSync(path.join(p.home, 'panel.lock'))).toBe(true);
      p.signal(sig);
      expect(await p.exited).toBe(128 + (os.constants.signals as Record<string, number>)[sig]);
      expectRestored(p);
    } finally {
      stop(p);
    }
  }, 30000);

  it.skipIf(process.platform === 'win32')('a real SIGTERM from the system does the same', async () => {
    const p = startPanel();
    try {
      expect(await p.waitFor(() => p.out().includes(MOUSE_ON)), p.out()).toBe(true);
      p.child.kill('SIGTERM');
      expect(await p.exited).toBe(143);
      expectRestored(p);
    } finally {
      stop(p);
    }
  }, 30000);
});

describe('panel in a shell that exports CI', () => {
  // Some dev containers and build boxes set CI everywhere; Ink's CI mode draws nothing until it exits.
  it.each([['NOT_CI', 'control'], ['CI', '1'], ['CI', 'true'], ['CONTINUOUS_INTEGRATION', 'true']])('%s=%s still draws the panel', async (name, value) => {
    const p = startPanel({ env: { [name]: value } });
    try {
      expect(await p.waitFor(() => p.out().includes(MOUSE_ON)), p.out()).toBe(true);
      // The welcome screen, drawn while the panel runs (not only as it exits).
      expect(await p.waitFor(() => p.out().includes('small games', p.out().indexOf('\x1b[?1049h')), 5000), JSON.stringify(p.out())).toBe(true);
      expect(p.child.exitCode).toBeNull();
    } finally {
      stop(p);
    }
  }, 30000);
});

describe('panel lock heartbeat', () => {
  it('a running panel keeps its lock fresh, so a long session is never mistaken for a dead one', async () => {
    const p = startPanel();
    try {
      expect(await p.waitFor(() => p.out().includes(MOUSE_ON)), p.out()).toBe(true);
      const lock = path.join(p.home, 'panel.lock');
      const old = new Date(Date.now() - 60_000);
      fs.utimesSync(lock, old, old);
      // The panel touches it every 10 s.
      expect(await p.waitFor(() => Date.now() - fs.statSync(lock).mtimeMs < 15_000, 13_000)).toBe(true);
    } finally {
      stop(p);
    }
  }, 30000);
});
