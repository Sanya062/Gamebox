/**
 * 随机数与加权抽样。
 *
 * 所有需要“可复现”的逻辑都允许注入 rng（返回 [0, 1) 的函数）。
 * 这样生产环境可以使用浏览器的密码学随机源，测试则使用固定种子。
 */

/** 把任意 rng 输出收敛到 [0, 1)，避免 rng 返回 1 时越界。 */
function randomUnit(rng) {
  const value = Number(rng());
  if (!Number.isFinite(value)) {
    throw new TypeError('rng 必须返回有限数字');
  }
  if (value <= 0) return 0;
  if (value >= 1) return 1 - Number.EPSILON;
  return value;
}

/**
 * 优先使用 crypto.getRandomValues，退化时使用 Math.random。
 * 注意：rng 只负责产生均匀随机数，“怎么抽”由抽样算法决定。
 */
export function secureRandom() {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi?.getRandomValues) {
    const buffer = new Uint32Array(1);
    cryptoApi.getRandomValues(buffer);
    return buffer[0] / 4294967296;
  }
  return Math.random();
}

/**
 * 可复现的伪随机数生成器（mulberry32）。
 * 相同 seed 永远得到相同序列，适合自动化测试和回放问题。
 */
export function createSeededRng(seed = 1) {
  let state = (Number(seed) || 0) >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 从一组带权候选中抽取一个；没有可用候选时返回 null。 */
export function weightedPick(candidates, rng = secureRandom, getWeight = (item) => item.weight) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;

  let total = 0;
  for (const candidate of candidates) {
    const weight = Number(getWeight(candidate));
    if (Number.isFinite(weight) && weight > 0) total += weight;
  }
  if (total <= 0) return null;

  let threshold = randomUnit(rng) * total;
  let lastValid = null;

  for (const candidate of candidates) {
    const weight = Number(getWeight(candidate));
    if (!Number.isFinite(weight) || weight <= 0) continue;
    lastValid = candidate;
    threshold -= weight;
    if (threshold < 0) return candidate;
  }

  // 浮点误差兜底：理论上循环内一定已经返回。
  return lastValid;
}

/**
 * 加权、不放回抽样。
 * 返回值按抽中顺序排列，数量不会超过 count 或候选数量。
 */
export function weightedSampleWithoutReplacement(
  candidates,
  count,
  rng = secureRandom,
  getWeight = (item) => item.weight,
) {
  if (!Array.isArray(candidates)) return [];
  const wanted = Math.max(0, Math.trunc(Number(count) || 0));
  if (wanted === 0) return [];

  const pool = candidates.filter((candidate) => Number(getWeight(candidate)) > 0);
  const result = [];

  while (result.length < wanted && pool.length > 0) {
    const picked = weightedPick(pool, rng, getWeight);
    if (!picked) break;
    const index = pool.indexOf(picked);
    pool.splice(index, 1);
    result.push(picked);
  }

  return result;
}
