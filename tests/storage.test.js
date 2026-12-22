import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../src/core/state.js';
import { STORAGE_KEY } from '../src/core/constants.js';
import { loadState, saveState } from '../src/core/storage.js';

class MemoryStorage {
  constructor(initial = {}) {
    this.data = new Map(Object.entries(initial));
  }

  getItem(key) {
    return this.data.has(key) ? this.data.get(key) : null;
  }

  setItem(key, value) {
    this.data.set(key, String(value));
  }
}

const DEFAULTS = {
  items: [
    { id: 'sample-a', label: '示例 A', weight: 1, enabled: true },
    { id: 'sample-b', label: '示例 B', weight: 2, enabled: true },
  ],
  settings: { count: 2 },
};

test('没有存档时返回初始状态', () => {
  const loaded = loadState(new MemoryStorage(), { defaults: DEFAULTS });
  assert.equal(loaded.status, 'empty');
  assert.deepEqual(loaded.state.items.map((item) => item.label), ['示例 A', '示例 B']);
  assert.equal(loaded.state.settings.count, 2);
  assert.deepEqual(loaded.state.history, []);
});

test('保存后可以完整读回', () => {
  const storage = new MemoryStorage();
  const state = createInitialState(DEFAULTS);
  state.settings.count = 3;
  state.drawnIds = ['sample-a'];
  state.history.push({
    id: 'd1',
    at: 100,
    winners: [{ id: 'sample-a', label: '示例 A', weight: 1 }],
    requestedCount: 1,
    resetRound: false,
    noRepeat: true,
    drawnBefore: [],
  });

  assert.deepEqual(saveState(storage, state), { ok: true });
  const loaded = loadState(storage, { defaults: DEFAULTS });
  assert.equal(loaded.status, 'loaded');
  assert.deepEqual(loaded.state, state);
});

test('损坏的 JSON 会安全回退，不会抛出异常', () => {
  const storage = new MemoryStorage({ [STORAGE_KEY]: '{not json' });
  const loaded = loadState(storage, { defaults: DEFAULTS });
  assert.equal(loaded.status, 'recovered');
  assert.deepEqual(loaded.state.items.map((item) => item.label), ['示例 A', '示例 B']);
});

test('版本不兼容时回退为初始状态', () => {
  const legacy = JSON.stringify({ version: 999, items: [], history: [] });
  const loaded = loadState(new MemoryStorage({ [STORAGE_KEY]: legacy }), { defaults: DEFAULTS });
  assert.equal(loaded.status, 'recovered');
  assert.deepEqual(loaded.state.items.map((item) => item.label), ['示例 A', '示例 B']);
});

test('存储不可用或写入失败时优雅降级', () => {
  const broken = {
    getItem() {
      throw new Error('denied');
    },
    setItem() {
      throw new Error('quota');
    },
  };

  const unavailable = loadState(broken, { defaults: DEFAULTS });
  assert.equal(unavailable.status, 'unavailable');
  assert.equal(unavailable.state.items.length, 2);

  assert.deepEqual(saveState(broken, unavailable.state), { ok: false, error: 'SAVE_FAILED' });
  assert.deepEqual(saveState(null, unavailable.state), { ok: false, error: 'UNAVAILABLE' });
});
