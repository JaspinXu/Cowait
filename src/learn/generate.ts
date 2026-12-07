/** AI-generated decks: any topic you want to learn, or "understand what Claude just changed". */
import type { Config } from '../config.js';
import { localDay, type ReviewCard } from '../engine/state.js';
import { cardDiff, diffText } from '../engine/diff.js';
import { AiError, complete, type Reply } from './llm.js';
import type { Deck } from './decks.js';
import { safeText } from '../events.js';

const LANG_NAME = { zh: 'Simplified Chinese', en: 'English' } as const;

type QA = { q: string; a: string };

const usable = (arr: any[]): QA[] =>
  arr.filter((c: any) => c && typeof c.q === 'string' && typeof c.a === 'string' && c.q.trim() && c.a.trim())// The model's text is drawn in the terminal, and a repository's own text can steer the model:
    // escape sequences become a visible ␛, like everything else Cowait shows.
    .map((c: any) => ({ q: safeText(c.q.trim(), true), a: safeText(c.a.trim(), true) }));

export function parseCards(text: string): QA[] {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) throw new Error('No JSON array in model output');
  const arr = JSON.parse(text.slice(start, end + 1));
  if (!Array.isArray(arr)) throw new Error('Model output is not an array');
  const cards = usable(arr);
  if (!cards.length) throw new Error('Model returned no usable cards');
  return cards;
}

/** The cards that came through whole in a JSON array cut off partway (the answer hit max_tokens). */
export function wholeCards(text: string): QA[] {
  const start = text.indexOf('[');
  if (start < 0) return [];
  const found: any[] = [];
  let depth = 0;
  let from = -1;
  let inString = false;
  let escaped = false;
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{') {
      if (depth++ === 0) from = i;
    } else if (ch === '}' && depth > 0) {
      if (--depth === 0) {
        try {
          found.push(JSON.parse(text.slice(from, i + 1)));
        } catch {
          /* a broken card: skip it */
        }
      }
    } else if (ch === ']' && depth === 0) break;
  }
  return usable(found);
}

/** Cards from the model's answer: all of them, or the whole ones if the answer was cut off. */
function cardsFrom(reply: Reply): QA[] {
  if (!reply.cut) return parseCards(reply.text);
  const cards = wholeCards(reply.text);
  if (!cards.length) throw new AiError('cut');
  return cards;
}

function slug(s: string): string {
  const base = s
    .toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  return base || 'deck';
}

function toDeck(id: string, title: string, cards: { q: string; a: string }[]): Deck {
  return { id, title, generated: true, createdAt: Date.now(), cards: cards.map((c, i) => ({ id: `${id}.${i + 1}`, q: c.q, a: c.a })) };
}

const FORMAT = 'Respond with ONLY a JSON array, no prose before or after: [{"q": "question", "a": "answer"}]';

export async function generateTopicDeck(topic: string, n: number, lang: 'zh' | 'en', cfg: Config): Promise<Deck> {
  const prompt = [
    'You write flashcards for a software developer who studies in short bursts (30 seconds to 3 minutes) while waiting for an AI coding agent to finish.',
    `Topic: "${topic}"`,
    `Write ${n} flashcards in ${LANG_NAME[lang]}. Order them from fundamentals to deeper ideas.`,
    'Each question must be answerable in one breath; each answer is 1-3 accurate, concrete sentences. No numbering, no markdown.',
    FORMAT,
  ].join('\n');
  const cards = cardsFrom(await complete(prompt, cfg));
  return toDeck(`topic-${slug(topic)}-${Date.now().toString(36)}`, topic, cards);
}

/**
 * The recent changes as plain diff text for the model, newest first and within `budget` characters.
 * A card can hold many edits to one file; its latest edits are what Claude's code looks like now,
 * so they go in before older ones, and nothing is cut halfway through an edit unless one edit
 * alone is bigger than what is left.
 */
export function describeChanges(cards: ReviewCard[], budget: number): string {
  let out = '';
  for (const c of [...cards].reverse()) {
    const { more, ...base } = c;
    for (const e of [base, ...(more ?? [])].reverse()) {
      const room = budget - out.length;
      if (room < 200) return out.trimEnd();
      // diffText may add "\n…\n" after cutting, and we add a newline: keep 5 characters spare.
      out += diffText(c.file, cardDiff(e), Math.min(1500, room - 5)) + '\n';
    }
  }
  return out.trimEnd();
}

export async function generateCodebaseDeck(recent: ReviewCard[], n: number, lang: 'zh' | 'en', cfg: Config): Promise<Deck> {
  if (!recent.length) throw new Error('NO_CHANGES');
  const changes = describeChanges(recent.slice(-8), 9000);
  const prompt = [
    'Below are code changes an AI coding agent just made in a developer\'s project.',
    `Write ${n} flashcards in ${LANG_NAME[lang]} that help the developer genuinely understand these changes: what changed, why it was likely needed, the concepts and APIs involved, and risks worth checking.`,
    'Questions must be answerable from the changes shown plus general programming knowledge. Refer to file and function names where it helps. Answers: 1-3 sentences.',
    '<changes>',
    changes.trim(),
    '</changes>',
    FORMAT,
  ].join('\n');
  const cards = cardsFrom(await complete(prompt, cfg));
  // The time on the user's clock (toISOString would give UTC: 8 hours off in Singapore).
  const d = new Date();
  const day = `${localDay(d.getTime())} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const title = lang === 'zh' ? `看懂最近的改动 · ${day}` : `Recent changes · ${day}`;
  return toDeck(`changes-${Date.now().toString(36)}`, title, cards);
}
