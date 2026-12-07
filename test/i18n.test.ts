import { describe, it, expect } from 'vitest';
import { t } from '../src/i18n.js';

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

  it('leave Chinese alone (no plural forms)', () => {
    expect(t('zh', 'rv_files', { n: 1 })).toBe('1 个文件');
    expect(t('zh', 'rv_more', { n: 1 })).toBe('… 还有 1 行（↓）');
  });
});
