import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { cleanText, createDictionary } from '../src/dictionary.js';

const dict = createDictionary((l) => readFile(new URL(`../data/${l}.txt`, import.meta.url), 'utf8'));
const first = async (word, opts) => (await dict.lookup(word, opts))[0];
const words = async (word, opts) => (await dict.lookup(word, opts)).map((e) => e.word);

test('品詞ごとにまとめる', async () => {
  const book = await first('book');
  assert.deepEqual(book.groups.map((g) => g.pos), ['名詞', '動詞']);
  assert.equal(book.groups[0].meanings[0], '本,書物');
  assert.equal(book.groups[0].pron, 'búk');
});

test('品詞で発音が変わる語', async () => {
  const { groups } = await first('record');
  const pron = Object.fromEntries(groups.map((g) => [g.pos, g.pron]));
  assert.equal(pron['名詞'], 'rékərd');
  assert.equal(pron['動詞'], 'rikɔ́ːrd');
});

test('変化形から原形を引く', async () => {
  for (const [form, base] of [
    ['children', 'child'], ['went', 'go'], ['books', 'book'], ['studies', 'study'],
    ['stopped', 'stop'], ['was', 'be'], ['boxes', 'box'], ['happiest', 'happy'],
  ]) assert.equal((await first(form)).word, base, form);
  assert.deepEqual((await words('leaves')).slice(0, 2), ['leaf', 'leave']);
  assert.ok((await words('left')).includes('left'));
  assert.ok((await words('running')).includes('run'));
  assert.ok((await words('making')).includes('make'));
  assert.ok(!(await words('number')).includes('numb'));
});

test('大文字の扱い', async () => {
  assert.equal((await first('Can', { sentenceStart: true })).word, 'can');
  assert.equal((await first('China')).word, 'China');
  assert.equal((await first('HAPPY')).word, 'happy');
});

test('参照・所有格・短縮形・未収録', async () => {
  assert.ok((await first('optimal')).groups[0].meanings.length);
  assert.equal((await first('teacher’s')).word, 'teacher');
  assert.equal((await first("don't")).word, "don't");
  assert.deepEqual(await words('qwzzx'), []);
  assert.deepEqual(await words('constructor'), ['constructor']);
});

test('記号の除去', () => {
  assert.equal(
    cleanText('《U》【ǽpəθi】(…に対する)無感動,『冷淡』(indifference)《+『to』(『toward』)+『名』》'),
    '(…に対する)無感動,冷淡',
  );
});
