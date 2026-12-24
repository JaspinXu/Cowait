import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { findBrowser, kickPane, PAGE_JS, PhoneViewer, readFrame, savePng, streamReady, WHEEL_JS } from '../src/phoneview.js';
import { tempDir } from './helpers.js';

/** Stands in for pymobiledevice3's stream server (and Pane's), remembering what reached it. */
function fakeUpstream() {
  const got: { method: string; path: string; body: string; origin?: string }[] = [];
  let codec: object | null = { codec: 'hvc1.1.6.L153.B0', description: 'AAAA', display: { width: 1206, height: 2622, rotation: 0 } };
  /** A Pane that keeps its stream for its own window. */
  let locked = false;
  /** Pane stops mirroring halfway through the video: the connection just goes. */
  let drop = false;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      got.push({ method: req.method ?? '', path: req.url ?? '', body, origin: req.headers.origin });
      if (locked) return void res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="screen"' }).end();
      if (req.url === '/codec') {
        if (!codec) return void res.writeHead(503).end();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return void res.end(JSON.stringify(codec));
      }
      if (req.url === '/stream.bin') {
        // The video never ends: one record now, the next a moment later.
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.write(Buffer.from([0, 0, 0, 2, 0, 7]));
        const timer = setTimeout(() => (drop ? res.socket?.destroy() : res.write(Buffer.from([0, 0, 0, 2, 1, 8]))), 50);
        res.on('close', () => clearTimeout(timer));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
    });
  });
  return {
    got,
    server,
    setCodec: (c: object | null) => (codec = c),
    lock: (on: boolean) => (locked = on),
    dropStream: () => (drop = true),
    listen: () => new Promise<number>((r) => server.listen(0, '127.0.0.1', () => r((server.address() as { port: number }).port))),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** A request with the headers a browser (or an attacker's page) would send. */
function ask(port: number, method: string, p: string, opts: { host?: string; origin?: string; body?: string } = {}) {
  return new Promise<{ status: number; type?: string; csp?: string; body: string }>((resolve, reject) => {
    const headers: Record<string, string> = { Host: opts.host ?? `127.0.0.1:${port}` };
    if (opts.origin) headers.Origin = opts.origin;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, type: res.headers['content-type'], csp: res.headers['content-security-policy'] as string | undefined, body }));
    });
    req.on('error', reject);
    req.end(opts.body);
  });
}

class FakeBrowser extends EventEmitter {
  exitCode: number | null = null;
  killed = false;
  kill() {
    this.killed = true;
    this.exitCode = 1;
    return true;
  }
}

describe("Cowait's own iPhone window", () => {
  let up: ReturnType<typeof fakeUpstream>;
  let upPort = 0;
  let viewer: PhoneViewer;
  let started: { bin: string; args: string[]; proc: FakeBrowser }[];
  let port = 0;
  let base = '';

  beforeEach(async () => {
    up = fakeUpstream();
    upPort = await up.listen();
    started = [];
    viewer = new PhoneViewer({
      lang: 'zh',
      profile: tempDir('phonewin-'),
      stream: { host: '127.0.0.1', port: upPort },
      browser: 'C:/fake/chrome.exe',
      start: (bin, args) => {
        const proc = new FakeBrowser();
        started.push({ bin, args, proc });
        return proc as unknown as ChildProcess;
      },
    });
    await viewer.listen();
    const u = new URL(viewer.url());
    port = Number(u.port);
    base = u.pathname;
  });
  afterEach(() => {
    viewer.close();
    up.close();
  });

  it('serves its page only at its secret path, to its own host', async () => {
    const page = await ask(port, 'GET', base);
    expect(page.status).toBe(200);
    expect(page.type).toContain('text/html');
    expect(page.body).toContain('<title>Cowait iPhone</title>');
    expect(page.csp).toContain("script-src 'self'");
    expect((await ask(port, 'GET', base + 'view.js')).type).toContain('javascript');
    // Without the token: nothing.
    expect((await ask(port, 'GET', '/')).status).toBe(404);
    expect((await ask(port, 'GET', '/codec')).status).toBe(404);
    expect((await ask(port, 'GET', '/wrongtoken123/')).status).toBe(404);
    // Another host name pointed at this address (DNS rebinding): refused.
    expect((await ask(port, 'GET', base, { host: `evil.example:${port}` })).status).toBe(403);
    expect((await ask(port, 'GET', base + 'codec', { host: 'localhost:' + port })).status).toBe(403);
  });

  it('passes the phone requests on, but not from another site', async () => {
    const tap = JSON.stringify({ type: 'contact', x: 100, y: 200 });
    // A web page in your browser posting a tap: refused before it reaches the phone.
    expect((await ask(port, 'POST', base + 'touch', { origin: 'https://evil.example', body: tap })).status).toBe(403);
    expect(up.got.filter((g) => g.path === '/touch')).toHaveLength(0);
    // The page itself: passed on, body intact, and no Origin for the stream server to trip over.
    const ok = await ask(port, 'POST', base + 'touch', { origin: `http://127.0.0.1:${port}`, body: tap });
    expect(ok.status).toBe(200);
    expect(up.got.find((g) => g.path === '/touch')).toMatchObject({ method: 'POST', body: tap, origin: undefined });
    for (const name of ['button', 'key', 'pli', 'restart']) expect((await ask(port, 'POST', base + name, { body: '{}' })).status).toBe(200);
    // Only what the page needs.
    expect((await ask(port, 'POST', base + 'clipboard', { body: '{}' })).status).toBe(404);
    expect((await ask(port, 'GET', base + 'touch')).status).toBe(404);
    expect(JSON.parse((await ask(port, 'GET', base + 'codec')).body)).toMatchObject({ codec: 'hvc1.1.6.L153.B0' });
  });

  it('passes the video on as it comes, and stops pulling it when the page goes', async () => {
    const first = await new Promise<Buffer>((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port, path: base + 'stream.bin', headers: { Host: `127.0.0.1:${port}` } }, (res) => {
        res.once('data', (c: Buffer) => {
          resolve(c);
          req.destroy();
        });
      });
      req.on('error', reject);
    });
    expect([...first]).toEqual([0, 0, 0, 2, 0, 7]);
    // The upstream connection closes with the page's.
    await new Promise((r) => setTimeout(r, 100));
    expect(await new Promise((r) => up.server.getConnections((_e, n) => r(n)))).toBe(0);
  });

  it("ends the page's video when Pane's stops halfway, so the page connects again", async () => {
    up.dropStream();
    const ended = await new Promise<boolean>((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port, path: base + 'stream.bin', headers: { Host: `127.0.0.1:${port}` } }, (res) => {
        res.on('data', () => undefined);
        // Not a clean end: the page's reader fails and its loop starts over.
        res.on('close', () => resolve(!res.complete));
      });
      req.on('error', () => resolve(true));
      setTimeout(() => reject(new Error('the page would wait forever')), 2000);
    });
    expect(ended).toBe(true);
  });

  it("presses the phone's buttons as Pane's own do", async () => {
    const buttons = () => up.got.filter((g) => g.path === '/button').map((g) => JSON.parse(g.body));
    expect(await viewer.press('volume-up')).toBe(true);
    expect(buttons()).toEqual([{ name: 'volume-up', state: 'press' }]);
    up.got.length = 0;
    // The app switcher: Home twice.
    expect(await viewer.press('switcher')).toBe(true);
    expect(buttons()).toEqual([
      { name: 'home', state: 'press' },
      { name: 'home', state: 'press' },
    ]);
    // Notifications: a finger from the very top edge on the left, two thirds down, and up.
    up.got.length = 0;
    expect(await viewer.press('notifications')).toBe(true);
    const moves = up.got.filter((g) => g.path === '/touch').map((g) => JSON.parse(g.body) as { type: string; x: number; y: number });
    expect(moves[0]).toEqual({ type: 'contact', x: 16000, y: 0 });
    expect(moves.at(-1)).toEqual({ type: 'release', x: 16000, y: 42000 });
    expect(moves.every((m, i) => i === 0 || m.y >= moves[i - 1].y)).toBe(true);
    // Control Center: the same on the right.
    up.got.length = 0;
    await viewer.press('control');
    expect(up.got.find((g) => g.path === '/touch')?.body).toBe(JSON.stringify({ type: 'contact', x: 58000, y: 0 }));
    // Pane stopped: false, for the panel to say so.
    up.close();
    expect(await viewer.press('home')).toBe(false);
  });

  it("knows the phone's shape from the stream, to fit the window to it", async () => {
    expect(await viewer.shape()).toBeCloseTo(1206 / 2622, 4);
    // Turned on its side: the same phone.
    up.setCodec({ codec: 'x', description: 'y', display: { width: 2622, height: 1206 } });
    expect(await viewer.shape()).toBeCloseTo(1206 / 2622, 4);
    // Nothing said, or nonsense: the usual iPhone shape is used instead.
    up.setCodec({ codec: 'x', description: 'y' });
    expect(await viewer.shape()).toBeUndefined();
    up.setCodec({ codec: 'x', description: 'y', display: { width: 100, height: 100 } });
    expect(await viewer.shape()).toBeUndefined();
    up.setCodec(null);
    expect(await viewer.shape()).toBeUndefined();
  });

  it('saves the screenshot its page sends when asked, and only from its page', async () => {
    const dir = tempDir('shots-');
    // No page showing: nothing to take.
    expect(await viewer.shot(dir, 200)).toBeNull();
    // Another site cannot listen in.
    expect((await ask(port, 'GET', base + 'events', { origin: 'https://evil.example' })).status).toBe(403);
    // The page: it listens for what Cowait asks, and answers with its picture.
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('picture')]);
    const page = http.get({ host: '127.0.0.1', port, path: base + 'events', headers: { Host: `127.0.0.1:${port}` } }, (res) => {
      res.setEncoding('utf8');
      res.on('data', (c: string) => {
        const m = /data: (.*)\n/.exec(c);
        if (!m) return;
        const { id } = JSON.parse(m[1]) as { id: string };
        const post = http.request({ host: '127.0.0.1', port, method: 'POST', path: `${base}shot?id=${id}`, headers: { Host: `127.0.0.1:${port}`, 'Content-Type': 'image/png' } });
        post.end(png);
      });
    });
    await new Promise((r) => setTimeout(r, 100));
    const file = await viewer.shot(dir);
    page.destroy();
    expect(file).not.toBeNull();
    expect(path.dirname(file!)).toBe(dir);
    expect(path.basename(file!)).toMatch(/^iPhone-\d{4}-\d\d-\d\d-\d{6}\.png$/);
    expect(fs.readFileSync(file!)).toEqual(png);
  });

  it('a window still coming up gives up at once when it is closed', async () => {
    const opening = viewer.open({ x: 0, y: 0, w: 200, h: 430 }, 10_000);
    await new Promise((r) => setTimeout(r, 20));
    const t0 = Date.now();
    viewer.close();
    expect(await opening).toBeNull();
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it('opens the browser as an app window on its own profile, and learns how big its own frame is', async () => {
    const opening = viewer.open({ x: 10, y: 20, w: 200, h: 430 });
    await new Promise((r) => setTimeout(r, 20));
    expect(started).toHaveLength(1);
    expect(started[0].args).toEqual(expect.arrayContaining([`--app=${viewer.url()}`, '--no-first-run', '--window-position=10,20', '--window-size=200,430']));
    expect(started[0].args.some((a) => a.startsWith('--user-data-dir='))).toBe(true);
    // The page says how big the window is around it.
    const frame = { ow: 192, oh: 457, iw: 176, ih: 418, dpr: 1 };
    expect((await ask(port, 'POST', base + 'frame', { body: JSON.stringify(frame) })).status).toBe(204);
    expect(await opening).toEqual({ l: 8, t: 31, r: 8, b: 8 });
    // Open again while it runs: the same window, no second browser.
    expect(await viewer.open({ x: 10, y: 20, w: 200, h: 430 })).toEqual({ l: 8, t: 31, r: 8, b: 8 });
    expect(started).toHaveLength(1);
    viewer.close();
    expect(started[0].proc.killed).toBe(true);
  });

  it('gives up when the page never says it is up, and ignores nonsense', async () => {
    const opening = viewer.open({ x: 0, y: 0, w: 200, h: 430 }, 150);
    await new Promise((r) => setTimeout(r, 20));
    await ask(port, 'POST', base + 'frame', { body: JSON.stringify({ ow: 100, oh: 9999, iw: 90, ih: 10, dpr: 1 }) });
    await ask(port, 'POST', base + 'frame', { body: 'not json' });
    expect(await opening).toBeNull();
  });

  it('wakes open() immediately when the browser exits or errors instead of waiting for timeout', async () => {
    const t0 = Date.now();
    const opening = viewer.open({ x: 0, y: 0, w: 200, h: 430 }, 10_000);
    await new Promise((r) => setTimeout(r, 20));
    started[0].proc.exitCode = 1;
    started[0].proc.emit('exit', 1);
    expect(await opening).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('knows when Pane mirrors, and can ask it to start', async () => {
    const stream = { host: '127.0.0.1', port: upPort };
    expect(await streamReady(stream)).toBe(true);
    up.setCodec(null);
    expect(await streamReady(stream)).toBe(false);
    up.setCodec({ codec: 'x' });
    expect(await streamReady(stream)).toBe(false);
    expect(await streamReady({ host: '127.0.0.1', port: 1 })).toBe(false);
    // A Pane that keeps its stream to itself: up, but not for Cowait.
    up.lock(true);
    expect(await streamReady(stream)).toBe('locked');
    up.lock(false);
    await kickPane(stream);
    expect(up.got.find((g) => g.path === '/api/screen')).toMatchObject({ method: 'POST', body: JSON.stringify({ transport: 'auto' }) });
  });
});

/** The page's wheel on a clock the test turns: every touch it sends, in order. */
function wheelOnClock() {
  const sent: { type: string; x: number; y: number; move: boolean; t: number }[] = [];
  let clock = 0;
  let tick: (() => void) | null = null;
  const ctx = vm.createContext({
    setInterval: (f: () => void) => ((tick = f), 1),
    clearInterval: () => (tick = null),
  });
  type Drag = { on(): boolean; start(p: { x: number; y: number }, dx: number, dy: number): void; add(dx: number, dy: number): void; stop(): void };
  const make = vm.runInContext(`(${WHEEL_JS})`, ctx) as (touch: unknown, now: () => number) => Drag;
  const drag = make((type: string, p: { x: number; y: number }, move?: boolean) => sent.push({ type, x: p.x, y: p.y, move: !!move, t: clock }), () => clock);
  return {
    drag,
    sent,
    /** Let ms go by, a step every 16 ms. */
    run(ms: number) {
      for (let end = clock + ms; clock < end; ) {
        clock += 16;
        tick?.();
      }
    },
  };
}

describe('the mouse wheel on the iPhone', () => {
  const NOTCH = 65535 * 0.001 * 100;

  it('drags the page smoothly, and holds still before it lets go, so the page stops instead of flying on', () => {
    const w = wheelOnClock();
    // Three notches down in quick succession.
    w.drag.start({ x: 30000, y: 30000 }, 0, NOTCH);
    w.run(30);
    w.drag.add(0, NOTCH);
    w.run(30);
    w.drag.add(0, NOTCH);
    w.run(2000);
    expect(w.drag.on()).toBe(false);
    const { sent } = w;
    expect(sent[0]).toMatchObject({ type: 'contact', x: 30000, y: 30000 });
    // Down the wheel, down the page: the finger goes up, by just what the wheel turned.
    const last = sent.at(-1)!;
    expect(last.type).toBe('release');
    expect(30000 - last.y).toBeCloseTo(3 * NOTCH, -1);
    // Never a jump: a step at a time, each a short way.
    for (let i = 1; i < sent.length; i++) expect(Math.abs(sent[i].y - sent[i - 1].y)).toBeLessThanOrEqual(65535 * 0.012 + 1);
    // Before letting go the finger rests where it is for a while: no speed left for a fling.
    const before = sent.slice(-7, -1);
    expect(before.every((s) => s.type === 'contact' && s.y === last.y && !s.move)).toBe(true);
    expect(last.t - before[0].t).toBeGreaterThanOrEqual(80);
  });

  it('goes on in a new drag when a long scroll runs out of room', () => {
    const w = wheelOnClock();
    w.drag.start({ x: 30000, y: 30000 }, 0, 8 * NOTCH);
    w.run(5000);
    const releases = w.sent.filter((s) => s.type === 'release');
    expect(releases.length).toBe(2);
    // The second drag starts where the first did, and the two together go the whole way.
    const second = w.sent.findIndex((s, i) => i > 0 && w.sent[i - 1].type === 'release');
    expect(w.sent[second]).toMatchObject({ type: 'contact', x: 30000, y: 30000 });
    const first = 30000 - w.sent[second - 1].y;
    expect(first + (30000 - releases[1].y)).toBeCloseTo(8 * NOTCH, -1);
    // Never near the edges, where a drag means Control Center or Home.
    expect(Math.min(...w.sent.map((s) => s.y))).toBeGreaterThanOrEqual(1500);
  });

  it('starts away from the edges, and lets go at once when you click', () => {
    const w = wheelOnClock();
    w.drag.start({ x: 100, y: 64000 }, 0, -NOTCH);
    expect(w.sent[0]).toMatchObject({ type: 'contact', x: 6000, y: 56535 });
    w.run(32);
    w.drag.stop();
    expect(w.sent.at(-1)!.type).toBe('release');
    expect(w.sent.filter((s) => s.type === 'release')).toHaveLength(1);
    expect(w.drag.on()).toBe(false);
  });
});

describe('screenshots', () => {
  it('keeps only a PNG, and never writes over one already there', () => {
    const dir = tempDir('png-');
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const at = new Date(2026, 11, 9, 14, 5, 7);
    expect(savePng(dir, Buffer.from('<html>'), at)).toBeNull();
    expect(savePng(dir, Buffer.alloc(0), at)).toBeNull();
    const a = savePng(dir, png, at)!;
    expect(path.basename(a)).toBe('iPhone-2026-12-09-140507.png');
    const b = savePng(dir, png, at)!;
    expect(path.basename(b)).toBe('iPhone-2026-12-09-140507-2.png');
    expect(fs.readdirSync(dir)).toHaveLength(2);
  });
});

describe('the iPhone page and its browser', () => {
  it("reads the browser's frame from the page's sizes, in screen pixels", () => {
    // Chrome on Windows 11 at 150%: 8-pixel borders, a 31-pixel title bar (CSS pixels).
    expect(readFrame(JSON.stringify({ ow: 300, oh: 600, iw: 284, ih: 561, dpr: 1.5 }))).toEqual({ l: 12, t: 47, r: 12, b: 12 });
    // No frame at all.
    expect(readFrame(JSON.stringify({ ow: 300, oh: 600, iw: 300, ih: 600, dpr: 1 }))).toEqual({ l: 0, t: 0, r: 0, b: 0 });
    for (const bad of ['{}', 'x', JSON.stringify({ ow: 100, oh: 100, iw: 200, ih: 50, dpr: 1 }), JSON.stringify({ ow: 300, oh: 600, iw: 284, ih: 561, dpr: 0 })]) expect(readFrame(bad)).toBeNull();
  });

  it('is valid JavaScript', () => {
    expect(() => new vm.Script(PAGE_JS)).not.toThrow();
  });

  it('uses Chrome, then Edge, as Pane does', () => {
    const env = { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\L' };
    const have = (list: string[]) => (p: string) => list.includes(p);
    expect(findBrowser(env, have(['C:\\PF86\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\L\\Google\\Chrome\\Application\\chrome.exe']))).toBe('C:\\L\\Google\\Chrome\\Application\\chrome.exe');
    expect(findBrowser(env, have(['C:\\PF86\\Microsoft\\Edge\\Application\\msedge.exe']))).toBe('C:\\PF86\\Microsoft\\Edge\\Application\\msedge.exe');
    expect(findBrowser(env, have([]))).toBeUndefined();
  });
});
