#!/usr/bin/env node
// First: on Windows, stop programs being looked up in the current folder before anything can start one.
import { onPath } from './exepath.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { loadConfig, parseSetting, relaxed, saveConfig, DEFAULT_CONFIG, SETTING_RULES, type Config } from './config.js';
import { resolveLang, saidOf, setAgents, t, fmtAgo, type Lang } from './i18n.js';
import { colorAllowed } from './text.js';
import { dataDir, packageRoot, paths } from './paths.js';
import { ensureDir, readEdited, readJson, forgetOldCopies, tightenDataDir, writeJsonAtomic } from './fsutil.js';
import { acquireLock, chooseDeck, currentState, dropQuitRequest, LOCK_BEAT_MS, loadState, lockHolder, openState, quitRequested, releaseLock, requestQuit, saveState, touchLock } from './engine/store.js';
import { coverage, pendingCards } from './engine/state.js';
import { grantDaily } from './engine/economy.js';
import {
  claudeSettingsPath,
  claudeVersion,
  hookExec,
  hooksOff,
  hookStatus,
  MIN_CLAUDE,
  missingFile,
  olderThan,
  ourHook,
  readClaudeSettings,
  showExec,
  type HookExec,
  HOOK_MARK,
  type HooksOff,
  type Scope,
} from './install.js';
import { AGENT_IDS, AGENTS, type AgentId } from './agents.js';
import {
  defaultTools,
  foundTools,
  hookedTools,
  installTool,
  refreshTools,
  runToolHook,
  samplePrompt,
  toolExec,
  toolNamed,
  toolNames,
  toolSettingsName,
  toolSettingsPath,
  toolStatus,
  trustStep,
  uninstallTool,
  unreadableHooks,
} from './tools.js';
import { statusLine } from './statusline.js';
import { aiErrorText, apiHost, detectProvider, providerLabel } from './learn/llm.js';
import { runHookProcess } from './hook.js';
import { appVersion, isCompiled, isTrial, isWsl, manualSplit, panelEnv, selfCommand, splitPlan } from './runtime.js';
import { installKind, isNewer, latestVersion, packageManager, replacesInPlace, updateCommand } from './update.js';
import { levelInfo, levelTitle, streak } from './engine/progress.js';

const version = appVersion;

function flag(args: string[], name: string): boolean {
  return args.includes(name);
}

function opt(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

/** Colour for a terminal only (piped into a file or a CI log the escape codes are noise), unless FORCE_COLOR asks. */
const paint = (code: number, s: string) => {
  const force = process.env.FORCE_COLOR;
  const on = colorAllowed() && (process.stdout.isTTY === true || (!!force && force !== '0'));
  return on ? `\x1b[${code}m${s}\x1b[0m` : s;
};
const ok = (s: string) => console.log(`  ${paint(32, '✓')} ${s}`);
const bad = (s: string) => console.log(`  ${paint(31, '✗')} ${s}`);
const info = (s: string) => console.log(`  ${paint(90, '•')} ${s}`);

/** Why Claude Code will not run the hooks, and what to do about it (see hooksOff). */
function hooksOffMessage(off: HooksOff, zh: boolean): string {
  if (off.key === 'allowManagedHooksOnly')
    return zh
      ? `你的组织只允许它下发的 hooks（${off.file} 里的 allowManagedHooksOnly），Claude Code 不会运行 Cowait 的 hooks —— 请联系管理员`
      : `Your organization allows only its own hooks (allowManagedHooksOnly in ${off.file}), so Claude Code will not run Cowait's — ask your administrator`;
  return zh
    ? `Claude Code 不会运行任何 hook："disableAllHooks": true 在 ${off.file} 里 —— 删掉这一行（或改成 false）`
    : `Claude Code will not run any hooks: "disableAllHooks": true in ${off.file} — remove it (or set it to false)`;
}

// ------------------------------------------------------------------ panel

async function runPanel(opts: { demo?: boolean; fast?: boolean } = {}): Promise<void> {
  // The panel reads single keys and draws a screen: both ends must be a terminal. Without one (Claude Code's
  // Bash tool, `!cowait`, a pipe, ssh without -t, Git Bash in mintty) Ink crashes with its own raw-mode error,
  // or draws into a pipe nobody sees, after the daily bonus was spent. Say what to do before touching anything.
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    const lang = resolveLang(loadConfig());
    console.error(t(lang, 'not_tty') + (process.platform === 'win32' ? `\n${t(lang, 'not_tty_win')}` : ''));
    process.exit(1);
  }
  // The welcome screen can open the demo; quitting the demo comes back to the real panel.
  let next = await panelOnce(opts);
  while (next === 'demo') {
    // `cowait close` during that demo closes the panel, rather than bringing the real one back.
    if ((await panelOnce({ demo: true, fast: opts.fast, back: true })) === 'closed') break;
    next = await panelOnce({});
  }
  await letGoOfPhone();
  // `cowait demo` on its own ends where a newcomer starts: say how to get from here to a real project.
  if (opts.demo && next === 'quit') {
    const lang = resolveLang(loadConfig());
    console.log(['', t(lang, 'demo_bye'), '', ...(isTrial() ? ['  npm install -g cowait-cli'] : []), `  ${t(lang, 'demo_bye_cd')}`, '  cowait split', ''].join('\n'));
  }
  process.exit(0);
}

/**
 * Before the panel goes: the phone on the phone tab becomes an ordinary window again (Node ends the
 * window helper with the panel, and a phone put away there would have no taskbar button left).
 */
async function letGoOfPhone(): Promise<void> {
  const { letGoOfWindows } = await import('./winctl.js');
  await letGoOfWindows();
}

/** One panel, from load to quit. Resolves to 'demo' when the welcome screen asked to see the demo first. */
async function panelOnce(opts: { demo?: boolean; fast?: boolean; back?: boolean }): Promise<'quit' | 'demo' | 'closed'> {
  const home = process.env.COWAIT_HOME;
  if (opts.demo) {
    const demoHome = path.join(dataDir(), 'demo');
    fs.rmSync(demoHome, { recursive: true, force: true });
    ensureDir(demoHome);
    process.env.COWAIT_HOME = demoHome;
  }
  const cfg = loadConfig();
  const lang = resolveLang(cfg);
  const lock = acquireLock();
  if (!lock.ok) {
    console.error(t(lang, 'another', { pid: lock.pid }));
    process.exit(1);
  }
  // macOS/Linux: a data folder left open to other accounts by an older version is closed up.
  tightenDataDir();
  forgetOldCopies();
  // A damaged state.json is set aside, never overwritten, and the last good copy is used.
  let opened: ReturnType<typeof openState>;
  try {
    opened = openState();
  } catch (e) {
    // state.json held open by another program: leave without the lock, nothing saved.
    releaseLock();
    throw e;
  }
  const { state, recovered } = opened;
  const restoredNote = recovered ? t(lang, recovered.from === 'backup' ? 'state_restored' : 'state_reset') : '';
  // Printed before the full-screen panel opens, so the path is still there after you quit.
  if (recovered) console.error(`${restoredNote}${recovered.kept ? `: ${recovered.kept}` : ''}`);
  // The demo shows the product straight away; the welcome screen is for real first runs.
  if (opts.demo) state.onboarded = true;
  const daily = grantDaily(state, Date.now());
  try {
    saveState(state);
  } catch {
    /* the panel says so and tries again */
  }
  // Never heard from Claude Code and no hooks here or globally: the panel explains how to connect.
  // (Any past turn or card proves the hooks work somewhere, e.g. in another project folder.)
  // Hooks written by 1.1 or older are a shell command line that PowerShell cannot run: update them
  // in place (backup first), so an upgrade fixes Windows machines without a second install.
  const refreshed = opts.demo || isTrial() ? [] : refreshTools();
  const hookedIn = opts.demo ? [] : hookedTools();
  const hooked = hookedIn.length > 0;
  const everConnected = state.totals.turns > 0 || state.totals.cards > 0 || fs.existsSync(paths.events());
  const setupHint = !opts.demo && !hooked && !everConnected;

  const [{ render }, React, { App }] = await Promise.all([import('ink'), import('react'), import('./ui/App.js')]);
  let stopDemo: (() => void) | undefined;
  if (opts.demo) stopDemo = (await import('./demo.js')).startDemo(opts.fast ? 0.35 : 1);

  const alt = process.stdout.isTTY;
  if (alt) process.stdout.write('\x1b[?1049h\x1b[H');
  // Clicks and the wheel: reports are cut out of stdin before Ink reads keys (see ui/mouse.tsx).
  const { installMouse } = await import('./ui/mouse.js');
  const stopMouse = alt && process.stdin.isTTY ? installMouse(process.stdin, process.stdout) : () => undefined;
  // Keep the lock fresh: a lock nobody touches for 30 s is treated as left behind by a killed panel.
  const beat = setInterval(touchLock, LOCK_BEAT_MS);
  beat.unref();
  // Mouse off, back to the main screen with the cursor on, lock given back: once, however the panel ends.
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    clearInterval(beat);
    stopMouse();
    if (alt) {
      try {
        process.stdout.write('\x1b[?1049l\x1b[?25h');
      } catch {
        /* the terminal is already gone */
      }
    }
    releaseLock();
  };
  process.on('exit', restore);
  let result: 'quit' | 'demo' | 'closed' = 'quit';
  const app = render(
    React.createElement(App, {
      cfg,
      lang,
      initial: state,
      daily,
      setupHint,
      // Not the same as !setupHint: an old event log hides the hint, yet the hooks may be gone.
      hooked: opts.demo || hooked,
      tools: opts.demo ? undefined : foundTools(),
      hookedIn,
      // Repaired hooks are new ones to Codex: it asks to trust them again.
      notice: [restoredNote, ...refreshed.map((id) => t(lang, id === 'codex' ? 'trust_codex' : 'hooks_refreshed', {}, id))].filter(Boolean),
      cwd: process.cwd(),
      demo: opts.demo ? (opts.back ? 'back' : 'quit') : undefined,
      onDemo: opts.demo ? undefined : () => (result = 'demo'),
      trial: isTrial(),
      onClose: () => (result = 'closed'),
      checkUpdate: opts.demo ? undefined : () => checkUpdateCached(lang),
    }),
    { exitOnCtrlC: true },
  );
  // Closing the window or pane (SIGHUP, on Windows too), kill / pkill (SIGTERM), kill -INT and Ctrl+Break
  // never emit 'exit': Ink's signal-exit unmounts and re-raises the signal, so restore() never ran (lock left
  // behind; a surviving shell stuck in the alternate screen with mouse reporting on). signal-exit stands
  // aside when the signal has other listeners: unmount Ink, restore, then exit as the signal would have.
  const signals: NodeJS.Signals[] = ['SIGHUP', 'SIGTERM', 'SIGINT', ...(process.platform === 'win32' ? (['SIGBREAK'] as const) : [])];
  const onSignal = (sig: NodeJS.Signals) => {
    try {
      app.unmount();
    } catch {
      /* the terminal is already gone */
    }
    stopDemo?.();
    restore();
    // Closing the pane: Windows gives the process a few seconds for this before it ends it anyway.
    void letGoOfPhone().finally(() => process.exit(128 + (os.constants.signals[sig] ?? 1)));
  };
  for (const sig of signals) process.on(sig, onSignal);
  try {
    await app.waitUntilExit();
  } catch (e) {
    // An error in any render or effect: Ink draws it on the alternate screen, which leaving throws away.
    // Leave first, then say what happened on the normal screen, with where to report it.
    stopDemo?.();
    restore();
    console.error(`${(e as Error)?.stack ?? e}\n\n${t(lang, 'crashed')}`);
    await letGoOfPhone();
    process.exit(1);
  } finally {
    for (const sig of signals) process.off(sig, onSignal);
  }
  stopDemo?.();
  restore();
  process.removeListener('exit', restore);
  if (opts.demo) {
    if (home === undefined) delete process.env.COWAIT_HOME;
    else process.env.COWAIT_HOME = home;
  }
  return result;
}

/** At most one registry lookup a day; the answer is cached in the data folder. */
async function checkUpdateCached(lang: Lang): Promise<{ version: string; command: string } | null> {
  const file = path.join(dataDir(), 'update.json');
  const cache = readJson<{ at?: number; latest?: string | null }>(file, {});
  let latest = cache.latest ?? null;
  if (!cache.at || Date.now() - cache.at > 24 * 60 * 60 * 1000) {
    latest = await latestVersion();
    try {
      writeJsonAtomic(file, { at: Date.now(), latest });
    } catch {
      /* read-only data folder: just check again next time */
    }
  }
  return latest && isNewer(latest, version()) ? { version: latest, command: updateCommand(installKind(), lang) } : null;
}

// ------------------------------------------------------------------ report

async function cmdReport(args: string[], lang: Lang): Promise<void> {
  const zh = lang === 'zh';
  const days = Math.max(1, Math.min(120, Number(opt(args, '--days') ?? 7) || 7));
  const { buildReport, reportHtml, reportMarkdown } = await import('./report.js');
  // Up to date even if the panel has not run since Claude's last turns (nothing is saved).
  const s = currentState();
  setAgents(s.agents[0] ?? 'claude', s.agents);
  const r = buildReport(s, days);
  const pctText = r.coverage === null ? '—' : `${Math.round(r.coverage * 100)}%`;
  console.log(
    saidOf(
      zh
        ? `\n${r.from} – ${r.to}：Claude 干活 ${r.turns} 轮，改了 ${r.files} 个文件；你认真看过 ${r.read} 个（${pctText}），标出问题 ${r.flagged} 个`
        : `\n${r.from} – ${r.to}: Claude worked ${r.turns} turns and changed ${r.files} files; you read ${r.read} (${pctText}) and flagged ${r.flagged}`,
    ),
  );
  const md = flag(args, '--md');
  const body = md ? reportMarkdown(r, lang, version()) : reportHtml(r, lang, version());
  const out = opt(args, '--out') ?? path.join(dataDir(), 'reports', `cowait-report-${r.to}.${md ? 'md' : 'html'}`);
  ensureDir(path.dirname(out));
  fs.writeFileSync(out, body);
  ok(zh ? `报告已保存：${out}` : `Report saved: ${out}`);
  console.log('');
}

// ------------------------------------------------------------------ install / doctor

async function confirm(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(question)).trim().toLowerCase();
    return answer === '' || answer === 'y' || answer === 'yes' || answer === '是';
  } finally {
    rl.close();
  }
}

/** `cowait install codex`, `cowait install all`: the tools named, or none when nothing was. */
function toolsIn(args: string[]): AgentId[] {
  if (args.includes('all')) return foundTools();
  return AGENT_IDS.filter((id) => args.some((a) => toolNamed(a) === id));
}

/** The events hooks written by an older Cowait lack, each with what it is for. */
function laterEvents(events: string[], zh: boolean): string {
  const why: Record<string, [string, string]> = {
    StopFailure: ['出错停下时提醒你', 'tells you when a turn stops on an error'],
    PostToolUseFailure: ['失败的命令改了哪些文件、测试没过', 'files a failed command changed, and failed tests'],
  };
  return events.map((ev) => (why[ev] ? (zh ? `${ev}（${why[ev][0]}）` : `${ev} (${why[ev][1]})`) : ev)).join(zh ? '、' : ', ');
}

async function cmdInstall(args: string[], lang: Lang): Promise<void> {
  const scope: Scope = flag(args, '--project') ? 'project' : 'user';
  const zh = lang === 'zh';
  const statusline = flag(args, '--statusline');
  const found = foundTools();
  const named = toolsIn(args);
  const ids = named.length ? named : defaultTools(found);

  // Say exactly what will change before touching anything.
  console.log(zh ? '\ncowait install 将会：' : '\ncowait install will:');
  for (const id of ids) {
    const file = toolSettingsPath(id, scope);
    const st = toolStatus(id, scope);
    const events = [...st.installed, ...st.missing, ...st.later];
    info(`${zh ? '修改' : 'edit'} ${file}${fs.existsSync(file) ? '' : zh ? '（不存在，会新建）' : ' (does not exist yet, will be created)'}`);
    info(
      zh
        ? `添加 ${events.length} 条 hooks（${events.join(' / ')}），` + (scope === 'user' ? `对这台电脑上所有项目的 ${AGENTS[id].product} 生效` : '只对当前项目生效')
        : `add ${events.length} hooks (${events.join(' / ')}), ` + (scope === 'user' ? `for ${AGENTS[id].product} in every project on this machine` : 'for this project only'),
    );
  }
  if (statusline) info(zh ? '启用 Cowait 状态栏（已有自定义状态栏时不覆盖，除非 --force）' : 'enable the Cowait status line (an existing one is kept unless --force)');
  info(zh ? '其他配置一律不动；改之前先备份原文件；随时可以 cowait uninstall 撤销' : 'leave everything else untouched, back the file up first, and can be undone with cowait uninstall');
  if (scope === 'user') info(zh ? '只想在一个项目里试？用 cowait install --project' : 'Just trying it in one project? Use cowait install --project');
  const others = named.length ? [] : found.filter((id) => !ids.includes(id));
  if (others.length)
    info(zh ? `这台电脑上还有 ${toolNames(others, lang)}，也能接入：cowait install ${others.join(' ')}` : `Also on this machine: ${toolNames(others, lang)}. To hook up: cowait install ${others.join(' ')}`);

  if (!flag(args, '--yes') && !flag(args, '-y')) {
    if (!process.stdin.isTTY) {
      console.log(zh ? '\n非交互环境：确认无误后加 --yes 重新运行。' : '\nNot interactive: re-run with --yes to confirm.');
      process.exitCode = 1;
      return;
    }
    if (!(await confirm(zh ? '\n继续吗？[Y/n] ' : '\nContinue? [Y/n] '))) {
      console.log(zh ? '已取消，什么都没改。' : 'Cancelled. Nothing was changed.');
      return;
    }
  }

  const off = ids.includes('claude') ? hooksOff() : null;
  const steps: string[] = [];
  for (const id of ids) {
    const { product } = AGENTS[id];
    let r: ReturnType<typeof installTool>;
    try {
      r = installTool(id, { scope, statusline, force: flag(args, '--force') });
    } catch (e: any) {
      if (ids.length === 1) throw e;
      // One tool's broken settings do not keep the others from being hooked up.
      console.log('');
      bad(`${product}: ${e?.message ?? e}`);
      process.exitCode = 1;
      continue;
    }
    if (id === 'claude' && off) {
      console.log(zh ? '\nCowait 的 hooks 已写好，但 Claude Code 现在不会运行它们：' : "\nCowait's hooks are written, but Claude Code will not run them yet:");
      bad(hooksOffMessage(off, zh));
    } else console.log(zh ? `\nCowait 已接入 ${product} ✓` : `\nCowait is hooked into ${product} ✓`);
    ok(`${zh ? '配置文件' : 'settings'}: ${r.file}`);
    if (r.backup) ok(`${zh ? '原文件已备份到' : 'backup'}: ${r.backup}`);
    const name = toolSettingsName(id, 'project');
    if (r.excluded)
      ok(zh ? `已让 git 忽略 ${name}（规则写在 ${r.excluded}，只在本机，不会被提交）` : `Kept ${name} out of git (a rule in ${r.excluded}, local to this clone, never committed)`);
    if (r.claude?.statusline === 'set') ok(zh ? '已启用 Cowait 状态栏' : 'Cowait status line enabled');
    const cv = r.claude?.form === 'line' ? claudeVersion() : null;
    if (cv)
      bad(
        zh
          ? `你的 Claude Code 是 ${cv.join('.')}，比 ${MIN_CLAUDE.join('.')} 旧：hooks 先按旧写法（一行命令）写入，能用；请运行 claude update`
          : `Your Claude Code is ${cv.join('.')}, older than ${MIN_CLAUDE.join('.')}: the hooks were written as one command line, which it can run; please run claude update`,
      );
    if (r.claude?.statusline === 'kept-existing')
      info(zh ? '你已经有自定义状态栏，没有覆盖（加 --force 可替换，卸载时会还原）' : 'You already have a custom status line; kept it (use --force to replace; uninstall restores it)');
    const trust = trustStep(id, scope);
    if (trust) steps.push(t(lang, trust));
  }
  ok(`${zh ? '数据目录' : 'data folder'}: ${dataDir()}`);
  const session = toolNames(ids, lang);
  steps.push(
    ...(zh
      ? [
          `正在运行的 ${session} 一般会自动加载新 hooks；没有反应就重开一个会话`,
          '在旁边开一个终端分屏运行 `cowait`（Windows Terminal、tmux、zellij、WezTerm、kitty、iTerm2、macOS 上的 Ghostty 里可以直接 `cowait split`）',
          '不放心可以先跑 `cowait doctor` 自检，或 `cowait demo` 试玩',
        ]
      : [
          `Running ${session} sessions normally pick up new hooks by themselves; if one does not, open a new session`,
          'Run `cowait` in a pane next to it (`cowait split` does it in Windows Terminal, tmux, zellij, WezTerm, kitty, iTerm2 and, on macOS, Ghostty)',
          '`cowait doctor` checks the setup, `cowait demo` lets you try it',
        ]),
  );
  console.log(`\n${zh ? '下一步：' : 'Next:'}\n${steps.map((s, i) => `  ${i + 1}. ${s}`).join('\n')}\n`);
}

/** Hooks in a settings file that is not plain JSON (see unreadableHooks): what to do about it. */
const cannotRead = (file: string, zh: boolean) =>
  zh
    ? `${file} 里还有 Cowait 的 hooks，但这个文件不是标准 JSON（可能写了注释），所以没有动它。请删掉带 ${HOOK_MARK} 的那几项，或去掉注释后再运行一次`
    : `${file} still has Cowait's hooks, but it is not plain JSON (a comment, perhaps), so it was left alone. Delete the entries with ${HOOK_MARK} in them, or remove the comments and run this again`;

/**
 * Every place Cowait installs to: the user settings and this folder's project settings (the
 * welcome screen's default) of every tool, so `cowait uninstall` before removing Cowait leaves no
 * hook behind.
 */
function cmdUninstall(args: string[], lang: Lang): void {
  const zh = lang === 'zh';
  const only = flag(args, '--project') !== flag(args, '--global');
  const scopes: Scope[] = only ? [flag(args, '--project') ? 'project' : 'user'] : ['user', 'project'];
  const named = args.includes('all') ? [...AGENT_IDS] : toolsIn(args);
  for (const id of named.length ? named : AGENT_IDS)
    for (const scope of scopes) {
      const stuck = unreadableHooks(id, scope);
      if (stuck) {
        bad(cannotRead(stuck, zh));
        process.exitCode = 1;
        continue;
      }
      // Settings of a tool nobody hooked up are not worth a line, except Claude Code's (or one asked for).
      if (id !== 'claude' && !named.length && !toolStatus(id, scope).installed.length) continue;
      let r: ReturnType<typeof uninstallTool>;
      try {
        r = uninstallTool(id, { scope });
      } catch (e: any) {
        // One tool's broken settings do not keep the hooks of the others in place.
        bad(`${AGENTS[id].product}: ${e?.message ?? e}`);
        process.exitCode = 1;
        continue;
      }
      if (r.changed) ok(zh ? `已从 ${r.file} 移除 Cowait 的 hooks（其他配置原样保留）` : `Removed Cowait hooks from ${r.file} (everything else untouched)`);
      if (r.backup) ok(`${zh ? '原文件已备份到' : 'backup'}: ${r.backup}`);
      if (!r.changed) info(zh ? `${r.file} 里没有 Cowait 的配置` : `No Cowait entries in ${r.file}`);
    }
  if (scopes.includes('project')) info(zh ? '其他项目也接入过？在每个项目文件夹里运行一次 cowait uninstall' : 'Hooked up other project folders too? Run cowait uninstall in each of them');
  info(zh ? `你的数据还在 ${dataDir()}，不需要可以直接删除` : `Your data is still in ${dataDir()}; delete it if you like`);
}

/** Run the installed hook the way this tool does: Claude Code the program itself, others through their shell. */
function smokeTest(id: AgentId): { ok: boolean; ms: number; detail: string } {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cowait-doctor-'));
  const t0 = Date.now();
  const r = runToolHook(id, samplePrompt(id, process.cwd(), 'doctor'), { ...process.env, COWAIT_HOME: tmp });
  const ms = Date.now() - t0;
  let logged = false;
  try {
    logged = fs.readFileSync(path.join(tmp, 'events.jsonl'), 'utf8').includes('"doctor"');
  } catch {
    /* no file */
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  if (r.status === 0 && logged) return { ok: true, ms, detail: '' };
  const detail = (r.stderr ?? '').toString().trim() || r.error?.message || (r.status === 0 ? 'it ran but logged no event' : `exit ${r.status}`);
  return { ok: false, ms, detail: detail.slice(0, 300) };
}

/** Paths compare without case or slash direction on Windows. */
const normPath = (x: string) => (process.platform === 'win32' ? x.replace(/\\/g, '/').toLowerCase() : x);
const samePath = (a: string, b: string) => normPath(a) === normPath(b);

async function cmdDoctor(lang: Lang): Promise<void> {
  const zh = lang === 'zh';
  console.log(zh ? '\nCowait 自检\n' : '\nCowait doctor\n');
  if (isCompiled()) {
    // The binary carries its own runtime and runs the hook itself (`cowait hook`).
    ok(`${zh ? '独立可执行文件' : 'standalone binary'} v${version()}: ${process.execPath}`);
  } else {
    const major = Number(process.versions.node.split('.')[0]);
    (major >= 20 ? ok : bad)(`Node ${process.version} ${zh ? '（需要 ≥ 20）' : '(need ≥ 20)'}`);
    const hookJs = path.join(packageRoot(), 'dist', 'hook.js');
    (fs.existsSync(hookJs) ? ok : bad)(`${zh ? 'hook 脚本' : 'hook script'}: ${hookJs}`);
  }

  let hook: HookExec | null = null;
  let outdated: Scope | null = null;
  const inProject = hookStatus(readClaudeSettings('project')).installed.length > 0;
  const found = foundTools();
  const others = AGENT_IDS.filter((id) => id !== 'claude');
  const otherStatus = others.flatMap((id) => (['user', 'project'] as Scope[]).map((scope) => ({ scope, ...toolStatus(id, scope) }))).filter((x) => x.installed.length);
  for (const scope of ['user', 'project'] as Scope[]) {
    const s = readClaudeSettings(scope);
    const st = hookStatus(s);
    const file = claudeSettingsPath(scope);
    if (st.installed.length === 0) {
      if (scope !== 'user') continue;
      // Project-only installs are a deliberate choice, not a problem.
      if (inProject) info(zh ? '全局没装（只在这个项目里生效，这是 --project 模式）' : 'Not installed globally (project-only, via --project)');
      // Cowait next to another tool only: Claude Code without hooks is a choice too.
      else if (otherStatus.length || !defaultTools(found).includes('claude')) info(zh ? 'Claude Code 没接入（要接入：cowait install claude）' : 'Claude Code is not hooked up (to do it: cowait install claude)');
      else bad(zh ? `${file} 里还没有 Cowait 的 hooks —— 运行 cowait install（或 cowait install --project 只装当前项目）` : `No Cowait hooks in ${file} — run cowait install (or cowait install --project)`);
      continue;
    }
    const configured = ourHook(s);
    hook ??= configured;
    // A Node upgrade or a moved package leaves hooks that fail on every event (install fixes their form too).
    const gone = configured && missingFile(configured);
    if (st.outdated && !gone) outdated ??= scope;
    if (st.missing.length) bad(`${file}: ${zh ? '缺少' : 'missing'} ${st.missing.join(', ')}`);
    else ok(`${zh ? 'hooks 已配置' : 'hooks configured'} (${st.installed.length}/${st.installed.length + st.later.length}): ${file}`);
    if (st.later.length)
      info(
        zh
          ? `还没加上新的 ${laterEvents(st.later, zh)}—— 再运行一次 cowait install${scope === 'project' ? ' --project' : ''} 就有了`
          : `Not added yet: ${laterEvents(st.later, zh)} — run cowait install${scope === 'project' ? ' --project' : ''} again to add`,
      );
    const again = `cowait install${scope === 'project' ? ' --project' : ''}`;
    if (gone)
      bad(
        zh
          ? `这些 hooks 要运行 ${gone}，它已经不在了 —— 运行 ${again}（或打开一次面板，会自动修好）`
          : `These hooks run ${gone}, which no longer exists — run ${again} (or open the panel once; it repairs them)`,
      );
  }
  const off = hooksOff();
  if (off) bad(hooksOffMessage(off, zh));
  const mine = hookExec();
  // Only ever shown, never run: a project's settings can hold any command with our marker in it.
  if (hook && !(samePath(hook.command, mine.command) && hook.args.length === mine.args.length && hook.args.every((a, i) => samePath(a, mine.args[i]))))
    info(
      zh
        ? `已配置的 hook 指向别处（自检不运行它）：${showExec(hook)}；cowait install 会改成指向这一份`
        : `Configured hook points elsewhere (doctor does not run it): ${showExec(hook)}; cowait install points it here`,
    );
  for (const st of otherStatus) {
    const again = `cowait install ${st.id}${st.scope === 'project' ? ' --project' : ''}`;
    const { product } = AGENTS[st.id];
    if (st.missing.length) bad(`${product}: ${st.file}: ${zh ? '缺少' : 'missing'} ${st.missing.join(', ')} — ${zh ? '运行' : 'run'} ${again}`);
    else ok(`${product} ${zh ? 'hooks 已配置' : 'hooks configured'} (${st.installed.length}/${st.installed.length + st.later.length}): ${st.file}`);
    if (st.later.length) info(zh ? `还没加上新的 ${laterEvents(st.later, zh)}—— 再运行一次 ${again} 就有了` : `Not added yet: ${laterEvents(st.later, zh)} — run ${again} again to add`);
    if (st.gone) bad(zh ? `这些 hooks 要运行 ${st.gone}，它已经不在了 —— 运行 ${again}` : `These hooks run ${st.gone}, which no longer exists — run ${again}`);
    const trust = trustStep(st.id, st.scope);
    if (trust) info(t(lang, trust));
  }
  const stuck = AGENT_IDS.flatMap((id) => (['user', 'project'] as Scope[]).map((scope) => ({ id, file: unreadableHooks(id, scope) }))).filter((x) => x.file);
  for (const x of stuck) bad(cannotRead(x.file!, zh));
  const free = found.filter((id) => id !== 'claude' && !otherStatus.some((x) => x.id === id) && !stuck.some((x) => x.id === id));
  if (free.length) info(zh ? `还能接入 ${toolNames(free, lang)}：cowait install ${free.join(' ')}` : `Can also hook up ${toolNames(free, lang)}: cowait install ${free.join(' ')}`);
  const cv = claudeVersion();
  // sh runs a one-line hook fine, and a Claude Code too old for exec form needs one (the version line says so).
  if (outdated && process.platform === 'win32' && !(cv && olderThan(cv, MIN_CLAUDE)))
    bad(
      zh
        ? `这些 hooks 是旧版写法（一行命令），Claude Code 用 PowerShell 跑 hook 时会失败 —— 打开一次面板会自动更新，或运行 cowait install${outdated === 'project' ? ' --project' : ''}`
        : `These hooks use the old one-line command, which fails when Claude Code runs hooks in PowerShell — open the panel once (it updates them) or run cowait install${outdated === 'project' ? ' --project' : ''}`,
    );
  if (!cv) info(zh ? '没找到 claude 命令，没法检查 Claude Code 的版本' : 'claude is not on PATH; could not check the Claude Code version');
  else if (olderThan(cv, MIN_CLAUDE))
    bad(
      zh
        ? `Claude Code ${cv.join('.')} 太旧，Cowait 的 hooks 需要 ${MIN_CLAUDE.join('.')} 或更新 —— 运行 claude update`
        : `Claude Code ${cv.join('.')} is too old: Cowait's hooks need ${MIN_CLAUDE.join('.')} or newer — run claude update`,
    );
  else ok(`Claude Code ${cv.join('.')}`);
  for (const id of ['claude' as AgentId, ...new Set(otherStatus.map((x) => x.id))]) {
    const smoke = smokeTest(id);
    const via = id === 'claude' ? '' : zh ? `（按 ${AGENTS[id].product} 的方式）` : ` (the way ${AGENTS[id].product} runs it)`;
    if (smoke.ok) ok(zh ? `hook 实测通过${via}（${smoke.ms}ms）` : `hook smoke test passed${via} (${smoke.ms}ms)`);
    else
      bad(
        zh
          ? `hook 实测失败${via}：${smoke.detail} —— 重新安装 Cowait，再运行 cowait install`
          : `hook smoke test failed${via}: ${smoke.detail} — reinstall Cowait, then run cowait install`,
      );
  }

  if (readEdited(paths.config()).broken)
    bad(
      zh
        ? `${paths.config()} 不是有效的 JSON，正在用默认设置（消息标题先关着）：改好它，或删掉它`
        : `${paths.config()} is not valid JSON, so the defaults apply (with prompt titles off): fix it, or delete it`,
    );
  try {
    ensureDir(dataDir());
    fs.accessSync(dataDir(), fs.constants.W_OK);
    ok(`${zh ? '数据目录可写' : 'data folder writable'}: ${dataDir()}`);
  } catch {
    bad(`${zh ? '数据目录不可写' : 'data folder not writable'}: ${dataDir()}`);
  }
  try {
    const m = fs.statSync(paths.events()).mtimeMs;
    const hookedIn = hookedTools();
    const names = toolNames(hookedIn.length ? hookedIn : ['claude'], lang);
    info(`${zh ? `最近一次收到 ${names} 的事件` : `last event from ${names}`}: ${t(zh ? 'zh' : 'en', 'rv_ago', { t: fmtAgo(Date.now() - m, zh ? 'zh' : 'en') })}`);
  } catch {
    info(
      zh
        ? '还没收到过 Claude Code 的事件（给 Claude Code 发一条消息试试；没反应就重开一个会话）'
        : 'No events from Claude Code yet (send Claude Code a message; if nothing arrives, open a new session)',
    );
  }
  const prov = await detectProvider(loadConfig());
  info(
    `${zh ? 'AI 出题' : 'AI flashcards'}: ${
      prov === 'anthropic' ? (process.env.ANTHROPIC_API_KEY ? 'ANTHROPIC_API_KEY' : 'ANTHROPIC_AUTH_TOKEN') + (apiHost() ? ` → ${apiHost()}` : '') : prov === 'claude-cli' ? (zh ? 'claude 命令（用你已登录的账号）' : 'claude CLI (your signed-in account)') : zh ? '不可用（内置卡组照常能用）' : 'unavailable (built-in decks still work)'
    }`,
  );
  console.log('');
}

// ------------------------------------------------------------------ misc commands

function cmdStats(lang: Lang): void {
  // Up to date even if the panel has not run since Claude's last turns (nothing is saved).
  const s = currentState();
  setAgents(s.agents[0] ?? 'claude', s.agents);
  const zh = lang === 'zh';
  const cov = coverage(s);
  const T = s.totals;
  console.log(zh ? '\nCowait 统计\n' : '\nCowait stats\n');
  const lv = levelInfo(s.xp);
  const sk = streak(s);
  console.log(`  Lv.${lv.level} ${levelTitle(lv.level)[lang]} (${lv.into}/${lv.need} XP) · 🔥 ${sk.days} (${zh ? '最长' : 'best'} ${s.bestStreak})${relaxed(loadConfig()) ? '' : ` · ⚡ ${s.energy}`} · 💰 ${s.coins}`);
  console.log(saidOf(
    zh
      ? `  Claude 干活的轮次 ${T.turns} · 测试通过的轮次 ${T.testsPassed}\n  改动卡片 ${T.cards} · 你审过 ${T.reviewed + T.flagged}（其中标出问题 ${T.flagged}）· 扫一眼就过 ${T.skimmed} · 跳过 ${T.skipped} · 待审 ${pendingCards(s).length}\n  AI 代码人工审阅覆盖率 ${cov === null ? '—' : Math.round(cov * 100) + '%'}（扫一眼就过的不算）\n  转达给 Claude 的留言 ${T.delivered} 条\n  刷卡 ${T.learned} 张 · 捉虫地牢 ${T.runs} 局，通关 ${T.wins} 次，最深第 ${T.bestFloor} 层 · 栈机谜题 ${T.puzzles} 道 · 代码速打 ${T.sprints} 轮${s.best.wpm ? `（最快 ${s.best.wpm} WPM）` : ''}\n  成就 ${Object.keys(s.achievements).length} 个 · 详细报告：cowait report`
      : `  Claude turns ${T.turns} · turns with passing tests ${T.testsPassed}\n  Change cards ${T.cards} · reviewed ${T.reviewed + T.flagged} (${T.flagged} flagged) · skimmed ${T.skimmed} · skipped ${T.skipped} · pending ${pendingCards(s).length}\n  Human review coverage of AI code ${cov === null ? '—' : Math.round(cov * 100) + '%'} (skims don't count)\n  Notes relayed to Claude ${T.delivered}\n  Flashcards ${T.learned} · Debug Dungeon runs ${T.runs}, wins ${T.wins}, deepest floor ${T.bestFloor} · Stack Puzzles ${T.puzzles} · Code Sprints ${T.sprints}${s.best.wpm ? ` (best ${s.best.wpm} WPM)` : ''}\n  Achievements ${Object.keys(s.achievements).length} · Full report: cowait report`,
  ));
  console.log('');
}

async function cmdLearn(args: string[], lang: Lang): Promise<void> {
  const topic = args.filter((a, i) => !a.startsWith('-') && args[i - 1] !== '-n').join(' ').trim();
  const zh = lang === 'zh';
  if (!topic) {
    console.log(zh ? '用法：cowait learn "想学的主题" [-n 12]' : 'Usage: cowait learn "topic" [-n 12]');
    return;
  }
  const n = Math.max(3, Math.min(30, Number(opt(args, '-n') ?? 12) || 12));
  const cfg = loadConfig();
  const provider = await detectProvider(cfg);
  if (!provider) {
    console.log(t(lang, 'ln_no_provider'));
    process.exit(1);
  }
  // Say which model writes them: the API is paid per use, claude -p counts against the plan.
  const via = providerLabel(provider, cfg);
  console.log(zh ? `正在为「${topic}」出 ${n} 张卡（${via}）……` : `Writing ${n} cards on "${topic}" (${via})…`);
  const { generateTopicDeck } = await import('./learn/generate.js');
  const { saveDeck } = await import('./learn/decks.js');
  let d;
  try {
    d = await generateTopicDeck(topic, n, lang, cfg);
  } catch (e) {
    console.log(t(lang, 'ln_failed', { e: aiErrorText(e, lang) }));
    process.exit(1);
  }
  saveDeck(d);
  chooseDeck(d.id);
  ok(zh ? `好了，共 ${d.cards.length} 张，已设为当前卡组` : `Done: ${d.cards.length} cards, set as the current deck`);
}

const SPLIT_NAMES = { tmux: 'tmux', zellij: 'zellij', wezterm: 'WezTerm', kitty: 'kitty', iterm2: 'iTerm2', ghostty: 'Ghostty', 'windows-terminal': 'Windows Terminal' };

/** Start a launcher that keeps running (wt.exe hands off and exits): resolves once it has started, or with its error. */
function spawnDetached(bin: string, args: string[], env: NodeJS.ProcessEnv): Promise<Error | null> {
  return new Promise((resolve) => {
    // Neither event within 3 s (a runtime that never says): assume it started, as before.
    const timer = setTimeout(() => resolve(null), 3000);
    const done = (e: Error | null) => {
      clearTimeout(timer);
      resolve(e);
    };
    try {
      const child = spawn(bin, args, { detached: true, stdio: 'ignore', env });
      child.once('spawn', () => done(null));
      child.once('error', (e) => done(e));
      child.unref();
    } catch (e) {
      done(e as Error);
    }
  });
}

/** How long `cowait close` waits for the panel: it looks every 400 ms once it is up, and saves before it quits. */
const CLOSE_WAIT_MS = 8000;

/**
 * PID of the running panel, and the data folder it uses from now on: the real one, else the demo's
 * (`cowait demo`, or d on the welcome screen), which keeps its own lock under `<data>/demo`.
 */
function runningPanel(): number | null {
  const holder = lockHolder();
  if (holder) return holder;
  const home = process.env.COWAIT_HOME;
  process.env.COWAIT_HOME = path.join(dataDir(), 'demo');
  const demo = lockHolder();
  if (!demo) {
    if (home === undefined) delete process.env.COWAIT_HOME;
    else process.env.COWAIT_HOME = home;
  }
  return demo;
}

/** Quits the running panel from anywhere (another terminal, Claude Code's /cowait close), as q in it would. */
async function cmdClose(lang: Lang): Promise<void> {
  const zh = lang === 'zh';
  const holder = runningPanel();
  if (!holder) {
    info(zh ? '没有正在运行的 Cowait 面板' : 'No Cowait panel is running');
    return;
  }
  requestQuit(holder);
  const until = Date.now() + CLOSE_WAIT_MS;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 100));
    // Closed only when the panel took the request and gave its lock back: a lock that merely went away
    // (a panel switching to the demo) or went stale (a stalled panel) is not a panel that quit.
    if (!quitRequested() && lockHolder() !== holder) {
      ok(zh ? '已关闭 Cowait 面板' : 'Closed the Cowait panel');
      return;
    }
  }
  dropQuitRequest();
  bad(zh ? `面板（PID ${holder}）没有响应，请在它里面按 q 退出` : `The panel (PID ${holder}) did not answer: press q in it to quit`);
  process.exitCode = 1;
}

async function cmdSplit(lang: Lang): Promise<void> {
  const zh = lang === 'zh';
  // A second panel for this data folder would only print "already running" in a pane that tmux, zellij,
  // kitty and iTerm2 close at once: say it here, in the user's own pane, and open nothing.
  const holder = lockHolder();
  if (holder) {
    bad(t(lang, 'another', { pid: holder }));
    info(zh ? '在那个面板里按 q（或运行 cowait close）关掉它，再运行 cowait split' : 'Quit it with q in that panel (or cowait close), then run cowait split again');
    process.exitCode = 1;
    return;
  }
  const env = process.env;
  let procVersion = '';
  try {
    if (process.platform === 'linux') procVersion = fs.readFileSync('/proc/version', 'utf8');
  } catch {
    /* not there */
  }
  const tmuxBin = env.TMUX ? onPath('tmux', env) : undefined;
  const ctx = {
    wsl: isWsl(env, process.platform, procVersion),
    cols: process.stdout.isTTY ? process.stdout.columns : undefined,
    // tmux before 3.1 rejects `-l 40%`.
    tmuxVersion: tmuxBin ? spawnSync(tmuxBin, ['-V'], { encoding: 'utf8', timeout: 5000 }).stdout?.trim() : undefined,
  };
  const plan = splitPlan(selfCommand(), process.cwd(), env, ctx);
  if (!plan && ctx.wsl && env.WT_SESSION) {
    console.log(
      zh
        ? '在 WSL 里 Cowait 没法自己打开 Windows Terminal 分屏。按 Alt+Shift+D 分出一个窗格，在里面进入项目目录运行：cowait'
        : 'Inside WSL, Cowait cannot open a Windows Terminal pane by itself. Press Alt+Shift+D to split this pane, then run this in your project folder there: cowait',
    );
    return;
  }
  if (!plan) {
    console.log(manualSplit(env, process.platform, zh));
    return;
  }
  const name = SPLIT_NAMES[plan.via];
  const opened = () => ok(zh ? `已在 ${name} 右侧分屏打开 Cowait` : `Opened Cowait in a ${name} split`);
  // Windows: the launcher's full path from PATH, so a wt.exe in the current folder never stands in for it.
  const bin = process.platform === 'win32' ? onPath(plan.bin) : plan.bin;
  let failure: string;
  if (!bin) failure = zh ? `PATH 里找不到 ${plan.bin}` : `${plan.bin} is not on PATH`;
  else if (plan.detached) {
    const err = await spawnDetached(bin, plan.args, panelEnv(env));
    if (!err) {
      opened();
      return;
    }
    failure = err.message;
  } else {
    const r = spawnSync(bin, plan.args, { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8', timeout: 15000, env: panelEnv(env) });
    if (r.status === 0) {
      opened();
      return;
    }
    failure = (r.error?.message || r.stderr || `exit ${r.status}`).toString();
  }
  bad(`${zh ? `${name} 分屏失败` : `${name} split failed`}: ${failure.trim().slice(0, 300)}`);
  if (plan.via === 'kitty')
    info(
      zh
        ? 'kitty 需要开启远程控制：在 kitty.conf 里加 allow_remote_control yes（左右分屏还要 enabled_layouts splits），然后重启 kitty'
        : 'kitty needs remote control: add `allow_remote_control yes` to kitty.conf (and `enabled_layouts splits` for a side-by-side split), then restart kitty',
    );
  if (plan.via === 'iterm2' || plan.via === 'ghostty')
    info(
      zh
        ? `macOS 会询问是否允许控制 ${name}：在 系统设置 → 隐私与安全性 → 自动化 里允许${plan.via === 'ghostty' ? '（Ghostty 要 1.3 或更新）' : ''}`
        : `macOS must allow controlling ${name}: System Settings → Privacy & Security → Automation${plan.via === 'ghostty' ? ' (Ghostty 1.3 or newer)' : ''}`,
    );
  info(zh ? '也可以自己开一个分屏，运行：cowait' : 'Or open a pane yourself and run: cowait');
  process.exitCode = 1;
}

async function cmdUpdate(args: string[], lang: Lang): Promise<void> {
  const zh = lang === 'zh';
  const kind = installKind();
  const current = version();
  const pm = packageManager();
  const kindName = {
    binary: zh ? '独立可执行文件' : 'standalone binary',
    npm: zh ? `${pm} 全局安装` : `${pm} global install`,
    clone: zh ? 'git 克隆' : 'git clone',
  }[kind];
  console.log(zh ? `\nCowait v${current}（${kindName}）` : `\nCowait v${current} (${kindName})`);
  const latest = await latestVersion();
  const cmd = updateCommand(kind, lang);
  if (latest === null) info(zh ? '查不到最新版本（离线、网络慢，或者还没发布到 npm）' : 'Could not check the latest version (offline, slow network, or not on npm yet)');
  else if (isNewer(latest, current)) ok(zh ? `有新版本：v${latest}` : `New version available: v${latest}`);
  else ok(zh ? `已经是最新版（npm 上最新是 v${latest}）` : `Up to date (latest on npm: v${latest})`);

  if (kind === 'clone') {
    // A clone follows the repository, not npm: pulling is always the update.
    if (!flag(args, '--yes') && !flag(args, '-y')) {
      info(zh ? `更新：${cmd}（或者 cowait update --yes 让 Cowait 来运行）` : `To update: ${cmd} (or cowait update --yes to run it)`);
      console.log('');
      return;
    }
    console.log(`\n> ${cmd}`);
    const gitBin = onPath('git');
    if (!gitBin) {
      bad(zh ? 'PATH 里找不到 git' : 'git is not on PATH');
      process.exitCode = 1;
      return;
    }
    const r = spawnSync(gitBin, ['-C', packageRoot(), 'pull', '--ff-only'], { stdio: 'inherit' });
    if (r.status !== 0) {
      bad(zh ? 'git pull 没有成功，见上面的输出' : 'git pull did not succeed, see above');
      process.exitCode = 1;
      return;
    }
    ok(zh ? '已更新（dist/ 随仓库提交，不用重新构建）。面板要关掉再打开才会用上新版本' : 'Updated (dist/ is committed, nothing to build). Reopen the panel to run the new version');
    console.log('');
    return;
  }
  if (latest === null || isNewer(latest, current)) {
    info(zh ? `更新命令：${cmd}` : `To update, run: ${cmd}`);
    // A file downloaded by hand stays put: the hooks keep running it until they are pointed at the new copy.
    if (kind === 'binary' && !replacesInPlace())
      info(
        zh
          ? `这一份（${process.execPath}）是手动下载的：安装脚本会另装一份新的。装好后用新的那份运行 cowait install（接入过的项目里再运行 cowait install --project），Claude Code 才会用上它`
          : `This copy (${process.execPath}) was downloaded by hand, so the installer adds a new one. Then run cowait install with the new copy (and cowait install --project in projects you hooked up) so Claude Code uses it`,
      );
  }
  console.log('');
}

function cmdConfig(args: string[], lang: Lang): void {
  const cfg = loadConfig();
  const [key, value] = args;
  if (!key) {
    console.log(`# ${paths.config()}`);
    console.log(JSON.stringify(cfg, null, 2));
    return;
  }
  const zh = lang === 'zh';
  if (!(key in DEFAULT_CONFIG)) {
    console.log(zh ? `没有这个配置项：${key}（可用的：${Object.keys(DEFAULT_CONFIG).join(', ')}）` : `Unknown key: ${key} (keys: ${Object.keys(DEFAULT_CONFIG).join(', ')})`);
    process.exit(1);
  }
  const k = key as keyof Config;
  // Only a key: show it (it used to switch a boolean off).
  if (value === undefined) {
    console.log(`${k} = ${JSON.stringify(cfg[k])}`);
    return;
  }
  const v = parseSetting(k, value);
  if (v === undefined) {
    const rule = SETTING_RULES[k];
    const allowed =
      rule.kind === 'bool'
        ? zh
          ? 'true / false（或 on / off）'
          : 'true / false (or on / off)'
        : rule.kind === 'enum'
          ? rule.values.join(' / ')
          : rule.kind === 'int'
            ? zh
              ? `${rule.unit ? '秒数，' : ''}${rule.min} 到 ${rule.max} 的整数`
              : `${rule.unit ? `${rule.unit}, ` : ''}a whole number from ${rule.min} to ${rule.max}`
            : zh
              ? '不能为空'
              : 'any text, not empty';
    bad(zh ? `${k} 不能设为 ${JSON.stringify(value)}，可以是：${allowed}（什么都没改）` : `${k} cannot be ${JSON.stringify(value)}; allowed: ${allowed} (nothing was changed)`);
    process.exitCode = 1;
    return;
  }
  saveConfig({ ...cfg, [k]: v } as Config);
  ok(`${k} = ${JSON.stringify(v)}`);
}

async function cmdStatusline(): Promise<void> {
  let raw = '';
  if (!process.stdin.isTTY) {
    raw = await new Promise<string>((resolve) => {
      let d = '';
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(d);
      };
      const timer = setTimeout(finish, 800);
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (c) => (d += c));
      process.stdin.on('end', finish);
      process.stdin.on('error', finish);
    });
  }
  let input: any = {};
  try {
    input = raw ? JSON.parse(raw) : {};
  } catch {
    /* ignore */
  }
  const cfg = loadConfig();
  process.stdout.write(statusLine(input, loadState(), resolveLang(cfg), relaxed(cfg)));
}

/** `cowait <command> --help`: each command's usage, and the options it accepts (null: not checked). */
const COMMANDS: Record<string, { options: string[] | null; tools?: boolean; zh: string; en: string }> = {
  panel: {
    options: null,
    zh: '用法：cowait\n\n打开面板（放在 Claude Code 旁边的分屏里）。也可以写 cowait panel 或 cowait start。',
    en: 'Usage: cowait\n\nOpens the panel (put it in a pane next to Claude Code). Also: cowait panel, cowait start.',
  },
  install: {
    options: ['--project', '--global', '--statusline', '--force', '--yes', '-y'],
    tools: true,
    zh: `用法：cowait install [工具…] [--project] [--statusline [--force]] [--yes]

接入 AI 编程工具：先列出要改什么，问过你再改，改之前先备份。
  （不加参数）    接入 Claude Code（~/.claude/settings.json），对所有项目生效；没装 Claude Code 就接入找到的那个
  工具           claude、codex、antigravity、gemini、qwen，可以写几个；all 是这台电脑上有的全部
  --project      只装到当前项目（Claude Code 是 .claude/settings.local.json，会让 git 忽略它）
  --statusline   同时启用 Cowait 状态栏（已有的不覆盖，除非加 --force）
  --yes, -y      不再询问（脚本里用）`,
    en: `Usage: cowait install [tool…] [--project] [--statusline [--force]] [--yes]

Hooks Cowait into your coding agent. Shows what will change and asks first; backs the file up.
  (no option)    Claude Code (~/.claude/settings.json), for every project; without it, the tool that is here
  tool           claude, codex, antigravity, gemini, qwen (several are fine); all: every one on this machine
  --project      only this project (for Claude Code .claude/settings.local.json, kept out of git)
  --statusline   also enable the Cowait status line (yours is kept unless --force)
  --yes, -y      do not ask (for scripts)`,
  },
  uninstall: {
    options: ['--project', '--global'],
    tools: true,
    zh: `用法：cowait uninstall [工具…] [--global | --project]

从用户配置（~/.claude/settings.json 等）和当前项目（.claude/settings.local.json 等）里
移除 Cowait 的 hooks 和状态栏，其他配置不动。卸载 Cowait 之前先运行它。
  工具           只处理这几个（claude、codex、antigravity、gemini、qwen），不写就是全部
  --global       只处理用户配置
  --project      只处理当前项目`,
    en: `Usage: cowait uninstall [tool…] [--global | --project]

Removes Cowait's hooks and status line from your user settings (~/.claude/settings.json
and the other tools') and this project's; nothing else is touched.
Run it before removing Cowait.
  tool           only these (claude, codex, antigravity, gemini, qwen); default: all of them
  --global       only the user settings
  --project      only this project`,
  },
  doctor: {
    options: null,
    zh: '用法：cowait doctor\n\n自检：Node、每个 AI 工具里 hooks 的配置、按它们的方式实际运行一次 hook、数据目录、Claude Code 的版本。',
    en: "Usage: cowait doctor\n\nChecks the setup: Node, the hooks in each tool's settings, a real run of the hook the way each tool does it, the data folder, Claude Code's version.",
  },
  demo: {
    options: null,
    zh: '用法：cowait demo [--fast]\n\n用模拟的 Claude 会话试玩面板，数据是假的、单独存放，不需要 Claude Code。\n  --fast         模拟的会话走得更快',
    en: 'Usage: cowait demo [--fast]\n\nThe panel with a simulated Claude session, in a throwaway data folder; no Claude Code needed.\n  --fast         a faster simulated session',
  },
  close: {
    options: null,
    zh: '用法：cowait close\n\n关掉正在运行的面板，和在面板里按 q 一样（先存盘）。可以在别的终端里运行，Claude Code 里是 /cowait close。',
    en: 'Usage: cowait close\n\nQuits the running panel, as q in it does (it saves first). Works from any terminal; in Claude Code it is /cowait close.',
  },
  split: {
    options: null,
    zh: '用法：cowait split\n\n在右侧分屏打开面板（Windows Terminal、tmux、zellij、WezTerm、kitty、iTerm2、macOS 上的 Ghostty）。\n别的终端会告诉你怎么手动分。',
    en: 'Usage: cowait split\n\nOpens the panel in a pane on the right (Windows Terminal, tmux, zellij, WezTerm, kitty, iTerm2, Ghostty on macOS).\nElsewhere it says how to split by hand.',
  },
  update: {
    options: null,
    zh: '用法：cowait update [--yes]\n\n检查新版本，给出这种安装方式的更新命令。\n  --yes          git 克隆安装：直接运行 git pull',
    en: 'Usage: cowait update [--yes]\n\nChecks for a newer version and prints the update command for this install.\n  --yes          for a git clone: run the git pull',
  },
  learn: {
    options: null,
    zh: '用法：cowait learn "主题" [-n 12]\n\n让 AI 出一组抽认卡，设为当前卡组。\n  -n 12          卡片数量（3–30）',
    en: 'Usage: cowait learn "topic" [-n 12]\n\nHas AI write a flashcard deck and makes it the current one.\n  -n 12          how many cards (3–30)',
  },
  stats: {
    options: null,
    zh: '用法：cowait stats\n\n等级、连续天数、Claude 的轮次、审阅覆盖率、游戏纪录。',
    en: 'Usage: cowait stats\n\nLevel, streak, Claude turns, review coverage, game records.',
  },
  report: {
    options: null,
    zh: '用法：cowait report [--days 7] [--md] [--out 文件]\n\n审阅报告：每天、每个项目 Claude 改了什么，你看了多少。\n  --days 7       最近几天（1–120）\n  --md           Markdown 而不是网页\n  --out 文件     保存到哪里（默认在数据目录的 reports 里）',
    en: 'Usage: cowait report [--days 7] [--md] [--out file]\n\nA review report: per day and per project, what Claude changed and what you read.\n  --days 7       how many days (1–120)\n  --md           Markdown instead of a web page\n  --out file     where to save it (default: reports in the data folder)',
  },
  config: {
    options: null,
    zh: `用法：cowait config [键 [值]]

  cowait config           所有配置
  cowait config 键        这一项现在的值
  cowait config 键 值     修改（会检查值是否有效）
配置项见 README 的“配置”一节，大部分也能在 我 → 设置 里改。`,
    en: `Usage: cowait config [key [value]]

  cowait config           all settings
  cowait config key       one setting's value
  cowait config key value change it (the value is checked)
The keys are listed in the README (Configuration); most are also in Me → Settings.`,
  },
  statusline: {
    options: null,
    zh: '用法：cowait statusline\n\nClaude Code 的状态栏调用它（stdin 传入 JSON）；启用：cowait install --statusline。',
    en: 'Usage: cowait statusline\n\nRun by Claude Code for its status line (JSON on stdin); enable it with cowait install --statusline.',
  },
};
COMMANDS.start = COMMANDS.panel;

/**
 * Before any command runs: `--help`/`-h` anywhere prints its usage and does nothing else, and
 * install/uninstall refuse an option they do not know (`uninstall -p` must not quietly act on the
 * user settings). Returns true when the command should not run.
 */
function stopBefore(cmd: string, args: string[], lang: Lang): boolean {
  const c = COMMANDS[cmd];
  if (!c) return false;
  if (args.includes('--help') || args.includes('-h')) {
    console.log(c[lang]);
    return true;
  }
  const unknown = c.options ? args.filter((a) => !c.options!.includes(a) && !(c.tools && (a === 'all' || toolNamed(a)))) : [];
  if (!unknown.length) return false;
  console.log(lang === 'zh' ? `不认识的参数：${unknown.join(' ')}（什么都没改）\n` : `Unknown option: ${unknown.join(' ')} (nothing was changed)\n`);
  console.log(c[lang]);
  process.exitCode = 2;
  return true;
}

function help(lang: Lang): void {
  const zh = lang === 'zh';
  console.log(
    zh
      ? `Cowait v${version()} —— 把等 AI 写代码的时间变成有用的时间

用法：
  cowait                 打开面板（放在 Claude Code 旁边的分屏里）
  cowait install         接入 Claude Code（写入 ~/.claude/settings.json，会先备份）
  cowait install codex   接入别的 AI 工具：codex、antigravity、gemini、qwen，all 是全部
      --project          只装到当前项目（.claude/settings.local.json）
      --yes              不再询问，直接安装（脚本里用）
      --statusline       同时启用 Cowait 状态栏（不会覆盖你已有的状态栏，除非加 --force）
  cowait uninstall       从用户配置和当前项目移除 hooks（其他配置不动）
      --global / --project   只处理其中一处
  cowait doctor          自检
  cowait demo [--fast]   用模拟的 Claude 会话试玩，不需要 Claude Code
  cowait split           在右侧分屏打开面板（Windows Terminal / tmux / zellij / WezTerm / kitty / iTerm2 / Ghostty）
  cowait close           关掉正在运行的面板
  cowait update [--yes]  检查新版本并给出更新命令（git 克隆安装加 --yes 直接 git pull）
  cowait learn "主题"    让 AI 出一组卡片 [-n 12]
  cowait stats           查看统计（含 AI 代码人工审阅覆盖率）
  cowait report          生成审阅报告网页 [--days 7] [--md] [--out 文件]
  cowait config [键 值]  查看或修改配置（只写键：看它现在的值）

每个命令的详细说明：cowait <命令> --help
`
      : `Cowait v${version()} — turn time spent waiting on your coding agent into useful time

Usage:
  cowait                 open the panel (put it in a pane next to Claude Code)
  cowait install         hook into Claude Code (edits ~/.claude/settings.json, backs it up first)
  cowait install codex   another AI tool: codex, antigravity, gemini, qwen, or all
      --project          install for the current project only (.claude/settings.local.json)
      --yes              skip the confirmation (for scripts)
      --statusline       also enable the Cowait status line (never replaces yours unless --force)
  cowait uninstall       remove the hooks from your user settings and this project's
      --global / --project   only one of them (nothing else is touched)
  cowait doctor          check the setup
  cowait demo [--fast]   try it with a simulated Claude session, no Claude Code needed
  cowait split           open the panel in a split (Windows Terminal / tmux / zellij / WezTerm / kitty / iTerm2 / Ghostty)
  cowait close           quit the running panel
  cowait update [--yes]  check for a newer version and show how to update (--yes: git pull for clones)
  cowait learn "topic"   have AI write a flashcard deck [-n 12]
  cowait stats           stats, including human review coverage of AI code
  cowait report          a review report page [--days 7] [--md] [--out file]
  cowait config [k [v]]  show or change settings

More on each command: cowait <command> --help
`,
  );
}

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);
  // Claude Code runs this on every tool call (standalone binary): go straight to the hook, read nothing else.
  if (cmd === 'hook') return runHookProcess();
  const lang = resolveLang(loadConfig());
  if (cmd !== undefined && stopBefore(cmd, args, lang)) return;
  switch (cmd) {
    case undefined:
    case 'panel':
    case 'start':
      return runPanel();
    case 'demo':
      return runPanel({ demo: true, fast: flag(args, '--fast') });
    case 'install':
      return cmdInstall(args, lang);
    case 'uninstall':
      return cmdUninstall(args, lang);
    case 'doctor':
      return cmdDoctor(lang);
    case 'stats':
      return cmdStats(lang);
    case 'learn':
      return cmdLearn(args, lang);
    case 'split':
      return cmdSplit(lang);
    case 'close':
      return cmdClose(lang);
    case 'update':
      return cmdUpdate(args, lang);
    case 'report':
      return cmdReport(args, lang);
    case 'config':
      return cmdConfig(args, lang);
    case 'statusline':
      return cmdStatusline();
    case '-v':
    case '--version':
    case 'version':
      console.log(version());
      return;
    default:
      return help(lang);
  }
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
