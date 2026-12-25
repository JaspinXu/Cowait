import { describe, expect, it } from 'vitest';
import { changedWords } from '../src/engine/words.js';

/** The lines with their changed stretches in brackets. */
function show(del: string[], add: string[]): string[] {
  const m = changedWords(del, add);
  const mark = (s: string, spans: [number, number][] = []) => [...spans].reverse().reduce((t, [a, b]) => `${t.slice(0, a)}[${t.slice(a, b)}]${t.slice(b)}`, s);
  return [...del.map((l, i) => `-${mark(l, m.del[i])}`), ...add.map((l, i) => `+${mark(l, m.add[i])}`)];
}

describe('the changed words of a line', () => {
  it.each([
    ['a number', ['  max: 50,'], ['  max: 10,'], ['-  max: [50],', '+  max: [10],']],
    ['a call wrapped around', ['const a = load(x);'], ['const a = await load(x);'], ['-const a = load(x);', '+const a = [await] load(x);']],
    ['whole identifiers, not letters', ['getUser(id)'], ['getUsers(id)'], ['-[getUser](id)', '+[getUsers](id)']],
    ['indentation', ['  go();'], ['    go();'], ['-  go();', '+  [  ]go();']],
    ['white space at the end', ['go();'], ['go();  '], ['-go();', '+go();[  ]']],
    ['Chinese by the character', ['// 超时时间是五秒'], ['// 超时时间是十秒'], ['-// 超时时间是[五]秒', '+// 超时时间是[十]秒']],
    ['one stretch, not many words', ['throw new Error("no such user");'], ['throw new Error("user not found here");'], ['-throw new Error("[no such] user");', '+throw new Error("user [not found here]");']],
  ])('%s', (_, del, add, want) => {
    expect(show(del, add)).toEqual(want);
  });

  it('says nothing where all of it changed', () => {
    expect(show(['fooBar'], ['fooBaz'])).toEqual(['-fooBar', '+fooBaz']);
  });

  it('leaves two different lines alone', () => {
    expect(show(['import fs from "fs";'], ['export default 42;'])).toEqual(['-import fs from "fs";', '+export default 42;']);
  });

  it('finds the line that was edited among added ones', () => {
    expect(show(['return db.create(req.body);'], ['const input = parse(req.body);', 'if (!input.ok) return 400;', 'return db.create(input.data);'])).toEqual([
      '-return db.create([req].[body]);',
      '+const input = parse(req.body);',
      '+if (!input.ok) return 400;',
      '+return db.create([input].[data]);',
    ]);
  });

  it('knows a long line by what is shown beside the change, however much of it is new', () => {
    const near = '… held before each rewrite that is too large for the log, and';
    const more = 'It is kept for a week and then goes, unless you have asked for something else in the settings.'.repeat(4);
    expect(show([`${near} here.`], [`${near} here. ${more}`])).toEqual([`-${near} here.`, `+${near} here. [${more}]`]);
    // Not those that only stand in the same place.
    expect(show(['… one thing.'], [`… ${more}`])).toEqual(['-… one thing.', `+… ${more}`]);
  });

  it('is quick on a block rewritten whole', () => {
    const block = (w: string) => Array.from({ length: 120 }, (_, i) => `${w}${i} = compute(${i}, options.${w}, { retry: true, timeout: ${i * 10} });`);
    const at = performance.now();
    changedWords(block('a').slice(0, 50), block('b').slice(0, 50));
    changedWords(block('a'), block('b'));
    expect(performance.now() - at).toBeLessThan(1000);
  });

  it('nor on two lines as long as the log takes: then it says nothing', () => {
    const line = (w: string) => Array.from({ length: 4000 }, (_, i) => `${w}${i}`).join(',');
    const at = performance.now();
    expect(changedWords([line('a')], [line('b')])).toEqual({ del: [[]], add: [[]] });
    expect(performance.now() - at).toBeLessThan(500); // it took 7 seconds
    // One word in such a line is found all the same.
    const one = changedWords([line('a')], [line('a').replace('a2000,', 'x,')]);
    expect(one.del[0]).toHaveLength(1);
  });
});
