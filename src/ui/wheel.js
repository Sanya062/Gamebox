const TAU = Math.PI * 2;
const WHEEL_INK = '#25212c';
const TRACK_COLOR = '#fff8ea';
const EMPTY_COLOR = '#f4e7d4';
const FONT_STACK = '"Avenir Next", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';

function mod(value, divisor) {
  return ((value % divisor) + divisor) % divisor;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * 计算一次旋转的终点。
 * 关键约束：额外圈数必须是整数，否则指针会落在目标扇区之外。
 * 这里统一截断为整数，方便测试和以后调整圈数策略。
 *
 * @param {number} currentRotation 当前弧度
 * @param {number} targetMid 目标扇区中心在转盘本地坐标中的弧度
 * @param {number} extraTurns 额外转的整圈数
 * @returns {{finalRotation: number, normalizedRotation: number, desiredRotation: number}}
 */
export function computeFinalRotation(currentRotation, targetMid, extraTurns = 6) {
  const desiredRotation = mod(-Math.PI / 2 - targetMid, TAU);
  let delta = mod(desiredRotation - currentRotation, TAU);
  if (delta < 0.0001) delta += TAU;

  const turns = Math.max(1, Math.trunc(Number(extraTurns) || 0));
  const finalRotation = currentRotation + delta + TAU * turns;

  return {
    finalRotation,
    normalizedRotation: mod(finalRotation, TAU),
    desiredRotation,
  };
}

function fitLabel(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const characters = Array.from(text);
  while (characters.length > 1) {
    characters.pop();
    if (ctx.measureText(`${characters.join('')}…`).width <= maxWidth) break;
  }
  return `${characters.join('')}…`;
}

/**
 * 画布转盘。
 * 负责：按权重划分扇区、绘制标签/禁用态、旋转动画、指针命中检测。
 * 抽中谁由 core/draw.js 决定，这里只负责“把结果演出来”。
 */
export class Wheel {
  constructor(canvas, wrap) {
    this.canvas = canvas;
    this.wrap = wrap;
    this.ctx = canvas.getContext('2d');
    this.segments = [];
    this._ranges = [];
    this._pendingSegments = null;
    this.rotation = 0;
    this.size = 0;
    this.dpr = 1;
    this.animating = false;
    this.frameId = 0;

    this._handleResize = () => this.resize();
    if (typeof ResizeObserver === 'function') {
      this._resizeObserver = new ResizeObserver(this._handleResize);
      this._resizeObserver.observe(wrap);
    } else {
      this._boundWindowResize = () => this.resize();
      window.addEventListener('resize', this._boundWindowResize);
    }

    this.resize();
  }

  _buildRanges() {
    const drawable = this.segments.filter(
      (segment) => Number.isFinite(Number(segment.weight)) && Number(segment.weight) > 0,
    );
    const total = drawable.reduce((sum, segment) => sum + Number(segment.weight), 0);
    const angles = drawable.map((segment) => (Number(segment.weight) / total) * TAU);

    // 让第一个扇区的中心正好在 12 点方向，初始状态指针不会压在分割线上。
    const base = -Math.PI / 2 - (angles[0] ?? 0) / 2;
    let cursor = base;
    this._ranges = drawable.map((segment, index) => {
      const start = cursor;
      const angle = angles[index];
      cursor += angle;
      return {
        segment,
        index,
        start,
        end: cursor,
        angle,
        mid: start + angle / 2,
      };
    });
  }

  setSegments(segments) {
    const next = Array.isArray(segments) ? segments.slice() : [];
    if (this.animating) {
      this._pendingSegments = next;
      return;
    }
    this.segments = next;
    this._buildRanges();
    this.draw();
  }

  resize() {
    const rect = this.wrap.getBoundingClientRect();
    const width = Math.floor(rect.width);
    const size = Math.max(200, width || 360);
    const dpr = clamp(window.devicePixelRatio || 1, 1, 3);

    if (size === this.size && dpr === this.dpr) return;

    this.size = size;
    this.dpr = dpr;
    this.canvas.width = Math.round(size * dpr);
    this.canvas.height = Math.round(size * dpr);
    this.draw();
  }

  /** 当前指针（12 点方向）落在第几个扇区；没有扇区时返回 -1。 */
  segmentIndexAtPointer() {
    if (this._ranges.length === 0) return -1;
    const pointerLocal = mod(-Math.PI / 2 - this.rotation, TAU);
    for (let index = 0; index < this._ranges.length; index += 1) {
      const range = this._ranges[index];
      const relative = mod(pointerLocal - range.start, TAU);
      if (relative < range.angle) return index;
    }
    return -1;
  }

  /**
   * 把转盘转到指定候选上。
   * 结束时指针精确指向该扇区中心，并保证至少转 6 圈。
   *
   * @param {string} winnerId
   * @param {{duration?: number, reducedMotion?: boolean, onTick?: () => void}} options
   * @returns {Promise<boolean>} 是否成功启动并完成
   */
  spinTo(winnerId, { duration = 4200, reducedMotion = false, onTick = null } = {}) {
    return new Promise((resolve) => {
      if (this.animating) {
        resolve(false);
        return;
      }

      const target = this._ranges.find((range) => range.segment.id === winnerId);
      if (!target) {
        resolve(false);
        return;
      }

      const { finalRotation } = computeFinalRotation(
        this.rotation,
        target.mid,
        6 + Math.floor(Math.random() * 2),
      );
      const startRotation = this.rotation;

      if (reducedMotion || duration <= 0) {
        this.rotation = mod(finalRotation, TAU);
        this.draw();
        resolve(true);
        return;
      }

      this.animating = true;
      const startedAt = performance.now();
      let lastSegment = this.segmentIndexAtPointer();
      let lastTickAt = 0;

      const frame = (now) => {
        const progress = clamp((now - startedAt) / duration, 0, 1);
        const eased = 1 - Math.pow(1 - progress, 5);
        this.rotation = startRotation + (finalRotation - startRotation) * eased;
        this.draw();

        if (typeof onTick === 'function') {
          const segment = this.segmentIndexAtPointer();
          if (segment !== -1 && segment !== lastSegment) {
            lastSegment = segment;
            if (now - lastTickAt >= 24) {
              lastTickAt = now;
              onTick();
            }
          }
        }

        if (progress < 1) {
          this.frameId = requestAnimationFrame(frame);
          return;
        }

        this.rotation = mod(finalRotation, TAU);
        this.animating = false;

        if (this._pendingSegments) {
          this.segments = this._pendingSegments;
          this._pendingSegments = null;
          this._buildRanges();
        }

        this.draw();
        resolve(true);
      };

      this.frameId = requestAnimationFrame(frame);
    });
  }

  draw() {
    const ctx = this.ctx;
    if (!ctx) return;

    const size = this.size;
    if (!size) return;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    const center = size / 2;
    const outerRadius = size * 0.466;
    const segmentRadius = size * 0.432;

    // 外圈纸盘
    ctx.beginPath();
    ctx.arc(center, center, outerRadius, 0, TAU);
    ctx.fillStyle = TRACK_COLOR;
    ctx.fill();
    ctx.lineWidth = Math.max(3, size * 0.012);
    ctx.strokeStyle = WHEEL_INK;
    ctx.stroke();

    if (this._ranges.length === 0) {
      this._drawEmpty(center, outerRadius, segmentRadius);
      return;
    }

    ctx.save();
    ctx.translate(center, center);
    ctx.rotate(this.rotation);

    // 外圈小圆点装饰
    const dotRadius = segmentRadius + (outerRadius - segmentRadius) * 0.5;
    const dotCount = 28;
    ctx.fillStyle = 'rgba(37, 33, 44, 0.34)';
    for (let index = 0; index < dotCount; index += 1) {
      const angle = (index / dotCount) * TAU;
      ctx.beginPath();
      ctx.arc(Math.cos(angle) * dotRadius, Math.sin(angle) * dotRadius, Math.max(1.2, size * 0.0038), 0, TAU);
      ctx.fill();
    }

    // 扇区
    for (const range of this._ranges) {
      const { segment, start, end } = range;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, segmentRadius, start, end);
      ctx.closePath();
      ctx.fillStyle = segment.color;
      ctx.globalAlpha = segment.drawn ? 0.32 : 1;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.lineWidth = Math.max(1.4, size * 0.0045);
      ctx.strokeStyle = WHEEL_INK;
      ctx.stroke();
    }

    // 标签
    const count = this._ranges.length;
    const ratio = count <= 8 ? 0.038 : count <= 12 ? 0.034 : count <= 18 ? 0.029 : count <= 28 ? 0.024 : 0.019;
    const fontSize = clamp(size * ratio, 8, 17);
    ctx.font = `700 ${fontSize}px ${FONT_STACK}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (const range of this._ranges) {
      const { segment, angle, mid } = range;

      // 极窄的扇区放不下文字时直接省略标签，避免叠在一起。
      if (count > 1 && angle * segmentRadius * 0.72 < fontSize * 0.95) continue;

      const label = fitLabel(ctx, String(segment.label), segmentRadius * 0.56);
      ctx.save();
      ctx.rotate(mid);
      ctx.fillStyle = segment.drawn ? 'rgba(37, 33, 44, 0.44)' : WHEEL_INK;
      ctx.fillText(label, segmentRadius * 0.9, 0);
      ctx.restore();
    }

    ctx.restore();

    // 内圈描边（压在扇区之上，收束边缘）
    ctx.beginPath();
    ctx.arc(center, center, segmentRadius, 0, TAU);
    ctx.lineWidth = Math.max(1.6, size * 0.0055);
    ctx.strokeStyle = WHEEL_INK;
    ctx.stroke();
  }

  _drawEmpty(center, outerRadius, segmentRadius) {
    const ctx = this.ctx;

    ctx.beginPath();
    ctx.arc(center, center, segmentRadius, 0, TAU);
    ctx.fillStyle = EMPTY_COLOR;
    ctx.fill();
    ctx.lineWidth = Math.max(1.6, this.size * 0.0055);
    ctx.strokeStyle = WHEEL_INK;
    ctx.stroke();

    const dotRadius = segmentRadius + (outerRadius - segmentRadius) * 0.5;
    ctx.fillStyle = 'rgba(37, 33, 44, 0.3)';
    for (let index = 0; index < 28; index += 1) {
      const angle = (index / 28) * TAU;
      ctx.beginPath();
      ctx.arc(
        center + Math.cos(angle) * dotRadius,
        center + Math.sin(angle) * dotRadius,
        Math.max(1.2, this.size * 0.0038),
        0,
        TAU,
      );
      ctx.fill();
    }

    ctx.fillStyle = 'rgba(37, 33, 44, 0.62)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.max(13, this.size * 0.04)}px ${FONT_STACK}`;
    ctx.fillText('候选取空', center, center - segmentRadius * 0.52);
    ctx.font = `600 ${Math.max(10, this.size * 0.027)}px ${FONT_STACK}`;
    ctx.fillText('添加候选后再来转', center, center + segmentRadius * 0.52);
  }

  destroy() {
    if (this._resizeObserver) this._resizeObserver.disconnect();
    if (this._boundWindowResize) window.removeEventListener('resize', this._boundWindowResize);
    cancelAnimationFrame(this.frameId);
    this.animating = false;
  }
}
