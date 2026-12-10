// Cowait for Claude Code: the promo film (1920×1080, 30 fps, 1:16). The panel on screen is the real one: promo/capture.mjs
// drives src/ui/App through scripted Claude turns and stores what it drew (panel.json). Claude Code's side is rebuilt.
// Every cut sits on a bar of the music ("Funky Friday Night", 135 BPM, bar 0 at 0.0633 s in the track).

// ---------------------------------------------------------------- music grid
const BAR = 1.77792, TRACK0 = 0.0633;
const bar = n => n * BAR;
const CUT = { hook: 0, title: bar(6), split: bar(8), review: bar(12), note: bar(17), honest: bar(23), play: bar(26), daily: bar(34), end: bar(38) };
const END = bar(43);

// ---------------------------------------------------------------- narration (Kokoro-82M af_heart; promo/voice)
// [file, film time]; the words are in promo/README.md.
const NARR = [
  ["w01", 0.8], ["w02", 4.3], ["w03", 11.2], ["w04", 14.8], ["w05", 21.8], ["w07", 30.7], ["w06", 37.4],
  ["w08", 41.3], ["w09", 46.8], ["w10", 53.4], ["w11", 61.0], ["w12", 68.3],
];
const NDUR = { w01: 2.16, w02: 3.20, w03: 1.91, w04: 4.16, w05: 4.33, w06: 1.58, w07: 5.57, w08: 3.96, w09: 6.03, w10: 4.67, w11: 4.41, w12: 4.68 };

// ---------------------------------------------------------------- the turn (Claude Code ⇄ the panel)
const PROMPT = "Validate the order input and make payment retries safe";
const NOTE_AT = { n: 30.8, from: 31.0, to: 33.6, enter: 34.0, relay: 34.8 };
const T = { slash: 16.9, slashEnter: 17.6, split: 17.85, splitD: 0.75, typeFrom: 18.9, typeTo: 20.1, prompt: 20.3, approve: 38.5 };
const EDITS = [22.3, 23.0, 24.0];
// film time → the turn clip, by the marks capture.mjs left in it
const TURN_KEYS = [[T.split + 0.2, 0], [T.prompt, "prompt"], [EDITS[0], "edit1"], [EDITS[1], "edit2"], [EDITS[2], "edit3"], [NOTE_AT.n, "n"],
  [NOTE_AT.from, "typeFrom"], [NOTE_AT.to, "typeTo"], [NOTE_AT.enter, "enter"], [NOTE_AT.relay, "relay"], [T.approve, "approve"], [T.approve + 3, "+1200"]];
// Claude Code's transcript: [film time, kind, text, result]
const CC = [
  [T.prompt, "you", PROMPT],
  [21.5, "tool", "Read(src/routes/orders.ts)", "Read 42 lines"],
  [EDITS[0], "tool", "Update(src/routes/orders.ts)", '<span class="add">+7</span> <span class="del">−2</span>'],
  [EDITS[1], "tool", "Update(src/routes/orders.ts)", '<span class="add">+1</span>'],
  [EDITS[2], "tool", "Update(src/services/payment.ts)", '<span class="add">+5</span> <span class="del">−1</span>'],
  [NOTE_AT.relay - 0.25, "tool", "Bash(npm test)", "24 passed"],
  [NOTE_AT.relay, "hook", "Note from you, via Cowait: returning 201 breaks the frontend, keep 200"],
  [36.0, "say", "Good catch. Keeping 200 so the frontend still works."],
  [37.0, "tool", "Update(src/routes/orders.ts)", '<span class="add">+1</span> <span class="del">−1</span>'],
];

// ---------------------------------------------------------------- the panel footage
let PANEL;
const clipStarts = {};
function clipAt(name, ms) {
  const c = PANEL.clips[name];
  if (!clipStarts[name]) { let a = 0; clipStarts[name] = c.frames.map(f => (a += f.ms) - f.ms); }
  const st = clipStarts[name];
  let lo = 0, hi = st.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (st[mid] <= ms) lo = mid; else hi = mid - 1; }
  return c.frames[lo].rows;
}
const markMs = (name, m) => (typeof m === "number" ? m : m.startsWith("+") ? PANEL.clips[name].marks.approve + Number(m.slice(1)) : PANEL.clips[name].marks[m]);
// film time → clip time, linear between keyframes [film time, clip ms]
function between(k, t) {
  if (t <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i++) if (t <= k[i][0]) return lerp(k[i - 1][1], k[i][1], (t - k[i - 1][0]) / (k[i][0] - k[i - 1][0]));
  return k[k.length - 1][1];
}
const turnAt = t => clipAt("turn", between(TURN_KEYS.map(([ft, m]) => [ft, markMs("turn", m)]), t));
const rowText = i => PANEL.table[i].replace(/<i[^>]*><\/i>/g, " ").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const rowBlank = i => !rowText(i).trim() && !/background:|class="[^"]*\b(h|v|tl|tr|bl|br|blk|shd|lh|ut|lb)\b/.test(PANEL.table[i]);
// A screen with its runs of empty rows cut to one: the panel as it would look in a shorter terminal.
function squeeze(rows) {
  const out = [];
  for (const r of rows) if (!(rowBlank(r) && out.length && rowBlank(out[out.length - 1]))) out.push(r);
  while (out.length && rowBlank(out[out.length - 1])) out.pop();
  return out;
}
// A terminal drawing rows (indexes into PANEL.table).
function term(parent, scale) {
  const n = css(el("div", "term", null, parent), { transform: `scale(${scale})` });
  let key = "";
  return {
    n,
    set(rows) {
      const k = rows.join(",");
      if (k !== key) { key = k; n.innerHTML = rows.map(i => PANEL.table[i]).join(""); }
    },
  };
}
const LOGO = '<svg viewBox="0 0 32 32"><rect x="2" y="5" width="17" height="22" rx="3" fill="none" stroke="#18212C" stroke-width="2.5"/><rect x="21" y="5" width="9" height="22" rx="2.5" fill="#0B7A83"/></svg>';
function winBar(v, ...tabs) {
  const b = el("div", "tbar", null, v);
  ["#ff5f57", "#febc2e", "#28c840"].forEach(c => css(el("div", "dot", null, b), { background: c }));
  return tabs.map(x => el("div", "tab", x, b));
}
// A window holding the panel: a title bar, then the terminal at the scale that fills its width.
function panelWin(root, x, y, w, h) {
  const v = css(el("div", "view", null, root), { left: x + "px", top: y + "px", width: w + "px", height: h + "px" });
  v.dataset.noaudit = "";
  winBar(v, "cowait");
  const s = (w - 48) / (PANEL.cols * 9);
  const tm = term(css(el("div", "abs", null, v), { left: "24px", top: "70px" }), s);
  return { v, tm, s, x0: x + 24, rowY: i => y + 70 + i * 20 * s, col: c => x + 24 + c * 9 * s };
}
const panelH = (w, rows) => Math.ceil(70 + rows * 20 * ((w - 48) / (PANEL.cols * 9)) + 26);
// A ring round rows [i, i + n) of a panel window, columns [c0, c1).
function ringRows(ring, pw, i, n, k, c0 = 0, c1 = PANEL.cols) {
  if (i < 0) return show(ring, 0);
  css(ring, { left: pw.col(c0) - 8 + "px", top: pw.rowY(i) - 2 + "px", width: pw.col(c1) - pw.col(c0) + 16 + "px", height: 20 * pw.s * n + 4 + "px" });
  show(ring, k);
}

// ---------------------------------------------------------------- Claude Code, rebuilt
const WELCOME = '<div class="ccw"><div><span class="o">✻</span> Welcome to <b>Claude Code</b>!</div><div class="dim">/help for help, /status for your current setup</div><div class="dim">cwd: ~/shop-api</div></div>';
function ccLines(t, { from = 0 } = {}) {
  return CC.filter(([at], i) => at <= t && i >= from).map(([at, kind, text, res]) => {
    const k = prog(t, at, 0.25);
    const style = `opacity:${k};transform:translateY(${(1 - k) * 10}px)`;
    if (kind === "you") return `<div class="you" style="${style}">&gt; ${esc(text)}</div>`;
    if (kind === "tool") return `<div style="${style}"><div class="ln tool"><b>●</b> <span class="nm">${esc(text.split("(")[0])}</span>(${esc(text.split("(")[1])}</div><div class="ln res">  ⎿ ${res}</div></div>`;
    if (kind === "hook") return `<div class="hook" style="${style}">⎿ ${esc(text)}</div>`;
    return `<div class="say" style="${style}"><b>●</b> ${esc(text)}</div>`;
  }).join("");
}
const SPIN = ["✻", "✶", "✳", "✢", "·", "✢", "✳", "✶"];
const spinner = (t, secs) => `<div class="ln spin">${SPIN[Math.floor(t * 8) % SPIN.length]} Working… <span>(${secs} · esc to interrupt)</span></div>`;
const ccInput = (html, below = '<div class="cchint">? for shortcuts</div>') => `<div class="ccbox">${html}</div>${below}`;
// Claude Code's screen: the parts top to bottom, scrolled to the end once they overflow, as a terminal does.
function ccScreen(pane, inner, parts) {
  inner.innerHTML = parts.join("");
  const over = inner.offsetHeight - pane.clientHeight;
  inner.style.transform = over > 0 ? `translateY(${-over}px)` : "none";
}
function ccWin(root, x, y, w, h, font) {
  const v = css(el("div", "view", null, root), { left: x + "px", top: y + "px", width: w + "px", height: h + "px" });
  v.dataset.noaudit = "";
  winBar(v, "claude — shop-api");
  const pane = css(el("div", "pane", null, v), { left: 0, right: 0 });
  const inner = css(el("div", "cc", null, pane), { position: "absolute", left: 0, right: 0, top: 0, fontSize: font + "px", lineHeight: Math.round(font * 1.5) + "px" });
  return { v, pane, inner };
}

// ---------------------------------------------------------------- layout helpers
// A two-line headline in the left column.
function leftHead(root, lines, { left = 100, top = 300, size = 92, gap = 1.1 } = {}) {
  const a = words(root, lines[0], { size, left, top });
  const b = words(root, lines[1], { size, left, top: top + size * gap });
  return { at(t, t0, out = null) { rise(a.ws, t, t0, { out }); rise(b.ws, t, t0 + 0.12 + 0.07 * a.ws.length, { out }); } };
}
function centerHead(root, text, { top = 70, size = 76 } = {}) {
  const a = words(root, text, { size, top, center: true });
  return { at(t, t0, out = null) { rise(a.ws, t, t0, { out }); } };
}
const scenePaper = (root, washes = [["#7dd3c0", 760, 1250, -260, .2], ["#93c5fd", 700, -260, 620, .18]]) => paper(root, "#F6F8FA", "rgba(24,33,44,.10)", washes);
const FIELD = [["#7dd3c0", 940, -280, -320, .6], ["#93c5fd", 860, 1280, 500, .55], ["#c4b5fd", 700, 1240, -360, .4], ["#fde68a", 620, -200, 620, .38]];
// The logo and wordmark centred as one group, the subtitle under the wordmark.
function centerLogo(o) {
  const gx = (1920 - (190 + 34 + o.wm.offsetWidth)) / 2;
  o.logo.style.left = gx + "px";
  o.wm.style.left = gx + 224 + "px";
  o.sub.style.left = gx + 236 + "px";
}
function logoBlock(root, o, top) {
  o.logo = css(el("div", "abs logo", LOGO, root), { top: top + 28 + "px", width: "190px", height: "190px" });
  o.wm = css(el("div", "wordmark", "Cowait", root), { top: top + "px" });
  o.sub = css(el("div", "sub", "for Claude Code", root), { top: top + 206 + "px" });
}

// ================================================================ scenes

// 1. Hook: Claude Code at work, the spinner's clock racing, the changes going by unread.
const HOOK_FILES = ["src/checkout/cart.ts", "src/checkout/total.ts", "src/payments/stripe.ts", "src/checkout/coupon.ts", "tests/cart.test.ts",
  "src/checkout/tax.ts", "src/api/routes.ts", "tests/total.test.ts", "src/checkout/cart.ts", "src/lib/money.ts", "tests/coupon.test.ts", "src/checkout/address.ts",
  "src/api/errors.ts", "tests/tax.test.ts", "src/checkout/ship.ts", "src/lib/retry.ts", "tests/ship.test.ts", "src/checkout/cart.ts", "src/api/routes.ts",
  "src/checkout/total.ts", "tests/cart.test.ts", "src/payments/stripe.ts", "src/lib/money.ts", "src/checkout/coupon.ts", "tests/routes.test.ts", "src/api/routes.ts"];
const HOOK_DIFF = ["const total = items.reduce((a, i) => a + i.price, 0);", "if (!coupon.valid) throw new CouponError(coupon.code);", "return round(subtotal * (1 + rate), 2);",
  "await stripe.paymentIntents.create({ amount, currency });", "expect(total([])).toBe(0);", "router.post('/checkout', validate(Checkout), handler);"];
scene("hook", CUT.hook, CUT.title, function (root) {
  this.bg = scenePaper(root);
  this.h1 = leftHead(root, ["Half of Claude Code", "is *waiting.*"], { top: 380, size: 76 });
  this.h2 = leftHead(root, ["The code it writes", "goes by *unread.*"], { top: 380, size: 76 });
  this.w = ccWin(root, 980, 110, 860, 860, 23);
  const r = rand(7);
  this.items = HOOK_FILES.map((f, i) => {
    const d = HOOK_DIFF[Math.floor(r() * HOOK_DIFF.length)], add = r() > 0.3;
    return { at: -2.6 + i * 0.4, html: `<div class="ln tool"><b>●</b> <span class="nm">Update</span>(${f})</div><div class="ln ${add ? "add" : "del"}">    ${add ? "+" : "−"} ${esc(d)}</div>` };
  });
}, function (t) {
  this.bg(t);
  this.h1.at(t, 0.5, 3.9);
  this.h2.at(t, 4.2);
  // the spinner's clock races: ten seconds of film are about two and a half minutes of waiting
  const fake = 72 + t * 15;
  const shown = this.items.filter(x => x.at <= t).slice(-12);
  ccScreen(this.w.pane, this.w.inner, [`<div class="you">&gt; Refactor checkout and cover every edge case with tests</div>`, ...shown.map(x => x.html),
    spinner(t, `${Math.floor(fake / 60)}m ${String(Math.floor(fake % 60)).padStart(2, "0")}s`), ccInput("")]);
});

// 2. Title: the logo on the pastel field, "Turn the wait into review."
scene("title", CUT.title, CUT.split, function (root) {
  this.bg = aurora(root, "#F6F9FA", FIELD);
  logoBlock(root, this, 272);
  this.line = words(root, "Turn the wait into *review.*", { size: 82, top: 660, center: true });
}, function (t) {
  const s = t - CUT.title;
  this.bg(t);
  centerLogo(this);
  pop(this.logo, s, 0.1, { from: 0.4 });
  fadeUp(this.wm, s, 0.25, { dy: 30 });
  fadeUp(this.sub, s, 0.45, { dy: 20 });
  rise(this.line.ws, s, 0.75);
});

// 3. Split: close on Claude Code's input, "/cowait", and the panel opens beside it as the view pulls back; the prompt goes in.
const SPL = { x: 80, y: 190, w: 1760, h: 834, cc: 1000 };
scene("split", CUT.split, CUT.review, function (root) {
  this.bg = scenePaper(root);
  this.head = centerHead(root, "Cowait sits *right next to Claude.*", { top: 82, size: 70 });
  const v = css(el("div", "view", null, root), { left: SPL.x + "px", top: SPL.y + "px", width: SPL.w + "px", height: SPL.h + "px" });
  v.dataset.noaudit = "";
  [, this.ptab] = winBar(v, "claude — shop-api", "cowait");
  this.cam = css(el("div", "cam", null, v), { width: SPL.w + "px", height: SPL.h + "px", transformOrigin: "0 52px" });
  this.ccp = css(el("div", "pane", null, this.cam), { left: 0 });
  this.cc = css(el("div", "cc", null, this.ccp), { position: "absolute", left: 0, right: 0, top: 0 });
  this.div = el("div", "split", null, this.cam);
  this.pp = css(el("div", "pane", null, this.cam), { width: SPL.w - SPL.cc - 2 + "px" });
  const s = (SPL.w - SPL.cc - 2 - 40) / (PANEL.cols * 9);
  this.tm = term(css(el("div", "abs", null, this.pp), { left: "20px", top: "22px" }), s);
}, function (t) {
  this.bg(t);
  this.head.at(t, CUT.split + 0.3);
  const k = prog(t, T.split, T.splitD, ease);
  const z = lerp(lerp(1.9, 2.0, clamp((t - CUT.split) / (T.split - CUT.split))), 1, prog(t, T.split - 0.05, 0.9, ease));
  this.cam.style.transform = `scale(${z})`;
  const ccw = lerp(SPL.w, SPL.cc, k);
  css(this.ccp, { width: ccw + "px" });
  css(this.div, { left: ccw + "px", opacity: k });
  css(this.pp, { left: ccw + 2 + "px" });
  this.ptab.style.opacity = k;
  this.tm.set(turnAt(t));
  let input;
  if (t < T.slash) input = ccInput('<span class="ph">Try "fix the failing test"</span>');
  else if (t < T.slashEnter) input = ccInput(esc(typed("/cowait", t, T.slash, 0.5)), '<div class="ccsug"><b>/cowait</b>  Open the Cowait panel in a split beside Claude Code</div>');
  else if (t >= T.typeFrom && t < T.prompt) input = ccInput(esc(typed(PROMPT, t, T.typeFrom, T.typeTo - T.typeFrom)));
  else input = ccInput("");
  ccScreen(this.ccp, this.cc, [WELCOME, ccLines(t), t >= T.prompt ? spinner(t, `${Math.floor(t - T.prompt)}s`) : "", input]);
});

// 4. Review by turn and 5. a note to Claude: the panel large on the right, Claude Code's transcript on the left.
const RV = { x: 800, y: 56, w: 1040, h: 968 };
function reviewScene(id, a, b, heads) {
  scene(id, a, b, function (root) {
    this.bg = scenePaper(root);
    this.heads = heads.map(([lines, at, out]) => ({ h: leftHead(root, lines, { top: 96, size: 72 }), at, out }));
    this.pw = panelWin(root, RV.x, RV.y, RV.w, RV.h);
    this.w = ccWin(root, 100, 410, 650, 614, 19);
    this.rings = [0, 1, 2].map(() => el("div", "ring", null, root));
  }, function (t) {
    this.bg(t);
    for (const h of this.heads) h.h.at(t, h.at, h.out);
    const rows = turnAt(t);
    this.pw.tm.set(rows);
    ccScreen(this.w.pane, this.w.inner, [ccLines(t), spinner(t, `${Math.floor(t - T.prompt)}s`), ccInput("")]);
    const find = re => rows.findIndex(i => re.test(rowText(i)));
    // the turn's title as it arrives; the note being typed, then its toasts; the note arriving in Claude Code
    ringRows(this.rings[0], this.pw, find(/^Validate the order input/), 1, window_(t, 24.3, 27.6, 0.25, 0.3));
    ringRows(this.rings[1], this.pw, find(/Tell Claude|Noted|Claude got your note|Turn approved/), 1, window_(t, NOTE_AT.n + 0.1, 41, 0.25, 0.3));
    const hook = this.w.inner.querySelector(".hook");
    if (hook && t >= NOTE_AT.relay) {
      const r = hook.getBoundingClientRect();
      css(this.rings[2], { left: r.left - 8 + "px", top: r.top - 3 + "px", width: r.width + 16 + "px", height: r.height + 6 + "px" });
      show(this.rings[2], window_(t, NOTE_AT.relay + 0.1, 37.0, 0.25, 0.3));
    } else show(this.rings[2], 0);
  });
}
reviewScene("review", CUT.review, CUT.note, [[["Every turn,", "every *changed file.*"], CUT.review + 0.3, CUT.note - 0.5]]);
reviewScene("note", CUT.note, CUT.honest, [[["Steer Claude", "*without stopping it.*"], CUT.note + 0.2, 36.9], [["Approve the rest", "with *one key.*"], 37.2, null]]);

// 6. Only what you read counts: the same approval after 0.2 s and after 1.9 s (the clips' real dwell times).
scene("honest", CUT.honest, CUT.play, function (root) {
  this.bg = scenePaper(root);
  this.head = centerHead(root, "Only what you *read* counts.", { top: 80, size: 84 });
  const mk = (x, clip, label, cls, big) => {
    const tag = css(el("div", `tag ${cls}`, label, root), { left: x + "px", top: "256px" });
    const c = css(el("div", "card", null, root), { left: x + "px", top: "334px", width: "790px", height: "470px" });
    c.dataset.noaudit = "";
    const s = (790 - 48) / (PANEL.cols * 9);
    const tm = term(css(el("div", "abs", null, c), { left: "24px", top: "26px" }), s);
    const res = css(el("div", "big", big, root), { left: x + "px", top: "818px", fontSize: "96px" });
    if (cls === "grey") res.style.color = "#8c959f";
    const ring = el("div", "ring", null, root);
    return { tag, c, tm, res, clip, ring, pw: { s, col: k => x + 24 + k * 9 * s, rowY: i => 334 + 26 + i * 20 * s } };
  };
  this.a = mk(130, "glance", "Approved after 0.2 s", "grey", "no ⚡");
  this.b = mk(1000, "read", "Approved after 1.9 s", "teal", "+1 ⚡");
}, function (t) {
  const s = t - CUT.honest;
  this.bg(t);
  this.head.at(t, CUT.honest + 0.25);
  for (const [o, at] of [[this.a, 0.6], [this.b, 2.2]]) {
    fadeUp(o.tag, s, at);
    fadeUp(o.c, s, at + 0.1, { dy: 30 });
    const c = PANEL.clips[o.clip];
    // the card as shown, then the frame just after y
    const after = s >= at + 1.0;
    const rows = clipAt(o.clip, after ? c.marks.y + 400 : Math.min(c.marks.shown + 300, c.marks.y - 30));
    const toast = rows.findIndex(i => /approved|\+1⚡/.test(rowText(i)));
    const pick = rows.slice(0, 17);
    if (toast > 16) pick[16] = rows[toast];
    o.tm.set(pick);
    pop(o.res, s, at + 1.15, { from: 0.5 });
    // the energy counter in the header: unchanged after the glance, one up after the read
    ringRows(o.ring, o.pw, 0, 1, after ? window_(s, at + 1.05, 9, 0.25, 0.3) : 0, 56, 69);
  }
});

// 7. Play: Friday Ship (the real game, its pixel portraits), then a daily puzzle, a typing sprint, flashcards.
const GAMES = [["Friday Ship", CUT.play], ["Stack Puzzle", 53.3], ["Code Sprint", 54.85], ["Flashcards", 56.05]];
const GAME_STILLS = [null, "puzzle", "sprint", "learn"];
const fridayMs = t => between([[CUT.play, PANEL.clips.friday.marks.list], [47.0, PANEL.clips.friday.marks.pitch], [48.6, PANEL.clips.friday.marks.shift],
  [53.3, PANEL.clips.friday.marks.shift + 4700]], t);
scene("play", CUT.play, CUT.daily, function (root) {
  this.bg = scenePaper(root, [["#c4b5fd", 760, 1250, -260, .22], ["#fde68a", 700, -260, 620, .22]]);
  this.head = leftHead(root, ["Spend it on games", "*built for waiting.*"], { top: 96, size: 72 });
  this.names = GAMES.map(([n], i) => css(el("div", "gname", n, root), { left: "100px", top: 470 + i * 112 + "px" }));
  // the window fits the tallest screen it shows, empty rows cut to one
  let n = Math.max(...GAME_STILLS.filter(Boolean).map(k => squeeze(PANEL.stills[k]).length));
  for (let x = CUT.play; x < GAMES[1][1]; x += 1 / 30) n = Math.max(n, squeeze(clipAt("friday", fridayMs(x))).length);
  const h = panelH(RV.w, n);
  this.pw = panelWin(root, RV.x, Math.max(56, (1080 - h) / 2), RV.w, h);
}, function (t) {
  this.bg(t);
  this.head.at(t, CUT.play + 0.25);
  const cur = GAMES.reduce((a, [, at], i) => (t >= at ? i : a), 0);
  this.names.forEach((n, i) => {
    const on = i === cur, k = prog(t, GAMES[i][1], 0.35, ease);
    fadeUp(n, t, CUT.play + 0.6 + i * 0.12);
    css(n, { fontSize: (on ? lerp(40, 64, k) : 40) + "px", color: on ? "var(--teal)" : "#8c959f" });
  });
  this.pw.tm.set(squeeze(cur === 0 ? clipAt("friday", fridayMs(t)) : PANEL.stills[GAME_STILLS[cur]]));
});

// 8. Every day: the Me tab, its streak, quests and the week's reading.
scene("daily", CUT.daily, CUT.end, function (root) {
  this.bg = scenePaper(root, [["#fdba74", 760, 1250, -260, .2], ["#7dd3c0", 700, -260, 620, .2]]);
  this.head = leftHead(root, ["A reason to come", "back *every day.*"], { top: 96, size: 72 });
  this.fact = css(el("div", "abs fact", "Earned by reviewing,<br>never by idling.", root), { left: "100px", top: "470px", fontSize: "44px" });
  this.rows = squeeze(PANEL.stills.me);
  const h = panelH(RV.w, this.rows.length);
  this.pw = panelWin(root, RV.x, (1080 - h) / 2, RV.w, h);
  this.rings = [0, 1, 2].map(() => el("div", "ring", null, root));
}, function (t) {
  this.bg(t);
  this.head.at(t, CUT.daily + 0.25);
  fadeUp(this.fact, t, 63.6);
  const rows = this.rows;
  this.pw.tm.set(rows);
  const find = re => rows.findIndex(i => re.test(rowText(i)));
  [[find(/day streak/), 1, 61.2, 1.4], [find(/^Today's quests/), 4, 62.3, 1.6], [find(/changes read/), 1, 63.9, 3.6]].forEach(([i, n, at, d], k) =>
    ringRows(this.rings[k], this.pw, i, n, window_(t, at, at + d, 0.25, 0.3)));
});

// 9. End card.
scene("end", CUT.end, END, function (root) {
  this.bg = aurora(root, "#F6F9FA", FIELD);
  logoBlock(root, this, 190);
  this.cmd = css(el("div", "cmd", '<span class="pr">$</span> npm install -g cowait-cli', root), { top: "574px" });
  this.meta = css(el("div", "meta", "<b>Free and open source</b> · github.com/JaspinXu/Cowait", root), { top: "748px" });
}, function (t) {
  const s = t - CUT.end;
  this.bg(t);
  centerLogo(this);
  for (const n of [this.cmd, this.meta]) n.style.left = (1920 - n.offsetWidth) / 2 + "px";
  pop(this.logo, s, 0.1, { from: 0.4 });
  fadeUp(this.wm, s, 0.25, { dy: 30 });
  fadeUp(this.sub, s, 0.45, { dy: 20 });
  fadeUp(this.cmd, s, 1.6, { dy: 30 });
  fadeUp(this.meta, s, 2.6, { dy: 20 });
});

// ================================================================ the film
runFilm({
  end: END,
  fadeIds: new Set(["title", "split", "review", "honest", "play", "daily", "end"]),
  load: async () => { PANEL = await (await fetch("panel.json")).json(); },
  timeline: () => {
    const r3 = x => +x.toFixed(3);
    const voices = NARR.map(([k, at]) => ({ file: `voice/${k}.wav`, at: r3(at), rms_db: -11.5, af: "deesser=i=0.5" }));
    const duck = NARR.map(([k, at]) => ({ from: r3(at - 0.1), to: r3(at + NDUR[k] - 0.15), db: -9 }));
    const keys = [];
    for (let x = T.slash; x < T.slash + 0.5; x += 0.08) keys.push(r3(x));
    for (let x = T.typeFrom; x < T.typeTo; x += 0.07) keys.push(r3(x));
    for (let x = NOTE_AT.from; x < NOTE_AT.to; x += 0.12) keys.push(r3(x));
    keys.push(T.slashEnter, T.prompt, NOTE_AT.n, NOTE_AT.enter, T.approve);
    return {
      music: [{ file: "funky-friday-night.mp3", at: 0, from: TRACK0, len: r3(END), fadeIn: 0.3, fadeOut: 0.05 }],
      ending: { finale: r3(END - 4.2), fin: r3(END - 1.9), end: r3(END), dip: 3 },
      voices, duck, keys,
      whooshes: [CUT.title, CUT.split, CUT.review, CUT.honest, CUT.play, CUT.daily, CUT.end].map(r3),
      pops: [...EDITS, 47.0, 53.3, 54.85, 56.05, CUT.honest + 1.75, CUT.honest + 3.35].map(r3),
      chimes: [NOTE_AT.relay, T.approve + 0.15].map(r3),
      sparkles: [r3(CUT.title + 0.15), r3(CUT.end + 0.15)],
    };
  },
});
