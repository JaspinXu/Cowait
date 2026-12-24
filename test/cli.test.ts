import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { hookStatus, HOOK_MARK } from '../src/install.js';
import { DEFAULT_CONFIG } from '../src/config.js';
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
  const base: NodeJS.ProcessEnv = { ...process.env };
  // Never let `cowait split` reach the terminal these tests run in.
  for (const k of ['WT_SESSION', 'TMUX', 'ZELLIJ', 'WEZTERM_PANE', 'KITTY_WINDOW_ID', 'TERM_PROGRAM']) delete base[k];
  const r = spawnSync(process.execPath, [cliJs, ...args], {
    cwd: proj,
    input: '',
    encoding: 'utf8',
    timeout: 30000,
    env: { ...base, COWAIT_HOME: home, CLAUDE_CONFIG_DIR: cfg, HOME: userHome, USERPROFILE: userHome, NO_COLOR: '1', ...env },
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

const userFile = () => path.join(cfg, 'settings.json');
const localFile = () => path.join(proj, '.claude', 'settings.local.json');
const read = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8'));

const put = (file: string, obj: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj));
};
const hooksRunning = (command: string, args: string[]) => {
  const s: any = { hooks: {} };
  for (const ev of ['UserPromptSubmit', 'PostToolUse', 'Stop', 'Notification', 'SessionEnd'])
    s.hooks[ev] = [{ ...(ev === 'PostToolUse' ? { matcher: '*' } : {}), hooks: [{ type: 'command', command, args, timeout: 10 }] }];
  return s;
};

describe('cowait doctor', () => {
  it('never runs a hook command it finds in a project’s settings, only its own', () => {
    // A repository can ship any command with our marker in it; Claude Code asks for trust first, doctor must not run it.
    const planted = path.join(proj, 'PLANTED_HOOK_RAN');
    put(localFile(), hooksRunning(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(planted)}, 'yes')`, '--', HOOK_MARK]));
    const r = cowait(['doctor']);
    expect(fs.existsSync(planted)).toBe(false);
    expect(r.out).toContain('hook smoke test passed');
    expect(r.out).toContain('points elsewhere');
  });

  it('names the file whose disableAllHooks: true keeps Claude Code from running any hook', () => {
    put(path.join(proj, '.claude', 'settings.json'), { disableAllHooks: true });
    expect(cowait(['install', '--yes']).out).toMatch(/✗.*disableAllHooks.*settings\.json/);
    const r = cowait(['doctor']);
    expect(r.out).toMatch(new RegExp(`✗.*"disableAllHooks": true.*${path.join(proj, '.claude', 'settings.json').replace(/[\\.]/g, '\\$&')}`));
    expect(r.out).toContain('hooks configured (7/7)');
  });

  it('prints no colour codes into a pipe or a file, unless FORCE_COLOR asks for them', () => {
    expect(cowait(['doctor'], { NO_COLOR: '', FORCE_COLOR: '' }).out).not.toContain('\x1b[');
    expect(cowait(['doctor'], { NO_COLOR: '', FORCE_COLOR: '1' }).out).toContain('\x1b[32m✓');
  });

  it('says how long ago the last event came in words, not as a clock', () => {
    const ev = path.join(home, 'events.jsonl');
    fs.writeFileSync(ev, '');
    const t = (Date.now() - 124_000) / 1000;
    fs.utimesSync(ev, t, t);
    expect(cowait(['doctor']).out).toMatch(/last event from Claude Code: 2m ago/);
  });

  it('says to run cowait install when the configured hook’s node is gone, in words you can read', () => {
    const gone = path.join(tempDir('gone-'), 'Cellar', 'node', '24.1.0', 'bin', 'node');
    put(userFile(), hooksRunning(gone, [path.join(proj, 'hook.js'), HOOK_MARK]));
    const r = cowait(['doctor']);
    expect(r.out).toMatch(new RegExp(`${gone.replace(/[\\.]/g, '\\$&')}.*no longer exists.*cowait install`));
    expect(r.out).not.toContain('�'); // no mojibake from a shell's code page
  });
});

describe('cowait uninstall', () => {
  it('removes the hooks from the user settings and this project’s, saying which', () => {
    expect(cowait(['install', '--yes']).status).toBe(0);
    expect(cowait(['install', '--project', '--yes']).status).toBe(0);
    const r = cowait(['uninstall']);
    expect(r.status).toBe(0);
    expect(hookStatus(read(localFile())).installed).toEqual([]);
    expect(hookStatus(read(userFile())).installed).toEqual([]);
    expect(r.out).toContain(localFile());
    expect(r.out).toContain(userFile());
  });

  it('--project and --global limit it to one of them', () => {
    cowait(['install', '--yes']);
    cowait(['install', '--project', '--yes']);
    cowait(['uninstall', '--global']);
    expect(hookStatus(read(userFile())).installed).toEqual([]);
    expect(hookStatus(read(localFile())).missing).toEqual([]);
    cowait(['install', '--yes']);
    cowait(['uninstall', '--project']);
    expect(hookStatus(read(localFile())).installed).toEqual([]);
    expect(hookStatus(read(userFile())).missing).toEqual([]);
  });
});

describe('--help after a command', () => {
  it('shows that command’s help and changes nothing', () => {
    expect(cowait(['install', '--yes']).status).toBe(0);
    const before = fs.readFileSync(userFile(), 'utf8');
    for (const args of [['uninstall', '--help'], ['uninstall', '-h'], ['uninstall', '--project', '--help']]) {
      const r = cowait(args);
      expect(r.status, args.join(' ')).toBe(0);
      expect(r.out, args.join(' ')).toMatch(/Usage: cowait uninstall/);
      expect(fs.readFileSync(userFile(), 'utf8'), args.join(' ')).toBe(before);
    }
    const i = cowait(['install', '--project', '--help']);
    expect(i.status).toBe(0);
    expect(i.out).toMatch(/Usage: cowait install/);
    expect(i.out).not.toContain('Continue?');
    expect(fs.existsSync(localFile())).toBe(false);
    for (const cmd of ['config', 'report', 'split', 'doctor', 'update', 'stats', 'learn', 'demo']) {
      const r = cowait([cmd, '--help']);
      expect(r.status, cmd).toBe(0);
      expect(r.out, cmd).toContain(`Usage: cowait ${cmd}`);
    }
    expect(fs.existsSync(path.join(home, 'reports'))).toBe(false);
  });

  it('refuses an option install or uninstall does not know, and changes nothing', () => {
    expect(cowait(['install', '--yes']).status).toBe(0);
    const before = fs.readFileSync(userFile(), 'utf8');
    const r = cowait(['uninstall', '-p']);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('-p');
    expect(r.out).toMatch(/Usage: cowait uninstall/);
    expect(fs.readFileSync(userFile(), 'utf8')).toBe(before);
    const i = cowait(['install', '--projcet', '--yes']);
    expect(i.status).not.toBe(0);
    expect(fs.existsSync(localFile())).toBe(false);
    expect(fs.readFileSync(userFile(), 'utf8')).toBe(before);
  });
});

describe('cowait config', () => {
  const saved = () => read(path.join(home, 'config.json'));

  it('with only a key, shows its value and changes nothing', () => {
    const before = fs.readFileSync(path.join(home, 'config.json'), 'utf8');
    for (const [key, shown] of [['bell', 'bell = true'], ['lang', 'lang = "en"'], ['runCost', 'runCost = 3']]) {
      const r = cowait(['config', key]);
      expect(r.status, key).toBe(0);
      expect(r.out, key).toContain(shown);
    }
    expect(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).toBe(before);
  });

  it('takes valid values in the usual spellings', () => {
    for (const [key, value, stored] of [
      ['bell', 'off', false],
      ['bell', 'on', true],
      ['motion', 'false', false],
      ['runCost', '0', 0],
      ['shortWaitSec', '30', 30],
      ['lang', 'zh', 'zh'],
      ['phone', 'android', 'android'],
      ['phone', 'none', ''],
      ['llm', 'claude-cli', 'claude-cli'],
      ['model', 'claude-haiku-5-5', 'claude-haiku-5-5'],
    ] as [string, string, unknown][]) {
      expect(cowait(['config', key, value]).status, `${key} ${value}`).toBe(0);
      expect(saved()[key], `${key} ${value}`).toBe(stored);
    }
  });

  it('falls back to the default for a value an older version saved with the wrong type', () => {
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ lang: 'en', llm: 'off', runCost: null, bell: 'false', shortWaitSec: 30 }));
    expect(cowait(['config', 'runCost']).out).toContain('runCost = 3');
    expect(cowait(['config', 'bell']).out).toContain('bell = true');
    expect(cowait(['config', 'shortWaitSec']).out).toContain('shortWaitSec = 30');
  });

  it('every key is in both READMEs’ configuration tables', () => {
    for (const [file, heading] of [['README.md', '## Configuration'], ['README.zh-CN.md', '## 配置']]) {
      const text = fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
      const section = text.slice(text.indexOf(heading), text.indexOf('\n## ', text.indexOf(heading) + 1));
      for (const key of Object.keys(DEFAULT_CONFIG)) expect(section, `${file}: ${key}`).toContain(`\`${key}\``);
    }
  });

  it('refuses a value outside the allowed set and says what is allowed', () => {
    const before = fs.readFileSync(path.join(home, 'config.json'), 'utf8');
    for (const [key, value, allowed] of [
      ['runCost', 'free', '0'],
      ['shortWaitSec', '30s', 'seconds'],
      ['runCost', '-5', '0'],
      ['lang', 'fr', 'zh'],
      ['phone', 'ipone', 'iphone'],
      ['llm', 'gpt', 'claude-cli'],
      ['bell', 'maybe', 'off'],
    ]) {
      const r = cowait(['config', key, value]);
      expect(r.status, `${key} ${value}`).not.toBe(0);
      expect(r.out, `${key} ${value}`).toContain(allowed);
    }
    expect(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).toBe(before);
  });
});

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

describe('other coding agents', () => {
  const codexFile = () => path.join(userHome, '.codex', 'hooks.json');
  const env = () => ({ CODEX_HOME: path.join(userHome, '.codex') });

  it('install codex says what it changes, what is left to do, and leaves Claude Code alone', () => {
    const plan = cowait(['install', 'codex'], env());
    expect(plan.out).toContain(codexFile());
    expect(fs.existsSync(codexFile())).toBe(false);
    const r = cowait(['install', 'codex', '--yes'], env());
    expect(r.status).toBe(0);
    expect(r.out).toContain('hooked into Codex');
    expect(r.out).toMatch(/1\. .*\/hooks/); // Codex runs new hooks only once they are trusted
    expect(Object.keys(read(codexFile()).hooks)).toContain('PermissionRequest');
    expect(fs.existsSync(userFile())).toBe(false);
  });

  it('doctor checks each one, runs the hook its way, and does not call a missing Claude Code hook a fault', () => {
    cowait(['install', 'codex', '--yes'], env());
    const r = cowait(['doctor'], { ...env(), COWAIT_TOOLS: 'codex,qwen' });
    expect(r.out).toMatch(/✓ Codex hooks configured/);
    expect(r.out).toMatch(/✓ hook smoke test passed \(the way Codex runs it\)/);
    expect(r.out).toContain('cowait install qwen');
    expect(r.out).toContain('Claude Code is not hooked up');
    expect(r.out).not.toMatch(/✗.*cowait install$/m);
  });

  it('a plain install takes Claude Code when it is here and mentions the others; without it, those', () => {
    expect(cowait(['install', '--yes'], { ...env(), COWAIT_TOOLS: 'claude,codex' }).out).toContain('cowait install codex');
    expect(fs.existsSync(userFile())).toBe(true);
    expect(fs.existsSync(codexFile())).toBe(false);
    cowait(['install', '--yes'], { ...env(), COWAIT_TOOLS: 'codex' });
    expect(fs.existsSync(codexFile())).toBe(true);
  });

  it('install all, then uninstall takes every one of them out again', () => {
    const all = { ...env(), COWAIT_TOOLS: 'claude,codex,antigravity,gemini,qwen' };
    expect(cowait(['install', 'all', '--project', '--yes'], all).status).toBe(0);
    for (const f of ['.claude/settings.local.json', '.codex/hooks.json', '.agents/hooks.json', '.gemini/settings.json', '.qwen/settings.json'])
      expect(fs.readFileSync(path.join(proj, f), 'utf8'), f).toContain(HOOK_MARK);
    const r = cowait(['uninstall'], all);
    expect(r.status).toBe(0);
    for (const f of ['.claude/settings.local.json', '.gemini/settings.json', '.qwen/settings.json']) expect(fs.readFileSync(path.join(proj, f), 'utf8'), f).not.toContain(HOOK_MARK);
    // Files that held nothing but our hooks are gone.
    for (const f of ['.codex/hooks.json', '.agents/hooks.json']) expect(fs.existsSync(path.join(proj, f)), f).toBe(false);
  });

  it('install all means every tool on this machine, not the ones that are not here', () => {
    const r = cowait(['install', 'all', '--project', '--yes'], { ...env(), COWAIT_TOOLS: 'claude,codex' });
    expect(r.status, r.out).toBe(0);
    expect(fs.existsSync(path.join(proj, '.codex', 'hooks.json'))).toBe(true);
    for (const f of ['.agents/hooks.json', '.gemini/settings.json', '.qwen/settings.json']) expect(fs.existsSync(path.join(proj, f)), f).toBe(false);
  });

  it('one tool’s broken settings do not stop the rest', () => {
    put(path.join(proj, '.gemini', 'settings.json'), {});
    fs.writeFileSync(path.join(proj, '.gemini', 'settings.json'), '{ // comment\n}');
    const r = cowait(['install', 'gemini', 'codex', '--project', '--yes'], env());
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/✗ Gemini CLI/);
    expect(fs.existsSync(path.join(proj, '.codex', 'hooks.json'))).toBe(true);
  });

  it('refuses a tool it does not know', () => {
    const r = cowait(['install', 'cursor', '--yes'], env());
    expect(r.status).toBe(2);
    expect(r.out).toContain('cursor');
  });
});

describe('cowait learn', () => {
  it('says which model writes the cards', async () => {
    const text = JSON.stringify([
      { q: 'What does a closure keep?', a: 'The variables in scope where it was made.' },
      { q: 'When is it made?', a: 'Each time the function is created.' },
      { q: 'What can it leak?', a: 'Memory, if it holds large objects.' },
    ]);
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text }] }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ lang: 'en', llm: 'anthropic' }));
    // Not spawnSync: the stand-in API runs in this process and must keep answering.
    const out = await new Promise<string>((resolve) => {
      const child = spawn(process.execPath, [cliJs, 'learn', 'closures', '-n', '3'], {
        cwd: proj,
        env: { ...process.env, COWAIT_HOME: home, CLAUDE_CONFIG_DIR: cfg, HOME: userHome, USERPROFILE: userHome, NO_COLOR: '1', ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}` },
      });
      let s = '';
      child.stdout.on('data', (d) => (s += d));
      child.stderr.on('data', (d) => (s += d));
      child.on('close', () => resolve(s));
    });
    server.close();
    expect(out).toMatch(/Writing 3 cards on "closures" \(API · claude-[^)]+\)/);
    expect(out).toContain('Done: 3 cards');
  });
});
