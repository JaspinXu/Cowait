import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Text, useInput, type TextProps } from 'ink';
import stringWidth from 'string-width';
import { colorAllowed, wrapText } from '../text.js';
import type { State } from '../engine/state.js';
import type { Config } from '../config.js';
import type { Lang } from '../i18n.js';

export interface ModeProps {
  st: State;
  update: (fn: (s: State) => void) => void;
  cfg: Config;
  lang: Lang;
  /** Whether this mode should react to keys right now (false while an alert, help or a note box is shown). */
  active: boolean;
  /**
   * True while the panel-wide note box owns the keyboard. Read synchronously: keys typed right after
   * `m`, before React re-renders with `active=false`, must not reach the mode underneath.
   */
  blocked: () => boolean;
  width: number;
  height: number;
  now: number;
  busy: boolean;
  setTyping: (v: boolean) => void;
  /**
   * No hook has ever written an event and none is installed: explain how to connect ('hook'), or,
   * in the home folder where "this project" means nothing, where to run Cowait instead ('home').
   * Hooked up but nothing heard from Claude Code yet: say what to do until it arrives ('wait').
   */
  setup: 'hook' | 'home' | 'wait' | null;
  /** The command that hooks up the tool chosen on the welcome screen. */
  setupCmd?: string;
  /** What a tool just hooked up still asks of you before it runs the hooks (Codex: trust them). */
  setupNotes?: string[];
  /** `d` opens the demo from here (made-up data; quitting it comes back): offered until the first real change. */
  demoKey: boolean;
  /** One line at the bottom of the panel for a moment (rewards, confirmations). */
  toast: (text: string, color?: string) => void;
  /** The key hint the footer shows for this mode right now. */
  setHint: (text: string) => void;
  /** Change and save settings. */
  setCfg: (cfg: Config) => void;
  /** Review: jump to the first waiting file of this turn (set from the "Claude finished" alert). */
  focusTurn: string | null;
  clearFocus: () => void;
  /** Review, while you rest: back to what you were doing before you came to look (Esc). */
  leave?: () => void;
  /** Where you were in a tab, for when you come back to it. Lives as long as the panel; not saved. */
  places?: Map<string, unknown>;
}

/** Publish this mode's key hint to the footer whenever it changes. */
export function useHint(setHint: (text: string) => void, text: string, active = true): void {
  useEffect(() => {
    if (active) setHint(text);
  }, [text, active]);
}

/** A thin progress bar: ▰▰▰▱▱ */
export function Meter({ value, max, width, color = 'cyan' }: { value: number; max: number; width: number; color?: string }) {
  const filled = max > 0 ? Math.min(width, Math.round((Math.max(0, value) / max) * width)) : 0;
  return (
    <Text>
      <Text color={color}>{'━'.repeat(filled)}</Text>
      <Text color="gray">{'─'.repeat(Math.max(0, width - filled))}</Text>
    </Text>
  );
}

/** Pad (or cut) to an exact terminal width, counting CJK as two columns. */
export function padTo(s: string, width: number): string {
  let out = '';
  let w = 0;
  for (const ch of s) {
    const cw = stringWidth(ch);
    if (w + cw > width) break;
    out += ch;
    w += cw;
  }
  return out + ' '.repeat(Math.max(0, width - w));
}

export function Bar({ value, max, width, color }: { value: number; max: number; width: number; color: string }) {
  const filled = max > 0 ? Math.round((Math.max(0, value) / max) * width) : 0;
  return (
    <Text>
      <Text color={color}>{'█'.repeat(filled)}</Text>
      <Text color="gray">{'░'.repeat(Math.max(0, width - filled))}</Text>
    </Text>
  );
}

/** A paragraph wrapped for `width` columns with CJK-aware line breaks (see wrap.ts). */
export function Para({ text, width, ...style }: { text: string; width: number } & Omit<TextProps, 'children' | 'wrap'>) {
  return <Text {...style}>{wrapText(text, width).join('\n')}</Text>;
}

/**
 * `code` spans (model-written flashcards use them for names and paths) drawn in a colour instead of
 * between backticks. Left as typed when the backticks don't pair up, or when there are no colours.
 */
export function codeSpans(text: string, color = 'yellow', env: NodeJS.ProcessEnv = process.env): React.ReactNode {
  const parts = text.split('`');
  if (parts.length < 3 || parts.length % 2 === 0 || !colorAllowed(env)) return text;
  return parts.map((p, i) =>
    i % 2 ? (
      <Text key={i} color={color}>
        {p}
      </Text>
    ) : (
      p
    ),
  );
}

/** A label (styled) followed by text, wrapped together so the text continues on the label's line. */
export function Labeled({ label, text, width, labelColor, code }: { label: string; text: string; width: number; labelColor: string; code?: boolean }) {
  const body = wrapText(label + text, width).join('\n');
  // The label always opens the first line (its trailing space may have been trimmed at a break).
  const cut = body.startsWith(label) ? label.length : label.trimEnd().length;
  return (
    <Text>
      <Text color={labelColor} bold>
        {body.slice(0, cut)}
      </Text>
      {code ? codeSpans(body.slice(cut)) : body.slice(cut)}
    </Text>
  );
}

/** The first text that fits in `width` terminal columns (CJK counts double), else the last one. */
export function fit(options: string[], width: number): string {
  return options.find((o) => stringWidth(o) <= width) ?? options[options.length - 1];
}

export function newNoteId(): string {
  return Math.random().toString(36).slice(2, 10);
}

/**
 * useState whose latest value is also readable synchronously through a ref. Key handlers must use
 * the ref: two keys can arrive before React re-renders, and the second must see the first's effect.
 */
export function useRefState<T>(init: T): [T, (v: T) => void, { readonly current: T }] {
  const ref = useRef(init);
  const [value, setValue] = useState(init);
  const set = (v: T) => {
    ref.current = v;
    setValue(v);
  };
  return [value, set, ref];
}

type KeyLike = { return?: boolean; escape?: boolean; backspace?: boolean; delete?: boolean; ctrl?: boolean; meta?: boolean; tab?: boolean };

/**
 * Minimal single-line editor for review notes and topics.
 * The text lives in a ref so keystrokes that arrive before React re-renders
 * (fast typing, IME commits, pastes in chunks) are never lost.
 */
export function useLine() {
  const [value, set, ref] = useRefState<string | null>(null);
  return {
    value,
    isOpen: () => ref.current !== null,
    open: () => set(''),
    /** `onSubmit` returns false when the text could not be used: the line stays open with it. */
    handle(input: string, key: KeyLike, onSubmit: (text: string) => void | false, onCancel: () => void): void {
      const cur = ref.current ?? '';
      if (key.return) {
        set(null);
        if (onSubmit(cur) === false) set(cur);
      } else if (key.escape) {
        set(null);
        onCancel();
      } else if (key.backspace || key.delete) {
        set(Array.from(cur).slice(0, -1).join(''));
      } else if (!key.ctrl && !key.meta && !key.tab && input) {
        set(cur + input.replace(/[\r\n]+/g, ' '));
      }
    },
  };
}

/** A text box that is open goes with its page (the pane was made too narrow, say): the keys are the panel's again. */
export function useDoneTyping(open: () => boolean, setTyping: (v: boolean) => void): void {
  const latest = useRef({ open, setTyping });
  latest.current = { open, setTyping };
  useEffect(() => () => void (latest.current.open() && latest.current.setTyping(false)), []);
}

/** One line of text input: prompt, text, cursor. Keeps the end (and the cursor) visible when long. */
export function InputLine({ prompt, value }: { prompt: string; value: string }) {
  return (
    <Text wrap="truncate-start">
      <Text color="yellow">{prompt}</Text>
      {value}
      <Text inverse> </Text>
    </Text>
  );
}

type KeyHandler = Parameters<typeof useInput>[0];

/**
 * Ink's useInput, always calling the handler of the latest committed render. Ink subscribes the
 * handler in an effect, after the new frame is drawn: a key arriving in between reached the previous
 * render's handler and acted on old state (docs/pitfalls.md, 27). The subscription itself changes
 * exactly as before, so handlers still run in the same order.
 */
export function useKeys(handler: KeyHandler, opts?: { isActive?: boolean }): void {
  const latest = useRef(handler);
  const active = useRef(opts?.isActive !== false);
  useLayoutEffect(() => {
    latest.current = handler;
    active.current = opts?.isActive !== false;
  });
  useInput((input, key) => {
    if (active.current) latest.current(input, key);
  }, opts);
}
