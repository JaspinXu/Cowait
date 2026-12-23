import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { shQuote, typedLine } from '../src/runtime.js';
import { tempDir } from './helpers.js';

/**
 * `cowait split` in the real terminals: each one is opened, runs `cowait split` in a pane of its own,
 * and must end up with a running panel in the project's folder. Only where asked: COWAIT_TERMINALS
 * names them, as .github/workflows/terminals.yml does. A terminal named there and not installed fails.
 *
 * The panel starts from the terminal's environment, not from ours, so COWAIT_HOME would not reach all
 * of them: this uses the clone's own data folder (data/). Do not run it next to a panel in use.
 */
const list = (v: string | undefined) => (v ?? '').split(',').filter(Boolean);
const terminals = list(process.env.COWAIT_TERMINALS);
const shells = list(process.env.COWAIT_SHELLS);
const root = path.resolve(__dirname, '..');
const cli = path.join(root, 'dist', 'cli.js');
const lock = path.join(root, 'data', 'panel.lock');

let opened: ChildProcess[] = [];
let cleanup: (() => void)[] = [];
afterEach(() => {
  spawnSync(process.execPath, [cli, 'close'], { timeout: 15000 });
  for (const f of cleanup.splice(0)) f();
  for (const p of opened.splice(0)) p.kill();
}, 60_000);

const run = (bin: string, args: string[], env: NodeJS.ProcessEnv = process.env) => {
  const r = spawnSync(bin, args, { encoding: 'utf8', timeout: 30000, env });
  return `${r.error?.message ?? ''}${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
};
/** Start a terminal and keep what it says about itself. */
let saying = '';
const open = (bin: string, args: string[]) => {
  saying = '';
  const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  p.on('error', (e) => (saying += e.message));
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (saying += d));
  opened.push(p);
};
const osa = (...lines: string[]) => run('osascript', lines.flatMap((l) => ['-e', l]));
/** Start a Mac app and wait until it answers scripts. */
const launch = (app: string, id: string) => {
  cleanup.push(() => osa(`tell application id "${id}" to quit`));
  const said = run('open', [`/Applications/${app}.app`]);
  for (let i = 0; i < 20 && osa(`application id "${id}" is running`) !== 'true'; i++) run('sleep', ['0.5']);
  return said;
};

/** A folder with a space and a quote in its name, and a script that runs `cowait split` there. */
function project(): { dir: string; script: string; log: string } {
  const base = tempDir('terminal-');
  const dir = path.join(base, "it's a project");
  fs.mkdirSync(dir);
  const log = path.join(base, 'split.log');
  const script = path.join(base, 'inside.sh');
  // The terminal's own variables, for the log: what `cowait split` had to go by.
  fs.writeFileSync(
    script,
    `#!/bin/sh\ncd ${shQuote(dir)}\nenv | grep -E '^(TERM|TMUX|ZELLIJ|WEZTERM|KITTY|GHOSTTY|ITERM)' > ${shQuote(log)}\nif [ -n "$WEZTERM_PANE" ]; then ls -la "$WEZTERM_UNIX_SOCKET" >> ${shQuote(log)} 2>&1; wezterm cli --no-auto-start list >> ${shQuote(log)} 2>&1 & sleep 4; kill $! 2>/dev/null; fi\n${shQuote(process.execPath)} ${shQuote(cli)} split >> ${shQuote(log)} 2>&1\necho "exit $?" >> ${shQuote(log)}\nsleep 90\n`,
    { mode: 0o755 },
  );
  return { dir, script, log };
}

const tmux = (...a: string[]) => run('tmux', ['-L', 'cowait-test', '-f', '/dev/null', ...a]);

/** tmux on a server of its own, with this shell as the one it opens panes with. */
function inTmux(shell: string, ...command: string[]) {
  cleanup.push(() => tmux('kill-server'));
  return tmux('new-session', '-d', '-x', '200', '-y', '50', 'sleep 1', ';', 'set', '-g', 'default-shell', shell, ';', 'set', '-g', 'remain-on-exit', 'on', ';', 'new-window', ...command);
}

const START: Record<string, (script: string) => string | void> = {
  tmux: (script) => inTmux('/bin/sh', script),
  zellij: (script) => {
    cleanup.push(() => run('zellij', ['delete-session', '--force', 'cowait-test']));
    // zellij needs a terminal around it: a tmux pane, without the variable that would make split pick tmux.
    const said = inTmux('/bin/sh', 'env -u TMUX -u TMUX_PANE zellij --session cowait-test');
    for (let i = 0; i < 20 && !run('zellij', ['list-sessions', '--short']).includes('cowait-test'); i++) run('sleep', ['0.5']);
    run('sleep', ['2']);
    return `${said}${run('zellij', ['--session', 'cowait-test', 'run', '--', script])}`;
  },
  kitty: (script) => open('kitty', ['--config', 'NONE', '-o', 'allow_remote_control=yes', '-o', 'enabled_layouts=splits', script]),
  // GitHub's Macs have no OpenGL, but Metal.
  wezterm: (script) => open('wezterm', ['--config', `front_end='${process.platform === 'darwin' ? 'WebGpu' : 'Software'}'`, 'start', '--always-new-process', '--', script]),
  iterm2: (script) => {
    const said = launch('iTerm', 'com.googlecode.iterm2');
    // Typed, not `create window … command`: a split repeats the command its window was opened with.
    return said + osa('tell application id "com.googlecode.iterm2"', 'set w to (create window with default profile)', `tell current session of w to write text ${JSON.stringify(shQuote(script))}`, 'end tell');
  },
  ghostty: (script) => {
    const said = launch('Ghostty', 'com.mitchellh.ghostty');
    return said + osa('tell application id "com.mitchellh.ghostty"', 'set cfg to new surface configuration', `set command of cfg to ${JSON.stringify(shQuote(script))}`, 'new window with configuration cfg', 'end tell');
  },
};

const pidOf = () => {
  try {
    return Number(/\d+/.exec(fs.readFileSync(lock, 'utf8'))?.[0]) || 0;
  } catch {
    return 0;
  }
};
/** The folder a process works in. */
const cwdOf = (pid: number) => (process.platform === 'linux' ? fs.readlinkSync(`/proc/${pid}/cwd`) : (/^n(.*)$/m.exec(run('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn']))?.[1] ?? ''));

async function panelIn(dir: string, log: string, said: string | void): Promise<void> {
  const end = Date.now() + 40_000;
  while (!pidOf() && Date.now() < end) await new Promise((r) => setTimeout(r, 200));
  // What the terminal shows, when it can be asked: why nothing came of it.
  const screen = pidOf() ? '' : tmux('capture-pane', '-p').replace(/\n{2,}/g, '\n');
  const seen = `${said ?? ''}\n${saying.slice(-3000)}\n${screen}\n${fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '(cowait split never ran)'}`;
  expect(pidOf(), seen).toBeGreaterThan(0);
  expect(cwdOf(pidOf()), seen).toBe(fs.realpathSync(dir));
  expect(run(process.execPath, [cli, 'close'])).toMatch(/Closed|已关闭/);
}

describe.runIf(terminals.length)('cowait split in a real terminal', () => {
  for (const name of terminals)
    it(name, { timeout: 90_000, retry: 0 }, async () => {
      const { dir, script, log } = project();
      await panelIn(dir, log, START[name](script));
    });
});

describe.runIf(shells.length)('whatever shell the panes open with', () => {
  for (const shell of shells) {
    it(`tmux with ${shell}`, { timeout: 90_000, retry: 0 }, async () => {
      const { dir, script, log } = project();
      const bin = run('/bin/sh', ['-c', `command -v ${shell}`]);
      await panelIn(dir, log, `${bin}\n${inTmux(bin, script)}`);
    });

    it(`${shell} runs the line typed into iTerm2`, { timeout: 60_000, retry: 0 }, () => {
      const { dir } = project();
      expect(run(shell, ['-c', typedLine(dir, [process.execPath, '-p', 'process.cwd()'])])).toBe(fs.realpathSync(dir));
    });
  }
});
