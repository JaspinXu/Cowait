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

  it('does not count a note written without reading the change as read', () => {
    const s = newState();
    applyEvents(s, [{ t: now - 1000, k: 'prompt', sid: 's', cwd: '/w/web' }, edit(now - 900, '/w/web', '/w/web/a.ts', 's')]);
    applyVerdict(s, s.review[0].id, 'flag', { note: 'ok', quick: true, now: now - 800 });
    const [p] = buildReport(s, 7, now).projects;
    expect(p).toMatchObject({ files: 1, read: 0, flagged: 0, unread: 1 });
  });
});
