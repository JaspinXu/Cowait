/** Optional Claude Code status line: keeps model + folder, adds streak and coins, and for those who follow the changes energy and the review queue. */
import path from 'node:path';
import { safeText } from './events.js';
import { pendingCards, type State } from './engine/state.js';
import { streak } from './engine/progress.js';

export function statusLine(input: any, s: State, lang: 'zh' | 'en', relax = false): string {
  const parts: string[] = [];
  const model = input?.model?.display_name;
  const dir = input?.workspace?.current_dir || input?.cwd;
  if (model) parts.push(safeText(String(model)));
  if (dir) parts.push(safeText(path.basename(String(dir))));
  const sk = streak(s).days;
  let mine = `${sk ? `🔥${sk} ` : ''}${relax ? '' : `⚡${s.energy} `}💰${s.coins}`;
  const pending = relax ? 0 : pendingCards(s).length;
  if (pending) mine += lang === 'zh' ? ` · 📝${pending} 个待审` : ` · 📝${pending} to review`;
  parts.push(mine);
  return parts.join(' · ');
}
