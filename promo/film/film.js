// Cowait, the film, in English and (?lang=zh) in Chinese. It says in its first sentence what this is and what it does, then
// shows how a wait goes without it and with it. The panel on screen is the real one: promo/capture.mjs drives src/ui/App
// through the break and stores what it drew. Claude Code's side is rebuilt. The pictures follow the voice:
// voice.<lang>.js says when every character is spoken (promo/voice/times.py).
const ZH = new URLSearchParams(location.search).get("lang") === "zh";
document.documentElement.lang = ZH ? "zh-CN" : "en";
const L = (en, zh) => (ZH ? zh : en), V = ZH ? window.VOICE_ZH : window.VOICE_EN, T = {};
const A = (k, i) => T[k] + V[k].caps[i][1], B = (k, i) => T[k] + V[k].caps[i][2], END_ = k => T[k] + V[k].dur, line = x => x;
// when the voice reaches these characters
const said = (k, s) => { const c = V[k].chars, t = c.map(x => x[0]).join(""), i = t.indexOf(s); if (i < 0) throw new Error(`${k} does not say "${s}"`); return T[k] + c[i][1]; };

// nothing jumps: what comes in fades in, and settles
pop = (n, t, t0, { d = 0.6, out = null, outD = 0.4 } = {}) => { const k = prog(t, t0, d), o = out != null ? 1 - prog(t, out, outD, ease) : 1; css(n, { opacity: k * o, transform: `scale(${lerp(0.97, 1, k)})` }); };
fadeUp = (n, t, t0, { dy = 14, d = 0.7, out = null, outD = 0.4 } = {}) => { const k = prog(t, t0, d), o = out != null ? 1 - prog(t, out, outD, ease) : 1; css(n, { opacity: k * o, transform: `translateY(${(1 - k) * dy}px)` }); };

// ---------------------------------------------------------------- when things happen
const REST = 0.8;                                             // between two parts
T.c1 = 0.6;
T.c2 = END_("c1") + REST + 0.3;
const INTRO = said("c1", L("sitsnextto", "放在")) - 0.2, TOLD = A("c1", 2) + 0.2;     // the two of them side by side, and the line that says it is done
const WAIT = T.c2 - 0.5, TYPE = T.c2 + 0.2;
const ASK1 = A("c2", 1) + 0.7;                                // the first request is sent
const PHONE = said("c2", L("pickupyourphone", "拿起手机")) - 0.1, LOOKUP = said("c2", L("lookup", "抬头")) + 0.1, LATE = said("c2", L("ithasbeen", "它十九")) + 0.2;
T.c3 = END_("c2") + REST;
const SPLIT = T.c3 - 0.1, PROMPT = A("c3", 1) + 0.1, CHOOSE = PROMPT - 0.8, SHIP = said("c3", L("opensa", "打开一个")) + 0.1;
T.c4 = END_("c3") + REST + 0.4;
T.c4b = END_("c4") + 1.3; T.c4c = END_("c4b") + 2.0;          // each game is looked at for a moment
const DUN = T.c4b - 0.35, PUZ = T.c4c - 0.35;
T.c5 = END_("c4c") + REST + 1.9;
const CALM = T.c5 - 0.4, DONE = said("c5", L("abellrings", "响一声铃")) + 0.1;
T.c6 = END_("c5") + REST + 0.7;
const LOOK = said("c6", L("pressenter", "按回车")) + 0.5, FILE = LOOK + 0.9, FILE2 = FILE + 0.6, X = said("c6", L("pressx", "按x")) + 0.5, GONE = X + 1.6;
T.c7 = Math.max(END_("c6") + REST, GONE + 0.9);
const BACK = said("c7", L("gobackto", "接着玩")) + 0.1, NEXT = BACK + 1.0;
T.c8 = END_("c7") + REST + 1.2;
const CARD = T.c8 - 0.5, FIN = END_("c8") + 2.3;

// ---------------------------------------------------------------- the panel footage
let PANEL;
const starts = {};
function clipAt(name, ms) {
  const c = PANEL.clips[name];
  if (!starts[name]) { let a = 0; starts[name] = c.frames.map(f => (a += f.ms) - f.ms); }
  const st = starts[name];
  let lo = 0, hi = st.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (st[m] <= ms) lo = m; else hi = m - 1; }
  return c.frames[lo].rows;
}
const length = name => PANEL.clips[name].frames.reduce((a, f) => a + f.ms, 0);
// film time → clip ms, linear between [film time, mark or ms, ms more]
function keyed(name, keys, t) {
  const at = ([, m, d = 0]) => (typeof m === "number" ? m : PANEL.clips[name].marks[m]) + d;
  if (t <= keys[0][0]) return at(keys[0]);
  for (let i = 1; i < keys.length; i++) if (t <= keys[i][0]) return lerp(at(keys[i - 1]), at(keys[i]), (t - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]));
  return at(keys[keys.length - 1]);
}
function rowsAt(t) {
  if (t >= DUN && t < PUZ) return clipAt("dungeon", keyed("dungeon", [[DUN, "k1", 150], [PUZ - 0.1, length("dungeon") - 900]], t));
  if (t >= PUZ && t < CALM) return clipAt("puzzle", keyed("puzzle", [[PUZ, "k0"], [CALM - 0.4, length("puzzle") - 900]], t));
  if (t < SHIP) return clipAt("start", keyed("start", [[SPLIT, 200], [CHOOSE, "choose"], [PROMPT, "prompt"], [SHIP, "pitch", -60]], t));
  if (t < DUN) return clipAt("start", keyed("start", [[SHIP, "pitch", 60], [SHIP + 1.3, "shift"], [DUN, "line2", 1500]], t));
  return clipAt("done", keyed("done", [[CALM, "calm"], [DONE - 0.05, "stop"], [DONE, "done", 30], [LOOK - 0.02, "look", -50], [LOOK, "look", 40], [FILE, "file", 20], [FILE2, "file2", 20], [X - 0.02, "undo", -50], [X, "undo", 60], [GONE, "gone", 80], [BACK - 0.02, "back", -60], [BACK, "back", 60], [NEXT, "next"], [NEXT + 2.2, "next", 900]], t));
}
const rowText = i => PANEL.table[i].replace(/<\/?div[^>]*>/g, "").replace(/<i class="w(\d)[^>]*>(.*?)<\/i>/g, (_, w, c) => (c ? c.replace(/&lt;/g, "<").replace(/&amp;/g, "&") : " ") + (w === "2" ? "\0" : ""));
// where some words stand on the panel: [row, column, width], in cells
function find(rows, re) { for (let r = 0; r < rows.length; r++) { const m = re.exec(rowText(rows[r])); if (m) return [r, m.index, m[0].length]; } return null; }
function term(parent, scale) {
  const n = css(el("div", "term", null, parent), { transform: `scale(${scale})` });
  let key = "";
  return { n, set(rows) { const k = rows.join(","); if (k !== key) { key = k; n.innerHTML = rows.map(i => PANEL.table[i]).join(""); } } };
}

// ---------------------------------------------------------------- Claude Code, rebuilt
const WELCOME = '<div class="ccw"><span class="o">✻</span> Welcome to <b>Claude Code</b>!\n<span class="dim">  cwd: ~/shop-api</span></div>';
const P1 = L("Rename the config keys and update every import", "把配置项改个名，引用的地方一起改"), P2 = L("Validate the order input and make payment retries safe", "给下单接口加上参数校验，支付重试别重复扣款");
const SPIN = ["✻", "✶", "✳", "✢", "·", "✢", "✳", "✶"];
const mmss = s => (s < 60 ? `${Math.floor(s)}s` : `${Math.floor(s / 60)}m ${String(Math.floor(s % 60)).padStart(2, "0")}s`);
const tool = (name, arg, res) => `<div class="ln tool"><b>●</b> <span class="nm">${name}</span>(${arg})</div><div class="ln res">  ⎿ ${res}</div>`;
const ch = (a, d) => `<span class="add">+${a}</span>${d ? ` <span class="del">−${d}</span>` : ""}`;
const FIRST = [[0.5, tool("Read", "src/config.ts", "Read 64 lines")], [1.1, tool("Update", "src/config.ts", ch(9, 9))], [1.7, tool("Update", "src/server.ts", ch(4, 4))], [2.3, tool("Update", "src/lib/mail.ts", ch(2, 2))], [3.1, tool("Update", "src/lib/queue.ts", ch(3, 3))], [3.9, tool("Update", "tests/config.test.ts", ch(6, 6))]];
function claudeHtml(t, spent = t < DUN ? t - PROMPT + 1 : 58 + t - CALM) {
  const h = [WELCOME], box = (s, caret = true) => `<div class="ccbox">${esc(s)}${caret && Math.floor(t * 2.2) % 2 === 0 ? "▌" : ""}</div>`;
  if (t < ASK1) return h.concat(box(P1.slice(0, Math.round(P1.length * clamp((t - TYPE) / (ASK1 - TYPE - 0.3)))))).join("");
  h.push(`<div class="you">&gt; ${esc(P1)}</div>`);
  const back = t >= LOOKUP - 0.4;
  for (const [d, s] of FIRST) if (back || t >= ASK1 + d) h.push(s);
  if (!back) h.push(`<div class="ln spin">${SPIN[Math.floor(t * 8) % 8]} Working… <span>(${mmss(Math.pow(Math.max(0, t - ASK1), 1.9) * 2.4 + 1)} · esc to interrupt)</span></div>`, box(""));
  else {
    h.push(tool("Bash", "npm test", "41 passed"), `<div class="say"><b>●</b> ${L("All done. Every import uses the new names, and the tests pass.", "改好了，引用的地方都换成了新名字，测试全过。")}</div>`, `<div class="ln took">✻ Worked for 1m 04s</div>`);
    if (t >= PROMPT - 0.1) {
      h.push(`<div class="you">&gt; ${esc(P2)}</div>`);
      const g = [[0.5, tool("Read", "src/routes/orders.ts", "Read 42 lines")], [1.5, tool("Update", "src/routes/orders.ts", ch(6, 2))], [3.2, tool("Update", "src/services/payment.ts", ch(5, 1))], [4.6, tool("Update", "src/db/pool.ts", ch(3, 1))]];
      for (const [d, s] of g) if (t >= PROMPT + d) h.push(s);
      if (t < DONE - 0.1) h.push(`<div class="ln spin">${SPIN[Math.floor(t * 8) % 8]} Working… <span>(${mmss(spent)} · esc to interrupt)</span></div>`);
      else h.push(tool("Bash", "npm test", "24 passed"), `<div class="say"><b>●</b> ${L("Done. Bad orders are refused, and a retry no longer charges twice.", "改好了：格式不对的订单会被挡下，重试也不会再扣两次款。")}</div>`, `<div class="ln took">✻ Worked for 1m 09s</div>`);
    }
    h.push(box(""));
  }
  return h.join("");
}

// ---------------------------------------------------------------- the camera
function aim(n, [cx, cy, z]) { n.style.transform = `translate(960px,${470}px) scale(${z}) translate(${-cx}px,${-cy}px)`; }
// eased keyframes [t, cx, cy, z]
function camAt(keys, t) {
  if (t <= keys[0][0]) return keys[0].slice(1);
  for (let i = 1; i < keys.length; i++) if (t <= keys[i][0]) { const a = keys[i - 1], b = keys[i], k = ease((t - a[0]) / (b[0] - a[0])); return [lerp(a[1], b[1], k), lerp(a[2], b[2], k), a[3] * Math.pow(b[3] / a[3], k)]; }
  return keys[keys.length - 1].slice(1);
}
const WIN = { x: 80, y: 42, w: 1760, h: 846 }, LEFT = 806, S = 1.53, PX = WIN.x + LEFT + 26, PY = WIN.y + 50;
const row = i => PY + i * 20 * S, col = c => PX + c * 9 * S;

// ================================================================ 1. what it is, and what it does
const FEED = [["🐱", "#ffe0d3"], ["🍜", "#fdf0cf"], ["🏔️", "#d8ecf5"], ["🎸", "#eadff6"], ["🧁", "#fbdfe8"], ["🚲", "#dcf0df"], ["🐶", "#f7e6cf"], ["🌊", "#d3e8f7"], ["🎮", "#e2e4f8"], ["🌮", "#fdeccb"]];
const BELL = '<svg viewBox="0 0 100 100"><path d="M50 14c-17 0-27 12-27 29v17l-9 13h72l-9-13V43c0-17-10-29-27-29z" fill="#ffc94d" stroke="#8a5600" stroke-width="5" stroke-linejoin="round"/><path d="M41 78a9 9 0 0 0 18 0z" fill="#8a5600"/><circle cx="50" cy="12" r="5" fill="#8a5600"/></svg>';
const LOGO = '<svg viewBox="0 0 32 32"><rect x="2" y="5" width="17" height="22" rx="3" fill="none" stroke="#18212C" stroke-width="2.5"/><rect x="21" y="5" width="9" height="22" rx="2.5" fill="#0B7A83"/></svg>';
const PAPER = { background: "radial-gradient(90% 110% at 50% 20%, #fff7e2 0%, #fbeecb 46%, #f1ead9 100%)" }, PAN = PX + 300 * S, near = z => [PAN, PY + 452 / z, z], low = z => [PAN, WIN.y + WIN.h - 312 / z, z], full = [960, 465, 1];
function window2(r, node) {
  node.cam = el("div", "cam", null, r); node.w = css(el("div", "view", null, node.cam), { left: WIN.x + "px", top: WIN.y + "px", width: WIN.w + "px", height: WIN.h + "px" }); el("div", "tbar", '<i class="dot"></i><i class="dot"></i><i class="dot"></i>', node.w);
  node.l = css(el("div", "pane", null, node.w), { left: 0 }); node.cc = el("div", "cc", null, node.l); node.r = el("div", "pane right", null, node.w); node.sp = el("div", "split", null, node.w); node.tm = term(css(el("div", "abs", null, node.r), { left: "26px", top: 0 }), S);
}
scene("name", 0, INTRO + 0.5, function (r) {
  css(el("div", "fill", null, r), PAPER); this.g = css(el("div", "abs logo", LOGO, r), { width: "180px", height: "180px", top: "320px" }); this.m = css(el("div", "wordmark", "Cowait", r), { top: "314px" }); this.s = css(el("div", "meta", L("A panel that sits next to Claude Code", "放在 Claude Code 旁边的终端面板"), r), { top: "580px", fontSize: "52px", color: "#43505d" });
}, function (t) { const x = (SW - 214 - this.m.offsetWidth) / 2; this.g.style.left = x + "px"; this.m.style.left = x + 214 + "px"; fadeUp(this.s, t, 0.3); });
// both sides at work, then the line that says it is done
scene("intro", INTRO, WAIT + 0.5, function (r) {
  css(el("div", "fill", null, r), { background: "radial-gradient(90% 110% at 76% 34%, #fff3d3 0%, #fbeecb 34%, #f3ead6 70%, #ece8de 100%)" }); window2(r, this); css(this.l, { width: LEFT + "px" }); css(this.sp, { left: LEFT + "px", opacity: 1 }); css(this.r, { left: LEFT + 3 + "px", width: WIN.w - LEFT + "px" }); this.ring = el("div", "ring", null, this.cam); el("div", "foot", null, r);
}, function (t) {
  const over = t >= TOLD, ms = clamp((t - INTRO) / (TOLD - INTRO)); this.cc.innerHTML = claudeHtml(over ? DONE + 0.2 : PROMPT + lerp(3.7, 9.9, ms), lerp(3.7, 9.9, ms)); const o = this.cc.offsetHeight - (WIN.h - 50); this.cc.style.transform = o > 0 ? `translateY(${-o}px)` : "none";
  this.tm.set(over ? clipAt("done", PANEL.clips.done.marks.done + 1200) : clipAt("start", lerp(PANEL.clips.start.marks.shift + 500, PANEL.clips.start.marks.line2 + 1500, ms))); const c = camAt([[INTRO, ...full], [TOLD - 0.2, ...full], [TOLD + 1.3, ...near(1.14)]], t); aim(this.cam, c); show(this.l, 1 - 0.9 * clamp((c[2] - 1.02) / 0.1)); css(this.ring, { left: col(0) - 2 + "px", top: row(3) + 8 + "px", width: 65 * 9 * S + 6 + "px", height: 4 * 20 * S - 14 + "px" }); show(this.ring, prog(t, TOLD + 0.5, 0.6));
});

// ================================================================ 2. a wait without it, and with it
scene("desk", WAIT, CARD + 0.5, function (r) {
  this.lamp = el("div", "fill", null, r); this.lamp.style.background = "radial-gradient(90% 110% at 76% 34%, #fff3d3 0%, #fbeecb 34%, #f3ead6 70%, #ece8de 100%)";
  window2(r, this);
  this.ago = el("div", "ago", L("done 19 minutes ago", "19 分钟前就干完了"), this.cam); this.ring = el("div", "ring", null, this.cam);
  this.bell = el("div", "bell", BELL, r); this.marks = [0, 1].map(() => el("div", "ring", null, this.cam));
  this.foot = el("div", "foot", null, r); this.dim = el("div", "fill", null, r); this.dim.style.background = "#0e1620";
  this.ph = el("div", "phone", '<div class="screen"><div class="status"></div><div class="feed"></div></div>', r); this.feed = this.ph.querySelector(".feed"); this.feed.innerHTML = Array.from({ length: 40 }, (_, i) => { const [e, c] = FEED[(i * 7) % 10]; return `<div class="post"><div class="pic" style="background:${c}">${e}</div><b style="width:${58 + (i * 17) % 30}%"></b><u></u></div>`; }).join("");
  this.st = this.ph.querySelector(".status");
  this.keys = [["Enter", CHOOSE], ["Enter", LOOK], ["x", X], ["Esc", BACK]].map(([s, at]) => ({ n: el("div", "key", s, r), at }));
}, function (t) {
  const k = prog(t, SPLIT, 1.0, ease), lw = lerp(WIN.w, LEFT, k); css(this.l, { width: lw + "px" }); css(this.sp, { left: lw + "px", opacity: k > 0 ? 1 : 0 }); css(this.r, { left: lw + 3 + "px", width: WIN.w - LEFT + "px" });
  this.cc.innerHTML = claudeHtml(t); const over = this.cc.offsetHeight - (WIN.h - 50); this.cc.style.transform = over > 0 ? `translateY(${-over}px)` : "none";
  this.tm.set(rowsAt(Math.max(t, SPLIT)));
  show(this.lamp, prog(t, CHOOSE - 0.1, 1.2, ease)); show(this.foot, 1);
  const cam = camAt([[WAIT, 660, 300, 1.3], [ASK1 + 0.8, 660, 320, 1.28], [PHONE + 0.5, 900, 440, 1.04], [LOOKUP + 0.3, 900, 440, 1.02], [LATE + 0.9, 560, 640, 1.42], [SPLIT - 0.05, 560, 640, 1.43], [SPLIT + 1.1, ...full], [SHIP, ...full], [SHIP + 1.3, ...near(1.44)], [CALM - 0.2, ...near(1.5)], [CALM + 0.7, ...near(1.32)], [DONE + 0.7, ...near(1.32)], [DONE + 1.8, ...near(1.58)], [LOOK - 0.4, ...near(1.6)], [LOOK + 0.7, ...near(1.34)], [X - 0.9, ...near(1.34)], [X, ...low(1.34)], [GONE + 0.5, ...low(1.34)], [BACK - 0.2, ...near(1.25)], [BACK + 0.9, ...near(1.34)], [CARD + 0.5, ...near(1.38)]], t); aim(this.cam, cam); show(this.l, t > SPLIT + 1 ? 1 - 0.9 * clamp((cam[2] - 1.05) / 0.2) : 1);
  const q = t > SPLIT + 0.6 ? clamp((cam[2] - 1.02) / 0.1) : 0; this.l.style.filter = q ? `blur(${7 * q}px)` : "none"; this.l.style.opacity = 1 - 0.6 * q;  // Claude's side steps back while the panel is looked at
  // the phone comes up, twenty minutes go by on it, and it goes down again
  const up = prog(t, PHONE, 0.9, ease), down = prog(t, LOOKUP, 0.7, ease), x = lerp(2000, 1180, up) + down * 820; css(this.ph, { left: x + "px", top: "40px", transformOrigin: "0 0", transform: `rotate(${lerp(9, 3, up) + down * 6}deg) scale(.84)`, display: x > 1980 ? "none" : "block" }); show(this.dim, 0.34 * up * (1 - down)); this.w.style.filter = up > 0 && down < 1 ? `blur(${4 * up * (1 - down)}px)` : "none";
  const u = clamp((t - PHONE - 0.3) / (LOOKUP - PHONE - 0.3)), min = Math.floor(20 * Math.pow(u, 1.7)); this.st.textContent = `14:${String(2 + min).padStart(2, "0")}`; this.feed.style.transform = `translateY(${-(Math.pow(u, 1.6) * 9800 + Math.sin(u * 46) * 60)}px)`;
  // what it says when one looks up
  const took = this.cc.querySelector(".took"); if (took) { const g = document.createRange(); g.selectNodeContents(took); const w = g.getBoundingClientRect().width / cam[2]; css(this.ago, { left: WIN.x + took.offsetLeft + w + 30 + "px", top: WIN.y + 50 + took.offsetTop - Math.max(0, over) - 13 + "px" }); } pop(this.ago, t, LATE + 0.1); if (t > SPLIT) show(this.ago, 1 - prog(t, SPLIT, 0.15));
  // the bell, and the one line
  const b = t - DONE; css(this.bell, { left: "1662px", top: "96px", display: b > -0.15 && b < 2.2 ? "block" : "none", opacity: Math.min(clamp((b + 0.15) / 0.4), clamp((2.2 - b) / 0.5)), transform: `rotate(${b > 0 ? 9 * Math.sin(b * 11) * Math.exp(-b * 1.6) : 0}deg)` });
  css(this.ring, { left: col(0) - 2 + "px", top: row(3) + 8 + "px", width: 65 * 9 * S + 6 + "px", height: 4 * 20 * S - 14 + "px" }); show(this.ring, window_(t, DONE + 1.3, LOOK, 0.6, 0.3));
  // taken back: the file is crossed out above, and the panel says so below
  this.marks.forEach((m, i) => { const f = t > GONE + 0.1 && t < BACK ? find(rowsAt(t), [/✗ pool\.ts/, /✗ (Undone.*back|已.*放.*去.?)/][i]) : null; if (!f) return show(m, 0); css(m, { left: col(f[1]) - 9 + "px", top: row(f[0]) - 3 + "px", width: f[2] * 9 * S + 18 + "px", height: 20 * S + 6 + "px" }); show(m, window_(t, GONE + 0.2 + i * 0.4, BACK, 0.4, 0.3)); });
  for (const { n, at } of this.keys) { const a = window_(t, at - 0.7, at + 1.0, 0.4, 0.4), d = kick(t, [at], 0.3); css(n, { right: "150px", bottom: "190px" }); show(n, a); n.style.transform = `translateY(${d * 12}px) scale(1)`; n.style.boxShadow = d > 0.2 ? "0 0 0 3px #c9d2da, 0 2px 0 #c9d2da, 0 20px 40px -10px rgba(24,33,44,.4)" : ""; }
});

// ================================================================ 3. where to get it
scene("card", CARD, FIN, function (r) {
  css(el("div", "fill", null, r), PAPER); this.g = css(el("div", "abs logo", LOGO, r), { width: "150px", height: "150px", top: "130px" }); this.m = css(el("div", "wordmark", "Cowait", r), { top: "104px", transform: "scale(.84)", transformOrigin: "0 50%" });
  this.n = css(el("div", "names", ["Claude Code", "Codex", "Gemini CLI", "Qwen Code", "Antigravity"].map(s => `<span>${s}</span>`).join(""), r), { top: "380px" }); this.f = css(el("div", "meta", L("Free and open source: <b>github.com/JaspinXu/Cowait</b>", "免费，开源：<b>github.com/JaspinXu/Cowait</b>"), r), { top: "524px", fontSize: "42px" });
  this.c = css(el("div", "cmd", "<b>$</b> npx cowait-cli demo", r), { top: "650px" }); this.a = css(el("div", "meta", L("AI-generated narration", "旁白由 AI 生成"), r), { top: "850px", fontSize: "28px", color: "#8a949e" });
}, function (t) {
  const x = (SW - 184 - this.m.offsetWidth * 0.84) / 2; this.g.style.left = x + "px"; this.m.style.left = x + 178 + "px"; [...this.n.children].forEach((n, i) => fadeUp(n, t, A("c8", 0) + 0.3 + i * 0.25)); fadeUp(this.f, t, A("c8", 1)); this.c.style.left = (SW - this.c.offsetWidth) / 2 + "px"; fadeUp(this.c, t, A("c8", 2)); show(this.a, prog(t, A("c8", 2) + 0.6, 0.6));
});

// ================================================================ the narration, written along the lower edge
scene("caps", 0, FIN, function (r) {
  this.list = Object.keys(T).flatMap(k => V[k].caps.map(([s], i) => ({ s, a: A(k, i), b: B(k, i) }))); this.list.forEach((c, i) => { const n = this.list[i + 1]; c.end = Math.min(c.b + 0.6, n ? n.a - 0.06 : 999); }); this.n = el("div", "cap", null, r); this.now = null;
}, function (t) { const c = this.list.find(c => t >= c.a - 0.05 && t < c.end); if (c !== this.now) { this.now = c; this.n.innerHTML = c ? `<span>${c.s}</span>` : ""; } if (c) this.n.style.opacity = Math.min(prog(t, c.a - 0.05, 0.25), 1 - prog(t, c.end - 0.15, 0.15)); });

const LOOP = 40.424;
runFilm({ end: FIN, fadeIds: new Set(["intro", "desk", "card"]), load: async () => { PANEL = await (await fetch(ZH ? "panel.zh.json" : "panel.json")).json(); }, timeline: () => ({
  comment: "AI-generated narration / 旁白由 AI 生成",
  marks: { INTRO, TOLD, WAIT, ASK1, PHONE, LOOKUP, LATE, SPLIT, CHOOSE, PROMPT, SHIP, DUN, PUZ, CALM, DONE, LOOK, FILE, X, GONE, BACK, NEXT, CARD, FIN },
  voices: Object.keys(T).map(k => ({ file: `voice/${ZH ? "zh" : "en"}/${k}.mp3`, at: +T[k].toFixed(3), rms_db: -15, af: "acompressor=threshold=-24dB:ratio=2.5:attack=6:release=140" })),
  music: Array.from({ length: Math.ceil(FIN / LOOP) }, (_, i) => ({ file: "chill-lofi-melody.mp3", at: i * LOOP, from: 0, len: Math.min(LOOP, FIN - i * LOOP), gain: 0.34, fadeIn: i ? 0.01 : 1.5, fadeOut: (i + 1) * LOOP >= FIN ? 3 : 0.01 })),
  duck: [{ from: T.c1, to: END_("c8"), db: -5, ramp: 1 }], chimes: [DONE],
}) });
