import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MacCtl, type WinTarget } from '../src/winctl.js';

// The phone tab's window control on a real Mac desktop, with TextEdit standing in for the phone's app.
// Only when asked (COWAIT_MAC=1): it quits TextEdit. The workflow "Phone" runs it.
const on = process.platform === 'darwin' && process.env.COWAIT_MAC === '1';

async function until(what: string, ok: () => Promise<boolean>, ms = 20_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

// Apps are opened with `open`: a script that tells TextEdit itself what to do needs a permission of its own.
const open = (...args: string[]) => execFileSync('open', args);
const ask = (script: string) => execFileSync('osascript', ['-e', script], { encoding: 'utf8' }).trim();
const front = () => ask('tell application "System Events" to get name of first process whose frontmost is true');

describe.runIf(on)('phone window control on a real Mac', () => {
  it('does not take a program without a window for one that shows', async () => {
    // Finder always runs, and opens no window by itself. scrcpy is like that for its first seconds.
    expect(ask('tell application "System Events" to count windows of process "Finder"')).toBe('0');
    expect(await new MacCtl().state({ app: 'Finder' })).toBe('none');
  });

  it('finds, places, hides, shows and closes an app, and leaves the keyboard where it was', async () => {
    const ctl = new MacCtl();
    const target: WinTarget = { app: 'TextEdit' };
    expect(await ctl.check()).toBeNull();
    expect(await ctl.state(target)).toBe('none');
    const note = join(mkdtempSync(join(tmpdir(), 'cowait-')), 'phone.txt');
    writeFileSync(note, 'the phone');
    open('-a', 'TextEdit', note);
    await until('TextEdit in front', async () => front() === 'TextEdit' && (await ctl.state(target)) === 'shown');

    const screen = await ctl.screen();
    expect(screen?.work.w).toBeGreaterThan(600);
    expect(screen?.term.w).toBeGreaterThan(50);

    expect(await ctl.place(target, { x: 300, y: 120, w: 420, h: 500 }, false)).toBe(true);
    const at = () => ask('tell application "System Events" to tell process "TextEdit" to get {position, size} of window 1').split(', ').map(Number);
    await until('placed', async () => at().every((v, i) => Math.abs(v - [300, 120, 420, 500][i]) <= 4));

    // The terminal you type in.
    open('-a', 'Terminal');
    await until('Terminal in front', async () => front() === 'Terminal');
    expect(await ctl.hide(target)).toBe(true);
    await until('hidden', async () => (await ctl.state(target)) === 'min');
    expect(await ctl.show(target, false)).toBe(true);
    await until('back', async () => (await ctl.state(target)) === 'shown');
    await new Promise((r) => setTimeout(r, 800));
    expect(front()).toBe('Terminal');
    expect(await ctl.show(target, true)).toBe(true);
    await until('in front when asked', async () => front() === 'TextEdit');
    // Put away while you were on the phone: the keyboard goes back to the terminal.
    expect(await ctl.hide(target)).toBe(true);
    await until('the terminal has the keyboard again', async () => front() === 'Terminal');

    expect(await ctl.close(target)).toBe(true);
    await until('closed', async () => (await ctl.state(target)) === 'none');
  }, 90_000);
});
