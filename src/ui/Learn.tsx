import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { allDecks, saveDeck, tx, type Deck, type Flashcard } from '../learn/decks.js';
import { nextCard, rate, dueCount, lastRated, type Rating } from '../learn/srs.js';
import { localDay } from '../engine/state.js';
import { ECON } from '../engine/economy.js';
import { track } from '../engine/progress.js';
import { aiErrorText, detectProvider, providerLabel } from '../learn/llm.js';
import { changesKey, generateCodebaseDeck, generateTopicDeck } from '../learn/generate.js';
// Decks saved by older versions (or edited by hand) are drawn through the same filter as new ones.
import { safeText } from '../events.js';
import { t } from '../i18n.js';
import { InputLine, Labeled, Para, fit, useHint, useLine, useRefState, type ModeProps } from './common.js';
import { Click, KEY, pressKey } from './mouse.js';

/**
 * The AI deck being written lives outside the component: Learn unmounts when you switch tabs (or
 * the panel switches to Review for you), and its result, or its failure, must still reach you, and
 * a second `g` must not start another one. Every message gets the next number from `seq`: the
 * newer of Learn's own message and the writer's is the one shown.
 */
let seq = 0;
const writing = { busy: false, msg: '', seq: 0, seen: true };
const watchers = new Set<() => void>();
function setWriting(busy: boolean, msg: string): void {
  Object.assign(writing, { busy, msg, seq: ++seq, seen: false });
  for (const f of watchers) f();
}

export function Learn({ st, update, cfg, lang, active, blocked, width, now, setTyping, setHint }: ModeProps) {
  const [reload, setReload] = useState(0);
  // Read again when the deck changes: `cowait learn` may have just written a new one.
  const decks = useMemo(() => allDecks(), [reload, st.learnDeck]);
  const decksRef = useRef(decks);
  decksRef.current = decks;
  const deckId = st.learnDeck === 'all' || decks.some((d) => d.id === st.learnDeck) ? st.learnDeck : 'all';
  const pool: Deck[] = deckId === 'all' ? decks : decks.filter((d) => d.id === deckId);
  const cards = useMemo(() => {
    const m = new Map<string, { card: Flashcard; deck: Deck }>();
    for (const d of pool) for (const c of d.cards) m.set(c.id, { card: c, deck: d });
    return m;
  }, [pool.map((d) => d.id).join('|'), reload]);
  const ids = [...cards.keys()];

  // Refs too: a fast "space, 2" arrives before React re-renders, and "2" must see the flip.
  const [cur, setCur, curRef] = useRefState<{ id: string; isNew: boolean } | null>(null);
  const [flipped, setFlipped, flippedRef] = useRefState(false);
  // A result already shown once is not shown again when you come back; one still being written is.
  const [own, setOwn] = useState(() => ({ text: '', seq: writing.seen && !writing.busy ? writing.seq : 0 }));
  const setMsg = (text: string) => setOwn({ text, seq: ++seq });
  const [, redraw] = useState(0);
  useEffect(() => {
    const f = () => redraw((x) => x + 1);
    watchers.add(f);
    return () => {
      watchers.delete(f);
    };
  }, []);
  const fromWriter = writing.seq > own.seq;
  const msg = fromWriter ? writing.msg : own.text;
  useEffect(() => {
    if (fromWriter && !writing.busy) writing.seen = true;
  });
  const topic = useLine();
  // When the answer showed: the moment to think about it is counted from the flip.
  const flippedAt = useRef(0);

  // Pick a card whenever there is none (first render, deck switch, after rating).
  useEffect(() => {
    if (!cur || !cards.has(cur.id)) {
      setCur(nextCard(ids, st.srs, Date.now()));
      setFlipped(false);
    }
  }, [cur, deckId, cards]);

  // When nothing was due, look again every so often (cards become due over time).
  useEffect(() => {
    if (cur) return;
    const n = nextCard(ids, st.srs, now);
    if (n) setCur(n);
  }, [Math.floor(now / 15000)]);

  const switchDeck = () => {
    const order = ['all', ...decks.map((d) => d.id)];
    const next = order[(order.indexOf(deckId) + 1) % order.length];
    update((s) => {
      s.learnDeck = next;
    });
    setCur(null);
    setMsg('');
  };

  const doRate = (r: Rating) => {
    if (!curRef.current) return;
    const id = curRef.current.id;
    // Flip-and-rate in a blink is not studying, and a card pays once a day ("again" brings it
    // back in a minute): keep the rating, skip the reward.
    const now = Date.now();
    const quick = now - flippedAt.current < ECON.minStudyMs;
    let repeat = false;
    update((s) => {
      const prev = s.srs[id];
      repeat = !!prev && localDay(lastRated(prev)) === localDay(now);
      s.srs[id] = rate(prev, r, now);
      if (!quick && !repeat) {
        s.energy += ECON.learnCard;
        s.totals.learned++;
        track(s, 'learned');
      }
    });
    setMsg(t(lang, quick ? 'ln_quick' : repeat ? 'ln_repeat' : 'ln_gained', { n: ECON.learnCard }));
    setFlipped(false);
    setCur(null);
  };

  const run = async (make: () => Promise<Deck>) => {
    if (writing.busy) return setMsg(t(lang, 'ln_busy_gen'));
    // Busy from the first moment: two quick presses must not both get past the check above.
    setWriting(true, t(lang, 'ln_generating'));
    const provider = await detectProvider(cfg);
    if (!provider) {
      setWriting(false, t(lang, 'ln_no_provider'));
      return;
    }
    // Say which way: with an API key set, decks are billed to that key.
    setWriting(true, t(lang, 'ln_generating_via', { via: providerLabel(provider, cfg) }));
    try {
      const d = await make();
      saveDeck(d);
      setReload((x) => x + 1);
      update((s) => {
        s.learnDeck = d.id;
      });
      setCur(null);
      setWriting(false, t(lang, 'ln_generated', { t: tx(d.title, lang), n: d.cards.length }));
    } catch (e: any) {
      setWriting(false, t(lang, 'ln_failed', { e: aiErrorText(e, lang) }));
    }
  };

  useInput(
    (input, key) => {
      if (blocked()) return;
      if (topic.isOpen()) {
        topic.handle(
          input,
          key,
          (text) => {
            const q = text.trim();
            setTyping(false);
            if (q) void run(() => generateTopicDeck(q, 12, lang, cfg));
          },
          () => setTyping(false),
        );
        return;
      }
      if (input === 'd') return switchDeck();
      if (input === 't') {
        topic.open();
        setTyping(true);
        return;
      }
      if (input === 'g') {
        if (!st.review.length) return setMsg(t(lang, 'ln_no_changes'));
        const recent = st.review.slice(-8);
        // The same changes again would only give the same questions in other words.
        // From the ref: a deck finished a moment ago is in it even before this handler is replaced.
        const same = !writing.busy && decksRef.current.find((d) => d.source === changesKey(recent));
        if (same) {
          update((s) => {
            s.learnDeck = same.id;
          });
          setCur(null);
          return setMsg(t(lang, 'ln_same_changes', { t: tx(same.title, lang) }));
        }
        return void run(() => generateCodebaseDeck(recent, 8, lang, cfg));
      }
      if (!curRef.current) return;
      if (!flippedRef.current && (input === ' ' || key.return)) {
        flippedAt.current = Date.now();
        return setFlipped(true);
      }
      if (flippedRef.current) {
        if (input === '1') doRate('again');
        else if (input === '2' || input === ' ' || key.return) doRate('good');
        else if (input === '3') doRate('easy');
      }
    },
    { isActive: active },
  );

  const deckTitle = deckId === 'all' ? t(lang, 'ln_all') : safeText(tx(decks.find((d) => d.id === deckId)!.title, lang));
  const due = dueCount(ids, st.srs, now);
  const unseen = ids.filter((id) => !st.srs[id]).length;
  const item = cur ? cards.get(cur.id) : undefined;

  const hint =
    topic.value !== null
      ? t(lang, 'note_hint')
      : item && flipped
        ? t(lang, 'ln_rate')
        : item
          ? fit([t(lang, 'ln_flip'), t(lang, 'ln_flip_short')], width - 12)
          : fit([t(lang, 'ln_keys'), t(lang, 'ln_keys_short')], width - 12);
  useHint(setHint, hint, active);

  const boxW = Math.min(width - 2, 90);
  const inner = boxW - 4; // round border + one column of padding on each side

  return (
    <Box flexDirection="column">
      <Text wrap="truncate-end">
        <Text bold>{t(lang, 'ln_title')}</Text>
        <Text color="gray">
          {'  '}
          {deckTitle} · {t(lang, 'ln_due', { n: due })} · {t(lang, 'ln_new')} {unseen}
        </Text>
      </Text>
      <Text> </Text>
      {item ? (
        // A click on the card flips it, and once flipped rates it "good" (the same as Space).
        <Click flexDirection="column" borderStyle="round" borderColor={flipped ? 'green' : 'cyan'} paddingX={1} width={boxW} onClick={() => pressKey(KEY.space)}>
          <Text color="gray" wrap="truncate-end">
            {safeText(tx(item.deck.title, lang))} · {cur!.isNew ? t(lang, 'ln_new') : t(lang, 'ln_review')}
          </Text>
          <Labeled label={t(lang, 'ln_q') + (lang === 'zh' ? '：' : ': ')} text={safeText(tx(item.card.q, lang), true)} width={inner} labelColor="cyan" code />
          {flipped ? (
            <>
              <Text> </Text>
              <Labeled label={t(lang, 'ln_a') + (lang === 'zh' ? '：' : ': ')} text={safeText(tx(item.card.a, lang), true)} width={inner} labelColor="green" code />
            </>
          ) : null}
        </Click>
      ) : (
        <Box flexDirection="column">
          <Text color="green">{t(lang, 'ln_done')}</Text>
          <Para text={t(lang, 'ln_done_hint')} width={width - 1} color="gray" />
        </Box>
      )}
      {topic.value !== null ? (
        <InputLine prompt={t(lang, 'ln_topic')} value={topic.value} />
      ) : msg ? (
        <Para text={msg} width={width - 1} color="yellow" />
      ) : (
        <Text> </Text>
      )}
    </Box>
  );
}
