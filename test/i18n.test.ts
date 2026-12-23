import { describe, it, expect } from 'vitest';
import { afterEach } from 'vitest';
import { helpContent, saidOf, setAgents, t, type Key, type Lang } from '../src/i18n.js';
import { wrapText } from '../src/text.js';

const mouseRow = (lang: Lang, env: Record<string, string | undefined>) =>
  helpContent(lang, env)
    .sections.flatMap((s) => s.rows)
    .find(([label]) => label === (lang === 'zh' ? '鼠标' : 'Mouse'))![1];

describe('help: how to select text while the mouse is on', () => {
  it('names the key this terminal uses to get past mouse reporting', () => {
    for (const lang of ['en', 'zh'] as Lang[]) {
      expect(mouseRow(lang, { TERM_PROGRAM: 'iTerm.app' }), lang).toMatch(/Option/);
      expect(mouseRow(lang, { TERM_PROGRAM: 'Apple_Terminal' }), lang).toMatch(/Fn/);
      expect(mouseRow(lang, { WT_SESSION: 'x' }), lang).toMatch(/Shift/);
      expect(mouseRow(lang, {}), lang).toMatch(/Shift/);
      expect(mouseRow(lang, { TERM_PROGRAM: 'iTerm.app' }), lang).not.toMatch(/Shift/);
    }
  });
});

describe('texts name the agent they are about', () => {
  afterEach(() => setAgents('claude', ['claude']));

  it('says Claude until another one is heard from', () => {
    expect(t('en', 'st_busy')).toBe('Claude is working');
  });

  it('uses the only agent there is everywhere, with the right article', () => {
    setAgents('antigravity', ['antigravity']);
    expect(t('zh', 'st_busy')).toBe('Antigravity 工作中');
    expect(t('en', 'rv_untitled')).toBe('An Antigravity turn');
    expect(t('en', 'rc_turns', { n: 1, f: 1 })).toBe('Antigravity worked 1 turn and changed 1 file');
    expect(JSON.stringify(helpContent('en'))).not.toMatch(/Claude/);
  });

  it('with several, names the one in front of you and says AI for the totals', () => {
    setAgents('codex', ['claude', 'codex']);
    expect(t('en', 'rv_note')).toContain('Codex');
    expect(t('en', 'done', { t: '1m' }, 'gemini')).toContain('Gemini finished');
    expect(t('zh', 'rc_turns', { n: 3, f: 2 })).toBe('AI 干活 3 轮，改了 2 个文件');
  });

  it('leaves your own words alone, and the claude command that writes flashcards', () => {
    setAgents('codex', ['codex']);
    expect(t('en', 'rv_last', { title: 'rename Claude', n: 1, ago: '3m' })).toContain('"rename Claude"');
    expect(t('en', 'ai_try_cli')).toContain('Claude Code');
    expect(saidOf('A Claude turn', 'codex')).toBe('A Codex turn');
  });
});

describe('symbols that terminals draw wider than they say', () => {
  it('the "Claude finished" alert uses a check mark one cell wide', () => {
    // ✔ (U+2714) has an emoji form: Windows Terminal draws it two cells wide over the next letter.
    for (const lang of ['en', 'zh'] as Lang[]) {
      const s = t(lang, 'done', { t: '18s' });
      expect(s, lang).not.toContain('✔');
      expect(s.startsWith('✓ '), lang).toBe(true);
    }
  });
});

describe('English counts', () => {
  it('say "1 file", "1 turn", "1 line", "1 change" in the singular', () => {
    expect(t('en', 'rv_files', { n: 1 })).toBe('1 file');
    expect(t('en', 'rv_files', { n: 2 })).toBe('2 files');
    expect(t('en', 'rv_more', { n: 1 })).toBe('… 1 more line (↓)');
    expect(t('en', 'rv_more', { n: 3 })).toBe('… 3 more lines (↓)');
    expect(t('en', 'expired', { n: 1 })).toMatch(/^1 change left unreviewed .* was archived$/);
    expect(t('en', 'expired', { n: 4 })).toMatch(/^4 changes left unreviewed .* were archived$/);
    expect(t('en', 'rc_turns', { n: 1, f: 1 })).toBe('Claude worked 1 turn and changed 1 file');
    expect(t('en', 'rc_turns', { n: 3, f: 0 })).toBe('Claude worked 3 turns and changed 0 files');
    expect(t('en', 'me_week', { t: 1, p: '100%' })).toBe('This week: 1 Claude turn · 100% of changes read');
    expect(t('en', 'rv_last', { title: 'x', n: 1, ago: '3m' })).toBe('Last turn "x" · 1 file · 3m ago');
    expect(t('en', 'rv_last_running', { title: 'x', n: 1 })).toContain('1 file so far');
    expect(t('en', 'rc_notes', { f: 1, n: 1, l: 1 })).toBe('1 problem flagged · 1 note · 1 flashcard');
    expect(t('en', 'pz_steps', { n: 1, p: 4 })).toBe('1 step · par 4');
  });

  it('the Me tip points at the s key, since the settings are not on that screen', () => {
    expect(t('en', 'tip_me')).not.toContain('below');
    expect(t('en', 'tip_me')).toMatch(/\bs\b/);
    expect(t('zh', 'tip_me')).not.toContain('下面');
    expect(t('zh', 'tip_me')).toMatch(/\bs\b/);
  });

  it('toasts take at most two lines in a 60-column pane', () => {
    const toasts: [Key, Record<string, string | number>][] = [
      ['explain_wallet', {}],
      ['update_avail', { v: '1.10.0', cmd: 'npm i -g cowait-cli@latest' }],
      ['installed_ok', {}],
      ['hooks_refreshed', {}],
      ['note_off', {}],
      ['note_sent_idle', {}],
      ['rv_flag_local', { n: 2 }],
      ['rv_flag_local_quick', {}],
      ['rv_queued_idle', { n: 2 }],
      ['rv_skim', {}],
      ['rv_turn_some', { r: 12, e: 12, q: 12 }],
      ['rv_turn_none', { n: 12 }],
      ['rv_skip_all_ask', { n: 120 }],
      ['gm_poor_any', {}],
      ['auto_on', {}],
      ['daily_streak', { n: 5, d: 30 }],
      ['ln_no_provider', {}],
      ['expired', { n: 12 }],
    ];
    for (const lang of ['en', 'zh'] as const)
      for (const [k, vars] of toasts) expect(wrapText(t(lang, k, vars), 59).length, `${lang} ${k}`).toBeLessThanOrEqual(2);
  });

  it('leave Chinese alone (no plural forms)', () => {
    expect(t('zh', 'rv_files', { n: 1 })).toBe('1 个文件');
    expect(t('zh', 'rv_more', { n: 1 })).toBe('… 还有 1 行（↓）');
  });
});
