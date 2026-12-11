import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { editorCommand, launchPlan, openInEditor, splitCommand } from '../src/editor.js';
import { tempDir } from './helpers.js';

const on = (...bins: string[]) => (bin: string) => (bins.includes(bin) ? `/usr/bin/${bin}` : undefined);

describe('which editor opens a file', () => {
  it('splits a command line, keeping quoted words whole', () => {
    expect(splitCommand('code -g {file}:{line}')).toEqual(['code', '-g', '{file}:{line}']);
    expect(splitCommand('"C:\\Program Files\\Zed\\zed.exe"  {file}')).toEqual(['C:\\Program Files\\Zed\\zed.exe', '{file}']);
    expect(splitCommand("subl ''")).toEqual(['subl', '']);
    expect(splitCommand('   ')).toEqual([]);
  });

  it('uses the editor setting first, filling in the file and line', () => {
    const c = editorCommand('/p/a.ts', 12, 'subl {file}:{line}', { env: {}, platform: 'linux', which: on('subl', 'code') });
    expect(c).toEqual({ exe: '/usr/bin/subl', args: ['/p/a.ts:12'], name: 'Sublime Text' });
  });

  it('puts the file last when the setting does not say where', () => {
    const c = editorCommand('/p/a.ts', 3, 'myedit --new-window', { env: {}, platform: 'linux', which: on('myedit') });
    expect(c).toEqual({ exe: '/usr/bin/myedit', args: ['--new-window', '/p/a.ts'], name: 'myedit' });
  });

  it('a setting naming a program that is not there opens nothing (it does not quietly pick another)', () => {
    expect(editorCommand('/p/a.ts', 3, 'nosuch {file}', { env: {}, platform: 'linux', which: on('code') })).toBeNull();
  });

  it('then $VISUAL or $EDITOR, when it names an editor with a window', () => {
    const c = editorCommand('/p/a.ts', 7, '', { env: { EDITOR: 'cursor --wait' }, platform: 'linux', which: on('code', 'cursor') });
    expect(c).toEqual({ exe: '/usr/bin/cursor', args: ['-g', '/p/a.ts:7'], name: 'Cursor' });
  });

  it('a terminal editor in $EDITOR is passed over: it would take over the panel', () => {
    const c = editorCommand('/p/a.ts', 7, '', { env: { EDITOR: 'vim', VISUAL: 'nvim' }, platform: 'linux', which: on('vim', 'nvim', 'zed') });
    expect(c).toEqual({ exe: '/usr/bin/zed', args: ['/p/a.ts:7'], name: 'Zed' });
  });

  it("inside VS Code's or Cursor's own terminal, that editor", () => {
    expect(editorCommand('/p/a.ts', 1, '', { env: { TERM_PROGRAM: 'vscode', CURSOR_TRACE_ID: 'x' }, platform: 'linux', which: on('code', 'cursor') })?.name).toBe('Cursor');
    expect(editorCommand('/p/a.ts', 1, '', { env: { TERM_PROGRAM: 'vscode' }, platform: 'linux', which: on('code', 'cursor') })?.name).toBe('VS Code');
  });

  it('JetBrains IDEs take the line as an option', () => {
    expect(editorCommand('/p/a.kt', 40, '', { env: {}, platform: 'linux', which: on('idea') })?.args).toEqual(['--line', '40', '/p/a.kt']);
  });

  it('no editor at all: null, and a bad line number becomes line 1', () => {
    expect(editorCommand('/p/a.ts', 3, '', { env: {}, platform: 'linux', which: on() })).toBeNull();
    expect(editorCommand('/p/a.ts', NaN, '', { env: {}, platform: 'linux', which: on('code') })?.args).toEqual(['-g', '/p/a.ts:1']);
  });
});

describe('starting it on Windows', () => {
  it('an .exe starts directly', () => {
    expect(launchPlan({ exe: 'C:\\Zed\\zed.exe', args: ['G:\\p\\a.ts:3'], name: 'Zed' }, 'win32')).toEqual({ exe: 'C:\\Zed\\zed.exe', args: ['G:\\p\\a.ts:3'], verbatim: false });
  });

  it('a .cmd goes through cmd.exe by its full path, every word quoted', () => {
    const plan = launchPlan({ exe: 'C:\\VS Code\\bin\\code.cmd', args: ['-g', 'G:\\my proj\\a&b.ts:3'], name: 'VS Code' }, 'win32')!;
    expect(plan.exe.toLowerCase()).toMatch(/system32\\cmd\.exe$/);
    expect(plan.args).toEqual(['/d', '/s', '/c', '""C:\\VS Code\\bin\\code.cmd" "-g" "G:\\my proj\\a&b.ts:3""']);
    expect(plan.verbatim).toBe(true);
  });

  it('refuses a path cmd.exe could still change (a percent sign, a quote)', () => {
    expect(launchPlan({ exe: 'C:\\code.cmd', args: ['-g', 'G:\\p\\%PATH%.ts:1'], name: 'VS Code' }, 'win32')).toBeNull();
  });
});

describe.runIf(process.platform === 'win32')('a real .cmd editor on Windows', () => {
  it('gets the file and line exactly, spaces and & included', async () => {
    const dir = tempDir('editor-');
    const out = path.join(dir, 'args.txt');
    const cmdFile = path.join(dir, 'fake editor.cmd');
    // %* is what VS Code's code.cmd passes on: the words exactly as cmd.exe split them.
    fs.writeFileSync(cmdFile, `@echo off\r\n> "${out}" echo %*\r\n`);
    const target = path.join(dir, 'my proj & co', 'a.ts');
    expect(await openInEditor({ exe: cmdFile, args: ['-g', `${target}:12`], name: 'Fake' })).toBe('ok');
    const end = Date.now() + 5000;
    while (!fs.existsSync(out) && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    expect(fs.readFileSync(out, 'utf8').trim()).toBe(`"-g" "${target}:12"`);
  });
});
