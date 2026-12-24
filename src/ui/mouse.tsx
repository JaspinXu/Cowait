import React, { useEffect, useRef } from 'react';
import { Box, Text, type BoxProps, type DOMElement } from 'ink';

/**
 * Mouse support for the panel.
 *
 * The terminal reports clicks and wheel turns as SGR sequences (`ESC [ < b ; x ; y M`) once the
 * panel asks for them. `installMouse` cuts those sequences out of stdin before Ink's key parser
 * sees them, then finds what is under the pointer. Every clickable thing is a `<Click>`: a Box
 * whose position comes from Ink's own layout at click time, so nothing has to be kept in sync.
 *
 * Most clicks simply press the key the footer already shows (`pressKey`): the same handler runs
 * as for the keyboard, with the same rules for alerts, overlays and text boxes.
 */

export interface MouseEvent {
  /** 0-based cell column and row in the panel. */
  x: number;
  y: number;
  kind: 'click' | 'right' | 'wheel';
  /** For wheel: -1 up, 1 down. */
  dir?: -1 | 1;
}

interface Region {
  ref: React.RefObject<DOMElement | null>;
  on: React.MutableRefObject<{ onClick?: () => void; onRight?: () => void; onScroll?: (dir: -1 | 1) => void }>;
}

const regions = new Set<Region>();
let injector: ((keys: string) => void) | null = null;

/** Where synthetic key presses go: the real stdin in the panel, the fake one in tests. */
export function setInjector(fn: ((keys: string) => void) | null): void {
  injector = fn;
}

/** Press a key as if it was typed (Enter is '\r', Esc '\x1b', arrows their escape sequences). */
export function pressKey(keys: string): void {
  injector?.(keys);
}

export const KEY = {
  enter: '\r',
  esc: '\x1b',
  tab: '\t',
  space: ' ',
  backspace: '\x7f',
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
} as const;

type Rect = { x: number; y: number; w: number; h: number };

/** The cell rectangle a node is drawn in, clipped by every overflow-hidden ancestor. */
export function rectOf(node: DOMElement): Rect | null {
  const chain: DOMElement[] = [];
  for (let n: DOMElement | undefined = node; n; n = n.parentNode) chain.unshift(n);
  let x = 0;
  let y = 0;
  let clip: Rect | null = null;
  let rect: Rect | null = null;
  for (const n of chain) {
    const yg = n.yogaNode;
    if (!yg) continue;
    x += yg.getComputedLeft();
    y += yg.getComputedTop();
    const r = { x, y, w: yg.getComputedWidth(), h: yg.getComputedHeight() };
    if (n === node) rect = r;
    else if (n.style?.overflow === 'hidden' || n.style?.overflowY === 'hidden' || n.style?.overflowX === 'hidden') clip = clip ? intersect(clip, r) : r;
  }
  if (!rect) return null;
  return clip ? intersect(clip, rect) : rect;
}

function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) };
}

/** Send a mouse event to the smallest clickable region under it. Returns whether one took it. */
let watcher: ((ev: MouseEvent) => void) | null = null;

/**
 * Told about every click and scroll after it is handled (the panel drops a first-visit tip on any action).
 * After, not before: the tip going away moves the page up, and the click must land on what you saw.
 */
export function watchMouse(fn: ((ev: MouseEvent) => void) | null): void {
  watcher = fn;
}

let typing: (() => boolean) | null = null;

/**
 * Tell the mouse when a text box or a typing game has the keys. Then the wheel and a right click
 * stay mouse events: as arrow keys or Esc they would type into the box or cancel it (and in
 * Windows Terminal a right click is how you paste).
 */
export function guardTyping(fn: (() => boolean) | null): void {
  typing = fn;
}

export function dispatchMouse(ev: MouseEvent): boolean {
  try {
    return hit(ev);
  } finally {
    watcher?.(ev);
  }
}

function hit(ev: MouseEvent): boolean {
  let best: { r: Region; area: number } | null = null;
  for (const r of regions) {
    const node = r.ref.current;
    if (!node) continue;
    const rect = rectOf(node);
    if (!rect || rect.w <= 0 || rect.h <= 0) continue;
    if (ev.x < rect.x || ev.x >= rect.x + rect.w || ev.y < rect.y || ev.y >= rect.y + rect.h) continue;
    const on = r.on.current;
    const wants = ev.kind === 'click' ? on.onClick : ev.kind === 'right' ? on.onRight : on.onScroll;
    if (!wants) continue;
    const area = rect.w * rect.h;
    if (!best || area <= best.area) best = { r, area };
  }
  if (best) {
    const on = best.r.on.current;
    if (ev.kind === 'click') on.onClick?.();
    else if (ev.kind === 'right') on.onRight?.();
    else on.onScroll?.(ev.dir ?? 1);
    return true;
  }
  // Nothing in particular under the pointer: the wheel scrolls (arrow keys), a right click goes back.
  if (typing?.()) return false;
  if (ev.kind === 'wheel') pressKey(ev.dir === -1 ? KEY.up : KEY.down);
  else if (ev.kind === 'right') pressKey(KEY.esc);
  return false;
}

/** A clickable box. Children render exactly as in a Box; give it the same layout props. */
export function Click({
  onClick,
  onRight,
  onScroll,
  children,
  ...box
}: { onClick?: () => void; onRight?: () => void; onScroll?: (dir: -1 | 1) => void; children?: React.ReactNode } & BoxProps) {
  const ref = useRef<DOMElement>(null);
  const on = useRef({ onClick, onRight, onScroll });
  on.current = { onClick, onRight, onScroll };
  useEffect(() => {
    const region: Region = { ref, on };
    regions.add(region);
    return () => {
      regions.delete(region);
    };
  }, []);
  return (
    <Box ref={ref} {...box}>
      {children}
    </Box>
  );
}

// ------------------------------------------------------------------ the footer as buttons

const NAMED: Record<string, string> = {
  Enter: KEY.enter,
  Esc: KEY.esc,
  Tab: KEY.tab,
  '⌫': KEY.backspace,
  '空格': KEY.space,
  Space: KEY.space,
  '←': KEY.left,
  '→': KEY.right,
  '↑': KEY.up,
  '↓': KEY.down,
};

export interface HintPart {
  /** The key, drawn highlighted ('' for plain text). */
  key: string;
  label: string;
  /** What a click presses; none for plain text (separators, "number keys", ranges). */
  keys?: string;
}

/**
 * "y fine · n tell Claude · ←→ files" → parts. A segment whose first word is a key (one
 * character, or Enter/Esc/Tab/⌫/Space) becomes a button that presses it; "←→" and "↑↓" become
 * two buttons. Anything else (ranges like 1-4, "number keys") stays plain text.
 */
export function hintParts(hint: string): HintPart[] {
  const parts: HintPart[] = [];
  hint.split(' · ').forEach((seg, i) => {
    if (i > 0) parts.push({ key: '', label: ' · ' });
    const m = seg.match(/^(\S+)(.*)$/);
    const word = m?.[1] ?? seg;
    const rest = m?.[2] ?? '';
    if (word === '←→' || word === '↑↓') {
      const [a, b] = Array.from(word);
      parts.push({ key: a, label: '', keys: NAMED[a] }, { key: b, label: rest, keys: NAMED[b] });
    } else if (NAMED[word] !== undefined || (word.length === 1 && /[!-~]/.test(word))) {
      parts.push({ key: word, label: rest, keys: NAMED[word] ?? word });
    } else {
      parts.push({ key: '', label: seg });
    }
  });
  return parts;
}

/** The footer: the current screen's keys, each one a button. Clipped at `width`. */
export function HintBar({ hint, width }: { hint: string; width: number }) {
  return (
    <Box width={width} height={1} overflow="hidden">
      {hintParts(hint).map((p, i) =>
        p.keys ? (
          <Click key={i} flexShrink={0} onClick={() => pressKey(p.keys!)}>
            <Text>
              <Text color="cyan">{p.key}</Text>
              <Text color="gray">{p.label}</Text>
            </Text>
          </Click>
        ) : (
          <Box key={i} flexShrink={0}>
            <Text color="gray">{p.label}</Text>
          </Box>
        ),
      )}
    </Box>
  );
}

// ------------------------------------------------------------------ terminal side

const SGR = /\x1b\[<(\d+);(\d+);(\d+)([Mm])/g;
/** The start of a mouse report that continues in the next chunk. */
const PARTIAL = /\x1b\[<[\d;]*$/;
/**
 * A chunk cut right after ESC or ESC [. Held back only when something came before it in the same
 * chunk (a burst of reports); an Esc key on its own arrives alone. Let go after CUT_MS anyway.
 */
const CUT = /\x1b\[?$/;
const CUT_MS = 40;

/** Split a stdin chunk into the keys Ink should see and the mouse events in it. */
export function splitMouse(chunk: string): { keys: string; events: MouseEvent[] } {
  const events: MouseEvent[] = [];
  const keys = chunk.replace(SGR, (_all, b: string, cx: string, cy: string, end: string) => {
    const code = Number(b);
    const x = Number(cx) - 1;
    const y = Number(cy) - 1;
    if (code & 64) {
      // Wheel: 64 up, 65 down (modifier bits may be added).
      if (end === 'M') events.push({ kind: 'wheel', x, y, dir: (code & 1) === 1 ? 1 : -1 });
    } else if (end === 'M' && !(code & 32)) {
      // A press (not a drag); the release is ignored.
      const button = code & 3;
      if (button === 0) events.push({ kind: 'click', x, y });
      else if (button === 2) events.push({ kind: 'right', x, y });
    }
    return '';
  });
  return { keys, events };
}

/**
 * Turn mouse reporting on for this terminal and route it to `dispatchMouse`. Returns a function
 * that turns it off again (also run it on exit, or the shell keeps receiving mouse codes).
 */
export function installMouse(stdin: NodeJS.ReadStream, stdout: NodeJS.WriteStream): () => void {
  const read = stdin.read.bind(stdin);
  const queue: string[] = [];
  let carry = '';
  let release: NodeJS.Timeout | undefined;
  stdin.read = ((size?: number) => {
    if (queue.length) return queue.shift()!;
    for (;;) {
      const chunk = read(size) as string | Buffer | null;
      // An unfinished report stays in `carry` until its end arrives.
      if (chunk === null) return null;
      clearTimeout(release);
      let text = carry + chunk.toString();
      carry = '';
      const partial = text.match(PARTIAL);
      const cut = partial ? null : text.match(CUT);
      const held = partial ?? (cut && cut[0].length < text.length ? cut : null);
      if (held) {
        carry = held[0];
        text = text.slice(0, -carry.length);
        if (!partial) {
          // Nothing followed: it was a key after all (Esc, or Esc then [), so hand it to Ink.
          release = setTimeout(() => {
            if (!carry) return;
            queue.push(carry);
            carry = '';
            stdin.emit('readable');
          }, CUT_MS);
          release.unref?.();
        }
      }
      const { keys, events } = splitMouse(text);
      // Let Ink handle the keys of this chunk first; dispatch once the current read loop is done.
      if (events.length) setImmediate(() => events.forEach((e) => dispatchMouse(e)));
      if (keys) return keys;
    }
  }) as typeof stdin.read;
  setInjector((keys) => {
    queue.push(keys);
    stdin.emit('readable');
  });
  terminal = stdout;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    clearTimeout(release);
    setMouseReporting(false);
    terminal = null;
    stdin.read = read as typeof stdin.read;
    setInjector(null);
  };
}

let terminal: NodeJS.WriteStream | null = null;
let reporting = false;

/** Ask the terminal for mouse reports, or stop (then it selects text on drag as usual). */
export function setMouseReporting(on: boolean): void {
  if (!terminal || on === reporting) return;
  reporting = on;
  // 1000: clicks and wheel, 1006: SGR coordinates (no 223-column limit).
  try {
    terminal.write(on ? '\x1b[?1000h\x1b[?1006h' : '\x1b[?1000l\x1b[?1006l');
  } catch {
    /* terminal pipe already closed */
  }
}
