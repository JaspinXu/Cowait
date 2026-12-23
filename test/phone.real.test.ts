import { execFileSync, spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { dock, phone, ready, TARGETS } from '../src/phone.js';
import { winCtl, type Rect } from '../src/winctl.js';

// The phone tab with a running Android and the real scrcpy, on Linux and macOS: what the tab's keys do,
// through Cowait's own code. Only when asked (COWAIT_PHONE=1): the workflow "Phone" starts an emulator for it.
const on = process.env.COWAIT_PHONE === '1';
const mac = process.platform === 'darwin';

async function until(what: string, ok: () => Promise<boolean>, ms = 20_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

const run = (bin: string, args: string[]) => execFileSync(bin, args, { encoding: 'utf8' }).trim();

/** Where the phone's window really is, asked of the system rather than of Cowait. */
function whereItIs(): Rect {
  if (mac) {
    const out = run('osascript', ['-e', 'tell application "System Events" to tell process "scrcpy" to get {position, size} of window 1']);
    const [x, y, w, h] = out.split(',').map(Number);
    return { x, y, w, h };
  }
  const id = run('xdotool', ['search', '--name', '^Cowait Phone']).split('\n')[0];
  const g = Object.fromEntries(run('xdotool', ['getwindowgeometry', '--shell', id]).split('\n').map((l) => l.split('=')));
  return { x: Number(g.X), y: Number(g.Y), w: Number(g.WIDTH), h: Number(g.HEIGHT) };
}

/** Which window (Linux) or app (macOS) has the keyboard. */
const inFront = () => (mac ? run('osascript', ['-e', 'tell application "System Events" to get name of first process whose frontmost is true']) : run('xdotool', ['getactivewindow']));

function picture(name: string): void {
  const to = `${process.env.COWAIT_PICTURES ?? '.'}/${name}.png`;
  if (mac) run('screencapture', ['-x', to]);
  else run('import', ['-window', 'root', to]);
}

describe.runIf(on)('the phone tab with a real Android screen', () => {
  it('opens beside the terminal, steps aside for Claude, comes back and closes', async () => {
    // The window in front: on a desktop it is the terminal the panel runs in.
    const term = mac ? spawn('open', ['-a', 'Terminal']) : spawn('xterm', ['-geometry', '90x40+20+20', '-e', 'sleep', '900']);
    const ctl = winCtl();
    try {
      expect(await ctl.check()).toBeNull();
      await until('a window in front', async () => (await ctl.screen()) !== null);
      const screen = (await ctl.screen())!;
      const want = dock(screen, 'scrcpy');

      const env = await phone.detect('android');
      console.log('found', env, 'screen', screen);
      expect(env.devices).toEqual(['device']);
      expect(ready('android', env)).toBe(true);

      const terminal = inFront();
      await phone.open('scrcpy', env);
      expect(phone.view).toMatchObject({ status: 'on', tool: 'scrcpy' });
      expect(await ctl.state(TARGETS.scrcpy)).toBe('shown');
      let got = whereItIs();
      await until(`beside the terminal: wanted ${JSON.stringify(want)}, last ${JSON.stringify(got)}`, async () => {
        got = whereItIs();
        // The window manager adds a frame; scrcpy may trim the window to the phone's shape.
        return Math.abs(got.x - want.x) <= 60 && Math.abs(got.y - want.y) <= 60 && got.h > want.h * 0.7 && got.h <= want.h + 60;
      });
      console.log('wanted', want, 'got', got);
      await new Promise((r) => setTimeout(r, 3000));
      picture('open');

      await phone.claudeDone();
      expect(phone.view.status).toBe('hidden');
      await until('hidden', async () => (await ctl.state(TARGETS.scrcpy)) === 'min');
      // You were on the phone: the keyboard goes back to the terminal.
      await until('the terminal has the keyboard again', async () => inFront() === terminal);
      picture('claude-done');

      await phone.claudeStarted();
      expect(phone.view.status).toBe('on');
      await until('back', async () => (await ctl.state(TARGETS.scrcpy)) === 'shown');
      await new Promise((r) => setTimeout(r, 1500));
      picture('claude-started');
      // The keyboard stays where you were typing.
      expect(inFront()).toBe(terminal);

      await phone.close();
      expect(phone.view.status).toBe('off');
      await until('closed', async () => (await ctl.state(TARGETS.scrcpy)) === 'none');

      // Once more, closed while it is away.
      await new Promise((r) => setTimeout(r, 2000));
      await phone.open('scrcpy', env);
      expect(phone.view.status).toBe('on');
      await phone.claudeDone();
      await until('hidden again', async () => (await ctl.state(TARGETS.scrcpy)) === 'min');
      await phone.close();
      await until('closed again', async () => (await ctl.state(TARGETS.scrcpy)) === 'none');
    } finally {
      term.kill();
      await phone.close();
    }
  }, 150_000);
});
