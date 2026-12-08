import React, { useRef, useState } from 'react';
import { Box, Text } from 'ink';
import { ECON } from '../engine/economy.js';
import { track, unlock } from '../engine/progress.js';
import { localDay, type State } from '../engine/state.js';
import {
  dailyPuzzle,
  generatePuzzle,
  hint,
  newPuzzleRun,
  press,
  puzzleNumber,
  reset,
  shareText,
  stars,
  undo,
  type Difficulty,
  type PuzzleRun,
} from '../game/stack.js';
import { t } from '../i18n.js';
import { Para, padTo, useHint, type ModeProps, useKeys } from './common.js';
import { Click, KEY, pressKey } from './mouse.js';

const starText = (n: number) => '★'.repeat(n) + '☆'.repeat(3 - n);
const stackText = (xs: number[]) => (xs.length ? `[ ${xs.join('  ')} ]` : '[ ]');

/** Stack Puzzle: one daily puzzle for everyone, plus practice puzzles. */
/** Noon of a YYYY-MM-DD local day: a moment that is surely inside it. */
const noonOf = (day: string) => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), 12).getTime();
/** The local day before `day`. */
const dayBefore = (day: string) => localDay(noonOf(day) - 24 * 60 * 60 * 1000);

export function Puzzle({ st, update, lang, active, blocked, width, now, setHint, onExit }: ModeProps & { onExit: () => void }) {
  const [msg, setMsg] = useState<{ text: string; color: string } | null>(null);
  const today = localDay(now);
  const run: PuzzleRun | null = st.puzzle;
  const day = st.days[today];
  const dailyStars = day?.puzzle ?? 0;
  // Yesterday's daily, unsolved, can still be finished today (it counts for yesterday). It stays on
  // screen when midnight passes mid-game, and the menu offers it ("y") until it is done or today ends.
  const [resumed, setResumed] = useState<string | null>(null);
  const onScreen = useRef<string | null>(null);
  const leftover = run && run.mode === 'daily' && !run.solved && run.day === dayBefore(today) ? run : null;
  const kept = (r: PuzzleRun | null) => !!r?.day && (r.day === today || (r.day === dayBefore(today) && (resumed === r.day || onScreen.current === r.day)));
  // A finished or stale run is not "in progress": show the menu.
  const live = run && !run.solved && (run.mode === 'practice' || kept(run)) ? run : null;
  const justSolved = run?.solved && (run.mode === 'practice' || kept(run)) ? run : null;
  onScreen.current = (live ?? justSolved)?.mode === 'daily' ? (live ?? justSolved)!.day ?? null : null;

  const act = (fn: (r: PuzzleRun, s: State) => void) =>
    update((s) => {
      const r = s.puzzle as PuzzleRun | null;
      if (!r) return;
      const was = r.solved;
      fn(r, s);
      if (!was && r.solved) {
        const n = stars(r.puzzle, r.prog.length, r.hints);
        s.totals.puzzles++;
        // A daily counts for its own day, also when it is finished after midnight. The panel's clock, not
        // Date.now(): the rest of this tab reads `now`, and a test that sets the time must not depend on the real date.
        if (r.mode === 'daily' && r.day && (r.day === today || r.day === dayBefore(today))) track(s, 'puzzle', noonOf(r.day), n);
        else track(s, 'practice');
        if (n === 3) unlock(s, 'puzzle_perfect');
      }
    });

  const resumeYesterday = () => {
    if (!leftover) return;
    setResumed(leftover.day!);
    setMsg(null);
  };

  const startDaily = () => {
    if (dailyStars) return setMsg({ text: t(lang, 'pz_daily_done', { stars: starText(dailyStars) }), color: 'green' });
    update((s) => {
      const r = s.puzzle as PuzzleRun | null;
      if (!(r && r.mode === 'daily' && r.day === today && !r.solved)) s.puzzle = newPuzzleRun(dailyPuzzle(today), 'daily', Date.now(), today);
    });
    setMsg(null);
  };

  const startPractice = () => {
    if (st.energy < ECON.practiceCost) return setMsg({ text: t(lang, 'gm_poor_any'), color: 'yellow' });
    // Practice follows your level: the more you have solved, the harder it gets.
    const d = (Math.min(3, 1 + Math.floor(st.totals.puzzles / 4)) as Difficulty) || 1;
    update((s) => {
      s.energy -= ECON.practiceCost;
      s.puzzle = newPuzzleRun(generatePuzzle((Date.now() ^ Math.imul(s.totals.puzzles + 7, 2654435761)) >>> 0, d), 'practice', Date.now());
    });
    setMsg(null);
  };

  useKeys(
    (input, key) => {
      if (blocked()) return;
      if (key.escape) return onExit();
      if (live) {
        if (/^[1-9]$/.test(input)) {
          const i = Number(input) - 1;
          if (i >= live.puzzle.buttons.length) return;
          act((r) => void press(r, i));
          setMsg(null);
        } else if (key.backspace || key.delete) {
          act((r) => void undo(r));
          setMsg(null);
        } else if (input === 'r') {
          act((r) => void reset(r));
          setMsg(null);
        } else if (input === 'h') {
          let b: number | null = null;
          act((r) => {
            b = hint(r);
          });
          setMsg(
            b === null
              ? { text: t(lang, 'pz_no_hint'), color: 'yellow' }
              : { text: t(lang, 'pz_hint', { b: `${b + 1} (${live.puzzle.buttons[b].label})` }), color: 'cyan' },
          );
        }
        return;
      }
      if (key.return) startDaily();
      else if (input === 'y') resumeYesterday();
      else if (input === 'p') startPractice();
    },
    { isActive: active },
  );

  const hintText = live ? t(lang, 'pz_keys') : justSolved ? t(lang, 'pz_done_keys') : `${t(lang, 'pz_menu_daily')} · ${t(lang, 'gm_back_hub')}`;
  useHint(setHint, hintText, active);

  const w = width - 1;
  const title = (r: PuzzleRun | null) => (
    <Box width={w}>
      <Box flexGrow={1}>
        <Text wrap="truncate-end">
          <Text bold color="magenta">
            {t(lang, 'pz_title')}
          </Text>
          <Text color="gray"> · {r?.mode === 'practice' ? t(lang, 'pz_practice') : t(lang, 'pz_daily', { n: puzzleNumber(r?.mode === 'daily' && r.day ? r.day : today) })}</Text>
        </Text>
      </Box>
      {r ? <Text color="gray">{t(lang, 'pz_level', { n: r.puzzle.difficulty })}</Text> : null}
    </Box>
  );
  const msgLine = msg ? <Para text={msg.text} width={w} color={msg.color} /> : <Text> </Text>;

  // ---------------------------------------------------------------- playing
  if (live) {
    const p = live.puzzle;
    const labelW = lang === 'zh' ? 6 : 8;
    return (
      <Box flexDirection="column">
        {title(live)}
        <Text> </Text>
        <Text>
          <Text color="gray">{padTo(t(lang, 'pz_goal'), labelW)}</Text>
          <Text bold color="green">
            {stackText(p.target)}
          </Text>
        </Text>
        <Text>
          <Text color="gray">{padTo(t(lang, 'pz_stack'), labelW)}</Text>
          <Text bold color="cyan">
            {stackText(live.stack)}
          </Text>
          <Text color="gray"> {t(lang, 'pz_top')}</Text>
        </Text>
        <Text color="gray" wrap="truncate-end">
          {padTo('', labelW)}
          {live.prog.map((i) => p.buttons[i]?.label).join('  ') || ' '}
        </Text>
        <Text color="gray">
          {padTo('', labelW)}
          {t(lang, 'pz_steps', { n: live.prog.length, p: p.par })}
        </Text>
        <Text> </Text>
        {p.buttons.map((b, i) => (
          <Click key={b.id} onClick={() => pressKey(String(i + 1))}>
            <Text wrap="truncate-end">
              <Text color="cyan">{` ${i + 1}  `}</Text>
              <Text bold>{padTo(b.label, 8)}</Text>
              <Text color="gray">{b.desc[lang]}</Text>
            </Text>
          </Click>
        ))}
        <Text> </Text>
        {live.error ? <Para text={live.error[lang]} width={w} color="red" /> : msgLine}
      </Box>
    );
  }

  // ---------------------------------------------------------------- just solved
  if (justSolved) {
    const n = stars(justSolved.puzzle, justSolved.prog.length, justSolved.hints);
    return (
      <Box flexDirection="column">
        {title(justSolved)}
        <Text> </Text>
        <Text bold color="green">
          {t(lang, 'pz_solved', { stars: starText(n), n: justSolved.prog.length })}
        </Text>
        <Text color="gray">{stackText(justSolved.puzzle.start) + '  →  ' + stackText(justSolved.puzzle.target)}</Text>
        <Text> </Text>
        <Para text={t(lang, 'pz_share', { s: shareText(justSolved, lang) })} width={w} color="cyan" />
        <Text> </Text>
        <Click onClick={() => pressKey('p')}>
          <Text color="gray">{t(lang, 'pz_menu_practice', { c: `${ECON.practiceCost}⚡` })}</Text>
        </Click>
        {msgLine}
      </Box>
    );
  }

  // ---------------------------------------------------------------- menu
  return (
    <Box flexDirection="column">
      {title(null)}
      <Text> </Text>
      <Para text={t(lang, 'pz_intro')} width={w} />
      <Text> </Text>
      {dailyStars ? (
        <Para text={t(lang, 'pz_daily_done', { stars: starText(dailyStars) })} width={w} color="green" />
      ) : (
        <Click onClick={() => pressKey(KEY.enter)}>
          <Text bold color="cyan">
            {t(lang, 'pz_menu_daily')}
          </Text>
        </Click>
      )}
      {leftover ? (
        <Click onClick={() => pressKey('y')}>
          <Text color="cyan">{t(lang, 'pz_menu_yesterday', { n: puzzleNumber(leftover.day!) })}</Text>
        </Click>
      ) : null}
      <Click onClick={() => pressKey('p')}>
        <Text color="cyan">{t(lang, 'pz_menu_practice', { c: `${ECON.practiceCost}⚡` })}</Text>
      </Click>
      <Text> </Text>
      {msgLine}
    </Box>
  );
}
