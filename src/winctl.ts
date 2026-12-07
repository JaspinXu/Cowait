/**
 * Moving, hiding and showing another app's window (the phone mirror) next to the terminal.
 *
 * Windows: one resident PowerShell process that calls the Win32 API (FindWindow by title,
 * SetWindowPos, ShowWindow). Started on first use, so a panel that never opens the phone pays nothing;
 * compiling the API declarations takes about a second once, after that each call is a few milliseconds.
 * macOS: osascript (System Events), which needs Accessibility permission for the terminal app.
 * Linux: xdotool, if installed. Neither of those two has been tried on a real machine yet.
 */
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { systemExe } from './exepath.js';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The terminal window the panel runs in, the usable screen around it, and the display scale (1 = 96 dpi). */
export interface Screen {
  term: Rect;
  work: Rect;
  scale: number;
}

/** How to find a window: by title prefix (and window class) on Windows and Linux, by process name on macOS. */
export interface WinTarget {
  title?: string;
  cls?: string;
  app?: string;
}

export type WinState = 'none' | 'min' | 'shown';

/**
 * Why windows cannot be moved on this computer: xdotool is not installed, the session has no X11
 * (Wayland), macOS has not let the terminal script System Events and Finder, or the Windows
 * helper (PowerShell) will not run.
 */
export type WinProblem = 'xdotool' | 'x11' | 'mac' | 'helper';

export interface WinCtl {
  /**
   * Whether windows can be moved here at all. Asked before a phone app is started: otherwise a tool
   * that fails looks just like a window that has not appeared yet.
   */
  check(): Promise<WinProblem | null>;
  screen(): Promise<Screen | null>;
  state(t: WinTarget): Promise<WinState>;
  /** Move and size the window, keep it above other windows; `activate` also gives it the keyboard. */
  place(t: WinTarget, r: Rect, activate: boolean): Promise<boolean>;
  show(t: WinTarget, activate: boolean): Promise<boolean>;
  hide(t: WinTarget): Promise<boolean>;
  dispose(): void;
}

// ------------------------------------------------------------------ Windows

/** Single-quoted here-string: PowerShell expands nothing inside it. No backticks anywhere (this is a JS template). */
const PS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class CowaitWin {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint f);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("kernel32.dll")] static extern IntPtr GetConsoleWindow();
  [DllImport("kernel32.dll")] static extern bool AttachConsole(uint pid);
  [DllImport("kernel32.dll")] static extern bool FreeConsole();
  [DllImport("user32.dll")] static extern IntPtr SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO i);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int n);

  static readonly IntPtr TOPMOST = new IntPtr(-1);
  const uint NOSIZE = 0x1, NOMOVE = 0x2, NOACTIVATE = 0x10, SHOWWINDOW = 0x40;

  public static void Init() {
    // Physical pixels everywhere, so the terminal's frame and the phone's position agree on any scale.
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
  }

  public static IntPtr Find(string prefix, string cls) {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      StringBuilder t = new StringBuilder(512);
      GetWindowText(h, t, 512);
      if (!t.ToString().StartsWith(prefix, StringComparison.Ordinal)) return true;
      if (cls.Length > 0) {
        StringBuilder c = new StringBuilder(256);
        GetClassName(h, c, 256);
        if (c.ToString().IndexOf(cls, StringComparison.Ordinal) < 0) return true;
      }
      found = h;
      return false;
    }, IntPtr.Zero);
    return found;
  }

  static RECT Frame(IntPtr h) {
    RECT r;
    // The visible frame, without the invisible resize borders Windows 10 and 11 add around windows.
    if (DwmGetWindowAttribute(h, 9, out r, 16) != 0) GetWindowRect(h, out r);
    return r;
  }

  static IntPtr Terminal(uint pid) {
    // This helper's own console is a hidden one (it was started without a window): leave it and
    // borrow the panel's for a moment, to find the window the panel is in.
    IntPtr found = IntPtr.Zero;
    FreeConsole();
    if (pid != 0 && AttachConsole(pid)) {
      IntPtr c = GetConsoleWindow();
      if (c != IntPtr.Zero) {
        // Windows Terminal: the console window is a stand-in owned by the real terminal window.
        IntPtr o = GetAncestor(c, 3);
        found = o != IntPtr.Zero && IsWindowVisible(o) ? o : IsWindowVisible(c) ? c : IntPtr.Zero;
      }
      FreeConsole();
    }
    // Otherwise the window you are using: you just clicked or pressed a key in the panel.
    return found != IntPtr.Zero ? found : GetForegroundWindow();
  }

  public static string Screen(uint pid) {
    IntPtr t = Terminal(pid);
    if (t == IntPtr.Zero) return "none";
    RECT r = Frame(t);
    MONITORINFO mi = new MONITORINFO();
    mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
    GetMonitorInfo(MonitorFromWindow(t, 2), ref mi);
    uint dpi = 96;
    try { dpi = GetDpiForWindow(t); } catch (Exception) { }
    return string.Format("{0} {1} {2} {3} {4} {5} {6} {7} {8}", r.L, r.T, r.R - r.L, r.B - r.T,
      mi.rcWork.L, mi.rcWork.T, mi.rcWork.R - mi.rcWork.L, mi.rcWork.B - mi.rcWork.T, dpi);
  }

  public static string State(IntPtr h) {
    if (h == IntPtr.Zero) return "none";
    return IsIconic(h) ? "min" : "shown";
  }

  public static string Place(IntPtr h, int x, int y, int w, int hh, bool activate) {
    if (IsIconic(h)) ShowWindow(h, activate ? 9 : 4);
    IntPtr before = MonitorFromWindow(h, 2);
    bool ok = SetWindowPos(h, TOPMOST, x, y, w, hh, SHOWWINDOW | (activate ? 0 : NOACTIVATE));
    if (activate) SetForegroundWindow(h);
    // "Moved": it crossed onto another monitor, which may have another scale (see place() below).
    return !ok ? "False" : MonitorFromWindow(h, 2) != before ? "Moved" : "True";
  }

  public static bool Show(IntPtr h, bool activate) {
    ShowWindow(h, activate ? 9 : 4);
    bool ok = SetWindowPos(h, TOPMOST, 0, 0, 0, 0, NOSIZE | NOMOVE | SHOWWINDOW | (activate ? 0 : NOACTIVATE));
    if (activate) SetForegroundWindow(h);
    return ok;
  }

  public static bool Hide(IntPtr h) {
    // Minimized without taking the focus: it stays on the taskbar, where you can always get it back.
    ShowWindow(h, 7);
    return true;
  }
}
'@
[CowaitWin]::Init()
$tab = [string][char]9
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $a = $line.Split([char]9)
  $out = 'err'
  try {
    $h = [IntPtr]::Zero
    if ($a.Length -gt 3) { $h = [CowaitWin]::Find([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($a[2])), $a[3]) }
    switch ($a[1]) {
      'screen' { $out = [CowaitWin]::Screen([uint32]$a[4]) }
      'state' { $out = [CowaitWin]::State($h) }
      'place' { if ($h -eq [IntPtr]::Zero) { $out = 'none' } else { $out = [string][CowaitWin]::Place($h, [int]$a[4], [int]$a[5], [int]$a[6], [int]$a[7], $a[8] -eq '1') } }
      'show' { if ($h -eq [IntPtr]::Zero) { $out = 'none' } else { $out = [string][CowaitWin]::Show($h, $a[4] -eq '1') } }
      'hide' { if ($h -eq [IntPtr]::Zero) { $out = 'none' } else { $out = [string][CowaitWin]::Hide($h) } }
      'ping' { $out = 'ok' }
    }
  } catch { $out = 'err ' + $_.Exception.Message }
  [Console]::Out.WriteLine($a[0] + $tab + $out)
  [Console]::Out.Flush()
}
`;

export class WindowsCtl implements WinCtl {
  private ps?: ChildProcessWithoutNullStreams;
  private pending = new Map<number, (line: string) => void>();
  private seq = 0;
  private buf = '';

  /** `send`: tests answer for the PowerShell helper, one reply line per command. */
  constructor(private send?: (args: (string | number)[]) => Promise<string>) {}

  private start(): ChildProcessWithoutNullStreams {
    if (this.ps) return this.ps;
    // -EncodedCommand: no script file to write, and execution policy does not apply to it.
    const encoded = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');
    // By full path: a powershell.exe in the current folder must never be the one that runs.
    const ps = spawn(systemExe('powershell'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true });
    ps.stdout.setEncoding('utf8');
    ps.stdout.on('data', (chunk: string) => {
      this.buf += chunk;
      let i: number;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).replace(/\r$/, '');
        this.buf = this.buf.slice(i + 1);
        const tab = line.indexOf('\t');
        const id = Number(line.slice(0, tab));
        const done = this.pending.get(id);
        if (done) {
          this.pending.delete(id);
          done(line.slice(tab + 1));
        }
      }
    });
    ps.stderr.resume();
    const fail = () => {
      if (this.ps !== ps) return;
      this.ps = undefined;
      for (const done of this.pending.values()) done('err exit');
      this.pending.clear();
    };
    ps.on('exit', fail);
    ps.on('error', fail);
    // A helper that died (blocked PowerShell, Add-Type refused) turns the next write into EPIPE;
    // unheard, that error would take the whole panel down.
    ps.stdin.on('error', fail);
    // A panel that quits must not wait for this helper.
    ps.unref();
    (ps.stdout as any).unref?.();
    (ps.stderr as any).unref?.();
    (ps.stdin as any).unref?.();
    this.ps = ps;
    return ps;
  }

  private call(args: (string | number)[], timeoutMs = 15_000): Promise<string> {
    if (this.send) return this.send(args);
    const ps = this.start();
    const id = ++this.seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve('err timeout');
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, (line) => {
        clearTimeout(timer);
        if (process.env.COWAIT_WINLOG) appendFileSync(process.env.COWAIT_WINLOG, `${args.join(' ')} => ${line}
`);
        resolve(line);
      });
      // Tabs and newlines would break the line protocol; titles never need them.
      ps.stdin.write([id, ...args.map((a) => String(a).replace(/[\t\r\n]/g, ' '))].join('\t') + '\n');
    });
  }

  private who(t: WinTarget): string[] {
    // The title travels as UTF-8 in Base64: PowerShell reads its input in the console's code page,
    // which would mangle "—" in Pane's title (and any non-ASCII title).
    return [Buffer.from(t.title ?? '', 'utf8').toString('base64'), t.cls ?? ''];
  }

  async check(): Promise<WinProblem | null> {
    // 'err exit' or 'err timeout': PowerShell is blocked, or Add-Type was refused.
    return (await this.call(['ping'])) === 'ok' ? null : 'helper';
  }
  async screen(): Promise<Screen | null> {
    return parseScreen(await this.call(['screen', '', '', process.pid]));
  }
  async state(t: WinTarget): Promise<WinState> {
    const r = await this.call(['state', ...this.who(t)]);
    return r === 'min' || r === 'shown' ? r : 'none';
  }
  async place(t: WinTarget, r: Rect, activate: boolean): Promise<boolean> {
    const args = ['place', ...this.who(t), r.x, r.y, r.w, r.h, activate ? 1 : 0];
    let res = await this.call(args);
    // Moved onto another monitor: at another scale there, the app resized itself on the way
    // (WM_DPICHANGED), so it is the wrong size. Placed again, now on that monitor, it is not.
    // (Built from the Windows DPI model, as PowerToys FancyZones does; not tried on mixed-scale screens.)
    if (res === 'Moved') res = await this.call(args);
    return res === 'True' || res === 'Moved';
  }
  async show(t: WinTarget, activate: boolean): Promise<boolean> {
    return (await this.call(['show', ...this.who(t), activate ? 1 : 0])) === 'True';
  }
  async hide(t: WinTarget): Promise<boolean> {
    return (await this.call(['hide', ...this.who(t)])) === 'True';
  }
  dispose(): void {
    try {
      this.ps?.stdin.end();
      this.ps?.kill();
    } catch {
      /* already gone */
    }
    this.ps = undefined;
  }
}

/** "x y w h  wx wy ww wh  dpi" from the helper. */
export function parseScreen(line: string): Screen | null {
  const n = line.trim().split(/\s+/).map(Number);
  if (n.length < 9 || n.some((v) => !Number.isFinite(v)) || n[2] <= 0 || n[3] <= 0) return null;
  return { term: { x: n[0], y: n[1], w: n[2], h: n[3] }, work: { x: n[4], y: n[5], w: n[6], h: n[7] }, scale: n[8] > 0 ? n[8] / 96 : 1 };
}

// ------------------------------------------------------------------ macOS

/** One command's result: `missing` when the program is not installed at all. */
export interface RunResult {
  ok: boolean;
  out: string;
  missing?: boolean;
}
/** Runs a command; tests pass a stand-in that answers like the real tools. */
export type Run = (bin: string, args: string[], timeoutMs?: number) => Promise<RunResult>;

export const runCmd: Run = (bin, args, timeoutMs = 8000) =>
  new Promise((resolve) => {
    execFile(bin, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) =>
      resolve({ ok: !err, out: String(stdout ?? '').trim(), missing: (err as NodeJS.ErrnoException | null)?.code === 'ENOENT' }),
    );
  });

const q = (s: string) => `"${s.replace(/["\\]/g, '')}"`;

export class MacCtl implements WinCtl {
  constructor(private run: Run = runCmd) {}
  private osa(script: string, timeoutMs?: number) {
    return this.run('osascript', ['-e', script], timeoutMs);
  }
  async check(): Promise<WinProblem | null> {
    // The first time, macOS asks whether the terminal may control System Events, then Finder, and
    // osascript waits for the answer: time to read the question. "Don't Allow" fails at once.
    // (Real requests: an application's name alone is answered without asking the app.)
    for (const ask of ['tell application "System Events" to count processes', 'tell application "Finder" to get bounds of window of desktop']) {
      if (!(await this.osa(ask, 60_000)).ok) return 'mac';
    }
    return null;
  }
  async screen(): Promise<Screen | null> {
    const r = await this.osa(
      [
        'tell application "System Events"',
        '  set p to first application process whose frontmost is true',
        '  set {px, py} to position of window 1 of p',
        '  set {pw, ph} to size of window 1 of p',
        'end tell',
        'tell application "Finder" to set b to bounds of window of desktop',
        'return (px as text) & " " & py & " " & pw & " " & ph & " 0 25 " & (item 3 of b) & " " & ((item 4 of b) - 25) & " 96"',
      ].join('\n'),
    );
    return r.ok ? parseScreen(r.out) : null;
  }
  async state(t: WinTarget): Promise<WinState> {
    if (!t.app) return 'none';
    const r = await this.osa(`tell application "System Events"\nif not (exists process ${q(t.app)}) then return "none"\nif visible of process ${q(t.app)} then return "shown"\nreturn "min"\nend tell`);
    return r.out === 'shown' || r.out === 'min' ? r.out : 'none';
  }
  async place(t: WinTarget, r: Rect, activate: boolean): Promise<boolean> {
    if (!t.app) return false;
    const res = await this.osa(
      [
        'tell application "System Events"',
        `  set visible of process ${q(t.app)} to true`,
        `  tell process ${q(t.app)}`,
        `    set position of window 1 to {${r.x}, ${r.y}}`,
        `    try\n      set size of window 1 to {${r.w}, ${r.h}}\n    end try`,
        activate ? '    set frontmost to true' : '',
        '  end tell',
        'end tell',
      ].join('\n'),
    );
    return res.ok;
  }
  async show(t: WinTarget, activate: boolean): Promise<boolean> {
    if (!t.app) return false;
    const res = await this.osa(`tell application "System Events"\nset visible of process ${q(t.app)} to true\n${activate ? `set frontmost of process ${q(t.app)} to true` : ''}\nend tell`);
    return res.ok;
  }
  async hide(t: WinTarget): Promise<boolean> {
    if (!t.app) return false;
    return (await this.osa(`tell application "System Events" to set visible of process ${q(t.app)} to false`)).ok;
  }
  dispose(): void {}
}

// ------------------------------------------------------------------ Linux (X11, xdotool)

export class XdoCtl implements WinCtl {
  constructor(
    private run: Run = runCmd,
    private env: NodeJS.ProcessEnv = process.env,
  ) {}
  async check(): Promise<WinProblem | null> {
    // No X display: a Wayland session without XWayland (or no desktop at all).
    if (!this.env.DISPLAY) return 'x11';
    const r = await this.run('xdotool', ['getdisplaygeometry']);
    return r.ok ? null : r.missing ? 'xdotool' : 'x11';
  }
  private async id(t: WinTarget, visible = false): Promise<string | null> {
    if (!t.title) return null;
    const r = await this.run('xdotool', ['search', ...(visible ? ['--onlyvisible'] : []), '--name', `^${t.title.replace(/[^\w ]/g, '.')}`]);
    return r.ok && r.out ? r.out.split('\n')[0] : null;
  }
  async screen(): Promise<Screen | null> {
    const a = await this.run('xdotool', ['getactivewindow', 'getwindowgeometry', '--shell']);
    const d = await this.run('xdotool', ['getdisplaygeometry']);
    if (!a.ok || !d.ok) return null;
    const v = (k: string) => Number(new RegExp(`^${k}=(-?\\d+)`, 'm').exec(a.out)?.[1] ?? NaN);
    const [dw, dh] = d.out.split(/\s+/).map(Number);
    return parseScreen(`${v('X')} ${v('Y')} ${v('WIDTH')} ${v('HEIGHT')} 0 0 ${dw} ${dh} 96`);
  }
  async state(t: WinTarget): Promise<WinState> {
    const id = await this.id(t);
    if (!id) return 'none';
    // xdotool finds a minimized window like any other; the window manager marks it hidden (EWMH).
    const p = await this.run('xprop', ['-id', id, '_NET_WM_STATE']);
    if (p.ok) return /_NET_WM_STATE_HIDDEN/.test(p.out) ? 'min' : 'shown';
    // No xprop: a minimized window is unmapped, and --onlyvisible leaves it out.
    return (await this.id(t, true)) ? 'shown' : 'min';
  }
  async place(t: WinTarget, r: Rect, activate: boolean): Promise<boolean> {
    const id = await this.id(t);
    if (!id) return false;
    await this.run('xdotool', ['windowmap', id, 'windowmove', id, String(r.x), String(r.y), 'windowsize', id, String(r.w), String(r.h)]);
    if (activate) await this.run('xdotool', ['windowactivate', id]);
    return true;
  }
  async show(t: WinTarget, activate: boolean): Promise<boolean> {
    const id = await this.id(t);
    if (!id) return false;
    await this.run('xdotool', activate ? ['windowactivate', id] : ['windowmap', id]);
    return true;
  }
  async hide(t: WinTarget): Promise<boolean> {
    const id = await this.id(t);
    if (!id) return false;
    return (await this.run('xdotool', ['windowminimize', id])).ok;
  }
  dispose(): void {}
}

// ------------------------------------------------------------------ one per process

let current: WinCtl | undefined;

export function winCtl(): WinCtl {
  current ??= process.platform === 'win32' ? new WindowsCtl() : process.platform === 'darwin' ? new MacCtl() : new XdoCtl();
  return current;
}

/** Tests swap in a fake. */
export function setWinCtl(c: WinCtl | undefined): void {
  current?.dispose();
  current = c;
}
