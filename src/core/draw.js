import { LIMITS } from './constants.js';
import { createId } from './ids.js';
import { secureRandom, weightedSampleWithoutReplacement } from './random.js';
import { reconcileDrawn } from './state.js';

/**
 * 抽取流程（领域层）。
 * “转盘怎么转”属于界面层；这里只负责决定谁被抽中、轮次如何推进。
 */

/** 所有已启用的候选（与轮次进度无关）。 */
export function getEnabledItems(state) {
  return state.items.filter((item) => item.enabled);
}

/**
 * 当前真正有机会被抽中的候选。
 * 不重复模式下，已抽中的候选要等到下一轮才会回来。
 */
export function getEligibleItems(state) {
  const enabled = getEnabledItems(state);
  if (!state.settings.noRepeat) return enabled;

  const drawn = new Set(reconcileDrawn(state.items, state.drawnIds));
  return enabled.filter((item) => !drawn.has(item.id));
}

/**
 * 当前轮次每个可抽候选的中奖概率。
 * 返回 Map<id, probability>，所有值相加为 1（没有可抽候选时为空）。
 */
export function getOdds(state) {
  const eligible = getEligibleItems(state);
  const total = eligible.reduce((sum, item) => sum + item.weight, 0);
  const odds = new Map();
  if (total <= 0) return odds;
  for (const item of eligible) {
    odds.set(item.id, item.weight / total);
  }
  return odds;
}

function clampRequestedCount(raw) {
  const value = Number(raw);
  if (!Number.isFinite(value)) return LIMITS.DRAW_MIN;
  return Math.min(LIMITS.DRAW_MAX, Math.max(LIMITS.DRAW_MIN, Math.round(value)));
}

/**
 * 执行一次抽取。
 *
 * 规则：
 * - 只从 enabled 的候选中抽；
 * - 不重复模式：本轮的候选用完后，本次抽取自动开启新一轮；
 * - 同一次抽取多个时，内部永远不放回（不会出现重复名字）；
 * - count 大于可抽数量时，实际抽取数量会自动减少。
 *
 * @param {object} state 当前状态（不会被修改）
 * @param {number} requestedCount 期望抽取个数
 * @param {{rng?: () => number, now?: number, entryId?: string}} options
 * @returns {{ok: true, state: object, entry: object, shortfall: number} | {ok: false, error: string, state: object}}
 */
export function draw(state, requestedCount = state.settings.count, options = {}) {
  const {
    rng = secureRandom,
    now = Date.now(),
    entryId = createId('d'),
  } = options;

  const enabled = getEnabledItems(state);
  if (enabled.length === 0) {
    return { ok: false, error: 'NO_CANDIDATES', state };
  }

  const requested = clampRequestedCount(requestedCount);
  const noRepeat = state.settings.noRepeat;

  // 抽取前的轮次快照，供撤销时恢复。
  let drawn = new Set(noRepeat ? reconcileDrawn(state.items, state.drawnIds) : []);
  const drawnBefore = noRepeat ? [...drawn] : [];

  let eligible = enabled.filter((item) => !drawn.has(item.id));
  let resetRound = false;

  if (noRepeat && eligible.length === 0) {
    resetRound = true;
    drawn = new Set();
    eligible = enabled.slice();
  }

  const actualCount = Math.min(requested, eligible.length);
  const picked = weightedSampleWithoutReplacement(eligible, actualCount, rng);
  if (picked.length === 0) {
    return { ok: false, error: 'NO_ELIGIBLE', state };
  }

  if (noRepeat) {
    for (const item of picked) drawn.add(item.id);
  }

  const entry = {
    id: entryId,
    at: Number.isFinite(Number(now)) ? Number(now) : Date.now(),
    winners: picked.map((item) => ({ id: item.id, label: item.label, weight: item.weight })),
    requestedCount: requested,
    resetRound,
    noRepeat,
    drawnBefore,
  };

  const history = [...state.history, entry].slice(-LIMITS.HISTORY);
  const nextState = {
    ...state,
    drawnIds: noRepeat ? [...drawn] : [],
    history,
  };

  return {
    ok: true,
    state: nextState,
    entry,
    shortfall: requested - picked.length,
  };
}
