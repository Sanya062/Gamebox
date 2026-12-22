import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addCandidate,
  createInitialState,
  normalizeState,
  removeCandidate,
  replaceCandidates,
  resetCandidates,
  resetRound,
  setAllCandidatesEnabled,
  setDrawCount,
  setNoRepeat,
  setTheme,
  updateCandidate,
  undoLastDraw,
} from '../src/core/state.js';
import { LIMITS } from '../src/core/constants.js';

function makeState(items, settings = {}) {
  return createInitialState({ items, settings });
}

test('createInitialState 补齐默认设置并规范化候选', () => {
  const state = makeState(
    [
      { id: 'a', label: ' 火锅 ', weight: 200 },
      { id: 'b', label: '火锅', weight: 1 },
      { id: 'b', label: '烧烤', weight: '3', enabled: false },
    ],
    { count: 99, theme: 'neon', extra: 'ignored' },
  );

  assert.equal(state.version, 1);
  assert.deepEqual(
    state.items.map((item) => [item.label, item.weight, item.enabled]),
    [
      ['火锅', 99, true],
      ['烧烤', 3, false],
    ],
  );
  assert.deepEqual(state.settings, {
    noRepeat: true,
    sound: true,
    theme: 'light',
    count: LIMITS.DRAW_MAX,
  });
  assert.deepEqual(state.drawnIds, []);
  assert.deepEqual(state.history, []);
});

test('addCandidate 拒绝空名称和重名，并遵守数量上限', () => {
  const base = makeState([{ id: 'a', label: 'Tea', weight: 1 }]);

  assert.equal(addCandidate(base, { label: '   ' }).error, 'EMPTY_LABEL');
  assert.equal(addCandidate(base, { label: 'tea' }).error, 'DUPLICATE_LABEL');

  const added = addCandidate(base, { label: '咖啡', weight: 3 });
  assert.equal(added.ok, true);
  assert.equal(added.item.label, '咖啡');
  assert.equal(added.item.weight, 3);
  assert.equal(added.state.items.length, 2);
  assert.equal(base.items.length, 1, '不应修改原状态');

  const fullItems = Array.from({ length: LIMITS.ITEMS }, (_, index) => ({
    id: `i${index}`,
    label: `候选${index}`,
  }));
  const full = makeState(fullItems);
  assert.equal(addCandidate(full, { label: '多出来的' }).error, 'ITEM_LIMIT');
});

test('updateCandidate 处理改名、重名、权重与停用', () => {
  const base = {
    ...makeState([
      { id: 'a', label: '火锅', weight: 1 },
      { id: 'b', label: '烧烤', weight: 1 },
      { id: 'c', label: '日料', weight: 1 },
    ]),
    drawnIds: ['a', 'b'],
  };

  assert.equal(updateCandidate(base, 'a', { label: '   ' }).error, 'EMPTY_LABEL');
  assert.equal(updateCandidate(base, 'a', { label: '烧烤' }).error, 'DUPLICATE_LABEL');
  assert.equal(updateCandidate(base, 'missing', { label: 'x' }).error, 'NOT_FOUND');

  const renamed = updateCandidate(base, 'a', { label: '寿司', weight: 500 });
  assert.equal(renamed.state.items[0].label, '寿司');
  assert.equal(renamed.state.items[0].weight, 99);

  const disabled = updateCandidate(base, 'a', { enabled: false });
  assert.equal(disabled.state.items[0].enabled, false);
  assert.deepEqual(disabled.state.drawnIds, ['b']);

  // 停用后再启用不会自动回到本轮，因为停用时已经移出本轮进度。
  const reenabled = updateCandidate(disabled.state, 'a', { enabled: true });
  assert.deepEqual(reenabled.state.drawnIds, ['b']);
});

test('removeCandidate 同步清理抽中进度', () => {
  const base = {
    ...makeState([
      { id: 'a', label: '火锅' },
      { id: 'b', label: '烧烤' },
    ]),
    drawnIds: ['a'],
  };

  const removed = removeCandidate(base, 'a');
  assert.deepEqual(removed.state.items.map((item) => item.id), ['b']);
  assert.deepEqual(removed.state.drawnIds, []);
  assert.equal(removeCandidate(base, 'missing').error, 'NOT_FOUND');
});

test('批量替换和恢复示例会重置候选池与轮次，但保留设置与历史', () => {
  const base = {
    ...makeState([{ id: 'a', label: '旧候选' }], { count: 2 }),
    drawnIds: ['a'],
    history: [{ id: 'd1', at: 1, winners: [{ id: 'a', label: '旧候选' }] }],
  };

  const replaced = replaceCandidates(base, [
    { label: '新候选', weight: 2 },
    { label: '新候选', weight: 3 },
    { label: '另一个' },
  ]);
  assert.equal(replaced.ok, true);
  assert.deepEqual(
    replaced.state.items.map((item) => item.label),
    ['新候选', '另一个'],
  );
  assert.deepEqual(replaced.state.drawnIds, []);
  assert.equal(replaced.state.settings.count, 2);
  assert.equal(replaced.state.history.length, 1);
  assert.notEqual(replaced.state.items[0].id, 'a');

  const restored = resetCandidates(base, [
    { id: 'sample', label: '示例', weight: 1, enabled: true },
  ]);
  assert.deepEqual(restored.state.items.map((item) => item.label), ['示例']);
  assert.deepEqual(restored.state.drawnIds, []);
});

test('setAllCandidatesEnabled、setNoRepeat、resetRound 的轮次语义', () => {
  const base = {
    ...makeState([
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B', enabled: false },
    ]),
    drawnIds: ['a'],
  };

  const allOn = setAllCandidatesEnabled(base, true);
  assert.ok(allOn.state.items.every((item) => item.enabled));
  assert.deepEqual(allOn.state.drawnIds, ['a']);

  const allOff = setAllCandidatesEnabled(base, false);
  assert.ok(allOff.state.items.every((item) => !item.enabled));
  assert.deepEqual(allOff.state.drawnIds, []);

  const off = setNoRepeat(base, false);
  assert.equal(off.state.settings.noRepeat, false);
  assert.deepEqual(off.state.drawnIds, []);

  const on = setNoRepeat(off.state, true);
  assert.equal(on.state.settings.noRepeat, true);
  assert.deepEqual(on.state.drawnIds, []);

  const reopened = resetRound(base);
  assert.deepEqual(reopened.state.drawnIds, []);
  assert.deepEqual(base.drawnIds, ['a']);
});

test('设置函数校验范围和主题值', () => {
  const base = makeState([]);
  assert.equal(setDrawCount(base, 3).state.settings.count, 3);
  assert.equal(setDrawCount(base, 0).state.settings.count, 1);
  assert.equal(setDrawCount(base, 99).state.settings.count, 5);
  assert.equal(setTheme(base, 'dark').state.settings.theme, 'dark');
  assert.equal(setTheme(base, 'neon').error, 'INVALID_THEME');
});

test('normalizeState 拒绝结构性损坏，修复可恢复的问题', () => {
  assert.equal(normalizeState(null), null);
  assert.equal(normalizeState({ version: 2, items: [] }), null);
  assert.equal(normalizeState({ version: 1, items: 'oops' }), null);

  const repaired = normalizeState({
    version: 1,
    items: [
      { id: 'a', label: ' 火锅 ', weight: 5, enabled: true },
      { id: 'a', label: '烧烤', weight: 2, enabled: false },
      { id: 'c', label: '', weight: 1 },
    ],
    settings: { noRepeat: false, count: 42, theme: 'unknown' },
    drawnIds: ['a', 'ghost'],
    history: [
      null,
      { id: 'bad', at: 1, winners: [] },
      {
        id: 'ok',
        at: 123,
        winners: [{ id: 'a', label: '火锅' }],
        drawnBefore: ['x', 'x'],
      },
      { id: 'nope', at: 'not-a-number', winners: [{ label: '火锅' }] },
    ],
  });

  assert.deepEqual(repaired.items.map((item) => item.label), ['火锅', '烧烤']);
  assert.equal(repaired.items[0].id, 'a');
  assert.notEqual(repaired.items[1].id, 'a', '重复 ID 必须被重新生成');
  assert.equal(new Set(repaired.items.map((item) => item.id)).size, 2);
  assert.deepEqual(repaired.drawnIds, [], 'noRepeat=false 时不保留轮次进度');
  assert.equal(repaired.settings.noRepeat, false);
  assert.equal(repaired.settings.count, 5);
  assert.equal(repaired.settings.theme, 'light');
  assert.equal(repaired.history.length, 1);
  assert.equal(repaired.history[0].winners[0].label, '火锅');
  assert.deepEqual(repaired.history[0].drawnBefore, ['x']);
});

test('normalizeState 只保留最近 60 条历史', () => {
  const history = Array.from({ length: LIMITS.HISTORY + 12 }, (_, index) => ({
    id: `d${index}`,
    at: index + 1,
    winners: [{ id: 'a', label: 'A' }],
  }));
  const state = normalizeState({ version: 1, items: [{ id: 'a', label: 'A' }], history });
  assert.equal(state.history.length, LIMITS.HISTORY);
  assert.equal(state.history[0].id, 'd12');
  assert.equal(state.history.at(-1).id, `d${LIMITS.HISTORY + 11}`);
});

test('undoLastDraw 清空历史时返回错误', () => {
  const result = undoLastDraw(makeState([]));
  assert.equal(result.ok, false);
  assert.equal(result.error, 'NOTHING_TO_UNDO');
});
