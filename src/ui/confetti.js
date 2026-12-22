import { WHEEL_PALETTE } from './palette.js';

const CONFETTI_COLORS = [...WHEEL_PALETTE, '#FF6B45', '#FFD166', '#7FE0C8'];

/**
 * 在固定定位的容器里撒一把 CSS 彩纸。
 * 没有 DOM 依赖之外的库；开启“减少动态效果”时自动跳过。
 */
export function burstConfetti(container, { count = 48 } = {}) {
  if (!container) return 0;

  const prefersReducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReducedMotion) return 0;

  const fragment = document.createDocumentFragment();

  for (let index = 0; index < count; index += 1) {
    const piece = document.createElement('i');
    const round = Math.random() < 0.32;
    piece.className = round ? 'confetti-piece is-round' : 'confetti-piece';
    piece.style.setProperty('--left', `${6 + Math.random() * 88}%`);
    piece.style.setProperty('--drift', `${(Math.random() * 2 - 1) * 170}px`);
    piece.style.setProperty('--duration', `${1.5 + Math.random() * 1.35}s`);
    piece.style.setProperty('--delay', `${Math.random() * 0.3}s`);
    piece.style.setProperty('--rot', `${(Math.random() * 2 - 1) * 900}deg`);
    piece.style.setProperty('--size', `${6 + Math.random() * 8}px`);
    piece.style.setProperty('--color', CONFETTI_COLORS[index % CONFETTI_COLORS.length]);
    fragment.appendChild(piece);
  }

  container.appendChild(fragment);

  for (const piece of container.querySelectorAll('.confetti-piece')) {
    if (piece.dataset.cleanupBound) continue;
    piece.dataset.cleanupBound = '1';
    const remove = () => piece.remove();
    piece.addEventListener('animationend', remove, { once: true });
    window.setTimeout(remove, 4200);
  }

  return count;
}
