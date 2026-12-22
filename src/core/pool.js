import { LIMITS } from './constants.js';
import { createId } from './ids.js';

/**
 * 候选池的纯函数工具：清洗、解析、权重处理。
 * 不读写 DOM，也不读写 localStorage。
 */

/** 清理候选名称：折叠空白、去掉控制字符、限制长度。 */
export function sanitizeLabel(raw) {
  const text = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(text).slice(0, LIMITS.LABEL_LENGTH).join('');
}

/** 去重时使用的规范化名称（大小写不敏感）。 */
export function labelKey(raw) {
  return sanitizeLabel(raw).toLocaleLowerCase();
}

/** 把输入强制转换为 1..99 的整数权重。无法识别时使用 fallback。 */
export function coerceWeight(raw, fallback = LIMITS.WEIGHT_MIN) {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw === 'string' && raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(LIMITS.WEIGHT_MAX, Math.max(LIMITS.WEIGHT_MIN, Math.round(value)));
}

/** 权重是否在合法范围（用于批量导入时给出准确警告）。 */
function isWeightInRange(raw) {
  const value = Number(raw);
  return Number.isFinite(value) && value >= LIMITS.WEIGHT_MIN && value <= LIMITS.WEIGHT_MAX;
}

/**
 * 批量文本解析。
 *
 * 每一行的格式：
 *   名称              -> 权重 1
 *   名称 | 3          -> 权重 3（支持全角 ｜ 和 Tab）
 *   - 名称            -> 列表符号会被忽略
 *   1. 名称           -> 序号会被忽略
 *
 * 同名项只保留第一条；最多保留 50 条。所有异常都会写入 warnings。
 *
 * @returns {{entries: Array<{label: string, weight: number}>, warnings: string[], duplicates: number}}
 */
export function parseBulkText(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const entries = [];
  const warnings = [];
  const seen = new Set();
  let duplicates = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const lineNo = index + 1;
    let line = lines[index].trim();
    if (!line) continue;

    // 常见的手写清单前缀。
    line = line.replace(/^(?:[-*•]\s+|\d+[.)]\s+|\d+、\s*)/, '').trim();
    if (!line) continue;

    let labelPart = line;
    let weightPart = '';
    const separator = line.search(/[|｜\t]/);
    if (separator >= 0) {
      labelPart = line.slice(0, separator);
      weightPart = line.slice(separator + 1).trim();
    }

    const label = sanitizeLabel(labelPart);
    if (!label) {
      warnings.push(`第 ${lineNo} 行缺少名称，已跳过`);
      continue;
    }

    let weight = 1;
    if (weightPart) {
      if (isWeightInRange(weightPart)) {
        weight = Math.round(Number(weightPart));
      } else {
        warnings.push(`第 ${lineNo} 行权重无效（应为 ${LIMITS.WEIGHT_MIN}–${LIMITS.WEIGHT_MAX} 的整数），已按 1 处理`);
        weight = 1;
      }
    }

    const key = label.toLocaleLowerCase();
    if (seen.has(key)) {
      duplicates += 1;
      warnings.push(`第 ${lineNo} 行与前面的“${label}”重名，已跳过`);
      continue;
    }

    if (entries.length >= LIMITS.ITEMS) {
      warnings.push(`候选数量已达上限 ${LIMITS.ITEMS}，后面的内容未导入`);
      break;
    }

    seen.add(key);
    entries.push({ label, weight });
  }

  return { entries, warnings, duplicates };
}

/** 创建一个启用状态的候选对象。 */
export function createCandidate({ label, weight = 1, enabled = true, id = createId('c') }) {
  const cleanLabel = sanitizeLabel(label);
  if (!cleanLabel) throw new Error('候选名称不能为空');
  return {
    id,
    label: cleanLabel,
    weight: coerceWeight(weight),
    enabled: enabled !== false,
  };
}

/** 为批量导入的解析结果补充 ID，同时应用数量上限。 */
export function materializeEntries(entries, idFactory = createId) {
  return entries.slice(0, LIMITS.ITEMS).map((entry) =>
    createCandidate({
      label: entry.label,
      weight: entry.weight,
      id: idFactory('c'),
    }),
  );
}
