/**
 * 全局业务常量。
 * 这里只放与界面无关的规则，核心模块和测试共享同一份定义。
 */
export const STATE_VERSION = 1;
export const STORAGE_KEY = 'fortune-wheel.state.v1';

export const LIMITS = Object.freeze({
  ITEMS: 50,
  LABEL_LENGTH: 24,
  WEIGHT_MIN: 1,
  WEIGHT_MAX: 99,
  DRAW_MIN: 1,
  DRAW_MAX: 5,
  HISTORY: 60,
});

export const THEMES = Object.freeze(['light', 'dark']);
