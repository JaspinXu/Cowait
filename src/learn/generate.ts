/** AI-generated decks: any topic you want to learn, or "understand what Claude just changed". */
import type { Config } from '../config.js';
import { localDay, type ReviewCard } from '../engine/state.js';
import { diffText, editDiff } from '../engine/diff.js';
import { AiError, complete, type Reply } from './llm.js';
import type { Deck } from './decks.js';
import { safeText } from '../events.js';

const LANG_NAME = { zh: 'Simplified Chinese', en: 'English' } as const;

type QA = { q: string; a: string };

const usable = (arr: any[]): QA[] =>
  arr.filter((c: any) => c && typeof c.q === 'string' && typeof c.a === 'string' && c.q.trim() && c.a.trim())// The model's text is drawn in the terminal, and a repository's own text can steer the model:
    // escape sequences become a visible ␛, like everything else Cowait shows.
    .map((c: any) => ({ q: safeText(c.q.trim(), true), a: safeText(c.a.trim(), true) }));

/** Raw line breaks and tabs inside a JSON string are invalid JSON but models write them: turn them into escapes. */
function fixControlChars(text: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      else if (ch === '\n') { out += '\\n'; continue; }
      else if (ch === '\r') continue;
      else if (ch === '\t') { out += '\\t'; continue; }
    } else if (ch === '"') inString = true;
    out += ch;
  }
  return out;
}

export function parseCards(text: string): QA[] {
  // The array can be preceded by prose with its own brackets ("[note]"): try each "[" that opens an object.
  const end = text.lastIndexOf(']');
  let last: unknown = new Error('No JSON array in model output');
  for (let start = text.indexOf('['); start >= 0 && start < end; start = text.indexOf('[', start + 1)) {
    if (!/^\[\s*[{\]]/.test(text.slice(start, start + 20))) continue;
    const body = text.slice(start, end + 1);
    for (const candidate of [body, fixControlChars(body).replace(/,(\s*[\]}])/g, '$1')]) {
      try {
        const arr = JSON.parse(candidate);
        if (!Array.isArray(arr)) throw new Error('Model output is not an array');
        const cards = usable(arr);
        if (cards.length) return cards;
        last = new Error('Model returned no usable cards');
      } catch (e) {
        last = e;
      }
    }
  }
  // Whole objects out of a damaged array beat an error message.
  const rescued = wholeCards(text);
  if (rescued.length) return rescued;
  throw last instanceof Error ? last : new Error(String(last));
}

/** The cards that came through whole in a JSON array cut off partway (the answer hit max_tokens). */
export function wholeCards(text: string): QA[] {
  const clean = fixControlChars(text);
  const match = /\[\s*\{/.exec(clean);
  if (!match) return [];
  const start = match.index;
  const found: any[] = [];
  let depth = 0;
  let from = -1;
  let inString = false;
  let escaped = false;
  for (let i = start + 1; i < clean.length; i++) {
    const ch = clean[i];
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
          found.push(JSON.parse(clean.slice(from, i + 1)));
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

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9_]+|[一-鿿]/g) ?? []);
const similar = (a: string, b: string) => {
  const A = words(a);
  const B = words(b);
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  return shared / (A.size + B.size - shared || 1) > 0.6;
};

/**
 * Markdown does not render in a terminal: drop code fences and bold marks, and backticks that don't
 * pair up (paired ones mark code, which the Learn tab draws in a colour). Also drop cards that repeat
 * an earlier question, and any past what was asked for.
 */
export function tidy(cards: QA[], n: number): QA[] {
  const plain = (x: string) => {
    const s = x.replace(/```[a-z]*\n?/g, '').replace(/\*\*([^*]+)\*\*/g, '$1');
    return (s.split('`').length % 2 === 1 ? s : s.replace(/`/g, '')).replace(/\s+/g, ' ').trim();
  };
  const out: QA[] = [];
  for (const c of cards) {
    const card = { q: plain(c.q), a: plain(c.a) };
    if (card.q && card.a && !out.some((o) => similar(o.q, card.q))) out.push(card);
  }
  return out.slice(0, n);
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

const LIMITS = {
  zh: 'Question: one sentence, at most 40 Chinese characters. Answer: at most 2 sentences and 80 Chinese characters.',
  en: 'Question: one sentence, at most 18 words. Answer: at most 2 sentences and 35 words.',
} as const;
// Measured on real decks (2026-12-08): these limits took answers from 4.4 to 3.0 lines in the panel,
// with no card over 9 lines, and the code decks' accuracy from 3.9 to 4.4 (of 5, judged by a model).
const STYLE = 'Plain text only: no markdown except backticks around code names (files, functions, variables, commands); no bold, no numbering, no bullet lists. Never write "presumably", "probably" or "likely": say only what you are sure of.';

const FORMAT = 'Respond with ONLY a JSON array, no prose before or after: [{"q": "question", "a": "answer"}]';

export async function generateTopicDeck(topic: string, n: number, lang: 'zh' | 'en', cfg: Config): Promise<Deck> {
  const prompt = [
    'You write flashcards for a software developer who studies in short bursts (30 seconds to 3 minutes) while waiting for an AI coding agent to finish.',
    `Topic: "${topic}"`,
    `Write ${n} flashcards in ${LANG_NAME[lang]}. Order them from fundamentals to deeper ideas.`,
    'One idea per card, no two cards on the same idea. If the topic is ambiguous, read it as a software-development topic.',
    `${LIMITS[lang]} ${STYLE}`,
    FORMAT,
  ].join('\n');
  const cards = tidy(cardsFrom(await complete(prompt, cfg)), n);
  if (!cards.length) throw new Error('Model returned no usable cards');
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
    for (const e of [c, ...(c.more ?? [])].reverse()) {
      if (e.rest) continue; // names only
      const room = budget - out.length;
      if (room < 200) return out.trimEnd();
      // diffText may add "\n…\n" after cutting, and we add a newline: keep 5 characters spare.
      out += diffText(c.file, editDiff(e).filter((d) => !d.out), Math.min(1500, room - 5)) + '\n';
    }
  }
  return out.trimEnd();
}

/** Which changes a deck was written from: the cards and how many edits each held. */
export function changesKey(cards: ReviewCard[]): string {
  return cards.map((c) => `${c.id}:${1 + (c.more?.length ?? 0)}`).join('|');
}

export async function generateCodebaseDeck(recent: ReviewCard[], n: number, lang: 'zh' | 'en', cfg: Config): Promise<Deck> {
  if (!recent.length) throw new Error('NO_CHANGES');
  // All of them, tests and translations too: leaving those out gave the model less context and
  // made its cards less grounded in the evaluation.
  const changes = describeChanges(recent.slice(-8), 9000);
  const prompt = [
    'Below are code changes an AI coding agent just made in a developer\'s project.',
    `Write up to ${n} flashcards in ${LANG_NAME[lang]} that help the developer understand what changed and why it matters.`,
    'Pick the few changes that matter most (behavior, design decisions, concepts and APIs involved, risks or edge cases a reviewer should check) and ask about the idea behind each one, not the line-by-line edit. Skip tests, scripts, config, translations, renames and formatting unless they teach something. Fewer good cards beat padding: never write two cards about the same change.',
    'Use only names (files, functions, constants) that appear in the changes; never invent one. Everything in an answer must be visible in the diff or be general programming knowledge. Never guess the developer intent: if the why is not visible, ask about the mechanism or the risk instead.',
    `${LIMITS[lang]} ${STYLE}`,
    '<changes>',
    changes.trim(),
    '</changes>',
    FORMAT,
  ].join('\n');
  const cards = tidy(cardsFrom(await complete(prompt, cfg)), n);
  if (!cards.length) throw new Error('Model returned no usable cards');
  // The time on the user's clock (toISOString would give UTC: 8 hours off in Singapore).
  const d = new Date();
  const day = `${localDay(d.getTime())} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const title = lang === 'zh' ? `看懂最近的改动 · ${day}` : `Recent changes · ${day}`;
  return { ...toDeck(`changes-${Date.now().toString(36)}`, title, cards), source: changesKey(recent) };
}
