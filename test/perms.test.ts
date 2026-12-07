import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { appendLine, privateMode, tightenDataDir, writeJsonAtomic } from '../src/fsutil.js';
import { addNote } from '../src/feedback.js';
import { paths } from '../src/paths.js';
import { tempDir, tempHome } from './helpers.js';

let home: string;
beforeEach(() => {
  home = tempHome();
});

const posix = process.platform !== 'win32';
const modeOf = (p: string) => fs.statSync(p).mode & 0o777;

describe('who can read Cowait data (macOS / Linux)', () => {
  it('makes what it creates in the data folder private to this account', () => {
    // Claude's diffs, the first line of each prompt and your notes: other accounts on a shared
    // machine must not be able to read them, whatever the umask.
    for (const dir of [home, paths.feedback(), paths.decks()]) {
      expect(privateMode(dir, 'dir', 'linux')).toBe(0o700);
      expect(privateMode(dir, 'dir', 'darwin')).toBe(0o700);
    }
    for (const file of [paths.events(), paths.state(), path.join(paths.feedback(), '1-n.json'), path.join(paths.decks(), 'x.json')]) {
      expect(privateMode(file, 'file', 'linux')).toBe(0o600);
      expect(privateMode(file, 'file', 'darwin')).toBe(0o600);
      // Windows: the user profile's ACLs keep files private; mode bits do nothing there.
      expect(privateMode(file, 'file', 'win32')).toBeUndefined();
    }
    // Anything outside the data folder (Claude's settings, a report saved elsewhere) keeps the usual mode.
    expect(privateMode(path.join(path.dirname(home), 'elsewhere.json'), 'file', 'linux')).toBeUndefined();
  });

  it('closes up a data folder an older version left open to other accounts', () => {
    expect(tightenDataDir('win32')).toBe(false);
    if (!posix) return; // mode bits cannot be checked for real on Windows
    fs.chmodSync(home, 0o755);
    expect(tightenDataDir()).toBe(true);
    expect(modeOf(home)).toBe(0o700);
    expect(tightenDataDir()).toBe(false); // already private: nothing to do
  });

  it.skipIf(!posix)('creates the folder 0700 and its files 0600 even with umask 022', () => {
    const fresh = path.join(tempDir('cowait-perm-'), 'data');
    process.env.COWAIT_HOME = fresh;
    const old = process.umask(0o022);
    try {
      appendLine(paths.events(), '{}');
      writeJsonAtomic(paths.state(), { v: 1 });
      addNote({ id: 'n', t: 1, text: 'secret' });
      expect(modeOf(fresh)).toBe(0o700);
      expect(modeOf(paths.events())).toBe(0o600);
      expect(modeOf(paths.state())).toBe(0o600);
      expect(modeOf(paths.feedback())).toBe(0o700);
      for (const f of fs.readdirSync(paths.feedback())) expect(modeOf(path.join(paths.feedback(), f))).toBe(0o600);
    } finally {
      process.umask(old);
    }
  });
});
