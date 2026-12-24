import React, { useEffect, useMemo, useState } from 'react';
import { Box, Text } from 'ink';
import { SPRITES, type Sprite } from '../game/fridayArt.js';
import type { Mood, Who } from '../game/friday.js';
import { colorAllowed } from '../text.js';

/**
 * Pixel art in a terminal: each cell is the half-block ▀, its foreground the upper pixel and its
 * background the lower one, so a cell shows two square pixels. A sprite 28 pixels tall takes 14
 * rows. Transparent pixels show the terminal's own background (▄ / ▀ without a background, or a space).
 */

/** No colours (NO_COLOR, FORCE_COLOR=0, a dumb terminal): a portrait would be a grey silhouette, so none is drawn. */
export const canDrawPixels = colorAllowed;

type Span = { text: string; fg?: string; bg?: string };

/** Rows of palette keys ('.' = transparent) → one array of coloured spans per terminal row. */
export function pixelRows(rows: string[], palette: Record<string, string>): Span[][] {
  const out: Span[][] = [];
  for (let y = 0; y < rows.length; y += 2) {
    const top = rows[y];
    const bot = rows[y + 1] ?? '';
    const spans: Span[] = [];
    for (let x = 0; x < top.length; x++) {
      const t = palette[top[x]];
      const b = palette[bot[x] ?? '.'];
      const cell: Span = t ? { text: '▀', fg: t, bg: b } : b ? { text: '▄', fg: b } : { text: ' ' };
      const last = spans[spans.length - 1];
      if (last && last.fg === cell.fg && last.bg === cell.bg && (last.text[0] === cell.text || (cell.text === ' ' && !last.fg))) last.text += cell.text;
      else spans.push(cell);
    }
    out.push(spans);
  }
  return out;
}

/** Apply "x,y,k x,y,k" patches to a copy of the base rows. */
function patched(base: string[], patches: (string | undefined)[]): string[] {
  const rows = base.map((r) => r.split(''));
  for (const p of patches) {
    if (!p) continue;
    for (const tok of p.split(' ')) {
      const [x, y, k] = tok.split(',');
      const row = rows[Number(y)];
      if (row) row[Number(x)] = k;
    }
  }
  return rows.map((r) => r.join(''));
}

/** The rows of a sprite in a mood, with its mouth open and/or its eyes shut. */
export function frameOf(s: Sprite, mood: Mood, talk: boolean, blink: boolean): string[] {
  return patched(s.base, [mood === 'neutral' ? undefined : s[mood], talk ? s.talk : undefined, blink ? s.blink : undefined]);
}

export const PixelArt = React.memo(function PixelArt({ rows, palette }: { rows: string[]; palette: Record<string, string> }) {
  const rendered = useMemo(() => pixelRows(rows, palette), [rows, palette]);
  return (
    <Box flexDirection="column" flexShrink={0}>
      {rendered.map((spans, i) => (
        <Text key={i}>
          {spans.map((s, j) => (
            <Text key={j} color={s.fg} backgroundColor={s.bg}>
              {s.text}
            </Text>
          ))}
        </Text>
      ))}
    </Box>
  );
});

/** Blink now and then: shut for a moment every three to five seconds. */
export function useBlink(on: boolean): boolean {
  const [shut, setShut] = useState(false);
  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setTimeout>;
    const loop = () => {
      timer = setTimeout(
        () => {
          setShut(true);
          timer = setTimeout(() => {
            setShut(false);
            loop();
          }, 140);
        },
        3000 + Math.random() * 2000,
      );
    };
    loop();
    return () => clearTimeout(timer);
  }, [on]);
  return on && shut;
}

/**
 * A cast member's portrait: blinking, and talking while `talking` is true. Width = sprite width
 * (half of it for the mini one); `rows` terminal rows tall (all of it by default; fewer crops from the bottom).
 */
export const Portrait = React.memo(function Portrait({ who, mood, talking, motion, mini = false, rows }: { who: Who; mood: Mood; talking: boolean; motion: boolean; mini?: boolean; rows?: number }) {
  const s = who === '-' ? undefined : SPRITES[who];
  const blink = useBlink(motion && !!s);
  const size = mini ? MINI_W : SPRITE_W;
  const tall = rows ?? size / 2;
  const frame = useMemo(
    () => (s ? (mini ? miniFrame(s, mood, talking, blink) : frameOf(s, mood, talking, blink)).slice(0, tall * 2) : null),
    [s, mood, talking, blink, mini, tall],
  );
  if (!s || !frame) return <Box width={size} height={tall} flexShrink={0} />;
  return <PixelArt rows={frame} palette={s.palette} />;
});

export const SPRITE_W = 28;
export const SPRITE_H = 28;
/** The half-size portrait, for a panel too small for the whole one: 14 x 14 pixels, 7 rows. */
export const MINI_W = SPRITE_W / 2;

/**
 * Half size: each 2 x 2 block of pixels becomes one. The colour with the most weight wins, a pixel
 * weighing less the more of its colour the sprite has, so eyes and mouths (a few rare pixels) are
 * not painted over by the face or the screen around them. A block with at most one solid pixel is
 * left transparent, so outlines thin out instead of turning into blobs. `ox`/`oy` (0 or 1) say where
 * the blocks start.
 */
export function shrinkRows(rows: string[], freq: Map<string, number>, ox: number, oy: number): string[] {
  const out: string[] = [];
  for (let y = oy; y < oy + SPRITE_H; y += 2) {
    let line = '';
    for (let x = ox; x < ox + SPRITE_W; x += 2) {
      const weight = new Map<string, number>();
      let solid = 0;
      for (const [xx, yy] of [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]]) {
        const k = rows[yy]?.[xx] ?? '.';
        if (k === '.') continue;
        solid++;
        weight.set(k, (weight.get(k) ?? 0) + 1 / Math.sqrt(freq.get(k) ?? 1));
      }
      let best = '.';
      let most = 0;
      for (const [k, v] of weight) {
        // Equal weight: the rarer colour (a fixed, not insertion-order, choice).
        if (v > most || (v === most && (freq.get(k) ?? 0) < (freq.get(best) ?? 0))) [best, most] = [k, v];
      }
      line += solid > 1 ? best : '.';
    }
    out.push(line);
  }
  return out;
}

const minis = new Map<Sprite, { freq: Map<string, number>; ox: number; oy: number }>();

/**
 * How to shrink a sprite: its colour counts, and the block start that keeps the most of its rare
 * colours, picked once from the base so every frame of it is cut the same way (a per-frame pick
 * would make the face jump while it talks).
 */
function miniPlan(s: Sprite) {
  let plan = minis.get(s);
  if (plan) return plan;
  const freq = new Map<string, number>();
  for (const row of s.base) for (const k of row) if (k !== '.') freq.set(k, (freq.get(k) ?? 0) + 1);
  let bestScore = -1;
  for (const oy of [0, 1])
    for (const ox of [0, 1]) {
      const score = shrinkRows(s.base, freq, ox, oy)
        .join('')
        .split('')
        .reduce((a, k) => (k === '.' ? a : a + 1 / Math.sqrt(freq.get(k)!)), 0);
      if (score > bestScore) [bestScore, plan] = [score, { freq, ox, oy }];
    }
  minis.set(s, plan!);
  return plan!;
}

/** A sprite's frame at half size (14 x 14). */
export function miniFrame(s: Sprite, mood: Mood, talk: boolean, blink: boolean): string[] {
  const { freq, ox, oy } = miniPlan(s);
  return shrinkRows(frameOf(s, mood, talk, blink), freq, ox, oy);
}
