import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { appVersion, isBunfsPath, isCompiled, isTrial, isWsl, manualSplit, packageRoot, panelEnv, PANEL_MIN_COLS, selfCommand, setCompiledForTests, shQuote, splitPercent, splitPlan, typedLine } from '../src/runtime.js';
import { dataDir } from '../src/paths.js';
import { hookExec, hookStatus, install, stableNode, statuslineCommand, HOOK_MARK, STATUS_MARK } from '../src/install.js';
import { addNote } from '../src/feedback.js';
import { readEvents, tempDir, tempHome } from './helpers.js';

const fwd = (p: string) => p.replace(/\\/g, '/');
const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8'));

afterEach(() => setCompiledForTests(null));

describe('standalone binary detection', () => {
  it('recognises Bun’s virtual file system on every platform', () => {
    expect(isBunfsPath('/$bunfs/root/cowait')).toBe(true);
    expect(isBunfsPath('file:///$bunfs/root/cowait')).toBe(true);
    expect(isBunfsPath('B:/~BUN/root/cowait.exe')).toBe(true);
    expect(isBunfsPath('B:\\~BUN\\root\\cowait.exe')).toBe(true);
    // import.meta.url percent-encodes the tilde on Windows.
    expect(isBunfsPath('file:///B:/%7EBUN/root/cowait.exe')).toBe(true);
  });

  it('does not mistake ordinary paths for it', () => {
    for (const p of ['/home/u/.cowait/bin/cowait', 'G:/Cowait/dist/cli.js', 'file:///G:/Cowait/dist/cli.js', 'C:\\~BUN\\x.exe', '/tmp/$bunfs/x', ''])
      expect(isBunfsPath(p)).toBe(false);
  });

  it('is false under Node', () => {
    expect(isCompiled()).toBe(false);
  });
});

describe('a throwaway npx run', () => {
  it('is told apart from an install and a clone', () => {
    for (const p of ['/home/u/.npm/_npx/7b84b4/node_modules/cowait-cli', 'C:\\Users\\u\\AppData\\Local\\npm-cache\\_npx\\7b84\\node_modules\\cowait-cli', '/home/u/.cache/pnpm/dlx-4711/node_modules/cowait-cli', '/tmp/bunx-501-cowait-cli@latest/node_modules/cowait-cli'])
      expect(isTrial(p), p).toBe(true);
    for (const p of ['/usr/local/lib/node_modules/cowait-cli', 'G:\\Cowait', '/home/u/npx/Cowait', 'C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\cowait-cli'])
      expect(isTrial(p), p).toBe(false);
  });

  it('writes no hooks: they would point into a cache that gets cleaned', () => {
    tempHome();
    const proj = tempDir('proj-');
    expect(() => install({ scope: 'project', cwd: proj, trial: true })).toThrow(/npm install -g cowait-cli/);
    expect(fs.existsSync(path.join(proj, '.claude'))).toBe(false);
  });
});

describe('version and self command', () => {
  it('reads the version from package.json when not baked in', () => {
    expect(appVersion()).toBe(pkg.version);
  });

  it('runs Node + dist/cli.js, or the binary itself', () => {
    expect(selfCommand()).toEqual([process.execPath, path.join(packageRoot(), 'dist', 'cli.js')]);
    setCompiledForTests(true);
    expect(selfCommand()).toEqual([process.execPath]);
  });
});

describe('data folder of a standalone binary', () => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env.COWAIT_HOME;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.COWAIT_HOME;
    else process.env.COWAIT_HOME = saved;
  });

  it('is ~/.cowait, and COWAIT_HOME still wins', () => {
    delete process.env.COWAIT_HOME;
    expect(dataDir()).toBe(path.join(packageRoot(), 'data')); // a clone keeps data next to the program
    setCompiledForTests(true);
    expect(dataDir()).toBe(path.join(os.homedir(), '.cowait'));
    process.env.COWAIT_HOME = '/somewhere/else';
    expect(dataDir()).toBe('/somewhere/else');
  });
});

describe('commands written into Claude Code settings', () => {
  const win = process.platform === 'win32';
  it('uses Node + dist files normally', () => {
    // This very node, named the way PATH names it when PATH leads to it (see stableNode).
    expect(hookExec()).toEqual({ command: stableNode(), args: [path.join(packageRoot(), 'dist', 'hook.js'), HOOK_MARK] });
    expect(fs.realpathSync(hookExec().command)).toBe(fs.realpathSync(process.execPath));
    const node = stableNode();
    const cli = fwd(path.join(packageRoot(), 'dist', 'cli.js'));
    if (win) expect(statuslineCommand()).toBe(`${/\s/.test(node) ? 'node' : fwd(node)} ${/\s/.test(cli) ? `'${cli}'` : cli} statusline ${STATUS_MARK}`);
    else expect(statuslineCommand()).toContain(`statusline ${STATUS_MARK}`);
  });

  it('runs the binary’s own subcommands when compiled', () => {
    setCompiledForTests(true);
    expect(hookExec()).toEqual({ command: process.execPath, args: ['hook', HOOK_MARK] });
    expect(statuslineCommand()).toContain(`statusline ${STATUS_MARK}`);
    if (win) expect(statuslineCommand()).not.toContain('\\');
  });

  it('installs the compiled command, and re-installing replaces the old Node one', () => {
    tempHome();
    const cfg = tempDir('claude-cfg-');
    process.env.CLAUDE_CONFIG_DIR = cfg;
    install({ scope: 'user', statusline: true });
    setCompiledForTests(true);
    install({ scope: 'user', statusline: true });
    const s = JSON.parse(fs.readFileSync(path.join(cfg, 'settings.json'), 'utf8'));
    expect(hookStatus(s).missing).toEqual([]);
    expect(s.hooks.Stop).toHaveLength(1);
    expect(s.hooks.Stop[0].hooks[0]).toMatchObject({ type: 'command', ...hookExec() });
    expect(s.statusLine.command).toBe(statuslineCommand());
  });

  it('the hook as written runs with no shell, and the status line runs in this platform’s shells', () => {
    const home = tempHome();
    const e = hookExec();
    const payload = JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'exec', cwd: home, prompt: 'hi' });
    const r = spawnSync(e.command, e.args, { input: payload, env: { ...process.env, COWAIT_HOME: home }, encoding: 'utf8', timeout: 20000 });
    expect(r.status).toBe(0);
    expect(readEvents(home).some((ev) => ev.sid === 'exec')).toBe(true);
    // PowerShell is what Claude Code uses on Windows without Git Bash: a quoted program path was a parse error there.
    const shells: [string, string[]][] = win ? [['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command']]] : [['sh', ['-c']]];
    for (const [sh, pre] of shells) {
      const out = spawnSync(sh, [...pre, statuslineCommand()], { input: '{}', env: { ...process.env, COWAIT_HOME: home }, encoding: 'utf8', timeout: 30000 });
      expect(out.status, `${sh}: ${out.stderr}`).toBe(0);
      expect(out.stdout).toMatch(/⚡/);
    }
  }, 60000);
});

describe('cowait hook (subcommand of the CLI bundle)', () => {
  const cliJs = path.resolve(__dirname, '../dist/cli.js');
  let home: string;
  beforeEach(() => {
    home = tempHome();
  });
  const run = (args: string[], payload: object | string) =>
    spawnSync(process.execPath, [cliJs, ...args], {
      input: typeof payload === 'string' ? payload : JSON.stringify(payload),
      env: { ...process.env, COWAIT_HOME: home },
      encoding: 'utf8',
    });

  it('logs the event, relays notes and exits 0, like dist/hook.js', () => {
    addNote({ id: 'c1', t: 5, text: 'mind the edge case' });
    const r = run(['hook', HOOK_MARK], { session_id: 's', cwd: '/p', hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: {}, tool_response: {} });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).hookSpecificOutput.additionalContext).toContain('mind the edge case');
    expect(readEvents(home).map((e) => e.k)).toEqual(['tool', 'delivered']);
  });

  it('exits 0 on garbage', () => {
    const r = run(['hook', HOOK_MARK], 'not json');
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
  });

  it('never starts a hook run from other commands (the CLI bundle contains the hook module)', () => {
    const r = run(['--version'], { session_id: 's', cwd: '/p', hook_event_name: 'UserPromptSubmit' });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(pkg.version); // baked in at build time
    expect(readEvents(home)).toHaveLength(0);
  });
});

describe('cowait split', () => {
  const cmd = ['/opt/cowait/bin/cowait'];
  const cwd = '/home/me/my project';

  it('leaves out what Claude Code sets in the shells it runs commands in', () => {
    // Claude ran `cowait split` (or the user typed `! cowait split`): Windows Terminal hands the new pane this environment.
    // With NO_COLOR, Friday Ship drew no portraits (seen in a real Windows Terminal); the session markers would make the
    // panel's own `claude -p` (AI decks) look like part of that session.
    const shell = {
      PATH: '/bin',
      WT_SESSION: 'w',
      NO_COLOR: '1',
      CLAUDECODE: '1',
      CLAUDE_PID: '42',
      CLAUDE_CODE_SESSION_ID: 's',
      CLAUDE_CODE_SESSION_ATTENDED: '1',
      CLAUDE_CODE_CHILD_SESSION: '1',
      CLAUDE_CODE_CHILD_NOTES_DIR: '/n',
      CLAUDE_CODE_USE_BEDROCK: '1', // the user's own setting, which AI decks still need
      ANTHROPIC_API_KEY: 'k',
    };
    expect(panelEnv(shell)).toEqual({ PATH: '/bin', WT_SESSION: 'w', CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_API_KEY: 'k' });
    expect(shell.NO_COLOR).toBe('1'); // a copy: cowait's own process keeps its environment
  });

  it('drops what Codex, Gemini CLI and Qwen Code set in the shells they open', () => {
    // Recorded from codex-cli 0.179.0. A pager or locale of the user's own stays.
    const codex = { PATH: '/bin', CODEX_CI: '1', CODEX_THREAD_ID: 'x', NO_COLOR: '1', TERM: 'dumb', COLORTERM: '', PAGER: 'cat', GIT_PAGER: 'delta', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', TMUX: 't' };
    expect(panelEnv(codex)).toEqual({ PATH: '/bin', GIT_PAGER: 'delta', TMUX: 't' });
    expect(panelEnv({ PATH: '/bin', GEMINI_CLI: '1', NO_COLOR: '1', TERM: 'xterm-256color' })).toEqual({ PATH: '/bin', TERM: 'xterm-256color' });
  });

  it("keeps NO_COLOR from the user's own shell", () => {
    const env = { PATH: '/bin', NO_COLOR: '1', WT_SESSION: 'w' };
    expect(panelEnv(env)).toEqual(env);
  });

  it('finds no terminal it can split', () => {
    expect(splitPlan(cmd, cwd, {})).toBeNull();
    expect(splitPlan(cmd, cwd, { TERM_PROGRAM: 'Apple_Terminal' })).toBeNull();
  });

  it('opens Windows Terminal detached with the command as separate arguments', () => {
    const p = splitPlan(['C:\\node.exe', 'G:\\Co wait\\dist\\cli.js'], 'G:\\proj', { WT_SESSION: 'x' })!;
    expect(p).toEqual({ via: 'windows-terminal', bin: 'wt.exe', args: ['-w', '0', 'sp', '-V', '-s', '0.4', '-d', 'G:\\proj', 'C:\\node.exe', 'G:\\Co wait\\dist\\cli.js'], detached: true });
    // wt starts its next command at a ; even inside an argument.
    expect(splitPlan(['C:\\node.exe'], 'G:\\a;b', { WT_SESSION: 'x' })!.args.slice(-2)).toEqual(['G:\\a\\;b', 'C:\\node.exe']);
  });

  it('gives tmux the command as separate arguments, so the user’s shell never reads it', () => {
    const tmux = { TMUX: '/tmp/tmux-1/default,1,0' };
    const p = splitPlan(['/usr/bin/node', "/it's here/dist/cli.js"], cwd, tmux, { tmuxVersion: 'tmux 3.4' })!;
    expect(p.bin).toBe('tmux');
    expect(p.args).toEqual(['split-window', '-h', '-l', '40%', '-c', cwd, '/usr/bin/node', "/it's here/dist/cli.js"]);
    // One argument alone goes through the default shell: env makes it two.
    expect(splitPlan(['/opt/my tools/cowait'], cwd, tmux, { tmuxVersion: 'tmux 3.4' })!.args.slice(-2)).toEqual(['/usr/bin/env', '/opt/my tools/cowait']);
  });

  it('sizes the tmux split with -p on tmux before 3.1, which rejects a percentage in -l', () => {
    // tmux 3.0a (Ubuntu 20.04), 2.8 (Debian 10), 2.7 (RHEL 8): `-l 40%` fails with "create pane failed: -l invalid".
    const tmux = { TMUX: '/tmp/tmux-1/default,1,0' };
    for (const v of ['tmux 3.0a', 'tmux 2.8', 'tmux 2.7', 'tmux 1.8'])
      expect(splitPlan(cmd, cwd, tmux, { tmuxVersion: v })!.args.slice(1, 4), v).toEqual(['-h', '-p', '40']);
    for (const v of ['tmux 3.1', 'tmux 3.1c', 'tmux 3.5a', 'tmux next-3.6', 'tmux 10.0'])
      expect(splitPlan(cmd, cwd, tmux, { tmuxVersion: v })!.args.slice(1, 4), v).toEqual(['-h', '-l', '40%']);
    // `tmux -V` failed or said something odd: -p, which every tmux still accepts.
    for (const v of [undefined, '', 'tmux master'])
      expect(splitPlan(cmd, cwd, tmux, { tmuxVersion: v })!.args.slice(1, 4), String(v)).toEqual(['-h', '-p', '40']);
  });

  it('gives the panel at least 40 columns when the window has room for both', () => {
    const tmux = { TMUX: '1' };
    // 120 columns: 40% is 48, plenty.
    expect(splitPercent(120)).toBe(40);
    expect(splitPlan(cmd, cwd, tmux, { tmuxVersion: 'tmux 3.4', cols: 120 })!.args.slice(2, 4)).toEqual(['-l', '40%']);
    // 90 columns: 40% would be 36, too narrow for the panel; 46% leaves Claude Code 48.
    expect(splitPercent(90)).toBe(46);
    expect(Math.floor((90 * splitPercent(90)) / 100)).toBeGreaterThanOrEqual(PANEL_MIN_COLS);
    expect(splitPlan(cmd, cwd, tmux, { tmuxVersion: 'tmux 3.4', cols: 90 })!.args.slice(2, 4)).toEqual(['-l', '46%']);
    expect(splitPlan(cmd, cwd, tmux, { tmuxVersion: 'tmux 3.0a', cols: 90 })!.args.slice(2, 4)).toEqual(['-p', '46']);
    expect(splitPlan(cmd, cwd, { WEZTERM_PANE: '3' }, { cols: 90 })!.args).toContain('46');
    expect(splitPlan(cmd, cwd, { KITTY_WINDOW_ID: '1' }, { cols: 90 })!.args).toContain('--bias=46');
    expect(splitPlan(['C:\\node.exe'], 'G:\\proj', { WT_SESSION: 'x' }, { cols: 90 })!.args.slice(4, 6)).toEqual(['-s', '0.46']);
    // 80 columns has no room for two 40-column panes: keep 40% (the panel then asks to be widened).
    expect(splitPercent(80)).toBe(40);
    // Width unknown (output not a terminal): 40%.
    expect(splitPercent(undefined)).toBe(40);
    for (let cols = 82; cols <= 200; cols++) {
      const p = splitPercent(cols);
      expect(Math.floor((cols * p) / 100), `${cols}`).toBeGreaterThanOrEqual(PANEL_MIN_COLS);
      expect(cols - Math.ceil((cols * p) / 100) - 1, `${cols}`).toBeGreaterThanOrEqual(PANEL_MIN_COLS - 1);
    }
  });

  it('passes argv straight through for zellij, WezTerm and kitty', () => {
    expect(splitPlan(cmd, cwd, { ZELLIJ: '0' })).toMatchObject({ bin: 'zellij', args: ['run', '--direction', 'right', '--close-on-exit', '--name', 'cowait', '--cwd', cwd, '--', ...cmd] });
    expect(splitPlan(cmd, cwd, { WEZTERM_PANE: '3' })).toMatchObject({ bin: 'wezterm', args: ['cli', 'split-pane', '--right', '--percent', '40', '--cwd', cwd, '--', ...cmd] });
    expect(splitPlan(cmd, cwd, { KITTY_WINDOW_ID: '1' })).toMatchObject({ bin: 'kitty', args: ['@', 'launch', '--location=vsplit', '--bias=40', `--cwd=${cwd}`, ...cmd] });
  });

  it('types one line into iTerm2 that every shell reads the same way', () => {
    const p = splitPlan(cmd, cwd, { TERM_PROGRAM: 'iTerm.app' })!;
    expect(p.bin).toBe('osascript');
    expect(p.args[p.args.length - 1]).toBe(typedLine(cwd, cmd));
    expect(p.args.filter((a) => a !== '-e').slice(0, -1).join('\n')).toMatch(/^on run argv[\s\S]*split vertically[\s\S]*write text \(item 1 of argv\)[\s\S]*end run$/);
    expect(typedLine('/Users/me/my project', ['/usr/local/bin/node', '/x/cli.js'])).toBe(`/bin/sh -c 'cd "/Users/me/my project" && exec /usr/local/bin/node /x/cli.js'; exit`);
    // No quote or loose backslash inside the one single-quoted word: that is where shells differ.
    expect(typedLine("/it's here", ['/x'])).toBe(`/bin/sh -c 'cd "$(printf %b "/it\\0047s here")" && exec /x'; exit`);
  });

  it('scripts Ghostty on macOS, where it can be, and says how to split it by hand elsewhere', () => {
    const p = splitPlan(['/usr/bin/node', "/it's here/cli.js"], cwd, { TERM_PROGRAM: 'ghostty' }, {}, 'darwin')!;
    expect(p).toMatchObject({ via: 'ghostty', bin: 'osascript' });
    expect(p.args.slice(-2)).toEqual([cwd, `/usr/bin/node '/it'\\''s here/cli.js'`]);
    expect(p.args.join('\n')).toContain('direction right with configuration cfg');
    expect(splitPlan(cmd, cwd, { TERM_PROGRAM: 'ghostty' }, {}, 'linux')).toBeNull();
    expect(manualSplit({ TERM_PROGRAM: 'ghostty' }, 'linux', false)).toContain('Ctrl+Shift+O');
    expect(manualSplit({ KONSOLE_VERSION: '240800' }, 'linux', false)).toContain('Konsole');
    expect(manualSplit({ ALACRITTY_WINDOW_ID: '1' }, 'linux', false)).toContain('tmux');
  });

  it.skipIf(process.platform === 'win32')('starts in the folder with the arguments intact, whatever is in them', () => {
    const dir = path.join(tempDir('split-line-'), `it's "a" $HOME \`dir\` 项目`);
    fs.mkdirSync(dir);
    const r = spawnSync('/bin/sh', ['-c', typedLine(dir, [process.execPath, '-e', 'console.log(process.cwd())'])], { encoding: 'utf8' });
    expect(r.stdout.trim()).toBe(fs.realpathSync(dir));
  });

  it('prefers a multiplexer over the terminal it runs in', () => {
    expect(splitPlan(cmd, cwd, { TMUX: '1', WEZTERM_PANE: '1', WT_SESSION: '1' })!.via).toBe('tmux');
    expect(splitPlan(cmd, cwd, { ZELLIJ: '0', KITTY_WINDOW_ID: '1' })!.via).toBe('zellij');
  });

  it('never hands Windows Terminal Linux paths from inside WSL, nor splits another window from an IDE terminal', () => {
    // Windows Terminal passes WT_SESSION into WSL; wt.exe can neither start /usr/bin/node nor cd into /home/...
    const wsl = { WT_SESSION: 'x', WSL_DISTRO_NAME: 'Ubuntu' };
    expect(splitPlan(['/usr/bin/node', '/usr/lib/node_modules/cowait-cli/dist/cli.js'], '/home/dev/shop-api', wsl, { wsl: true })).toBeNull();
    // A multiplexer inside WSL is fine: it is a Linux program.
    expect(splitPlan(cmd, cwd, { ...wsl, TMUX: '1' }, { wsl: true })!.via).toBe('tmux');
    // VS Code or JetBrains started from a Windows Terminal tab inherit WT_SESSION: `wt -w 0` would split some other window.
    expect(splitPlan(cmd, cwd, { WT_SESSION: 'x', TERM_PROGRAM: 'vscode' })).toBeNull();
    expect(splitPlan(cmd, cwd, { WT_SESSION: 'x', TERMINAL_EMULATOR: 'JetBrains-JediTerm' })).toBeNull();
  });

  it('recognises WSL by its variable or its kernel', () => {
    expect(isWsl({ WSL_DISTRO_NAME: 'Ubuntu' }, 'linux', '')).toBe(true);
    expect(isWsl({}, 'linux', 'Linux version 6.6.87.2-microsoft-standard-WSL2 (root@...)')).toBe(true);
    expect(isWsl({}, 'linux', 'Linux version 4.4.0-19041-Microsoft (Microsoft@Microsoft.com)')).toBe(true);
    expect(isWsl({}, 'linux', 'Linux version 6.8.0-45-generic (buildd@lcy02-amd64-075)')).toBe(false);
    // A Windows program started from WSL is not in WSL: wt.exe understands its paths.
    expect(isWsl({ WSL_DISTRO_NAME: 'Ubuntu' }, 'win32', '')).toBe(false);
  });

  describe('the command', () => {
    const cliJs = path.resolve(__dirname, '../dist/cli.js');
    // Only the variables a test names decide which terminal split sees (PATH included: case-insensitive on Windows).
    const runSplit = (home: string, vars: Record<string, string>) => {
      fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ lang: 'en', updateCheck: false }));
      const env: NodeJS.ProcessEnv = { COWAIT_HOME: home, ...vars };
      for (const [k, v] of Object.entries(process.env))
        if (!/^(path|cowait_home|tmux|zellij|wezterm_pane|kitty_window_id|term_program|wt_session|wsl_distro_name|terminal_emulator)$/i.test(k)) env[k] = v;
      return spawnSync(process.execPath, [cliJs, 'split'], { cwd: home, env, encoding: 'utf8', timeout: 20000 });
    };

    it('says a panel is already open, instead of opening a pane that closes at once', () => {
      const home = tempHome();
      // The test runner is a live process that is not the CLI: exactly a panel open in another pane.
      fs.writeFileSync(path.join(home, 'panel.lock'), JSON.stringify({ pid: process.pid, t: Date.now() }));
      // tmux detected, but no launcher on PATH: if split tried to open a pane it would print "split failed".
      const r = runSplit(home, { TMUX: '/tmp/tmux-1/default,1,0', PATH: tempDir('cowait-nobin-') });
      expect(r.stdout).toContain(`PID ${process.pid}`);
      expect(r.stdout).not.toContain('✓');
      expect(r.stdout).not.toMatch(/split failed/); // the launcher was never tried
      expect(r.status).toBe(1);
    });

    it('reports a Windows Terminal it could not start, instead of claiming success', () => {
      const home = tempHome();
      const r = runSplit(home, { WT_SESSION: 'x', PATH: tempDir('cowait-nobin-') });
      expect(r.stdout).not.toContain('✓');
      // Windows looks wt.exe up in PATH first (never the current folder); elsewhere spawn reports ENOENT.
      expect(r.stdout).toMatch(/Windows Terminal split failed: .*(ENOENT|not on PATH)/);
      expect(r.status).toBe(1);
    });

    it.runIf(process.platform === 'linux')('inside WSL, says how to open the pane instead of starting wt.exe', () => {
      const home = tempHome();
      const r = runSplit(home, { WT_SESSION: 'x', WSL_DISTRO_NAME: 'Ubuntu', PATH: tempDir('cowait-nobin-') });
      expect(r.stdout).toMatch(/WSL/);
      expect(r.stdout).not.toMatch(/✓|split failed/);
    });

    it.skipIf(process.platform === 'win32')('asks tmux its version, and sizes the split so tmux 3.0 accepts it', () => {
      const home = tempHome();
      const bin = tempDir('cowait-bin-');
      const log = path.join(bin, 'args.txt');
      fs.writeFileSync(
        path.join(bin, 'tmux'),
        `#!/bin/sh\nif [ "$1" = "-V" ]; then echo "tmux 3.0a"; exit 0; fi\nprintf '%s\\n' "$@" > '${log}'\n`,
        { mode: 0o755 },
      );
      const r = runSplit(home, { TMUX: '/tmp/tmux-1/default,1,0', PATH: bin });
      expect(r.stdout).toContain('✓');
      expect(fs.readFileSync(log, 'utf8').split('\n').slice(0, 4)).toEqual(['split-window', '-h', '-p', '40']);
    });
  });

  it('shell-quotes only when needed', () => {
    expect(shQuote('/usr/bin/node')).toBe('/usr/bin/node');
    expect(shQuote('a b')).toBe("'a b'");
    expect(shQuote("it's")).toBe(`'it'\\''s'`);
    expect(shQuote('$HOME')).toBe("'$HOME'");
  });
});

describe('when cowait split cannot open the pane itself', () => {
  it("says how to split the terminal it runs in, by hand", () => {
    expect(manualSplit({ TERM_PROGRAM: 'vscode' }, 'win32', false)).toMatch(/VS Code's terminal: click Split Terminal .*Ctrl\+Shift\+5/);
    expect(manualSplit({ TERM_PROGRAM: 'vscode' }, 'darwin', false)).toContain('⌘\\');
    expect(manualSplit({ TERM_PROGRAM: 'vscode', CURSOR_TRACE_ID: 'x' }, 'linux', true)).toContain('Cursor 的终端');
    expect(manualSplit({ TERMINAL_EMULATOR: 'JetBrains-JediTerm' }, 'linux', false)).toContain('Split Right');
    expect(manualSplit({ TERM_PROGRAM: 'Apple_Terminal' }, 'darwin', false)).toContain('⌘N');
    expect(manualSplit({ TERM_PROGRAM: 'ghostty' }, 'darwin', false)).toContain('Ghostty');
    expect(manualSplit({}, 'win32', false)).toContain('Windows Terminal, cowait split opens the pane');
    expect(manualSplit({}, 'linux', false)).toContain('Open another pane and run: cowait');
  });

  it('every hint ends with the command to run', () => {
    for (const env of [{ TERM_PROGRAM: 'vscode' }, { TERMINAL_EMULATOR: 'JetBrains-JediTerm' }, { TERM_PROGRAM: 'WarpTerminal' }, {}])
      for (const zh of [true, false]) expect(manualSplit(env, 'linux', zh)).toMatch(/cowait/);
  });
});
