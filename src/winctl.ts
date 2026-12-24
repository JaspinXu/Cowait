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

/** How far a window's own frame (a browser's title bar and borders) reaches in from each side, in pixels. */
export interface Inset {
  l: number;
  t: number;
  r: number;
  b: number;
}

/** Where the panel's text cells are on screen, in physical pixels: the top-left of cell (0, 0) and one cell's size. */
export interface Cells {
  x: number;
  y: number;
  cw: number;
  ch: number;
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
  /** The panel's text cells on screen, when the terminal can say (Windows Terminal); null elsewhere. */
  cells?(cols: number, rows: number): Promise<Cells | null>;
  /**
   * Put the window on the panel, its content exactly over `r`: no frame (a frame the window draws
   * itself, `inset`, is cut away), kept with the terminal window (just above it, moving and
   * minimizing with it, not above other apps). While docked, hide and show put it away and bring it
   * back without a taskbar trip.
   */
  dock?(t: WinTarget, r: Rect, inset?: Inset): Promise<boolean>;
  /** An ordinary window again. */
  undock?(): Promise<boolean>;
  /**
   * Whether the window on the panel was let go of since last asked (the helper holding it quit and a
   * new one started): it is an ordinary window again, and has to be docked again.
   */
  lost?(): boolean;
  /** Ask the window to close, as its close button would (the app quits or disconnects). */
  close?(t: WinTarget): Promise<boolean>;
  /**
   * The panel is quitting: let go of the window on the panel (an ordinary window again, on the taskbar)
   * and stop. Awaited before the panel exits: Node ends its children when it exits, and a phone left
   * hidden on the tab would have no taskbar button to get it back.
   */
  shutdown?(waitMs?: number): Promise<void>;
  dispose(): void;
}

// ------------------------------------------------------------------ Windows

/**
 * Single-quoted here-string: PowerShell expands nothing inside it. No backticks anywhere (this is a JS template).
 * The UI Automation part (where the panel's text cells are, in Windows Terminal) is compiled in when the
 * system's UIAutomation assemblies are there; without them the rest still works, and the phone goes beside
 * the terminal instead of onto the panel.
 */
const PS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$src = @'
using System;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
#if UIA
using System.Windows.Automation;
using System.Windows.Automation.Text;
#endif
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
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetLong(IntPtr h, int i);
  [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetLong(IntPtr h, int i, IntPtr v);
  [DllImport("user32.dll")] static extern int SetWindowRgn(IntPtr h, IntPtr rgn, bool redraw);
  [DllImport("gdi32.dll")] static extern IntPtr CreateRectRgn(int l, int t, int r, int b);
  [DllImport("gdi32.dll")] static extern IntPtr CreateRoundRectRgn(int l, int t, int r, int b, int w, int h);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
  [DllImport("user32.dll")] static extern int GetWindowRgnBox(IntPtr h, out RECT r);

  static readonly IntPtr TOPMOST = new IntPtr(-1), NOTOPMOST = new IntPtr(-2);
  const uint NOSIZE = 0x1, NOMOVE = 0x2, NOZORDER = 0x4, FRAMECHANGED = 0x20, NOACTIVATE = 0x10, SHOWWINDOW = 0x40;
  const long CAPTION = 0x00C00000, THICKFRAME = 0x00040000;
  const int STYLE = -16, OWNER = -8;

  public static void Init() {
    // Physical pixels everywhere, so the terminal's frame and the phone's position agree on any scale.
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
  }

  static bool Matches(IntPtr h, string prefix, string cls) {
    StringBuilder t = new StringBuilder(512);
    GetWindowText(h, t, 512);
    if (!t.ToString().StartsWith(prefix, StringComparison.Ordinal)) return false;
    if (cls.Length > 0) {
      StringBuilder c = new StringBuilder(256);
      GetClassName(h, c, 256);
      if (c.ToString().IndexOf(cls, StringComparison.Ordinal) < 0) return false;
    }
    return true;
  }

  public static IntPtr Find(string prefix, string cls) {
    // The window on the panel, also while it is hidden (the phone tab is not showing).
    lock (gate) { if (docked != IntPtr.Zero && IsWindow(docked) && Matches(docked, prefix, cls)) return docked; }
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || !Matches(h, prefix, cls)) return true;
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
    // On the panel: hidden is put away; out of sight only because its terminal tab is not showing is out.
    lock (gate) { if (h == docked) return IsWindowVisible(h) || paneAway ? "shown" : "min"; }
    return IsIconic(h) ? "min" : "shown";
  }

  // ---------------------------------------------------------------- on the panel
  // The phone window without its frame, over the phone tab's empty area, owned by the terminal window:
  // so it stays just above the terminal (not above other apps), minimizes with it, and a thread moves
  // it along when the terminal moves. Cowait hides it when the phone tab is not showing.

  static readonly object gate = new object();
  static IntPtr docked = IntPtr.Zero, owner = IntPtr.Zero;
  static long style0;
  static int dx, dy;
  // Kept at the terminal's right edge (the panel is a right split) or its left.
  static bool right;
  // Cowait wants it out; it is hidden only because the panel's terminal tab is not the one showing.
  static bool wanted, paneAway;
  // The part of a framed window that shows (its frame cut away), in the window's own pixels; cutW 0: none.
  static int cutL, cutT, cutW, cutH;
  public static int recuts;
  static Thread follower;

  /**
   * l t r b: how far the window's own frame reaches in on each side (a browser draws its title bar and
   * borders itself). The window is made that much bigger, and everything but the area is cut away.
   */
  public static string Dock(IntPtr h, uint pid, int x, int y, int w, int hh, int l, int tp, int rt, int b) {
    if (h == IntPtr.Zero) return "none";
    IntPtr t = Terminal(pid);
    // Only onto Windows Terminal (where the panel's cells were found), and never onto itself (the
    // terminal not found, the window in front is the phone).
    StringBuilder tc = new StringBuilder(256);
    GetClassName(t, tc, 256);
    if (t == IntPtr.Zero || t == h || tc.ToString() != "CASCADIA_HOSTING_WINDOW_CLASS") return "False";
    lock (gate) {
      if (docked != h) {
        if (docked != IntPtr.Zero && IsWindow(docked)) Release(docked);
        style0 = GetLong(h, STYLE).ToInt64();
      }
      if (IsIconic(h) || IsZoomed(h)) Bring(h, false);
      if (IsZoomed(h)) ShowWindow(h, 1);
      bool framed = l != 0 || tp != 0 || rt != 0 || b != 0;
      // A window that draws its own frame keeps its style (changed, it would lay itself out anew); the cut hides the frame.
      // From its style as it is now: the one kept for later may still say minimized or hidden.
      if (!framed) SetLong(h, STYLE, new IntPtr(GetLong(h, STYLE).ToInt64() & ~(CAPTION | THICKFRAME)));
      SetLong(h, OWNER, t);
      SetWindowPos(h, NOTOPMOST, 0, 0, 0, 0, NOMOVE | NOSIZE | NOACTIVATE);
      bool ok = SetWindowPos(h, IntPtr.Zero, x - l, y - tp, w + l + rt, hh + tp + b, NOACTIVATE | SHOWWINDOW | (framed ? 0 : FRAMECHANGED));
      cutL = l; cutT = tp; cutW = framed ? w : 0; cutH = hh;
      if (framed) Cut(h);
      else SetWindowRgn(h, IntPtr.Zero, true);
      RECT r = Frame(t);
      right = r.R - (x + w) < x - r.L;
      dx = x - l - (right ? r.R : r.L);
      dy = y - tp - r.T;
      docked = h;
      owner = t;
      wanted = true;
      paneAway = false;
      if (follower == null) {
        follower = new Thread(Follow);
        follower.IsBackground = true;
        follower.Start();
      }
      return ok ? "True" : "False";
    }
  }

  /**
   * Only the picture shows, with a phone's round corners. Kept up by the follower: a browser sets its
   * window's region itself now and then (its frame redrawn), and the title bar would show again.
   */
  static void Cut(IntPtr h) {
    int round = cutW / 4;
    IntPtr rgn = CreateRoundRectRgn(cutL, cutT, cutL + cutW + 1, cutT + cutH + 1, round, round);
    if (rgn != IntPtr.Zero && SetWindowRgn(h, rgn, true) == 0) DeleteObject(rgn);
  }

  static bool CutGone(IntPtr h) {
    RECT b;
    return GetWindowRgnBox(h, out b) == 0 || b.L != cutL || b.T != cutT;
  }

  static void Release(IntPtr h) {
    cutW = 0;
    bool hidden = !IsWindowVisible(h);
    SetLong(h, OWNER, IntPtr.Zero);
    // Only the frame back: the rest of the old style would also say whether it is visible, and a window
    // put away (hidden) would be marked visible again without being shown.
    SetLong(h, STYLE, new IntPtr(GetLong(h, STYLE).ToInt64() | (style0 & (CAPTION | THICKFRAME))));
    SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0, NOMOVE | NOSIZE | NOZORDER | NOACTIVATE | FRAMECHANGED);
    if (hidden) {
      // Put away on the tab: on the taskbar now, not hidden where nothing could bring it back. Some
      // windows (scrcpy's) only minimize once shown, so it is shown first with nothing of it to see.
      IntPtr empty = CreateRectRgn(0, 0, 0, 0);
      if (empty != IntPtr.Zero && SetWindowRgn(h, empty, false) == 0) DeleteObject(empty);
      ShowWindow(h, 4);
      ShowWindow(h, 7);
    }
    SetWindowRgn(h, IntPtr.Zero, true);
  }

  /**
   * An ordinary window again; one that was hidden goes to the taskbar, where you can always find it.
   * putAway: the panel quit, so a shown one goes to the taskbar too rather than staying over the terminal.
   */
  public static string Undock(bool putAway) {
    lock (gate) {
      IntPtr h = docked;
      docked = IntPtr.Zero;
      if (h != IntPtr.Zero && IsWindow(h)) {
        Release(h);
        if (putAway && !IsIconic(h)) ShowWindow(h, 7);
      }
    }
    return "True";
  }

  static void Follow() {
    int n = 0;
    while (true) {
      Thread.Sleep(30);
      // About three times a second: is the panel's terminal tab still the one showing? Asked outside the
      // lock: it is a call into Windows Terminal, which can be slow, and the helper's commands wait on it.
      int s = ++n % 10 == 0 && docked != IntPtr.Zero && wanted ? PaneShown() : -1;
      lock (gate) {
        if (docked == IntPtr.Zero) continue;
        if (!IsWindow(docked) || !IsWindow(owner)) { docked = IntPtr.Zero; continue; }
        if (IsIconic(owner)) continue;
        RECT r = Frame(owner);
        RECT p;
        GetWindowRect(docked, out p);
        int x = (right ? r.R : r.L) + dx, y = r.T + dy;
        if (p.L != x || p.T != y) SetWindowPos(docked, IntPtr.Zero, x, y, 0, 0, NOSIZE | NOZORDER | NOACTIVATE);
        if (cutW > 0 && IsWindowVisible(docked) && CutGone(docked)) { Cut(docked); recuts++; }
        if (wanted && s == 0 && IsWindowVisible(docked)) { ShowWindow(docked, 0); paneAway = true; }
        else if (wanted && s == 1 && paneAway) { Bring(docked, false); paneAway = false; }
      }
    }
  }

#if UIA
  static AutomationElement pane;

  /**
   * Where the panel's text cells are: the top-left of its first cell and one cell's size, in pixels.
   * Windows Terminal says, through UI Automation: the panel's pane is the one whose first visible line
   * starts with "Cowait" (the panel's header) and that is about as many cells as the panel.
   */
  public static string Cells(uint pid, int cols, int rows) {
    // Forgotten until found again: a pane the panel has left would say nothing true about the panel.
    pane = null;
    IntPtr t = Terminal(pid);
    if (t == IntPtr.Zero) return "none";
    StringBuilder c = new StringBuilder(256);
    GetClassName(t, c, 256);
    if (c.ToString() != "CASCADIA_HOSTING_WINDOW_CLASS") return "none";
    AutomationElement root = AutomationElement.FromHandle(t);
    Condition cond = new PropertyCondition(AutomationElement.ClassNameProperty, "TermControl");
    foreach (AutomationElement e in root.FindAll(TreeScope.Descendants, cond)) {
      object p;
      if (!e.TryGetCurrentPattern(TextPattern.Pattern, out p)) continue;
      TextPatternRange[] vis = ((TextPattern)p).GetVisibleRanges();
      if (vis.Length == 0 || !vis[0].GetText(6).StartsWith("Cowait", StringComparison.Ordinal)) continue;
      // A range's rectangle is one cell wider than its text (Windows Terminal counts the cell after it),
      // so the cell width comes from where two ranges start: "Cowait" at column 0, "owait" at column 1.
      TextPatternRange hit = vis[0].FindText("Cowait", false, false), next = vis[0].FindText("owait", false, false);
      if (hit == null || next == null) continue;
      System.Windows.Rect[] rs = hit.GetBoundingRectangles(), ns = next.GetBoundingRectangles();
      if (rs.Length == 0 || ns.Length == 0 || rs[0].Height <= 0) continue;
      double cw = ns[0].X - rs[0].X, ch = rs[0].Height;
      if (cw <= 0 || ns[0].Y != rs[0].Y) continue;
      System.Windows.Rect b = e.Current.BoundingRectangle;
      if (cols > 0 && Math.Abs(b.Width / cw - cols) > Math.Max(3, cols / 6)) continue;
      if (rows > 0 && Math.Abs(b.Height / ch - rows) > Math.Max(3, rows / 6)) continue;
      pane = e;
      return string.Format(CultureInfo.InvariantCulture, "{0} {1} {2} {3}", rs[0].X, rs[0].Y, cw, ch);
    }
    return "none";
  }

  /** 1: the panel's pane is on screen · 0: it is not (another terminal tab) · -1: cannot tell. */
  static int PaneShown() {
    try {
      if (pane == null) return -1;
      if (pane.Current.IsOffscreen) return 0;
      System.Windows.Rect b = pane.Current.BoundingRectangle;
      return b.IsEmpty || b.Width < 1 ? 0 : 1;
    } catch (Exception) { return -1; }
  }
#else
  public static string Cells(uint pid, int cols, int rows) { return "none"; }
  static int PaneShown() { return -1; }
#endif

  public static string Place(IntPtr h, int x, int y, int w, int hh, bool activate) {
    // Beside the terminal again: an ordinary window first.
    lock (gate) { if (h == docked) { Release(h); docked = IntPtr.Zero; } }
    if (IsIconic(h)) ShowWindow(h, activate ? 9 : 4);
    IntPtr before = MonitorFromWindow(h, 2);
    bool ok = SetWindowPos(h, TOPMOST, x, y, w, hh, SHOWWINDOW | (activate ? 0 : NOACTIVATE));
    if (activate) SetForegroundWindow(h);
    // "Moved": it crossed onto another monitor, which may have another scale (see place() below).
    return !ok ? "False" : MonitorFromWindow(h, 2) != before ? "Moved" : "True";
  }

  public static bool Show(IntPtr h, bool activate) {
    lock (gate) {
      if (h == docked) {
        // On the panel: out again, above the terminal only; not while its terminal tab is not showing.
        wanted = true;
        if (PaneShown() == 0) paneAway = true;
        else Bring(h, false);
        return true;
      }
    }
    Bring(h, activate);
    bool ok = SetWindowPos(h, TOPMOST, 0, 0, 0, 0, NOSIZE | NOMOVE | SHOWWINDOW | (activate ? 0 : NOACTIVATE));
    if (activate) SetForegroundWindow(h);
    return ok;
  }

  /**
   * Shown and not minimized; activated only if asked. Some windows (scrcpy's) take one step per call:
   * from hidden and minimized, the first only shows them, still minimized.
   */
  static void Bring(IntPtr h, bool activate) {
    ShowWindow(h, activate ? 9 : 4);
    for (int i = 0; i < 2 && (!IsWindowVisible(h) || IsIconic(h)); i++) ShowWindow(h, activate ? 9 : 4);
  }

  /** As its close button: the app decides (Pane quits, scrcpy disconnects). */
  public static bool Close(IntPtr h) {
    lock (gate) { if (h == docked) { Release(h); docked = IntPtr.Zero; } }
    return PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero);
  }

  public static bool Hide(IntPtr h) {
    lock (gate) {
      if (h == docked) {
        // On the panel it has no taskbar button of its own: hidden, it comes back with the phone tab.
        wanted = false;
        paneAway = false;
        ShowWindow(h, 0);
        return true;
      }
    }
    // Minimized without taking the focus: it stays on the taskbar, where you can always get it back.
    ShowWindow(h, 7);
    return true;
  }
}
'@
$uia = '0'
try {
  Add-Type -TypeDefinition ('#define UIA' + [Environment]::NewLine + $src) -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase
  $uia = '1'
} catch {
  Add-Type -TypeDefinition $src
}
[CowaitWin]::Init()
$tab = [string][char]9
while ($true) {
  $line = [Console]::In.ReadLine()
  # The panel quit: the window it had on the panel becomes an ordinary one again, on the taskbar.
  if ($null -eq $line) { [CowaitWin]::Undock($true) | Out-Null; break }
  $a = $line.Split([char]9)
  $out = 'err'
  try {
    $h = [IntPtr]::Zero
    if ($a.Length -gt 3 -and $a[2].Length -gt 0) { $h = [CowaitWin]::Find([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($a[2])), $a[3]) }
    switch ($a[1]) {
      'screen' { $out = [CowaitWin]::Screen([uint32]$a[4]) }
      'uia' { $out = $uia }
      'cells' { $out = [CowaitWin]::Cells([uint32]$a[4], [int]$a[5], [int]$a[6]) }
      'dock' { $out = [CowaitWin]::Dock($h, [uint32]$a[4], [int]$a[5], [int]$a[6], [int]$a[7], [int]$a[8], [int]$a[9], [int]$a[10], [int]$a[11], [int]$a[12]) }
      'undock' { $out = [CowaitWin]::Undock($false) }
      'state' { $out = [CowaitWin]::State($h) }
      'place' { if ($h -eq [IntPtr]::Zero) { $out = 'none' } else { $out = [string][CowaitWin]::Place($h, [int]$a[4], [int]$a[5], [int]$a[6], [int]$a[7], $a[8] -eq '1') } }
      'show' { if ($h -eq [IntPtr]::Zero) { $out = 'none' } else { $out = [string][CowaitWin]::Show($h, $a[4] -eq '1') } }
      'hide' { if ($h -eq [IntPtr]::Zero) { $out = 'none' } else { $out = [string][CowaitWin]::Hide($h) } }
      'close' { if ($h -eq [IntPtr]::Zero) { $out = 'none' } else { $out = [string][CowaitWin]::Close($h) } }
      'ping' { $out = 'ok' }
      'recuts' { $out = [string][CowaitWin]::recuts }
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
  /** A window is docked by the helper running now; dropped: that helper quit while one was. */
  private holding = false;
  private dropped = false;
  private buf = '';

  /** `send`: tests answer for the PowerShell helper, one reply line per command. */
  constructor(private send?: (args: (string | number)[]) => Promise<string>) {}

  private start(): ChildProcessWithoutNullStreams {
    if (this.ps) return this.ps;
    // The script travels in an environment variable and a one-line command runs it: no script file to
    // write, execution policy does not apply, and the command line stays far below Windows' 32767
    // characters (the script itself, encoded on the command line, would not).
    const encoded = Buffer.from('Invoke-Expression $env:COWAIT_WINCTL', 'utf16le').toString('base64');
    // By full path: a powershell.exe in the current folder must never be the one that runs.
    const ps = spawn(systemExe('powershell'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      windowsHide: true,
      env: { ...process.env, COWAIT_WINCTL: PS_SCRIPT },
    });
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
      this.buf = '';
      // On its way out the helper gave the window back its frame and owner: it is not on the panel now.
      if (this.holding) this.dropped = true;
      this.holding = false;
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
  async cells(cols: number, rows: number): Promise<Cells | null> {
    return parseCells(await this.call(['cells', '', '', process.pid, cols, rows]));
  }
  async dock(t: WinTarget, r: Rect, inset?: Inset): Promise<boolean> {
    const i = inset ?? { l: 0, t: 0, r: 0, b: 0 };
    const ok = (await this.call(['dock', ...this.who(t), process.pid, r.x, r.y, r.w, r.h, i.l, i.t, i.r, i.b])) === 'True';
    if (ok) this.holding = true;
    return ok;
  }
  async undock(): Promise<boolean> {
    this.holding = false;
    return (await this.call(['undock', '', ''])) === 'True';
  }
  lost(): boolean {
    const was = this.dropped;
    this.dropped = false;
    return was;
  }
  async close(t: WinTarget): Promise<boolean> {
    return (await this.call(['close', ...this.who(t)])) === 'True';
  }
  /** Whether the UI Automation part compiled ('1'), for tests. */
  async uia(): Promise<string> {
    return this.call(['uia', '', '']);
  }
  async shutdown(waitMs = 1500): Promise<void> {
    const ps = this.ps;
    this.ps = undefined;
    if (!ps || ps.exitCode !== null || ps.signalCode !== null) return;
    // The end of its input: it lets go of the window on the panel and quits by itself.
    const gone = new Promise<void>((r) => ps.once('exit', () => r()));
    try {
      ps.stdin.end();
    } catch {
      /* already gone */
    }
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([gone, new Promise<void>((r) => (timer = setTimeout(r, waitMs)))]);
    clearTimeout(timer);
    if (ps.exitCode === null && ps.signalCode === null) ps.kill();
  }

  dispose(): void {
    void this.shutdown();
  }
}

/** "x y cw ch" from the helper (invariant culture), or "none". */
export function parseCells(line: string): Cells | null {
  const n = line.trim().split(/\s+/).map(Number);
  if (n.length !== 4 || n.some((v) => !Number.isFinite(v)) || n[2] <= 0 || n[3] <= 0) return null;
  return { x: n[0], y: n[1], cw: n[2], ch: n[3] };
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

const q = (s: string) => `"${s.replace(/["\\\r\n]/g, '')}"`;

export class MacCtl implements WinCtl {
  /** The app that had the keyboard before the phone took it: the terminal. */
  private had = '';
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
    // A program runs before it has a window (scrcpy: until the phone's first picture), and may stay
    // when its window is closed (iPhone Mirroring). There is nothing to place then.
    const r = await this.osa(
      [
        'tell application "System Events"',
        `  if not (exists process ${q(t.app)}) then return "none"`,
        `  if not (visible of process ${q(t.app)}) then return "min"`,
        `  if (count windows of process ${q(t.app)}) is 0 then return "none"`,
        '  return "shown"',
        'end tell',
      ].join('\n'),
    );
    return r.out === 'shown' || r.out === 'min' ? r.out : 'none';
  }
  private async rememberFront(app: string): Promise<void> {
    const r = await this.osa('tell application "System Events" to get name of first application process whose frontmost is true');
    if (r.ok && r.out && r.out !== app) this.had = r.out;
  }
  async place(t: WinTarget, r: Rect, activate: boolean): Promise<boolean> {
    if (!t.app) return false;
    if (activate) await this.rememberFront(t.app);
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
    if (activate) await this.rememberFront(t.app);
    const res = await this.osa(`tell application "System Events"\nset visible of process ${q(t.app)} to true\n${activate ? `set frontmost of process ${q(t.app)} to true` : ''}\nend tell`);
    return res.ok;
  }
  async hide(t: WinTarget): Promise<boolean> {
    if (!t.app) return false;
    const back = this.had ? q(this.had) : '';
    return (
      await this.osa(
        [
          'tell application "System Events"',
          `  set wasFront to frontmost of process ${q(t.app)}`,
          `  set visible of process ${q(t.app)} to false`,
          // Left to itself macOS picks the next app, after scrcpy sometimes Finder, and your keys would go there.
          back ? `  if wasFront and (exists process ${back}) then set frontmost of process ${back} to true` : '',
          'end tell',
        ].join('\n'),
      )
    ).ok;
  }
  async close(t: WinTarget): Promise<boolean> {
    if (!t.app) return false;
    // scrcpy is a program, not an app: asking it to quit does nothing. Its window's close button does.
    const r = await this.osa(
      [
        'tell application "System Events"',
        `  if (bundle identifier of process ${q(t.app)}) is not missing value then return "app"`,
        `  click (first button of window 1 of process ${q(t.app)} whose subrole is "AXCloseButton")`,
        '  return "closed"',
        'end tell',
      ].join('\n'),
    );
    if (r.out !== 'app') return r.ok;
    return (await this.osa(`tell application ${q(t.app)} to quit`)).ok;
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
    const p = await this.run('xprop', ['-id', id, 'WM_STATE', '_NET_WM_STATE']);
    // No WM_STATE: the app has made the window and not shown it yet. Leave it alone until it does:
    // scrcpy shows its own with the phone's first picture, and Ubuntu's (3.3.4) divides by zero and
    // quits when it is resized before that.
    if (p.ok && /^WM_STATE.*(not found|\n\s*window state: Withdrawn)/m.test(p.out)) return 'none';
    if (p.ok) return /_NET_WM_STATE_HIDDEN/.test(p.out) ? 'min' : 'shown';
    // No xprop: a minimized window is unmapped, and --onlyvisible leaves it out.
    return (await this.id(t, true)) ? 'shown' : 'min';
  }
  /** Bring the window back. Window managers give one that appears the keyboard: unless asked to, hand it back to whoever had it. */
  private async appear(id: string, activate: boolean, then: string[] = []): Promise<void> {
    const had = activate ? null : await this.run('xdotool', ['getactivewindow']);
    await this.run('xdotool', ['windowmap', id, ...then]);
    if (activate) await this.run('xdotool', ['windowactivate', id]);
    else if (had?.ok && had.out && had.out !== id) await this.run('xdotool', ['windowactivate', had.out]);
  }
  async place(t: WinTarget, r: Rect, activate: boolean): Promise<boolean> {
    const id = await this.id(t);
    if (!id) return false;
    await this.appear(id, activate, ['windowmove', id, String(r.x), String(r.y), 'windowsize', id, String(r.w), String(r.h)]);
    return true;
  }
  async show(t: WinTarget, activate: boolean): Promise<boolean> {
    const id = await this.id(t);
    if (!id) return false;
    await this.appear(id, activate);
    return true;
  }
  async hide(t: WinTarget): Promise<boolean> {
    const id = await this.id(t);
    if (!id) return false;
    return (await this.run('xdotool', ['windowminimize', id])).ok;
  }
  async close(t: WinTarget): Promise<boolean> {
    const id = await this.id(t);
    if (!id) return false;
    // Asked to close, as its close button does: xdotool's windowquit where it has one, else wmctrl
    // through the window manager. Ubuntu's xdotool (3.20160805) has neither; its windowclose destroys
    // the window under the app, which then quits with an X error: the last resort.
    if ((await this.run('xdotool', ['windowquit', id])).ok) return true;
    if ((await this.run('wmctrl', ['-i', '-c', id])).ok) return true;
    return (await this.run('xdotool', ['windowclose', id])).ok;
  }
  dispose(): void {}
}

// ------------------------------------------------------------------ one per process

let current: WinCtl | undefined;

/** The panel is quitting: the phone on it becomes an ordinary window again (see WinCtl.shutdown). */
export async function letGoOfWindows(waitMs?: number): Promise<void> {
  const c = current;
  current = undefined;
  await c?.shutdown?.(waitMs);
}

export function winCtl(): WinCtl {
  current ??= process.platform === 'win32' ? new WindowsCtl() : process.platform === 'darwin' ? new MacCtl() : new XdoCtl();
  return current;
}

/** Tests swap in a fake. */
export function setWinCtl(c: WinCtl | undefined): void {
  current?.dispose();
  current = c;
}
