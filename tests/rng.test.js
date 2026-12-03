/**
 * 可设种子的随机数发生器。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createRng, normalizeSeed } from '../src/sim/rng.js';

test('同一个种子给出完全相同的序列', () => {
  const a = createRng(12345);
  const b = createRng(12345);
  const seqA = [];
  const seqB = [];
  for (let i = 0; i < 1000; i++) {
    seqA.push(a.next());
    seqB.push(b.next());
  }
  assert.deepEqual(seqA, seqB);
  assert.equal(a.state, b.state);
});

test('不同种子给出不同的序列', () => {
  const a = createRng(1);
  const b = createRng(2);
  const seqA = [];
  const seqB = [];
  for (let i = 0; i < 100; i++) {
    seqA.push(a.next());
    seqB.push(b.next());
  }
  assert.notDeepEqual(seqA, seqB);
});

test('取值落在 [0, 1)，且大致均匀', () => {
  const rng = createRng(2026);
  const buckets = new Array(10).fill(0);
  const n = 100000;
  for (let i = 0; i < n; i++) {
    const v = rng.next();
    assert.ok(v >= 0 && v < 1, `越界：${v}`);
    buckets[Math.floor(v * 10)]++;
  }
  for (const count of buckets) {
    assert.ok(Math.abs(count - n / 10) < n / 10 * 0.05, `分布不均：${buckets.join(', ')}`);
  }
});

test('range / int / chance / pick 的范围正确', () => {
  const rng = createRng(7);
  for (let i = 0; i < 5000; i++) {
    const r = rng.range(-3, 5);
    assert.ok(r >= -3 && r < 5);
    const k = rng.int(2, 6);
    assert.ok(Number.isInteger(k) && k >= 2 && k <= 6);
    assert.equal(typeof rng.chance(0.5), 'boolean');
    assert.ok(['a', 'b', 'c'].includes(rng.pick(['a', 'b', 'c'])));
  }
  assert.equal(rng.pick([]), undefined);

  // 边界值确实取得到
  const seen = new Set();
  for (let i = 0; i < 500; i++) seen.add(rng.int(0, 1));
  assert.deepEqual([...seen].sort(), [0, 1]);
});

test('种子归一化：非数字、负数、小数都能安全处理', () => {
  assert.equal(normalizeSeed(0), 0);
  assert.equal(normalizeSeed(-1), 4294967295);
  assert.equal(normalizeSeed(3.9), 3);
  assert.equal(normalizeSeed('abc'), 1);
  assert.equal(normalizeSeed(undefined), 1);
  assert.equal(normalizeSeed(NaN), 1);

  // 种子 0 也能正常工作（不能被当成「没给种子」）
  const a = createRng(0);
  const b = createRng(0);
  assert.equal(a.next(), b.next());
  assert.notEqual(createRng(0).next(), createRng(1).next());
});

test('state 可以读写（存盘 / 回放）', () => {
  const rng = createRng(99);
  rng.next();
  rng.next();
  const saved = rng.state;
  const expected = [rng.next(), rng.next(), rng.next()];

  const restored = createRng(1);
  restored.state = saved;
  assert.deepEqual([restored.next(), restored.next(), restored.next()], expected);
});
