import React, { useState } from 'react';
import { Box, Text } from 'ink';
import {
  CARDS,
  ENEMIES,
  FLOORS,
  RELICS,
  REST_HEAL,
  chooseReward,
  endTurn,
  incoming,
  newRun,
  playCard,
  type Intent,
  type PlayResult,
} from '../game/engine.js';
import { settleRun, snapshot } from '../game/meta.js';
import { ECON, price } from '../engine/economy.js';
import type { State } from '../engine/state.js';
import { t, type Lang } from '../i18n.js';
import { Bar, Para, useHint, type ModeProps, useKeys } from './common.js';
import { Click, KEY, pressKey } from './mouse.js';
import stringWidth from 'string-width';

function intentText(it: Intent, lang: Lang): string {
  switch (it.kind) {
    case 'attack':
      return t(lang, 'gm_atk', { d: it.times > 1 ? `${it.dmg}×${it.times}` : it.dmg });
    case 'block':
      return t(lang, 'gm_blk', { a: it.amt });
    case 'recurse':
      return t(lang, 'gm_rec', { b: it.block });
    default:
      return t(lang, 'gm_myst');
  }
}

/** Debug Dungeon: the card roguelike. `onExit` goes back to the game list (the run is kept). */
export function Dungeon({ st, update, cfg, lang, active, blocked, width, height, setHint, onExit }: ModeProps & { onExit: () => void }) {
  const [screen, setScreen] = useState<'main' | 'shop'>('main');
  const [msg, setMsg] = useState('');
  const run = st.game;

  const act = (fn: (s: State) => void) =>
    update((s) => {
      const before = snapshot(s);
      fn(s);
      settleRun(s, before);
    });

  const cost = price(cfg, cfg.runCost);
  const startRun = (overtime = false) => {
    if (st.energy < cost) {
      setMsg(t(lang, 'gm_poor'));
      return;
    }
    act((s) => {
      s.energy -= cost;
      s.game = newRun((Date.now() ^ Math.imul(s.totals.runs + 1, 2654435761)) >>> 0, s.relics, overtime);
      s.totals.runs++;
    });
    setMsg('');
  };

  const buy = (n: number) => {
    const r = RELICS[n];
    if (!r) return;
    if (st.relics.includes(r.id)) return setMsg(t(lang, 'gm_have'));
    if (st.coins < r.price) return setMsg(t(lang, 'gm_poor_coins'));
    update((s) => {
      s.coins -= r.price;
      s.relics.push(r.id);
    });
    setMsg(t(lang, 'gm_bought', { n: r.name[lang] }));
  };

  useKeys(
    (input, key) => {
      if (blocked()) return;
      if (key.escape && screen !== 'shop') return onExit();
      if (screen === 'shop') {
        if (input === 'b' || key.escape) {
          setScreen('main');
          setMsg('');
        } else if (/^[1-9]$/.test(input)) buy(Number(input) - 1);
        return;
      }
      if (run?.phase === 'battle') {
        if (input === 'e') {
          act((s) => endTurn(s.game!, s.relics));
          setMsg('');
        } else if (/^[1-9]$/.test(input)) {
          let res = { ok: true } as PlayResult;
          act((s) => {
            res = playCard(s.game!, Number(input) - 1, s.relics);
          });
          setMsg(res.ok ? '' : res.reason[lang]);
        }
        return;
      }
      if (run?.phase === 'reward') {
        const n = Number(input);
        if (n >= 1 && n <= (run.reward?.length ?? 0) + 1) act((s) => void chooseReward(s.game!, n - 1, s.relics));
        return;
      }
      // Enter, as in every other game; n still works for those who learned it.
      if (key.return || input === 'n') startRun();
      else if (input === 'o') startRun(true);
      else if (input === 's') {
        setScreen('shop');
        setMsg('');
      }
    },
    { isActive: active },
  );

  const hint =
    screen === 'shop'
      ? t(lang, 'gm_back')
      : run?.phase === 'battle'
        ? t(lang, 'gm_keys')
        : run?.phase === 'reward'
          ? t(lang, 'gm_reward_keys')
          : t(lang, 'gm_menu_keys');
  useHint(setHint, hint, active);

  // ⚡ and 💰 are already in the panel header.
  const title = (
    <Text wrap="truncate-end">
      <Text bold color="magenta">
        {t(lang, 'gm_title')}
      </Text>
      {run && (run.phase === 'battle' || run.phase === 'reward') ? (
        <Text color="gray"> · {t(lang, 'gm_floor', { f: run.floor, n: FLOORS })}</Text>
      ) : null}
      {run?.overtime && (run.phase === 'battle' || run.phase === 'reward') ? <Text color="magenta"> · {t(lang, 'gm_overtime_tag')}</Text> : null}
    </Text>
  );
  const msgLine = msg ? <Para text={msg} width={width - 1} color="yellow" /> : <Text> </Text>;

  // ---------------------------------------------------------------- shop
  if (screen === 'shop') {
    const nameW = lang === 'zh' ? 14 : width >= 90 ? 30 : 22;
    return (
      <Box flexDirection="column">
        <Text wrap="truncate-end">
          <Text bold>{t(lang, 'gm_shop_title')}</Text>
          <Text color="gray"> 💰{st.coins}</Text>
        </Text>
        <Text> </Text>
        {RELICS.map((r, i) => {
          const owned = st.relics.includes(r.id);
          return (
            <Click key={r.id} onClick={() => pressKey(String(i + 1))}>
              <Box width={4} flexShrink={0}>
                <Text color="cyan">{i + 1}</Text>
              </Box>
              <Box width={nameW} flexShrink={0}>
                <Text bold={!owned} dimColor={owned} wrap="truncate-end">
                  {r.name[lang]}
                </Text>
              </Box>
              <Box width={8}>
                <Text color={st.coins >= r.price ? 'yellow' : 'gray'}>{r.price}💰</Text>
              </Box>
              <Text dimColor={owned} wrap="truncate-end">
                {r.desc[lang]}
                {owned ? `  [${t(lang, 'gm_have')}]` : ''}
              </Text>
            </Click>
          );
        })}
        <Text> </Text>
        <Para text={t(lang, 'gm_shop_hint')} width={width - 1} color="gray" />
        {msgLine}
      </Box>
    );
  }

  // ---------------------------------------------------------------- battle
  if (run?.phase === 'battle' && run.battle) {
    const b = run.battle;
    const e = b.enemy;
    const def = ENEMIES[e.id];
    const inc = incoming(run);
    const warn = inc === null ? null : inc > 0 ? <Text color="red">{t(lang, 'gm_incoming', { n: inc })}</Text> : <Text color="green">{t(lang, 'gm_safe')}</Text>;
    // The warning is what decides the turn: in a narrow pane it gets a line of its own instead of being cut.
    const rowW = stringWidth(
      `${t(lang, 'gm_you')} HP ${run.hp}/${run.maxHp} ${' '.repeat(12)} ${t(lang, 'gm_block')} ${b.block} ◆◆◆${b.double ? ' ×2' : ''}${b.observed ? ` [${t(lang, 'gm_observed')}]` : ''}  ` +
        (inc === null ? '' : inc > 0 ? t(lang, 'gm_incoming', { n: inc }) : t(lang, 'gm_safe')),
    );
    const warnBelow = warn !== null && rowW > width;
    const logRoom = Math.max(1, height - 13 - b.hand.length - (warnBelow ? 1 : 0));
    const boxW = Math.min(width - 2, 72);
    return (
      <Box flexDirection="column">
        {title}
        <Box flexDirection="column" borderStyle="round" borderColor={def.boss ? 'magenta' : 'red'} paddingX={1} width={boxW}>
          <Text wrap="truncate-end">
            <Text bold color={def.boss ? 'magenta' : 'red'}>
              {def.name[lang]}
            </Text>
            {'  '}HP {e.hp}/{e.maxHp} <Bar value={e.hp} max={e.maxHp} width={12} color="red" />
            {e.block ? <Text color="blue"> {t(lang, 'gm_block')} {e.block}</Text> : null}
            {e.vuln ? <Text color="yellow"> {t(lang, 'gm_vuln', { n: e.vuln })}</Text> : null}
            {e.weak ? <Text color="yellow"> {t(lang, 'gm_weak', { n: e.weak })}</Text> : null}
          </Text>
          <Text wrap="truncate-end">
            <Text color="gray">{t(lang, 'gm_intent')}: </Text>
            <Text bold>{intentText(e.intent, lang)}</Text>
            <Text color="gray">
              {'   '}
              {def.trait[lang]}
            </Text>
          </Text>
        </Box>
        <Text wrap="truncate-end">
          <Text bold>{t(lang, 'gm_you')}</Text> HP {run.hp}/{run.maxHp} <Bar value={run.hp} max={run.maxHp} width={12} color="green" />
          <Text color="blue">
            {' '}
            {t(lang, 'gm_block')} {b.block}
          </Text>
          <Text color="cyan"> {'◆'.repeat(b.focus)}</Text>
          <Text color="gray">{'◇'.repeat(Math.max(0, 3 - b.focus))}</Text>
          {b.double ? <Text color="yellow"> ×2</Text> : null}
          {b.observed ? <Text color="gray"> [{t(lang, 'gm_observed')}]</Text> : null}
          {warnBelow ? null : <Text>{'  '}{warn}</Text>}
        </Text>
        {warnBelow ? warn : null}
        <Text color="gray">{t(lang, 'gm_hand')}</Text>
        {b.hand.map((id, i) => {
          const c = CARDS[id];
          const can = !c.unplayable && c.cost <= b.focus;
          return (
            <Click key={i} onClick={() => pressKey(String(i + 1))}>
              <Box width={4}>
                <Text color={can ? 'cyan' : 'gray'}>{i + 1}</Text>
              </Box>
              <Box width={lang === 'zh' ? 14 : 20}>
                <Text bold={can} dimColor={!can}>
                  {c.name[lang]}
                </Text>
              </Box>
              <Box width={5}>
                <Text color={can ? 'cyan' : 'gray'}>{c.unplayable ? '-' : `${c.cost}◆`}</Text>
              </Box>
              <Text dimColor={!can} wrap="truncate-end">
                {c.desc[lang]}
              </Text>
            </Click>
          );
        })}
        <Box flexDirection="column" marginTop={1}>
          {run.log.slice(-logRoom).map((m, i) => (
            <Text key={i} color="gray" wrap="truncate-end">
              · {m[lang]}
            </Text>
          ))}
        </Box>
        {msgLine}
      </Box>
    );
  }

  // ---------------------------------------------------------------- reward
  if (run?.phase === 'reward' && run.reward) {
    return (
      <Box flexDirection="column">
        {title}
        <Text> </Text>
        <Text color="green">{run.log[run.log.length - 1]?.[lang]}</Text>
        <Text bold>{t(lang, 'gm_reward')}</Text>
        {run.reward.map((id, i) => {
          const c = CARDS[id];
          return (
            <Click key={id} onClick={() => pressKey(String(i + 1))}>
              <Box width={4}>
                <Text color="cyan">{i + 1}</Text>
              </Box>
              <Box width={lang === 'zh' ? 14 : 20}>
                <Text bold color={c.rarity === 'rare' ? 'yellow' : undefined}>
                  {c.name[lang]}
                </Text>
              </Box>
              <Box width={5}>
                <Text color="cyan">{c.cost}◆</Text>
              </Box>
              <Text wrap="truncate-end">{c.desc[lang]}</Text>
            </Click>
          );
        })}
        <Click onClick={() => pressKey(String(run.reward!.length + 1))}>
          <Text>
            <Text color="cyan">{t(lang, 'gm_rest', { k: String(run.reward.length + 1).padEnd(3), n: REST_HEAL })}</Text>
            <Text color="gray">
              {'   '}❤ {run.hp}/{run.maxHp}
            </Text>
          </Text>
        </Click>
        {msgLine}
      </Box>
    );
  }

  // ---------------------------------------------------------------- menu / result
  const owned = st.relics.map((id) => RELICS.find((r) => r.id === id)?.name[lang]).filter(Boolean);
  return (
    <Box flexDirection="column">
      {title}
      <Text> </Text>
      {run?.phase === 'dead' ? <Text color="red">{t(lang, 'gm_dead', { f: run.floor })}</Text> : null}
      {run?.phase === 'victory' ? <Text color="green">{t(lang, 'gm_victory', { e: ECON.winEnergy * (run.overtime ? 2 : 1) })}</Text> : null}
      {!run ? (
        <>
          <Para text={t(lang, 'gm_intro')} width={width - 1} />
          <Para text={t(lang, 'gm_intro2')} width={width - 1} color="gray" />
        </>
      ) : null}
      <Text> </Text>
      <Para text={owned.length ? t(lang, 'gm_owned', { list: owned.join(lang === 'zh' ? '、' : ', ') }) : t(lang, 'gm_owned_none')} width={width - 1} color="gray" />
      <Text color="gray">{t(lang, 'gm_record', { w: st.totals.wins, f: st.totals.bestFloor, r: st.totals.runs })}</Text>
      <Text> </Text>
      <Box>
        <Click flexShrink={0} onClick={() => pressKey(KEY.enter)}>
          <Text color={st.energy >= cost ? 'cyan' : 'gray'} bold>
            {t(lang, 'gm_new', { c: cfg.runCost })}
          </Text>
        </Click>
        <Text color="gray">{'   '}</Text>
        <Click flexShrink={0} onClick={() => pressKey('s')}>
          <Text color="cyan">{t(lang, 'gm_shop')}</Text>
        </Click>
      </Box>
      <Click onClick={() => pressKey('o')}>
        <Para text={t(lang, 'gm_overtime', { c: cfg.runCost })} width={width - 1} color="magenta" />
      </Click>
      {msgLine}
    </Box>
  );
}
