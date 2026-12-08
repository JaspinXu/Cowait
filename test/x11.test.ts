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
    console.log(spawnSync('xdotool', ['version'], { encoding: 'utf8' }).stdout.trim());
    const ctl = new XdoCtl();
    expect(await ctl.check()).toBeNull();
    const target: WinTarget = { title: 'Cowait Phone' };
    expect(await ctl.state(target)).toBe('none');
    // A stand-in for scrcpy's window: same title, an ordinary X client.
    const app = spawn('xterm', ['-T', 'Cowait Phone', '-geometry', '40x20+10+10'], { stdio: 'ignore' });
    let gone = false;
    app.on('exit', () => (gone = true));
    try {
      await until(async () => (await ctl.state(target)) === 'shown');
      const screen = await ctl.screen();
      expect(screen).not.toBeNull();

      expect(await ctl.place(target, { x: 300, y: 120, w: 320, h: 480 }, false)).toBe(true);
      await until(async () => {
        const g = geometry('Cowait Phone');
        // The window manager may shift it by its frame, and xterm sizes itself in whole characters.
        return Math.abs(g.X - 300) <= 40 && Math.abs(g.Y - 120) <= 60 && Math.abs(g.WIDTH - 320) <= 24 && Math.abs(g.HEIGHT - 480) <= 30;
      });

      expect(await ctl.hide(target)).toBe(true);
      await until(async () => (await ctl.state(target)) === 'min');
      expect(await ctl.show(target, false)).toBe(true);
      await until(async () => (await ctl.state(target)) === 'shown');

      // As its close button: the app quits by itself.
      expect(await ctl.close(target)).toBe(true);
      await until(async () => gone);
      expect(await ctl.state(target)).toBe('none');
    } finally {
      if (!gone) app.kill();
    }
  }, 60_000);
});
