import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, undoLastDraw } from '../src/core/state.js';
import {
  draw,
  getEligibleItems,
  getEnabledItems,
  getOdds,
} from '../src/core/draw.js';
import { LIMITS } from '../src/core/constants.js';

const ITEMS = [
  { id: 'a', label: 'A', weight: 1, enabled: true },
  { id: 'b', label: 'B', weight: 3, enabled: true },
  { id: 'c', label: 'C', weight: 1, enabled: true },
];

function baseState(settings = {}) {
  return createInitialState({ items: ITEMS, settings: { noRepeat: true, ...settings } });
}

const constantRng = (value) => () => value;

test('单抽会按权重落在对应候选上', () => {
  const state = baseState({ noRepeat: false, count: 1 });
  assert.equal(draw(state, 1, { rng: constantRng(0.1), now: 1 }).entry.winners[0].id, 'a');
  assert.equal(draw(state, 1, { rng: constantRng(0.5), now: 1 }).entry.winners[0].id, 'b');
  assert.equal(draw(state, 1, { rng: constantRng(0.9), now: 1 }).entry.winners[0].id, 'c');
});

test('没有启用候选时返回 NO_CANDIDATES', () => {
  const state = createInitialState({ items: [{ id: 'a', label: 'A', enabled: false }] });
  const result = draw(state, 1, { rng: constantRng(0.5) });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'NO_CANDIDATES');
  assert.equal(result.state, state);
});

test('不重复模式逐个消耗候选，用完后自动开启新一轮', () => {
  let state = baseState();
  const ids = [];

  for (let i = 0; i < 3; i += 1) {
    const result = draw(state, 1, { rng: constantRng(0.5), now: i + 1 });
    assert.equal(result.ok, true);
    assert.equal(result.entry.resetRound, false);
    ids.push(result.entry.winners[0].id);
    state = result.state;
  }

  assert.deepEqual(ids, ['b', 'c', 'a']);
  assert.deepEqual(state.drawnIds, ['b', 'c', 'a']);
  assert.deepEqual(getEligibleItems(state), []);
  assert.equal(getOdds(state).size, 0);

  // 第 4 次会自动重开一轮，并记录重开前的完整轮次快照。
  const restarted = draw(state, 1, { rng: constantRng(0.5), now: 99 });
  assert.equal(restarted.entry.resetRound, true);
  assert.deepEqual(restarted.entry.drawnBefore, ['b', 'c', 'a']);
  assert.deepEqual(restarted.state.drawnIds, [restarted.entry.winners[0].id]);
  assert.equal(restarted.state.drawnIds.length, 1);
  assert.equal(restarted.state.history.length, 4);
});

test('可重复模式不会推进轮次，也不限制跨次重复', () => {
  const state = baseState({ noRepeat: false });
  const first = draw(state, 1, { rng: constantRng(0.5), now: 1 });
  const second = draw(first.state, 1, { rng: constantRng(0.5), now: 2 });

  assert.equal(first.entry.winners[0].id, 'b');
  assert.equal(second.entry.winners[0].id, 'b');
  assert.equal(first.entry.noRepeat, false);
  assert.deepEqual(first.state.drawnIds, []);
  assert.deepEqual(second.state.drawnIds, []);
  assert.equal(second.state.history.length, 2);
});

test('一次抽取多个时内部不放回，数量超过可抽数会自动缩减', () => {
  const state = baseState({ noRepeat: false, count: 5 });
  const result = draw(state, 5, { rng: constantRng(0.5), now: 1 });

  assert.equal(result.entry.winners.length, 3);
  assert.equal(new Set(result.entry.winners.map((winner) => winner.id)).size, 3);
  assert.equal(result.entry.requestedCount, 5);
  assert.equal(result.shortfall, 2);
  assert.equal(result.state.drawnIds.length, 0);
});

test('不重复模式下多抽会占用本轮名额，且总数不会超过剩余候选', () => {
  let state = baseState();
  const first = draw(state, 2, { rng: constantRng(0.1), now: 1 });
  assert.equal(first.entry.winners.length, 2);
  assert.equal(first.state.drawnIds.length, 2);
  state = first.state;

  assert.equal(getEligibleItems(state).length, 1);
  const second = draw(state, 3, { rng: constantRng(0.1), now: 2 });
  assert.equal(second.entry.winners.length, 1);
  assert.equal(second.shortfall, 2);
  assert.equal(second.entry.resetRound, false);
  assert.equal(second.state.drawnIds.length, 3);
});

test('停用候选不会被抽中，也不会出现在可抽集合与概率中', () => {
  const state = createInitialState({
    items: [
      { id: 'a', label: 'A', weight: 1, enabled: true },
      { id: 'b', label: 'B', weight: 99, enabled: false },
    ],
    settings: { noRepeat: false },
  });

  for (let i = 0; i < 20; i += 1) {
    const result = draw(state, 1, { rng: () => i / 20, now: 1 });
    assert.equal(result.entry.winners[0].id, 'a');
  }
  assert.equal(getEnabledItems(state).length, 1);
  assert.equal(getEligibleItems(state)[0].id, 'a');
  assert.equal(getOdds(state).get('a'), 1);
  assert.equal(getOdds(state).has('b'), false);
});

test('getOdds 在不重复模式下排除已抽中候选，剩余概率重新归一', () => {
  const state = { ...baseState(), drawnIds: ['a'] };
  const odds = getOdds(state);

  assert.equal(odds.has('a'), false);
  assert.equal(odds.get('b'), 0.75);
  assert.equal(odds.get('c'), 0.25);

  let total = 0;
  for (const value of odds.values()) total += value;
  assert.ok(Math.abs(total - 1) < 1e-12);
});

test('抽取历史最多保留 60 条', () => {
  let state = baseState({ noRepeat: false });
  for (let i = 0; i < LIMITS.HISTORY + 7; i += 1) {
    state = draw(state, 1, { rng: constantRng(0.5), now: i + 1 }).state;
  }
  assert.equal(state.history.length, LIMITS.HISTORY);
  assert.equal(state.history[0].at, 8);
  assert.equal(state.history.at(-1).at, LIMITS.HISTORY + 7);
});

test('撤销抽取会恢复上一抽之前的轮次快照', () => {
  let state = baseState();
  state = draw(state, 1, { rng: constantRng(0.5), now: 1 }).state;
  state = draw(state, 1, { rng: constantRng(0.5), now: 2 }).state;
  state = draw(state, 1, { rng: constantRng(0.5), now: 3 }).state;
  const beforeReset = state;
  assert.deepEqual(beforeReset.drawnIds, ['b', 'c', 'a']);

  const resetDraw = draw(state, 1, { rng: constantRng(0.5), now: 4 });
  assert.equal(resetDraw.entry.resetRound, true);
  const undone = undoLastDraw(resetDraw.state);
  assert.equal(undone.ok, true);
  assert.deepEqual(undone.state.drawnIds, ['b', 'c', 'a']);
  assert.equal(undone.state.history.length, 3);

  const undoneAgain = undoLastDraw(undone.state);
  assert.deepEqual(undoneAgain.state.drawnIds, ['b', 'c']);
  assert.equal(undoneAgain.state.history.length, 2);
});

test('在历史中保留抽中时的名称和权重快照', () => {
  const state = baseState();
  const result = draw(state, 2, { rng: constantRng(0.1), now: 123, entryId: 'fixed' });
  assert.equal(result.entry.id, 'fixed');
  assert.equal(result.entry.at, 123);
  for (const winner of result.entry.winners) {
    const original = state.items.find((item) => item.id === winner.id);
    assert.equal(winner.label, original.label);
    assert.equal(winner.weight, original.weight);
  }
});
