import React from 'react';
import { Box } from 'ink';
import type { Mood } from '../game/friday.js';
import { MINI_W, Portrait, canDrawPixels } from './Pixel.js';

/** Rows Pip takes, and the narrowest pane with room for Pip and a sentence side by side. */
export const PIP_H = MINI_W / 2;
const GAP = 2;
const MIN_W = 56;

export const pipFits = (width: number): boolean => canDrawPixels() && width >= MIN_W;

/**
 * Pip, the robot from Friday Ship, beside a few lines of text: the panel's face on the screens where it
 * speaks to you (welcome, waiting for the first change, everything read). The text gets the width that is
 * left; in a narrow pane or without colours it has the whole line and there is no Pip.
 */
export function WithPip({ width, motion, mood = 'neutral', show = true, children }: { width: number; motion: boolean; mood?: Mood; show?: boolean; children: (w: number) => React.ReactNode }) {
  const pip = show && pipFits(width);
  const w = pip ? width - MINI_W - GAP : width;
  return (
    <Box>
      {pip ? (
        <Box marginRight={GAP} flexShrink={0}>
          <Portrait who="pip" mood={mood} talking={false} motion={motion} mini />
        </Box>
      ) : null}
      <Box flexDirection="column" width={w} flexShrink={0}>
        {children(w)}
      </Box>
    </Box>
  );
}
