/** Render an Ink tree into a fake terminal of a given size (ink-testing-library is fixed at 100 columns). */
import { EventEmitter } from 'node:events';
import { render } from 'ink';
import stringWidth from 'string-width';
import type { ReactElement } from 'react';
import { dispatchMouse } from '../src/ui/mouse.js';

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

class FakeStdout extends EventEmitter {
  isTTY = true;
  frames: string[] = [];
  constructor(
    public columns: number,
    public rows: number,
  ) {
    super();
  }
  write = (frame: string) => {
    this.frames.push(frame);
    return true;
  };
}

class FakeStdin extends EventEmitter {
  isTTY = true;
  private data: string | null = null;
  write = (d: string) => {
    this.data = d;
    this.emit('readable');
    this.emit('data', d);
  };
  read = () => {
    const d = this.data;
    this.data = null;
    return d;
  };
  setEncoding() {}
  setRawMode() {}
  resume() {}
  pause() {}
  ref() {}
  unref() {}
}

/** Every panel renderSized drew that is still mounted (see unmountAll). */
const live = new Set<{ unmount: () => void }>();

/**
 * Unmount whatever a test left mounted. A test that fails halfway never reaches its unmount, and its
 * panel would go on polling the shared data folder and reading keys, failing every test after it.
 */
export function unmountAll(): void {
  for (const inst of live) {
    try {
      inst.unmount();
    } catch {
      /* already gone */
    }
  }
  live.clear();
}

export function renderSized(tree: ReactElement, columns: number, rows: number) {
  const stdout = new FakeStdout(columns, rows);
  const stdin = new FakeStdin();
  const inst = render(tree, {
    stdout: stdout as any,
    stderr: new FakeStdout(columns, rows) as any,
    stdin: stdin as any,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  });
  /** The user drags the pane wider or narrower. */
  const resize = (c: number, r: number) => {
    stdout.columns = c;
    stdout.rows = r;
    stdout.emit('resize');
  };
  live.add(inst);
  const unmount = () => {
    live.delete(inst);
    inst.unmount();
  };
  return { stdin, lastFrame: () => stdout.frames.at(-1) ?? '', unmount, resize };
}

/** Widest line of a frame, in terminal columns. */
export function widest(frame: string): number {
  return Math.max(0, ...frame.split('\n').map((l) => stringWidth(l)));
}

type Term = { stdin: { write: (s: string) => void }; lastFrame: () => string };

/**
 * Click the first place `text` appears on screen (in its middle), as the terminal would report it.
 * Waits a beat first: a screen publishes its footer keys in an effect, after it is drawn.
 */
export async function clickOn(app: Term, text: string, kind: 'click' | 'right' = 'click'): Promise<boolean> {
  await sleep(40);
  const lines = app.lastFrame().split('\n');
  const y = lines.findIndex((l) => l.includes(text));
  if (y < 0) throw new Error(`"${text}" is not on screen:\n${app.lastFrame()}`);
  const line = lines[y];
  const x = stringWidth(line.slice(0, line.indexOf(text))) + Math.floor(stringWidth(text) / 2);
  return dispatchMouse({ kind, x, y });
}

