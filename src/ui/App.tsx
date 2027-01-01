import React, { useEffect, useRef, useState } from 'react';
import stringWidth from 'string-width';
import os from 'node:os';
import path from 'node:path';
import { Box, Text, useApp, useStdout } from 'ink';
import type { Config } from '../config.js';
import { relaxed, saveConfig } from '../config.js';
import { applyEvents, sweep, type Signal } from '../engine/reducer.js';
import { busySessions, pendingCards, recordNote, turnByKey, waitingNotes, type State } from '../engine/state.js';
import { readNewEvents, rotateIfLarge, saveState, takeDeckRequest, takeQuitRequest } from '../engine/store.js';
import { chooseMode, modesFor, predictWait, type Mode } from '../engine/predict.js';
import { ACHIEVEMENT_ENERGY, QUEST_ENERGY, recapDue, settleProgress, streak, track, weekKey, type ProgressEvent, type Recap } from '../engine/progress.js';
import { addNote } from '../feedback.js';
import type { Scope } from '../install.js';
import { normPath, within } from '../paths.js';
import { errorCode } from '../fsutil.js';
import { PANEL_MIN_COLS } from '../runtime.js';
import { PIP_H, WithPip, pipFits } from './Pip.js';
import { setAgents, setResting, t, fmtDur, helpContent, pct, type Key, type Lang } from '../i18n.js';
import { justUndone, Review } from './Review.js';
import { Learn } from './Learn.js';
import { Game } from './Game.js';
import { Me } from './Me.js';
import { Phone } from './Phone.js';
import { phone } from '../phone.js';
import type { AgentId } from '../agents.js';
import { installTool, toolChoices, toolFiles, toolNames, trustStep } from '../tools.js';
import { InputLine, Para, fit, newNoteId, useLine, useRefState, type ModeProps, useKeys } from './common.js';
import { splitByWidth, wrapText } from '../text.js';
import { Click, HintBar, KEY, guardTyping, pressKey, setMouseReporting, watchMouse } from './mouse.js';

type Alert = { kind: 'done' | 'attention'; text: string; sub?: string; turn?: string; /** Done, but the tests fail. */ bad?: boolean };
export type Toast = { text: string; color: string; kind: 'feedback' | 'reward' };
type Overlay = 'welcome' | 'style' | 'recap' | 'help' | null;

/** Changes folded from the event log are written to disk at most this often (the log can replay them). */
const SAVE_EVERY_MS = 3000;
const FEEDBACK_MS = 2500;
const REWARD_MS = 3500;
/** Events older than this are history being caught up on (panel restarted): fold them in silently. */
const STALE_MS = 15_000;
/**
 * A toast wraps instead of being cut: a cut explanation or command explains nothing. Texts are
 * written to take two lines at most in a 60-column pane; a narrower one may need a third.
 */
const TOAST_LINES = 3;
/** Rows a tab keeps before its first-visit tip gets any: what the review tab has on top, three rows of a change, and the line below. */
const MIN_BODY = 8;

/**
 * Can "hook up this project" work here? Claude Code reads a project's settings only for sessions
 * started in that project, so hooks written in the home folder (where a new pane usually opens)
 * or a drive root would reach no project at all.
 */
export function projectFolder(cwd: string, home = os.homedir()): boolean {
  const dir = path.resolve(cwd);
  return path.parse(dir).root !== dir && normPath(dir) !== normPath(path.resolve(home));
}

/** A folder for one line of `room` columns: the home folder as ~, and the end kept when it is too long. */
function shortPath(p: string, room: number): string {
  const home = os.homedir();
  const s = home && within(p, home) ? '~' + p.slice(home.length) : p;
  if (stringWidth(s) <= room) return s;
  if (room < 8) return '';
  const chars = Array.from(s);
  let tail = '';
  for (let i = chars.length - 1; i >= 0 && stringWidth(chars[i] + tail) <= room - 1; i--) tail = chars[i] + tail;
  return '…' + tail;
}

/**
 * Rewards that arrive together (a quest, the achievement it unlocks, a level) show as one toast while
 * they fit on two lines, instead of one after another: a queue of them hid the footer's keys for ten seconds.
 */
export function mergeRewards(first: Toast, queue: Toast[], width: number): { toast: Toast; taken: number } {
  if (first.kind !== 'reward') return { toast: first, taken: 0 };
  let text = first.text;
  let taken = 0;
  for (const q of queue) {
    if (q.kind !== 'reward' || q.color !== first.color) break;
    const joined = `${text} · ${q.text}`;
    if (wrapText(joined, width).length > 2) break;
    text = joined;
    taken++;
  }
  return { toast: { ...first, text }, taken };
}

export function toastLines(text: string, width: number): string[] {
  const lines = wrapText(text, width);
  if (lines.length <= TOAST_LINES) return lines;
  const kept = lines.slice(0, TOAST_LINES);
  kept[TOAST_LINES - 1] = splitByWidth(kept[TOAST_LINES - 1], width - 1)[0] + '…';
  return kept;
}

export interface AppProps {
  cfg: Config;
  /** Language to use while the config says "auto". */
  lang: Lang;
  initial: State;
  daily: number;
  /** Poll interval for new hook events. */
  pollMs?: number;
  /** The coding agents on this machine (default: Claude Code only). */
  tools?: AgentId[];
  /** Those with Cowait's hooks in the user's or this project's settings. */
  hookedIn?: AgentId[];
  /** Nothing is hooked up yet: show how to connect Cowait to Claude Code. */
  setupHint?: boolean;
  /** Cowait's hooks are in the user's or this project's settings (default: the opposite of setupHint). */
  hooked?: boolean;
  /** The project folder the panel was opened in (where "hook up this project" writes). */
  cwd?: string;
  /** Resolves to a line announcing a newer version, if there is one. */
  checkUpdate?: () => Promise<{ version: string; command: string } | null>;
  /** This is the demo: 'back' if quitting returns to the real panel. */
  demo?: 'quit' | 'back';
  /** The welcome screen asked to see the demo first: called just before the panel exits. */
  onDemo?: () => void;
  /** Run from npx's throwaway folder: the demo is what this run is for, and hooking up needs an install first. */
  trial?: boolean;
  /** `cowait close` asked it to quit: called just before the panel exits, so a demo does not hand back to the real panel. */
  onClose?: () => void;
  /** What the panel did on start that the user should hear about (hooks brought up to date, progress restored): one toast each. */
  notice?: string | string[];
}

function useSize() {
  const { stdout } = useStdout();
  const [size, setSize] = useState({ cols: stdout.columns || 100, rows: stdout.rows || 30 });
  useEffect(() => {
    const on = () => setSize({ cols: stdout.columns || 100, rows: stdout.rows || 30 });
    stdout.on('resize', on);
    return () => {
      stdout.off('resize', on);
    };
  }, [stdout]);
  return size;
}

/** Where a free-form note should go: the session Claude is working in now, else the last active one. */
/**
 * Who a note from the bar is for: the busiest live session; once Claude has quit (`claude -p`
 * ends its session at once), the project of its last turn; before any turn, the folder the panel
 * runs in. Never no project at all: a note without one would go to Claude in any project.
 */
export function noteTarget(s: State, here = process.cwd()): { sid?: string; cwd?: string; dir?: string } {
  const all = Object.entries(s.sessions);
  if (!all.length) {
    const last = s.turns.reduce<State['turns'][number] | undefined>((a, m) => (!a || m.start > a.start ? m : a), undefined);
    return { cwd: last?.cwd || here };
  }
  const [sid, pick] = [...all].sort(([, a], [, b]) => Number(b.status !== 'idle') - Number(a.status !== 'idle') || b.lastAt - a.lastAt)[0];
  const many = new Set(all.map(([, x]) => normPath(x.cwd))).size > 1;
  return { sid, cwd: pick.cwd || undefined, dir: many && pick.cwd ? path.basename(pick.cwd) : undefined };
}

/** A line on what a tab is for, the first time you open it. */
const TIPS: Partial<Record<Mode, Key>> = { review: 'tip_review', game: 'tip_game', learn: 'tip_learn', me: 'tip_me' };

/** In the middle of something on the Play tab that a tab switch would interrupt (a fight, a conversation). */
const inFight = (m: Mode, s: State) =>
  m === 'game' &&
  ((s.arcade === 'dungeon' && (s.game?.phase === 'battle' || s.game?.phase === 'reward')) ||
    (s.arcade === 'friday' && (s.friday?.phase === 'card' || s.friday?.phase === 'react' || s.friday?.phase === 'ending')));

function Help({ lang, width }: { lang: Lang; width: number }) {
  const h = helpContent(lang);
  const keyW = lang === 'zh' ? 9 : 11;
  return (
    <Box flexDirection="column" width={width}>
      <Para text={h.intro} width={width} />
      {h.sections.map((sec) => (
        <Box key={sec.title} flexDirection="column" marginTop={1}>
          <Text bold>{sec.title}</Text>
          {sec.rows.map(([k, d]) => (
            <Box key={k}>
              <Box width={keyW} flexShrink={0}>
                <Text color="cyan">{k}</Text>
              </Box>
              <Para text={d} width={width - keyW} />
            </Box>
          ))}
        </Box>
      ))}
    </Box>
  );
}

function Welcome({ lang, width, height, hooked, tools, other, cwd, inProject, trial, motion }: { lang: Lang; width: number; height: number; hooked: boolean; tools: AgentId[]; other?: AgentId[]; cwd: string; inProject: boolean; trial: boolean; motion: boolean }) {
  const steps: [string, string][] = [
    [t(lang, 'wl_s1'), t(lang, 'wl_s1_d')],
    [t(lang, 'wl_s2'), t(lang, 'wl_s2_d')],
    [t(lang, 'wl_s3'), t(lang, 'wl_s3_d')],
  ];
  const labW = lang === 'zh' ? 4 : 6;
  const keyW = 8;
  const here = t(lang, 'wl_here');
  const folder = shortPath(cwd, width - keyW - stringWidth(here) - 2);
  // [key shown, key pressed, text, grey after it, a grey line under it]; the first one is the way on.
  const opts: [string, string, string, string?, string?][] = trial
    ? [['Enter', KEY.enter, t(lang, 'wl_demo')]]
    : hooked
      ? [['Enter', KEY.enter, t(lang, 'wl_start')]]
      : inProject
        ? [
            ['Enter', KEY.enter, here, folder, t(lang, 'wl_here_d', { files: toolFiles(tools, 'project', lang) })],
            ['g', 'g', t(lang, 'wl_global', { files: toolFiles(tools, 'user', lang) })],
          ]
        : // The home folder is no project: there is no "this project" to offer.
          [['g', 'g', t(lang, 'wl_global', { files: toolFiles(tools, 'user', lang) })]];
  // More than one coding agent here: `a` goes through them.
  if (!hooked && !trial && other) opts.push(['a', 'a', t(lang, 'wl_tool', { tools: toolNames(other, lang) })]);
  if (!trial) opts.push(['d', 'd', t(lang, 'wl_demo')]);
  if (!hooked && !trial) opts.push(['Esc', KEY.esc, t(lang, 'wl_later')]);
  opts.push(['L', 'L', t(lang, 'wl_lang')]);
  const status = t(lang, trial ? 'wl_trial' : hooked ? 'wl_ready' : inProject ? 'wl_connect' : 'wl_home', { tools: toolNames(tools, lang) });
  // Every choice must be on screen in a 60×26 split and an 80×24 terminal: a pane too short for
  // everything keeps the choices and drops the introduction.
  const lines = (s: string, w: number) => wrapText(s, w).length;
  const textW = pipFits(width) ? width - PIP_H * 2 - 2 : width;
  const introH = 1 + lines(t(lang, 'wl_lead'), textW) + 1 + steps.reduce((n, [, d]) => n + lines(d, textW - labW), 0);
  const choicesH = lines(status, width) + (trial ? 1 : 0) + opts.reduce((n, o) => n + lines(o[2], width - keyW) + (o[4] ? lines(o[4], width - keyW) : 0), 0);
  const intro = Math.max(introH, pipFits(width) ? PIP_H : 0) + 1 + choicesH <= height;
  const title = (
    <Text bold color="cyan">
      {t(lang, 'wl_title')}
    </Text>
  );
  return (
    <Box flexDirection="column" width={width}>
      {intro ? (
        <Box marginBottom={1}>
          <WithPip width={width} motion={motion} mood="smile">
            {(w) => (
              <>
                {title}
                <Para text={t(lang, 'wl_lead')} width={w} />
                <Text> </Text>
                {steps.map(([k, d]) => (
                  <Box key={k}>
                    <Box width={labW} flexShrink={0}>
                      <Text bold color="cyan">
                        {k}
                      </Text>
                    </Box>
                    <Para text={d} width={w - labW} />
                  </Box>
                ))}
              </>
            )}
          </WithPip>
        </Box>
      ) : (
        title
      )}
      <Para text={status} width={width} color={hooked && !trial ? 'green' : 'yellow'} bold={!hooked} />
      {trial ? <Text bold>{'npm install -g cowait-cli'}</Text> : null}
      {/* Each choice is a whole clickable row, its key drawn as a key cap on the left. */}
      {opts.map(([k, press, text, after, more], i) => (
        <Click key={k} onClick={() => pressKey(press)}>
          <Box width={keyW} flexShrink={0}>
            <Text inverse bold={i === 0} color={i === 0 ? 'cyan' : 'gray'}>
              {` ${k} `}
            </Text>
          </Box>
          <Box flexDirection="column">
            <Text>
              <Para text={text} width={width - keyW} color={i === 0 ? undefined : 'gray'} bold={i === 0} />
              {after ? <Text color="gray">{`  ${after}`}</Text> : null}
            </Text>
            {more ? <Para text={more} width={width - keyW} color="gray" /> : null}
          </Box>
        </Click>
      ))}
    </Box>
  );
}

/** The one question: what is the panel for, while Claude works? `at` is the marked answer (0: rest, the default). */
function StyleQuestion({ lang, width, height, at, motion, onPick }: { lang: Lang; width: number; height: number; at: number; motion: boolean; onPick: (i: number) => void }) {
  const answers: [Key, Key][] = [
    ['style_relax', 'style_relax_d'],
    ['style_review', 'style_review_d'],
  ];
  // Both answers must be readable in the shortest pane: Pip only comes along when there is room.
  const need = 1 + answers.reduce((n, [, d]) => n + 2 + wrapText(t(lang, d), width - 4).length, 0) + PIP_H;
  const ask = (w: number) => (
    <>
      <Para text={t(lang, 'style_ask')} width={w} bold />
      <Para text={t(lang, 'style_later')} width={w} color="gray" />
    </>
  );
  return (
    <Box flexDirection="column" width={width}>
      {need <= height ? (
        <WithPip width={width} motion={motion} mood="smile">
          {(w) => ask(w)}
        </WithPip>
      ) : (
        ask(width)
      )}
      <Text> </Text>
      {answers.map(([name, desc], i) => (
        <Click key={name} flexDirection="column" marginBottom={1} onClick={() => onPick(i)}>
          <Text>
            <Text color="cyan">{i === at ? '▸ ' : '  '}</Text>
            <Text color="cyan">{i + 1} </Text>
            <Text bold={i === at}>{t(lang, name)}</Text>
          </Text>
          <Box marginLeft={4}>
            <Para text={t(lang, desc)} width={width - 4} color="gray" />
          </Box>
        </Click>
      ))}
    </Box>
  );
}

function RecapView({ r, lang, width, relax }: { r: Recap; lang: Lang; width: number; relax: boolean }) {
  const md = (d: string) => d.slice(5).replace('-', '/');
  const end = new Date(Number(r.week.slice(0, 4)), Number(r.week.slice(5, 7)) - 1, Number(r.week.slice(8, 10)) + 6);
  const to = `${String(end.getMonth() + 1).padStart(2, '0')}/${String(end.getDate()).padStart(2, '0')}`;
  const verdict = relax && r.turns > 0 ? 'rc_rest' : r.files === 0 ? (r.learned > 0 ? 'rc_none' : 'rc_quiet') : (r.coverage ?? 0) >= 0.8 ? 'rc_hi' : (r.coverage ?? 0) >= 0.5 ? 'rc_mid' : 'rc_lo';
  return (
    <Box flexDirection="column" width={width}>
      <Text bold color="cyan">
        {t(lang, 'rc_title', { from: md(r.week), to })}
      </Text>
      <Text> </Text>
      <Para text={t(lang, 'rc_turns', { n: r.turns, f: r.files })} width={width} />
      {r.files > 0 && !relax ? <Para text={t(lang, 'rc_read', { r: r.read, p: pct(r.coverage) })} width={width} color={(r.coverage ?? 0) >= 0.5 ? 'green' : 'yellow'} /> : null}
      {relax && r.flagged + r.notes + r.learned === 0 ? null : <Para text={t(lang, 'rc_notes', { f: r.flagged, n: r.notes, l: r.learned })} width={width} />}
      <Para text={t(lang, 'rc_days', { n: r.activeDays, xp: r.xp })} width={width} />
      <Text> </Text>
      <Para text={t(lang, verdict)} width={width} color="magenta" />
    </Box>
  );
}

export function App({ cfg: initialCfg, lang: autoLang, initial, daily, pollMs = 400, tools: found = ['claude'], hookedIn = [], setupHint = false, hooked: hookedAtStart, cwd = process.cwd(), checkUpdate, demo, onDemo, trial = false, onClose, notice }: AppProps) {
  const { exit } = useApp();
  const { cols, rows } = useSize();
  const widthRef = useRef(cols);
  widthRef.current = cols;
  // Too narrow to draw: only a message shows, so keys must not act unseen (q still quits).
  const narrowRef = useRef(false);
  narrowRef.current = cols < PANEL_MIN_COLS;
  const [cfg, setCfgState] = useState(initialCfg);
  const lang: Lang = cfg.lang === 'zh' || cfg.lang === 'en' ? cfg.lang : autoLang;
  const relax = relaxed(cfg);
  setResting(relax);
  const modes = modesFor(cfg);
  const [st, setSt] = useState(initial);
  const ref = useRef(initial);
  const [now, setNow] = useState(Date.now());
  const [mode, setMode] = useState<Mode>(() => chooseMode(initial, initialCfg, predictWait(initial.history)));
  const autoRef = useRef(initialCfg.autoMode);
  autoRef.current = cfg.autoMode;
  // The key handler reads these through refs: a key that arrives before the next render must
  // see the alert or overlay it has just closed as closed (pitfall 1 in docs/pitfalls.md).
  const [alert, setAlert, alertRef] = useRefState<Alert | null>(null);
  const [toast, setToastState] = useState<Toast | null>(null);
  const toastRef = useRef<Toast | null>(null);
  const setToast = (x: Toast | null) => {
    toastRef.current = x;
    setToastState(x);
  };
  const toastQueue = useRef<Toast[]>([]);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [recap] = useState<Recap | null>(() => (initial.onboarded ? recapDue(initial) : null));
  // Not asked yet what the panel is for (a new user after the welcome, everyone else once after updating).
  const afterWelcome = (): Overlay => (cfgRef.current.style === '' ? 'style' : recap ? 'recap' : null);
  const [overlay, setOverlay, overlayRef] = useRefState<Overlay>(!initial.onboarded ? 'welcome' : initialCfg.style === '' ? 'style' : recap ? 'recap' : null);
  // Someone who has been reading the changes all along is offered that first; anyone else, a break.
  const [answer, setAnswer, answerRef] = useRefState(initial.totals.reviewed + initial.totals.flagged >= 10 ? 1 : 0);
  const [hooked, setHooked] = useState(hookedAtStart ?? !setupHint);
  // Which of the coding agents here the setup keys hook up: `a` on the welcome screen goes through them.
  const [choices] = useState(() => (hookedIn.length ? [hookedIn] : toolChoices(found)));
  const [choice, setChoice, choiceRef] = useRefState(0);
  const tools = choices[choice % choices.length];
  const [trustNotes, setTrustNotes] = useState<string[]>([]);
  // Whose name the texts say: the session you would write to, else the last turn's, else the one being set up.
  const talkingTo = noteTarget(st).sid;
  const lastTurn = st.turns[st.turns.length - 1];
  setAgents(talkingTo ? (st.sessions[talkingTo]?.agent ?? 'claude') : lastTurn ? (lastTurn.agent ?? 'claude') : tools[0], st.agents);
  const [inProject] = useState(() => projectFolder(cwd));
  const [typing, setTyping] = useState(false);
  const typingRef = useRef(false);
  typingRef.current = typing;
  // Update the ref immediately so keys arriving before the next render see it.
  const setTypingNow = (v: boolean) => {
    const opens = v && !typingRef.current;
    typingRef.current = v;
    setTyping(v);
    // Under an open text box stands what Enter does there: no word about the key before it covers that, and rewards wait.
    if (opens) toastQueue.current = toastQueue.current.filter((x) => x.kind !== 'feedback');
    if (opens && toastTimer.current) {
      clearTimeout(toastTimer.current);
      toastTimer.current = undefined;
      if (toastRef.current?.kind === 'reward') toastQueue.current.unshift(toastRef.current);
      pump();
    } else if (!v) setTimeout(() => aliveRef.current && pump(), 0); // what the text did is said first
  };
  const [hint, setHint] = useState('');
  const [focusTurn, setFocusTurn] = useState<string | null>(null);
  const places = useRef(new Map<string, unknown>()).current;
  // While you rest, the changes are a detour: where Enter on the one-line result took you from.
  const cameFrom = useRef<Mode | null>(null);
  useEffect(() => {
    if (mode !== 'review') cameFrom.current = null;
  }, [mode]);
  /** The tab to go to when it is time to move on. */
  const nextMode = (s: State, cwd?: string): Mode =>
    (relaxed(cfgRef.current) && cameFrom.current) || chooseMode(s, cfgRef.current, predictWait(s.history, cwd));
  const note = useLine();
  /** Who the note being typed is for: whoever it was when the line opened, whatever starts or stops meanwhile. */
  const noteTo = useRef<ReturnType<typeof noteTarget>>({});
  const lastSweep = useRef(0);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  // ---------------------------------------------------------------- toasts
  // Feedback (✓ +1⚡) replaces feedback right away; rewards (quests, achievements) queue up.
  const pump = () => {
    if (toastTimer.current) return;
    const at = typingRef.current ? toastQueue.current.findIndex((x) => x.kind === 'feedback') : 0;
    const [head] = at < 0 ? [] : toastQueue.current.splice(at, 1);
    if (!head) {
      setToast(null);
      return;
    }
    const { toast: next, taken } = mergeRewards(head, toastQueue.current, widthRef.current - 1);
    toastQueue.current.splice(0, taken);
    setToast(next);
    toastTimer.current = setTimeout(
      () => {
        toastTimer.current = undefined;
        pump();
      },
      next.kind === 'reward' ? REWARD_MS + taken * 1000 : FEEDBACK_MS,
    );
  };
  const aliveRef = useRef(true);
  const pushToast = (x: Toast) => {
    if (!aliveRef.current) return;
    if (x.kind === 'feedback') {
      toastQueue.current = [x, ...toastQueue.current.filter((q) => q.kind !== 'feedback')];
      // Replace a feedback toast on screen at once; a reward toast finishes first.
      if (toastTimer.current && toastRef.current?.kind !== 'reward') {
        clearTimeout(toastTimer.current);
        toastTimer.current = undefined;
      }
    } else toastQueue.current.push(x);
    pump();
  };
  const showToast = (text: string, color = 'green') => pushToast({ text, color, kind: 'feedback' });
  const celebrate = (evs: ProgressEvent[]) => {
    for (const e of evs) {
      const text =
        e.type === 'quest'
          ? t(lang, 'quest_done', { q: e.label[lang], e: QUEST_ENERGY })
          : e.type === 'quests_all'
            ? t(lang, 'quests_all')
            : e.type === 'achievement'
              ? t(lang, 'achievement', { n: e.name[lang], e: ACHIEVEMENT_ENERGY })
              : t(lang, 'level_up', { l: e.level, t: e.title[lang] });
      pushToast({ text, color: e.type === 'level' ? 'magenta' : 'yellow', kind: 'reward' });
    }
  };

  // ---------------------------------------------------------------- state on disk
  // User actions are saved at once; changes folded from the event log are batched,
  // since a crash just replays them from the log (the saved offset only moves with them).
  const dirty = useRef(false);
  const lastSave = useRef(0);
  const saveFailed = useRef(false);
  const persist = (s: State) => {
    lastSave.current = Date.now();
    try {
      saveState(s);
    } catch (e: any) {
      // A full disk, or another program holding the file: keep going and try again on a later poll.
      dirty.current = true;
      if (!saveFailed.current) pushToast({ text: t(lang, 'save_failed', { e: errorCode(e).slice(0, 24) }), color: 'red', kind: 'reward' });
      saveFailed.current = true;
      return;
    }
    saveFailed.current = false;
    dirty.current = false;
  };
  const commit = (s: State, lazy = false) => {
    ref.current = s;
    setSt(s);
    if (lazy) dirty.current = true;
    else persist(s);
  };
  const update = (fn: (s: State) => void) => {
    const s = structuredClone(ref.current);
    fn(s);
    const evs = settleProgress(s, Date.now(), relaxed(cfgRef.current));
    commit(s);
    // After the caller's own feedback toast ("✓ +1⚡"), not before it.
    if (evs.length) setTimeout(() => { if (aliveRef.current) celebrate(evs); }, 0);
  };

  // Settings as of the last change. The poll reads them here: its timer can fire after a change
  // and before React has rendered it, and a phone you just told to stay put must stay put.
  const cfgRef = useRef(initialCfg);
  const setCfg = (c: Config) => {
    autoRef.current = c.autoMode;
    cfgRef.current = c;
    setCfgState(c);
    try {
      saveConfig(c);
    } catch (e) {
      // A full disk, or a file another program holds: the setting still counts until you quit.
      showToast(t(lang, 'cfg_unsaved', { e: errorCode(e) }), 'red');
    }
  };

  const ring = () => {
    if (cfgRef.current.bell) process.stdout.write('\x07');
  };

  const onSignals = (sigs: Signal[], s: State) => {
    let m = modeRef.current;
    const go = (next: Mode) => {
      // The new tab publishes its own keys once it can take them (after an alert, say): not the old tab's.
      if (next !== m) setHint('');
      m = next;
      modeRef.current = next;
      setMode(next);
    };
    for (const sig of sigs) {
      // No bells, alerts or tab switches for things that happened while the panel was closed.
      if (Date.now() - sig.t > STALE_MS) continue;
      if (sig.type === 'turn_start') {
        // You answered in Claude Code, so the "finished" alert has done its job.
        setAlert(null);
        if (cfgRef.current.phoneFollow !== false) void phone.claudeStarted();
        // The phone tab is yours, like Me: a new turn does not take you away from it.
        // Resting, any tab but the changes is already a place to wait: you stay where you are.
        const settled = relaxed(cfgRef.current) && m !== 'review';
        if (autoRef.current && !typingRef.current && !inFight(m, s) && m !== 'phone' && !settled) go(nextMode(s, sig.cwd));
      } else if (sig.type === 'new_card') {
        // Review first: fresh changes pull you to the review tab, unless you are busy elsewhere.
        // (While you rest they wait on their tab and nothing moves.)
        if (autoRef.current && !relaxed(cfgRef.current) && !typingRef.current && m !== 'review' && m !== 'me' && m !== 'phone' && !inFight(m, s)) go('review');
      } else if (sig.type === 'turn_done') {
        // The phone steps aside so the alert below is what you see.
        if (cfgRef.current.phoneFollow !== false) void phone.claudeDone();
        const dir = sig.cwd ? path.basename(sig.cwd) : '';
        const multi = Object.keys(s.sessions).length > 1;
        const files = turnByKey(s, sig.turn)?.files ?? 0;
        const waiting = pendingCards(s).filter((c) => c.turn === sig.turn).length;
        const sub = [sig.coins > 0 ? t(lang, 'done_coins', { n: sig.coins }) : t(lang, 'done_none')];
        if (sig.pass) sub.push(t(lang, 'done_pass'));
        else if (sig.fail) sub.push(t(lang, 'done_fail'));
        if (waiting) sub.push(t(lang, 'done_pending', { n: waiting }));
        if (sig.err) {
          // Ended on an API error (a usage limit, an overloaded server): say why, nothing earned.
          setAlert({
            kind: 'attention',
            text: t(lang, 'stopped', { msg: sig.why ?? sig.err.replace(/_/g, ' ') }, sig.agent ?? 'claude'),
            sub: waiting && !relaxed(cfgRef.current) ? t(lang, 'done_pending', { n: waiting }) : undefined,
            turn: waiting ? sig.turn : undefined,
          });
          ring();
          continue;
        }
        if (relaxed(cfgRef.current)) {
          // One line on how it went; what changed is there for whoever wants to look.
          const who = sig.agent ?? 'claude';
          const worked = files || sig.pass || sig.fail || sig.coins > 0;
          const how = files ? t(lang, 'rx_done', { n: files }, who) : t(lang, worked ? 'rx_done_none' : 'rx_done_chat', {}, who);
          setAlert({
            kind: 'done',
            bad: sig.fail && !sig.pass,
            text: how + (sig.pass ? t(lang, 'rx_pass') : sig.fail ? t(lang, 'rx_fail') : '') + (multi && dir ? t(lang, 'done_cwd', { dir }) : ''),
            sub: sig.coins > 0 ? t(lang, 'done_coins', { n: sig.coins }) : undefined,
            turn: waiting ? sig.turn : undefined,
          });
          ring();
          continue;
        }
        setAlert({
          kind: 'done',
          text: t(lang, 'done', { t: fmtDur(sig.ms) }, sig.agent ?? 'claude') + (files ? t(lang, files === 1 ? 'done_edit1' : 'done_edits', { n: files }) : '') + (multi && dir ? t(lang, 'done_cwd', { dir }) : ''),
          sub: sub.join(' · '),
          turn: waiting ? sig.turn : undefined,
        });
        ring();
      } else if (sig.type === 'attention') {
        if (cfgRef.current.phoneFollow !== false) void phone.claudeDone();
        setAlert({ kind: 'attention', text: t(lang, 'attention', { msg: sig.msg }, sig.agent ?? 'claude') });
        ring();
      } else if (sig.type === 'delivered') {
        // News, not an answer to a key: it waits for you to finish writing, as rewards do.
        const text = t(lang, sig.count > 1 ? 'delivered_n' : 'delivered_one', { n: sig.count }, sig.agent ?? 'claude');
        pushToast({ text, color: 'cyan', kind: typingRef.current ? 'reward' : 'feedback' });
      }
    }
  };

  useEffect(() => {
    if (daily > 0) {
      const sk = streak(ref.current).days;
      // While you rest the gift of energy means nothing: only a streak is worth a word.
      if (sk > 0) showToast(t(lang, 'daily_streak', { n: daily, d: sk }), 'cyan');
      else if (!relaxed(cfgRef.current)) showToast(t(lang, 'daily', { n: daily }), 'cyan');
    }
    // Quietly bring progress up to date (first run of this version, a new day).
    const s = structuredClone(ref.current);
    celebrate(settleProgress(s, Date.now(), relaxed(cfgRef.current)));
    commit(s);
    for (const text of [notice ?? []].flat()) if (text) pushToast({ text, color: 'yellow', kind: 'reward' });
    if (cfgRef.current.updateCheck && checkUpdate) {
      checkUpdate()
        .then((u) => {
          if (!u || !aliveRef.current) return;
          // The installer one-liners and a clone's git command are too long for a toast:
          // `cowait update` prints the right one (and can run it).
          const cmd = stringWidth(u.command) <= 30 ? u.command : 'cowait update';
          pushToast({ text: t(lang, 'update_avail', { v: u.version, cmd }), color: 'magenta', kind: 'reward' });
        })
        .catch(() => undefined);
    }
    return () => {
      aliveRef.current = false;
      clearTimeout(toastTimer.current);
    };
  }, []);

  // Poll the event log the hook appends to. The timer calls the latest render's tick, so a setting
  // changed while the panel runs (follow, bell, language) applies to the next signal.
  const firstTick = useRef(true);
  const tick = () => {
    // `cowait close` (or /cowait close in Claude Code): leave exactly as q does. First, so nothing below can stop it.
    if (takeQuitRequest()) {
      onClose?.();
      exit();
      return;
    }
    const t0 = Date.now();
    const cur = ref.current;
    let s: State | null = null;
    let sigs: Signal[] = [];
    const { events, offset, logHead } = readNewEvents(cur);
    if (events.length || offset !== cur.offset || logHead !== cur.logHead) {
      s = structuredClone(cur);
      s.offset = offset;
      s.logHead = logHead;
      sigs = applyEvents(s, events);
    }
    const base = s ?? cur;
    let rotated = false;
    if (busySessions(base).length === 0) {
      const r = rotateIfLarge(base);
      if (r.rotated) {
        rotated = true;
        s = s ?? structuredClone(cur);
        sigs = sigs.concat(applyEvents(s, r.events));
        s.offset = 0;
        s.logHead = '';
      }
    }
    let archived = 0;
    if (t0 - lastSweep.current > 30_000) {
      lastSweep.current = t0;
      const target = s ?? structuredClone(cur);
      const before = target.totals.expired;
      if (sweep(target, t0)) s = target;
      archived = target.totals.expired - before;
    }
    let evs: ProgressEvent[] = [];
    if (s) evs = settleProgress(s, Date.now(), relaxed(cfgRef.current));
    // After a rotation the old log is gone and cannot be replayed: save right away.
    if (s) commit(s, !rotated && !archived);
    if (dirty.current && t0 - lastSave.current >= SAVE_EVERY_MS) persist(ref.current);
    if (sigs.length) onSignals(sigs, s ?? cur);
    // The first read catches up on what Claude did while the panel was closed. The starting tab was
    // picked before that, from the saved state: pick again, so changes nobody has read come first.
    if (firstTick.current) {
      firstTick.current = false;
      if (s && autoRef.current) {
        const next = chooseMode(s, cfgRef.current, predictWait(s.history));
        if (next !== modeRef.current) {
          setHint('');
          modeRef.current = next;
          setMode(next);
        }
      }
    }
    if (archived && !relaxed(cfgRef.current)) showToast(t(lang, 'expired', { n: archived }), 'gray');
    // Once per batch, even when catching up: changes nobody will ever see in the queue.
    const dropped = sigs.reduce((n, x) => n + (x.type === 'dropped' ? x.count : 0), 0);
    if (dropped && !relaxed(cfgRef.current)) pushToast({ text: t(lang, 'dropped', { n: dropped }), color: 'yellow', kind: 'reward' });
    if (evs.length) celebrate(evs);
    // `cowait learn` in another terminal made a deck: it becomes the current one here.
    const deck = takeDeckRequest();
    if (deck) {
      update((x) => {
        x.learnDeck = deck;
      });
      showToast(t(lang, 'deck_ready'), 'cyan');
    }
    // Second granularity while a session is busy; slower tick when idle to avoid unnecessary re-renders.
    const sec = Math.floor(t0 / 1000) * 1000;
    const isBusy = busySessions(s ?? cur).length > 0;
    setNow((prev) => (isBusy || Math.abs(sec - prev) >= 15_000 ? sec : prev));
  };
  const tickRef = useRef(tick);
  tickRef.current = tick;
  useEffect(() => {
    const run = () => tickRef.current();
    run();
    const id = setInterval(run, pollMs);
    return () => {
      clearInterval(id);
      if (dirty.current) persist(ref.current);
    };
  }, []);

  // Auto mode: once the review queue is cleared, move on to something else.
  const pending = pendingCards(st).length;
  const prevPending = useRef(pending);
  useEffect(() => {
    const was = prevPending.current;
    prevPending.current = pending;
    if (autoRef.current && mode === 'review' && was > 0 && pending === 0 && !typing) {
      // Only if you are still on the review tab by then: never override a tab you picked yourself.
      const id = setTimeout(() => {
        if (!autoRef.current || modeRef.current !== 'review' || typingRef.current) return;
        const next = nextMode(ref.current);
        modeRef.current = next;
        setMode(next);
      }, justUndone() ? 8000 : 1500);
      return () => clearTimeout(id);
    }
  }, [pending]);

  const sendNote = (raw: string): void | false => {
    setTypingNow(false);
    const text = raw.trim();
    if (!text) return;
    const s = ref.current;
    const { sid, cwd: noteCwd } = noteTo.current;
    const id = newNoteId();
    const at = Date.now();
    try {
      addNote({ id, t: at, text, cwd: noteCwd, sid });
    } catch (e) {
      setTypingNow(true);
      showToast(t(lang, 'note_unsent', { e: errorCode(e) }), 'red');
      return false;
    }
    update((x) => {
      recordNote(x, { id, t: at, text, cwd: noteCwd });
      // A note is useful work (XP), but energy is for notes about a specific change.
      track(x, 'note');
    });
    showToast(t(lang, busySessions(s).length ? 'note_sent_busy' : 'note_sent_idle'), 'cyan');
  };

  const hookUp = (scope: Scope) => {
    if (trial) return showToast(t(lang, 'trial_first'), 'yellow');
    try {
      const picked = choices[choiceRef.current % choices.length];
      for (const id of picked) installTool(id, { scope, cwd });
      setHooked(true);
      // Codex, for one, skips hooks nobody has looked at yet: that step matters more than "done".
      const steps = picked.map((id) => trustStep(id, scope)).filter((k) => k !== null).map((k) => t(lang, k));
      setTrustNotes(steps);
      showToast(steps[0] ?? t(lang, 'installed_ok'), steps.length ? 'yellow' : 'green');
    } catch (e: any) {
      showToast(t(lang, 'install_failed', { e: String(e?.message ?? e).slice(0, 120) }), 'red');
    }
  };

  const finishWelcome = () => {
    update((s) => {
      s.onboarded = true;
    });
    setOverlay(afterWelcome());
  };

  /** The answer to "while Claude works, I want to…": kept, and the panel goes where that takes you. */
  const pickStyle = (i: number) => {
    setCfg({ ...cfgRef.current, style: i ? 'review' : 'relax' });
    const next = chooseMode(ref.current, cfgRef.current, predictWait(ref.current.history));
    modeRef.current = next;
    setHint('');
    setMode(next);
    setOverlay(recap ? 'recap' : null);
  };

  const closeRecap = () => {
    update((s) => {
      s.lastRecap = weekKey(Date.now());
    });
    setOverlay(null);
  };

  /** A tab clicked in the header: the same rules as Tab (text boxes and the welcome screen keep the keys). */
  const goMode = (m: Mode) => {
    if (note.isOpen() || typingRef.current || overlayRef.current === 'welcome' || overlayRef.current === 'style') return;
    if (overlayRef.current === 'recap') closeRecap();
    else if (overlayRef.current === 'help') setOverlay(null);
    if (alertRef.current) setAlert(null);
    if (m !== modeRef.current) setHint('');
    modeRef.current = m;
    setMode(m);
  };

  const seeTip = (m: Mode) => {
    if (!TIPS[m] || ref.current.tips.includes(m)) return;
    update((s) => {
      s.tips = [...s.tips, m];
    });
  };
  // A tip is there until you do anything at all: the first key or click puts it away for good.
  // The tab whose tip is on screen (a click may switch tabs before it is counted).
  const tipShown = useRef<Mode | null>(null);
  const dropTip = () => {
    if (tipShown.current) seeTip(tipShown.current);
  };
  useEffect(() => {
    watchMouse(dropTip);
    guardTyping(() => note.isOpen() || typingRef.current);
    return () => {
      watchMouse(null);
      guardTyping(null);
    };
  }, []);

  // Mouse reporting follows the setting (off lets the terminal select text without Shift).
  useEffect(() => {
    setMouseReporting(cfg.mouse !== false);
  }, [cfg.mouse]);

  useKeys((input, key) => {
    if (narrowRef.current) {
      if (input === 'q') exit();
      return;
    }
    // The note box owns every key while it is open, even if an alert pops up mid-sentence.
    if (note.isOpen()) {
      note.handle(input, key, sendNote, () => setTypingNow(false));
      return;
    }
    // A mode's own text box or game (review note, topic, a sprint) is taking keys.
    if (typingRef.current) return;
    dropTip();
    const overlay = overlayRef.current;
    const alert = alertRef.current;
    if (overlay === 'welcome') {
      if (input === 'L') setCfg({ ...cfgRef.current, lang: lang === 'zh' ? 'en' : 'zh' }); // what is on screen: the setting may be 'auto'
      else if (trial && (key.return || input === 'd') && onDemo) {
        onDemo();
        exit();
      } else if (trial && input === 'g') hookUp('user');
      else if (key.return) {
        // In the home folder there is no project to hook up: say where to run Cowait instead.
        if (!hooked && !inProject) return showToast(t(lang, 'i_home'), 'yellow');
        if (!hooked) hookUp('project');
        finishWelcome();
      } else if (input === 'g' && !hooked) {
        hookUp('user');
        finishWelcome();
      } else if (input === 'a' && !hooked && choices.length > 1) setChoice((choiceRef.current + 1) % choices.length);
      else if (input === 'd' && onDemo) {
        // Not onboarded yet: after the demo the welcome screen comes back, to hook up for real.
        onDemo();
        exit();
      }
      // q leaves the welcome screen as everywhere else, the same way as Esc (later).
      else if (key.escape || input === 'q') finishWelcome();
      return;
    }
    if (overlay === 'style') {
      if (input === '1' || input === '2') pickStyle(Number(input) - 1);
      else if (key.return || key.escape) pickStyle(answerRef.current);
      else if (key.upArrow || key.downArrow || input === 'j' || input === 'k' || key.tab) setAnswer(1 - answerRef.current);
      else if (input === 'q') exit(); // not answered: asked again next time
      return;
    }
    if (overlay === 'recap') return closeRecap();
    if (alert) {
      if (key.return && alert.turn) {
        setFocusTurn(alert.turn);
        if (modeRef.current !== 'review') cameFrom.current = modeRef.current;
        modeRef.current = 'review';
        setMode('review');
      }
      setAlert(null);
      return;
    }
    if (overlay === 'help') {
      setOverlay(null);
      return;
    }
    if (key.tab) {
      const all = modesFor(cfgRef.current);
      const step = key.shift ? all.length - 1 : 1;
      setHint('');
      setMode((m) => {
        const next = all[(all.indexOf(m) + step) % all.length];
        modeRef.current = next;
        return next;
      });
    } else if (input === 'm') {
      if (!cfgRef.current.feedback) showToast(t(lang, 'note_off'), 'yellow');
      else {
        noteTo.current = noteTarget(ref.current);
        note.open();
        setTypingNow(true);
      }
    } else if (input === 'a') {
      const next = !cfgRef.current.autoMode;
      setCfg({ ...cfgRef.current, autoMode: next });
      showToast(t(lang, next ? 'auto_on' : 'auto_off'), 'gray');
    }
    else if (input === 'd' && demoKeyNow()) {
      onDemo!();
      exit();
    }
    else if (input === 'i' && !hooked) {
      if (inProject) hookUp('project');
      else showToast(t(lang, 'i_home'), 'yellow');
    }
    else if (input === '?') setOverlay('help');
    else if (input === 'q') exit();
  });

  // ---------------------------------------------------------------- header
  const busy = busySessions(st);
  const attention = busy.find(([, x]) => x.status === 'attention');
  const working = busy.filter(([, x]) => x.status === 'busy').sort((a, b) => (b[1].turnStart ?? 0) - (a[1].turnStart ?? 0));
  let statusEl: React.ReactNode;
  if (attention) {
    statusEl = <Text color="yellow">⚠ {t(lang, 'st_attention', {}, attention[1].agent ?? 'claude')}</Text>;
  } else if (working.length) {
    const [, w] = working[0];
    const elapsed = now - (w.turnStart ?? now);
    const eta = predictWait(st.history, w.cwd, elapsed);
    const usual = eta ?? predictWait(st.history, w.cwd);
    statusEl = (
      <Text>
        <Text color="green">● {t(lang, 'st_busy', {}, w.agent ?? 'claude')}</Text> <Text bold>{fmtDur(elapsed)}</Text>
        {eta ? <Text color="gray"> / {t(lang, 'eta', { t: fmtDur(eta) })}</Text> : usual ? <Text color="gray"> / {t(lang, 'st_longer')}</Text> : null}
        {working.length > 1 ? <Text color="gray">{t(lang, 'st_more', { n: working.length })}</Text> : null}
      </Text>
    );
  } else if (Object.keys(st.sessions).length) {
    statusEl = <Text color="gray">○ {t(lang, 'st_idle')}</Text>;
  } else {
    statusEl = <Text color="gray">○ {t(lang, 'st_none')}</Text>;
  }
  const notesWaiting = waitingNotes(st).length;
  const sk = streak(st, now);

  // While you rest the number of changes nobody has read is not your problem, so it is not shown.
  const nag = relax ? 0 : pending;
  const tabText = modes.map((m) => {
    const label = t(lang, m === 'review' ? 'mode_review' : m === 'game' ? 'mode_game' : m === 'learn' ? 'mode_learn' : m === 'phone' ? 'mode_phone' : 'mode_me');
    return ` ${label}${m === 'review' && nag ? ` ${nag}` : ''} `;
  });
  const tabs = modes.map((m, i) => {
    const on = m === mode && overlay !== 'help';
    return (
      <Click key={m} flexShrink={0} onClick={() => goMode(m)}>
        <Text inverse={on} bold={on} color={on ? 'cyan' : m === 'review' && nag ? 'yellow' : 'gray'}>
          {tabText[i]}
        </Text>
      </Click>
    );
  });

  if (cols < PANEL_MIN_COLS) {
    tipShown.current = null;
    return <Para text={t(lang, 'too_narrow', { min: PANEL_MIN_COLS, n: cols })} width={cols} color="yellow" />;
  }
  const width = cols;
  // The tabs come first: in a 40-column pane "auto Tab ⇄" would push the last tab out of sight.
  const autoTag = cfg.autoMode ? `${t(lang, 'auto')} ` : '';
  // Short of room the switch shrinks to ⇄ (green while auto-switching), so it can still be clicked.
  const switchHint = fit([`${autoTag}Tab ⇄`, 'Tab ⇄', '⇄', ''], width - 2 - tabText.reduce((a, s) => a + stringWidth(s), 0));
  const noteOpen = note.value !== null;
  // The welcome, the question and the recap answer to the same keys: what happened meanwhile is said after them.
  const said = overlay === null || overlay === 'help' ? alert : null;
  // In a narrow pane the end of the line ("but tests fail") is what matters: a second row if it takes one.
  const saidRows = said ? wrapText(said.text, Math.min(width - 1, 80) - 4) : [];
  const alertLines = said ? 3 + Math.min(2, saidRows.length) : 0;
  const toastRows = toast && !noteOpen ? toastLines(toast.text, width - 1) : [];
  const footerLines = noteOpen ? 2 : Math.max(1, toastRows.length);
  // 3 header lines, the footer, and one spare row so the terminal never scrolls.
  const bodyH = Math.max(6, rows - 4 - footerLines - alertLines);
  const tipKey = st.onboarded && overlay === null && !alert ? TIPS[mode] : undefined;
  const closeW = lang === 'zh' ? 10 : 9;
  const tip = tipKey && !st.tips.includes(mode) ? t(lang, tipKey) : '';
  const tipLines = tip ? wrapText(tip, width - 1 - closeW).length + 1 : 0;
  // In a pane too short for both, what the tab is there for comes first: the tip waits for a taller one.
  const tipText = bodyH - tipLines >= MIN_BODY ? tip : '';
  tipShown.current = tipText ? mode : null;
  // Nothing has ever come from Claude Code: not hooked up yet, or hooked up and waiting for the
  // first event (a running session picks new hooks up by itself; if it does not, a new one will).
  const neverHeard = st.offset === 0 && Object.keys(st.sessions).length === 0 && st.totals.turns === 0 && st.totals.cards === 0;
  const setup: ModeProps['setup'] = !neverHeard ? null : !hooked ? (inProject ? 'hook' : 'home') : demo ? null : 'wait';
  // Until the first real change, the empty Review tab offers the demo (it comes back here when it quits).
  function demoKeyNow(): boolean {
    return !!onDemo && !demo && modeRef.current === 'review' && ref.current.totals.cards === 0 && pendingCards(ref.current).length === 0;
  }
  const modeProps: ModeProps = {
    st,
    update,
    cfg,
    lang,
    active: overlay === null && !noteOpen && (!alert || typing),
    blocked: note.isOpen,
    width,
    height: tipText ? bodyH - tipLines : bodyH,
    now,
    busy: working.length > 0 || !!attention,
    setTyping: setTypingNow,
    setup,
    setupCmd: ['cowait install', ...(choice % choices.length ? tools : [])].join(' '),
    setupNotes: trustNotes,
    demoKey: !!onDemo && !demo && st.totals.cards === 0,
    toast: showToast,
    setHint,
    setCfg,
    focusTurn,
    clearFocus: () => setFocusTurn(null),
    places,
    leave: relax
      ? () => {
          setHint('');
          const next = nextMode(ref.current);
          modeRef.current = next;
          setMode(next);
        }
      : undefined,
  };

  const target = noteOpen ? noteTo.current : {};
  const rule = '─'.repeat(Math.max(10, width - 1));
  const helpKey = t(lang, 'help_key');
  const footer =
    overlay === 'help'
      ? t(lang, 'help_close')
      : overlay === 'recap'
        ? t(lang, 'anykey')
        : overlay === 'welcome'
          ? t(lang, 'wl_mouse')
          : overlay === 'style'
            ? t(lang, 'style_keys')
          : typing
            ? hint
            : hint
              ? fit([`${hint} · ${helpKey}`, hint], width - 1)
              : helpKey;
  return (
    <Box flexDirection="column" width={width}>
      <Box width={width - 1}>
        {demo ? (
          // Leaving the demo by mouse: the tag says how, and clicking it does it.
          <Click flexShrink={0} marginRight={2} onClick={() => exit()}>
            <Text>
              <Text bold color="cyan">
                {t(lang, 'brand')}
              </Text>
              <Text color="magenta"> {t(lang, demo === 'back' ? 'demo_tag_back' : 'demo_tag')}</Text>
            </Text>
          </Click>
        ) : null}
        <Box flexGrow={1} flexShrink={1}>
          <Text wrap="truncate-end">
            {demo ? null : (
              <Text bold color="cyan">
                {t(lang, 'brand')}
                {'  '}
              </Text>
            )}
            {statusEl}
          </Text>
        </Box>
        {/* Clicking the counters explains them: what ⚡ and 💰 are for is the first question. */}
        <Click flexShrink={0} marginLeft={1} onClick={() => showToast(t(lang, 'explain_wallet'), 'yellow')}>
          <Text>
            {notesWaiting ? <Text color="yellow">✎{notesWaiting} </Text> : null}
            {sk.days > 0 ? <Text color={sk.today ? 'yellow' : 'gray'}>🔥{sk.days} </Text> : null}
            {relax ? null : <Text color="yellow">⚡{st.energy} </Text>}
            <Text color="yellow">💰{st.coins}</Text>
          </Text>
        </Click>
      </Box>
      <Box justifyContent="space-between" width={width - 1}>
        <Box>{tabs}</Box>
        {switchHint ? (
          <Click flexShrink={0} onClick={() => !note.isOpen() && !typingRef.current && pressKey(KEY.tab)}>
            {switchHint === '⇄' ? (
              <Text color={cfg.autoMode ? 'green' : 'gray'}>⇄</Text>
            ) : (
              <Text color="gray">{autoTag && switchHint !== 'Tab ⇄' ? <Text color="green">{autoTag}</Text> : null}Tab ⇄</Text>
            )}
          </Click>
        ) : null}
      </Box>
      <Text color="gray">{rule}</Text>
      {said ? (
        <Click
          borderStyle="round"
          borderColor={said.kind === 'done' && !said.bad ? 'green' : 'yellow'}
          paddingX={1}
          width={Math.min(width - 1, 80)}
          flexDirection="column"
          // With a text box open, Enter would send what you are typing: the click only closes the alert.
          onClick={() => (note.isOpen() || typingRef.current ? setAlert(null) : pressKey(KEY.enter))}
        >
          {[saidRows[0], saidRows.slice(1).join('')].filter(Boolean).map((row) => (
            <Text key={row} bold color={said.kind === 'done' && !said.bad ? 'green' : 'yellow'} wrap="truncate-end">
              {row}
            </Text>
          ))}
          <Text color="gray" wrap="truncate-end">
            {fit(
              [
                [said.sub, t(lang, said.turn ? (relax ? 'rx_look' : 'alert_review') : 'anykey')],
                [said.sub, said.turn ? t(lang, relax ? 'rx_look_short' : 'alert_review_short') : ''],
                [said.sub],
              ].map((xs) => xs.filter(Boolean).join(' · ')),
              Math.min(width - 1, 80) - 4,
            )}
          </Text>
        </Click>
      ) : null}
      <Box flexDirection="column" height={bodyH} overflow="hidden">
        {/* flexShrink 0: content taller than the pane is clipped at the bottom, never squeezed line by line. */}
        <Box flexDirection="column" flexShrink={0}>
          {overlay === 'welcome' ? (
            <Welcome lang={lang} width={width - 1} height={bodyH} hooked={hooked} tools={tools} other={choices.length > 1 ? choices[(choice + 1) % choices.length] : undefined} cwd={cwd} inProject={inProject} trial={trial} motion={cfg.motion !== false} />
          ) : overlay === 'style' ? (
            <StyleQuestion lang={lang} width={width - 1} height={bodyH} at={answer} motion={cfg.motion !== false} onPick={pickStyle} />
          ) : overlay === 'recap' && recap ? (
            <Click onClick={() => pressKey(KEY.esc)}>
              <RecapView r={recap} lang={lang} width={width - 1} relax={relax} />
            </Click>
          ) : overlay === 'help' ? (
            <Click onClick={() => pressKey(KEY.esc)}>
              <Help lang={lang} width={width - 1} />
            </Click>
          ) : (
            <>
              {tipText ? (
                <Click width={width - 1} marginBottom={1} onClick={() => seeTip(mode)}>
                  <Box flexGrow={1} flexShrink={1}>
                    <Para text={tipText} width={width - 1 - closeW} color="yellow" />
                  </Box>
                  <Box flexShrink={0} width={closeW} justifyContent="flex-end">
                    <Text color="gray">{t(lang, 'tip_close')}</Text>
                  </Box>
                </Click>
              ) : null}
              {mode === 'review' ? (
                <Review {...modeProps} />
              ) : mode === 'game' ? (
                <Game {...modeProps} />
              ) : mode === 'learn' ? (
                <Learn {...modeProps} />
              ) : mode === 'phone' ? (
                <Phone {...modeProps} />
              ) : (
                <Me {...modeProps} />
              )}
            </>
          )}
        </Box>
      </Box>
      {noteOpen ? (
        <>
          <InputLine prompt={target.dir ? t(lang, 'note_prompt_to', { dir: target.dir }) : t(lang, 'note_prompt')} value={note.value ?? ''} />
          <HintBar hint={t(lang, 'note_hint')} width={width - 1} />
        </>
      ) : toast ? (
        <Text color={toast.color}>{toastRows.join('\n')}</Text>
      ) : (
        <HintBar hint={footer || ' '} width={width - 1} />
      )}
    </Box>
  );
}
