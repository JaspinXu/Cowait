import React, { useState } from 'react';
import { Box, Text } from 'ink';
import type { Arcade } from '../engine/state.js';
import { localDay } from '../engine/state.js';
import { ECON, price } from '../engine/economy.js';
import { relaxed } from '../config.js';
import { wrapText } from '../text.js';
import { FLOORS } from '../game/engine.js';
import { puzzleNumber } from '../game/stack.js';
import { t, type Key } from '../i18n.js';
import { Para, useHint, type ModeProps, useKeys } from './common.js';
import { Click, KEY, pressKey } from './mouse.js';
import { Dungeon } from './Dungeon.js';
import { Puzzle } from './Puzzle.js';
import { Sprint } from './Sprint.js';
import { Friday } from './Friday.js';
import { DAYS, ENDINGS, WEEKDAY, checkRun } from '../game/friday.js';

const GAMES: { id: Arcade; name: Key; desc: Key }[] = [
  { id: 'friday', name: 'fr_name', desc: 'fr_desc' },
  { id: 'dungeon', name: 'gd_name', desc: 'gd_desc' },
  { id: 'puzzle', name: 'gp_name', desc: 'gp_desc' },
  { id: 'sprint', name: 'gs_name', desc: 'gs_desc' },
];

/** Catches a game screen that throws while drawing, and shows `fallback` instead. */
class GameGuard extends React.Component<{ fallback: React.ReactNode; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function GameCrashed({ lang, active, blocked, width, setHint, onExit }: ModeProps & { onExit: () => void }) {
  useKeys(
    (_input, key) => {
      if (!blocked() && key.escape) onExit();
    },
    { isActive: active },
  );
  useHint(setHint, t(lang, 'gm_crashed_keys'), active);
  return (
    <Box flexDirection="column">
      <Para text={t(lang, 'gm_crashed')} width={width - 1} color="yellow" />
      <Text> </Text>
      <Click onClick={() => pressKey(KEY.esc)}>
        <Text color="cyan">{t(lang, 'gm_crashed_keys')}</Text>
      </Click>
    </Box>
  );
}

/** The Play tab: a short list of games built for waiting, each one key per step. */
export function Game(props: ModeProps) {
  const { st, update, cfg, lang, active, blocked, width, height, now, setHint, setup, setupNotes } = props;
  const [cursor, setCursor] = useState(() => Math.max(0, GAMES.findIndex((g) => g.id === st.arcade)));
  const arcade = st.arcade;

  const openGame = (id: Arcade | null) =>
    update((s) => {
      s.arcade = id;
    });

  useKeys(
    (input, key) => {
      if (blocked() || arcade) return;
      if (/^[1-9]$/.test(input) && Number(input) <= GAMES.length) return openGame(GAMES[Number(input) - 1].id);
      if (key.upArrow || input === 'k') setCursor((c) => (c + GAMES.length - 1) % GAMES.length);
      else if (key.downArrow || input === 'j') setCursor((c) => (c + 1) % GAMES.length);
      else if (key.return) openGame(GAMES[cursor].id);
    },
    { isActive: active && !arcade },
  );

  useHint(setHint, t(lang, 'gm_hub_keys'), active && !arcade);

  const exit = () => openGame(null);
  const screen =
    arcade === 'friday' ? (
      <Friday {...props} onExit={exit} />
    ) : arcade === 'dungeon' ? (
      <Dungeon {...props} onExit={exit} />
    ) : arcade === 'puzzle' ? (
      <Puzzle {...props} onExit={exit} />
    ) : arcade === 'sprint' ? (
      <Sprint {...props} onExit={exit} />
    ) : null;
  // A game that cannot draw its save must not take the panel down with it (Ink exits on an uncaught render error).
  if (screen)
    return (
      <GameGuard key={arcade} fallback={<GameCrashed {...props} onExit={exit} />}>
        {screen}
      </GameGuard>
    );

  // What each game is up to right now: the line that makes you want to go back in.
  const today = localDay(now);
  const cost = (n: number): [string, string] => [t(lang, 'gm_cost', { n }), st.energy >= price(cfg, n) ? 'cyan' : 'gray'];
  const status = (id: Arcade): [string, string] => {
    if (id === 'friday') {
      const r = checkRun(st.friday).run;
      if (r && r.phase !== 'ending') return [t(lang, 'fr_status_day', { d: WEEKDAY[r.day - 1][lang], n: r.day, m: DAYS }), 'yellow'];
      if (st.fridayFree !== today) return [t(lang, 'gm_free_daily'), 'green'];
      return cost(ECON.shiftCost);
    }
    if (id === 'dungeon') {
      const g = st.game;
      if (g && (g.phase === 'battle' || g.phase === 'reward')) return [t(lang, 'gm_floor', { f: g.floor, n: FLOORS }), 'yellow'];
      return cost(cfg.runCost);
    }
    if (id === 'puzzle') {
      const stars = st.days[today]?.puzzle ?? 0;
      const no = `#${puzzleNumber(today)}`;
      return stars ? [`${no} ${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`, 'green'] : [`${no} ${t(lang, 'gm_free_daily')}`, 'yellow'];
    }
    return st.best.wpm ? [`${st.best.wpm} WPM`, 'gray'] : cost(ECON.sprintCost);
  };

  const w = width - 1;
  const puzzleDays = Object.values(st.days).filter((d) => d.puzzle > 0).length;
  const endings = Object.keys(st.endings).length;
  const records = [
    endings ? t(lang, 'gm_rec_endings', { n: endings, m: ENDINGS.length }) : '',
    st.totals.wins ? t(lang, 'gm_rec_wins', { n: st.totals.wins }) : '',
    puzzleDays ? t(lang, 'gm_rec_puzzle', { n: puzzleDays }) : '',
    st.best.wpm ? t(lang, 'gm_rec_wpm', { n: st.best.wpm }) : '',
  ].filter(Boolean);
  // Whoever came straight here to play has not seen the changes tab, where hooking up is explained.
  const hookUp: [string, string][] =
    setup && relaxed(cfg)
      ? [[t(lang, setup === 'hook' ? 'gm_setup_hook' : setup === 'home' ? 'gm_setup_home' : 'gm_setup_wait'), setup === 'wait' ? 'gray' : 'yellow'], ...(setup === 'wait' ? (setupNotes ?? []) : []).map((s): [string, string] => [s, 'yellow'])]
      : [];
  const hookRows = hookUp.flatMap(([s, color]) => wrapText(s, w).map((row): [string, string] => [row, color]));
  // A low pane gives up the blank rows between the games first.
  const gap = 2 + GAMES.length * 3 + hookRows.length + (records.length ? 1 : 0) <= height ? 1 : 0;
  return (
    <Box flexDirection="column">
      <Text bold>{t(lang, 'gm_hub')}</Text>
      <Text> </Text>
      {GAMES.map((g, i) => {
        const on = i === cursor;
        const [right, color] = status(g.id);
        return (
          <Click key={g.id} flexDirection="column" marginBottom={gap} onClick={() => pressKey(String(i + 1))}>
            <Box width={w}>
              <Box flexGrow={1}>
                <Text wrap="truncate-end">
                  <Text color="cyan">{on ? '▸ ' : '  '}</Text>
                  <Text color="cyan">{i + 1} </Text>
                  <Text bold={on}>{t(lang, g.name)}</Text>
                </Text>
              </Box>
              <Text color={color}>{right}</Text>
            </Box>
            <Text color="gray" wrap="truncate-end">
              {'    '}
              {t(lang, g.desc)}
            </Text>
          </Click>
        );
      })}
      {hookRows.map(([row, color], i) => (
        <Text key={i} color={color}>
          {row}
        </Text>
      ))}
      {records.length ? (
        <Text color="gray" wrap="truncate-end">
          {records.join(' · ')}
        </Text>
      ) : null}
    </Box>
  );
}
