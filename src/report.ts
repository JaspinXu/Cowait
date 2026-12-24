/**
 * `cowait report`: what Claude changed and how much of it a human actually read, over the last
 * N days. A self-contained light HTML page (or Markdown) you can keep or show your team.
 */
import path from 'node:path';
import { emptyDay, localDay, type DayStat, type State } from './engine/state.js';
import { levelInfo } from './engine/progress.js';
import { saidOf, type Lang } from './i18n.js';

export interface ProjectRow {
  name: string;
  dir: string;
  turns: number;
  files: number;
  read: number;
  flagged: number;
  unread: number;
  pending: number;
}

export interface ReportData {
  from: string;
  to: string;
  days: (DayStat & { day: string })[];
  turns: number;
  files: number;
  read: number;
  flagged: number;
  notes: number;
  learned: number;
  activeDays: number;
  coverage: number | null;
  projects: ProjectRow[];
  /**
   * The project table comes from the review queue, which keeps only the latest changes; the daily
   * numbers cover the whole period. Set when the period had more changes than the table shows.
   */
  projectsKept: { kept: number; of: number } | null;
  level: number;
  bestStreak: number;
}

export function buildReport(s: State, days: number, now = Date.now()): ReportData {
  const list: (DayStat & { day: string })[] = [];
  const end = new Date(now);
  for (let i = days - 1; i >= 0; i--) {
    const day = localDay(new Date(end.getFullYear(), end.getMonth(), end.getDate() - i, 12).getTime());
    list.push({ ...emptyDay(), ...(s.days[day] ?? {}), day });
  }
  const sum = (f: (d: DayStat) => number) => list.reduce((n, d) => n + f(d), 0);
  const from = list[0].day;
  const fromTs = new Date(`${from}T00:00:00`).getTime();

  const byDir = new Map<string, ProjectRow>();
  const row = (dir: string) => {
    let r = byDir.get(dir);
    if (!r) {
      r = { name: path.basename(dir.replace(/\\/g, '/')) || dir, dir, turns: 0, files: 0, read: 0, flagged: 0, unread: 0, pending: 0 };
      byDir.set(dir, r);
    }
    return r;
  };
  for (const m of s.turns) if (m.start >= fromTs && m.files > 0) row(m.cwd).turns++;
  for (const c of s.review) {
    if (c.t < fromTs) continue;
    const r = row(c.cwd);
    r.files++;
    if (c.status === 'ok' && !c.quick) r.read++;
    else if (c.status === 'flag' && !c.quick) {
      r.read++;
      r.flagged++;
    } else if (c.status === 'new') r.pending++;
    else r.unread++;
  }
  const files = sum((d) => d.files);
  const read = sum((d) => d.reviewed + d.flagged);
  const projects = [...byDir.values()].filter((p) => p.files > 0).sort((a, b) => b.files - a.files);
  const kept = projects.reduce((n, p) => n + p.files, 0);
  return {
    from,
    to: list[list.length - 1].day,
    days: list,
    turns: sum((d) => d.turns),
    files,
    read,
    flagged: sum((d) => d.flagged),
    notes: sum((d) => d.notes),
    learned: sum((d) => d.learned),
    activeDays: list.filter((d) => d.reviewed + d.flagged >= 1 || d.learned >= 5 || d.puzzle > 0).length,
    coverage: files > 0 ? Math.min(1, read / files) : null,
    projects,
    projectsKept: kept < files ? { kept, of: files } : null,
    level: levelInfo(s.xp).level,
    bestStreak: s.bestStreak,
  };
}

const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);

const T = {
  zh: {
    title: 'Cowait 审阅报告',
    sub: (a: string, b: string, n: number) => `${a} – ${b} · ${n} 天`,
    turns: 'Claude 干活的轮次',
    files: 'Claude 改动的文件',
    read: '你认真看过',
    cov: 'AI 代码人工审阅覆盖率',
    flagged: '标出的问题',
    notes: '给 Claude 的留言',
    daily: '每天',
    day: '日期',
    project: '项目',
    unread: '没看就过 / 跳过',
    pending: '待审',
    kept: (n: number, m: number) => `只统计还保留着的最近 ${n} 个改动（这段时间共 ${m} 个）`,
    learned: '刷卡',
    active: '有效天数',
    tip: (day: string, files: number, read: number) => `${day}：改了 ${files} 个文件，认真看过 ${read} 个`,
    chart: '每天 Claude 改了多少文件，其中你认真看过多少；具体数字在下面的表里',
    table: '按天看数字',
    unreadPart: '没认真看',
    empty: '这段时间 Claude 没有改动文件。',
    note: '“认真看过”只算在屏幕上停留够久的改动；扫一眼就通过、跳过和过期归档的都不算。数据只来自本机。',
    gen: (v: string, at: string) => `由 Cowait v${v} 生成于 ${at}`,
  },
  en: {
    title: 'Cowait review report',
    sub: (a: string, b: string, n: number) => `${a} – ${b} · ${n} days`,
    turns: 'Claude turns',
    files: 'Files Claude changed',
    read: 'Read by you',
    cov: 'Human review coverage of AI code',
    flagged: 'Problems flagged',
    notes: 'Notes to Claude',
    daily: 'Day by day',
    day: 'Day',
    project: 'Project',
    unread: 'Approved unread / skipped',
    pending: 'Pending',
    kept: (n: number, m: number) => `Based on the latest ${n} changes still kept (${m} in this period)`,
    learned: 'Flashcards',
    active: 'Active days',
    tip: (day: string, files: number, read: number) => `${day}: ${files} files changed, ${read} read`,
    chart: 'Files Claude changed each day, and how many of them you read; the numbers are in the table below',
    table: 'The numbers, day by day',
    unreadPart: 'Not read',
    empty: 'Claude changed no files in this period.',
    note: '"Read" only counts changes that stayed on screen long enough; quick approvals, skips and archived changes do not. All data comes from this machine.',
    gen: (v: string, at: string) => `Generated by Cowait v${v} on ${at}`,
  },
};

/** The labels, about the agents the log is from (see setAgents). */
function labels(lang: Lang): (typeof T)[Lang] {
  return Object.fromEntries(Object.entries(T[lang]).map(([k, v]) => [k, typeof v === 'string' ? saidOf(v) : v])) as (typeof T)[Lang];
}

const mdCell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function reportMarkdown(r: ReportData, lang: Lang, version: string, now = Date.now()): string {
  const x = labels(lang);
  const lines = [
    `# ${x.title}`,
    '',
    x.sub(r.from, r.to, r.days.length),
    '',
    `| | |`,
    `|---|---|`,
    `| ${x.turns} | ${r.turns} |`,
    `| ${x.files} | ${r.files} |`,
    `| ${x.read} | ${r.read} |`,
    `| ${x.cov} | ${pct(r.coverage)} |`,
    `| ${x.flagged} | ${r.flagged} |`,
    `| ${x.notes} | ${r.notes} |`,
    '',
  ];
  if (r.projects.length) {
    if (r.projectsKept) lines.push(`_${x.kept(r.projectsKept.kept, r.projectsKept.of)}_`, '');
    lines.push(`| ${x.project} | ${x.files} | ${x.read} | ${x.flagged} | ${x.unread} | ${x.pending} |`, '|---|---:|---:|---:|---:|---:|');
    for (const p of r.projects) lines.push(`| ${mdCell(p.name)} | ${p.files} | ${p.read} | ${p.flagged} | ${p.unread} | ${p.pending} |`);
    lines.push('');
  }
  lines.push(`| ${x.day} | ${x.turns} | ${x.files} | ${x.read} | ${x.learned} |`, '|---|---:|---:|---:|---:|');
  for (const d of r.days) lines.push(`| ${d.day} | ${d.turns} | ${d.files} | ${d.reviewed + d.flagged} | ${d.learned} |`);
  lines.push('', `_${x.note}_`, '', `_${x.gen(version, localDay(now))}_`, '');
  return lines.join('\n');
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The top of the y axis: the first clean number at or above `n` that halves cleanly (0 / 20 / 40). */
function axisTop(n: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(1, n)));
  for (const m of [1, 2, 4, 5, 6, 8, 10]) if (m * p >= n && (m * p) % 2 === 0) return m * p;
  return 10 * p;
}

const PLOT_PX = 160;
/** At most about this many dates under the columns; the rest are in the tooltip and the table. */
const MAX_DATES = 12;

/** Per day, the files Claude changed as one column: read at the bottom, not read above, 2px apart. */
function dailyChart(r: ReportData, x: (typeof T)['en']): string {
  if (!r.files) return `<p class="sub">${esc(x.empty)}</p>`;
  const top = axisTop(Math.max(...r.days.map((d) => d.files)));
  const px = (n: number) => Math.round((n / top) * PLOT_PX);
  const every = Math.ceil(r.days.length / MAX_DATES);
  const ticks = [0, top / 2, top]
    .map((v) => `<div class="tick${v ? '' : ' base'}" style="top:${PLOT_PX - px(v)}px"><span>${v}</span></div>`)
    .join('');
  const cols = r.days
    .map((d, i) => {
      const read = Math.min(d.reviewed + d.flagged, d.files);
      const seg = (n: number, cls: string) => (n ? `<div class="bar ${cls}" style="height:${px(n)}px"></div>` : '');
      const date = (r.days.length - 1 - i) % every === 0 ? d.day.slice(5).replace('-', '/') : '';
      return `<div class="col" title="${esc(x.tip(d.day, d.files, d.reviewed + d.flagged))}"><div class="stack">${seg(d.files - read, 'unread')}${seg(read, 'read')}</div><span class="x">${date}</span></div>`;
    })
    .join('');
  return `<figure class="chart" role="img" aria-label="${esc(x.chart)}"><div class="plot">${ticks}<div class="cols">${cols}</div></div></figure>
<div class="legend"><i style="background:var(--read)"></i>${esc(x.read)}<i style="background:var(--files)"></i>${esc(x.unreadPart)}</div>
<details><summary>${esc(x.table)}</summary><table><thead><tr><th>${x.day}</th><th>${x.turns}</th><th>${x.files}</th><th>${x.read}</th><th>${x.learned}</th></tr></thead><tbody>${r.days
    .map((d) => `<tr><td>${d.day}</td><td>${d.turns}</td><td>${d.files}</td><td>${d.reviewed + d.flagged}</td><td>${d.learned}</td></tr>`)
    .join('')}</tbody></table></details>`;
}

export function reportHtml(r: ReportData, lang: Lang, version: string, now = Date.now()): string {
  const x = labels(lang);
  const kpi = (label: string, value: string, strong = false) => `<div class="kpi${strong ? ' strong' : ''}"><div class="v">${esc(value)}</div><div class="l">${esc(label)}</div></div>`;
  const projects = r.projects.length
    ? `<table><thead><tr><th>${x.project}</th><th>${x.files}</th><th>${x.read}</th><th>${x.flagged}</th><th>${x.unread}</th><th>${x.pending}</th></tr></thead><tbody>${r.projects
        .map(
          (p) =>
            `<tr><td title="${esc(p.dir)}">${esc(p.name)}</td><td>${p.files}</td><td>${p.read} <small>${pct(p.files ? p.read / p.files : null)}</small></td><td>${p.flagged}</td><td>${p.unread}</td><td>${p.pending}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : '';
  return `<!doctype html>
<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(x.title)} ${esc(r.from)} – ${esc(r.to)}</title>
<style>
:root{--bg:#f7f7f4;--card:#fff;--ink:#1d1f23;--muted:#6b7078;--line:#e4e4de;--accent:#2f6fde;--read:#2e9e6b;--files:#d9dde4}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
main{max-width:860px;margin:0 auto;padding:40px 20px 56px}
h1{font-size:26px;margin:0 0 4px}h2{font-size:16px;margin:32px 0 12px}.sub{color:var(--muted);margin:0 0 24px}
.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}@media(max-width:560px){.kpis{grid-template-columns:repeat(2,1fr)}}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px}.kpi .v{font-size:26px;font-weight:650}.kpi .l{color:var(--muted);font-size:13px}
.kpi.strong .v{color:var(--read)}
.chart{margin:0;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 16px 8px}
.plot{position:relative;padding-left:34px}
.tick{position:absolute;left:34px;right:0;border-top:1px solid #ececec}.tick.base{border-top-color:#c2c2c2}
.tick span{position:absolute;left:-34px;top:-8px;width:28px;text-align:right;font-size:11px;line-height:16px;color:var(--muted);font-variant-numeric:tabular-nums}
.cols{position:relative;display:flex;gap:2px}
.col{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center}
.stack{height:${PLOT_PX}px;width:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:2px}
.bar{width:min(70%,24px);flex:none}.bar:first-child{border-radius:4px 4px 0 0}.bar.unread{background:var(--files)}.bar.read{background:var(--read)}
.x{height:18px;margin-top:4px;font-size:11px;color:var(--muted);white-space:nowrap}
.legend{color:var(--muted);font-size:13px;margin-top:8px}.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin:0 4px 0 12px;vertical-align:-1px}.legend i:first-child{margin-left:0}
details{margin-top:12px}summary{cursor:pointer;color:var(--muted);font-size:13px}details table{margin-top:8px}td{font-variant-numeric:tabular-nums}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
th,td{padding:9px 12px;text-align:right;border-bottom:1px solid var(--line)}th:first-child,td:first-child{text-align:left}th{font-size:13px;color:var(--muted);font-weight:600}tr:last-child td{border-bottom:0}small{color:var(--muted)}
.note{color:var(--muted);font-size:13px;margin-top:28px}
</style>
</head>
<body><main>
<h1>${esc(x.title)}</h1>
<p class="sub">${esc(x.sub(r.from, r.to, r.days.length))}</p>
<div class="kpis">
${kpi(x.cov, pct(r.coverage), true)}${kpi(x.turns, String(r.turns))}${kpi(x.files, String(r.files))}${kpi(x.read, String(r.read))}${kpi(x.flagged, String(r.flagged))}${kpi(x.notes, String(r.notes))}
</div>
<h2>${esc(x.daily)}</h2>
${dailyChart(r, x)}
${projects ? `<h2>${esc(x.project)}</h2>${r.projectsKept ? `<p class="sub">${esc(x.kept(r.projectsKept.kept, r.projectsKept.of))}</p>` : ''}${projects}` : ''}
<p class="note">${esc(x.note)}<br>${esc(x.gen(version, localDay(now)))}</p>
</main></body></html>
`;
}
