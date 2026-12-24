import { describe, it, expect } from 'vitest';
import { applyEvents } from '../src/engine/reducer.js';
import { newState, type State } from '../src/engine/state.js';
import { applyVerdict, ECON } from '../src/engine/economy.js';
import { buildReport, reportHtml, reportMarkdown } from '../src/report.js';
import type { IEvent } from '../src/events.js';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date(2026, 11, 7, 18).getTime();
const edit = (t: number, cwd: string, file: string, sid: string): IEvent => ({ t, k: 'tool', sid, cwd, tool: 'Edit', edit: { file, kind: 'edit', hunks: [{ old: 'a', new: 'b' }] } });

/** A week of 40 files a day, every one read: more than the review queue keeps. */
function busyWeek(): State {
  const s = newState();
  for (let d = 6; d >= 0; d--) {
    const t0 = now - d * DAY - 3600_000;
    const cwd = d >= 3 ? '/w/api' : '/w/web';
    const sid = `s${d}`;
    applyEvents(s, [{ t: t0, k: 'prompt', sid, cwd }, ...Array.from({ length: 40 }, (_, i) => edit(t0 + i + 1, cwd, `${cwd}/f${i}.ts`, sid)), { t: t0 + 100, k: 'stop', sid, cwd }]);
    for (const c of s.review) if (c.status === 'new') applyVerdict(s, c.id, 'ok', { now: t0 + 200 });
  }
  return s;
}

describe('cowait report', () => {
  it('says the project table only covers the changes still kept when the period has more', () => {
    const s = busyWeek();
    const r = buildReport(s, 7, now);
    expect(r.files).toBe(280);
    const inTable = r.projects.reduce((n, p) => n + p.files, 0);
    expect(inTable).toBe(ECON.maxCards);
    expect(r.projectsKept).toEqual({ kept: ECON.maxCards, of: 280 });
    expect(reportMarkdown(r, 'en', '1.2.0', now)).toContain(`Based on the latest ${ECON.maxCards} changes still kept (280 in this period)`);
    expect(reportHtml(r, 'zh', '1.2.0', now)).toContain(`只统计还保留着的最近 ${ECON.maxCards} 个改动（这段时间共 280 个）`);
  });

  it('needs no such note when every change of the period is in the table', () => {
    const s = newState();
    applyEvents(s, [{ t: now - 1000, k: 'prompt', sid: 's', cwd: '/w/web' }, edit(now - 900, '/w/web', '/w/web/a.ts', 's')]);
    const r = buildReport(s, 7, now);
    expect(r.projectsKept).toBeNull();
    expect(reportMarkdown(r, 'en', '1.2.0', now)).not.toContain('Based on the latest');
  });

  it('draws the days as columns a reader can read: an axis, words in the tooltip, dates that fit, and the numbers in a table', () => {
    const r = buildReport(busyWeek(), 30, now);
    const html = reportHtml(r, 'en', '1.2.0', now);
    // a y axis with clean steps up to the busiest day (40 files)
    expect([...html.matchAll(/<div class="tick[^"]*"[^>]*><span>(\d+)<\/span>/g)].map((m) => m[1])).toEqual(['0', '20', '40']);
    // each column says what its numbers are
    expect(html).toContain('title="2026-12-07: 40 files changed, 40 read"');
    // 30 dates do not fit under 30 narrow columns: about one in three is printed, always the latest
    const dates = [...html.matchAll(/<span class="x">([^<]+)<\/span>/g)].map((m) => m[1]);
    expect(dates.length).toBeLessThanOrEqual(12);
    expect(dates.at(-1)).toBe('12/07');
    // every number is also in a table, not only in a tooltip
    expect(html).toMatch(/<details><summary>[^<]+<\/summary><table>/);
    expect(html.match(/<tr><td>2026-1[12]-\d\d<\/td>/g)).toHaveLength(30);
  });

  it('says there was nothing to show instead of drawing an empty chart', () => {
    const html = reportHtml(buildReport(newState(), 7, now), 'zh', '1.2.0', now);
    expect(html).not.toContain('class="cols"');
    expect(html).toContain('这段时间 Claude 没有改动文件');
  });

  it('does not count a note written without reading the change as read', () => {
    const s = newState();
    applyEvents(s, [{ t: now - 1000, k: 'prompt', sid: 's', cwd: '/w/web' }, edit(now - 900, '/w/web', '/w/web/a.ts', 's')]);
    applyVerdict(s, s.review[0].id, 'flag', { note: 'ok', quick: true, now: now - 800 });
    const [p] = buildReport(s, 7, now).projects;
    expect(p).toMatchObject({ files: 1, read: 0, flagged: 0, unread: 1 });
  });

  it('keeps HTML and Markdown daily tables consistent when read > files, and escapes pipes in Markdown project names', () => {
    const s = newState();
    const yesterday = now - DAY;
    applyEvents(s, [
      { t: yesterday, k: 'prompt', sid: 's', cwd: '/w/a|b' },
      edit(yesterday + 1, '/w/a|b', '/w/a|b/f1.ts', 's'),
      edit(yesterday + 2, '/w/a|b', '/w/a|b/f2.ts', 's'),
      { t: yesterday + 3, k: 'stop', sid: 's', cwd: '/w/a|b' },
      { t: now - 1000, k: 'prompt', sid: 's', cwd: '/w/a|b' },
      edit(now - 900, '/w/a|b', '/w/a|b/f3.ts', 's'),
      { t: now - 800, k: 'stop', sid: 's', cwd: '/w/a|b' },
    ]);
    // Review all 3 files today (1 file changed today, 3 read today).
    for (const c of s.review) applyVerdict(s, c.id, 'ok', { now: now - 100 });
    const r = buildReport(s, 2, now);
    const md = reportMarkdown(r, 'en', '1.5.2', now);
    const html = reportHtml(r, 'en', '1.5.2', now);
    expect(md).toContain('| a\\|b | 3 | 3 |');
    expect(md).toContain('| 2026-12-07 | 1 | 1 | 3 | 0 |');
    expect(html).toContain('<tr><td>2026-12-07</td><td>1</td><td>1</td><td>3</td><td>0</td></tr>');
  });
});
