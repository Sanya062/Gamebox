/**
 * 很轻量的 Web Audio 音效：转盘拨片声 + 中奖小旋律。
 * 不加载任何音频文件；AudioContext 只在用户交互后创建。
 */
export class SoundEngine {
  constructor(enabled = true) {
    this.enabled = enabled === true;
    this.context = null;
    this.lastTickAt = 0;
  }

  async unlock() {
    if (!this.enabled) return;

    if (!this.context) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      try {
        this.context = new AudioContextClass();
      } catch {
        this.context = null;
        return;
      }
    }

    if (this.context.state === 'suspended') {
      try {
        await this.context.resume();
      } catch {
        // 某些浏览器策略下恢复失败；静默降级，不影响抽取。
      }
    }
  }

  setEnabled(value) {
    this.enabled = value === true;
  }

  tick() {
    if (!this.enabled) return;
    const now = performance.now();
    if (now - this.lastTickAt < 32) return;
    this.lastTickAt = now;
    this._tone(740, 0.028, 'square', 0.013, 0);
  }

  win() {
    if (!this.enabled) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((frequency, index) => {
      this._tone(frequency, 0.4, 'triangle', 0.05, index * 0.085);
    });
  }

  _tone(frequency, duration, type, volume, delay) {
    const ctx = this.context;
    if (!ctx) return;

    const startAt = ctx.currentTime + delay;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();

    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, startAt);
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(volume, startAt + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start(startAt);
    oscillator.stop(startAt + duration + 0.03);

    oscillator.addEventListener(
      'ended',
      () => {
        try {
          oscillator.disconnect();
          gain.disconnect();
        } catch {
          // 节点可能已被浏览器回收。
        }
      },
      { once: true },
    );
  }
}
