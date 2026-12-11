/**
 * `o` on the review tab: the file in your own editor, at the line that changed. A narrow pane shows
 * the change; the editor shows it in its file, with everything around it.
 *
 * Only editors with a window of their own: a terminal editor (vim, nano) would take over the panel.
 * Which one: the `editor` setting, else $VISUAL / $EDITOR when it names one of these, else the
 * editor whose terminal the panel runs in, else the first of them on PATH.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { onPath, systemExe } from './exepath.js';

type ArgStyle = 'goto' | 'colon' | 'jetbrains';

interface Known {
  bin: string;
  name: string;
  style: ArgStyle;
}

/** In the order they are looked for on PATH. */
export const EDITORS: Known[] = [
  { bin: 'code', name: 'VS Code', style: 'goto' },
  { bin: 'cursor', name: 'Cursor', style: 'goto' },
  { bin: 'windsurf', name: 'Windsurf', style: 'goto' },
  { bin: 'code-insiders', name: 'VS Code Insiders', style: 'goto' },
  { bin: 'codium', name: 'VSCodium', style: 'goto' },
  { bin: 'zed', name: 'Zed', style: 'colon' },
  { bin: 'subl', name: 'Sublime Text', style: 'colon' },
  { bin: 'idea', name: 'IntelliJ IDEA', style: 'jetbrains' },
  { bin: 'webstorm', name: 'WebStorm', style: 'jetbrains' },
  { bin: 'pycharm', name: 'PyCharm', style: 'jetbrains' },
  { bin: 'goland', name: 'GoLand', style: 'jetbrains' },
  { bin: 'rider', name: 'Rider', style: 'jetbrains' },
  { bin: 'clion', name: 'CLion', style: 'jetbrains' },
  { bin: 'rustrover', name: 'RustRover', style: 'jetbrains' },
  { bin: 'phpstorm', name: 'PhpStorm', style: 'jetbrains' },
  { bin: 'rubymine', name: 'RubyMine', style: 'jetbrains' },
];

function styleArgs(style: ArgStyle, file: string, line: number): string[] {
  if (style === 'goto') return ['-g', `${file}:${line}`];
  if (style === 'colon') return [`${file}:${line}`];
  return ['--line', String(line), file];
}

/** "code", "Code.exe", "/usr/bin/cursor", "code.cmd" → the entry in EDITORS, if any. */
function known(program: string): Known | undefined {
  const base = path.win32.basename(path.posix.basename(program)).toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
  return EDITORS.find((e) => e.bin === base);
}

/** Split a command line into words: double or single quotes keep spaces in a word. */
export function splitCommand(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  let has = false;
  for (const ch of s.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (cur || has) out.push(cur);
      cur = '';
      has = false;
    } else cur += ch;
  }
  if (cur || has) out.push(cur);
  return out;
}

export interface EditorCommand {
  /** The program, by its full path when it was found on PATH. */
  exe: string;
  args: string[];
  /** For the message: "Opened in VS Code". */
  name: string;
}

export interface EditorEnv {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** PATH lookup (tests replace it). */
  which?: (bin: string) => string | undefined;
}

/**
 * How to open `file` at `line`, or null when no editor with a window can be found.
 * `setting` is the `editor` setting: a command with {file} and {line} in it, e.g.
 * `code -g {file}:{line}` (without {file}, the file goes last).
 */
export function editorCommand(file: string, line: number, setting: string, opts: EditorEnv = {}): EditorCommand | null {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const which = opts.which ?? ((bin: string) => onPath(bin, env, platform));
  const ln = Math.max(1, Math.floor(line) || 1);
  const find = (program: string) => (path.isAbsolute(program) || path.win32.isAbsolute(program) ? program : which(program));

  const words = splitCommand(setting);
  if (words.length) {
    const exe = find(words[0]);
    if (!exe) return null;
    const rest = words.slice(1);
    const fill = (w: string) => w.replaceAll('{file}', file).replaceAll('{line}', String(ln));
    const args = rest.some((w) => w.includes('{file}')) ? rest.map(fill) : [...rest.map(fill), file];
    return { exe, args, name: known(words[0])?.name ?? path.win32.basename(path.posix.basename(words[0])) };
  }

  for (const v of [env.VISUAL, env.EDITOR]) {
    const program = v ? splitCommand(v)[0] : undefined;
    const k = program ? known(program) : undefined;
    const exe = program && k ? find(program) : undefined;
    if (k && exe) return { exe, args: styleArgs(k.style, file, ln), name: k.name };
  }

  // The panel runs in an editor's own terminal: that editor.
  if (env.TERM_PROGRAM === 'vscode') {
    const k = EDITORS.find((e) => e.bin === (env.CURSOR_TRACE_ID ? 'cursor' : 'code'))!;
    const exe = which(k.bin);
    if (exe) return { exe, args: styleArgs(k.style, file, ln), name: k.name };
  }

  for (const k of EDITORS) {
    const exe = which(k.bin);
    if (exe) return { exe, args: styleArgs(k.style, file, ln), name: k.name };
  }
  return null;
}

/**
 * How to start it. Windows runs a .cmd or .bat (VS Code's `code` is one) only through cmd.exe,
 * which reads its own command line: every word goes in double quotes, and a word cmd.exe could
 * still change (a quote, a percent sign, a line break) is refused rather than escaped.
 */
export function launchPlan(cmd: EditorCommand, platform: NodeJS.Platform = process.platform): { exe: string; args: string[]; verbatim: boolean } | null {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(cmd.exe)) return { exe: cmd.exe, args: cmd.args, verbatim: false };
  const words = [cmd.exe, ...cmd.args];
  if (words.some((w) => /["%\r\n]/.test(w))) return null;
  return { exe: systemExe('cmd'), args: ['/d', '/s', '/c', `"${words.map((w) => `"${w}"`).join(' ')}"`], verbatim: true };
}

/** What the review tab calls: tests and the README pictures put their own in. */
export const editor = {
  command: (file: string, line: number, setting: string) => editorCommand(file, line, setting),
  open: (cmd: EditorCommand) => openInEditor(cmd),
};

/** Start the editor and leave it running. Resolves once it has started, or to an error. */
export function openInEditor(cmd: EditorCommand): Promise<'ok' | 'failed'> {
  const plan = launchPlan(cmd);
  if (!plan) return Promise.resolve('failed');
  return new Promise((resolve) => {
    try {
      const child = spawn(plan.exe, plan.args, { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: plan.verbatim });
      child.once('error', () => resolve('failed'));
      child.once('spawn', () => {
        child.unref();
        resolve('ok');
      });
    } catch {
      resolve('failed');
    }
  });
}
