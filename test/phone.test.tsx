import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { App } from '../src/ui/App.js';
import { newState } from '../src/engine/state.js';
import { loadState } from '../src/engine/store.js';
import { DEFAULT_CONFIG, loadConfig, type Config } from '../src/config.js';
import { detect, dock, findAdb, findPane, paneAt, parseAdb, phone, PhoneSession, readAdb, ready, scrcpyArgs, shellFolders, steps, TARGETS, toolFor, type PhoneEnv } from '../src/phone.js';
import { MacCtl, parseScreen, setWinCtl, winCtl, WindowsCtl, XdoCtl, type Rect, type Run, type Screen, type WinCtl, type WinProblem, type WinState } from '../src/winctl.js';
import { setInjector } from '../src/ui/mouse.js';
import { tempDir, tempHome } from './helpers.js';
import { clickOn, renderSized, widest } from './render.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await sleep(15);
};

/** Stands in for the window manager: remembers what was asked of it. */
class FakeCtl implements WinCtl {
  st: WinState = 'shown';
  calls: string[] = [];
  problem: WinProblem | null = null;
  screenAt: Screen | null = { term: { x: 0, y: 0, w: 1600, h: 1000 }, work: { x: 0, y: 0, w: 1920, h: 1040 }, scale: 1 };
  async check() {
    return this.problem;
  }
  async screen() {
    return this.screenAt;
  }
  async state() {
    return this.st;
  }
  async place(_t: unknown, r: Rect, activate: boolean) {
    this.calls.push(`place ${r.x},${r.y} ${r.w}x${r.h}${activate ? ' focus' : ''}`);
    this.st = 'shown';
    return true;
  }
  async show(_t: unknown, activate: boolean) {
    this.calls.push(`show${activate ? ' focus' : ''}`);
    this.st = 'shown';
    return true;
  }
  async hide() {
    this.calls.push('hide');
    this.st = 'min';
    return true;
  }
  dispose() {}
}

/**
 * A pretend X11 desktop with one scrcpy window, answering xdotool and xprop as they answer on a
 * real one: `search` fails (exit 1) when nothing matches, and a minimized window is still found by
 * `search --name` but carries _NET_WM_STATE_HIDDEN.
 */
function fakeX(tools: { xprop?: boolean; xdotool?: boolean } = {}) {
  const win = { id: '62914562', open: true, hidden: false };
  const calls: string[] = [];
  const run: Run = async (bin, args) => {
    calls.push(`${bin} ${args.join(' ')}`);
    if ((bin === 'xprop' && tools.xprop === false) || (bin === 'xdotool' && tools.xdotool === false)) return { ok: false, out: '', missing: true };
    if (bin === 'xprop') {
      if (!win.open) return { ok: false, out: '' };
      return { ok: true, out: win.hidden ? '_NET_WM_STATE(ATOM) = _NET_WM_STATE_HIDDEN, _NET_WM_STATE_ABOVE' : '_NET_WM_STATE(ATOM) = _NET_WM_STATE_ABOVE' };
    }
    const [cmd] = args;
    if (cmd === 'search') {
      const found = win.open && (!args.includes('--onlyvisible') || !win.hidden);
      return found ? { ok: true, out: win.id } : { ok: false, out: '' };
    }
    if (cmd === 'getactivewindow') return { ok: true, out: 'WINDOW=1\nX=0\nY=0\nWIDTH=1600\nHEIGHT=1000\nSCREEN=0' };
    if (cmd === 'getdisplaygeometry') return { ok: true, out: '1920 1080' };
    if (cmd === 'windowminimize') win.hidden = true;
    if (cmd === 'windowactivate' || cmd === 'windowmap') win.hidden = false;
    return { ok: true, out: '' };
  };
  return { run, win, calls };
}

describe('which tool for which phone', () => {
  it('pairs every phone with a computer', () => {
    expect(toolFor('iphone', 'win32')).toBe('pane');
    expect(toolFor('iphone', 'darwin')).toBe('mirroring');
    expect(toolFor('iphone', 'linux')).toBeNull();
    for (const os of ['win32', 'darwin', 'linux'] as const) expect(toolFor('android', os)).toBe('scrcpy');
  });

  it('lists the setup steps, ticking off what it can check', () => {
    const none: PhoneEnv = { platform: 'win32' };
    expect(steps('iphone', none).map((s) => `${s.id}:${s.state}`)).toEqual(['apple:todo', 'pane:todo', 'ios27:manual', 'trust:manual']);
    expect(ready('iphone', none)).toBe(false);
    const set: PhoneEnv = { platform: 'win32', apple: true, pane: 'C:/x/Pane.exe' };
    expect(steps('iphone', set).filter((s) => s.state === 'ok').map((s) => s.id)).toEqual(['apple', 'pane']);
    expect(ready('iphone', set)).toBe(true);
    // Real play: Apple Devices from the Store was installed, but its phone service only runs once the app has
    // been opened. The step said done and Pane said "Apple Mobile Device Service is not running".
    const idle: PhoneEnv = { platform: 'win32', appleIdle: 'shell:AppsFolder\AppleInc.AppleDevices_nzyj5cx40ttqa!App', pane: 'C:/x/Pane.exe' };
    const first = steps('iphone', idle)[0];
    expect(first).toEqual({ id: 'applerun', state: 'todo', action: { kind: 'url', url: idle.appleIdle } });
    // iTunes from the web runs its service as a Windows service: nothing Cowait can open, the step just says so.
    expect(steps('iphone', { platform: 'win32', appleIdle: '' })[0]).toEqual({ id: 'applerun', state: 'todo' });
    // Pane can still be opened: it says the same thing itself.
    expect(ready('iphone', idle)).toBe(true);

    const android: PhoneEnv = { platform: 'linux', scrcpy: '/usr/bin/scrcpy', devices: ['unauthorized'] };
    expect(steps('android', android).map((s) => `${s.id}:${s.state}`)).toEqual(['scrcpy:ok', 'xdotool:todo', 'usbdebug:ok', 'allow:todo']);
    expect(steps('android', { platform: 'darwin' })[0].action).toEqual({ kind: 'copy', text: 'brew install scrcpy' });
    expect(steps('iphone', { platform: 'darwin', mirroring: true })[0].state).toBe('ok');
  });

  it('macOS: checks adb on its own and offers the command that installs it', () => {
    const mac: PhoneEnv = { platform: 'darwin', scrcpy: '/opt/homebrew/bin/scrcpy', devices: [] };
    expect(steps('android', mac).map((s) => `${s.id}:${s.state}`)).toEqual(['scrcpy:ok', 'adb:todo', 'usbdebug:manual', 'allow:manual']);
    expect(steps('android', mac)[1].action).toEqual({ kind: 'copy', text: 'brew install --cask android-platform-tools' });
    expect(ready('android', mac)).toBe(false);
    const withAdb = { ...mac, adb: '/opt/homebrew/bin/adb' };
    expect(steps('android', withAdb)[1].state).toBe('ok');
    expect(ready('android', withAdb)).toBe(true);
    // Android Studio's adb, which is not on PATH unless you put it there.
    const home = tempDir('phone-mac-');
    const sdk = path.join(home, 'Library', 'Android', 'sdk', 'platform-tools');
    fs.mkdirSync(sdk, { recursive: true });
    fs.writeFileSync(path.join(sdk, 'adb'), '');
    expect(findAdb(undefined, 'darwin', home)).toBe(path.join(sdk, 'adb'));
  });

  it('finds Pane.exe on a Desktop that OneDrive backs up, or in Downloads moved to another drive', async () => {
    const home = tempDir('phone-onedrive-');
    const desktop = path.join(home, 'OneDrive', 'Desktop');
    fs.mkdirSync(desktop, { recursive: true });
    const exe = path.join(desktop, 'Pane.exe');
    fs.writeFileSync(exe, '');
    // Windows says where they are (User Shell Folders, %USERPROFILE% expanded).
    const folders = await shellFolders(async () => ({ ok: true, out: `${desktop}\r\nD:\\Downloads\r\n` }));
    expect(folders).toEqual([desktop, 'D:\\Downloads']);
    expect(findPane(undefined, home, folders)).toBe(exe);
    // Not asked, or nothing to ask: the usual Desktop and Downloads.
    expect(await shellFolders(async () => ({ ok: false, out: '', missing: true }))).toEqual([]);
  });

  it.runIf(process.platform === 'win32')('Windows: reads the real Desktop and Downloads folders', async () => {
    const folders = await shellFolders();
    expect(folders).toHaveLength(2);
    for (const f of folders) expect(path.isAbsolute(f)).toBe(true);
  }, 30_000);

  it('a path you give is Pane.exe itself, or a folder with Pane.exe in it, and nothing else', () => {
    const dir = tempDir('phone-given-');
    expect(paneAt(dir)).toEqual({ why: 'nopane' });
    const exe = path.join(dir, 'Pane (1).exe');
    fs.writeFileSync(exe, '');
    expect(paneAt(dir)).toEqual({ path: exe });
    expect(paneAt(exe)).toEqual({ path: exe });
    const notes = path.join(dir, 'notes.txt');
    fs.writeFileSync(notes, '');
    expect(paneAt(notes)).toEqual({ why: 'notexe' });
    expect(paneAt(path.join(dir, 'gone.exe'))).toEqual({ why: 'none' });
    // A folder saved by an older version is looked into, not started.
    expect(findPane(dir)).toBe(exe);
  });

  it('reads adb, even when the daemon has just started', () => {
    const out = '* daemon not running; starting now at tcp:5037\n* daemon started successfully\nList of devices attached\nR58M123\tdevice\nemulator-5554\tunauthorized\n\n';
    expect(parseAdb(out)).toEqual(['device', 'unauthorized']);
    expect(parseAdb('List of devices attached\n\n')).toEqual([]);
  });

  it('finds the newest Pane.exe in Downloads or on the Desktop', () => {
    const home = tempDir('phone-home-');
    for (const d of ['Downloads', 'Desktop']) fs.mkdirSync(path.join(home, d));
    const older = path.join(home, 'Downloads', 'Pane.exe');
    const newer = path.join(home, 'Desktop', 'Pane (1).exe');
    fs.writeFileSync(older, '');
    fs.writeFileSync(path.join(home, 'Downloads', 'Panels.exe'), '');
    fs.writeFileSync(newer, '');
    fs.utimesSync(older, new Date(2026, 0, 1), new Date(2026, 0, 1));
    expect(findPane(undefined, home)).toBe(newer);
    // Only Pane's own names, as a browser saves them: anything else called pane-something is not run.
    for (const n of ['pane-helper.exe', 'Pane setup.exe', 'pane.exe.exe']) fs.writeFileSync(path.join(home, 'Downloads', n), '');
    expect(findPane(undefined, home)).toBe(newer);
    const versioned = path.join(home, 'Downloads', 'Pane-1.4.0.exe');
    fs.writeFileSync(versioned, '');
    fs.utimesSync(newer, new Date(2026, 0, 2), new Date(2026, 0, 2));
    expect(findPane(undefined, home)).toBe(versioned);
    // A path you gave wins, while it exists.
    expect(findPane(older, home)).toBe(older);
    // The file you chose is gone: not swapped for another download, you choose again.
    expect(findPane(path.join(home, 'gone.exe'), home)).toBeUndefined();
    expect(findPane(undefined, tempDir('phone-empty-'))).toBeUndefined();
  });
});

describe('where the phone goes', () => {
  it('beside the terminal when the screen has room, else over its right edge (the panel)', () => {
    const work = { x: 0, y: 0, w: 1920, h: 1040 };
    const over = dock({ term: { x: 0, y: 0, w: 1600, h: 1000 }, work, scale: 1 }, 'pane');
    expect(over).toEqual({ x: 1600 - 588 - 8, y: 44, w: 588, h: 948 });
    const beside = dock({ term: { x: 0, y: 0, w: 1000, h: 900 }, work, scale: 1 }, 'pane');
    expect(beside.x).toBe(1008);
    expect(beside.x + beside.w).toBeLessThanOrEqual(1920);
    // Twice the pixels at 200%: margins and the title bar gap scale too.
    const hi = dock({ term: { x: 0, y: 0, w: 3200, h: 2000 }, work: { x: 0, y: 0, w: 3840, h: 2080 }, scale: 2 }, 'scrcpy');
    expect(hi.y).toBe(88);
    expect(hi.h).toBe(2000 - 88 - 16);
  });

  it('on the free side left of the terminal when only that side has room, rather than over the panel', () => {
    // Real play: a 1129 px terminal in the middle of a 1920 px screen. 279 px on its right, 512 on its left:
    // the phone went over the terminal's right edge, which is the Cowait panel, with the left side empty.
    const work = { x: 0, y: 0, w: 1920, h: 1032 };
    const r = dock({ term: { x: 512, y: 317, w: 1129, h: 635 }, work, scale: 1 }, 'pane');
    expect(r.x + r.w).toBe(512 - 8);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBe(317 + 44);
    // The right side still comes first when both have room.
    expect(dock({ term: { x: 600, y: 0, w: 700, h: 900 }, work, scale: 1 }, 'pane').x).toBe(1308);
  });

  it('Windows: a window moved onto another monitor is placed a second time', async () => {
    // The helper answers "Moved" when the window ended up on another monitor than it started on:
    // at another scale there, the app resized itself on the way (WM_DPICHANGED).
    const sent: string[] = [];
    const replies = ['Moved', 'True'];
    const ctl = new WindowsCtl(async (args) => {
      sent.push(args.join(' '));
      return args[0] === 'place' ? (replies.shift() ?? 'True') : 'none';
    });
    expect(await ctl.place(TARGETS.pane, { x: 1, y: 2, w: 300, h: 600 }, true)).toBe(true);
    expect(sent.filter((s) => s.startsWith('place'))).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
    // Same monitor as before: once is enough.
    sent.length = 0;
    expect(await ctl.place(TARGETS.pane, { x: 1, y: 2, w: 300, h: 600 }, true)).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it('reads the helper and builds scrcpy flags', () => {
    expect(parseScreen('10 20 800 600 0 0 1920 1040 144')).toEqual({ term: { x: 10, y: 20, w: 800, h: 600 }, work: { x: 0, y: 0, w: 1920, h: 1040 }, scale: 1.5 });
    expect(parseScreen('none')).toBeNull();
    expect(parseScreen('err timeout')).toBeNull();
    expect(scrcpyArgs({ x: 1, y: 2, w: 3, h: 4 })).toContain('--window-height=4');
    expect(scrcpyArgs(null)).not.toContain('--window-x=1');
  });
});

describe('the phone follows Claude', () => {
  let ctl: FakeCtl;
  beforeEach(() => {
    ctl = new FakeCtl();
    setWinCtl(ctl);
    phone.reset();
  });
  afterEach(() => {
    setWinCtl(undefined);
    phone.reset();
  });

  it('takes over an open window, steps aside when Claude finishes, comes back on the next task', async () => {
    await phone.open('scrcpy', { platform: 'linux', scrcpy: '/x/scrcpy' });
    expect(phone.view.status).toBe('on');
    expect(ctl.calls).toEqual(['place 1137,44 455x948 focus']);
    await phone.claudeDone();
    expect(phone.view.status).toBe('hidden');
    await phone.claudeStarted();
    expect(phone.view.status).toBe('on');
    // Brought back without taking the keyboard from Claude Code.
    expect(ctl.calls.at(-1)).toBe('show');
  });

  it('leaves a phone you put away yourself where it is', async () => {
    await phone.open('scrcpy', { platform: 'linux', scrcpy: '/x/scrcpy' });
    await phone.hide();
    await phone.claudeStarted();
    expect(phone.view.status).toBe('hidden');
    // You closed the window: the tab notices.
    ctl.st = 'none';
    await phone.sync();
    expect(phone.view.status).toBe('off');
  });

  it('does not bring back a phone you minimized yourself before Claude finished', async () => {
    await phone.open('scrcpy', { platform: 'linux', scrcpy: '/x/scrcpy' });
    // Minimized from its title bar while the panel was on another tab, so no sync saw it.
    ctl.st = 'min';
    await phone.claudeDone();
    expect(phone.view.status).toBe('hidden');
    await phone.claudeStarted();
    expect(phone.view.status).toBe('hidden');
    expect(ctl.calls).not.toContain('show');
  });

  it('notices a phone closed while you were on another tab', async () => {
    await phone.open('scrcpy', { platform: 'linux', scrcpy: '/x/scrcpy' });
    ctl.hide = async () => false;
    await phone.claudeDone();
    expect(phone.view.status).toBe('off');
  });

  it('a finish and the next task in one poll leave the phone out, not hidden all turn', async () => {
    await phone.open('scrcpy', { platform: 'linux', scrcpy: '/x/scrcpy' });
    const hide = ctl.hide.bind(ctl);
    ctl.hide = async () => {
      await sleep(30);
      return hide();
    };
    await Promise.all([phone.claudeDone(), phone.claudeStarted()]);
    expect(phone.view.status).toBe('on');
    expect(ctl.calls.slice(-2)).toEqual(['hide', 'show']);
  });

  it('lets go of the window when you switch to the other kind of phone', async () => {
    await phone.open('scrcpy', { platform: 'linux', scrcpy: '/x/scrcpy' });
    await phone.release();
    expect(ctl.calls.at(-1)).toBe('hide');
    expect(phone.view).toMatchObject({ status: 'off', tool: undefined });
  });

  it('says what is missing instead of starting nothing', async () => {
    ctl.st = 'none';
    await phone.open('pane', { platform: 'win32' });
    expect(phone.view).toMatchObject({ status: 'off', error: 'missing' });
  });
});

describe('starting the phone app', () => {
  let ctl: FakeCtl;
  const realStart = phone.start;
  const started: string[] = [];
  const startedWith: string[][] = [];
  const startedEnv: (NodeJS.ProcessEnv | undefined)[] = [];
  const kids: ChildProcess[] = [];
  /** Stands in for the phone app with a real process: one that stays up, or one that quits at once. */
  const fakeApp = (script: string) => (bin: string, args: string[] = [], env?: NodeJS.ProcessEnv) => {
    started.push(bin);
    startedWith.push(args);
    startedEnv.push(env);
    const p = spawn(process.execPath, ['-e', script], { stdio: 'ignore' });
    kids.push(p);
    return p;
  };
  beforeEach(() => {
    ctl = new FakeCtl();
    ctl.st = 'none';
    setWinCtl(ctl);
    phone.reset();
    started.length = 0;
    startedWith.length = 0;
    startedEnv.length = 0;
  });
  afterEach(() => {
    for (const p of kids.splice(0)) p.kill();
    setWinCtl(undefined);
    phone.reset();
    phone.start = realStart;
    phone.waitMs = 25_000;
  });

  it('says Cowait cannot move windows here, instead of starting the app and waiting', async () => {
    ctl.problem = 'xdotool';
    phone.start = fakeApp('setTimeout(() => {}, 20000)');
    phone.waitMs = 300;
    await phone.open('scrcpy', { platform: 'linux', scrcpy: '/usr/bin/scrcpy' });
    expect(phone.view).toMatchObject({ status: 'off', error: 'xdotool' });
    expect(started).toEqual([]);
  });

  it('does not start a second copy while the first one still runs', async () => {
    phone.start = fakeApp('setTimeout(() => {}, 20000)');
    phone.waitMs = 300;
    await phone.open('scrcpy', { platform: 'win32', scrcpy: 'C:/x/scrcpy.exe' });
    // Running, but no window Cowait can find: say so, rather than blame the cable.
    expect(phone.view).toMatchObject({ status: 'off', error: 'running' });
    await phone.open('scrcpy', { platform: 'win32', scrcpy: 'C:/x/scrcpy.exe' });
    expect(started).toEqual(['C:/x/scrcpy.exe']);
  });

  it('an app that quits right away is reported at once, not after the whole wait', async () => {
    phone.start = fakeApp('process.exit(1)');
    phone.waitMs = 3000;
    const t0 = Date.now();
    await phone.open('scrcpy', { platform: 'win32', scrcpy: 'C:/x/scrcpy.exe' });
    expect(phone.view).toMatchObject({ status: 'off', error: 'exited' });
    expect(Date.now() - t0).toBeLessThan(2500);
  });

  it('a file that will not start is reported at once', async () => {
    phone.waitMs = 3000;
    const t0 = Date.now();
    await phone.open('scrcpy', { platform: process.platform, scrcpy: path.join(tempDir('phone-nobin-'), 'scrcpy.exe') });
    expect(phone.view).toMatchObject({ status: 'off', error: 'spawn' });
    expect(Date.now() - t0).toBeLessThan(2500);
  });

  it('macOS: scrcpy is told where adb is when it is not on PATH (Android Studio keeps it in the SDK)', async () => {
    const adb = '/Users/me/Library/Android/sdk/platform-tools/adb';
    phone.start = fakeApp('setTimeout(() => {}, 20000)');
    phone.waitMs = 300;
    await phone.open('scrcpy', { platform: 'darwin', scrcpy: '/opt/homebrew/bin/scrcpy', adb, devices: ['device'] });
    expect(startedEnv[0]?.ADB).toBe(adb);
  });

  it('tells scrcpy which phone when adb also sees an emulator or the same phone over Wi-Fi', async () => {
    const two = readAdb('List of devices attached\nemulator-5554\tdevice\nR58M123ABC\tdevice\n');
    expect(two).toMatchObject({ serial: 'R58M123ABC', devices: ['device'] });
    expect(readAdb('List of devices attached\n192.168.1.5:5555\tdevice\nR58M123ABC\tdevice\n').serial).toBe('R58M123ABC');
    expect(readAdb('List of devices attached\nadb-R58M123ABC-x1y2._adb-tls-connect._tcp\tdevice\nR58M123ABC\tdevice\n').serial).toBe('R58M123ABC');
    // Just one: scrcpy finds it by itself.
    expect(readAdb('List of devices attached\nR58M123ABC\tdevice\n')).toEqual({ devices: ['device'] });
    phone.start = fakeApp('setTimeout(() => {}, 20000)');
    phone.waitMs = 300;
    await phone.open('scrcpy', { platform: 'win32', scrcpy: 'C:/x/scrcpy.exe', ...two });
    expect(startedWith[0]).toContain('--serial=R58M123ABC');
  });

  it('says which devices are in the way when it cannot tell which one is your phone', async () => {
    const many = readAdb('List of devices attached\nemulator-5554\tdevice\n192.168.1.5:5555\tdevice\n');
    expect(many.serial).toBeUndefined();
    expect(many.many).toEqual(['emulator-5554', '192.168.1.5:5555']);
    const env: PhoneEnv = { platform: 'win32', scrcpy: 'C:/x/scrcpy.exe', ...many };
    expect(steps('android', env).at(-1)).toMatchObject({ id: 'many', state: 'todo', detail: 'emulator-5554, 192.168.1.5:5555' });
    expect(ready('android', env)).toBe(false);
    phone.start = fakeApp('setTimeout(() => {}, 20000)');
    await phone.open('scrcpy', env);
    expect(phone.view).toMatchObject({ status: 'off', error: 'many' });
    expect(started).toEqual([]);
  });

  it('switching to the other phone while one opens leaves its window alone', async () => {
    // The Pane window is already up; the first call to the window helper takes a moment.
    ctl.st = 'shown';
    const screen = ctl.screen.bind(ctl);
    ctl.screen = async () => {
      await sleep(150);
      return screen();
    };
    const opening = phone.open('pane', { platform: 'win32', pane: 'C:/x/Pane.exe' });
    await sleep(30);
    await phone.release();
    await opening;
    expect(phone.view).toMatchObject({ status: 'off', tool: undefined });
    // Not placed on top beside the panel, and no longer following Claude.
    await phone.claudeDone();
    await phone.claudeStarted();
    expect(ctl.calls).toEqual([]);
  });

  it('a window that shows up after you switched phones is put away', async () => {
    phone.start = (bin) => {
      // The phone app's window appears half a second after it starts.
      setTimeout(() => (ctl.st = 'shown'), 500);
      return fakeApp('setTimeout(() => {}, 20000)')(bin);
    };
    phone.waitMs = 5000;
    const opening = phone.open('scrcpy', { platform: 'win32', scrcpy: 'C:/x/scrcpy.exe' });
    await sleep(100);
    await phone.release();
    await opening;
    expect(phone.view).toMatchObject({ status: 'off', tool: undefined });
    expect(ctl.calls).toEqual(['hide']);
  });
});

describe('when windows cannot be moved', () => {
  it('Linux: says xdotool is missing, or that there is no X11 to move windows on', async () => {
    expect(await new XdoCtl(fakeX({ xdotool: false }).run, { DISPLAY: ':0' }).check()).toBe('xdotool');
    expect(await new XdoCtl(fakeX().run, { WAYLAND_DISPLAY: 'wayland-0' }).check()).toBe('x11');
    expect(await new XdoCtl(fakeX().run, { DISPLAY: ':0' }).check()).toBeNull();
  });

  it('macOS: says the terminal is not allowed to control windows', async () => {
    // osascript fails the same way for "Don't Allow" and for a question nobody answered in time.
    expect(await new MacCtl(async () => ({ ok: false, out: '' })).check()).toBe('mac');
    const said: string[] = [];
    const allowed: Run = async (_bin, args) => {
      said.push(args.join(' '));
      return { ok: true, out: '' };
    };
    expect(await new MacCtl(allowed).check()).toBeNull();
    // It asks both apps it scripts: System Events (windows) and Finder (the screen's size).
    expect(said.join('\n')).toMatch(/System Events[\s\S]*Finder/);
  });

  it.runIf(process.platform === 'win32')('Windows: the window helper compiles and answers', async () => {
    setWinCtl(undefined);
    try {
      expect(await winCtl().check()).toBeNull();
    } finally {
      setWinCtl(undefined);
    }
  }, 30_000);

  it('Linux: the checklist has a step for the window tool', () => {
    const base: PhoneEnv = { platform: 'linux', scrcpy: '/usr/bin/scrcpy', devices: ['device'] };
    expect(steps('android', base).map((s) => `${s.id}:${s.state}`)).toEqual(['scrcpy:ok', 'xdotool:todo', 'usbdebug:ok', 'allow:ok']);
    expect(steps('android', base)[1].action).toEqual({ kind: 'copy', text: 'sudo apt install xdotool' });
    expect(ready('android', base)).toBe(false);
    const xdo = { ...base, xdotool: '/usr/bin/xdotool' };
    expect(steps('android', xdo)[1].state).toBe('ok');
    expect(ready('android', xdo)).toBe(true);
    const wayland = { ...xdo, x11: false };
    expect(steps('android', wayland)[1]).toMatchObject({ id: 'x11', state: 'todo' });
    expect(ready('android', wayland)).toBe(false);
  });
});

describe('Linux windows (xdotool)', () => {
  it('a minimized phone counts as hidden, so Follow Claude brings it back after a sync', async () => {
    const x = fakeX();
    const s = new PhoneSession(() => new XdoCtl(x.run, { DISPLAY: ':0' }));
    await s.open('scrcpy', { platform: 'linux', scrcpy: '/x/scrcpy' });
    expect(s.view.status).toBe('on');
    await s.claudeDone();
    expect(x.win.hidden).toBe(true);
    // The Phone tab's tick, every 3 seconds while you look at it.
    await s.sync();
    expect(s.view.status).toBe('hidden');
    await s.claudeStarted();
    expect(s.view.status).toBe('on');
    expect(x.win.hidden).toBe(false);
  });

  it('without xprop, a window xdotool cannot see as visible is minimized', async () => {
    const x = fakeX({ xprop: false });
    const xdo = new XdoCtl(x.run);
    expect(await xdo.state(TARGETS.scrcpy)).toBe('shown');
    x.win.hidden = true;
    expect(await xdo.state(TARGETS.scrcpy)).toBe('min');
    x.win.open = false;
    expect(await xdo.state(TARGETS.scrcpy)).toBe('none');
  });
});

describe('the phone tab', () => {
  let ctl: FakeCtl;
  let app: ReturnType<typeof renderSized> | undefined;
  beforeEach(() => {
    tempHome();
    ctl = new FakeCtl();
    setWinCtl(ctl);
    phone.reset();
    // Nothing installed, whatever this machine has.
    phone.detect = async () => ({ platform: process.platform });
  });
  afterEach(() => {
    app?.unmount();
    app = undefined;
    setInjector(null);
    setWinCtl(undefined);
    phone.reset();
    phone.detect = detect;
  });

  const open = async (cfg: Partial<Config>, lang: 'en' | 'zh' = 'en') => {
    app = renderSized(
      <App cfg={{ ...DEFAULT_CONFIG, bell: false, autoMode: false, lang, ...cfg }} lang={lang} initial={{ ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'me'] }} daily={0} pollMs={30} />,
      60,
      26,
    );
    setInjector((k) => app!.stdin.write(k));
    await until(() => app!.lastFrame().includes(lang === 'en' ? 'Phone' : '手机'));
    await sleep(30);
  };

  it('asks which phone, then shows the steps for it', async () => {
    await open({});
    await clickOn(app!, ' Phone ');
    await until(() => app!.lastFrame().includes('Which phone'));
    await clickOn(app!, 'Android');
    await until(() => app!.lastFrame().includes('Install scrcpy'));
    expect(loadConfig().phone).toBe('android');
    expect(app!.lastFrame()).toContain('Android · mirrored with scrcpy');
    expect(widest(app!.lastFrame())).toBeLessThanOrEqual(60);
  });

  it('opens the phone, and Claude finishing tucks it away until the next task', async () => {
    await open({ phone: 'android' });
    await clickOn(app!, ' Phone ');
    await until(() => app!.lastFrame().includes('Install scrcpy'));
    await clickOn(app!, '▶ Open phone');
    await until(() => app!.lastFrame().includes('Phone is open'));
    expect(app!.lastFrame()).toContain('Phone is open (scrcpy)');

    const home = process.env.COWAIT_HOME!;
    const emit = (ev: object) => fs.appendFileSync(path.join(home, 'events.jsonl'), JSON.stringify(ev) + '\n');
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 's', cwd: '/p' });
    emit({ t: t + 1, k: 'stop', sid: 's', cwd: '/p' });
    await until(() => app!.lastFrame().includes('tucked away'));
    expect(app!.lastFrame()).toContain('Claude finished');
    expect(ctl.calls).toContain('hide');

    emit({ t: t + 2, k: 'prompt', sid: 's', cwd: '/p' });
    await until(() => app!.lastFrame().includes('Phone is open'));
    expect(ctl.calls.at(-1)).toBe('show');
  });

  it('says why it cannot move windows, and what to do about it', async () => {
    ctl.problem = 'xdotool';
    await open({ phone: 'android' });
    await clickOn(app!, ' Phone ');
    await until(() => app!.lastFrame().includes('Install scrcpy'));
    await clickOn(app!, '▶ Open phone');
    await until(() => app!.lastFrame().includes('xdotool'));
    expect(app!.lastFrame()).toContain('sudo apt install xdotool');
    expect(app!.lastFrame()).not.toContain('plugged in');
    expect(widest(app!.lastFrame())).toBeLessThanOrEqual(60);
  });

  it('macOS: shows the adb step with the command that installs it', async () => {
    phone.detect = async () => ({ platform: 'darwin', scrcpy: '/opt/homebrew/bin/scrcpy', devices: [] });
    await open({ phone: 'android' });
    await clickOn(app!, ' Phone ');
    await until(() => app!.lastFrame().includes('Install adb'));
    expect(app!.lastFrame()).toMatch(/brew install --cask\s+android-platform-tools/);
    expect(widest(app!.lastFrame())).toBeLessThanOrEqual(60);
  });

  it('names the devices that are in the way when adb sees several', async () => {
    phone.detect = async () => ({ platform: process.platform, scrcpy: 'scrcpy', ...readAdb('List of devices attached\nemulator-5554\tdevice\n192.168.1.5:5555\tdevice\n') });
    await open({ phone: 'android' });
    await clickOn(app!, ' Phone ');
    await until(() => app!.lastFrame().includes('emulator-5554'));
    expect(app!.lastFrame()).toContain('Connect just one phone');
    expect(app!.lastFrame()).toContain('192.168.1.5:5555');
    expect(widest(app!.lastFrame())).toBeLessThanOrEqual(60);
  });

  it('turning Follow Claude off applies right away', async () => {
    await open({ phone: 'android' });
    await clickOn(app!, ' Phone ');
    await until(() => app!.lastFrame().includes('Install scrcpy'));
    await clickOn(app!, '▶ Open phone');
    await until(() => app!.lastFrame().includes('Phone is open'));
    await clickOn(app!, 'Follow Claude');
    await until(() => loadConfig().phoneFollow === false);
    const home = process.env.COWAIT_HOME!;
    const emit = (ev: object) => fs.appendFileSync(path.join(home, 'events.jsonl'), JSON.stringify(ev) + '\n');
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 's', cwd: '/p' });
    emit({ t: t + 1, k: 'stop', sid: 's', cwd: '/p' });
    await until(() => app!.lastFrame().includes('Claude finished'));
    await sleep(60);
    expect(ctl.calls).not.toContain('hide');
    expect(phone.view.status).toBe('on');
  });

  it('a new Claude turn does not take you away from the phone tab', async () => {
    await open({ phone: 'android', autoMode: true });
    await clickOn(app!, ' Phone ');
    await until(() => app!.lastFrame().includes('Install scrcpy'));
    const home = process.env.COWAIT_HOME!;
    const t = Date.now();
    const emit = (ev: object) => fs.appendFileSync(path.join(home, 'events.jsonl'), JSON.stringify(ev) + '\n');
    emit({ t, k: 'prompt', sid: 's', cwd: '/p' });
    emit({ t: t + 1, k: 'tool', sid: 's', cwd: '/p', tool: 'Edit', edit: { file: '/p/a.ts', kind: 'edit', hunks: [{ old: 'a', new: 'b' }] } });
    await until(() => app!.lastFrame().includes('Review 1'));
    await sleep(100);
    expect(app!.lastFrame()).toContain('Install scrcpy');
  });

  it.runIf(process.platform === 'win32')('says which Pane.exe it will run, and keeps using that one', async () => {
    const exe = path.join(os.homedir(), 'Downloads', 'Pane.exe');
    phone.detect = async () => ({ platform: 'win32', apple: true, pane: exe });
    await open({ phone: 'iphone' });
    await clickOn(app!, ' Phone ');
    await until(() => app!.lastFrame().includes('Runs ~'));
    expect(app!.lastFrame()).toContain('Runs ~\\Downloads\\Pane.exe');
    expect(loadConfig().panePath).toBe('');
    await clickOn(app!, '▶ Open phone');
    await until(() => app!.lastFrame().includes('Phone is open'));
    expect(loadConfig().panePath).toBe(exe);
    expect(widest(app!.lastFrame())).toBeLessThanOrEqual(60);
  });

  it.runIf(process.platform === 'win32')('Apple Devices installed but its service not running: the first step says to open it', async () => {
    phone.detect = async () => ({ platform: 'win32', appleIdle: 'shell:AppsFolder\\AppleInc.AppleDevices_x!App', pane: 'C:/x/Pane.exe' });
    await open({ phone: 'iphone' });
    await clickOn(app!, ' Phone ');
    await until(() => app!.lastFrame().includes('Open Apple Devices or iTunes once'));
    const frame = app!.lastFrame();
    expect(frame).toContain('Pane cannot connect');
    expect(frame).toContain('[Open]');
    expect(frame).not.toContain('Install Apple Devices');
    expect(widest(frame)).toBeLessThanOrEqual(60);
  });

  it.runIf(process.platform === 'win32')('the Pane path box shows its keys in the footer', async () => {
    phone.detect = async () => ({ platform: 'win32', apple: true });
    await open({ phone: 'iphone' });
    await clickOn(app!, ' Phone ');
    await until(() => app!.lastFrame().includes('p Pane path'));
    app!.stdin.write('p');
    await until(() => app!.lastFrame().includes('Path to Pane.exe'));
    await until(() => app!.lastFrame().includes('Enter save · Esc cancel'));
    expect(app!.lastFrame()).toContain('Enter save · Esc cancel');
  });

  it.runIf(process.platform === 'win32')('p takes the folder Pane.exe is in, and refuses what will not run', async () => {
    phone.detect = async () => ({ platform: 'win32', apple: true });
    await open({ phone: 'iphone' });
    await clickOn(app!, ' Phone ');
    await until(() => app!.lastFrame().includes('Download Pane.exe'));
    const give = async (p: string) => {
      app!.stdin.write('p');
      await until(() => app!.lastFrame().includes('Path to Pane.exe'));
      await sleep(30);
      app!.stdin.write(p);
      await sleep(30);
      app!.stdin.write('\r');
      await until(() => !app!.lastFrame().includes('Path to Pane.exe'));
    };
    // A folder without Pane.exe in it: said so, nothing saved.
    const empty = tempDir('phone-folder-');
    await give(empty);
    await until(() => app!.lastFrame().includes('No Pane.exe'));
    expect(app!.lastFrame()).toContain('No Pane.exe in that folder');
    expect(loadConfig().panePath).toBe('');
    // The folder from Explorer's address bar: the Pane.exe inside it is what is kept.
    const dir = tempDir('phone-folder-');
    fs.writeFileSync(path.join(dir, 'Pane.exe'), '');
    await give(dir);
    await until(() => loadConfig().panePath !== '');
    expect(loadConfig().panePath).toBe(path.join(dir, 'Pane.exe'));
  });

  it('fits the narrow pane in Chinese too', async () => {
    await open({ phone: 'iphone' }, 'zh');
    await clickOn(app!, ' 手机 ');
    await until(() => /iPhone · |Linux/.test(app!.lastFrame()));
    await sleep(100);
    expect(widest(app!.lastFrame())).toBeLessThanOrEqual(60);
  });
});

describe('first steps', () => {
  let app: ReturnType<typeof renderSized> | undefined;
  beforeEach(() => {
    tempHome();
  });
  afterEach(() => {
    app?.unmount();
    app = undefined;
    setInjector(null);
  });

  it('shows a tab its tip once, and any key puts it away for good', async () => {
    app = renderSized(<App cfg={{ ...DEFAULT_CONFIG, bell: false, lang: 'en' }} lang="en" initial={{ ...newState(), onboarded: true }} daily={0} pollMs={30} />, 60, 26);
    await until(() => app!.lastFrame().includes('New here?'));
    expect(app!.lastFrame()).toContain('Got it');
    app.stdin.write('x');
    await until(() => !app!.lastFrame().includes('New here?'));
    expect(loadState().tips).toEqual(['review']);
  });

  it('a tip counts as seen when you click your way to another tab', async () => {
    app = renderSized(<App cfg={{ ...DEFAULT_CONFIG, bell: false, lang: 'en' }} lang="en" initial={{ ...newState(), onboarded: true }} daily={0} pollMs={30} />, 60, 26);
    setInjector((k) => app!.stdin.write(k));
    await until(() => app!.lastFrame().includes('New here?'));
    await clickOn(app!, ' Learn ');
    await until(() => app!.lastFrame().includes('Flashcards: think'));
    expect(loadState().tips).toEqual(['review']);
  });

  it('the welcome screen can show the demo first, by key or by click', async () => {
    let asked = 0;
    app = renderSized(<App cfg={{ ...DEFAULT_CONFIG, bell: false, lang: 'en' }} lang="en" initial={newState()} daily={0} pollMs={30} onDemo={() => asked++} />, 60, 26);
    setInjector((k) => app!.stdin.write(k));
    await until(() => app!.lastFrame().includes('See a demo first'));
    expect(widest(app!.lastFrame())).toBeLessThanOrEqual(60);
    await clickOn(app!, 'See a demo first');
    await until(() => asked === 1);
    expect(asked).toBe(1);
    // Still not onboarded: after the demo the welcome screen comes back.
    expect(loadState().onboarded).toBe(false);
  });
});
