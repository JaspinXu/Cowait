/**
 * Cowait's own iPhone window, for the phone tab (Windows + Pane).
 *
 * Pane mirrors the iPhone with pymobiledevice3's stream server on 127.0.0.1:8766, and shows it in
 * its own window with buttons, a phone frame and settings around a small picture. Cowait shows
 * just the screen instead, in a browser app window that sits on the phone tab: big, scaled with
 * care, the mouse wheel scrolls, right-click is Home, the keyboard types.
 *
 * Cowait runs no part of Pane: Pane keeps running as you installed it, and this window talks to its
 * stream server over HTTP, the way Pane's own page does. The page is Cowait's (MIT).
 *
 * The page and its requests go through a small server in the panel, on 127.0.0.1, at a path with a
 * random token. It refuses requests that name another host (DNS rebinding) or come from another
 * page (a web site posting taps), so it adds nothing a web page could use to drive the phone.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import type { Inset, Rect, WinTarget } from './winctl.js';

/** The window's title (the page's): how Cowait finds it. */
export const VIEW_TITLE = 'Cowait iPhone';
export const VIEW_TARGET: WinTarget = { title: VIEW_TITLE, cls: 'Chrome' };
/** iPhones are about 9 by 19.5. */
export const IPHONE_ASPECT = 0.46;

/** pymobiledevice3's stream server, which Pane starts while it mirrors. */
export const STREAM = { host: '127.0.0.1', port: 8766 };
/** Pane's own server: asking it to start mirroring is what its "Start mirroring" button does. */
export const PANE = { host: '127.0.0.1', port: 8765 };

/**
 * What Cowait can do on the iPhone, as Pane's own buttons do: `switcher` is Home twice, and
 * `notifications`/`control` swipe down from the top edge on its left/right.
 */
export type PhoneButton = 'home' | 'switcher' | 'notifications' | 'control' | 'lock' | 'volume-up' | 'volume-down';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The most a screenshot may weigh (a PNG of the phone's whole screen is a few MB). */
const SHOT_MAX = 40 * 1024 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A screenshot from the page, saved in dir as iPhone-<date>-<time>.png; null when it is not a PNG or cannot be written. */
export function savePng(dir: string, png: Buffer, now = new Date()): string | null {
  if (png.length < PNG.length || !png.subarray(0, PNG.length).equals(PNG)) return null;
  const two = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    let file = path.join(dir, `iPhone-${stamp}.png`);
    for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `iPhone-${stamp}-${i}.png`);
    fs.writeFileSync(file, png);
    return file;
  } catch {
    return null;
  }
}

/** Requests the page may make, passed on to the stream server. */
const GETS = new Set(['codec', 'stream.bin']);
const POSTS = new Set(['touch', 'button', 'key', 'pli', 'restart']);

/** Chrome, then Edge (every Windows has it), as Pane looks for them. */
export function findBrowser(env: NodeJS.ProcessEnv = process.env, exists = (p: string) => fs.existsSync(p)): string | undefined {
  const pf = env.ProgramFiles || 'C:\\Program Files';
  const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = env.LOCALAPPDATA || '';
  const list = [
    path.win32.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.win32.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    local && path.win32.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.win32.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.win32.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ];
  return list.find((p) => p && exists(p)) || undefined;
}

function request(target: { host: string; port: number }, method: string, p: string, body?: string, ms = 2000): Promise<{ status: number; body: string } | null> {
  return new Promise((resolve) => {
    const req = http.request({ host: target.host, port: target.port, method, path: p, timeout: ms, headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {} }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => {
        if (data.length < 65536) data += c;
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
      res.on('error', () => resolve(null));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
    req.end(body);
  });
}

/**
 * Pane is mirroring: the stream server answers with the video's parameters. 'locked': it is up but turns
 * Cowait away (401/403: the picture is for Pane's own window only), so that window shows the phone.
 */
export async function streamReady(stream = STREAM): Promise<boolean | 'locked'> {
  const r = await request(stream, 'GET', '/codec', undefined, 1500);
  if (r && (r.status === 401 || r.status === 403)) return 'locked';
  if (!r || r.status !== 200) return false;
  try {
    const info = JSON.parse(r.body) as { codec?: unknown; description?: unknown };
    return typeof info.codec === 'string' && typeof info.description === 'string';
  } catch {
    return false;
  }
}

/** Ask Pane to start mirroring the phone on the cable (what its button does). Pane may refuse: then you press the button. */
export async function kickPane(pane = PANE): Promise<void> {
  await request(pane, 'POST', '/api/screen', JSON.stringify({ transport: 'auto' }), 8000);
}

export interface ViewerOptions {
  lang: 'zh' | 'en';
  /** Where the browser keeps this window's profile (its own, so the window is its own process). */
  profile: string;
  stream?: { host: string; port: number };
  browser?: string;
  /** Tests start no browser. */
  start?: (bin: string, args: string[]) => ChildProcess;
}

/**
 * The server for the page, and the browser window showing it. `open` starts both and resolves with
 * how far the browser's own frame (title bar, borders) reaches in on each side, as the page measures
 * it, or null when the window did not come up.
 */
export class PhoneViewer {
  readonly target = VIEW_TARGET;
  private server?: http.Server;
  private readonly token = randomBytes(18).toString('base64url');
  private port = 0;
  private browser?: ChildProcess;
  private inset?: Inset;
  private waiters: ((inset: Inset | null) => void)[] = [];
  private readonly stream: { host: string; port: number };
  /** The page listening for what Cowait asks of it (a screenshot). */
  private readonly pages = new Set<http.ServerResponse>();
  private readonly shots = new Map<string, (png: Buffer | null) => void>();

  constructor(private opts: ViewerOptions) {
    this.stream = opts.stream ?? STREAM;
  }

  /** The page's address. */
  url(): string {
    return `http://127.0.0.1:${this.port}/${this.token}/?lang=${this.opts.lang}`;
  }

  /** Start the server (once). */
  listen(): Promise<void> {
    if (this.server) return Promise.resolve();
    const server = http.createServer((req, res) => this.handle(req, res));
    this.server = server;
    return new Promise((resolve, reject) => {
      server.once('error', (e) => {
        // Not listening: the next open tries again rather than pointing a browser at nothing.
        if (this.server === server) this.server = undefined;
        reject(e);
      });
      server.listen(0, '127.0.0.1', () => {
        this.port = (server.address() as { port: number }).port;
        resolve();
      });
    });
  }

  async open(r: Rect, waitMs = 15_000): Promise<Inset | null> {
    await this.listen();
    const bin = this.opts.browser ?? findBrowser();
    if (!bin) return null;
    if (!this.browser || this.browser.exitCode !== null) {
      this.inset = undefined;
      const args = [
        `--app=${this.url()}`,
        `--user-data-dir=${this.opts.profile}`,
        `--window-position=${r.x},${r.y}`,
        `--window-size=${r.w},${r.h}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        // A phone tab you are not looking at stays live: no throttling when the window is covered.
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
      ];
      const start = this.opts.start ?? ((b: string, a: string[]) => spawn(b, a, { stdio: 'ignore', windowsHide: false }));
      try {
        const proc = start(bin, args);
        this.browser = proc;
        const fail = () => {
          if (this.browser === proc) this.browser = undefined;
          if (!this.inset) for (const w of this.waiters.splice(0)) w(null);
        };
        proc.on('error', fail);
        // Leaving with 0 at once can mean it handed the window to a browser still open on this
        // profile: the page says so itself, or the wait below runs out.
        proc.once('exit', (code) => {
          if (code !== 0) fail();
        });
      } catch {
        return null;
      }
    }
    if (this.inset) return this.inset;
    if (!this.browser || this.browser.exitCode !== null) return null;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== done);
        resolve(null);
      }, waitMs);
      const done = (inset: Inset | null) => {
        clearTimeout(timer);
        resolve(inset);
      };
      this.waiters.push(done);
    });
  }

  /** The phone's screen, its narrow side over its long side, as the stream reports it; undefined when it does not. */
  async shape(): Promise<number | undefined> {
    const r = await request(this.stream, 'GET', '/codec', undefined, 1500);
    if (!r || r.status !== 200) return undefined;
    try {
      const d = (JSON.parse(r.body) as { display?: { width?: unknown; height?: unknown } }).display;
      const w = Number(d?.width), h = Number(d?.height);
      if (!(w > 0 && h > 0)) return undefined;
      const ratio = Math.min(w, h) / Math.max(w, h);
      return ratio >= 0.3 && ratio <= 0.8 ? ratio : undefined;
    } catch {
      return undefined;
    }
  }

  /** Press one of the phone's buttons. False when the stream server did not take it. */
  async press(button: PhoneButton): Promise<boolean> {
    const send = async (name: string) => {
      const r = await request(this.stream, 'POST', '/button', JSON.stringify({ name, state: 'press' }), 3000);
      return !!r && r.status >= 200 && r.status < 300;
    };
    if (button === 'notifications' || button === 'control') return this.swipeDown(button === 'notifications' ? 16000 : 58000);
    if (button !== 'switcher') return send(button);
    if (!(await send('home'))) return false;
    await sleep(120);
    return send('home');
  }

  /** A finger from the very top edge two thirds of the way down: iOS takes it as a system gesture only from the edge. */
  private async swipeDown(x: number): Promise<boolean> {
    const touch = async (type: string, y: number) => {
      const r = await request(this.stream, 'POST', '/touch', JSON.stringify({ type, x, y }), 3000);
      return !!r && r.status >= 200 && r.status < 300;
    };
    if (!(await touch('contact', 0))) return false;
    for (let i = 1; i <= 12; i++) {
      await sleep(16);
      await touch('contact', Math.round((42000 * i) / 12));
    }
    return touch('release', 42000);
  }

  /**
   * The picture as it shows now, saved as a PNG in dir: the page has it (it decodes the video), so the
   * page is asked for it. Null when no page is showing, it has no picture yet, or it does not answer.
   */
  shot(dir: string, waitMs = 8000): Promise<string | null> {
    if (!this.pages.size) return Promise.resolve(null);
    const id = randomBytes(6).toString('hex');
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.shots.delete(id);
        resolve(null);
      }, waitMs);
      this.shots.set(id, (png) => {
        clearTimeout(timer);
        this.shots.delete(id);
        resolve(png ? savePng(dir, png) : null);
      });
      for (const page of this.pages) page.write(`data: ${JSON.stringify({ cmd: 'shot', id })}\n\n`);
    });
  }

  /** The window and the server go; Pane keeps running. */
  close(): void {
    try {
      this.browser?.kill();
    } catch {
      /* already gone */
    }
    this.browser = undefined;
    this.inset = undefined;
    // An open still waiting for the window gives up now.
    for (const w of this.waiters.splice(0)) w(null);
    for (const done of [...this.shots.values()]) done(null);
    for (const page of this.pages) page.destroy();
    this.pages.clear();
    this.server?.close();
    this.server?.closeAllConnections?.();
    this.server = undefined;
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const self = `127.0.0.1:${this.port}`;
    const refuse = (code: number) => {
      res.writeHead(code, { 'Content-Length': '0', Connection: 'close' });
      res.end();
    };
    // Only this window's own page: not another host name pointing here, not another site.
    if (req.headers.host !== self) return refuse(403);
    const origin = req.headers.origin;
    if (origin !== undefined && origin !== `http://${self}`) return refuse(403);
    const url = new URL(req.url ?? '/', `http://${self}`);
    const prefix = `/${this.token}/`;
    if (!url.pathname.startsWith(prefix)) return refuse(404);
    const name = url.pathname.slice(prefix.length);
    const common = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
    if (req.method === 'GET' && name === '') {
      res.writeHead(200, {
        ...common,
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'",
      });
      return void res.end(PAGE_HTML);
    }
    if (req.method === 'GET' && name === 'view.js') {
      res.writeHead(200, { ...common, 'Content-Type': 'text/javascript; charset=utf-8' });
      return void res.end(PAGE_JS);
    }
    if (req.method === 'GET' && GETS.has(name)) return this.pass(req, res, 'GET', name);
    if (req.method === 'GET' && name === 'events') {
      res.writeHead(200, { ...common, 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' });
      res.write(': cowait\n\n');
      this.pages.add(res);
      res.on('close', () => this.pages.delete(res));
      return;
    }
    if (req.method === 'POST' && name === 'shot') {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > SHOT_MAX) req.destroy();
        else chunks.push(c);
      });
      req.on('end', () => {
        this.shots.get(url.searchParams.get('id') ?? '')?.(size ? Buffer.concat(chunks) : null);
        res.writeHead(204, common);
        res.end();
      });
      return;
    }
    if (req.method === 'POST' && (POSTS.has(name) || name === 'frame')) {
      let body = '';
      let big = false;
      req.setEncoding('utf8');
      req.on('data', (c: string) => {
        body += c;
        if (body.length > 4096) {
          big = true;
          req.destroy();
        }
      });
      req.on('end', () => {
        if (big) return;
        if (name !== 'frame') return void this.pass(req, res, 'POST', name, body);
        const inset = readFrame(body);
        if (inset) {
          this.inset = inset;
          for (const w of this.waiters.splice(0)) w(inset);
        }
        res.writeHead(204, common);
        res.end();
      });
      return;
    }
    refuse(404);
  }

  /** Pass a request on to the stream server, the answer back as it comes (the video never ends). */
  private pass(req: http.IncomingMessage, res: http.ServerResponse, method: string, name: string, body?: string): void {
    const up = http.request(
      {
        host: this.stream.host,
        port: this.stream.port,
        method,
        path: `/${name}`,
        headers: body !== undefined ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {},
      },
      (upRes) => {
        res.writeHead(upRes.statusCode ?? 502, {
          'Content-Type': upRes.headers['content-type'] ?? 'application/octet-stream',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        upRes.pipe(res);
        // Pane stopped or restarted mid-stream: end the page's request too, so it reconnects instead of
        // waiting for more of a video that will never come.
        upRes.on('close', () => {
          if (!upRes.complete) res.destroy();
        });
      },
    );
    // Anything but the video answers at once; a stream server that holds a touch is as good as gone.
    if (name !== 'stream.bin') up.setTimeout(5000, () => up.destroy());
    up.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'Content-Length': '0' });
      res.end();
    });
    // The page went (reload, window closed): stop pulling the video.
    res.on('close', () => up.destroy());
    req.on('aborted', () => up.destroy());
    up.end(body);
  }
}

/**
 * The page's window and viewport sizes (CSS pixels) and its pixel ratio → the browser's frame on
 * each side, in screen pixels: the borders are as wide on every side but the top, which also has the
 * title bar. Null for anything that does not look like a window.
 */
export function readFrame(body: string): Inset | null {
  try {
    const f = JSON.parse(body) as Record<string, unknown>;
    const [ow, oh, iw, ih, dpr] = ['ow', 'oh', 'iw', 'ih', 'dpr'].map((k) => Number(f[k]));
    if (![ow, oh, iw, ih, dpr].every(Number.isFinite) || dpr <= 0 || iw <= 0 || ih <= 0 || ow < iw || oh < ih) return null;
    const side = Math.round(((ow - iw) / 2) * dpr);
    const top = Math.round((oh - ih) * dpr) - side;
    if (side > 60 || top < 0 || top > 200) return null;
    return { l: side, t: top, r: side, b: side };
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ the page

const PAGE_HTML = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${VIEW_TITLE}</title>
<style>
html, body { margin: 0; height: 100%; background: #000; overflow: hidden; }
canvas { display: block; width: 100vw; height: 100vh; touch-action: none; outline: none; }
#note { position: fixed; left: 12px; right: 12px; top: 40%; color: #9aa0a6; font: 13px/1.5 "Segoe UI", "Microsoft YaHei", sans-serif; text-align: center; }
</style>
</head>
<body>
<canvas id="c" tabindex="0"></canvas>
<p id="note"></p>
<script src="view.js"></script>
</body>
</html>
`;

/**
 * The page: decode the stream with WebCodecs, draw the newest frame fitted to the window, and turn
 * the mouse and keyboard into touches, buttons and keys. Plain ES2020, no template literals (this
 * is a template literal itself).
 *
 * The stream: records of a 4-byte big-endian length, a type byte and the data. 0 key frame, 1 other
 * frame, 2 key frame after which the decoder starts over, 3 new video parameters (JSON, like /codec),
 * 4 the screen turned (JSON {rotation}). Touches are 0..65535 across and down the picture as shown.
 */
/**
 * The mouse wheel as a finger dragging the page (part of the page's script, on its own to be tested).
 * It touches down where the pointer is and glides after the wheel a little at a time: a jump reads
 * as a flick, and the page would fly on. Once the wheel rests the finger holds still for a moment
 * before it lifts, so the page stops where it is. touch(type, p, move) is the page's; now() the clock.
 */
export const WHEEL_JS = String.raw`function wheelDrag(touch, now) {
    // How far the finger goes in one step (16 ms) at most, and the room it has.
    var GLIDE = 65535 * 0.012;
    var LO = 1500, HI = 65535 - 1500;
    var w = null;
    function clampIn(v) { return Math.max(LO, Math.min(HI, v)); }
    // Where a drag may start: away from the edges, where it would pull down Control Center or go Home.
    function startAt(p) { return { x: Math.max(6000, Math.min(59535, p.x)), y: Math.max(9000, Math.min(56535, p.y)) }; }
    function aim(dx, dy) {
      var tx = w.tx - dx, ty = w.ty - dy;
      // What does not fit in this drag waits for the next one.
      w.rx += tx - clampIn(tx);
      w.ry += ty - clampIn(ty);
      w.tx = clampIn(tx);
      w.ty = clampIn(ty);
      w.last = now();
      w.still = 0;
    }
    function begin(p0, dx, dy) {
      var timer = w ? w.timer : setInterval(step, 16);
      w = { p0: p0, p: p0, tx: p0.x, ty: p0.y, rx: 0, ry: 0, last: now(), still: 0, timer: timer };
      touch("contact", p0);
      aim(dx, dy);
    }
    function step() {
      if (!w) return;
      var dx = w.tx - w.p.x, dy = w.ty - w.p.y;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d >= 1) {
        var k = Math.min(1, GLIDE / d);
        w.p = { x: Math.round(w.p.x + dx * k), y: Math.round(w.p.y + dy * k) };
        w.still = 0;
        return touch("contact", w.p, true);
      }
      var more = Math.abs(w.rx) >= 1 || Math.abs(w.ry) >= 1;
      if (!more && now() - w.last < 120) return;
      // Hold still (the same spot again, not merged away as a move), then lift.
      touch("contact", w.p);
      if (++w.still < (more ? 3 : 6)) return;
      touch("release", w.p);
      // Out of room in this drag: the rest goes on in a new one, from where this one began.
      if (more) return begin(w.p0, -w.rx, -w.ry);
      stop();
    }
    function stop() {
      if (!w) return;
      clearInterval(w.timer);
      if (w.still < 6) touch("release", w.p);
      w = null;
    }
    return {
      on: function () { return !!w; },
      start: function (p, dx, dy) { begin(startAt(p), dx, dy); },
      add: function (dx, dy) { if (w) aim(dx, dy); },
      stop: stop,
    };
  }`;

export const PAGE_JS = String.raw`(function () {
  "use strict";
  var zh = new URLSearchParams(location.search).get("lang") === "zh";
  var T = zh
    ? { connecting: "正在连接 iPhone…", waiting: "等画面…（手机要解锁）", noCodec: "这个浏览器解不了 iPhone 的画面。换成最新的 Chrome 或 Edge 试试。", lost: "画面断了，正在重连…", none: "还没有画面：在 Pane 里点 Start mirroring，手机保持解锁。" }
    : { connecting: "Connecting to the iPhone…", waiting: "Waiting for the picture (keep the phone unlocked)…", noCodec: "This browser cannot decode the iPhone's picture. Try the latest Chrome or Edge.", lost: "The picture stopped; reconnecting…", none: "No picture yet: press Start mirroring in Pane and keep the phone unlocked." };
  var canvas = document.getElementById("c");
  var ctx = canvas.getContext("2d");
  var note = document.getElementById("note");
  var display = null;
  var frame = null;
  var drawn = false;
  var queued = false;
  var box = null;
  var scratch = null;

  function say(text) { note.textContent = text || ""; note.style.display = text ? "" : "none"; }

  // The window's size around the page's: Cowait cuts the browser's own title bar and borders away.
  function tellFrame() {
    var f = { ow: window.outerWidth, oh: window.outerHeight, iw: window.innerWidth, ih: window.innerHeight, dpr: window.devicePixelRatio || 1 };
    fetch("frame", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) }).catch(function () {});
  }

  // ---------------------------------------------------------------- drawing
  function rotationOf(f) {
    if (!display || !display.rotation) return 0;
    var sideways = Math.abs(display.rotation % 180) === 90;
    var nativeWide = display.width > display.height;
    var frameWide = f.displayWidth > f.displayHeight;
    // Already turned by the phone: draw as it comes.
    return sideways && nativeWide !== frameWide ? 0 : display.rotation;
  }

  // The screen in a frame: its size without the encoder's padding, and how far to turn it.
  function shape(f) {
    var fw = f.displayWidth, fh = f.displayHeight;
    // The encoder pads the screen to whole blocks.
    if (display) {
      var dw = Math.min(display.width, display.height), dh = Math.max(display.width, display.height);
      if (fw < fh) { if (fw >= dw && fw - dw < 32) fw = dw; if (fh >= dh && fh - dh < 32) fh = dh; }
      else { if (fw >= dh && fw - dh < 32) fw = dh; if (fh >= dw && fh - dw < 32) fh = dw; }
    }
    var rot = rotationOf(f);
    var side = Math.abs(rot % 180) === 90;
    return { fw: fw, fh: fh, rot: rot, side: side, sw: side ? fh : fw, sh: side ? fw : fh };
  }

  function draw() {
    queued = false;
    var f = frame;
    if (!f) return;
    var dpr = window.devicePixelRatio || 1;
    var cw = Math.max(1, Math.round(canvas.clientWidth * dpr));
    var ch = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    var g = shape(f);
    var fw = g.fw, fh = g.fh, rot = g.rot, side = g.side, sw = g.sw, sh = g.sh;
    var scale = Math.min(cw / sw, ch / sh);
    var w = Math.round(sw * scale), h = Math.round(sh * scale);
    var x = Math.round((cw - w) / 2), y = Math.round((ch - h) / 2);
    box = { x: x / dpr, y: y / dpr, w: w / dpr, h: h / dpr };
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, cw, ch);
    var src = f, srcW = fw, srcH = fh;
    // Far smaller than the phone's screen: halve it first, so fine text stays readable instead of shimmering.
    if (scale < 0.5 && typeof OffscreenCanvas !== "undefined") {
      var mw = Math.round(fw * scale * 2), mh = Math.round(fh * scale * 2);
      if (!scratch || scratch.width !== mw || scratch.height !== mh) scratch = new OffscreenCanvas(mw, mh);
      var sc = scratch.getContext("2d");
      sc.imageSmoothingEnabled = true;
      sc.imageSmoothingQuality = "high";
      sc.drawImage(f, 0, 0, fw, fh, 0, 0, mw, mh);
      src = scratch; srcW = mw; srcH = mh;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    if (rot) ctx.rotate(rot * Math.PI / 180);
    var pw = side ? h : w, ph = side ? w : h;
    ctx.drawImage(src, 0, 0, srcW, srcH, -pw / 2, -ph / 2, pw, ph);
    ctx.restore();
    if (!drawn) { drawn = true; say(""); }
  }

  function show(f) {
    if (frame) { try { frame.close(); } catch (e) {} }
    frame = f;
    if (!queued) { queued = true; requestAnimationFrame(draw); }
  }
  window.addEventListener("resize", function () { if (!queued) { queued = true; requestAnimationFrame(draw); } });

  // ---------------------------------------------------------------- the stream
  function toConfig(info) {
    var c = { codec: String(info.codec).trim(), description: Uint8Array.from(atob(info.description), function (ch) { return ch.charCodeAt(0); }), optimizeForLatency: true };
    if (info.codedWidth > 0 && info.codedHeight > 0) { c.codedWidth = info.codedWidth; c.codedHeight = info.codedHeight; }
    return c;
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // Cowait itself gone (the panel quit or was ended): nothing can come back here, so the window closes.
  var unreachable = 0;
  function reached(yes) {
    unreachable = yes ? 0 : unreachable + 1;
    if (unreachable >= 5) window.close();
  }

  async function codec() {
    for (var i = 0; ; i++) {
      var got = false;
      try {
        var r = await fetch("codec", { cache: "no-store" });
        got = true;
        reached(true);
        if (r.ok) {
          var info = await r.json();
          if (info.codec && info.description) return info;
        }
      } catch (e) { if (!got) reached(false); }
      if (i === 8) say(T.none);
      await sleep(Math.min(3000, 300 + i * 300));
    }
  }

  async function run() {
    say(drawn ? T.lost : T.connecting);
    var info = await codec();
    display = info.display || null;
    var config = toConfig(info);
    var ok = await VideoDecoder.isConfigSupported(config).catch(function () { return { supported: false }; });
    if (!ok.supported) { say(T.noCodec); return false; }
    var broken = false;
    var key = false;
    var decoder = null;
    function fresh() {
      if (decoder) { try { decoder.close(); } catch (e) {} }
      decoder = new VideoDecoder({ output: show, error: function () { broken = true; post("pli", {}); } });
      decoder.configure(config);
      broken = false;
    }
    fresh();
    if (!drawn) say(T.waiting);
    var r = null;
    for (var a = 0; a < 8 && !r; a++) {
      try {
        var x = await fetch("stream.bin", { cache: "no-store" });
        reached(true);
        if (x.ok) r = x;
      } catch (e) { reached(false); }
      if (!r) await sleep(500 + a * 500);
      if (a === 2) post("pli", {});
    }
    if (!r) return true;
    var reader = r.body.getReader();
    var buf = new Uint8Array(0);
    var ts = 0;
    for (;;) {
      var step = await reader.read().catch(function () { return { done: true }; });
      if (step.done) break;
      var next = new Uint8Array(buf.length + step.value.length);
      next.set(buf);
      next.set(step.value, buf.length);
      buf = next;
      while (buf.length >= 4) {
        var len = ((buf[0] << 24) | (buf[1] << 16) | (buf[2] << 8) | buf[3]) >>> 0;
        if (buf.length < 4 + len) break;
        var type = buf[4];
        var data = buf.slice(5, 4 + len);
        buf = buf.subarray(4 + len);
        if (type === 3 || type === 4) {
          var meta = JSON.parse(new TextDecoder().decode(data));
          if (type === 4) { if (display) display = Object.assign({}, display, { rotation: meta.rotation }); lift(); continue; }
          display = meta.display || null;
          config = toConfig(meta);
          fresh();
          key = false;
          continue;
        }
        if (type > 2) continue;
        if (type === 2 || (type === 0 && broken) || decoder.state !== "configured") fresh();
        if (type === 0 || type === 2) key = true;
        if (!key || broken) continue;
        try {
          decoder.decode(new EncodedVideoChunk({ type: type === 1 ? "delta" : "key", timestamp: ts, data: data }));
          ts += 16666;
        } catch (e) { broken = true; }
      }
    }
    try { decoder.close(); } catch (e) {}
    return true;
  }

  // ---------------------------------------------------------------- screenshots
  // The screen as it shows now, at the phone's own resolution, as a PNG for Cowait to save.
  function shoot(id) {
    var f = frame;
    function send(blob) {
      fetch("shot?id=" + encodeURIComponent(id), { method: "POST", headers: { "Content-Type": "image/png" }, body: blob || "" }).catch(function () {});
    }
    if (!f || typeof OffscreenCanvas === "undefined") return send(null);
    try {
      var g = shape(f);
      var c = new OffscreenCanvas(g.sw, g.sh);
      var cx = c.getContext("2d");
      cx.translate(g.sw / 2, g.sh / 2);
      if (g.rot) cx.rotate(g.rot * Math.PI / 180);
      cx.drawImage(f, 0, 0, g.fw, g.fh, -g.fw / 2, -g.fh / 2, g.fw, g.fh);
      c.convertToBlob({ type: "image/png" }).then(send, function () { send(null); });
    } catch (e) {
      // The frame went (a new one came) as it was drawn: no picture, said at once rather than after the wait.
      send(null);
    }
  }
  // What Cowait asks of the page.
  if (window.EventSource) {
    new EventSource("events").onmessage = function (e) {
      var m = null;
      try { m = JSON.parse(e.data); } catch (x) {}
      if (m && m.cmd === "shot" && typeof m.id === "string") shoot(m.id);
    };
  }

  (async function loop() {
    tellFrame();
    while (await run().catch(function () { return true; })) await sleep(1000);
  })();

  // ---------------------------------------------------------------- touches
  var queue = [];
  var busy = false;
  function post(name, body) {
    // A touch that hangs must not hold up the ones after it.
    var limit = AbortSignal.timeout ? AbortSignal.timeout(3000) : undefined;
    return fetch(name, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: limit }).catch(function () {});
  }
  // One at a time and in order (a drag must not arrive shuffled); moves waiting in line collapse into the newest.
  function touch(type, p, move) {
    var last = queue[queue.length - 1];
    var item = { type: type, x: p.x, y: p.y, move: !!move };
    if (move && last && last.move) queue[queue.length - 1] = item; else queue.push(item);
    pump();
  }
  async function pump() {
    if (busy) return;
    busy = true;
    while (queue.length) { var t = queue.shift(); await post("touch", { type: t.type, x: t.x, y: t.y }); }
    busy = false;
  }
  function at(e) {
    if (!box) return null;
    var x = (e.clientX - box.x) / box.w, y = (e.clientY - box.y) / box.h;
    return { x: Math.round(Math.max(0, Math.min(1, x)) * 65535), y: Math.round(Math.max(0, Math.min(1, y)) * 65535) };
  }
  // System gestures (Home bar, Control Center) start on the very edge.
  var EDGE = 2500;
  function edge(p) { return { x: p.x < EDGE ? 0 : p.x > 65535 - EDGE ? 65535 : p.x, y: p.y < EDGE ? 0 : p.y > 65535 - EDGE ? 65535 : p.y }; }
  function home() { return post("button", { name: "home", state: "press" }); }

  var down = null;
  var homeSwipe = null;
  canvas.addEventListener("pointerdown", function (e) {
    if (e.button !== 0) return;
    var p = at(e);
    if (!p) return;
    e.preventDefault();
    canvas.focus({ preventScroll: true });
    try { canvas.setPointerCapture(e.pointerId); } catch (x) {}
    endWheel();
    down = e.pointerId;
    p = edge(p);
    // A flick up from the bottom edge, which injected touches are too slow for: the Home button does it.
    if (p.y === 65535) { homeSwipe = { y: p.y, start: p }; return; }
    touch("contact", p);
  });
  canvas.addEventListener("pointermove", function (e) {
    if (e.pointerId !== down) return;
    var p = at(e);
    if (!p) return;
    if (homeSwipe) { homeSwipe.y = p.y; return; }
    touch("contact", p, true);
  });
  function up(e) {
    if (e.pointerId !== down) return;
    down = null;
    var p = at(e);
    if (homeSwipe) {
      var s = homeSwipe;
      homeSwipe = null;
      if (p && s.start.y - p.y > 5000) home();
      else { touch("contact", s.start); touch("release", s.start); }
      return;
    }
    if (p) touch("release", p);
  }
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  function lift() {
    if (down === null) return;
    down = null;
    homeSwipe = null;
    var last = queue[queue.length - 1];
    touch("release", last ? { x: last.x, y: last.y } : { x: 32768, y: 32768 });
  }
  window.addEventListener("blur", function () { lift(); endWheel(); keys.clear(); sendKeys(); });
  canvas.addEventListener("contextmenu", function (e) { e.preventDefault(); home(); });

  // ---------------------------------------------------------------- the wheel scrolls
  // A notch of the wheel (100 px) moves the page a tenth of the screen; down the wheel, down the page.
  var WHEEL_UNIT = 65535 * 0.001;
  var wheel = wheelDrag(touch, function () { return Date.now(); });
  function endWheel() { wheel.stop(); }
  canvas.addEventListener("wheel", function (e) {
    e.preventDefault();
    if (down !== null) return;
    var px = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1;
    var dx = e.deltaX * px * WHEEL_UNIT, dy = e.deltaY * px * WHEEL_UNIT;
    if (wheel.on()) return wheel.add(dx, dy);
    var p = at(e);
    if (p) wheel.start(p, dx, dy);
  }, { passive: false });

  ${WHEEL_JS}

  // ---------------------------------------------------------------- the keyboard
  // Keys go by position (KeyboardEvent.code) as USB HID usages: the phone lays them out itself.
  var HID = (function () {
    var m = {};
    for (var i = 0; i < 26; i++) m["Key" + String.fromCharCode(65 + i)] = 4 + i;
    for (var d = 1; d <= 9; d++) m["Digit" + d] = 29 + d;
    m.Digit0 = 39;
    for (var f = 1; f <= 12; f++) m["F" + f] = 57 + f;
    var more = { Enter: 40, NumpadEnter: 40, Escape: 41, Backspace: 42, Tab: 43, Space: 44, Minus: 45, Equal: 46, BracketLeft: 47, BracketRight: 48, Backslash: 49, Semicolon: 51, Quote: 52, Backquote: 53, Comma: 54, Period: 55, Slash: 56, CapsLock: 57, Home: 74, PageUp: 75, Delete: 76, End: 77, PageDown: 78, ArrowRight: 79, ArrowLeft: 80, ArrowDown: 81, ArrowUp: 82, ControlLeft: 224, ShiftLeft: 225, AltLeft: 226, MetaLeft: 227, ControlRight: 228, ShiftRight: 229, AltRight: 230, MetaRight: 231 };
    for (var k in more) m[k] = more[k];
    return m;
  })();
  var keys = new Set();
  var keyChain = Promise.resolve();
  function sendKeys() {
    var now = Array.from(keys);
    keyChain = keyChain.then(function () { return post("key", { usages: now }); });
  }
  canvas.addEventListener("keydown", function (e) {
    var u = HID[e.code];
    if (u === undefined) return;
    e.preventDefault();
    if (keys.has(u)) return;
    keys.add(u);
    sendKeys();
  });
  canvas.addEventListener("keyup", function (e) {
    var u = HID[e.code];
    if (u === undefined || !keys.delete(u)) return;
    e.preventDefault();
    sendKeys();
  });
})();
`;
