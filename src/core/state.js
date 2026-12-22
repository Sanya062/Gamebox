import { LIMITS, STATE_VERSION, THEMES } from './constants.js';
import { createId } from './ids.js';
import { coerceWeight, createCandidate, labelKey, sanitizeLabel } from './pool.js';

/**
 * 应用状态与状态变更。
 *
 * 状态形状（version 1）：
 * {
 *   version: 1,
 *   items: [{ id, label, weight, enabled }],
 *   settings: { noRepeat, sound, theme, count },
 *   drawnIds: string[],       // 当前“不重复轮次”中已经抽中的候选
 *   history: DrawEntry[]      // 最近 60 次抽取
 * }
 *
 * 所有变更函数都是纯函数：不修改传入对象，返回新的 state。
 * 失败时统一返回 { ok: false, state, error }，界面层根据 error 给出提示。
 */

function clampDrawCount(raw) {
  const value = Number(raw);
  if (!Number.isFinite(value)) return LIMITS.DRAW_MIN;
  return Math.min(LIMITS.DRAW_MAX, Math.max(LIMITS.DRAW_MIN, Math.round(value)));
}

/** 规范化设置；缺失字段采用默认值。 */
export function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    noRepeat: source.noRepeat !== false,
    sound: source.sound !== false,
    theme: THEMES.includes(source.theme) ? source.theme : 'light',
    count: clampDrawCount(source.count),
  };
}

/** 规范化候选数组：清洗名称、去重、补 ID、限制数量。 */
export function normalizeItems(rawItems, { idFactory = createId } = {}) {
  if (!Array.isArray(rawItems)) return [];

  const items = [];
  const seenIds = new Set();
  const seenLabels = new Set();

  for (const rawItem of rawItems) {
    if (items.length >= LIMITS.ITEMS) break;
    const source = typeof rawItem === 'string' ? { label: rawItem } : rawItem;
    if (!source || typeof source !== 'object') continue;

    const label = sanitizeLabel(source.label);
    if (!label) continue;

    const key = labelKey(label);
    if (seenLabels.has(key)) continue;

    let id = typeof source.id === 'string' && source.id.trim() ? source.id.trim() : idFactory('c');
    let guard = 0;
    while (seenIds.has(id) && guard < 20) {
      id = idFactory('c');
      guard += 1;
    }
    if (seenIds.has(id)) {
      id = `${id}_${seenIds.size + 1}`;
    }

    seenIds.add(id);
    seenLabels.add(key);
    items.push({
      id,
      label,
      weight: coerceWeight(source.weight),
      enabled: source.enabled !== false,
    });
  }

  return items;
}

/** 只保留“仍存在且启用”的已抽中 ID，避免候选被删除后留下幽灵记录。 */
export function reconcileDrawn(items, drawnIds) {
  if (!Array.isArray(drawnIds)) return [];
  const enabledIds = new Set(items.filter((item) => item.enabled).map((item) => item.id));
  const seen = new Set();
  const result = [];

  for (const rawId of drawnIds) {
    if (typeof rawId !== 'string') continue;
    if (!enabledIds.has(rawId) || seen.has(rawId)) continue;
    seen.add(rawId);
    result.push(rawId);
  }

  return result;
}

function normalizeHistory(rawHistory) {
  if (!Array.isArray(rawHistory)) return [];

  const entries = [];
  for (const rawEntry of rawHistory) {
    if (!rawEntry || typeof rawEntry !== 'object') continue;

    const winners = [];
    if (Array.isArray(rawEntry.winners)) {
      for (const rawWinner of rawEntry.winners) {
        if (winners.length >= LIMITS.DRAW_MAX) break;
        const source = typeof rawWinner === 'string' ? { label: rawWinner } : rawWinner;
        if (!source || typeof source !== 'object') continue;
        const label = sanitizeLabel(source.label);
        if (!label) continue;
        winners.push({
          id: typeof source.id === 'string' ? source.id : '',
          label,
          weight: coerceWeight(source.weight),
        });
      }
    }
    if (winners.length === 0) continue;

    const at = Number(rawEntry.at);
    if (!Number.isFinite(at)) continue;

    const drawnBefore = [];
    if (Array.isArray(rawEntry.drawnBefore)) {
      const seen = new Set();
      for (const id of rawEntry.drawnBefore) {
        if (typeof id !== 'string' || seen.has(id)) continue;
        seen.add(id);
        drawnBefore.push(id);
      }
    }

    entries.push({
      id: typeof rawEntry.id === 'string' && rawEntry.id ? rawEntry.id : createId('d'),
      at,
      winners,
      requestedCount: clampDrawCount(rawEntry.requestedCount ?? winners.length),
      resetRound: rawEntry.resetRound === true,
      noRepeat: rawEntry.noRepeat !== false,
      drawnBefore,
    });
  }

  return entries.slice(-LIMITS.HISTORY);
}

/**
 * 从不可信数据还原状态。
 * 结构性损坏（版本错误、items 不是数组）返回 null，由存储层决定回退策略。
 */
export function normalizeState(raw, { idFactory = createId } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.version !== STATE_VERSION) return null;
  if (!Array.isArray(raw.items)) return null;

  const items = normalizeItems(raw.items, { idFactory });
  const settings = normalizeSettings(raw.settings);
  const drawnIds = settings.noRepeat ? reconcileDrawn(items, raw.drawnIds) : [];

  return {
    version: STATE_VERSION,
    items,
    settings,
    drawnIds,
    history: normalizeHistory(raw.history),
  };
}

/** 创建一份全新的状态；示例候选取自调用方传入的模板。 */
export function createInitialState({ items = [], settings = {} } = {}, { idFactory = createId } = {}) {
  return {
    version: STATE_VERSION,
    items: normalizeItems(items, { idFactory }),
    settings: normalizeSettings(settings),
    drawnIds: [],
    history: [],
  };
}

function ok(state, extra = {}) {
  return { ok: true, state, ...extra };
}

function fail(state, error) {
  return { ok: false, state, error };
}

function findIndex(state, id) {
  return state.items.findIndex((item) => item.id === id);
}

/** 新增单个候选。 */
export function addCandidate(state, { label, weight } = {}, { idFactory = createId } = {}) {
  const cleanLabel = sanitizeLabel(label);
  if (!cleanLabel) return fail(state, 'EMPTY_LABEL');
  if (state.items.length >= LIMITS.ITEMS) return fail(state, 'ITEM_LIMIT');

  const key = labelKey(cleanLabel);
  if (state.items.some((item) => labelKey(item.label) === key)) {
    return fail(state, 'DUPLICATE_LABEL');
  }

  const item = createCandidate({
    label: cleanLabel,
    weight: weight === undefined || weight === null || weight === '' ? LIMITS.WEIGHT_MIN : weight,
    id: idFactory('c'),
  });

  return ok({ ...state, items: [...state.items, item] }, { item });
}

/** 修改一个候选（名称 / 权重 / 启用状态）。 */
export function updateCandidate(state, id, patch = {}) {
  const index = findIndex(state, id);
  if (index < 0) return fail(state, 'NOT_FOUND');

  const current = state.items[index];
  const label = patch.label !== undefined ? sanitizeLabel(patch.label) : current.label;
  if (!label) return fail(state, 'EMPTY_LABEL');

  const key = labelKey(label);
  if (state.items.some((item) => item.id !== id && labelKey(item.label) === key)) {
    return fail(state, 'DUPLICATE_LABEL');
  }

  const weight = patch.weight !== undefined ? coerceWeight(patch.weight, current.weight) : current.weight;
  const enabled = patch.enabled !== undefined ? patch.enabled !== false : current.enabled;

  const nextItems = state.items.slice();
  nextItems[index] = { ...current, label, weight, enabled };

  let drawnIds = state.drawnIds;
  if (!enabled) {
    drawnIds = drawnIds.filter((drawnId) => drawnId !== id);
  }

  return ok({ ...state, items: nextItems, drawnIds });
}

/** 删除一个候选。历史记录里保留抽中时的名称快照。 */
export function removeCandidate(state, id) {
  if (findIndex(state, id) < 0) return fail(state, 'NOT_FOUND');
  return ok({
    ...state,
    items: state.items.filter((item) => item.id !== id),
    drawnIds: state.drawnIds.filter((drawnId) => drawnId !== id),
  });
}

/** 全部启用或全部停用。 */
export function setAllCandidatesEnabled(state, enabled) {
  const nextEnabled = enabled === true;
  const items = state.items.map((item) => ({ ...item, enabled: nextEnabled }));
  return ok({
    ...state,
    items,
    drawnIds: nextEnabled ? reconcileDrawn(items, state.drawnIds) : [],
  });
}

/** 用批量解析结果替换整个候选池（抽取历史与设置保留）。 */
export function replaceCandidates(state, entries, { idFactory = createId } = {}) {
  const items = normalizeItems(entries, { idFactory });
  return ok({ ...state, items, drawnIds: [] });
}

/** 用一份模板重置候选池（例如“恢复示例”）。 */
export function resetCandidates(state, templateItems, { idFactory = createId } = {}) {
  const items = normalizeItems(templateItems, { idFactory });
  return ok({ ...state, items, drawnIds: [] });
}

/** 切换“本轮不重复”。切换后开始全新的轮次。 */
export function setNoRepeat(state, value) {
  const noRepeat = value === true;
  if (noRepeat === state.settings.noRepeat) return ok(state);
  return ok({
    ...state,
    settings: { ...state.settings, noRepeat },
    drawnIds: [],
  });
}

/** 重开当前轮次（保留历史与设置）。 */
export function resetRound(state) {
  if (!state.settings.noRepeat || state.drawnIds.length === 0) return ok(state);
  return ok({ ...state, drawnIds: [] });
}

/** 设置一次抽取的个数（1..5）。 */
export function setDrawCount(state, count) {
  const next = clampDrawCount(count);
  if (next === state.settings.count) return ok(state);
  return ok({ ...state, settings: { ...state.settings, count: next } });
}

export function setSoundEnabled(state, enabled) {
  const sound = enabled === true;
  if (sound === state.settings.sound) return ok(state);
  return ok({ ...state, settings: { ...state.settings, sound } });
}

export function setTheme(state, theme) {
  if (!THEMES.includes(theme)) return fail(state, 'INVALID_THEME');
  if (theme === state.settings.theme) return ok(state);
  return ok({ ...state, settings: { ...state.settings, theme } });
}

/** 清空抽取历史。 */
export function clearHistory(state) {
  if (state.history.length === 0) return ok(state);
  return ok({ ...state, history: [] });
}

/**
 * 撤销最近一次抽取：移除那条历史，并还原到抽取前的不重复轮次进度。
 * 只允许撤销栈顶，避免通过界面制造不一致的历史。
 */
export function undoLastDraw(state) {
  if (state.history.length === 0) return fail(state, 'NOTHING_TO_UNDO');

  const last = state.history[state.history.length - 1];
  const history = state.history.slice(0, -1);

  let drawnIds = state.drawnIds;
  if (state.settings.noRepeat && last.noRepeat !== false) {
    drawnIds = reconcileDrawn(state.items, last.drawnBefore);
  }

  return ok({ ...state, history, drawnIds }, { undone: last });
}

export { LIMITS };
