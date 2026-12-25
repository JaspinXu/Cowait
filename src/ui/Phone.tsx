import React, { useEffect, useRef, useState } from 'react';
import os from 'node:os';
import stringWidth from 'string-width';
import { Box, Text, type DOMElement } from 'ink';
import { t, type Key, type Lang } from '../i18n.js';
import { within } from '../paths.js';
import { copyText, openUrl, paneAt, phone, ready, steps, toolFor, triedWith, XDOTOOL_COMMAND, type PhoneEnv, type PhoneKind, type PhoneTool, type PhoneView, type Step } from '../phone.js';
import type { PhoneButton } from '../phoneview.js';
import { InputLine, Para, useDoneTyping, useHint, useLine, type ModeProps, useKeys } from './common.js';
import { Click, pressKey, rectOf, KEY } from './mouse.js';

/** A path with your home folder shown as ~, so it fits the narrow pane. */
const tidyPath = (p: string) => {
  const home = os.homedir();
  return home && within(p, home) ? '~' + p.slice(home.length) : p;
};

/** Rows at the top of the phone tab above the phone, when the phone sits on the tab: name, state and buttons, Follow Claude. */
const DOCK_TOP = 3;

/** The iPhone's buttons on the tab while Cowait's own window shows it, with their keys. */
const PHONE_KEYS: { key: string; id: PhoneButton | 'shot'; label: Key }[] = [
  { key: '1', id: 'home', label: 'ph_b_home' },
  { key: '2', id: 'switcher', label: 'ph_b_switcher' },
  { key: '3', id: 'notifications', label: 'ph_b_notifications' },
  { key: '4', id: 'control', label: 'ph_b_control' },
  { key: '-', id: 'volume-down', label: 'ph_b_voldown' },
  { key: '+', id: 'volume-up', label: 'ph_b_volup' },
  { key: 'l', id: 'lock', label: 'ph_b_lock' },
  { key: 's', id: 'shot', label: 'ph_b_shot' },
];

const toolName = (tool: PhoneTool, lang: Lang) => (tool === 'pane' ? 'Pane' : tool === 'scrcpy' ? 'scrcpy' : lang === 'zh' ? 'iPhone 镜像' : 'iPhone Mirroring');

/** The phone window's state, kept in step with the session (which also changes when Claude starts and finishes). */
export function usePhone(): PhoneView {
  const [v, setV] = useState(phone.view);
  useEffect(() => phone.subscribe(() => setV(phone.view)), []);
  return v;
}

const HOW: Partial<Record<Step['id'], Key>> = {
  applerun: 'ph_h_applerun',
  pane: 'ph_h_pane',
  ios27: 'ph_h_ios27',
  access: 'ph_h_access',
  scrcpy: 'ph_h_scrcpy',
  adb: 'ph_h_scrcpy',
  xdotool: 'ph_h_scrcpy',
  x11: 'ph_h_x11',
  many: 'ph_h_many',
  usbdebug: 'ph_h_usbdebug',
};

export function Phone({ cfg, lang, active, blocked, width, height, setHint, setCfg, setTyping, toast }: ModeProps) {
  const view = usePhone();
  // The few words Cowait's own iPhone window shows, in the panel's language.
  phone.lang = lang;
  const kind: PhoneKind | null = cfg.phone || null;
  const [pick, setPick] = useState<PhoneKind>('iphone');
  const [env, setEnv] = useState<PhoneEnv | null>(null);
  const line = useLine();
  useDoneTyping(line.isOpen, setTyping);
  const tool = kind ? toolFor(kind) : null;
  const w = width - 1;

  // Look again every few seconds while this tab is open: steps tick off as you install things and plug
  // the phone in, and the window's state follows what you did to it yourself.
  useEffect(() => {
    if (!kind || !active) return;
    let alive = true;
    const look = () => {
      phone
        .detect(kind, cfg.panePath || undefined)
        .then((e) => {
          if (alive) setEnv(e);
        })
        .catch(() => undefined);
    };
    look();
    const id = setInterval(() => {
      if (phone.view.status === 'off') look();
      else void phone.sync();
    }, 3000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [kind, active, cfg.panePath]);

  const list = kind && env ? steps(kind, env) : [];
  const canOpen = !!(kind && env && ready(kind, env));

  const choose = (k: PhoneKind) => {
    // The other kind of phone uses another tool: let go of the window this one had open.
    if (k !== kind && phone.view.status !== 'off') void phone.release();
    setEnv(null);
    setCfg({ ...cfg, phone: k });
  };

  const runStep = (s: Step | undefined) => {
    if (!s?.action) return;
    if (s.action.kind === 'url') openUrl(s.action.url);
    else {
      const cmd = s.action.text;
      void copyText(cmd).then((ok) => toast(t(lang, ok ? 'ph_copied' : 'ph_copy_failed', { cmd }), ok ? 'green' : 'yellow'));
    }
  };

  const openPhone = () => {
    if (!tool || !env) return;
    // The file you opened is the one used from now on: a newer download is not picked up silently
    // (p changes it).
    if (tool === 'pane' && env.pane && !cfg.panePath) setCfg({ ...cfg, panePath: env.pane });
    void phone.open(tool, env);
  };

  // The phone's own buttons, through Cowait's iPhone window.
  const phoneKey = (id: PhoneButton | 'shot') => {
    if (id === 'shot') {
      void phone.shot().then((file) => (file ? toast(t(lang, 'ph_shot_ok', { path: tidyPath(file) }), 'green') : toast(t(lang, 'ph_shot_none'), 'yellow')));
      return;
    }
    void phone.press(id).then((ok) => ok || toast(t(lang, 'ph_press_failed'), 'yellow'));
  };

  const submitPath = (raw: string) => {
    setTyping(false);
    // A file dropped on the terminal arrives as its path, quoted when it has spaces.
    const p = raw.trim().replace(/^["']|["']$/g, '');
    if (!p) return;
    // A folder is fine (the Pane.exe inside it is kept); anything that could not be started is refused.
    const found = paneAt(p);
    if (!found.path) return toast(t(lang, found.why === 'nopane' ? 'ph_path_nopane' : found.why === 'notexe' ? 'ph_path_notexe' : 'ph_path_bad'), 'yellow');
    setCfg({ ...cfg, panePath: found.path });
    toast(t(lang, 'ph_path_ok'), 'green');
  };

  useKeys(
    (input, key) => {
      if (blocked()) return;
      if (line.isOpen()) return line.handle(input, key, submitPath, () => setTyping(false));
      if (!kind) {
        if (key.leftArrow || key.rightArrow) setPick((p) => (p === 'iphone' ? 'android' : 'iphone'));
        else if (key.return) choose(pick);
        return;
      }
      if (input === 'c') return choose(kind === 'iphone' ? 'android' : 'iphone');
      if (input === 'f') return setCfg({ ...cfg, phoneFollow: !cfg.phoneFollow });
      // The same status the screen shows: a window left by the other kind of phone does not count.
      const st = phone.view.tool === tool ? phone.view.status : 'off';
      if (st === 'off') {
        if (key.return) openPhone();
        else if (input === 'p' && tool === 'pane') {
          line.open();
          setTyping(true);
        } else if (/^[1-4]$/.test(input)) runStep(list[Number(input) - 1]);
      } else if (st === 'on') {
        const pk = phone.view.viewing ? PHONE_KEYS.find((k) => k.key === (input === '=' ? '+' : input)) : undefined;
        if (pk) phoneKey(pk.id);
        else if (input === 'h') void phone.hide();
        else if (input === 'r') void phone.redock();
        else if (input === 'x') void phone.close();
      } else if (st === 'hidden') {
        if (key.return || input === 'h') void phone.show();
        else if (input === 'r') void phone.redock();
        else if (input === 'x') void phone.close();
      }
    },
    { isActive: active },
  );

  const status = view.tool === tool ? view.status : 'off';
  const docked = !!view.docked && view.tool === tool;
  const rootRef = useRef<DOMElement>(null);
  // The rows above the phone, when it is on the tab: the phone goes right below them.
  const topRef = useRef<DOMElement>(null);
  // Where the phone goes on this tab (below its top rows) while the tab shows, also before it opens:
  // a phone that sits on the panel goes there, and out of sight while the tab does not show (another
  // tab, help; an alert too, unless Follow Claude is off).
  useEffect(() => {
    const r = rootRef.current ? rectOf(rootRef.current) : null;
    const top = topRef.current ? rectOf(topRef.current) : null;
    const rows = top && r ? top.y + top.h - r.y : DOCK_TOP;
    const slot = r && (active || !cfg.phoneFollow) ? { x: r.x, y: r.y + rows, w: width - 1, h: height - rows } : null;
    void phone.present(slot && slot.h >= 8 && slot.w >= 12 ? slot : null);
  });
  useEffect(() => () => void phone.present(null), []);
  const hint = !kind
    ? t(lang, 'ph_keys_pick')
    : line.value !== null
      ? t(lang, 'ph_path_keys')
      : status === 'on'
        ? t(lang, docked ? (view.viewing ? 'ph_keys_dock_view' : 'ph_keys_dock_on') : 'ph_keys_on')
        : status === 'hidden'
          ? t(lang, docked ? 'ph_keys_dock_hidden' : 'ph_keys_hidden')
          : tool === 'pane'
            ? t(lang, 'ph_keys_pane')
            : t(lang, 'ph_keys_off');
  useHint(setHint, hint, active);

  const follow = (
    <Click onClick={() => pressKey('f')}>
      <Text wrap="truncate-end">
        <Text color={cfg.phoneFollow ? 'green' : 'gray'}>{cfg.phoneFollow ? '[✓] ' : '[ ] '}</Text>
        {t(lang, docked ? 'ph_follow_short' : 'ph_follow')}
      </Text>
    </Click>
  );

  // ---------------------------------------------------------------- which phone?
  if (!kind) {
    return (
      <Box flexDirection="column" width={w}>
        <Text bold color="cyan">
          {t(lang, 'ph_title')}
        </Text>
        <Para text={t(lang, 'ph_intro')} width={w} color="gray" />
        <Text> </Text>
        <Text bold>{t(lang, 'ph_pick')}</Text>
        <Box marginTop={1}>
          {(['iphone', 'android'] as PhoneKind[]).map((k) => (
            <Click key={k} marginRight={2} onClick={() => choose(k)}>
              <Text inverse={pick === k} bold={pick === k} color={pick === k ? 'cyan' : undefined}>
                {`  ${t(lang, k === 'iphone' ? 'ph_iphone' : 'ph_android')}  `}
              </Text>
            </Click>
          ))}
        </Box>
      </Box>
    );
  }

  const header = (
    <Box width={w}>
      <Box flexGrow={1} flexShrink={1}>
        <Text bold wrap="truncate-end">
          {tool ? t(lang, `ph_via_${tool}` as Key) : t(lang, 'ph_iphone')}
        </Text>
      </Box>
      <Click flexShrink={0} marginLeft={1} onClick={() => pressKey('c')}>
        <Text color="gray">{t(lang, 'ph_change')}</Text>
      </Click>
    </Box>
  );

  if (!tool) {
    return (
      <Box flexDirection="column" width={w}>
        {header}
        <Text> </Text>
        <Para text={t(lang, 'ph_no_tool')} width={w} color="yellow" />
      </Box>
    );
  }
  const name = toolName(tool, lang);

  // ---------------------------------------------------------------- the phone is open, on this tab
  // The rows at the top (topRef), then the phone's window over the rest of the tab.
  if ((status === 'on' || status === 'hidden') && docked) {
    return (
      <Box ref={rootRef} flexDirection="column" width={w}>
        <Box ref={topRef} flexDirection="column" width={w}>
          {header}
          <Box width={w}>
            <Box flexGrow={1} flexShrink={1}>
              <Text bold wrap="truncate-end" color={status === 'on' ? 'green' : 'gray'}>
                {t(lang, status === 'on' ? 'ph_dock_on' : 'ph_dock_hidden', { tool: name })}
              </Text>
            </Box>
            <Click flexShrink={0} marginLeft={1} onClick={() => pressKey(status === 'on' ? 'h' : KEY.enter)}>
              <Text inverse color="cyan">
                {t(lang, status === 'on' ? 'ph_hide' : 'ph_show')}
              </Text>
            </Click>
            <Click flexShrink={0} marginLeft={1} onClick={() => pressKey('r')}>
              <Text inverse>{t(lang, 'ph_dock_redo')}</Text>
            </Click>
            <Click flexShrink={0} marginLeft={1} onClick={() => pressKey('x')}>
              <Text inverse>{t(lang, 'ph_close')}</Text>
            </Click>
          </Box>
          {follow}
          {status === 'on' && view.viewing ? (
            // The phone's buttons, as keycaps: a row, or two in a narrow panel.
            <Box width={w} flexWrap="wrap">
              {PHONE_KEYS.map((k) => (
                <Click key={k.id} flexShrink={0} marginRight={1} onClick={() => phoneKey(k.id)}>
                  <Text inverse color="gray">{` ${t(lang, k.label)} `}</Text>
                </Click>
              ))}
            </Box>
          ) : null}
        </Box>
        {status === 'hidden' ? (
          <Box marginTop={1} flexDirection="column">
            <Para text={t(lang, 'ph_dock_hint')} width={w} color="gray" />
            <Text> </Text>
            <Para text={t(lang, tool === 'pane' ? 'ph_tip_pane_dock' : (`ph_tip_${tool}` as Key))} width={w} color="gray" />
          </Box>
        ) : null}
      </Box>
    );
  }

  // ---------------------------------------------------------------- the phone is open, beside the terminal
  if (status === 'on' || status === 'hidden') {
    return (
      <Box ref={rootRef} flexDirection="column" width={w}>
        {header}
        <Text> </Text>
        <Text bold color={status === 'on' ? 'green' : 'gray'}>
          {t(lang, status === 'on' ? 'ph_on' : 'ph_hidden', { tool: name })}
        </Text>
        <Box marginTop={1}>
          <Click marginRight={2} onClick={() => pressKey(status === 'on' ? 'h' : KEY.enter)}>
            <Text inverse color="cyan">
              {t(lang, status === 'on' ? 'ph_hide' : 'ph_show')}
            </Text>
          </Click>
          <Click marginRight={2} onClick={() => pressKey('r')}>
            <Text inverse>{t(lang, 'ph_redock')}</Text>
          </Click>
          <Click onClick={() => pressKey('x')}>
            <Text inverse>{t(lang, 'ph_close')}</Text>
          </Click>
        </Box>
        <Text> </Text>
        {follow}
        <Text> </Text>
        {view.waiting && status === 'on' ? <Para text={t(lang, 'ph_pane_wait')} width={w} color="yellow" /> : null}
        {view.waiting && status === 'on' ? <Text> </Text> : null}
        {view.paneOwn && status === 'on' ? <Para text={t(lang, 'ph_pane_own')} width={w} color="gray" /> : null}
        {view.paneOwn && status === 'on' ? <Text> </Text> : null}
        <Para text={t(lang, `ph_tip_${tool}` as Key)} width={w} color="gray" />
      </Box>
    );
  }

  // ---------------------------------------------------------------- set up and open
  const actW = (s: Step) => (s.action && s.state !== 'ok' ? stringWidth(t(lang, s.action.kind === 'copy' ? 'ph_act_copy' : 'ph_act_url')) + 3 : 0);
  return (
    <Box ref={rootRef} flexDirection="column" width={w}>
      {header}
      {!env ? (
        <Text color="gray">{t(lang, 'ph_checking')}</Text>
      ) : (
        list.map((s, i) => {
          const how = HOW[s.id];
          const label = s.action ? t(lang, s.action.kind === 'copy' ? 'ph_act_copy' : 'ph_act_url') : '';
          return (
            <Box key={s.id} flexDirection="column" marginTop={i === 0 ? 1 : 0}>
              <Box width={w}>
                <Box width={3} flexShrink={0}>
                  <Text color={s.state === 'ok' ? 'green' : s.state === 'todo' ? 'yellow' : 'gray'}>{s.state === 'ok' ? '✓' : s.state === 'todo' ? '✗' : '·'}</Text>
                </Box>
                <Box flexGrow={1} flexShrink={1}>
                  <Para text={`${i + 1}. ${t(lang, `ph_s_${s.id}` as Key)}`} width={w - 3 - actW(s)} color={s.state === 'ok' ? 'gray' : undefined} />
                </Box>
                {actW(s) ? (
                  <Click flexShrink={0} marginLeft={1} onClick={() => runStep(s)}>
                    <Text color="cyan">[{label}]</Text>
                  </Click>
                ) : null}
              </Box>
              {how && s.state !== 'ok' ? (
                <Box marginLeft={5}>
                  <Para text={t(lang, how, { cmd: s.action?.kind === 'copy' ? s.action.text : '', list: s.detail ?? '' })} width={w - 5} color="gray" />
                </Box>
              ) : null}
              {s.id === 'pane' && s.state === 'ok' && env.pane ? (
                // Cowait starts this file: say which one, so a stray download is never run unseen.
                <Box marginLeft={5}>
                  <Para text={t(lang, 'ph_runs', { path: tidyPath(env.pane) })} width={w - 5} color="gray" />
                </Box>
              ) : null}
              {s.id === 'pane' && s.state === 'todo' && cfg.panePath ? (
                <Box marginLeft={5}>
                  <Para text={t(lang, 'ph_gone', { path: tidyPath(cfg.panePath) })} width={w - 5} color="yellow" />
                </Box>
              ) : null}
            </Box>
          );
        })
      )}
      <Box marginTop={1}>
        {status === 'starting' ? (
          <Text color="yellow">{t(lang, 'ph_opening')}</Text>
        ) : (
          <Click onClick={() => pressKey(KEY.enter)}>
            <Text inverse bold color={canOpen ? 'green' : 'gray'}>
              {t(lang, 'ph_open')}
            </Text>
          </Click>
        )}
      </Box>
      {view.error && view.tool === tool && status === 'off' ? (
        <Para text={t(lang, `ph_err_${view.error}` as Key, { tool: name, cmd: XDOTOOL_COMMAND })} width={w} color="yellow" />
      ) : null}
      {line.value !== null ? <InputLine prompt={t(lang, 'ph_path_prompt')} value={line.value} /> : follow}
      <Text> </Text>
      <Para text={t(lang, tool === 'pane' ? 'ph_third_pane' : 'ph_third', { tool: name })} width={w} color="gray" />
      {triedWith(tool) !== 'phone' ? <Para text={t(lang, triedWith(tool) === 'emulator' ? 'ph_emulator_only' : 'ph_untested')} width={w} color="gray" /> : null}
    </Box>
  );
}
