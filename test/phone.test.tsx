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
import { detect, dock, findAdb, findPane, onPanel, readWmSize, paneAt, parseAdb, phone, PhoneSession, readAdb, ready, scrcpyArgs, shellFolders, steps, TARGETS, toolFor, type PhoneEnv } from '../src/phone.js';
import { MacCtl, parseCells, parseScreen, runCmd, setWinCtl, winCtl, WindowsCtl, XdoCtl, type Cells, type Rect, type Run, type Screen, type WinCtl, type WinProblem, type WinState } from '../src/winctl.js';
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
  const win = { id: '62914562', open: true, hidden: false, mapped: true };
  const calls: string[] = [];
  const run: Run = async (bin, args) => {
    calls.push(`${bin} ${args.join(' ')}`);
    if ((bin === 'xprop' && tools.xprop === false) || (bin === 'xdotool' && tools.xdotool === false)) return { ok: false, out: '', missing: true };
    if (bin === 'xprop') {
      if (!win.open) return { ok: false, out: '' };
      if (!win.mapped) return { ok: true, out: 'WM_STATE:  not found.\n_NET_WM_STATE:  not found.' };
      return { ok: true, out: win.hidden ? '_NET_WM_STATE(ATOM) = _NET_WM_STATE_HIDDEN, _NET_WM_STATE_ABOVE' : '_NET_WM_STATE(ATOM) = _NET_WM_STATE_ABOVE' };
    }
    const [cmd] = args;
    if (cmd === 'search') {
      const found = win.open && (!args.includes('--onlyvisible') || !win.hidden);
      return found ? { ok: true, out: win.id } : { ok: false, out: '' };
    }
    if (cmd === 'getactivewindow') return { ok: true, out: args.length === 1 ? '1' : 'WINDOW=1\nX=0\nY=0\nWIDTH=1600\nHEIGHT=1000\nSCREEN=0' };
    if (cmd === 'getdisplaygeometry') return { ok: true, out: '1920 1080' };
    if (cmd === 'windowminimize') win.hidden = true;
    if ((cmd === 'windowactivate' || cmd === 'windowmap') && args[1] === win.id) win.hidden = false;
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
    // The panel gives PowerShell 10 s (and looks in the usual places anyway); a cold CI runner can take longer to start it.
    const folders = await shellFolders((bin, args) => runCmd(bin, args, 25_000));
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

/** A window manager that can also put the phone on the panel (Windows Terminal). */
class PanelCtl extends FakeCtl {
  cellsAt: Cells | null = { x: 1198, y: 366, cw: 10.5, ch: 19 };
  async cells(cols: number, rows: number) {
    this.calls.push(`cells ${cols}x${rows}`);
    return this.cellsAt;
  }
  async dock(_t: unknown, r: Rect) {
    this.calls.push(`dock ${r.x},${r.y} ${r.w}x${r.h}`);
    this.st = 'shown';
    return true;
  }
  async undock() {
    this.calls.push('undock');
    return true;
  }
}

describe('the phone on the phone tab itself (Windows Terminal)', () => {
  // The phone tab's empty area: 40 cells wide, 24 rows tall, starting at row 6.
  const slot = { x: 0, y: 6, w: 40, h: 24 };
  const env: PhoneEnv = { platform: 'win32', scrcpy: 'C:/x/scrcpy.exe' };
  let ctl: PanelCtl;
  beforeEach(() => {
    ctl = new PanelCtl();
    setWinCtl(ctl);
    phone.reset();
    phone.grid = () => ({ cols: 41, rows: 30 });
  });
  afterEach(() => {
    setWinCtl(undefined);
    phone.reset();
  });

  it('fills the area as a phone: as tall as it is, centered, from its top row', () => {
    const cells = { x: 1198, y: 366, cw: 10.5, ch: 19 };
    // 420 x 456 px of room: the phone is 456 tall and 214 wide, in the middle.
    expect(onPanel(cells, slot, 0.47)).toEqual({ x: 1198 + Math.round((420 - 456 * 0.47) / 2), y: 366 + 6 * 19, w: 214, h: 456 });
    // A wide, short area: as wide as fits the height.
    const r = onPanel(cells, { x: 0, y: 6, w: 40, h: 30 }, 0.47)!;
    expect(r.w / r.h).toBeCloseTo(0.47, 2);
    // Too small for a phone: not on the panel.
    expect(onPanel(cells, { x: 0, y: 6, w: 40, h: 8 }, 0.47)).toBeNull();
    expect(parseCells('1198 366 10.5 19')).toEqual(cells);
    expect(parseCells('none')).toBeNull();
    expect(parseCells('1 2 0 19')).toBeNull();
    // The phone's own shape, upright, from adb: an override (what shows) wins.
    expect(readWmSize('Physical size: 1080x2400\n')).toBeCloseTo(0.45, 3);
    expect(readWmSize('Physical size: 1080x2400\nOverride size: 2400x1200\n')).toBeCloseTo(0.5, 3);
    expect(readWmSize('error: no devices')).toBeUndefined();
    const shaped = onPanel(cells, slot, 0.45)!;
    expect(shaped.w / shaped.h).toBeCloseTo(0.45, 2);
  });

  it('opens on the tab, out of sight on other tabs, back when the tab shows', async () => {
    await phone.present(slot);
    await phone.open('scrcpy', env);
    expect(phone.view).toMatchObject({ status: 'on', docked: true });
    const at = onPanel({ x: 1198, y: 366, cw: 10.5, ch: 19 }, slot, 0.47)!;
    expect(ctl.calls).toContain(`dock ${at.x},${at.y} ${at.w}x${at.h}`);
    // Told the panel's size, so another pane that also starts with "Cowait" is not taken for it.
    expect(ctl.calls).toContain('cells 41x30');
    expect(ctl.calls.some((c) => c.startsWith('place'))).toBe(false);
    // Another tab: out of sight, still open.
    await phone.present(null);
    expect(ctl.calls.at(-1)).toBe('hide');
    expect(phone.view.status).toBe('on');
    // The same tab again: back where it was.
    await phone.present(slot);
    expect(ctl.calls.at(-1)).toBe(`dock ${at.x},${at.y} ${at.w}x${at.h}`);
    // The tab got taller (the alert above it went away): the phone follows.
    await phone.present({ ...slot, y: 2, h: 28 });
    expect(ctl.calls.at(-1)).toMatch(/^dock \d+,404 /);
  });

  it('follows Claude: away when it finishes, back on the tab when it starts again', async () => {
    await phone.present(slot);
    await phone.open('scrcpy', env);
    await phone.claudeDone();
    expect(phone.view.status).toBe('hidden');
    await phone.claudeStarted();
    expect(phone.view.status).toBe('on');
    expect(ctl.calls.at(-1)).toMatch(/^dock /);
    // Claude finished while you were on another tab, and starts again there: the phone waits for the tab.
    await phone.present(null);
    await phone.claudeDone();
    expect(phone.view.status).toBe('hidden');
    const n = ctl.calls.length;
    await phone.claudeStarted();
    expect(phone.view.status).toBe('on');
    expect(ctl.calls.length).toBe(n);
    await phone.present(slot);
    expect(ctl.calls.at(-1)).toMatch(/^dock /);
  });

  it('one you put away stays away when the tab shows again', async () => {
    await phone.present(slot);
    await phone.open('scrcpy', env);
    await phone.hide();
    await phone.present(null);
    await phone.present(slot);
    expect(phone.view.status).toBe('hidden');
    expect(ctl.calls.at(-1)).toBe('hide');
    // Out of sight because of another tab is not "you hid it": sync leaves it open.
    await phone.show();
    await phone.present(null);
    ctl.st = 'min';
    await phone.sync();
    expect(phone.view.status).toBe('on');
  });

  it('beside the terminal when the terminal cannot say where the panel is', async () => {
    ctl.cellsAt = null;
    await phone.present(slot);
    await phone.open('scrcpy', env);
    expect(phone.view).toMatchObject({ status: 'on', docked: false });
    expect(ctl.calls.some((c) => c.startsWith('place'))).toBe(true);
    // Not on the panel: other tabs leave it alone.
    const n = ctl.calls.length;
    await phone.present(null);
    expect(ctl.calls.length).toBe(n);
  });

  it('lets go of the panel when you switch to the other kind of phone', async () => {
    await phone.present(slot);
    await phone.open('scrcpy', env);
    await phone.release();
    expect(ctl.calls.slice(-2)).toEqual(['undock', 'hide']);
    expect(phone.view).toMatchObject({ status: 'off', docked: false });
  });

  it('scrcpy on the panel starts without a frame and not above other apps', () => {
    expect(scrcpyArgs({ x: 1, y: 2, w: 3, h: 4 }, undefined, true)).toEqual(expect.arrayContaining(['--window-borderless', '--window-x=1']));
    expect(scrcpyArgs(null, undefined, true)).not.toContain('--always-on-top');
    expect(scrcpyArgs(null)).toContain('--always-on-top');
  });

  it.runIf(process.platform === 'win32')('the real Windows helper compiles its UI Automation part', async () => {
    const real = new WindowsCtl();
    try {
      expect(await real.uia()).toBe('1');
      // Quitting: the end of its input is enough, it lets go of the phone and ends by itself (not killed
      // after the wait: Node would end it with the panel before it could).
      const t0 = Date.now();
      await real.shutdown(10_000);
      expect(Date.now() - t0).toBeLessThan(8_000);
    } finally {
      real.dispose();
    }
  }, 40_000);
});

/** Windows Terminal with two windows to tell apart: Pane's own and Cowait's iPhone window. */
class TwoWindows implements WinCtl {
  st: Record<string, WinState> = { pane: 'shown', view: 'none' };
  calls: string[] = [];
  /** The helper restarted, and the window on the panel is an ordinary one again. */
  dropped = false;
  lost() {
    const was = this.dropped;
    this.dropped = false;
    return was;
  }
  private key(t: { title?: string }) {
    return t.title === 'Cowait iPhone' ? 'view' : 'pane';
  }
  async check() {
    return null;
  }
  async screen() {
    return { term: { x: 0, y: 0, w: 1600, h: 1000 }, work: { x: 0, y: 0, w: 1920, h: 1040 }, scale: 1 };
  }
  async state(t: { title?: string }) {
    return this.st[this.key(t)];
  }
  async place(t: { title?: string }) {
    this.calls.push(`place ${this.key(t)}`);
    this.st[this.key(t)] = 'shown';
    return true;
  }
  async show(t: { title?: string }) {
    this.calls.push(`show ${this.key(t)}`);
    this.st[this.key(t)] = 'shown';
    return true;
  }
  async hide(t: { title?: string }) {
    this.calls.push(`hide ${this.key(t)}`);
    this.st[this.key(t)] = 'min';
    return true;
  }
  async cells() {
    return { x: 1000, y: 300, cw: 9, ch: 19 };
  }
  async dock(t: { title?: string }, _r: Rect, inset?: { l: number; t: number; r: number; b: number }) {
    this.calls.push(`dock ${this.key(t)}${inset ? ` inset ${inset.l},${inset.t},${inset.r},${inset.b}` : ''}`);
    this.st[this.key(t)] = 'shown';
    return true;
  }
  async undock() {
    this.calls.push('undock');
    return true;
  }
  async close(t: { title?: string }) {
    this.calls.push(`close ${this.key(t)}`);
    this.st[this.key(t)] = 'none';
    return true;
  }
  dispose() {}
}

describe("Pane's picture in Cowait's own window on the tab", () => {
  const slot = { x: 0, y: 6, w: 44, h: 22 };
  const env: PhoneEnv = { platform: 'win32', pane: 'C:/x/Pane.exe', apple: true };
  let ctl: TwoWindows;
  let mirroring: boolean | 'locked' = false;
  let kicked = 0;
  let viewers: { opened: Rect[]; closed: number; top: { l: number; t: number; r: number; b: number } | null };
  const real = { viewer: phone.paneViewer, stream: phone.paneStream, viewable: phone.viewable, poll: phone.pollMs };
  beforeEach(() => {
    ctl = new TwoWindows();
    setWinCtl(ctl);
    phone.reset();
    phone.grid = () => ({ cols: 45, rows: 30 });
    phone.viewable = () => true;
    phone.pollMs = 10;
    mirroring = false;
    kicked = 0;
    viewers = { opened: [], closed: 0, top: { l: 8, t: 31, r: 8, b: 8 } };
    phone.paneStream = { ready: async () => mirroring, kick: async () => void kicked++ };
    phone.paneViewer = () => ({
      target: { title: 'Cowait iPhone', cls: 'Chrome' },
      open: async (r: Rect) => {
        viewers.opened.push(r);
        if (viewers.top !== null) ctl.st.view = 'shown';
        return viewers.top;
      },
      close: () => {
        viewers.closed++;
        ctl.st.view = 'none';
      },
    });
  });
  afterEach(() => {
    setWinCtl(undefined);
    phone.reset();
    Object.assign(phone, { paneViewer: real.viewer, paneStream: real.stream, viewable: real.viewable, pollMs: real.poll });
  });

  it('switching away while the iPhone window comes up closes it at once, rather than waiting for it', async () => {
    let opening = 0;
    phone.paneViewer = () => {
      let give: ((v: null) => void) | undefined;
      return {
        target: { title: 'Cowait iPhone', cls: 'Chrome' },
        // A browser that never comes up: only closing it ends the wait.
        open: () => new Promise((r) => ((give = r), opening++)),
        close: () => {
          viewers.closed++;
          give?.(null);
        },
      };
    };
    await phone.present(slot);
    await phone.open('pane', env);
    mirroring = true;
    await until(() => opening === 1);
    const t0 = Date.now();
    await phone.release();
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(viewers.closed).toBeGreaterThan(0);
    expect(phone.view.status).toBe('off');
  });

  it('shows Pane beside the terminal until it mirrors, then just the screen on the tab', async () => {
    await phone.present(slot);
    await phone.open('pane', env);
    // Pane's window first, where you can see what it asks of you.
    expect(phone.view).toMatchObject({ status: 'on', docked: false, waiting: true });
    expect(ctl.calls).toContain('place pane');
    await until(() => kicked > 0);
    expect(kicked).toBe(1);
    mirroring = true;
    await until(() => phone.view.docked === true);
    expect(phone.view).toMatchObject({ status: 'on', docked: true, waiting: false });
    // The browser's title bar is kept out of sight, and Pane's own window goes to the taskbar.
    expect(ctl.calls).toContain('dock view inset 8,31,8,8');
    expect(ctl.calls.at(-1)).toBe('hide pane');
    expect(viewers.opened[0].w / viewers.opened[0].h).toBeCloseTo(0.46, 2);
    // From now on hiding and showing move the iPhone window, not Pane's.
    await phone.present(null);
    expect(ctl.calls.at(-1)).toBe('hide view');
    await phone.present(slot);
    expect(ctl.calls.at(-1)).toBe('dock view inset 8,31,8,8');
    await phone.claudeDone();
    expect(ctl.calls.at(-1)).toBe('hide view');
    await phone.claudeStarted();
    expect(ctl.calls.at(-1)).toBe('dock view inset 8,31,8,8');
  });

  it('a Pane that keeps its picture to itself: its own window stays, and the tab stops waiting', async () => {
    await phone.present(slot);
    await phone.open('pane', env);
    expect(phone.view).toMatchObject({ status: 'on', waiting: true });
    await until(() => kicked > 0);
    // You pressed Start mirroring in Pane; its stream server is up, but not for Cowait.
    mirroring = 'locked';
    await until(() => phone.view.paneOwn === true);
    expect(phone.view).toMatchObject({ status: 'on', waiting: false, paneOwn: true });
    expect(viewers.opened).toHaveLength(0);
    expect(ctl.calls).not.toContain('hide pane');
    // Opened again, it starts out waiting as before.
    await phone.release();
    mirroring = false;
    await phone.open('pane', env);
    expect(phone.view).toMatchObject({ status: 'on', waiting: true, paneOwn: false });
  });

  it('a locked Pane is not asked to start mirroring', async () => {
    mirroring = 'locked';
    await phone.present(slot);
    await phone.open('pane', env);
    await until(() => phone.view.paneOwn === true);
    expect(kicked).toBe(0);
  });

  it("fits the window to the phone's own screen, and presses its buttons through it", async () => {
    const pressed: string[] = [];
    const make = phone.paneViewer;
    phone.paneViewer = () => ({
      ...make()!,
      shape: async () => 0.5,
      press: async (b: string) => (pressed.push(b), true),
      shot: async (dir: string) => path.join(dir, 'shot.png'),
    });
    // Nothing on the tab yet: nothing to press.
    expect(await phone.press('home')).toBe(false);
    expect(await phone.shot('D:/pics')).toBeNull();
    mirroring = true;
    await phone.present(slot);
    await phone.open('pane', env);
    await until(() => phone.view.viewing === true);
    expect(viewers.opened[0].w / viewers.opened[0].h).toBeCloseTo(0.5, 2);
    expect(await phone.press('lock')).toBe(true);
    expect(pressed).toEqual(['lock']);
    expect(await phone.shot('D:/pics')).toBe(path.join('D:/pics', 'shot.png'));
    // Fitting it again keeps the phone's shape.
    ctl.calls.length = 0;
    await phone.redock();
    expect(ctl.calls).toContain('dock view inset 8,31,8,8');
    await phone.release();
    expect(phone.view.viewing).toBe(false);
    expect(await phone.press('home')).toBe(false);
  });

  it("puts the window back on the tab when it came off behind Cowait's back", async () => {
    mirroring = true;
    await phone.present(slot);
    await phone.open('pane', env);
    await until(() => phone.view.docked === true);
    ctl.calls.length = 0;
    await phone.sync();
    expect(ctl.calls.filter((c) => c.startsWith('dock'))).toHaveLength(0);
    // The helper holding it quit (it lets go on its way out) and a new one started.
    ctl.dropped = true;
    await phone.sync();
    expect(ctl.calls).toContain('dock view inset 8,31,8,8');
    expect(phone.view).toMatchObject({ status: 'on', docked: true, viewing: true });
  });

  it('does not ask Pane to start when it already mirrors', async () => {
    mirroring = true;
    await phone.present(slot);
    await phone.open('pane', env);
    await until(() => phone.view.docked === true);
    expect(kicked).toBe(0);
  });

  it('waits for the tab when Pane starts mirroring while another tab shows', async () => {
    await phone.present(slot);
    await phone.open('pane', env);
    await phone.present(null);
    mirroring = true;
    await sleep(80);
    expect(viewers.opened).toHaveLength(0);
    await phone.present(slot);
    await until(() => phone.view.docked === true);
    expect(viewers.opened).toHaveLength(1);
  });

  it('keeps Pane in sight when its window cannot come up', async () => {
    viewers.top = null;
    mirroring = true;
    await phone.present(slot);
    await phone.open('pane', env);
    await until(() => phone.view.waiting === false);
    expect(phone.view).toMatchObject({ status: 'on', docked: false });
    expect(viewers.closed).toBe(1);
    expect(ctl.calls).not.toContain('hide pane');
  });

  it('x closes the picture and Pane with it (its local service goes too)', async () => {
    mirroring = true;
    await phone.present(slot);
    await phone.open('pane', env);
    await until(() => phone.view.docked === true);
    await phone.close();
    expect(ctl.calls.slice(-2)).toEqual(['undock', 'close pane']);
    expect(viewers.closed).toBe(1);
    expect(phone.view).toMatchObject({ status: 'off', docked: false });
  });

  it('when Pane quits, the picture goes; when the picture goes, Pane comes back', async () => {
    mirroring = true;
    await phone.present(slot);
    await phone.open('pane', env);
    await until(() => phone.view.docked === true);
    ctl.st.view = 'none';
    await phone.sync();
    expect(phone.view).toMatchObject({ status: 'on', docked: false });
    expect(ctl.calls.at(-1)).toBe('place pane');
    // And it is not taken onto the tab again by itself: Enter is yours.
    await phone.present(null);
    await phone.present(slot);
    expect(viewers.opened).toHaveLength(1);

    phone.reset();
    ctl.st = { pane: 'shown', view: 'none' };
    await phone.present(slot);
    await phone.open('pane', env);
    await until(() => phone.view.docked === true);
    ctl.st.pane = 'none';
    await phone.sync();
    expect(phone.view).toMatchObject({ status: 'off', docked: false });
    expect(viewers.closed).toBe(2);
  });

  it('nothing of this where the picture cannot go on the tab', async () => {
    phone.viewable = () => false;
    mirroring = true;
    await phone.present(slot);
    await phone.open('pane', env);
    expect(phone.view).toMatchObject({ status: 'on', docked: false, waiting: false });
    await sleep(50);
    expect(viewers.opened).toHaveLength(0);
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

  it('hands the keyboard back to the terminal when the phone is put away (macOS)', async () => {
    const asked: string[] = [];
    const ctl = new MacCtl(async (_cmd, args) => (asked.push(args[1]), { ok: true, out: args[1].includes('to get name of first') ? 'Terminal' : '' }));
    await ctl.place({ app: 'scrcpy' }, { x: 1, y: 2, w: 3, h: 4 }, true);
    await ctl.hide({ app: 'scrcpy' });
    expect(asked.at(-1)).toContain('if wasFront and (exists process "Terminal") then set frontmost of process "Terminal" to true');
  });

  it('closes a program with its close button, and asks an app to quit (macOS)', async () => {
    // `tell application "scrcpy" to quit` answers, and scrcpy stays (seen on a real Mac).
    const asked: string[] = [];
    const mac = (bundled: boolean) => new MacCtl(async (_cmd, args) => (asked.push(args[1]), { ok: true, out: args[1].includes('bundle identifier') ? (bundled ? 'app' : 'closed') : '' }));
    expect(await mac(false).close({ app: 'scrcpy' })).toBe(true);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('AXCloseButton');
    expect(await mac(true).close({ app: 'iPhone Mirroring' })).toBe(true);
    expect(asked.at(-1)).toBe('tell application "iPhone Mirroring" to quit');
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
    // Whoever had the keyboard (the terminal) gets it back.
    expect(x.calls.at(-1)).toBe('xdotool windowactivate 1');
  });

  it('leaves a window alone until its app shows it', async () => {
    // scrcpy makes its window before the phone's first picture arrives. Ubuntu's (3.3.4) divides by
    // zero when it is resized that early, and quits (seen in CI with an Android emulator).
    const x = fakeX();
    x.win.mapped = false;
    const s = new PhoneSession(() => new XdoCtl(x.run, { DISPLAY: ':0' }));
    s.start = () => ({ on() {} }) as never;
    const opening = s.open('scrcpy', { platform: 'linux', scrcpy: '/x/scrcpy' });
    await new Promise((r) => setTimeout(r, 900));
    expect(s.view.status).toBe('starting');
    expect(x.calls.filter((c) => /windowsize|windowmap/.test(c))).toEqual([]);
    x.win.mapped = true;
    await opening;
    expect(s.view.status).toBe('on');
    expect(x.calls.some((c) => c.includes('windowsize'))).toBe(true);
  });

  it('closes a window as its close button does when it can, and destroys it only as a last resort', async () => {
    // Ubuntu's xdotool (3.20160805, still in 2026) has no windowquit; its windowclose destroys the window
    // under the app, which then dies of an X error (seen in CI). wmctrl asks the window manager instead.
    const closing = async (has: { windowquit: boolean; wmctrl: boolean }) => {
      const calls: string[] = [];
      const run: Run = async (bin, args) => {
        calls.push(`${bin} ${args[0]}`);
        if (args[0] === 'search') return { ok: true, out: '62914562' };
        if (bin === 'wmctrl') return has.wmctrl ? { ok: true, out: '' } : { ok: false, out: '', missing: true };
        if (args[0] === 'windowquit') return { ok: has.windowquit, out: '' };
        return { ok: true, out: '' };
      };
      expect(await new XdoCtl(run).close(TARGETS.scrcpy)).toBe(true);
      return calls.filter((c) => !c.endsWith('search'));
    };
    expect(await closing({ windowquit: true, wmctrl: true })).toEqual(['xdotool windowquit']);
    expect(await closing({ windowquit: false, wmctrl: true })).toEqual(['xdotool windowquit', 'wmctrl -i']);
    expect(await closing({ windowquit: false, wmctrl: false })).toEqual(['xdotool windowquit', 'wmctrl -i', 'xdotool windowclose']);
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
      <App cfg={{ ...DEFAULT_CONFIG, style: 'review' as const, bell: false, autoMode: false, lang, ...cfg }} lang={lang} initial={{ ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'me'] }} daily={0} pollMs={30} />,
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

  it('says so when Pane keeps the picture in its own window, in both languages, within 60 columns', async () => {
    // Pane is the iPhone's tool on Windows only: be Windows here, whatever runs the tests.
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      for (const lang of ['en', 'zh'] as const) {
        await open({ phone: 'iphone' }, lang);
        await clickOn(app!, lang === 'en' ? ' Phone ' : ' 手机 ');
        (phone as unknown as { set(v: object): void }).set({ status: 'on', tool: 'pane', paneOwn: true });
        const said = lang === 'en' ? "stays in Pane's own window" : '手机留在 Pane 自己的窗口里';
        await until(() => app!.lastFrame().replace(/\s+/g, ' ').includes(said));
        expect(widest(app!.lastFrame())).toBeLessThanOrEqual(60);
        app!.unmount();
        app = undefined;
        phone.reset();
      }
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  }, 15_000);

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

  it('in Windows Terminal the phone sits on the tab: gone on other tabs, back on this one, away when Claude is done', async () => {
    const panel = new PanelCtl();
    setWinCtl(panel);
    phone.grid = () => ({ cols: 60, rows: 26 });
    await open({ phone: 'android' });
    await clickOn(app!, ' Phone ');
    await until(() => app!.lastFrame().includes('Install scrcpy'));
    await clickOn(app!, '▶ Open phone');
    await until(() => app!.lastFrame().includes('Open (scrcpy)'));
    // The compact rows above the phone, and the window over the rest of the tab.
    expect(app!.lastFrame()).toContain('Refit');
    expect(app!.lastFrame()).not.toContain('Back beside the panel');
    expect(panel.calls.some((c) => c.startsWith('dock '))).toBe(true);
    expect(widest(app!.lastFrame())).toBeLessThanOrEqual(60);
    await clickOn(app!, ' Review ');
    await until(() => panel.calls.at(-1) === 'hide');
    expect(panel.calls.at(-1)).toBe('hide');
    await clickOn(app!, ' Phone ');
    await until(() => panel.calls.at(-1)!.startsWith('dock '));
    expect(panel.calls.at(-1)).toMatch(/^dock /);

    const home = process.env.COWAIT_HOME!;
    const emit = (ev: object) => fs.appendFileSync(path.join(home, 'events.jsonl'), JSON.stringify(ev) + '\n');
    const t = Date.now();
    emit({ t, k: 'prompt', sid: 's', cwd: '/p' });
    emit({ t: t + 1, k: 'stop', sid: 's', cwd: '/p' });
    await until(() => app!.lastFrame().includes('Tucked away'));
    expect(panel.calls.at(-1)).toBe('hide');
    emit({ t: t + 2, k: 'prompt', sid: 's', cwd: '/p' });
    await until(() => app!.lastFrame().includes('Open (scrcpy)'));
    await until(() => panel.calls.at(-1)!.startsWith('dock '));
    expect(panel.calls.at(-1)).toMatch(/^dock /);
  });

  it.skipIf(process.platform !== 'win32')("with the iPhone on the tab, its buttons are a row above it, by click or key", async () => {
    const two = new TwoWindows();
    setWinCtl(two);
    phone.grid = () => ({ cols: 60, rows: 26 });
    const saved = { viewer: phone.paneViewer, stream: phone.paneStream, viewable: phone.viewable, poll: phone.pollMs, shotDir: phone.shotDir };
    const pressed: string[] = [];
    try {
      phone.viewable = () => true;
      phone.pollMs = 10;
      phone.paneStream = { ready: async () => true, kick: async () => undefined };
      phone.shotDir = () => 'D:/pics';
      phone.paneViewer = () => ({
        target: { title: 'Cowait iPhone', cls: 'Chrome' },
        open: async () => ((two.st.view = 'shown'), { l: 8, t: 31, r: 8, b: 8 }),
        close: () => void (two.st.view = 'none'),
        shape: async () => 0.46,
        press: async (b: string) => (pressed.push(b), true),
        shot: async (dir: string) => path.join(dir, 'iPhone-1.png'),
      });
      phone.detect = async () => ({ platform: 'win32', pane: 'C:/x/Pane.exe', apple: true });
      await open({ phone: 'iphone' });
      await clickOn(app!, ' Phone ');
      await until(() => app!.lastFrame().includes('▶ Open phone'));
      await clickOn(app!, '▶ Open phone');
      // The footer comes a render after the buttons (the tab reports its keys from an effect): wait for both.
      await until(() => app!.lastFrame().includes(' Screenshot') && app!.lastFrame().includes('1–4 -/+ l phone keys'));
      const frame = app!.lastFrame();
      for (const b of ['Home', 'Apps', 'Alerts', 'Controls', 'Vol-', 'Vol+', 'Lock']) expect(frame).toContain(b);
      expect(widest(frame)).toBeLessThanOrEqual(60);
      // The phone starts on the row right below the buttons.
      const lines = frame.split('\n');
      const below = lines.findIndex((l) => l.includes(' Screenshot')) + 1;
      await until(() => (phone as unknown as { slot?: { y: number } }).slot?.y === below);
      await clickOn(app!, ' Home ');
      await until(() => pressed.length === 1);
      app!.stdin.write('2');
      await until(() => pressed.length === 2);
      app!.stdin.write('+');
      await until(() => pressed.length === 3);
      expect(pressed).toEqual(['home', 'switcher', 'volume-up']);
      app!.stdin.write('s');
      await until(() => app!.lastFrame().includes('Screenshot saved'));
    } finally {
      Object.assign(phone, { paneViewer: saved.viewer, paneStream: saved.stream, viewable: saved.viewable, pollMs: saved.poll, shotDir: saved.shotDir });
    }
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
    app = renderSized(<App cfg={{ ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' }} lang="en" initial={{ ...newState(), onboarded: true }} daily={0} pollMs={30} />, 60, 26);
    await until(() => app!.lastFrame().includes('New here?'));
    expect(app!.lastFrame()).toContain('Got it');
    app.stdin.write('x');
    await until(() => !app!.lastFrame().includes('New here?'));
    expect(loadState().tips).toEqual(['review']);
  });

  it('a tip counts as seen when you click your way to another tab', async () => {
    app = renderSized(<App cfg={{ ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' }} lang="en" initial={{ ...newState(), onboarded: true }} daily={0} pollMs={30} />, 60, 26);
    setInjector((k) => app!.stdin.write(k));
    await until(() => app!.lastFrame().includes('New here?'));
    await clickOn(app!, ' Learn ');
    await until(() => app!.lastFrame().includes('Flashcards: think'));
    expect(loadState().tips).toEqual(['review']);
  });

  it('the welcome screen can show the demo first, by key or by click', async () => {
    let asked = 0;
    app = renderSized(<App cfg={{ ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' }} lang="en" initial={newState()} daily={0} pollMs={30} onDemo={() => asked++} />, 60, 26);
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
