import React, { useEffect, useState } from 'react';
import os from 'node:os';
import stringWidth from 'string-width';
import { Box, Text } from 'ink';
import { t, type Key, type Lang } from '../i18n.js';
import { copyText, openUrl, paneAt, phone, ready, steps, tested, toolFor, XDOTOOL_COMMAND, type PhoneEnv, type PhoneKind, type PhoneTool, type PhoneView, type Step } from '../phone.js';
import { InputLine, Para, useHint, useLine, type ModeProps, useKeys } from './common.js';
import { Click, pressKey, KEY } from './mouse.js';

/** A path with your home folder shown as ~, so it fits the narrow pane. */
const tidyPath = (p: string) => {
  const home = os.homedir();
  return p.toLowerCase().startsWith(home.toLowerCase()) ? '~' + p.slice(home.length) : p;
};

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

export function Phone({ cfg, lang, active, blocked, width, setHint, setCfg, setTyping, toast }: ModeProps) {
  const view = usePhone();
  const kind: PhoneKind | null = cfg.phone || null;
  const [pick, setPick] = useState<PhoneKind>('iphone');
  const [env, setEnv] = useState<PhoneEnv | null>(null);
  const line = useLine();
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
        if (input === 'h') void phone.hide();
        else if (input === 'r') void phone.redock();
      } else if (st === 'hidden') {
        if (key.return || input === 'h') void phone.show();
        else if (input === 'r') void phone.redock();
      }
    },
    { isActive: active },
  );

  const status = view.tool === tool ? view.status : 'off';
  const hint = !kind
    ? t(lang, 'ph_keys_pick')
    : line.value !== null
      ? t(lang, 'ph_path_keys')
      : status === 'on'
        ? t(lang, 'ph_keys_on')
        : status === 'hidden'
          ? t(lang, 'ph_keys_hidden')
          : tool === 'pane'
            ? t(lang, 'ph_keys_pane')
            : t(lang, 'ph_keys_off');
  useHint(setHint, hint, active);

  const follow = (
    <Click onClick={() => pressKey('f')}>
      <Text>
        <Text color={cfg.phoneFollow ? 'green' : 'gray'}>{cfg.phoneFollow ? '[✓] ' : '[ ] '}</Text>
        {t(lang, 'ph_follow')}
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

  // ---------------------------------------------------------------- the phone is open
  if (status === 'on' || status === 'hidden') {
    return (
      <Box flexDirection="column" width={w}>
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
          <Click onClick={() => pressKey('r')}>
            <Text inverse>{t(lang, 'ph_redock')}</Text>
          </Click>
        </Box>
        <Text> </Text>
        {follow}
        <Text> </Text>
        <Para text={t(lang, `ph_tip_${tool}` as Key)} width={w} color="gray" />
      </Box>
    );
  }

  // ---------------------------------------------------------------- set up and open
  const actW = (s: Step) => (s.action && s.state !== 'ok' ? stringWidth(t(lang, s.action.kind === 'copy' ? 'ph_act_copy' : 'ph_act_url')) + 3 : 0);
  return (
    <Box flexDirection="column" width={w}>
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
      <Para text={t(lang, 'ph_third', { tool: name })} width={w} color="gray" />
      {!tested(tool) ? <Para text={t(lang, 'ph_untested')} width={w} color="gray" /> : null}
    </Box>
  );
}
