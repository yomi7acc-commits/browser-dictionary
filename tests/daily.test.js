import assert from 'node:assert/strict';
import test from 'node:test';
import { nextDayStart, normalizeSites } from '../src/daily.js';

test('日付は朝4時に切り替わる', () => {
  const at = (...args) => new Date(...args).getTime();
  assert.equal(nextDayStart(at(2026, 11, 31, 23, 0)), at(2027, 0, 1, 4));
  assert.equal(nextDayStart(at(2027, 0, 1, 3, 59)), at(2027, 0, 1, 4));
  assert.equal(nextDayStart(at(2027, 0, 1, 4, 0)), at(2027, 0, 2, 4));
});

test('サイトの入力を揃える', () => {
  assert.deepEqual(
    normalizeSites(['https://www.YouTube.com/watch?v=1', ' x.com ', 'x.com', '', 'a b']),
    ['youtube.com', 'x.com'],
  );
});
