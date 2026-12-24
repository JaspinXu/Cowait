/**
 * The phone tab: put your phone's screen next to the panel while Claude works, and take it away
 * when Claude finishes, so "Claude is done, come and look" still reaches you.
 *
 * Cowait does not mirror anything itself. It finds, opens and places another app's window:
 *   iPhone + Windows  Pane (open source, GPL-3.0; you download Pane.exe yourself)
 *   iPhone + macOS    iPhone Mirroring (built into macOS 15+)
 *   Android + any     scrcpy (open source, Apache-2.0)
 * Keeping them as separate programs keeps Cowait MIT-licensed and small, and each tool stays
 * updatable on its own.
 */
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { runCmd, winCtl, type Cells, type Inset, type Rect, type Run, type Screen, type WinCtl, type WinProblem, type WinState, type WinTarget } from './winctl.js';
import { onPath, systemExe } from './exepath.js';
import { dataDir } from './paths.js';
import { findBrowser, IPHONE_ASPECT, kickPane, PhoneViewer, streamReady, type PhoneButton } from './phoneview.js';

export type PhoneKind = 'iphone' | 'android';
export type PhoneTool = 'pane' | 'mirroring' | 'scrcpy';

export const PANE_URL = 'https://github.com/teyboxv1/pane-iphone-mirror-windows/releases/latest';
export const APPLE_DEVICES_URL = 'ms-windows-store://pdp/?productid=9NP83LWLPZ9K';
export const SCRCPY_URL = 'https://github.com/Genymobile/scrcpy#get-the-app';
const ACCESSIBILITY_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';
const MIRRORING_APP = '/System/Applications/iPhone Mirroring.app';

/**
 * How Cowait finds each tool's window. Pane's is a Chrome or Edge app window titled
 * "Pane — your iPhone on Windows"; Chrome's window class is shared by every Chromium and Electron
 * app, so the title has to be Pane's own, not just start with "Pane".
 */
export const TARGETS: Record<PhoneTool, WinTarget> = {
  pane: { title: 'Pane — ', cls: 'Chrome' },
  mirroring: { app: 'iPhone Mirroring' },
  scrcpy: { title: 'Cowait Phone', app: 'scrcpy' },
};

export function toolFor(kind: PhoneKind, platform: NodeJS.Platform = process.platform): PhoneTool | null {
  if (kind === 'android') return 'scrcpy';
  if (platform === 'win32') return 'pane';
  if (platform === 'darwin') return 'mirroring';
  return null;
}

/**
 * Where Cowait's side (finding, placing, hiding the window) has been tried: with a real phone, with an
 * Android emulator only (scrcpy: on Windows 2026-12-09, on Linux and macOS in CI, phone.yml), or not
 * yet (iPhone Mirroring: its documentation only).
 */
export function triedWith(tool: PhoneTool, platform: NodeJS.Platform = process.platform): 'phone' | 'emulator' | 'none' {
  if (tool === 'pane') return platform === 'win32' ? 'phone' : 'none';
  return tool === 'scrcpy' ? 'emulator' : 'none';
}

export function installCommand(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'winget install Genymobile.scrcpy' : platform === 'darwin' ? 'brew install scrcpy' : 'sudo apt install scrcpy';
}

/** macOS: Homebrew's scrcpy does not bring adb along (a formula cannot depend on a cask). */
export const ADB_COMMAND = 'brew install --cask android-platform-tools';

// ------------------------------------------------------------------ what is there

export interface PhoneEnv {
  platform: NodeJS.Platform;
  /** Windows: Apple's phone service answers, from Apple Devices or iTunes (Pane needs it to reach the iPhone over USB). */
  apple?: boolean;
  /**
   * Windows: Apple Devices or iTunes is installed but its phone service is not running. Apple Devices from the
   * Store starts it only once the app has been opened: what opens the app, or '' when Cowait cannot.
   */
  appleIdle?: string;
  /** Windows: where Pane.exe is. */
  pane?: string;
  /** macOS 15 or newer, which has iPhone Mirroring. */
  mirroring?: boolean;
  /** Where scrcpy is. */
  scrcpy?: string;
  /** Where adb is (scrcpy talks to the phone through it). */
  adb?: string;
  /** States of the Android phones adb sees: "device" is ready, "unauthorized" waits for the prompt on the phone. */
  devices?: string[];
  /** The phone scrcpy should show, when adb sees more than one device. */
  serial?: string;
  /** Every device adb sees, when there are several and none is clearly the phone on the cable. */
  many?: string[];
  /** Linux: where xdotool is (Cowait moves windows with it). */
  xdotool?: string;
  /** Linux: false when there is no X11 display to move windows on (Wayland without XWayland). */
  x11?: boolean;
}

export const XDOTOOL_COMMAND = 'sudo apt install xdotool';

const exists = (p: string) => {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
};

/**
 * Names Pane's download is saved under: `Pane.exe`, a browser's `Pane (1).exe`, or a versioned
 * `Pane-1.4.0.exe`. Nothing looser: Cowait runs what it finds, so `pane-whatever.exe` is not it.
 */
const PANE_NAME = /^pane(?:[ _-]?v?\d+(?:\.\d+)*)?(?: ?\(\d+\))?\.exe$/i;

/**
 * Pane.exe: the path you gave (or the one you opened before), else the newest Pane.exe in
 * Downloads or on the Desktop (`folders`: where Windows really keeps them, see shellFolders). A
 * chosen file that is gone is not swapped for another one: you choose again.
 */
export function findPane(given?: string, home = os.homedir(), folders: string[] = []): string | undefined {
  if (given) return paneAt(given).path;
  return newestPane([
    ...folders,
    path.join(home, 'Downloads'),
    path.join(home, 'Desktop'),
    path.join(process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local'), 'Programs', 'Pane'),
  ]);
}

/**
 * Where Windows really keeps the Desktop and Downloads: OneDrive's folder backup moves the Desktop
 * to %USERPROFILE%\OneDrive\Desktop, and Downloads can be moved to another drive. They are listed
 * under User Shell Folders. Read through PowerShell, which prints them as UTF-8 (reg.exe would
 * print a Chinese or accented folder name in the console's code page).
 */
const FOLDERS_PS = [
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  "$k = Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders' -ErrorAction SilentlyContinue",
  "foreach ($n in 'Desktop', '{374DE290-123F-4565-9164-39C4925E467B}') { if ($k -and $k.$n) { [Environment]::ExpandEnvironmentVariables($k.$n) } }",
].join('\n');

let folders: Promise<string[]> | undefined;

/** The Desktop and Downloads folders Windows reports (asked once); none if it cannot be asked. */
export function shellFolders(run?: Run): Promise<string[]> {
  if (!run) return (folders ??= shellFolders(runCmd));
  const encoded = Buffer.from(FOLDERS_PS, 'utf16le').toString('base64');
  return run(systemExe('powershell'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], 10_000).then((r) =>
    r.ok
      ? r.out
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => path.win32.isAbsolute(l))
      : [],
  );
}

function newestPane(dirs: string[]): string | undefined {
  let best: { p: string; t: number } | undefined;
  for (const dir of dirs) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const n of names) {
      if (!PANE_NAME.test(n)) continue;
      const p = path.join(dir, n);
      try {
        const st = fs.statSync(p);
        if (st.isFile() && (!best || st.mtimeMs > best.t)) best = { p, t: st.mtimeMs };
      } catch {
        /* gone */
      }
    }
  }
  return best?.p;
}

/** Why a path you gave is not a Pane.exe: nothing there, not an .exe file, a folder without Pane.exe in it. */
export type PaneMiss = 'none' | 'notexe' | 'nopane';

/**
 * The Pane.exe at a path you gave: the file itself, or the newest Pane.exe in a folder (Explorer's
 * address bar gives you the folder). Anything else could not be started, so it is refused, with why.
 */
export function paneAt(p: string): { path?: string; why?: PaneMiss } {
  let st: fs.Stats;
  try {
    st = fs.statSync(p);
  } catch {
    return { why: 'none' };
  }
  if (st.isDirectory()) {
    const found = newestPane([p]);
    return found ? { path: found } : { why: 'nopane' };
  }
  return st.isFile() && /\.exe$/i.test(p) ? { path: p } : { why: 'notexe' };
}

/** A program on PATH (or where winget and Homebrew put programs, in case PATH has not caught up yet). */
export function findBin(name: string): string | undefined {
  const win = process.platform === 'win32';
  const exe = win ? `${name}.exe` : name;
  const extra = win
    ? [path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Links')]
    : ['/opt/homebrew/bin', '/usr/local/bin', '/snap/bin'];
  const cur = process.env.PATH ?? process.env.Path ?? '';
  const found = onPath(exe, { ...process.env, PATH: [cur, ...extra].filter(Boolean).join(path.delimiter) });
  if (!found) return undefined;
  try {
    return fs.statSync(found).isFile() ? found : undefined;
  } catch (e: any) {
    // WindowsApps / WinGet app aliases may fail statSync with EACCES; onPath already ruled out directories.
    return win && e?.code === 'EACCES' ? found : undefined;
  }
}

/** Apple Devices or iTunes, if installed: the Store app's shell link (it opens the app), else '' (installed, nothing to open). */
function appleApp(): string | undefined {
  const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  try {
    const names = fs.readdirSync(path.join(local, 'Packages'));
    const devices = names.find((n) => /^AppleInc\.AppleDevices_[a-z0-9]+$/i.test(n));
    if (devices) return `shell:AppsFolder\\${devices}!App`;
    if (names.some((n) => /^AppleInc\.iTunes_/i.test(n))) return '';
  } catch {
    /* no Store apps folder */
  }
  const common = process.env.CommonProgramFiles ?? 'C:\\Program Files\\Common Files';
  if (exists(path.join(common, 'Apple', 'Mobile Device Support')) || exists('C:\\Program Files\\iTunes\\iTunes.exe')) return '';
  return undefined;
}

/** usbmuxd, the service that talks to iPhones over USB, listens here while it runs (Pane checks the same port). */
function appleService(): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port: 27015 });
    const end = (ok: boolean) => {
      s.destroy();
      resolve(ok);
    };
    s.setTimeout(400, () => end(false));
    s.on('connect', () => end(true));
    s.on('error', () => end(false));
  });
}

/** `adb devices` output → each device's serial and state. The daemon may print "* daemon started" lines first. */
function adbList(out: string): { serial: string; state: string }[] {
  const lines = out.split(/\r?\n/);
  const head = lines.findIndex((l) => l.startsWith('List of devices'));
  return lines
    .slice(head + 1)
    .map((l) => l.trim().split(/\s+/))
    .filter((p) => p.length >= 2 && p[0] && !p[0].startsWith('*'))
    .map((p) => ({ serial: p[0], state: p[1] }));
}

/** `adb devices` output → each phone's state. */
export function parseAdb(out: string): string[] {
  return adbList(out).map((d) => d.state);
}

/**
 * What adb sees, and which phone scrcpy should show. With more than one device listed (an
 * emulator running, or the phone over Wi-Fi as well as the cable) scrcpy refuses to guess, so
 * Cowait picks the one on the cable: not an emulator, not an address, not a Wi-Fi pairing name.
 * If that is not exactly one device, `many` lists them all and you choose by unplugging.
 */
export function readAdb(out: string): Pick<PhoneEnv, 'devices' | 'serial' | 'many'> {
  const list = adbList(out);
  if (list.length <= 1) return { devices: list.map((d) => d.state) };
  const cable = list.filter((d) => !d.serial.startsWith('emulator-') && !d.serial.includes(':') && !d.serial.includes('._adb-tls-'));
  if (cable.length === 1) return { devices: [cable[0].state], serial: cable[0].serial };
  return { devices: list.map((d) => d.state), many: list.map((d) => d.serial) };
}

/**
 * adb: next to scrcpy (its Windows download ships one), else Android Studio's SDK on a Mac (not
 * on PATH unless you put it there), else PATH.
 */
export function findAdb(scrcpy?: string, platform: NodeJS.Platform = process.platform, home = os.homedir()): string | undefined {
  const name = platform === 'win32' ? 'adb.exe' : 'adb';
  try {
    const sibling = scrcpy && path.join(path.dirname(fs.realpathSync(scrcpy)), name);
    if (sibling && exists(sibling)) return sibling;
  } catch {
    /* look elsewhere */
  }
  const sdk = path.join(home, 'Library', 'Android', 'sdk', 'platform-tools', name);
  if (platform === 'darwin' && exists(sdk)) return sdk;
  return findBin('adb');
}

/**
 * The phone's screen, width per height, upright, from `adb shell wm size`: "Physical size: 1080x2400",
 * and "Override size: …" when one is set (that is what shows).
 */
export function readWmSize(out: string): number | undefined {
  const m = /Override size:\s*(\d+)x(\d+)/.exec(out) ?? /Physical size:\s*(\d+)x(\d+)/.exec(out);
  if (!m) return undefined;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const r = Math.min(a, b) / Math.max(a, b);
  return r >= 0.3 && r <= 1 ? r : undefined;
}

function screenAspect(env: PhoneEnv): Promise<number | undefined> {
  if (!env.adb) return Promise.resolve(undefined);
  const args = [...(env.serial ? ['-s', env.serial] : []), 'shell', 'wm', 'size'];
  return new Promise((resolve) => {
    execFile(env.adb!, args, { timeout: 3000, windowsHide: true }, (err, stdout) => resolve(err ? undefined : readWmSize(String(stdout))));
  });
}

function adbDevices(adb: string): Promise<Pick<PhoneEnv, 'devices' | 'serial' | 'many'>> {
  return new Promise((resolve) => {
    execFile(adb, ['devices'], { timeout: 5000, windowsHide: true }, (err, stdout) => resolve(err ? { devices: [] } : readAdb(String(stdout))));
  });
}

export async function detect(kind: PhoneKind, panePath?: string): Promise<PhoneEnv> {
  const platform = process.platform;
  const env: PhoneEnv = { platform };
  if (kind === 'iphone' && platform === 'win32') {
    const [folders, apple] = await Promise.all([panePath ? [] : shellFolders(), appleService()]);
    env.pane = findPane(panePath, os.homedir(), folders);
    env.apple = apple;
    if (!apple) env.appleIdle = appleApp();
  } else if (kind === 'iphone' && platform === 'darwin') {
    env.mirroring = exists(MIRRORING_APP);
  } else if (kind === 'android') {
    env.scrcpy = findBin('scrcpy');
    env.adb = findAdb(env.scrcpy);
    Object.assign(env, env.scrcpy && env.adb ? await adbDevices(env.adb) : { devices: [] });
    if (platform === 'linux') {
      env.xdotool = findBin('xdotool');
      env.x11 = !!process.env.DISPLAY;
    }
  }
  return env;
}

// ------------------------------------------------------------------ setup steps

export type StepId = 'apple' | 'applerun' | 'pane' | 'ios27' | 'trust' | 'macos15' | 'ios18' | 'access' | 'scrcpy' | 'adb' | 'xdotool' | 'x11' | 'usbdebug' | 'allow' | 'many';
export type StepAction = { kind: 'url'; url: string } | { kind: 'copy'; text: string };
/** ok: checked and done · todo: checked and missing · manual: Cowait cannot check it, you do. */
export interface Step {
  id: StepId;
  state: 'ok' | 'todo' | 'manual';
  action?: StepAction;
  /** What the step's hint names: the devices adb sees, for `many`. */
  detail?: string;
}

export function steps(kind: PhoneKind, env: PhoneEnv): Step[] {
  const tool = toolFor(kind, env.platform);
  if (tool === 'pane')
    return [
      env.apple
        ? { id: 'apple', state: 'ok' }
        : env.appleIdle !== undefined
          ? { id: 'applerun', state: 'todo', ...(env.appleIdle ? { action: { kind: 'url', url: env.appleIdle } } : {}) }
          : { id: 'apple', state: 'todo', action: { kind: 'url', url: APPLE_DEVICES_URL } },
      { id: 'pane', state: env.pane ? 'ok' : 'todo', action: { kind: 'url', url: PANE_URL } },
      { id: 'ios27', state: 'manual' },
      { id: 'trust', state: 'manual' },
    ];
  if (tool === 'mirroring')
    return [
      { id: 'macos15', state: env.mirroring ? 'ok' : 'todo' },
      { id: 'ios18', state: 'manual' },
      { id: 'access', state: 'manual', action: { kind: 'url', url: ACCESSIBILITY_URL } },
    ];
  if (tool === 'scrcpy') {
    const d = env.devices ?? [];
    return [
      { id: 'scrcpy', state: env.scrcpy ? 'ok' : 'todo', action: { kind: 'copy', text: installCommand(env.platform) } },
      // macOS: adb is a separate install there (elsewhere it comes with scrcpy).
      ...(env.platform === 'darwin' ? [{ id: 'adb', state: env.adb ? 'ok' : 'todo', action: { kind: 'copy', text: ADB_COMMAND } } as Step] : []),
      // Linux: Cowait moves the window with xdotool, which works on X11 only.
      ...(env.platform !== 'linux'
        ? []
        : env.x11 === false
          ? [{ id: 'x11', state: 'todo' } as Step]
          : [{ id: 'xdotool', state: env.xdotool ? 'ok' : 'todo', action: { kind: 'copy', text: XDOTOOL_COMMAND } } as Step]),
      { id: 'usbdebug', state: d.length ? 'ok' : 'manual' },
      // Several devices and none clearly on the cable: scrcpy would not know which to show.
      env.many
        ? { id: 'many', state: 'todo', detail: env.many.join(', ') }
        : { id: 'allow', state: d.includes('device') ? 'ok' : d.includes('unauthorized') ? 'todo' : 'manual' },
    ];
  }
  return [];
}

/** Everything Cowait can check is in place (the rest you confirm by trying). */
export function ready(kind: PhoneKind, env: PhoneEnv): boolean {
  const tool = toolFor(kind, env.platform);
  if (tool === 'pane') return !!env.pane;
  if (tool === 'mirroring') return !!env.mirroring;
  if (tool === 'scrcpy')
    return !!env.scrcpy && !env.many && (env.platform !== 'darwin' || !!env.adb) && (env.platform !== 'linux' || (!!env.xdotool && env.x11 !== false));
  return false;
}

// ------------------------------------------------------------------ where the window goes

const ASPECT: Record<PhoneTool, number> = {
  // Pane: the phone plus its button bar beside it. scrcpy: just the screen (about 9 : 19.5) and a title bar.
  pane: 0.62,
  scrcpy: 0.48,
  mirroring: 0.46,
};

/**
 * Next to the terminal if the screen has room on its right, else on its left (a terminal in the middle
 * of the screen), else over the terminal's right edge, which is where `cowait split` puts the panel.
 * Below the terminal's own title bar, so its minimize and close buttons stay reachable.
 */
export function dock(s: Screen, tool: PhoneTool): Rect {
  const k = s.scale || 1;
  const m = Math.round(8 * k);
  const top = Math.round(44 * k);
  const h = Math.max(Math.round(320 * k), Math.min(s.term.h - top - m, s.work.h - 2 * m));
  const w = Math.round(h * ASPECT[tool]);
  const termRight = s.term.x + s.term.w;
  const y = Math.max(s.work.y, s.term.y + top);
  if (termRight + m + w <= s.work.x + s.work.w) return { x: termRight + m, y, w, h };
  if (s.term.x - m - w >= s.work.x) return { x: s.term.x - m - w, y, w, h };
  return { x: Math.max(s.work.x, termRight - w - m), y, w, h };
}

// ------------------------------------------------------------------ on the panel

/**
 * Tools whose window can sit on the phone tab itself, and its shape there, width per height: scrcpy
 * draws just the phone's screen in a window without a frame. Pane draws its own buttons and a phone
 * frame around a small picture, so on the tab Cowait shows its own window instead (phoneview.ts).
 */
const ON_PANEL: Partial<Record<PhoneTool, number>> = { scrcpy: 0.47 };

/**
 * A phone of this shape (width per height) over the phone tab's empty area (`slot`, in the panel's
 * cells): as big as fits, centered, at its top. Null when the area is too small for a phone.
 */
export function onPanel(cells: Cells, slot: Rect, a: number): Rect | null {
  const w = slot.w * cells.cw;
  const h = slot.h * cells.ch;
  let fh = h;
  let fw = fh * a;
  if (fw > w) {
    fw = w;
    fh = fw / a;
  }
  if (fw < 100 || fh < 200) return null;
  return { x: Math.round(cells.x + slot.x * cells.cw + (w - fw) / 2), y: Math.round(cells.y + slot.y * cells.ch), w: Math.round(fw), h: Math.round(fh) };
}

const sameRect = (a: Rect | null | undefined, b: Rect | null | undefined) => (a && b ? a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h : a === b);

export function scrcpyArgs(r: Rect | null, serial?: string, onPanel = false): string[] {
  // On the panel: no frame, and not above other apps (it stays with the terminal instead).
  const args = ['--window-title=Cowait Phone', onPanel ? '--window-borderless' : '--always-on-top', '--stay-awake'];
  if (serial) args.push(`--serial=${serial}`);
  if (r) args.push(`--window-x=${r.x}`, `--window-y=${r.y}`, `--window-width=${r.w}`, `--window-height=${r.h}`);
  return args;
}

/** The system's own handler for a web page or settings page; Windows' by full path, never one in the current folder. */
export function openCommand(url: string, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): [string, string[]] {
  return platform === 'win32' ? [systemExe('explorer', env), [url]] : platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
}

/** The clipboard tool that reads stdin; Windows' by full path. */
export function clipboardCommand(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): [string, string[]] {
  return platform === 'win32' ? [systemExe('clip', env), []] : platform === 'darwin' ? ['pbcopy', []] : ['xclip', ['-selection', 'clipboard']];
}

/** Open a web page or a system settings page with the system's own handler. */
export function openUrl(url: string): void {
  const [bin, args] = openCommand(url);
  try {
    spawn(bin, args, { detached: true, stdio: 'ignore' }).unref();
  } catch {
    /* nothing to open it with */
  }
}

/** Put text on the clipboard; false if there is no clipboard tool. */
export function copyText(text: string): Promise<boolean> {
  const [bin, args] = clipboardCommand();
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      resolve(ok);
    };
    try {
      const p = spawn(bin, args, { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
      p.on('error', () => finish(false));
      p.on('exit', (code) => finish(code === 0));
      p.stdin.on('error', () => finish(false));
      p.stdin.end(text);
    } catch {
      finish(false);
    }
  });
}

// ------------------------------------------------------------------ the phone window, while the panel runs

export type PhoneStatus = 'off' | 'starting' | 'on' | 'hidden';
/**
 * missing: not installed · spawn: would not start · exited: quit before showing a window ·
 * running: started, but no window Cowait can find · nowindow: no window after the wait ·
 * many: adb sees several devices and none is clearly your phone ·
 * the rest: Cowait cannot move windows on this computer (see WinProblem).
 */
export type PhoneError = 'missing' | 'nowindow' | 'spawn' | 'exited' | 'running' | 'many' | WinProblem;

/** Starts a phone app on its own, with extra environment variables; tests pass a stand-in. */
export type Starter = (bin: string, args: string[], env?: NodeJS.ProcessEnv) => ChildProcess;

/** Detached: the phone app keeps running on its own, without a console window, if the panel quits. */
function startApp(bin: string, args: string[], env?: NodeJS.ProcessEnv): ChildProcess {
  const p = spawn(bin, args, { detached: true, stdio: 'ignore', env: env && { ...process.env, ...env } });
  p.unref();
  return p;
}

export interface PhoneView {
  status: PhoneStatus;
  tool?: PhoneTool;
  error?: PhoneError;
  /** The window sits on the phone tab itself (Windows Terminal), not beside the terminal. */
  docked?: boolean;
  /** Pane is open, and Cowait waits for it to mirror the phone to show it on the tab. */
  waiting?: boolean;
  /** Cowait's own iPhone window shows the phone on the tab: its buttons and screenshots work. */
  viewing?: boolean;
  /** Pane mirrors but does not let Cowait show its picture: Pane's own window stays on the tab. */
  paneOwn?: boolean;
}

/** Cowait's own window showing the phone's screen (phoneview.ts); tests swap in a fake. */
export interface ScreenViewer {
  readonly target: WinTarget;
  /** Start it over `r`; how far the browser's own frame reaches in on each side, or null if it did not come up. */
  open(r: Rect): Promise<Inset | null>;
  close(): void;
  /** The phone's screen, narrow side over long side; undefined when the stream does not say. */
  shape?(): Promise<number | undefined>;
  /** Press one of the phone's buttons; false when it did not go through. */
  press?(button: PhoneButton): Promise<boolean>;
  /** The screen as it shows now, saved as a PNG in dir: the file, or null. */
  shot?(dir: string): Promise<string | null>;
}

/** Viewers still open when the panel quits close with it: without the panel their page has nothing to show. */
const openViewers = new Set<ScreenViewer>();
let exitHook = false;
function keepTrack(v: ScreenViewer): void {
  openViewers.add(v);
  if (exitHook) return;
  exitHook = true;
  process.once('exit', () => {
    for (const x of openViewers) x.close();
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class PhoneSession {
  view: PhoneView = { status: 'off' };
  /** Hidden by Cowait when Claude finished (so Cowait may bring it back), not by you. */
  private byUs = false;
  private subs = new Set<() => void>();
  /** Tests make the wait for a new window short. */
  waitMs = 25_000;
  /** What is installed and plugged in; tests and the screenshots swap in a fixed answer. */
  detect: (kind: PhoneKind, panePath?: string) => Promise<PhoneEnv> = detect;
  start: Starter = startApp;
  /** The phone app Cowait started last: while it runs, Enter does not start a second copy. */
  private app?: { tool: PhoneTool; running: boolean; failed?: PhoneError };
  /** Counts opens and releases: an open whose number is no longer current was cancelled. */
  private gen = 0;
  /** The viewer whose window is coming up: starting over closes it at once rather than waiting for it. */
  private opening?: ScreenViewer;
  /** The phone tab's empty area, in the panel's cells, while the tab is showing; null while it is not. */
  private slot: Rect | null = null;
  /** On the panel and hidden only because the tab is not showing: still 'on', it comes back with the tab. */
  private away = false;
  /** Where it was put on the panel last. */
  private placed?: Rect;
  /** The phone's screen, width per height, when its tool can say. */
  private aspect?: number;
  /** The panel's size in cells, which tells its pane from the others in Windows Terminal. */
  grid = () => ({ cols: process.stdout.columns || 0, rows: process.stdout.rows || 0 });
  /** The panel's language, for the viewer's few words. */
  lang: 'zh' | 'en' = 'en';
  /** Windows + Pane: the window that shows just the iPhone's screen on the tab, once Pane mirrors it. */
  paneViewer: () => ScreenViewer | null = () =>
    process.platform === 'win32' && findBrowser() ? new PhoneViewer({ lang: this.lang, profile: path.join(dataDir(), 'phone-window') }) : null;
  /** Whether Cowait can show the iPhone in its own window here (Windows, with Chrome or Edge). */
  viewable = () => process.platform === 'win32' && !!findBrowser();
  /** Whether Pane mirrors the phone, and asking it to start. */
  paneStream = { ready: streamReady, kick: kickPane };
  /** How often to look whether Pane mirrors yet. */
  pollMs = 1500;
  /** On the tab instead of Pane's own window. */
  private viewer?: ScreenViewer;
  /** The shape of the phone the viewer shows (narrow side over long side). */
  private viewAspect?: number;
  /** The viewer's own frame, cut away on the tab. */
  private inset?: Inset;
  /** Pane mirrors the phone: the viewer can show it as soon as the tab shows. */
  private paneReady = false;

  constructor(private ctl: () => WinCtl = winCtl) {}

  subscribe(fn: () => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  private set(v: Partial<PhoneView>) {
    this.view = { ...this.view, ...v };
    for (const f of this.subs) f();
  }

  /** Open the phone (or take over its window if it is already open), place it and bring it to the front. */
  async open(tool: PhoneTool, env: PhoneEnv): Promise<void> {
    if (this.view.status === 'starting') return;
    const gen = this.restart();
    // You switched to the other phone (release) while this one was opening: it stops at its next step.
    const stale = () => gen !== this.gen;
    const end = (error: PhoneError) => {
      if (!stale()) this.set({ status: 'off', error });
    };
    this.set({ status: 'starting', tool, error: undefined });
    const ctl = this.ctl();
    const target = TARGETS[tool];
    // A window Cowait started or moved for a phone you switched away from goes to the taskbar,
    // unless you opened that phone again meanwhile.
    const letGo = async () => {
      if (this.view.tool !== tool) await ctl.hide(target);
    };
    // A window tool that cannot work here would look like a phone window that never appears.
    const problem = await ctl.check();
    if (problem) return end(problem);
    // Asked now, while the terminal is still the window in front. On the phone tab itself if the
    // terminal can say where that is (Windows Terminal), else beside the terminal.
    this.aspect = this.slot && ON_PANEL[tool] && tool === 'scrcpy' ? await screenAspect(env) : undefined;
    const panel = await this.panelRect(ON_PANEL[tool] && (this.aspect ?? ON_PANEL[tool]));
    const screen = panel ? null : await ctl.screen();
    const rect = panel ?? (screen ? dock(screen, tool) : null);
    if (stale()) return;
    let st = await ctl.state(target);
    if (stale()) return;
    if (st === 'none') {
      // The copy started last time is still on its way (or its window is out of sight): wait for it.
      if (!this.running(tool)) {
        const err = this.launch(tool, env, rect, !!panel);
        if (err) return end(err);
      }
      const until = Date.now() + this.waitMs;
      while ((st = await ctl.state(target)) === 'none' && Date.now() < until) {
        const failed = this.app?.tool === tool ? this.app.failed : undefined;
        if (failed) return end(failed);
        await sleep(400);
      }
      if (st === 'none') return end(this.running(tool) ? 'running' : 'nowindow');
      // Started for a phone you switched away from, and it showed up anyway.
      if (stale()) return letGo();
    }
    const docked = !!panel && !!ctl.dock && (await ctl.dock(target, panel));
    if (docked) this.placed = panel;
    else if (rect && !panel) await ctl.place(target, rect, true);
    else {
      // It could not go on the panel after all: beside the terminal, then.
      const s = await ctl.screen();
      if (s) await ctl.place(target, dock(s, tool), true);
      else await ctl.show(target, true);
    }
    if (stale()) return letGo();
    this.byUs = false;
    this.away = false;
    // Pane: once it mirrors, Cowait's own window takes the picture onto the tab.
    // Only where the picture can go on the tab: Windows Terminal, and a browser for the viewer.
    const watch = tool === 'pane' && this.viewable() && (await this.panelRect(IPHONE_ASPECT)) !== null;
    if (stale()) return letGo();
    this.set({ status: 'on', docked, waiting: watch, paneOwn: false });
    if (watch) void this.watchPane(gen);
  }

  /** The window Cowait moves for this phone: its own viewer while that shows the phone, else the tool's. */
  private win(tool: PhoneTool): WinTarget {
    return this.viewer ? this.viewer.target : TARGETS[tool];
  }

  /** Wait for Pane to mirror the phone (asking it to start, as its button would), then show it on the tab. */
  private async watchPane(gen: number): Promise<void> {
    const gone = () => gen !== this.gen || this.view.tool !== 'pane' || this.view.status === 'off' || !!this.viewer;
    let ready = await this.paneStream.ready();
    if (ready === false) await this.paneStream.kick().catch(() => undefined);
    while (!gone() && (ready = await this.paneStream.ready()) === false) await sleep(this.pollMs);
    if (gone()) return;
    // Pane mirrors, but keeps its picture to itself: its own window, already on the tab, shows the phone.
    if (ready === 'locked') return this.set({ waiting: false, paneOwn: true });
    this.paneReady = true;
    await this.serial(() => this.toViewer(gen));
  }

  /** Starts over: anything still opening is cancelled, and a viewer waiting for its window gives up at once. */
  private restart(): number {
    this.opening?.close();
    return ++this.gen;
  }

  /** Pane mirrors: the viewer goes on the tab and Pane's own window to the taskbar. */
  private async toViewer(gen = this.gen): Promise<void> {
    if (gen !== this.gen || this.view.tool !== 'pane' || this.view.status !== 'on' || this.viewer || !this.slot) return;
    const ctl = this.ctl();
    const viewer = this.paneViewer();
    // As tall as the tab allows and exactly as wide as this phone's screen: no bars beside the picture.
    const aspect = (viewer && (await viewer.shape?.())) || IPHONE_ASPECT;
    const r = viewer ? await this.panelRect(aspect) : null;
    if (!r || !viewer || !ctl.dock) return this.set({ waiting: false });
    // Tracked from the start: the panel quitting while the window comes up closes it too.
    keepTrack(viewer);
    this.opening = viewer;
    const inset = await viewer.open(r).finally(() => (this.opening = undefined));
    let st: WinState = 'none';
    const until = Date.now() + this.waitMs;
    while (inset && gen === this.gen && (st = await ctl.state(viewer.target)) === 'none' && Date.now() < until) await sleep(200);
    if (!inset || st === 'none' || gen !== this.gen || !(await ctl.dock(viewer.target, r, inset))) {
      viewer.close();
      openViewers.delete(viewer);
      // Pane's own window stays: what it says may be why.
      return this.set({ waiting: false });
    }
    this.viewer = viewer;
    this.viewAspect = aspect;
    this.inset = inset;
    this.placed = r;
    this.away = false;
    await ctl.hide(TARGETS.pane);
    this.set({ status: 'on', docked: true, waiting: false, viewing: true });
  }

  /** The viewer goes; Pane's own window is where it was (on the taskbar). */
  private dropViewer(): void {
    if (this.viewer) {
      this.viewer.close();
      openViewers.delete(this.viewer);
    }
    this.viewer = undefined;
    this.viewAspect = undefined;
    this.paneReady = false;
    this.inset = undefined;
    if (this.view.viewing) this.set({ viewing: false });
  }

  /** Press one of the iPhone's buttons through Cowait's own window; false when there is none or it did not go through. */
  async press(button: PhoneButton): Promise<boolean> {
    return (await this.viewer?.press?.(button)) ?? false;
  }

  /** Where screenshots go: Pictures/Cowait, or the data folder where there is no Pictures folder. */
  shotDir = (): string => {
    const pics = path.join(os.homedir(), 'Pictures');
    return fs.existsSync(pics) ? path.join(pics, 'Cowait') : path.join(dataDir(), 'screenshots');
  };

  /** The iPhone's screen as it shows now, saved as a PNG: the file, or null. */
  async shot(dir = this.shotDir()): Promise<string | null> {
    return (await this.viewer?.shot?.(dir)) ?? null;
  }

  /** Where a phone of this shape goes on the phone tab, in screen pixels; null when it cannot go there. */
  private async panelRect(aspect: number | undefined): Promise<Rect | null> {
    const ctl = this.ctl();
    const slot = this.slot;
    if (!slot || !aspect || !ctl.cells || !ctl.dock) return null;
    const g = this.grid();
    const cells = await ctl.cells(g.cols, g.rows);
    return cells ? onPanel(cells, slot, aspect) : null;
  }

  /** The shape the phone has on the tab: Cowait's viewer, or the tool's own window. */
  private shape(tool: PhoneTool): number | undefined {
    return this.viewer ? (this.viewAspect ?? IPHONE_ASPECT) : ON_PANEL[tool] && (this.aspect ?? ON_PANEL[tool]);
  }

  /**
   * The phone tab tells where its empty area is while it shows (`slot`, in cells), and null when it
   * does not: another tab, an alert, help. A phone on the panel goes there, or out of sight.
   */
  present(slot: Rect | null): Promise<void> {
    if (sameRect(slot, this.slot)) return this.chain;
    this.slot = slot;
    return this.serial(() => this.fit());
  }

  private async fit(): Promise<void> {
    const tool = this.view.tool;
    // Pane began mirroring while the tab was not showing: the picture comes onto it now.
    if (tool === 'pane' && this.paneReady && !this.viewer) return this.toViewer();
    if (!tool || !this.view.docked || this.view.status !== 'on') return;
    const ctl = this.ctl();
    const win = this.win(tool);
    if (!this.slot) {
      if (!this.away && (await ctl.hide(win))) this.away = true;
      return;
    }
    const r = await this.panelRect(this.shape(tool));
    // Cannot tell where the tab is right now: the window stays as it is.
    if (!r || (!this.away && sameRect(r, this.placed))) return;
    if (await ctl.dock!(win, r, this.viewer ? this.inset : undefined)) {
      this.placed = r;
      this.away = false;
    } else if ((await ctl.state(win)) === 'none') this.set({ status: 'off', docked: false });
  }

  /**
   * Hiding, showing and placing run one at a time, each checking the state the one before left.
   * Claude can finish and start again within one poll (a queued prompt); run side by side, the
   * "show" would look while the "hide" was still on its way and leave the phone hidden all turn.
   */
  private chain: Promise<void> = Promise.resolve();
  private serial(fn: () => Promise<void>): Promise<void> {
    const run = this.chain.then(fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  hide(byUs = false): Promise<void> {
    return this.serial(() => this.doHide(byUs));
  }

  show(activate = true): Promise<void> {
    return this.serial(() => this.doShow(activate));
  }

  private async doHide(byUs: boolean): Promise<void> {
    const tool = this.view.tool;
    if (!tool || this.view.status !== 'on') return;
    const ctl = this.ctl();
    const win = this.win(tool);
    const was = await ctl.state(win);
    // Gone: you closed the phone while on another tab. False from hide: the same.
    if (was === 'none' || (was === 'shown' && !(await ctl.hide(win)))) return this.set({ status: 'off' });
    // Only a window Cowait itself put away comes back; one you minimized stays where you put it.
    this.byUs = byUs && (was === 'shown' || this.away);
    this.away = false;
    this.set({ status: 'hidden' });
  }

  private async doShow(activate: boolean): Promise<void> {
    const tool = this.view.tool;
    if (!tool || this.view.status !== 'hidden') return;
    if (this.view.docked) {
      // Back on the tab, wherever it is now; if the tab is not showing, when it shows again.
      this.byUs = false;
      this.away = true;
      this.set({ status: 'on' });
      return this.fit();
    }
    if (!(await this.ctl().show(this.win(tool), activate))) return this.set({ status: 'off' });
    this.byUs = false;
    this.set({ status: 'on' });
    // Pane began mirroring while it was put away: the picture goes on the tab now.
    if (tool === 'pane' && this.paneReady && !this.viewer) await this.toViewer();
  }

  /** Put the window back on the panel or beside it (after you moved it, or the terminal moved). */
  redock(): Promise<void> {
    return this.serial(async () => {
      const tool = this.view.tool;
      if (!tool || (this.view.status !== 'on' && this.view.status !== 'hidden')) return;
      if (this.view.docked) {
        this.byUs = false;
        this.away = true;
        this.placed = undefined;
        this.set({ status: 'on' });
        return this.fit();
      }
      const ctl = this.ctl();
      const screen = await ctl.screen();
      if (screen) await ctl.place(TARGETS[tool], dock(screen, tool), true);
      else await ctl.show(TARGETS[tool], true);
      this.byUs = false;
      this.set({ status: 'on' });
    });
  }

  /** Catch up with what you did to the window yourself: closed it, minimized it, brought it back. */
  sync(): Promise<void> {
    return this.serial(async () => {
      const tool = this.view.tool;
      if (!tool || (this.view.status !== 'on' && this.view.status !== 'hidden')) return;
      const ctl = this.ctl();
      // The window came off the panel behind Cowait's back (the helper holding it restarted): back on.
      if (this.view.docked && ctl.lost?.()) {
        this.placed = undefined;
        if (this.view.status === 'on') await this.fit();
      }
      if (this.viewer) {
        // Pane quit: so does its picture.
        if ((await ctl.state(TARGETS.pane)) === 'none') {
          await ctl.undock?.();
          this.dropViewer();
          return this.set({ status: 'off', docked: false });
        }
        // The viewer went (its browser closed): back to Pane's own window, beside the terminal.
        if ((await ctl.state(this.viewer.target)) === 'none') {
          this.dropViewer();
          const s = await ctl.screen();
          if (s) await ctl.place(TARGETS.pane, dock(s, 'pane'), false);
          else await ctl.show(TARGETS.pane, false);
          return this.set({ status: 'on', docked: false, waiting: false });
        }
      }
      // Out of sight because the tab is not showing: nothing of yours to catch up with.
      if (this.away) return;
      const st = await ctl.state(this.win(tool));
      if (st === 'none') this.set({ status: 'off' });
      else if (st === 'min' && this.view.status === 'on') this.set({ status: 'hidden' });
      else if (st === 'shown' && this.view.status === 'hidden') {
        this.byUs = false;
        this.set({ status: 'on' });
      }
    });
  }

  /**
   * You switched to the other kind of phone: the old window goes to the taskbar and Cowait lets it
   * be. One still opening stops where it is (see open).
   */
  release(): Promise<void> {
    this.restart();
    return this.serial(async () => {
      const tool = this.view.tool;
      const ctl = this.ctl();
      // Off the panel first: an ordinary window again, put away on the taskbar.
      if (tool && this.view.docked) await ctl.undock?.();
      const viewer = !!this.viewer;
      this.dropViewer();
      if (tool && !viewer && (this.view.status === 'on' || this.view.docked)) await ctl.hide(TARGETS[tool]);
      this.byUs = false;
      this.away = false;
      this.set({ status: 'off', tool: undefined, error: undefined, docked: false, waiting: false });
    });
  }

  /** Close the phone, as its window's close button would: Pane quits, scrcpy disconnects, iPhone Mirroring quits. */
  close(): Promise<void> {
    this.restart();
    return this.serial(async () => {
      const tool = this.view.tool;
      if (!tool || this.view.status === 'off' || this.view.status === 'starting') return;
      const ctl = this.ctl();
      if (this.view.docked) await ctl.undock?.();
      this.dropViewer();
      if (ctl.close) await ctl.close(TARGETS[tool]);
      else await ctl.hide(TARGETS[tool]);
      this.app = undefined;
      this.byUs = false;
      this.away = false;
      this.set({ status: 'off', error: undefined, docked: false, waiting: false });
    });
  }

  /** Claude finished or needs you: the phone steps aside so the panel can tell you. */
  claudeDone(): Promise<void> {
    return this.hide(true);
  }

  /** You gave Claude the next task: the phone you had open comes back, without taking the keyboard. */
  claudeStarted(): Promise<void> {
    // Checked when its turn comes, after a hide that may still be on its way.
    return this.serial(async () => {
      if (this.view.status === 'hidden' && this.byUs) await this.doShow(false);
    });
  }

  reset(): void {
    this.restart();
    this.chain = Promise.resolve();
    this.view = { status: 'off' };
    this.byUs = false;
    this.app = undefined;
    this.slot = null;
    this.away = false;
    this.placed = undefined;
    this.dropViewer();
  }

  private running(tool: PhoneTool): boolean {
    return this.app?.tool === tool && this.app.running;
  }

  /** Start the tool. Returns why it could not, or nothing; a failure after that shows up in `app.failed`. */
  private launch(tool: PhoneTool, env: PhoneEnv, rect: Rect | null, onPanel = false): PhoneError | undefined {
    const how: [string, string[]] | null =
      tool === 'pane'
        ? env.pane
          ? [env.pane, []]
          : null
        : tool === 'mirroring'
          ? env.mirroring
            ? ['open', ['-a', 'iPhone Mirroring']]
            : null
          : env.scrcpy
            ? [env.scrcpy, scrcpyArgs(rect, env.serial, onPanel)]
            : null;
    if (!how) return 'missing';
    if (tool === 'scrcpy' && env.many) return 'many';
    let p: ChildProcess;
    try {
      // scrcpy uses the adb named in ADB, else the one on PATH: tell it about the one Cowait found.
      p = this.start(...how, tool === 'scrcpy' && env.adb ? { ADB: env.adb } : undefined);
    } catch {
      return 'spawn';
    }
    const app: { tool: PhoneTool; running: boolean; failed?: PhoneError } = { tool, running: true };
    this.app = app;
    // Not there, not a program (a folder, say): the error comes a moment later.
    p.on('error', () => {
      app.running = false;
      app.failed ??= 'spawn';
    });
    // Pane and scrcpy are the app itself: quitting before a window shows is a failure. macOS's
    // `open` only hands over to iPhone Mirroring and quits; for it only an error code is.
    p.on('exit', (code) => {
      app.running = false;
      if (tool !== 'mirroring') app.failed ??= 'exited';
      else if (code) app.failed ??= 'spawn';
    });
    return undefined;
  }
}

export const phone = new PhoneSession();
