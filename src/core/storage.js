import { STORAGE_KEY } from './constants.js';
import { createInitialState, normalizeState } from './state.js';

/**
 * localStorage 适配层。
 * 通过注入 storage 对象，测试可以使用内存实现；将来也可替换为其它持久化方案。
 *
 * loadState 返回：
 *   status = 'loaded'    读取到有效存档
 *          = 'empty'     没有存档（首次访问）
 *          = 'recovered' 存档损坏或版本不兼容，已回退为初始状态
 *          = 'unavailable' 浏览器禁止访问本地存储
 */

function readRaw(storage) {
  return storage.getItem(STORAGE_KEY);
}

export function loadState(storage, { defaults = {}, idFactory } = {}) {
  const fallback = createInitialState(defaults, idFactory ? { idFactory } : {});

  if (!storage || typeof storage.getItem !== 'function') {
    return { state: fallback, status: 'unavailable' };
  }

  let raw;
  try {
    raw = readRaw(storage);
  } catch {
    return { state: fallback, status: 'unavailable' };
  }

  if (raw === null || raw === undefined || raw === '') {
    return { state: fallback, status: 'empty' };
  }

  try {
    const parsed = JSON.parse(raw);
    const state = normalizeState(parsed, idFactory ? { idFactory } : {});
    if (!state) {
      return { state: fallback, status: 'recovered' };
    }
    return { state, status: 'loaded' };
  } catch {
    return { state: fallback, status: 'recovered' };
  }
}

export function saveState(storage, state) {
  if (!storage || typeof storage.setItem !== 'function') {
    return { ok: false, error: 'UNAVAILABLE' };
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return { ok: true };
  } catch {
    return { ok: false, error: 'SAVE_FAILED' };
  }
}
