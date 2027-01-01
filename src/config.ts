import { paths } from './paths.js';
import fs from 'node:fs';
import { readEdited, writeJsonAtomic } from './fsutil.js';

export interface Config {
  /** UI language: auto-detected from the system locale unless set. */
  lang: 'auto' | 'zh' | 'en';
  /**
   * What you want to do while Claude works: rest (games come up by themselves and cost nothing, changes wait
   * quietly until you feel like looking) or follow the changes as they come. '' = not asked yet: rest.
   */
  style: '' | 'relax' | 'review';
  /** Pick a mode automatically at the start of every Claude turn. */
  autoMode: boolean;
  /** Energy needed to start a Debug Dungeon run (0 = free play). */
  runCost: number;
  /** Relay review notes back to Claude through hooks. */
  feedback: boolean;
  /** Ring the terminal bell when Claude finishes or needs you. */
  bell: boolean;
  /** Where AI-generated flashcards come from. */
  llm: 'auto' | 'anthropic' | 'claude-cli' | 'off';
  /** Model used with ANTHROPIC_API_KEY. */
  model: string;
  /** Model alias passed to `claude -p --model`. */
  cliModel: string;
  /** Waits predicted shorter than this go to quick modes (review / flashcards). */
  shortWaitSec: number;
  /** Keep the first line of each message to Claude as the turn's title in the review tab (local only). */
  promptTitles: boolean;
  /** Look for a newer Cowait once a day (one small request to the npm registry). */
  updateCheck: boolean;
  /** Small animations: text typed out, portraits that blink and talk. Off = everything appears at once. */
  motion: boolean;
  /** Click and scroll with the mouse. Off = the terminal selects text on drag without holding Shift. */
  mouse: boolean;
  /** Phone tab: which phone you have ('' = not chosen yet). */
  phone: '' | 'iphone' | 'android';
  /** Windows + iPhone: where Pane.exe is, if it is not in Downloads or on the Desktop. */
  panePath: string;
  /** Hide the phone when Claude finishes or needs you, bring it back when you give Claude the next task. */
  phoneFollow: boolean;
  /** `o` on the review tab opens the file with this command ({file}, {line}); '' = find VS Code, Cursor, … */
  editor: string;
}

export const DEFAULT_CONFIG: Config = {
  lang: 'auto',
  style: '',
  autoMode: true,
  runCost: 3,
  feedback: true,
  bell: true,
  llm: 'auto',
  model: 'claude-haiku-5-5',
  cliModel: 'haiku',
  shortWaitSec: 45,
  promptTitles: true,
  updateCheck: true,
  motion: true,
  mouse: true,
  phone: '',
  panePath: '',
  phoneFollow: true,
  editor: '',
};

/** Is the panel a place to rest (the default), rather than one to follow Claude's changes in? */
export const relaxed = (cfg: Pick<Config, 'style'>): boolean => cfg.style !== 'review';

/** What `cowait config <key> <value>` accepts for each key. */
export type SettingRule =
  | { kind: 'bool' }
  | { kind: 'enum'; values: string[] }
  | { kind: 'int'; min: number; max: number; unit?: 'seconds' }
  | { kind: 'text'; empty: boolean };

const bool: SettingRule = { kind: 'bool' };

export const SETTING_RULES: Record<keyof Config, SettingRule> = {
  lang: { kind: 'enum', values: ['auto', 'zh', 'en'] },
  // none: ask again when the panel opens
  style: { kind: 'enum', values: ['relax', 'review', 'none'] },
  autoMode: bool,
  runCost: { kind: 'int', min: 0, max: 99 },
  feedback: bool,
  bell: bool,
  llm: { kind: 'enum', values: ['auto', 'anthropic', 'claude-cli', 'off'] },
  model: { kind: 'text', empty: false },
  cliModel: { kind: 'text', empty: false },
  shortWaitSec: { kind: 'int', min: 0, max: 3600, unit: 'seconds' },
  promptTitles: bool,
  updateCheck: bool,
  motion: bool,
  mouse: bool,
  // none: not chosen yet (an empty argument is hard to type in some shells)
  phone: { kind: 'enum', values: ['iphone', 'android', 'none'] },
  panePath: { kind: 'text', empty: true },
  phoneFollow: bool,
  editor: { kind: 'text', empty: true },
};

/** The value to store for `cowait config <key> <raw>`, or undefined when raw is not allowed. */
export function parseSetting(key: keyof Config, raw: string): Config[keyof Config] | undefined {
  const rule = SETTING_RULES[key];
  const v = raw.trim();
  switch (rule.kind) {
    case 'bool': {
      const lc = v.toLowerCase();
      if (['true', 'on', 'yes', '1'].includes(lc)) return true;
      if (['false', 'off', 'no', '0'].includes(lc)) return false;
      return undefined;
    }
    case 'enum': {
      const lc = v.toLowerCase();
      if ((key === 'phone' || key === 'style') && (lc === 'none' || lc === '')) return '';
      return rule.values.includes(lc) ? (lc as Config[keyof Config]) : undefined;
    }
    case 'int': {
      if (!/^\d+$/.test(v)) return undefined;
      const n = Number(v);
      return n >= rule.min && n <= rule.max ? n : undefined;
    }
    case 'text':
      return v || rule.empty ? raw : undefined;
  }
}

export function loadConfig(): Config {
  const { value, broken } = readEdited<Record<string, unknown>>(paths.config());
  // Unreadable after a hand edit: the defaults, except that nothing you may have turned off for privacy is on.
  const cfg: Record<string, unknown> = {
    ...DEFAULT_CONFIG,
    ...(broken ? { promptTitles: false, updateCheck: false } : value),
  };
  // Validate every key against SETTING_RULES (type, enum membership, integer bounds, non-empty text).
  for (const [k, def] of Object.entries(DEFAULT_CONFIG)) {
    const v = cfg[k];
    if (typeof v !== typeof def) {
      cfg[k] = def;
      continue;
    }
    const rule = SETTING_RULES[k as keyof Config];
    if (rule.kind === 'enum') {
      const ok = k === 'phone' || k === 'style' ? v === '' || (v !== 'none' && rule.values.includes(v as string)) : rule.values.includes(v as string);
      if (!ok) cfg[k] = def;
    } else if (rule.kind === 'int') {
      if (!Number.isInteger(v) || (v as number) < rule.min || (v as number) > rule.max) cfg[k] = def;
    } else if (rule.kind === 'text') {
      if (!rule.empty && !(v as string).trim()) cfg[k] = def;
    }
  }
  return cfg as unknown as Config;
}

export function saveConfig(cfg: Config): void {
  // A file with a slip in it still holds your settings: keep it next to the new one.
  if (readEdited(paths.config()).broken) fs.copyFileSync(paths.config(), paths.config() + '.broken');
  writeJsonAtomic(paths.config(), cfg, true);
}
