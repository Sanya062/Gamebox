/** 界面层格式化与转义的小工具。 */

const HTML_ENTITIES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** 转义所有会进入 innerHTML 的内容。候选名称来自用户输入，必须转义。 */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => HTML_ENTITIES[character]);
}

/** 概率 0..1 -> 简短百分比。极小概率显示为 <1%，避免出现 0.0%。 */
export function formatPercent(probability) {
  const value = Number(probability);
  if (!Number.isFinite(value) || value <= 0) return '0%';
  if (value >= 0.9995) return '100%';

  const percent = value * 100;
  if (percent < 1) return '<1%';

  return `${percent.toFixed(1).replace(/\.0$/, '')}%`;
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function isValidDate(value) {
  return Number.isFinite(value) && !Number.isNaN(new Date(value).getTime());
}

function sameLocalDay(a, b) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** HH:mm:ss */
export function formatClock(value) {
  if (!isValidDate(value)) return '';
  const date = new Date(value);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** 结果区右上角：今天只显示时间，其它日期带上月日。 */
export function formatResultTime(value, now = Date.now()) {
  if (!isValidDate(value)) return '';
  const date = new Date(value);
  const today = new Date(now);
  const time = formatClock(value);
  return sameLocalDay(date, today) ? time : `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}

/** 历史记录左侧时间：今天 14:05:32 / 12月16日 14:05:32。 */
export function formatHistoryTime(value, now = Date.now()) {
  if (!isValidDate(value)) return '';
  const date = new Date(value);
  const today = new Date(now);
  const time = formatClock(value);
  return sameLocalDay(date, today) ? `今天 ${time}` : `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}

/** 用于 title 属性的完整日期时间。 */
export function formatFullDateTime(value) {
  if (!isValidDate(value)) return '';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(value));
  } catch {
    return new Date(value).toLocaleString('zh-CN');
  }
}
