/**
 * ID 生成。
 * 不把 ID 当成安全边界，只要求在当前浏览器/会话内足够唯一。
 */
export function createId(prefix = 'id') {
  const safePrefix = String(prefix).replace(/[^a-z0-9_-]/gi, '') || 'id';
  const cryptoApi = globalThis.crypto;

  if (cryptoApi?.randomUUID) {
    return `${safePrefix}_${cryptoApi.randomUUID()}`;
  }

  const random = Math.floor(Math.random() * 0xffffffff).toString(36);
  const time = Date.now().toString(36);
  return `${safePrefix}_${time}_${random}`;
}
