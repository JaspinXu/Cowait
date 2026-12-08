import { describe, it, expect, beforeEach } from 'vitest';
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
    'find . -name "*.js" -not -path "./node_modules/*"',
    'Get-ChildItem -Recurse src | Select-Object -First 5',
    'npm test 2>&1 >/dev/null',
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
    expect([...d.keys()]).toEqual(['src/cart.js', 'dir/na"me.txt']);
    expect(d.get('src/cart.js')).toEqual([
      { oldStart: 3, newStart: 3, lines: ['   return sum;', ' }', '+', '+export function applyDiscount(total, code) {', "+  return code === 'SAVE10' ? total * 0.9 : total;", '+}'] },
    ]);
    expect(d.get('dir/na"me.txt')![0].lines).toEqual(['-old', '+new', '\\ No newline at end of file']);
  });
});

const hasGit = spawnSync('git', ['--version']).status === 0;

describe.skipIf(!hasGit)('a shell command that changed files', () => {
  const git = (cwd: string, ...args: string[]) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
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
      { t: t + 1000, k: 'tool', sid: 's', cwd: '/p', tool: 'Bash', edits: [{ file: '/p/src/cart.js', kind: 'shell', patch: [{ oldStart: 4, newStart: 4, lines: [' }', '+export const applyDiscount = 1;'] }] }] },
      { t: t + 2000, k: 'stop', sid: 's', cwd: '/p' },
    ]);
    const app = render(React.createElement(App, { cfg: { ...DEFAULT_CONFIG, bell: false, lang: 'en' }, lang: 'en', initial: s, daily: 0, pollMs: 30 }));
    const until = async (ok: () => boolean) => {
      for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 30));
    };
    await until(() => (app.lastFrame() ?? '').includes('applyDiscount'));
    const f = app.lastFrame() ?? '';
    expect(f).toContain('src/cart.js');
    expect(f).toContain('by a command · vs last commit');
    expect(f).toContain('+1');
    app.unmount();
  });
});

describe.skipIf(!hasGit)('a repository where git is too slow', () => {
  it('is left alone for a while after git status timed out, so commands do not keep waiting', async () => {
    const { shellEdits } = await import('../src/shelledits.js');
    const dir = tempDir('cowait-slow-');
    spawnSync('git', ['init', '-q'], { cwd: dir });
    fs.writeFileSync(path.join(dir, 'a.txt'), 'new\n');
    expect(shellEdits(dir, 500, Date.now(), 'node x.js', 1)).toBeNull(); // git cannot answer in 1 ms
    expect(fs.readdirSync(path.join(home, 'slowgit'))).toHaveLength(1);
    expect(shellEdits(dir, 500, Date.now(), 'node x.js')).toBeNull();
    // A day later it is tried again.
    expect(shellEdits(dir, 500, Date.now() + 25 * 3600_000, 'node x.js')).not.toBeNull();
  });
});
