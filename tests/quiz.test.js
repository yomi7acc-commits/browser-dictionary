import assert from 'node:assert/strict';
import test from 'node:test';
import { buildQuiz, grade, pickWords, review, shortGloss } from '../src/quiz.js';

const item = (word, pos, meanings, extra = {}) =>
  ({ word, pos, pron: '', meanings, dueAt: 0, streak: 0, right: 0, wrong: 0, ...extra });
const items = [
  item('book', '名詞', ['本,書物']),
  item('book', '動詞', ['〈座席・部屋など〉を予約する']),
  item('happy', '形容詞', ['幸福な,幸せな']),
];
const fillers = [
  item('volume', '名詞', ['本,巻']), item('dog', '名詞', ['犬']),
  item('run', '動詞', ['走る']), item('red', '形容詞', ['赤い']),
];

test('4択に正解が1つだけあり、同じ語の別の意味は混ざらない', () => {
  for (let i = 0; i < 200; i++) {
    for (const q of buildQuiz(items, fillers, { count: 5 }).questions) {
      assert.equal(new Set(q.options).size, 4);
      assert.ok(q.options.includes(q.answer));
      assert.ok(q.posOptions.includes(q.pos));
      if (q.word === 'book') {
        assert.ok(!q.options.includes('本、巻'));
        assert.equal(q.options.filter((o) => /書物|予約/.test(o)).length, 1);
      }
    }
  }
});

test('意味と品詞の両方が合って正解', () => {
  const q = { answer: '本', pos: '名詞', posOptions: ['名詞', '動詞'] };
  assert.equal(grade(q, '本', '名詞').correct, true);
  assert.equal(grade(q, '本', '動詞').correct, false);
  assert.equal(grade(q, '犬', '名詞').correct, false);
  assert.equal(grade({ ...q, posOptions: [] }, '本', null).correct, true);
});

test('間違えた語を優先し、正解した語は後に回す', () => {
  const now = 1e12;
  const wrong = review(item('a', '名詞', ['あ']), false, now);
  const fresh = item('b', '名詞', ['い'], { dueAt: now });
  const right = review(item('c', '名詞', ['う']), true, now);
  assert.deepEqual(pickWords([right, fresh, wrong], 3, { now }).map((i) => i.word), ['a', 'b', 'c']);
});

test('昔の単語をランダムな数だけ混ぜる', () => {
  const day = 864e5;
  const now = 1000 * day;
  const recent = Array.from({ length: 20 }, (_, i) =>
    item(`new${i}`, '名詞', [`新${i}`], { addedAt: now - day, dueAt: now - day }));
  // 覚えたので復習時期はまだ先
  const old = Array.from({ length: 6 }, (_, i) =>
    item(`old${i}`, '名詞', [`旧${i}`], { addedAt: now - 60 * day, lastAt: now - (i + 2) * day, dueAt: now + 20 * day }));
  const counts = [];
  for (let i = 0; i < 2000; i++) {
    const picked = pickWords([...recent, ...old], 5, { now }).map((p) => p.word);
    assert.equal(new Set(picked).size, 5);
    counts.push(picked.filter((w) => w.startsWith('old')).length);
  }
  for (const n of [0, 1, 2]) assert.ok(counts.includes(n), `${n}問の回`);
  const average = counts.reduce((a, b) => a + b) / counts.length;
  assert.ok(average > 0.85 && average < 1.15, `平均${average}問`);

  // 抽選に当たったら、しばらく出ていない語から選ぶ
  const seen = new Set();
  for (let i = 0; i < 300; i++) {
    pickWords([...recent, ...old], 1, { now }).forEach((p) => seen.add(p.word));
  }
  assert.deepEqual([...seen].filter((w) => w.startsWith('old')).sort(), ['old3', 'old4', 'old5']);
  assert.equal(pickWords(recent, 5, { now }).length, 5);
  assert.equal(pickWords(old, 5, { now }).length, 5);
  assert.equal(pickWords(old.slice(0, 2), 5, { now }).length, 2);
});

test('短い訳', () => {
  assert.equal(shortGloss(items[0]), '本、書物');
  assert.equal(shortGloss(item('good', '形容詞', ['(good,niceと違い)よい,a good boy'])), '(～,niceと違い)よい、a ～ boy');
});
