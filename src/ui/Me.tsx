import React, { useState } from 'react';
import { Box, Text } from 'ink';
import { ACHIEVEMENTS, weekKey, weekStats } from '../engine/progress.js';
import { localDay } from '../engine/state.js';
import { relaxed, type Config } from '../config.js';
import { appVersion } from '../runtime.js';
import { saidOf, t, pct, type Key } from '../i18n.js';
import stringWidth from 'string-width';
import { Para, useHint, useRefState, type ModeProps, useKeys } from './common.js';
import { Click, pressKey } from './mouse.js';
import { Today } from './Today.js';

type Screen = 'main' | 'achievements' | 'settings';

type Toggle = { key: keyof Config; label: Key; value: (c: Config) => string; next: (c: Config) => Config };

export const REPO = 'github.com/JaspinXu/Cowait';

export function Me(props: ModeProps) {
  const { st, cfg, lang, active, blocked, width, height, now, setHint, setCfg } = props;
  const [screen, setScreen, screenRef] = useRefState<Screen>('main');
  const [cursor, setCursor] = useState(0);
  const [scroll, setScroll] = useState(0);

  const onOff = (v: boolean) => t(lang, v ? 'on' : 'off');
  const toggles: Toggle[] = [
    { key: 'style', label: 'set_style', value: (c) => t(lang, relaxed(c) ? 'set_style_relax' : 'set_style_review'), next: (c) => ({ ...c, style: relaxed(c) ? 'review' : 'relax' }) },
    { key: 'lang', label: 'set_lang', value: () => t(lang, 'set_lang_v'), next: (c) => ({ ...c, lang: lang === 'zh' ? 'en' : 'zh' }) },
    { key: 'bell', label: 'set_bell', value: (c) => onOff(c.bell), next: (c) => ({ ...c, bell: !c.bell }) },
    { key: 'autoMode', label: 'set_auto', value: (c) => onOff(c.autoMode), next: (c) => ({ ...c, autoMode: !c.autoMode }) },
    { key: 'feedback', label: 'set_feedback', value: (c) => onOff(c.feedback), next: (c) => ({ ...c, feedback: !c.feedback }) },
    { key: 'promptTitles', label: 'set_titles', value: (c) => onOff(c.promptTitles), next: (c) => ({ ...c, promptTitles: !c.promptTitles }) },
    { key: 'motion', label: 'set_motion', value: (c) => onOff(c.motion !== false), next: (c) => ({ ...c, motion: c.motion === false }) },
    { key: 'mouse', label: 'set_mouse', value: (c) => onOff(c.mouse !== false), next: (c) => ({ ...c, mouse: c.mouse === false }) },
    { key: 'updateCheck', label: 'set_update', value: (c) => onOff(c.updateCheck), next: (c) => ({ ...c, updateCheck: !c.updateCheck }) },
  ];

  const open = (s: Screen) => {
    setScreen(s);
    setCursor(0);
    setScroll(0);
  };

  const achRows = Math.max(3, height - 2);
  const unlocked = ACHIEVEMENTS.filter((a) => st.achievements[a.id]);

  useKeys(
    (input, key) => {
      if (blocked()) return;
      const sc = screenRef.current;
      if (sc !== 'main' && (key.escape || input === 'b')) return open('main');
      if (sc === 'main') {
        if (input === 'c') open('achievements');
        else if (input === 's') open('settings');
      } else if (sc === 'settings') {
        if (key.upArrow || input === 'k') setCursor((c) => (c + toggles.length - 1) % toggles.length);
        else if (key.downArrow || input === 'j') setCursor((c) => (c + 1) % toggles.length);
        else if (key.return || input === ' ') setCfg(toggles[cursor].next(cfg));
      } else if (sc === 'achievements') {
        const max = Math.max(0, ACHIEVEMENTS.length - Math.floor(achRows / 2));
        if (key.downArrow || input === 'j') setScroll((x) => Math.min(max, x + 1));
        else if (key.upArrow || input === 'k') setScroll((x) => Math.max(0, x - 1));
      }
    },
    { isActive: active },
  );

  const hint = screen === 'main' ? t(lang, 'me_keys') : screen === 'settings' ? t(lang, 'set_keys') : t(lang, 'ach_keys');
  useHint(setHint, hint, active);

  const w = width - 1;

  // ---------------------------------------------------------------- settings
  if (screen === 'settings') {
    // Values line up one column after the longest label; a label too long for the pane wraps
    // under itself instead of being cut and running into its value.
    const valueW = Math.max(...toggles.map((x) => stringWidth(x.value(cfg))));
    const labelW = Math.max(8, Math.min(w - 2 - valueW, Math.max(...toggles.map((x) => stringWidth(t(lang, x.label)))) + 2));
    return (
      <Box flexDirection="column">
        <Text bold>{t(lang, 'set_title')}</Text>
        <Text> </Text>
        {toggles.map((x, i) => {
          const on = i === cursor;
          // A click picks the row and flips it, like ↑↓ then Enter.
          return (
            <Click
              key={x.key}
              onClick={() => {
                setCursor(i);
                setCfg(x.next(cfg));
              }}
            >
              <Box width={2} flexShrink={0}>
                <Text color="cyan">{on ? '▸ ' : '  '}</Text>
              </Box>
              <Box width={labelW} flexShrink={0}>
                <Para text={t(lang, x.label)} width={labelW - 1} bold={on} />
              </Box>
              <Text color={on ? 'cyan' : 'gray'}>{x.value(cfg)}</Text>
            </Click>
          );
        })}
      </Box>
    );
  }

  // ---------------------------------------------------------------- achievements
  if (screen === 'achievements') {
    const shown = ACHIEVEMENTS.slice(scroll, scroll + Math.floor(achRows / 2));
    return (
      <Box flexDirection="column">
        <Text bold>{t(lang, 'ach_title', { n: unlocked.length, m: ACHIEVEMENTS.length })}</Text>
        {shown.map((a) => {
          const got = !!st.achievements[a.id];
          return (
            <Box key={a.id} flexDirection="column">
              <Text wrap="truncate-end">
                <Text color={got ? 'yellow' : 'gray'}>{got ? '🏆 ' : '·  '}</Text>
                <Text bold={got} color={got ? undefined : 'gray'}>
                  {a.name[lang]}
                </Text>
              </Text>
              <Text color="gray" wrap="truncate-end">
                {'   '}
                {saidOf(a.desc[lang])}
                {got ? `  ${localDay(st.achievements[a.id])}` : ''}
              </Text>
            </Box>
          );
        })}
      </Box>
    );
  }

  // ---------------------------------------------------------------- main
  const r = weekStats(st, weekKey(now));
  const latest = [...unlocked].sort((a, b) => st.achievements[b.id] - st.achievements[a.id])[0];
  return (
    <Box flexDirection="column">
      <Today st={st} lang={lang} width={w} now={now} relax={relaxed(cfg)} />
      <Text> </Text>
      <Text color="gray" wrap="truncate-end">
        {r.files === 0 ? t(lang, 'me_week_none') : relaxed(cfg) ? t(lang, 'me_week_rest', { t: r.turns, f: r.files }) : t(lang, 'me_week', { t: r.turns, p: pct(r.coverage) })}
      </Text>
      <Click onClick={() => pressKey('c')}>
        <Text wrap="truncate-end">
          <Text>{t(lang, 'me_ach', { n: unlocked.length, m: ACHIEVEMENTS.length })}</Text>
          {latest ? <Text color="gray"> · {t(lang, 'me_ach_recent', { name: latest.name[lang] })}</Text> : null}
        </Text>
      </Click>
      {/* Wrapped, not cut: the repository address is the one part worth copying. */}
      <Para text={t(lang, 'me_about', { v: appVersion(), repo: REPO })} width={w} color="gray" />
    </Box>
  );
}
