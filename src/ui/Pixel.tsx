import React, { useEffect, useState } from 'react';
import { Box, Text } from 'ink';
import chalk from 'chalk';
import { SPRITES, type Sprite } from '../game/fridayArt.js';
import type { Mood, Who } from '../game/friday.js';

/**
 * Pixel art in a terminal: each cell is the half-block ▀, its foreground the upper pixel and its
 * background the lower one, so a cell shows two square pixels. A sprite 28 pixels tall takes 14
 * rows. Transparent pixels show the terminal's own background (▄ / ▀ without a background, or a space).
 */

/**
 * Draw portraits only when the panel is drawn in colour: without colour (FORCE_COLOR=0, a dumb
 * terminal, not a terminal) a portrait would be a grey block. The level is chalk's, which is what
 * Ink colours with; chalk ignores NO_COLOR, so with NO_COLOR the panel is in colour and so are these.
 */
export function canDrawPixels(level: number = chalk.level): boolean {
  return level > 0;
}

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

export function PixelArt({ rows, palette }: { rows: string[]; palette: Record<string, string> }) {
  return (
    <Box flexDirection="column" flexShrink={0}>
      {pixelRows(rows, palette).map((spans, i) => (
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
}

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
 * A cast member's portrait: blinking, and talking while `talking` is true. Width = sprite width;
 * `rows` terminal rows tall (14 = all of it; fewer crops from the bottom).
 */
export function Portrait({ who, mood, talking, motion, rows = SPRITE_H / 2 }: { who: Who; mood: Mood; talking: boolean; motion: boolean; rows?: number }) {
  const s = who === '-' ? undefined : SPRITES[who];
  const blink = useBlink(motion && !!s);
  if (!s) return <Box width={SPRITE_W} height={rows} flexShrink={0} />;
  return <PixelArt rows={frameOf(s, mood, talking, blink).slice(0, rows * 2)} palette={s.palette} />;
}

export const SPRITE_W = 28;
export const SPRITE_H = 28;
