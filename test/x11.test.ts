import { spawn, spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { XdoCtl, type WinTarget } from '../src/winctl.js';

// The phone tab's window control on a real X server with a window manager. Only when asked
// (COWAIT_X11=1): the CI job "phone window control (Linux X11)" runs it under xvfb-run with openbox.
const on = process.platform === 'linux' && process.env.COWAIT_X11 === '1';

async function until(ok: () => Promise<boolean>, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
}

function geometry(title: string): Record<string, number> {
  const id = spawnSync('xdotool', ['search', '--name', `^${title}`], { encoding: 'utf8' }).stdout.split('\n')[0];
  const out = spawnSync('xdotool', ['getwindowgeometry', '--shell', id], { encoding: 'utf8' }).stdout;
  return Object.fromEntries(out.trim().split('\n').map((l) => [l.split('=')[0], Number(l.split('=')[1])]));
}

describe.runIf(on)('phone window control on a real X11 desktop', () => {
  it('finds, places, hides, shows and closes a window by its title', async () => {
    const ctl = new XdoCtl();
    expect(await ctl.check()).toBeNull();
    const target: WinTarget = { title: 'Cowait Phone' };
    expect(await ctl.state(target)).toBe('none');
    // A stand-in for scrcpy's window: same title, an ordinary X client. It runs sleep rather than a shell,
    // which would put its own title on the window.
    const app = spawn('xterm', ['-T', 'Cowait Phone', '-geometry', '40x20+10+10', '-e', 'sleep', '600'], { stdio: ['ignore', 'pipe', 'pipe'] });
    // The terminal you type in.
    const term = spawn('xterm', ['-T', 'Terminal', '-geometry', '60x20+700+10', '-e', 'sleep', '600'], { stdio: 'ignore' });
    const front = () => spawnSync('xdotool', ['getactivewindow', 'getwindowname'], { encoding: 'utf8' }).stdout.trim();
    let said = '';
    let gone = false;
    app.stderr.on('data', (d) => (said += d));
    app.on('exit', () => (gone = true));
    try {
      await until(async () => (await ctl.state(target)) === 'shown');
      // The screen is read from the active window: openbox may take a moment to make the new one active.
      await until(async () => (await ctl.screen()) !== null);

      expect(await ctl.place(target, { x: 300, y: 120, w: 320, h: 480 }, false)).toBe(true);
      await until(async () => {
        const g = geometry('Cowait Phone');
        // The window manager may shift it by its frame, and xterm sizes itself in whole characters.
        return Math.abs(g.X - 300) <= 40 && Math.abs(g.Y - 120) <= 60 && Math.abs(g.WIDTH - 320) <= 24 && Math.abs(g.HEIGHT - 480) <= 30;
      });

      expect(await ctl.hide(target)).toBe(true);
      await until(async () => (await ctl.state(target)) === 'min');
      await until(async () => front() === 'Terminal');
      // Claude got its next task: the phone comes back, and you can go on typing.
      expect(await ctl.show(target, false)).toBe(true);
      await until(async () => (await ctl.state(target)) === 'shown');
      await new Promise((r) => setTimeout(r, 800));
      expect(front()).toBe('Terminal');
      // Asked for by you, it takes the keyboard.
      expect(await ctl.show(target, true)).toBe(true);
      await until(async () => front() === 'Cowait Phone');

      // As its close button: the app quits by itself, not of an X error (the job installs wmctrl).
      expect(await ctl.close(target)).toBe(true);
      await until(async () => gone);
      expect(said).not.toContain('X Error');
      expect(await ctl.state(target)).toBe('none');
    } finally {
      term.kill();
      if (!gone) {
        app.kill();
        // A retry starts by expecting no such window: wait for this one to go.
        await until(async () => (await ctl.state(target)) === 'none').catch(() => {});
      }
    }
  }, 60_000);
});
