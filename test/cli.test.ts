import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { hookStatus, HOOK_MARK } from '../src/install.js';
import { tempDir } from './helpers.js';

/**
 * The real CLI bundle (npm test builds it first), run in a throwaway home: its own Cowait data
 * folder, Claude Code config folder and home folder, so nothing on this machine is read or touched.
 * COWAIT_CLAUDE_VERSION (set for all tests in vitest.config.ts) keeps it from starting the real claude.
 */
const cliJs = path.resolve(__dirname, '../dist/cli.js');

let home: string;
let cfg: string;
let proj: string;
let userHome: string;

beforeEach(() => {
  home = tempDir('cli-home-');
  cfg = tempDir('cli-claude-');
  proj = tempDir('cli-proj-');
  userHome = tempDir('cli-user-');
  // AI flashcards off: doctor would otherwise look for the claude CLI.
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ lang: 'en', llm: 'off' }));
});

function cowait(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [cliJs, ...args], {
    cwd: proj,
    input: '',
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, COWAIT_HOME: home, CLAUDE_CONFIG_DIR: cfg, HOME: userHome, USERPROFILE: userHome, NO_COLOR: '1', ...env },
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

const userFile = () => path.join(cfg, 'settings.json');
const localFile = () => path.join(proj, '.claude', 'settings.local.json');
const read = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8'));

describe('cowait install', () => {
  it('on a Claude Code too old for exec form, writes hooks it can run and says to update', () => {
    const r = cowait(['install', '--yes'], { COWAIT_CLAUDE_VERSION: '2.1.100 (Claude Code)' });
    expect(r.status).toBe(0);
    expect(r.out).toContain('claude update');
    const s = read(userFile());
    expect(hookStatus(s).missing).toEqual([]);
    expect(s.hooks.Stop[0].hooks[0].args).toBeUndefined();
    expect(s.hooks.Stop[0].hooks[0].command).toContain(HOOK_MARK);
  });

  it('writes exec form and no update warning when the version is unknown', () => {
    const r = cowait(['install', '--yes']);
    expect(r.status).toBe(0);
    expect(r.out).not.toContain('claude update');
    expect(read(userFile()).hooks.Stop[0].hooks[0].args).toContain(HOOK_MARK);
  });
});
