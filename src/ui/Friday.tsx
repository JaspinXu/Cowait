import React, { useEffect, useRef } from 'react';
import { Box, Text } from 'ink';
import stringWidth from 'string-width';
import {
  CAST_INFO,
  DAYS,
  ENDINGS,
  METERS,
  METER_NAME,
  STORY,
  WEEKDAY,
  advance,
  beginShift,
  checkRun,
  choose,
  clockAt,
  endingById,
  linesNow,
  newWeek,
  nextDay,
  optionMeters,
  type FridayRun,
  type Line,
  type Meter,
} from '../game/friday.js';
import { settleFriday } from '../game/meta.js';
import { relaxed } from '../config.js';
import { ECON, price } from '../engine/economy.js';
import { localDay, type State } from '../engine/state.js';
import { t, type Lang } from '../i18n.js';
import { Para, fit, useHint, useRefState, type ModeProps, useKeys } from './common.js';
import { Click, KEY, pressKey } from './mouse.js';
import { MINI_W, Portrait, SPRITE_H, SPRITE_W, canDrawPixels } from './Pixel.js';
import { wrapText } from '../text.js';

const METER_COLOR: Record<Meter, string> = { q: 'green', p: 'cyan', m: 'yellow', t: 'magenta' };
/** Real files read today that turn on Insight (each option shows which way it moves the meters). */
export const INSIGHT_READS = 3;
/** Terminal rows of a portrait: two pixels a row. */
const PORTRAIT_ROWS = SPRITE_H / 2;
const MIN_PORTRAIT_ROWS = 10;
const MINI_ROWS = MINI_W / 2;
const MIN_MINI_ROWS = 5;
/** The narrowest the words may be beside the whole portrait, and beside the half-size one. */
const SIDE_TEXT = 24;
const MINI_SIDE_TEXT = 20;
/**
 * A blank row between a portrait and the words under it: without it the dimmed line of whoever
 * spoke before sits right under the face of the one speaking now, as if it were theirs.
 */
const TOP_GAP = 1;

export interface StageLayout {
  size: 'full' | 'mini';
  place: 'side' | 'top';
  /** Terminal rows of portrait (cropped from the bottom: shoulders go first); 0 = none. */
  rows: number;
}

/**
 * Where the speaker's portrait goes on a stage `w` columns wide with `avail` rows for it and the
 * words, the words taking `wordsRows` rows at full width. The whole portrait beside the words, or
 * above them in a narrow panel (the default 40% split of a laptop-sized window is 45 columns),
 * down to 10 rows; else the half-size one beside or above them, down to 5. None only without
 * colours to draw it with, or with no room for even that.
 */
export function stageLayout(w: number, avail: number, wordsRows: number, pixels = canDrawPixels()): StageLayout {
  const none: StageLayout = { size: 'full', place: 'side', rows: 0 };
  if (!pixels) return none;
  const fit = (max: number, min: number, room: number) => (room >= min ? Math.min(max, room) : 0);
  const tries: [StageLayout['size'], StageLayout['place'], boolean, number][] = [
    ['full', 'side', w >= SPRITE_W + 2 + SIDE_TEXT, fit(PORTRAIT_ROWS, MIN_PORTRAIT_ROWS, avail)],
    ['full', 'top', w >= SPRITE_W, fit(PORTRAIT_ROWS, MIN_PORTRAIT_ROWS, avail - TOP_GAP - wordsRows)],
    ['mini', 'side', w >= MINI_W + 2 + MINI_SIDE_TEXT, fit(MINI_ROWS, MIN_MINI_ROWS, avail)],
    ['mini', 'top', w >= MINI_W, fit(MINI_ROWS, MIN_MINI_ROWS, avail - TOP_GAP - wordsRows)],
  ];
  const hit = tries.find(([, , wideEnough, rows]) => wideEnough && rows > 0);
  return hit ? { size: hit[0], place: hit[1], rows: hit[3] } : none;
}
/** How long the ending's title card and the menu after it ignore Enter (see calmUntil). */
const CALM_MS = 700;

/** ██▌░░ for a 0–10 meter in `n` cells (five, or three in a narrow panel), a half cell as ▌. */
function cells(v: number, n = 5): string {
  const halves = Math.round((v / 10) * n * 2);
  const full = Math.floor(halves / 2);
  return '█'.repeat(full) + (halves % 2 ? '▌' : '') + '░'.repeat(n - full - (halves % 2));
}

/** Columns the meter row takes with `n` cells a meter. */
function meterRowWidth(lang: Lang, n: number, moved?: Partial<Record<Meter, number>>): number {
  return METERS.reduce((a, m, i) => a + (i ? 1 : 0) + stringWidth(METER_NAME[m][lang]) + 1 + n + (moved?.[m] ? 1 : 0), 0);
}

/**
 * The four meters: five cells each, or three when five do not fit (a 40-column split; five take
 * 43 columns in Chinese and 44 in English).
 */
function MeterRow({ meters, lang, moved, width }: { meters: Record<Meter, number>; lang: Lang; moved?: Partial<Record<Meter, number>>; width: number }) {
  const n = meterRowWidth(lang, 5, moved) <= width ? 5 : 3;
  return (
    <Text wrap="truncate-end">
      {METERS.map((m, i) => {
        const v = meters[m];
        const low = v <= 2;
        const d = moved?.[m];
        return (
          <Text key={m}>
            {i ? ' ' : ''}
            <Text color={low ? 'red' : 'gray'} bold={low}>
              {METER_NAME[m][lang] + ' '}
            </Text>
            <Text color={low ? 'red' : METER_COLOR[m]}>{cells(v, n)}</Text>
            {d ? <Text color={d > 0 ? 'green' : 'red'}>{d > 0 ? '▲' : '▼'}</Text> : null}
          </Text>
        );
      })}
    </Text>
  );
}

/** "Code +1  Ship -1" */
function Deltas({ delta, lang }: { delta: Partial<Record<Meter, number>>; lang: Lang }) {
  const ms = METERS.filter((m) => delta[m]);
  if (!ms.length) return null;
  return (
    <Text>
      {ms.map((m, i) => (
        <Text key={m} color={delta[m]! > 0 ? 'green' : 'red'}>
          {i ? '  ' : ''}
          {METER_NAME[m][lang]} {delta[m]! > 0 ? '+' : '−'}
          {Math.abs(delta[m]!)}
        </Text>
      ))}
    </Text>
  );
}

/** ✓ Mon ─ ● Tue ─ ○ Wed ─ ○ Thu ─ ○ Fri: where in the week you are. */
function WeekStrip({ day, lang }: { day: number; lang: Lang }) {
  return (
    <Text wrap="truncate-end">
      {WEEKDAY.map((d, i) => {
        const n = i + 1;
        return (
          <Text key={i}>
            {i ? <Text color="gray"> ─ </Text> : null}
            <Text color={n < day ? 'green' : n === day ? 'magenta' : 'gray'} bold={n === day}>
              {(n < day ? '✓ ' : n === day ? '● ' : '○ ') + d[lang]}
            </Text>
          </Text>
        );
      })}
    </Text>
  );
}

/** Every ending, two to a row: the ones found by title (this week's marked), the rest as ？？？. */
function Gallery({ found, current, lang, width }: { found: Record<string, number>; current: string; lang: Lang; width: number }) {
  const cols = width >= 48 ? 2 : 1;
  const colW = Math.floor(width / cols);
  const rows: string[][] = [];
  ENDINGS.forEach((id, i) => (i % cols ? rows[rows.length - 1].push(id) : rows.push([id])));
  return (
    <Box flexDirection="column">
      {rows.map((ids, r) => (
        <Box key={r}>
          {ids.map((id) => {
            const e = endingById(id)!;
            const got = id in found;
            const now = id === current;
            return (
              <Box key={id} width={colW} flexShrink={0}>
                <Text wrap="truncate-end" color={now ? (e.over ? 'red' : 'magenta') : got ? undefined : 'gray'} bold={now} dimColor={!got}>
                  {(got ? (e.over ? ' ✗ ' : ' ✓ ') : '   ') + (got ? e.title[lang] : lang === 'zh' ? '？？？' : '???')}
                </Text>
              </Box>
            );
          })}
        </Box>
      ))}
    </Box>
  );
}

function speakerOf(line: Line | undefined, lang: Lang): { name: string; role: string; color: string } | null {
  if (!line || line.who === '-') return null;
  const c = CAST_INFO[line.who];
  return { name: c.name[lang], role: c.role[lang], color: c.color };
}

/** Where the typewriter is: which beat (card, reaction, ending), which line of it, how many characters. */
type Pos = { beat: string; line: number; chars: number };

export function Friday({ st, update, cfg, lang, active, blocked, width, height, now, setHint, toast, places, onExit }: ModeProps & { onExit: () => void }) {
  // A week saved by another version may name cards this script no longer has: draw the repaired
  // week at once, and save the repair (with a word about it) right after.
  const checked = checkRun(st.friday);
  const run: FridayRun | null = checked.run;
  const today = localDay(now);
  useEffect(() => {
    if (!checked.fixed && checked.run === st.friday) return;
    update((s) => {
      const c = checkRun(s.friday);
      s.friday = c.run;
      // The shift starts over: whatever it cost today is given back.
      if (c.fixed === 'restarted' && s.fridayFree === localDay(now)) s.fridayFree = '';
    });
    if (checked.fixed) toast(t(lang, checked.fixed === 'restarted' ? 'fr_fixed_restart' : 'fr_fixed_dropped'), 'yellow');
  }, [st.friday]);
  const dayStat = st.days[today];
  const reads = (dayStat?.reviewed ?? 0) + (dayStat?.flagged ?? 0);
  // Seeing which way a choice moves the meters is earned by reading, for those who came to read.
  const insight = relaxed(cfg) || reads >= INSIGHT_READS;
  const free = st.fridayFree !== today;
  const cost = price(cfg, ECON.shiftCost);
  const motion = cfg.motion !== false;
  const w = width - 1;
  /** Rows the longest line of a beat takes at full width, with its speaker's name: what a portrait above the words leaves room for. */
  const wordsRows = (said: Line[]) => Math.max(1, ...said.map((l) => (speakerOf(l, lang) ? 1 : 0) + wrapText(l.text[lang] || ' ', w).length));
  /** The stage's layout with `belowRows` rows taken under it (the choices). */
  const layoutFor = (said: Line[], belowRows: number) => stageLayout(w, height - 2 - belowRows, wordsRows(said));

  // ---------------------------------------------------------------- the typewriter
  const beat = run ? `${run.day}|${run.pos}|${run.card}|${run.phase}|${run.choice}|${run.ending}` : 'menu';
  const lines = run ? linesNow(run) : [];
  const fresh = (b: string): Pos => ({ beat: b, line: 0, chars: motion ? 0 : Infinity });
  // Back from another tab or the list: the same line of the same scene, already typed out.
  const left = places?.get('friday') as { seed?: number; beat: string; line: number } | undefined;
  const [posState, setPos, posRef] = useRefState<Pos>(left && left.beat === beat && left.seed === run?.seed ? { beat, line: left.line, chars: Infinity } : fresh(beat));
  // A new beat starts at its first line (computed at once, so the old position is never drawn).
  const pos = posState.beat === beat ? posState : fresh(beat);
  const cur = lines[pos.line];
  const curText = cur ? cur.text[lang] : '';
  const curLen = Array.from(curText).length;
  const typing = pos.chars < curLen;
  const allShown = !cur || (pos.line >= lines.length - 1 && !typing);
  // The ending's title card comes after its lines.
  const [titled, setTitled, titledRef] = useRefState(false);
  // Enter pressed again and again to read faster must not skip what the end of a week shows: its
  // title card, then the menu, where Enter starts a shift that may cost energy. Both ignore Enter
  // for a moment after they appear (real play: four quick presses went from the last line of an
  // ending to a new, paid week without the ending ever being seen).
  const calmUntil = useRef(0);
  const calm = () => {
    calmUntil.current = Date.now() + CALM_MS;
  };

  useEffect(() => void places?.set('friday', { seed: run?.seed, beat, line: pos.line }), [beat, pos.line]);

  useEffect(() => {
    if (posRef.current.beat !== beat) setPos(fresh(beat));
    if (run?.phase !== 'ending') setTitled(false);
  }, [beat]);

  useEffect(() => {
    if (!motion || !typing || !active) return;
    const step = lang === 'zh' ? 1 : 2;
    const id = setInterval(() => {
      const p = posRef.current.beat === beat ? posRef.current : fresh(beat);
      const next = Math.min(curLen, p.chars + step);
      setPos({ ...p, chars: next });
      if (next >= curLen) clearInterval(id);
    }, 40);
    return () => clearInterval(id);
  }, [beat, pos.line, typing, motion, active, lang]);

  // ---------------------------------------------------------------- actions
  const act = (fn: (r: FridayRun, s: State) => void) =>
    update((s) => {
      const r = s.friday as FridayRun | null;
      if (!r) return;
      const before = r.phase;
      fn(r, s);
      const out = settleFriday(s, before, now);
      if (out.ending) {
        const bits = [out.survived ? t(lang, 'fr_survived', { e: ECON.winEnergy }) : '', out.fresh ? t(lang, 'fr_new_ending', { e: ECON.endingEnergy }) : ''].filter(Boolean);
        if (bits.length) setTimeout(() => toast(bits.join(' · '), 'yellow'), 0);
      }
    });

  /** Start the day's shift: the first of each day is free, more cost energy. */
  const startShift = () => {
    if (!free && st.energy < cost) return toast(t(lang, 'gm_poor_any'), 'yellow');
    update((s) => {
      if (!s.friday) s.friday = newWeek((Date.now() ^ Math.imul(s.totals.weeks + 1, 2654435761)) >>> 0);
      const r = s.friday as FridayRun;
      if (r.phase !== 'intro') return;
      if (s.fridayFree !== localDay(now)) s.fridayFree = localDay(now);
      else s.energy -= cost;
      beginShift(r);
    });
  };

  const nextBeat = () => {
    const p = posRef.current.beat === beat ? posRef.current : fresh(beat);
    const len = Array.from(lines[p.line]?.text[lang] ?? '').length;
    if (p.chars < len) return setPos({ ...p, chars: Infinity });
    if (p.line < lines.length - 1) return setPos({ beat, line: p.line + 1, chars: motion ? 0 : Infinity });
    return 'end' as const;
  };

  useKeys(
    (input, key) => {
      if (blocked()) return;
      if (key.escape) return onExit();
      const go = key.return || input === ' ';
      if (go && Date.now() < calmUntil.current) return;
      if (!run) {
        if (key.return) startShift();
        return;
      }
      switch (run.phase) {
        case 'intro':
          if (key.return) startShift();
          return;
        case 'card': {
          if (/^[1-9]$/.test(input)) {
            const p = posRef.current.beat === beat ? posRef.current : fresh(beat);
            const done = p.line >= lines.length - 1 && p.chars >= Array.from(lines[p.line]?.text[lang] ?? '').length;
            if (!done && lines.length) return;
            const i = Number(input) - 1;
            if (i < STORY.cards[run.card!].options.length) act((r) => void choose(r, i));
            return;
          }
          if (go && nextBeat() === 'end' && !STORY.cards[run.card!].options.length) act((r) => advance(r));
          return;
        }
        case 'react':
          if (go && nextBeat() === 'end') act((r) => advance(r));
          return;
        case 'report':
          if (key.return)
            update((s) => {
              if (s.friday) nextDay(s.friday);
            });
          return;
        case 'ending':
          if (!go) return;
          if (!titledRef.current) {
            if (nextBeat() === 'end') {
              setTitled(true);
              calm();
            }
          } else {
            calm();
            update((s) => {
              s.friday = null;
            });
          }
          return;
      }
    },
    { isActive: active },
  );

  // ---------------------------------------------------------------- footer hint
  const card = run?.card ? STORY.cards[run.card] : null;
  const nOpts = card?.options.length ?? 0;
  const hint = !run
    ? `${t(lang, 'fr_start_key')} · ${t(lang, 'gm_back_hub')}`
    : run.phase === 'intro'
      ? `${t(lang, 'fr_work_key')} · ${t(lang, 'gm_back_hub')}`
      : run.phase === 'card' && allShown && nOpts
        ? `${t(lang, 'fr_choose_keys', { k: nOpts > 1 ? `1-${nOpts}` : '1' })} · ${t(lang, 'gm_back_hub')}`
        : run.phase === 'report'
          ? `${t(lang, 'fr_tomorrow_key')} · ${t(lang, 'gm_back_hub')}`
          : run.phase === 'ending' && titled
            ? t(lang, 'fr_done_key')
            : `${t(lang, 'fr_next_key')} · ${t(lang, 'gm_back_hub')}`;
  useHint(setHint, hint, active);

  const records = t(lang, 'fr_rec', { n: Object.keys(st.endings).length, m: ENDINGS.length, w: st.totals.survived });
  const costLine = relaxed(cfg) ? '' : free ? t(lang, 'fr_free') : t(lang, 'fr_cost', { n: ECON.shiftCost });

  // ---------------------------------------------------------------- the stage: a portrait and what is said
  /**
   * The portrait of whoever speaks now, and beside it what was said so far in this beat: earlier
   * lines dim (so the choice comes with its setup), the current one typed out. Oldest lines go
   * first when the column runs out of rows.
   */
  const stage = (said: Line[], at: number, shownChars: number, below: React.ReactNode, belowRows: number) => {
    const line = said[at];
    const avail = height - 2 - belowRows;
    const L = layoutFor(said, belowRows);
    const side = L.rows > 0 && L.place === 'side';
    const textW = side ? w - (L.size === 'full' ? SPRITE_W : MINI_W) - 2 : w;
    // Rows for the words: beside the whole portrait, as tall as it; beside the half-size one or under
    // either, all that is left (a portrait above them is only as tall as leaves the longest line room).
    const room = !L.rows ? Math.max(3, avail) : L.place === 'top' ? avail - L.rows - TOP_GAP : L.size === 'full' ? L.rows : avail;
    const who = speakerOf(line, lang);
    const full = line ? line.text[lang] : '';
    const text = Array.from(full).slice(0, shownChars).join('');
    const talking = motion && !!line && shownChars < Array.from(full).length;
    const flap = talking && Math.floor(shownChars / (lang === 'zh' ? 2 : 4)) % 2 === 0;
    // Rows of the current line are counted on its full text, so nothing jumps while it types.
    const curRows = (who ? 1 : 0) + wrapText(full || ' ', textW).length;
    const past: { name: string; color: string; rows: string[] }[] = [];
    let used = curRows;
    for (let i = at - 1; i >= 0; i--) {
      const l = said[i];
      const sp = speakerOf(l, lang);
      const name = sp ? sp.name + (lang === 'zh' ? '：' : ': ') : '';
      const rows = wrapText(name + l.text[lang], textW);
      if (used + rows.length + 1 > room) break;
      used += rows.length;
      past.unshift({ name, color: sp?.color ?? 'gray', rows });
    }
    const words = (
      <Box flexDirection="column" width={textW}>
        {past.map((p, i) => (
          <Text key={i} color="gray">
            <Text color={p.color} dimColor>
              {p.rows[0].slice(0, p.name.length)}
            </Text>
            {p.rows[0].slice(p.name.length)}
            {p.rows.length > 1 ? '\n' + p.rows.slice(1).join('\n') : ''}
          </Text>
        ))}
        {past.length ? <Text> </Text> : null}
        {who ? (
          <Text wrap="truncate-end">
            <Text bold color={who.color}>
              {who.name}
            </Text>
            <Text color="gray"> · {who.role}</Text>
          </Text>
        ) : null}
        <Text color={who ? undefined : 'gray'} italic={!who}>
          {wrapText(text || ' ', textW).join('\n')}
          {!talking && line ? <Text color="gray"> ▾</Text> : null}
        </Text>
      </Box>
    );
    return (
      <Box flexDirection="column">
        {/* A click on the scene moves the conversation on, like Space. */}
        <Click onClick={() => pressKey(KEY.space)}>
          {!L.rows ? (
            words
          ) : (
            <Box flexDirection={side ? 'row' : 'column'}>
              <Portrait who={line?.who ?? '-'} mood={line?.mood ?? 'neutral'} talking={flap} motion={motion} mini={L.size === 'mini'} rows={L.rows} />
              <Box marginLeft={side ? 2 : 0} marginTop={side ? 0 : TOP_GAP}>
                {words}
              </Box>
            </Box>
          )}
        </Click>
        {below}
      </Box>
    );
  };

  const header = (r: FridayRun, label: string, moved?: Partial<Record<Meter, number>>) => (
    <Box width={w}>
      <Box flexGrow={1} flexShrink={1}>
        <Text wrap="truncate-end">
          <Text bold color="magenta">
            {label}
          </Text>
        </Text>
      </Box>
      <Box flexShrink={0} marginLeft={1}>
        <MeterRow meters={r.meters} lang={lang} moved={moved} width={w - 1} />
      </Box>
    </Box>
  );

  // ---------------------------------------------------------------- menu (no week yet)
  if (!run) {
    return (
      <Box flexDirection="column">
        <Text bold color="magenta">
          {t(lang, 'fr_title')}
        </Text>
        <Text> </Text>
        {stage([{ who: 'pip', mood: 'smile', text: { zh: t('zh', 'fr_pitch'), en: t('en', 'fr_pitch') }, if: [] }], 0, Infinity, null, 3)}
        <Text> </Text>
        <Click onClick={() => pressKey(KEY.enter)}>
          <Text>
            <Text bold color="cyan">
              {t(lang, 'fr_start')}
            </Text>
            <Text color={free ? 'green' : st.energy >= ECON.shiftCost ? 'gray' : 'red'}>{'  ' + costLine}</Text>
          </Text>
        </Click>
        <Text color="gray" wrap="truncate-end">
          {records}
        </Text>
      </Box>
    );
  }

  const dayName = WEEKDAY[run.day - 1][lang];

  // ---------------------------------------------------------------- the morning of a shift
  if (run.phase === 'intro') {
    const dayTitle = STORY.days[run.day][lang];
    const real = dayStat?.files ? t(lang, 'fr_real', { f: dayStat.files, r: reads }) : '';
    return (
      <Box flexDirection="column">
        {header(run, t(lang, 'fr_title'))}
        <Text> </Text>
        <Text bold>{dayTitle}</Text>
        <Text color="gray">{t(lang, 'fr_day_of', { d: run.day, n: DAYS })}</Text>
        <Text> </Text>
        <WeekStrip day={run.day} lang={lang} />
        <Text> </Text>
        {real ? <Para text={real} width={w} color="gray" /> : null}
        <Para text={insight ? t(lang, 'fr_insight_on', { n: reads }) : t(lang, 'fr_insight_off', { n: INSIGHT_READS - reads })} width={w} color={insight ? 'green' : 'yellow'} />
        <Text> </Text>
        <Click onClick={() => pressKey(KEY.enter)}>
          <Text>
            <Text bold color="cyan">
              {t(lang, 'fr_work_key')}
            </Text>
            <Text color={free ? 'green' : st.energy >= ECON.shiftCost ? 'gray' : 'red'}>{'  ' + costLine}</Text>
          </Text>
        </Click>
      </Box>
    );
  }

  // ---------------------------------------------------------------- end of the day
  if (run.phase === 'report') {
    const nameW = Math.max(10, w - 22);
    return (
      <Box flexDirection="column">
        {header(run, t(lang, 'fr_report', { d: dayName }))}
        <Text> </Text>
        <Text bold>{t(lang, 'fr_report_picks')}</Text>
        {run.today.map((p, i) => {
          const label = STORY.cards[p.card].options[p.choice].label[lang];
          return (
            <Box key={i} width={w}>
              <Box width={nameW} flexShrink={0}>
                <Text wrap="truncate-end">· {label}</Text>
              </Box>
              <Deltas delta={p.delta} lang={lang} />
            </Box>
          );
        })}
        <Text> </Text>
        <Text>
          <Text color="gray">{t(lang, 'fr_today')}</Text>
          <Deltas delta={Object.fromEntries(METERS.map((m) => [m, run.meters[m] - run.start[m]]))} lang={lang} />
        </Text>
        <Text color="gray">{t(lang, 'fr_tomorrow', { d: STORY.days[run.day + 1]?.[lang] ?? '' })}</Text>
        <Text> </Text>
        <Click onClick={() => pressKey(KEY.enter)}>
          <Text bold color="cyan">
            {t(lang, 'fr_tomorrow_key')}
          </Text>
        </Click>
      </Box>
    );
  }

  // ---------------------------------------------------------------- an ending
  if (run.phase === 'ending') {
    const e = endingById(run.ending)!;
    if (!titled)
      return (
        <Box flexDirection="column">
          {header(run, t(lang, 'fr_ending_label'))}
          <Text> </Text>
          {stage(lines, pos.line, pos.chars, null, 0)}
        </Box>
      );
    const seen = Object.keys(st.endings).length;
    return (
      <Box flexDirection="column">
        {header(run, t(lang, 'fr_title'))}
        <Text> </Text>
        <Box borderStyle="round" borderColor={e.over ? 'red' : 'magenta'} paddingX={1} width={Math.min(w, 56)} flexDirection="column">
          <Text color="gray">{t(lang, e.over ? 'fr_week_over' : 'fr_week_done', { d: dayName })}</Text>
          <Text bold color={e.over ? 'red' : 'magenta'}>
            {t(lang, 'fr_ending', { t: e.title[lang] })}
          </Text>
        </Box>
        <Text> </Text>
        <Text color="gray">{t(lang, 'fr_endings', { n: seen, m: ENDINGS.length })}</Text>
        <Gallery found={st.endings} current={e.id} lang={lang} width={w} />
        <Text> </Text>
        <Click onClick={() => pressKey(KEY.enter)}>
          <Text bold color="cyan">
            {t(lang, 'fr_done_key')}
          </Text>
        </Click>
      </Box>
    );
  }

  // ---------------------------------------------------------------- a card, or what a choice led to
  const label = `${dayName} ${clockAt(run.pos, run.total)}`;
  const optW = w - 4;
  const lastPick = run.today[run.today.length - 1];
  const moved = run.phase === 'react' ? lastPick?.delta : run.shown;
  const baseRows = run.phase === 'card' ? 1 + Math.max(nOpts, 1) : 3;
  // The Insight nudge under the choices, unless it would cost the portrait a row (or shrink or move it).
  const [without, withHint] = [layoutFor(lines, baseRows), layoutFor(lines, baseRows + 1)];
  const hintFits = !without.rows || (without.size === withHint.size && without.place === withHint.place && without.rows === withHint.rows);
  const hintInsight = run.phase === 'card' && !insight && nOpts > 0 && hintFits;
  const belowRows = baseRows + (hintInsight ? 1 : 0);
  const below =
    run.phase === 'card' ? (
      <Box flexDirection="column" marginTop={1}>
        {allShown && card ? (
          card.options.map((o, i) => {
            const ms = optionMeters(run, card.id, i);
            const tags = METERS.filter((m) => ms[m]).map((m) => ({ m, s: METER_NAME[m][lang] + (insight ? (ms[m]! > 0 ? '▲' : '▼') : '') }));
            const tagW = tags.reduce((a, x) => a + stringWidth(x.s) + 1, 0);
            return (
              <Click key={i} width={w} onClick={() => pressKey(String(i + 1))}>
                <Box width={4} flexShrink={0}>
                  <Text color="cyan" bold>
                    {` ${i + 1}`}
                  </Text>
                </Box>
                <Box flexGrow={1} flexShrink={1}>
                  <Text wrap="truncate-end">{o.label[lang]}</Text>
                </Box>
                {tagW < optW - 8 ? (
                  <Box flexShrink={0} marginLeft={1}>
                    <Text>
                      {tags.map((x, j) => (
                        <Text key={x.m} color={insight ? (ms[x.m]! > 0 ? 'green' : 'red') : METER_COLOR[x.m]} dimColor={!insight}>
                          {j ? ' ' : ''}
                          {x.s}
                        </Text>
                      ))}
                    </Text>
                  </Box>
                ) : null}
              </Click>
            );
          }).concat(
            hintInsight ? (
              <Text key="hint" color="gray" wrap="truncate-end">
                {'    ' + t(lang, 'fr_insight_hint', { n: INSIGHT_READS - reads })}
              </Text>
            ) : (
              []
            ),
          )
        ) : Object.keys(run.shown).length ? (
          <Deltas delta={run.shown} lang={lang} />
        ) : (
          <Text> </Text>
        )}
      </Box>
    ) : (
      <Box flexDirection="column" marginTop={1}>
        <Text color="gray" wrap="truncate-end">
          {fit([t(lang, 'fr_you_chose', { o: card!.options[run.choice!].label[lang] }), card!.options[run.choice!].label[lang]], w)}
        </Text>
        <Deltas delta={lastPick?.delta ?? {}} lang={lang} />
      </Box>
    );
  return (
    <Box flexDirection="column">
      {header(run, label, moved)}
      <Text> </Text>
      {stage(lines, pos.line, pos.chars, below, belowRows)}
    </Box>
  );
}
