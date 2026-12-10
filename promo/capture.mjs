#!/usr/bin/env node
/**
 * Records the promo film's panel footage from the real panel (promo/capture.tsx) and writes
 * promo/film/panel.json: each clip's frames as terminal HTML (one <i> per cell, as
 * scripts/media/record.mjs draws them), how long each stayed up, and the clip's marks.
 *   node promo/capture.mjs [scratch dir] [--lang zh]   (default: data/.promo; English → panel.json, Chinese → panel.zh.json)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import stringWidth from 'string-width';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const li = args.indexOf('--lang');
const LANG = li >= 0 ? args.splice(li, 2)[1] : 'en';
process.env.COWAIT_PROMO_LANG = LANG;
const tmp = path.resolve(args[0] || path.join(root, 'data', '.promo'));
const COLS = 70;
const ROWS = 28;

// Ink's named colours re-tuned for white, as in scripts/media/record.mjs.
const PALETTE = {
  30: '#1f2328', 31: '#cf222e', 32: '#1a7f37', 33: '#9a6700', 34: '#0969da', 35: '#8250df', 36: '#0b7285', 37: '#6e7781',
  90: '#6e7781', 91: '#d1242f', 92: '#1a7f37', 93: '#9a6700', 94: '#0969da', 95: '#8250df', 96: '#0b7285', 97: '#1f2328',
};
const BG = '#ffffff';
const FG = '#1f2328';
const SHAPES = { '─': 'h', '│': 'v', '╭': 'tl', '╮': 'tr', '╰': 'bl', '╯': 'br', '█': 'blk', '░': 'shd', '▌': 'lh', '▀': 'ut', '▄': 'lb' };
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function parseAnsi(text) {
  const rows = [[]];
  let st = { fg: null, bg: null, bold: false, dim: false, inv: false };
  const put = (s) => {
    for (const { segment: g } of graphemes.segment(s)) {
      if (g === '\n') rows.push([]);
      else if (g !== '\r') rows.at(-1).push({ g, w: stringWidth(g), ...st });
    }
  };
  let last = 0;
  for (const m of text.matchAll(/\x1b\[([0-9;?]*)([A-Za-z])/g)) {
    put(text.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[2] !== 'm') continue;
    const ps = m[1] === '' ? [0] : m[1].split(';').map(Number);
    for (let k = 0; k < ps.length; k++) {
      const p = ps[k];
      if (p === 0) st = { fg: null, bg: null, bold: false, dim: false, inv: false };
      else if (p === 1) st = { ...st, bold: true };
      else if (p === 2) st = { ...st, dim: true };
      else if (p === 22) st = { ...st, bold: false, dim: false };
      else if (p === 7) st = { ...st, inv: true };
      else if (p === 27) st = { ...st, inv: false };
      else if ((p >= 30 && p <= 37) || (p >= 90 && p <= 97)) st = { ...st, fg: PALETTE[p] };
      else if (p === 39) st = { ...st, fg: null };
      else if ((p >= 40 && p <= 47) || (p >= 100 && p <= 107)) st = { ...st, bg: PALETTE[p - 10] };
      else if (p === 49) st = { ...st, bg: null };
      else if ((p === 38 || p === 48) && ps[k + 1] === 2) {
        const hex = '#' + ps.slice(k + 2, k + 5).map((n) => n.toString(16).padStart(2, '0')).join('');
        st = p === 38 ? { ...st, fg: hex } : { ...st, bg: hex };
        k += 4;
      } else if ((p === 38 || p === 48) && ps[k + 1] === 5) k += 2;
    }
  }
  put(text.slice(last));
  return rows;
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Rows are stored once: a frame is a list of indexes into ROW_TABLE (most rows repeat from frame to frame).
const ROW_TABLE = [];
const rowIndex = new Map();
function rowId(html) {
  if (!rowIndex.has(html)) {
    rowIndex.set(html, ROW_TABLE.length);
    ROW_TABLE.push(html);
  }
  return rowIndex.get(html);
}

function termRows(ansi) {
  const lines = parseAnsi(ansi).slice(0, ROWS);
  while (lines.length < ROWS) lines.push([]);
  return lines
    .map((cells) => {
      const html = cells
        .map((c) => {
          let fg = c.fg ?? FG;
          let bg = c.bg;
          if (c.inv) [fg, bg] = [BG, fg];
          const cls = [`w${c.w}`];
          if (c.bold) cls.push('b');
          if (c.dim) cls.push('d');
          const shape = SHAPES[c.g];
          if (shape) cls.push(shape);
          else if (c.w === 2) cls.push(/\p{Extended_Pictographic}/u.test(c.g) ? 'emo' : 'cjk');
          return `<i class="${cls.join(' ')}" style="color:${fg}${bg ? `;background:${bg}` : ''}">${shape || c.g === ' ' ? '' : esc(c.g)}</i>`;
        })
        .join('');
      return rowId(`<div class="r">${html}</div>`);
    });
}

fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });
delete process.env.NO_COLOR;
process.env.FORCE_COLOR = '3';
await build({
  entryPoints: [path.join(root, 'promo', 'capture.tsx')],
  outfile: path.join(tmp, 'capture.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  logLevel: 'warning',
  jsx: 'automatic',
  banner: { js: "import { createRequire as __r } from 'node:module'; const require = __r(import.meta.url);" },
  define: {
    'process.env.NODE_ENV': '"production"',
    __COWAIT_VERSION__: JSON.stringify(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version),
  },
  plugins: [
    {
      name: 'stub-devtools',
      setup(b) {
        b.onResolve({ filter: /^react-devtools-core$/ }, () => ({ path: 'react-devtools-core', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export default { initialize() {}, connectToDevTools() {} };' }));
      },
    },
  ],
});
const cap = await import(pathToFileURL(path.join(tmp, 'capture.mjs')).href);
const home = (name) => path.join(tmp, name);

const clip = (c) => ({ marks: c.marks, frames: c.frames.filter((f) => f.ms > 0).map((f) => ({ rows: termRows(f.ansi), ms: f.ms })) });
const out = { cols: COLS, rows: ROWS, table: ROW_TABLE, clips: {}, stills: {} };
out.clips.turn = clip(await cap.turn(home('turn'), COLS, ROWS));
console.log('turn', out.clips.turn.frames.length, 'frames', out.clips.turn.marks);
out.clips.glance = clip(await cap.glance(home('glance'), COLS, ROWS, 150));
out.clips.read = clip(await cap.glance(home('read'), COLS, ROWS, 1900));
out.clips.friday = clip(await cap.friday(home('friday'), COLS, ROWS));
console.log('friday', out.clips.friday.frames.length, 'frames', out.clips.friday.marks);
for (const name of ['fridayChoice', 'puzzle', 'sprint', 'learn', 'me']) {
  out.stills[name] = termRows(await cap[name](home(name), COLS, ROWS));
  console.log('still', name);
}
const target = path.join(root, 'promo', 'film', LANG === 'zh' ? 'panel.zh.json' : 'panel.json');
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, JSON.stringify(out));
// Plain-text dump of every frame and still, to check the shots without a browser.
const plain = (html) => html.replace(/<div class="r">/g, '\n').replace(/<i class="[^"]*\b(h|v|tl|tr|bl|br)\b[^"]*"[^>]*><\/i>/g, '·').replace(/<i[^>]*><\/i>/g, ' ').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const dump = [];
const html = (rows) => rows.map((i) => ROW_TABLE[i]).join('');
for (const [k, c] of Object.entries(out.clips)) for (const [i, f] of c.frames.entries()) dump.push(`=== ${k} #${i} ${f.ms}ms${plain(html(f.rows))}`);
for (const [k, r] of Object.entries(out.stills)) dump.push(`=== still ${k}${plain(html(r))}`);
fs.writeFileSync(path.join(tmp, 'frames.txt'), dump.join('\n'));
console.log('wrote', path.relative(root, target), (fs.statSync(target).size / 1024).toFixed(0), 'KB; text dump in', path.join(tmp, 'frames.txt'));
process.exit(0);
