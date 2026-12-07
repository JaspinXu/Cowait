import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { setWinCtl, winCtl } from '../src/winctl.js';
import { tempDir } from './helpers.js';

/*
 * Windows looks for a program in the current folder before PATH (CreateProcess, libuv and cmd.exe all
 * do), unless NoDefaultCurrentDirectoryInExePath is set. A repository someone else made can hold a
 * wt.exe, claude.bat or powershell.exe at its root: Cowait, started in that folder, must never run them.
 */

const sysRoot = process.env.SystemRoot ?? 'C:\\Windows';
const csc = path.join(sysRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const canPlant = process.platform === 'win32' && fs.existsSync(csc);
const cliJs = path.resolve(__dirname, '../dist/cli.js');
const NO_CWD = 'NoDefaultCurrentDirectoryInExePath';

/** A tiny program that only leaves "<its own path>.ran" behind, so a test can tell it was started. */
let marker = '';
beforeAll(() => {
  if (!canPlant) return;
  const dir = tempDir('marker-');
  const src = path.join(dir, 'marker.cs');
  fs.writeFileSync(
    src,
    'class Marker { static void Main(string[] a) { System.IO.File.WriteAllText(System.Reflection.Assembly.GetEntryAssembly().Location + ".ran", string.Join(" ", a)); } }',
  );
  marker = path.join(dir, 'marker.exe');
  const r = spawnSync(csc, ['/nologo', `/out:${marker}`, src], { encoding: 'utf8', timeout: 60000 });
  expect(r.status, r.stdout).toBe(0);
}, 90000);

/** A folder from "someone else's repository" with these programs planted at its root. */
function plantedRepo(...names: string[]): string {
  const repo = tempDir('repo-');
  for (const n of names) fs.copyFileSync(marker, path.join(repo, n));
  return repo;
}

/**
 * An ordinary Windows terminal: Claude Code's Bash tool (and so this test run) sets
 * NoDefaultCurrentDirectoryInExePath, a normal terminal does not. PATH holds only Windows itself,
 * so no real wt.exe or claude is found and started by these tests.
 */
function plainEnv(home: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(NoDefaultCurrentDirectoryInExePath|path|anthropic_api_key)$/i.test(k)) env[k] = v;
  return { ...env, PATH: `${sysRoot}\\System32;${sysRoot}`, COWAIT_HOME: home, CLAUDE_CONFIG_DIR: home, USERPROFILE: home, HOME: home, ...extra };
}

async function ranWithin(file: string, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (fs.existsSync(file)) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return fs.existsSync(file);
}

describe('programs planted in the current folder (Windows)', () => {
  it.skipIf(!canPlant)('cowait split never starts a wt.exe from the current folder', async () => {
    const repo = plantedRepo('wt.exe');
    const r = spawnSync(process.execPath, [cliJs, 'split'], { cwd: repo, env: plainEnv(tempDir('home-'), { WT_SESSION: 'test' }), encoding: 'utf8', timeout: 20000 });
    expect(r.error).toBeUndefined();
    // Detached: give a started program time to leave its mark.
    expect(await ranWithin(path.join(repo, 'wt.exe.ran'), 3000)).toBe(false);
  }, 30000);

  it.skipIf(!canPlant)('cowait doctor never runs a claude.bat from the current folder', () => {
    const repo = tempDir('repo-');
    fs.writeFileSync(path.join(repo, 'claude.bat'), '@echo off\r\necho ran> "%~dp0claude.ran"\r\necho 9.9.9\r\n');
    const r = spawnSync(process.execPath, [cliJs, 'doctor'], { cwd: repo, env: plainEnv(tempDir('home-')), encoding: 'utf8', timeout: 60000 });
    expect(r.status, r.stderr).toBe(0);
    expect(fs.existsSync(path.join(repo, 'claude.ran'))).toBe(false);
    expect(r.stdout).not.toContain('9.9.9');
  }, 70000);

  it.skipIf(!canPlant)('the Phone tab’s window helper never starts a powershell.exe from the current folder', async () => {
    const repo = plantedRepo('powershell.exe');
    const cwd = process.cwd();
    const had = process.env[NO_CWD];
    delete process.env[NO_CWD];
    process.chdir(repo);
    try {
      setWinCtl(undefined);
      await winCtl().screen();
    } finally {
      setWinCtl(undefined);
      process.chdir(cwd);
      if (had !== undefined) process.env[NO_CWD] = had;
    }
    expect(fs.existsSync(path.join(repo, 'powershell.exe.ran'))).toBe(false);
    // The real helper started in that folder and is only told to quit: until it has exited, Windows
    // keeps the folder (EBUSY). Wait for that, up to 20 s, instead of trusting rmSync's own retries.
    const end = Date.now() + 20_000;
    for (;;) {
      try {
        fs.rmSync(repo, { recursive: true, force: true });
        break;
      } catch (e) {
        if (Date.now() > end) throw e;
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }, 30000);
});
