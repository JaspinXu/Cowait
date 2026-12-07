import { describe, it, expect } from 'vitest';
import { helpContent, type Lang } from '../src/i18n.js';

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
