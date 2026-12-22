import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSeededRng,
  weightedPick,
  weightedSampleWithoutReplacement,
} from '../src/core/random.js';

test('固定种子的随机数生成器可复现且落在 [0, 1)', () => {
  const a = createSeededRng(2026);
  const b = createSeededRng(2026);
  const first = Array.from({ length: 20 }, () => a());
  const second = Array.from({ length: 20 }, () => b());

  assert.deepEqual(first, second);
  for (const value of first) {
    assert.ok(value >= 0 && value < 1);
  }
  const other = createSeededRng(7);
  assert.notDeepEqual(first, Array.from({ length: 20 }, () => other()));
});

test('weightedPick 会跳过无权重候选并处理空集合', () => {
  assert.equal(weightedPick([], createSeededRng(1)), null);
  assert.equal(weightedPick([{ id: 'x', weight: 0 }], createSeededRng(1)), null);

  const items = [
    { id: 'zero', weight: 0 },
    { id: 'a', weight: 1 },
  ];
  for (let i = 0; i < 30; i += 1) {
    assert.equal(weightedPick(items, createSeededRng(i + 1)).id, 'a');
  }
});

test('weightedPick 的长期频率与权重成比例', () => {
  const rng = createSeededRng(42);
  const items = [
    { id: 'a', weight: 1 },
    { id: 'b', weight: 2 },
    { id: 'c', weight: 3 },
    { id: 'd', weight: 4 },
  ];
  const counts = Object.fromEntries(items.map((item) => [item.id, 0]));
  const rounds = 60_000;

  for (let i = 0; i < rounds; i += 1) {
    counts[weightedPick(items, rng).id] += 1;
  }

  // 期望比例 0.1 / 0.2 / 0.3 / 0.4；固定种子下留出足够宽的容差。
  assert.ok(Math.abs(counts.a / rounds - 0.1) < 0.02);
  assert.ok(Math.abs(counts.b / rounds - 0.2) < 0.02);
  assert.ok(Math.abs(counts.c / rounds - 0.3) < 0.02);
  assert.ok(Math.abs(counts.d / rounds - 0.4) < 0.02);
});

test('不放回抽样不会重复，数量会被候选数截断', () => {
  const items = [
    { id: 'a', weight: 1 },
    { id: 'b', weight: 1 },
    { id: 'c', weight: 1 },
  ];

  const two = weightedSampleWithoutReplacement(items, 2, createSeededRng(3));
  assert.equal(two.length, 2);
  assert.equal(new Set(two.map((item) => item.id)).size, 2);

  const all = weightedSampleWithoutReplacement(items, 99, createSeededRng(4));
  assert.equal(all.length, 3);
  assert.deepEqual(new Set(all.map((item) => item.id)), new Set(['a', 'b', 'c']));

  assert.deepEqual(weightedSampleWithoutReplacement(items, 0, createSeededRng(5)), []);
});
