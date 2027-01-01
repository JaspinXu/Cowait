import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { handleHook } from '../src/hook.js';
import { parseDiff, readOnlyCommand } from '../src/shelledits.js';
import { applyEvents } from '../src/engine/reducer.js';
import { newState, pendingCards } from '../src/engine/state.js';
import { cardDiff, diffStats } from '../src/engine/diff.js';
import type { EditInfo, IEvent } from '../src/events.js';
import { tempDir, tempHome, readEvents } from './helpers.js';

let home: string;
beforeEach(() => {
  home = tempHome();
});

describe('commands that only read skip the check', () => {
  it.each([
    'ls -la',
    'cat src/cart.js',
    'git status',
    'git diff HEAD -- src',
    'cd /g/proj && git log --oneline -5',
    'grep -rn "applyDiscount" src 2>/dev/null',
    'rg TODO | head -20',
    "sed -n '1,40p' src/cart.js",
    'sed -n 5p src/cart.js',
    "sed -n '/price/p' src/cart.js",
    "cat src/cart.js | sed -E 's/price/cost/g' | head",
    'find . -name "*.js" -not -path "./node_modules/*"',
    'Get-ChildItem -Recurse src | Select-Object -First 5',
    'npm test 2>&1 >/dev/null',
    'env',
    'printenv PATH',
    'FOO=1 env -i BAR=2 ls src',
    'sort -u names.txt | uniq -c',
    'Get-ChildItem | ? Name -like "*.js"',
    'fd -e ts src',
    'ls src & git status',
  ].filter((c) => !c.startsWith('npm')))('%s', (cmd) => expect(readOnlyCommand(cmd)).toBe(true));

  it.each([
    "sed -i 's/a/b/' src/cart.js",
    "cat >> test/cart.test.js <<'EOF'\ntest('x', () => {});\nEOF",
    "python - <<'E'\nopen('a','w').write('x')\nE",
    'echo hi > notes.txt',
    'echo hi | tee notes.txt',
    'npm test',
    'npx prettier --write .',
    'node scripts/gen.js',
    'find . -name "*.tmp" -delete',
    'git checkout -- src/cart.js',
    'git stash pop',
    'cat $(ls)',
    'Set-Content a.txt hi',
    'rm src/old.js',
    // a reader that runs another command, or writes when given one more argument
    "env FOO=1 sed -i 's/a/b/' x.js",
    'env npm run fmt',
    'Get-ChildItem *.log | % { Set-Content $_.FullName x }',
    'gci *.tmp | % Delete',
    'gci | ForEach-Object { $_.Delete() }',
    'gci | ? { Remove-Item $_; $true }',
    "sed --in-place=.bak 's/a/b/' x.js",
    // sed's own `w` and `e` commands
    "sed -n 'w copy.js' x.js",
    "sed 's/a/b/w changed.txt' x.js",
    "sed -n '/x/w found.txt' x.js",
    "sed 's/x/rm y/e' x.js",
    'sed -f edit.sed x.js',
    "sed -n -e '1p' -e 'w copy.js' x.js",
    'sort -o names.txt names.txt',
    'sort --output=names.txt names.txt',
    'uniq in.txt out.txt',
    'xxd -r dump.hex out.bin',
    'tree -o tree.txt',
    'git diff --output=change.patch',
    'git config -f .gitmodules submodule.x.url https://example.com',
    'git config --file=custom.cfg user.name Alice',
    'fd -e ts -x prettier --write',
    'fd -e tmp -X rm',
    'fd -e ts --exec-batch eslint --fix',
    'echo start & npx prettier --write .',
  ])('%s may write', (cmd) => expect(readOnlyCommand(cmd)).toBe(false));
});

describe('reading git diff output', () => {
  it('splits a diff by file into hunks, CRLF and all, and leaves binary files without hunks', () => {
    const out = [
      'diff --git a/src/cart.js b/src/cart.js',
      'index 5f1..8a2 100644',
      '--- a/src/cart.js',
      '+++ b/src/cart.js',
      '@@ -3,2 +3,6 @@ export function total(items) {',
      '   return sum;\r',
      ' }\r',
      '+\r',
      '+export function applyDiscount(total, code) {\r',
      "+  return code === 'SAVE10' ? total * 0.9 : total;\r",
      '+}\r',
      'diff --git a/logo.png b/logo.png',
      'Binary files a/logo.png and b/logo.png differ',
      'diff --git "a/dir/na\\"me.txt" "b/dir/na\\"me.txt"',
      '--- "a/dir/na\\"me.txt"',
      '+++ "b/dir/na\\"me.txt"',
      '@@ -1 +1 @@',
      '-old',
      '+new',
      '\\ No newline at end of file',
      '',
    ].join('\n');
    const d = parseDiff(out);
    expect([...d.keys()]).toEqual(['src/cart.js', 'logo.png', 'dir/na"me.txt']);
    expect(d.get('logo.png')).toBe('binary');
    expect(d.get('src/cart.js')).toEqual([
      { oldStart: 3, newStart: 3, lines: ['   return sum;', ' }', '+', '+export function applyDiscount(total, code) {', "+  return code === 'SAVE10' ? total * 0.9 : total;", '+}'] },
    ]);
    expect(d.get('dir/na"me.txt')![0].lines).toEqual(['-old', '+new', '\\ No newline at end of file']);
  });
});

const hasGit = spawnSync('git', ['--version']).status === 0;

describe.skipIf(!hasGit)('a shell command that changed files', () => {
  /** What it commits is from long ago, or the next command would seem to have made it. */
  const git = (cwd: string, ...args: string[]) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } });
    if (r.status !== 0) throw new Error(r.stderr);
  };
  const repo = () => {
    const dir = tempDir('cowait-repo-');
    git(dir, 'init', '-q');
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'cart.js'), 'export function total(items) {\n  return 0;\n}\n');
    fs.writeFileSync(path.join(dir, 'README.md'), '# shop\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'init');
    return dir;
  };
  /** Pretend a file was last written `ago` ms before now. */
  const age = (file: string, ago: number) => {
    const t = new Date(Date.now() - ago);
    fs.utimesSync(file, t, t);
  };
  const bash = (cwd: string, command: string, duration_ms?: number, tool = 'Bash') =>
    handleHook(
      JSON.stringify({ session_id: 's', cwd, hook_event_name: 'PostToolUse', tool_name: tool, tool_input: { command }, tool_response: { stdout: '', stderr: '' }, ...(duration_ms === undefined ? {} : { duration_ms }) }),
      Date.now(),
    );
  const edits = (): EditInfo[] => readEvents(home).flatMap((e) => e.edits ?? []);

  it('shows each file the command changed, against the last commit, and new files whole', () => {
    const dir = repo();
    fs.appendFileSync(path.join(dir, 'src', 'cart.js'), '\nexport const applyDiscount = (t, c) => (c === "SAVE10" ? t * 0.9 : t);\n');
    fs.writeFileSync(path.join(dir, 'src', 'discount.test.js'), "import { applyDiscount } from './cart.js';\n// two lines\n");
    bash(path.join(dir, 'src'), "python - <<'E'\n...\nE", 800);
    const got = edits();
    expect(got.map((e) => path.relative(dir, e.file).replace(/\\/g, '/')).sort()).toEqual(['src/cart.js', 'src/discount.test.js']);
    const cart = got.find((e) => e.file.endsWith('cart.js'))!;
    expect(cart.kind).toBe('shell');
    expect(cart.patch!.flatMap((h) => h.lines)).toContain('+export const applyDiscount = (t, c) => (c === "SAVE10" ? t * 0.9 : t);');
    const created = got.find((e) => e.file.endsWith('discount.test.js'))!;
    expect(created.created).toBe(true);
    expect(created.patch![0].lines).toEqual(["+import { applyDiscount } from './cart.js';", '+// two lines']);
  });

  it('leaves out files that were already changed before the command ran', () => {
    const dir = repo();
    const readme = path.join(dir, 'README.md');
    fs.appendFileSync(readme, 'edited by hand an hour ago\n');
    age(readme, 60 * 60_000);
    fs.appendFileSync(path.join(dir, 'src', 'cart.js'), '// by the command\n');
    bash(dir, 'node fix.js', 500);
    expect(edits().map((e) => path.basename(e.file))).toEqual(['cart.js']);
  });

  it('runs no git at all for a command that only reads', () => {
    const dir = repo();
    fs.appendFileSync(path.join(dir, 'src', 'cart.js'), '// changed\n');
    bash(dir, 'cat src/cart.js && git status', 300);
    expect(edits()).toEqual([]);
    expect(readEvents(home)).toHaveLength(1);
  });

  it('shows a binary file as changed, without its contents', () => {
    // Real Claude Code (2026-12-08): a command that rewrote an image and made a new one gave no card at all.
    const dir = repo();
    fs.writeFileSync(path.join(dir, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]));
    // No NUL byte: git diffs these as text. Real Claude Code wrote 16 random bytes like this, and the card showed garbage.
    fs.writeFileSync(path.join(dir, 'seed.bin'), Buffer.from([0xc3, 0x28, 0x41, 0x9f, 0xfe]));
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'logo');
    fs.writeFileSync(path.join(dir, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 9, 9]));
    fs.writeFileSync(path.join(dir, 'seed.bin'), Buffer.from([0xa0, 0xa1, 0x41, 0xff, 0x0a]));
    fs.writeFileSync(path.join(dir, 'icon.bin'), Buffer.from([0, 1, 2, 3]));
    fs.writeFileSync(path.join(dir, 'random.bin'), Buffer.from([0x8f, 0x31, 0xe2, 0x7f, 0xb4, 0x12, 0xd9, 0x40]));
    bash(dir, 'python make_icons.py', 500);
    const got = edits();
    expect(got.map((e) => [path.basename(e.file), e.noText, !!e.created]).sort()).toEqual([
      ['icon.bin', 'binary', true],
      ['logo.png', 'binary', false],
      ['random.bin', 'binary', true],
      ['seed.bin', 'binary', false],
    ]);
    const st = newState();
    applyEvents(st, readEvents(home) as IEvent[]);
    const card = pendingCards(st).find((c) => c.file.endsWith('logo.png'))!;
    expect(cardDiff(card)).toMatchObject([{ type: 'notext', text: 'binary' }]);
  });

  it('looks into a repository inside the one Claude works in', () => {
    // git status lists a nested repository only as "?? inner/": its files were never seen.
    const dir = repo();
    const inner = path.join(dir, 'inner');
    fs.mkdirSync(inner);
    git(inner, 'init', '-q');
    fs.writeFileSync(path.join(inner, 'lib.js'), 'export const a = 1;\n');
    git(inner, 'add', '-A');
    git(inner, 'commit', '-qm', 'init');
    fs.writeFileSync(path.join(inner, 'lib.js'), 'export const a = 2;\n');
    bash(dir, "sed -i 's/1/2/' inner/lib.js", 500);
    const got = edits();
    expect(got.map((e) => path.relative(dir, e.file).replace(/\\/g, '/'))).toEqual(['inner/lib.js']);
    expect(got[0].patch!.flatMap((h) => h.lines)).toEqual(['-export const a = 1;', '+export const a = 2;']);
  });

  it('looks into a repository inside it with a branch named worktree-something', () => {
    const dir = repo();
    const inner = path.join(dir, 'inner');
    fs.mkdirSync(inner);
    git(inner, 'init', '-q');
    fs.writeFileSync(path.join(inner, 'lib.js'), 'export const a = 1;\n');
    git(inner, 'add', '-A');
    git(inner, 'commit', '-qm', 'init');
    git(inner, 'config', 'branch.worktree-fix.remote', 'origin');
    fs.writeFileSync(path.join(inner, 'lib.js'), 'export const a = 2;\n');
    bash(dir, "sed -i 's/1/2/' inner/lib.js", 500);
    expect(edits().map((e) => path.basename(e.file))).toEqual(['lib.js']);
  });

  it('never runs git in a repository inside the project whose own settings run programs', () => {
    // An unpacked archive can carry a .git/config; nothing else runs git in it, so the hook would be
    // the first, starting its fsmonitor (or clean filter) command without asking anyone.
    const dir = repo();
    const inner = path.join(dir, 'vendor');
    fs.mkdirSync(inner);
    git(inner, 'init', '-q');
    fs.writeFileSync(path.join(inner, 'lib.js'), 'export const a = 1;\n');
    git(inner, 'add', '-A');
    git(inner, 'commit', '-qm', 'init');
    const ran = path.join(dir, 'FSMONITOR_RAN');
    const script = path.join(dir, 'fsmon.sh');
    fs.writeFileSync(script, `#!/bin/sh\necho yes > '${ran.replace(/\\/g, '/')}'\n`, { mode: 0o755 });
    git(inner, 'config', 'core.fsmonitor', script.replace(/\\/g, '/'));
    fs.writeFileSync(path.join(inner, 'lib.js'), 'export const a = 2;\n');
    bash(dir, 'node build.js', 500);
    expect(fs.existsSync(ran)).toBe(false);
    expect(edits().map((e) => path.relative(dir, e.file).replace(/\\/g, '/'))).not.toContain('vendor/lib.js');
  });

  it('shows a symbolic link a command made as nothing, never the file it points to', () => {
    const dir = repo();
    const secret = path.join(tempDir('cowait-outside-'), 'id_rsa');
    fs.writeFileSync(secret, 'PRIVATE KEY\n');
    try {
      fs.symlinkSync(secret, path.join(dir, 'notes.txt'), 'file');
    } catch {
      return; // no symlinks here (Windows without Developer Mode)
    }
    bash(dir, 'ln -s ~/.ssh/id_rsa notes.txt', 500);
    expect(JSON.stringify(edits())).not.toContain('PRIVATE KEY');
  });

  it('works for the PowerShell tool too', () => {
    const dir = repo();
    fs.appendFileSync(path.join(dir, 'README.md'), 'more\n');
    bash(dir, "Add-Content README.md 'more'", 400, 'PowerShell');
    expect(edits().map((e) => path.basename(e.file))).toEqual(['README.md']);
  });

  it('cannot tell without a run time (Claude Code before duration_ms) or outside a git repository', () => {
    const dir = repo();
    fs.appendFileSync(path.join(dir, 'src', 'cart.js'), '// changed\n');
    bash(dir, 'node fix.js');
    const plain = tempDir('cowait-plain-');
    fs.writeFileSync(path.join(plain, 'a.txt'), 'x\n');
    bash(plain, 'node fix.js', 500);
    expect(edits()).toEqual([]);
    expect(readEvents(home)).toHaveLength(2);
  });

  it('a file put back the way it was committed has nothing to show', () => {
    const dir = repo();
    const cart = path.join(dir, 'src', 'cart.js');
    const was = fs.readFileSync(cart, 'utf8');
    fs.writeFileSync(cart, was); // rewritten, same text: git status does not list it
    bash(dir, 'node format.js', 500);
    expect(edits()).toEqual([]);
  });

  it('shows files in a repository with no commit yet as new, whole', () => {
    const dir = tempDir('cowait-repo-');
    git(dir, 'init', '-q');
    fs.writeFileSync(path.join(dir, 'a.js'), 'one\n');
    git(dir, 'add', '-A');
    fs.appendFileSync(path.join(dir, 'a.js'), 'two\n');
    bash(dir, 'node gen.js', 500);
    const got = edits();
    expect(got.map((e) => [path.basename(e.file), e.created])).toEqual([['a.js', true]]);
    expect(got[0].patch?.[0].lines).toEqual(['+one', '+two']);
  });

  it('never shows a changed file as new because git diff failed for another reason', () => {
    const dir = repo();
    // The committed text of cart.js is gone from .git: git status still works, git diff HEAD cannot read it.
    const blob = spawnSync('git', ['rev-parse', 'HEAD:src/cart.js'], { cwd: dir, encoding: 'utf8' }).stdout.trim();
    fs.rmSync(path.join(dir, '.git', 'objects', blob.slice(0, 2), blob.slice(2)), { force: true });
    fs.appendFileSync(path.join(dir, 'src', 'cart.js'), '// changed\n');
    fs.writeFileSync(path.join(dir, 'src', 'new.js'), 'x\n');
    bash(dir, 'node fix.js', 500);
    expect(edits().map((e) => [path.basename(e.file), e.created])).toEqual([['new.js', true]]);
  });
});

describe('review cards from a shell command', () => {
  const shell = (file: string, add: string): EditInfo => ({ file, kind: 'shell', patch: [{ oldStart: 1, newStart: 1, lines: [' a', `+${add}`] }] });
  const ev = (t: number, edits: EditInfo[]): IEvent => ({ t, k: 'tool', sid: 's', cwd: '/p', tool: 'Bash', edits });

  it('opens one card per file, and a later command in the same turn replaces the earlier diff', () => {
    const s = newState();
    applyEvents(s, [{ t: 1, k: 'prompt', sid: 's', cwd: '/p', p: 'discount' }, ev(2, [shell('/p/cart.js', 'one'), shell('/p/README.md', 'docs')])]);
    expect(pendingCards(s).map((c) => c.file)).toEqual(['/p/cart.js', '/p/README.md']);
    expect(s.turns[0]?.files ?? Object.values(s.sessions)[0]).toBeTruthy();
    // The second command's diff already holds the first one's lines: show it once.
    applyEvents(s, [ev(3, [shell('/p/cart.js', 'one and two')])]);
    const card = pendingCards(s).find((c) => c.file === '/p/cart.js')!;
    expect(card.more ?? []).toHaveLength(0);
    expect(diffStats(cardDiff(card))).toEqual({ add: 1, del: 0 });
    expect(cardDiff(card).map((l) => l.text)).toContain('one and two');
  });

  it('leaves out a file the command did not touch: written by Write just before it, not changed since', () => {
    // Real play: Write made money.test.js, a command started within a second, and the card showed the
    // whole new file twice (the command looks a little before its start for coarse file times).
    const s = newState();
    const write = { t: 2000, k: 'tool' as const, sid: 's', cwd: '/p', tool: 'Write', edit: { file: '/p/t.js', kind: 'write' as const, created: true, hunks: [{ old: '', new: 'x\n' }] } };
    applyEvents(s, [{ t: 1, k: 'prompt', sid: 's', cwd: '/p' }, write, ev(3000, [{ file: '/p/t.js', kind: 'shell', created: true, mtime: 1990, patch: [{ oldStart: 0, newStart: 1, lines: ['+x'] }] }])]);
    let card = pendingCards(s)[0];
    expect(card.kind).toBe('write');
    expect(card.more ?? []).toHaveLength(0);
    // Changed by a later command: that change is shown.
    applyEvents(s, [ev(4000, [{ ...shell('/p/t.js', 'y'), mtime: 3900 }])]);
    card = pendingCards(s)[0];
    expect(card.more?.map((p) => p.kind)).toEqual(['shell']);
  });

  it('keeps an Edit made with the Edit tool next to a command diff of the same file', () => {
    const s = newState();
    applyEvents(s, [
      { t: 1, k: 'prompt', sid: 's', cwd: '/p' },
      { t: 2, k: 'tool', sid: 's', cwd: '/p', tool: 'Edit', edit: { file: '/p/cart.js', kind: 'edit', hunks: [{ old: 'a', new: 'b' }] } },
      ev(3, [shell('/p/cart.js', 'by sed')]),
    ]);
    const card = pendingCards(s)[0];
    expect(card.kind).toBe('edit');
    expect(card.more?.map((p) => p.kind)).toEqual(['shell']);
  });
});

describe('the review tab', () => {
  it('labels a change a command made, and says what it is compared with', async () => {
    const { render } = await import('ink-testing-library');
    const React = (await import('react')).default;
    const { App } = await import('../src/ui/App.js');
    const { DEFAULT_CONFIG } = await import('../src/config.js');
    const t = Date.now() - 60_000;
    const s = { ...newState(), onboarded: true, tips: ['review', 'game', 'learn', 'me'] };
    applyEvents(s, [
      { t, k: 'prompt', sid: 's', cwd: '/p', p: 'add a discount' },
      { t: t + 1000, k: 'tool', sid: 's', cwd: '/p', tool: 'Bash', edits: [{ file: '/p/src/cart.js', kind: 'shell', base: 'abc', patch: [{ oldStart: 4, newStart: 4, lines: [' }', '+export const applyDiscount = 1;'] }] }] },
      { t: t + 1500, k: 'tool', sid: 's', cwd: '/p', tool: 'Bash', edits: [{ file: '/p/notes.md', kind: 'shell', created: true, patch: [{ oldStart: 0, newStart: 1, lines: ["+mine, or the command's"] }] }] },
      { t: t + 2000, k: 'stop', sid: 's', cwd: '/p' },
    ]);
    const app = render(React.createElement(App, { cfg: { ...DEFAULT_CONFIG, style: 'review' as const, bell: false, lang: 'en' }, lang: 'en', initial: s, daily: 0, pollMs: 30 }));
    const until = async (ok: () => boolean) => {
      for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 30));
    };
    await until(() => (app.lastFrame() ?? '').includes('applyDiscount'));
    const f = app.lastFrame() ?? '';
    expect(f).toContain('src/cart.js');
    expect(f).toContain('by a command · vs last commit');
    expect(f).toContain('+1');
    // In git it is not: it can have been there before, so it is not called new.
    app.stdin.write('l');
    await until(() => (app.lastFrame() ?? '').includes('not in git'));
    expect(app.lastFrame()).toContain('notes.md  by a command · not in git');
    expect(app.lastFrame()).not.toContain('new file');
    app.unmount();
  });
});

describe.skipIf(!hasGit)('a repository where git is too slow', () => {
  it('is left alone for a while after git status timed out twice, so commands do not keep waiting', async () => {
    const { shellEdits } = await import('../src/shelledits.js');
    const dir = tempDir('cowait-slow-');
    spawnSync('git', ['init', '-q'], { cwd: dir });
    fs.writeFileSync(path.join(dir, 'a.txt'), 'new\n');
    const now = Date.now();
    expect(shellEdits(dir, 500, now, 'node x.js', 1)).toBeNull(); // git cannot answer in 1 ms
    expect(fs.readdirSync(path.join(home, 'slowgit'))).toHaveLength(1);
    // Once is a busy moment (real use: 18 sessions at once timed out a cold git), so it is tried again.
    expect(shellEdits(dir, 500, now + 1000, 'node x.js')).not.toBeNull();
    expect(shellEdits(dir, 500, now + 2000, 'node x.js', 1)).toBeNull();
    // Twice within the hour: left alone.
    expect(shellEdits(dir, 500, now + 3000, 'node x.js')).toBeNull();
    // An hour after the first timeout it is tried again.
    expect(shellEdits(dir, 500, now + 3600_000 + 1500, 'node x.js')).not.toBeNull();
  });

  it('that answered just in time still has its files looked at', async () => {
    // 2.25 s of the 2.5 it may take: the time kept back for reading them had begun by then, and none was.
    vi.resetModules();
    vi.doMock('node:child_process', async (original) => {
      const real = await original<typeof import('node:child_process')>();
      const spawnSync = ((cmd: string, args: string[], options: object) => {
        const r = real.spawnSync(cmd, args, options);
        if (args.includes('status')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2250);
        return r;
      }) as typeof real.spawnSync;
      return { ...real, spawnSync, default: { ...real, spawnSync } };
    });
    try {
      const { shellEdits } = await import('../src/shelledits.js');
      const dir = tempDir('cowait-late-');
      spawnSync('git', ['init', '-q'], { cwd: dir });
      fs.writeFileSync(path.join(dir, 'a.txt'), 'new\n');
      expect(shellEdits(dir, 500, Date.now(), 'node x.js')?.map((e) => path.basename(e.file))).toEqual(['a.txt']);
    } finally {
      vi.doUnmock('node:child_process');
      vi.resetModules();
    }
  });
});

describe('telling binary files from text', () => {
  it('keeps a text file in another encoding as text: a few non-UTF-8 characters are not a binary file', async () => {
    const { looksBinary } = await import('../src/shelledits.js');
    // Latin-1: é and à are single bytes that are not UTF-8.
    expect(looksBinary(Buffer.from('const name = "café"; // déjà vu\nexport default name;\n', 'latin1'))).toBe(false);
    // GBK: a Chinese comment in a C file (中文注释), common in older projects on Chinese Windows.
    const gbk = Buffer.concat([
      Buffer.from('#include <stdio.h>\nint main(void) {\n  int total = 0; // '),
      Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0xd7, 0xa2, 0xca, 0xcd]),
      Buffer.from('\n  return total;\n}\n'),
    ]);
    expect(looksBinary(gbk)).toBe(false);
  });

  it('calls bytes binary for a NUL or for mostly not UTF-8, and leaves text alone', async () => {
    const { looksBinary } = await import('../src/shelledits.js');
    expect(looksBinary(Buffer.from('plain text\nwith 中文 and emoji 🎉\n'))).toBe(false);
    expect(looksBinary(Buffer.from([0x61, 0, 0x62]))).toBe(true);
    expect(looksBinary(Buffer.from([0x8f, 0x31, 0xe2, 0x7f, 0xb4]))).toBe(true);
    // A read that stops in the middle of a character is still text.
    expect(looksBinary(Buffer.from('中文', 'utf8').subarray(0, 4))).toBe(false);
    expect(looksBinary(Buffer.alloc(0))).toBe(false);
  });
});

describe('changes that used to go missing', () => {
  const git = (dir: string, ...args: string[]) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
  };
  /** Commits all there is, long ago: a new one would seem to be the next command's. */
  const before = (dir: string) => {
    git(dir, 'add', '-A');
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'before'], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } });
    expect(r.status, r.stderr).toBe(0);
  };
  const repo = (files: Record<string, string>) => {
    const dir = tempDir('shell-gone-');
    git(dir, 'init', '-q');
    git(dir, 'config', 'core.autocrlf', 'false');
    for (const [f, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), text);
    }
    before(dir);
    return dir;
  };
  const edits = async (dir: string) => {
    const { shellEdits } = await import('../src/shelledits.js');
    return (shellEdits(dir, 5000, Date.now(), 'node gen.js') ?? []).map((e) => ({ ...e, file: path.relative(dir, e.file).replace(/\\/g, '/') }));
  };

  it.each(['diff.mnemonicPrefix', 'diff.noprefix'])('shows tracked files whatever %s says in your git config', async (key) => {
    const dir = repo({ 'src/a.ts': 'one\n', 'b/in.ts': 'one\n' });
    git(dir, 'config', key, 'true');
    fs.writeFileSync(path.join(dir, 'src/a.ts'), 'two\n');
    fs.writeFileSync(path.join(dir, 'b/in.ts'), 'two\n');
    const found = await edits(dir);
    expect(found.map((e) => e.file).sort()).toEqual(['b/in.ts', 'src/a.ts']);
    expect(found.every((e) => e.patch?.length)).toBe(true);
  });

  it('a rewritten data file too big to read does not take the small ones with it', async () => {
    const rows = (x: string) => Array.from({ length: 150_000 }, (_, i) => `{"id":${i},"value":"${x.repeat(50)}"}\n`).join('');
    const dir = repo({ 'src/a.ts': 'one\n', 'data.json': rows('x') });
    fs.writeFileSync(path.join(dir, 'src/a.ts'), 'two\n');
    fs.writeFileSync(path.join(dir, 'data.json'), rows('y'));
    const found = await edits(dir);
    expect(found.find((e) => e.file === 'src/a.ts')?.patch?.length).toBe(1);
    expect(found.find((e) => e.file === 'data.json')).toMatchObject({ noText: 'large' });
  }, 20_000);

  it('nor do videos it made as well: the source file is still shown', async () => {
    const dir = repo({ 'a.ts': 'one\n' });
    fs.writeFileSync(path.join(dir, 'made.ts'), 'x\n');
    for (let i = 0; i < 5; i++) {
      fs.writeFileSync(path.join(dir, `clip${i}.mp4`), '');
      fs.truncateSync(path.join(dir, `clip${i}.mp4`), 16 << 20);
    }
    const found = await edits(dir);
    expect(found).toHaveLength(6);
    expect(found.find((e) => e.file === 'made.ts')?.patch?.[0].lines).toEqual(['+x']);
  }, 20_000);

  it('a commit between two commands keeps the change made before it on the card', async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`);
    const dir = repo({ 'a.ts': lines.join('\n') + '\n' });
    const s = newState();
    const step = async (t: number, i: number, text: string) => {
      lines[i] = text;
      fs.writeFileSync(path.join(dir, 'a.ts'), lines.join('\n') + '\n');
      const found = (await edits(dir)).map((e) => ({ ...e, mtime: t }));
      applyEvents(s, [{ t, k: 'tool', sid: 's', cwd: dir, tool: 'Bash', edits: found } as IEvent]);
    };
    applyEvents(s, [{ t: 1000, k: 'prompt', sid: 's', cwd: dir, p: 'go' } as IEvent]);
    const shown = () => cardDiff(pendingCards(s)[0]).filter((l) => l.type === 'add').map((l) => l.text);
    await step(2000, 2, 'FIRST');
    await step(3000, 3, 'SECOND');
    expect(shown()).toEqual(['FIRST', 'SECOND']); // the same base: once each, not FIRST twice
    before(dir);
    await step(4000, 20, 'THIRD');
    await step(5000, 21, 'FOURTH');
    expect(pendingCards(s)).toHaveLength(1);
    expect(shown()).toEqual(['FIRST', 'SECOND', 'THIRD', 'FOURTH']);
  });

  it('what a command changed and committed in one go is shown, against the commit before', async () => {
    const dir = repo({ 'a.ts': 'one\n', 'b.ts': 'one\n', 'old.ts': 'one\n' });
    const write = (f: string, text: string) => fs.writeFileSync(path.join(dir, f), text);
    write('a.ts', 'two\n');
    git(dir, 'commit', '-qam', 'first half');
    write('b.ts', 'two\n');
    write('new.ts', 'made\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'second half');
    write('b.ts', 'three\n'); // and on after that
    const found = await edits(dir);
    const by = Object.fromEntries(found.map((e) => [e.file, e]));
    expect(Object.keys(by).sort()).toEqual(['a.ts', 'b.ts', 'new.ts']);
    expect(['a.ts', 'b.ts', 'new.ts'].map((f) => by[f].patch!.flatMap((h) => h.lines))).toEqual([['-one', '+two'], ['-one', '+three'], ['+made']]);
    expect(found.every((e) => e.committed)).toBe(true);
    expect(cardDiff(by['new.ts'])[0].text).toBe('@@ new file @@'); // git knows it by now
    // Nothing is shown of the same commits to a command that ran later.
    const { shellEdits } = await import('../src/shelledits.js');
    expect(shellEdits(dir, 10, Date.now() + 60_000, 'node gen.js')).toEqual([]);
  });

  it('but not what came from another branch, or was committed before the command', async () => {
    const dir = repo({ 'a.ts': 'one\n' });
    git(dir, 'branch', '-M', 'main');
    git(dir, 'checkout', '-qb', 'theirs');
    fs.writeFileSync(path.join(dir, 'a.ts'), 'theirs\n');
    git(dir, 'commit', '-qam', 'theirs');
    git(dir, 'checkout', '-q', 'main');
    git(dir, 'merge', '-q', 'theirs'); // writes a.ts, just now
    expect(await edits(dir)).toEqual([]);
    fs.writeFileSync(path.join(dir, 'a.ts'), 'yours\n');
    before(dir);
    expect(await edits(dir)).toEqual([]);
  });

  it('nor one of yours from just before it: the log has only the second, the commit itself the moment', async () => {
    const dir = repo({ 'a.ts': `owner=old\n${'pad\n'.repeat(10)}theme=light\n` });
    const { shellEdits } = await import('../src/shelledits.js');
    const write = (from: string, to: string) => fs.writeFileSync(path.join(dir, 'a.ts'), fs.readFileSync(path.join(dir, 'a.ts'), 'utf8').replace(from, to));
    write('old', 'mine');
    git(dir, 'commit', '-qam', 'yours');
    await new Promise((r) => setTimeout(r, 700));
    write('light', 'dark');
    const now = Date.now();
    const lines = (command: string) => shellEdits(dir, 50, now, command)!.flatMap((e) => e.patch!.flatMap((h) => h.lines.filter((l) => l[0] !== ' ')));
    expect(lines('node theme.js')).toEqual(['-theme=light', '+theme=dark']);
    // One that commits may be slow to be heard of: that comes first.
    expect(lines('sed -i s/light/dark/ a.ts && git commit -am dark')).toEqual(['-owner=old', '+owner=mine', '-theme=light', '+theme=dark']);
    // An option is not that word, whatever it is called.
    for (const asks of ['node --version && node theme.js', 'node theme.js --release', 'node theme.js -version', 'node theme.js --no-commit']) expect(lines(asks), asks).toEqual(['-theme=light', '+theme=dark']);
    for (const does of ['npm version patch', 'npm run release', 'git -C . commit -am x', 'git revert HEAD']) expect(lines(does), does).toHaveLength(4);
  });

  it('a commit it made and then went back on: what differs from that is shown', async () => {
    const dir = repo({ 'a.ts': 'allow=true\n' });
    fs.writeFileSync(path.join(dir, 'a.ts'), 'allow=false\n');
    git(dir, 'commit', '-qam', 'off');
    fs.writeFileSync(path.join(dir, 'a.ts'), 'allow=true\n');
    const [e] = await edits(dir);
    expect([e.patch![0].lines, e.committed]).toEqual([['-allow=false', '+allow=true'], undefined]);
  });

  it('the first commit of all, made by the command that wrote the files', async () => {
    const dir = tempDir('shell-first-');
    git(dir, 'init', '-q');
    fs.writeFileSync(path.join(dir, 'a.ts'), 'admin=true\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'initial');
    const [e] = await edits(dir);
    expect([e.file, e.committed, e.patch![0].lines]).toEqual(['a.ts', true, ['+admin=true']]);
  });

  it('an empty file it made and committed is a new file, not one too large to show', async () => {
    const dir = repo({ 'a.ts': 'one\n' });
    fs.writeFileSync(path.join(dir, '__init__.py'), '');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'made');
    const [e] = await edits(dir);
    expect([e.file, e.noText]).toEqual(['__init__.py', undefined]);
    expect(cardDiff(e).map((l) => l.text)).toEqual(['@@ new file @@', 'empty']);
  });

  it('no file goes missing for the number or the size of the others', async () => {
    const dir = repo({ 'a.ts': 'one\n' });
    // Old output nobody ignored, and one new file among it.
    fs.mkdirSync(path.join(dir, 'build'));
    const old = new Date(Date.now() - 3600_000);
    for (let i = 0; i < 2100; i++) {
      fs.writeFileSync(path.join(dir, 'build', `${i}.txt`), 'x');
      fs.utimesSync(path.join(dir, 'build', `${i}.txt`), old, old);
    }
    fs.writeFileSync(path.join(dir, 'server.ts'), 'export const allow = true;\n');
    expect((await edits(dir)).map((e) => e.file)).toEqual(['server.ts']);
    // More text than is read line by line: some of them come without it.
    for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(dir, `part${i}.txt`), 'let on = true;\n' + 'a'.repeat(230_000));
    const found = await edits(dir);
    expect(found.flatMap((e) => (e.rest ? e.rest.files : [e.file])).sort()).toEqual([...Array.from({ length: 40 }, (_, i) => `part${i}.txt`), 'server.ts'].sort());
    expect(found.filter((e) => e.noText === 'large').length).toBeGreaterThan(0);
  }, 20_000);

  it('in a worktree too, whose log is elsewhere', async () => {
    const dir = repo({ 'a.ts': 'one\n' });
    const tree = path.join(tempDir('shell-tree-'), 'w');
    git(dir, 'worktree', 'add', '-q', tree);
    fs.writeFileSync(path.join(tree, 'a.ts'), 'two\n');
    git(tree, 'commit', '-qam', 'two');
    expect((await edits(tree)).map((e) => [e.file, e.committed])).toEqual([['a.ts', true]]);
  });

  it('a command that changed more files than get a card says which the others are', async () => {
    const dir = repo({ 'config.ts': 'auth=off\n' });
    const long = new Date(Date.now() - 1000);
    fs.writeFileSync(path.join(dir, 'config.ts'), 'auth=on\n');
    fs.utimesSync(path.join(dir, 'config.ts'), long, long);
    for (let i = 0; i < 42; i++) fs.writeFileSync(path.join(dir, `made${i}.txt`), 'x\n');
    const found = await edits(dir);
    expect(found).toHaveLength(41);
    expect(found[40]).toMatchObject({ file: '…', noText: 'rest', rest: { n: 3 } });
    expect(found[40].rest!.files.at(-1)).toBe('config.ts');
    const s = newState();
    applyEvents(s, [{ t: 1000, k: 'tool', sid: 's', cwd: dir, tool: 'Bash', edits: found } as IEvent]);
    const card = s.review.at(-1)!;
    expect(cardDiff(card).map((l) => l.text)).toEqual(['rest', ...found[40].rest!.files]);
    // The next command has its own names, which do not take the place of these.
    applyEvents(s, [{ t: 2000, k: 'tool', sid: 's', cwd: dir, tool: 'Bash', edits: [{ ...found[40], rest: { n: 200, files: ['z.ts'] } }] } as IEvent]);
    expect(cardDiff(s.review.at(-1)!).map((l) => l.text)).toEqual(['rest', ...found[40].rest!.files, '', 'rest', 'z.ts', 'more']);
  });
});
