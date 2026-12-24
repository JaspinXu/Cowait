import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { blockCwdPrograms, onPath, systemExe } from '../src/exepath.js';
import { clipboardCommand, findBin, openCommand } from '../src/phone.js';
import { tempDir } from './helpers.js';

// How Cowait finds the programs it starts (test/planted.test.ts runs the real thing on Windows).

const NO_CWD = 'NoDefaultCurrentDirectoryInExePath';

describe('finding programs', () => {
  it('turns off the current-folder search on Windows only', () => {
    const w: NodeJS.ProcessEnv = {};
    blockCwdPrograms(w, 'win32');
    expect(w[NO_CWD]).toBe('1');
    const l: NodeJS.ProcessEnv = {};
    blockCwdPrograms(l, 'linux');
    expect(l).toEqual({});
  });

  it('names Windows’ own tools by their full path', () => {
    const env = { SystemRoot: 'D:\\Win' };
    expect(systemExe('cmd', env)).toBe('D:\\Win\\System32\\cmd.exe');
    expect(systemExe('powershell', env)).toBe('D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(systemExe('clip', env)).toBe('D:\\Win\\System32\\clip.exe');
    expect(systemExe('explorer', env)).toBe('D:\\Win\\explorer.exe');
    expect(systemExe('cmd', { windir: 'E:\\W' })).toBe('E:\\W\\System32\\cmd.exe');
    expect(systemExe('cmd', {})).toBe('C:\\Windows\\System32\\cmd.exe');
  });

  it('the clipboard and “open in browser” use those full paths on Windows', () => {
    const env = { SystemRoot: 'D:\\Win' };
    expect(clipboardCommand('win32', env)).toEqual(['D:\\Win\\System32\\clip.exe', []]);
    expect(openCommand('https://example.com', 'win32', env)).toEqual(['D:\\Win\\explorer.exe', ['https://example.com']]);
    expect(clipboardCommand('darwin')).toEqual(['pbcopy', []]);
    expect(openCommand('https://example.com', 'linux')).toEqual(['xdg-open', ['https://example.com']]);
  });

  it('looks a program up in PATH’s absolute folders, never in the current folder', () => {
    const bin = tempDir('bin-');
    const here = tempDir('here-');
    fs.writeFileSync(path.join(bin, 'tool.exe'), '');
    fs.writeFileSync(path.join(here, 'tool.exe'), '');
    fs.writeFileSync(path.join(here, 'other.exe'), '');
    if (process.platform !== 'win32') {
      fs.chmodSync(path.join(bin, 'tool.exe'), 0o755);
      fs.chmodSync(path.join(here, 'tool.exe'), 0o755);
      fs.chmodSync(path.join(here, 'other.exe'), 0o755);
    }
    const cwd = process.cwd();
    process.chdir(here);
    try {
      // ".", "" and "sub" all point into the current folder.
      const PATH = ['.', '', 'sub', bin].join(path.delimiter);
      expect(onPath('tool.exe', { PATH })).toBe(path.join(bin, 'tool.exe'));
      expect(onPath('other.exe', { PATH })).toBeUndefined();
      expect(onPath('tool.exe', { PATH: `"${bin}"` })).toBe(path.join(bin, 'tool.exe'));
    } finally {
      process.chdir(cwd);
    }
  });

  it('the phone tab’s tool lookup skips relative PATH entries too', () => {
    const here = tempDir('here-');
    const exe = process.platform === 'win32' ? 'cowaitplanted.exe' : 'cowaitplanted';
    fs.writeFileSync(path.join(here, exe), '');
    const cwd = process.cwd();
    const PATH = process.env.PATH;
    process.chdir(here);
    process.env.PATH = ['.', 'sub'].join(path.delimiter);
    try {
      expect(findBin('cowaitplanted')).toBeUndefined();
    } finally {
      process.env.PATH = PATH;
      process.chdir(cwd);
    }
  });

  it.skipIf(process.platform !== 'win32')('tries PATHEXT on Windows, and finds Windows Terminal’s app alias', () => {
    const bin = tempDir('bin-');
    fs.writeFileSync(path.join(bin, 'tool.cmd'), '');
    expect(onPath('tool', { Path: bin, PATHEXT: '.COM;.EXE;.BAT;.CMD' })?.toLowerCase()).toBe(path.join(bin, 'tool.cmd').toLowerCase());
    // stat() cannot open the alias in WindowsApps (EACCES); it is still the program to run.
    const apps = path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WindowsApps');
    let alias = false;
    try {
      alias = fs.readdirSync(apps).includes('wt.exe');
    } catch {
      /* no WindowsApps folder */
    }
    if (alias) expect(onPath('wt.exe', { PATH: apps })).toBe(path.join(apps, 'wt.exe'));
  });

  it.skipIf(process.platform === 'win32')('on POSIX skips non-executable files and directories', () => {
    const first = tempDir('nonexec-');
    const second = tempDir('exec-');
    fs.writeFileSync(path.join(first, 'tool'), '');
    fs.chmodSync(path.join(first, 'tool'), 0o644);
    fs.mkdirSync(path.join(first, 'subtool'));
    fs.writeFileSync(path.join(second, 'tool'), '#!/bin/sh\n');
    fs.chmodSync(path.join(second, 'tool'), 0o755);
    const PATH = [first, second].join(path.delimiter);
    expect(onPath('tool', { PATH })).toBe(path.join(second, 'tool'));
    expect(onPath('subtool', { PATH })).toBeUndefined();
  });
});
