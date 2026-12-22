import test from 'node:test';
import assert from 'node:assert/strict';
import {
  coerceWeight,
  createCandidate,
  parseBulkText,
  sanitizeLabel,
} from '../src/core/pool.js';
import { LIMITS } from '../src/core/constants.js';

test('sanitizeLabel 清理空白、控制字符并截断长度', () => {
  assert.equal(sanitizeLabel('  火  锅  '), '火 锅');
  assert.equal(sanitizeLabel('a\u0000b\nc'), 'a b c');
  assert.equal(sanitizeLabel('   '), '');
  assert.equal(Array.from(sanitizeLabel('长'.repeat(40))).length, LIMITS.LABEL_LENGTH);
});

test('coerceWeight 把权重限制在 1–99 的整数范围', () => {
  assert.equal(coerceWeight(3), 3);
  assert.equal(coerceWeight('7'), 7);
  assert.equal(coerceWeight(0), 1);
  assert.equal(coerceWeight(-5), 1);
  assert.equal(coerceWeight(1000), 99);
  assert.equal(coerceWeight(2.6), 3);
  assert.equal(coerceWeight('abc', 5), 5);
  assert.equal(coerceWeight('', 5), 5);
  assert.equal(coerceWeight('   ', 5), 5);
});

test('parseBulkText 支持分隔符、权重、列表前缀和重名处理', () => {
  const text = [
    '  火锅 | 3  ',
    '- 烧烤',
    '1. 日料',
    '寿司 ｜ 2',
    '咖啡\t4',
    '火锅',
    '坏权重 | abc',
    '| 5',
    '',
  ].join('\n');

  const { entries, warnings, duplicates } = parseBulkText(text);

  assert.deepEqual(entries, [
    { label: '火锅', weight: 3 },
    { label: '烧烤', weight: 1 },
    { label: '日料', weight: 1 },
    { label: '寿司', weight: 2 },
    { label: '咖啡', weight: 4 },
    { label: '坏权重', weight: 1 },
  ]);
  assert.equal(duplicates, 1);
  assert.ok(warnings.some((warning) => warning.includes('缺少名称')));
  assert.ok(warnings.some((warning) => warning.includes('权重无效')));
  assert.ok(warnings.some((warning) => warning.includes('重名')));
});

test('parseBulkText 不会误删看似序号的名称', () => {
  const { entries } = parseBulkText('1.5升可乐\n1号选手\n3.14');
  assert.deepEqual(
    entries.map((entry) => entry.label),
    ['1.5升可乐', '1号选手', '3.14'],
  );
});

test('parseBulkText 遵守候选数量上限', () => {
  const lines = Array.from({ length: LIMITS.ITEMS + 5 }, (_, index) => `候选${index + 1}`);
  const { entries, warnings } = parseBulkText(lines.join('\n'));

  assert.equal(entries.length, LIMITS.ITEMS);
  assert.ok(warnings.some((warning) => warning.includes('上限')));
});

test('createCandidate 会清洗名称与权重', () => {
  const item = createCandidate({ label: '  奶茶  ', weight: 200 });
  assert.equal(item.label, '奶茶');
  assert.equal(item.weight, 99);
  assert.equal(item.enabled, true);
  assert.throws(() => createCandidate({ label: '   ' }));
});
