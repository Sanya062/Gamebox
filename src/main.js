import { BULK_PRESETS, SAMPLE_CANDIDATES } from './data/defaults.js';
import { LIMITS } from './core/constants.js';
import { parseBulkText } from './core/pool.js';
import { secureRandom } from './core/random.js';
import {
  addCandidate,
  clearHistory,
  removeCandidate,
  replaceCandidates,
  resetCandidates,
  resetRound,
  setAllCandidatesEnabled,
  setDrawCount,
  setNoRepeat,
  setSoundEnabled,
  setTheme,
  undoLastDraw,
  updateCandidate,
} from './core/state.js';
import { loadState, saveState } from './core/storage.js';
import { draw, getEligibleItems, getEnabledItems, getOdds } from './core/draw.js';
import { SoundEngine } from './ui/sound.js';
import { Wheel } from './ui/wheel.js';
import { WHEEL_PALETTE } from './ui/palette.js';
import { burstConfetti } from './ui/confetti.js';
import {
  escapeHtml,
  formatFullDateTime,
  formatHistoryTime,
  formatPercent,
  formatResultTime,
} from './ui/format.js';

/** DOM 引用集中管理，避免在事件处理函数里反复查询。 */
const $ = (id) => document.getElementById(id);
const elements = {
  html: document.documentElement,
  themeColorMeta: document.querySelector('meta[name="theme-color"]'),

  soundToggle: $('sound-toggle'),
  themeToggle: $('theme-toggle'),
  helpOpen: $('help-open'),
  helpDialog: $('help-dialog'),
  helpClose: $('help-close'),
  helpDone: $('help-done'),

  stageCard: $('stage-card'),
  wheelWrap: $('wheel-wrap'),
  wheelCanvas: $('wheel-canvas'),
  hubButton: $('hub-button'),
  hubLabel: $('hub-label'),
  hubHint: $('hub-hint'),
  roundStatus: $('round-status'),
  roundHint: $('round-hint'),
  resetRoundBtn: $('reset-round'),
  undoButton: $('undo-button'),
  countDown: $('count-down'),
  countUp: $('count-up'),
  countValue: $('count-value'),
  spinButton: $('spin-button'),
  spinLabel: $('spin-label'),
  resultKicker: $('result-kicker'),
  resultTime: $('result-time'),
  resultBody: $('result-body'),

  poolPanel: $('pool-panel'),
  poolCount: $('pool-count'),
  openBulk: $('open-bulk'),
  noRepeatToggle: $('no-repeat-toggle'),
  poolList: $('pool-list'),
  addForm: $('add-form'),
  addLabel: $('add-label'),
  addWeight: $('add-weight'),
  enableAll: $('enable-all'),
  disableAll: $('disable-all'),
  resetPool: $('reset-pool'),

  historyCount: $('history-count'),
  clearHistory: $('clear-history'),
  historyList: $('history-list'),

  bulkDialog: $('bulk-dialog'),
  bulkForm: $('bulk-form'),
  bulkClose: $('bulk-close'),
  bulkCancel: $('bulk-cancel'),
  bulkText: $('bulk-text'),
  bulkError: $('bulk-error'),
  bulkReplaceHint: $('bulk-replace-hint'),

  editDialog: $('edit-dialog'),
  editForm: $('edit-form'),
  editClose: $('edit-close'),
  editCancel: $('edit-cancel'),
  editLabel: $('edit-label'),
  editWeight: $('edit-weight'),
  editError: $('edit-error'),

  confirmDialog: $('confirm-dialog'),
  confirmForm: $('confirm-form'),
  confirmTitle: $('confirm-title'),
  confirmMessage: $('confirm-message'),
  confirmOk: $('confirm-ok'),
  confirmCancel: $('confirm-cancel'),

  toastRegion: $('toast-region'),
  confettiLayer: $('confetti-layer'),
  presetButtons: [...document.querySelectorAll('[data-preset]')],
  bulkModeRadios: [...document.querySelectorAll('input[name="bulk-mode"]')],
};

const ERROR_TEXT = {
  EMPTY_LABEL: '候选名称不能为空',
  DUPLICATE_LABEL: '已经有同名的候选了，换一个名字试试',
  ITEM_LIMIT: `候选数量已达上限 ${LIMITS.ITEMS} 个`,
  NOT_FOUND: '这个候选已经不存在了',
  NO_CANDIDATES: '候选池是空的，先添加或启用一个候选',
  NO_ELIGIBLE: '暂时没有可以抽取的候选',
  NOTHING_TO_UNDO: '还没有可以撤销的抽取',
  INVALID_THEME: '没有这个主题',
};

function errorText(code) {
  return ERROR_TEXT[code] || '操作没有成功，请再试一次';
}

function getStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const storage = getStorage();
const boot = loadState(storage, { defaults: { items: SAMPLE_CANDIDATES } });
let state = boot.state;

const prefersDark =
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-color-scheme: dark)').matches === true;

// 首次访问时尊重系统主题；已有存档则使用存档里的选择。
if (boot.status !== 'loaded' && prefersDark) {
  state = setTheme(state, 'dark').state;
}

let spinning = false;
let editingId = null;
let pendingFocus = null;
let confirmAction = null;
let storageWarningShown = false;

const sound = new SoundEngine(state.settings.sound);
const wheel = new Wheel(elements.wheelCanvas, elements.wheelWrap);

/* ==========================================================================
   通用界面行为
   ========================================================================== */

function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.dataset.type = type;
  toast.textContent = message;
  elements.toastRegion.appendChild(toast);

  while (elements.toastRegion.children.length > 3) {
    elements.toastRegion.firstElementChild?.remove();
  }

  window.setTimeout(() => {
    toast.classList.add('is-leaving');
    window.setTimeout(() => toast.remove(), 220);
  }, 2800);
}

function warnStorage(message) {
  if (storageWarningShown) return;
  storageWarningShown = true;
  showToast(message, 'error');
}

function persistState() {
  if (!storage) {
    warnStorage('浏览器禁用了本地存储，本次改动不会被保存');
    return;
  }
  const result = saveState(storage, state);
  if (!result.ok) {
    warnStorage('本地保存失败，刷新页面后改动可能会丢失');
  }
}

function commit(nextState) {
  state = nextState;
  persistState();
  renderAll();
}

function openDialog(dialog) {
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
}

function closeDialog(dialog) {
  if (typeof dialog.close === 'function') {
    if (dialog.open) dialog.close();
  } else {
    dialog.removeAttribute('open');
  }
}

function askConfirm({ title, message, confirmLabel = '确认', action }) {
  elements.confirmTitle.textContent = title;
  elements.confirmMessage.textContent = message;
  elements.confirmOk.textContent = confirmLabel;
  confirmAction = action;
  openDialog(elements.confirmDialog);
  window.requestAnimationFrame(() => elements.confirmCancel.focus());
}

function applyPendingFocus() {
  if (!pendingFocus) return;
  const focus = pendingFocus;
  pendingFocus = null;

  if (focus.type === 'add') {
    elements.addLabel.focus();
    return;
  }

  const row = [...elements.poolList.children].find((node) => node.dataset.id === focus.id);
  if (!row) return;

  let target = null;
  if (focus.type === 'weight') target = row.querySelector('[data-role="weight"]');
  if (focus.type === 'toggle') target = row.querySelector('[data-action="toggle"]');
  if (focus.type === 'label') target = row.querySelector('[data-action="edit"]');

  if (target) {
    target.focus();
    if (target instanceof HTMLInputElement) target.select();
  }
}

/* ==========================================================================
   渲染
   ========================================================================== */

function applyTheme() {
  const theme = state.settings.theme;
  elements.html.dataset.theme = theme;
  if (elements.themeColorMeta) {
    elements.themeColorMeta.setAttribute('content', theme === 'dark' ? '#17141e' : '#f4eddf');
  }
}

function renderHeaderControls() {
  const isDark = state.settings.theme === 'dark';
  elements.themeToggle.dataset.theme = state.settings.theme;
  elements.themeToggle.setAttribute('aria-label', isDark ? '切换到浅色主题' : '切换到深色主题');
  elements.themeToggle.title = isDark ? '切换到浅色主题' : '切换到深色主题';

  const soundOn = state.settings.sound;
  elements.soundToggle.dataset.sound = soundOn ? 'on' : 'off';
  elements.soundToggle.setAttribute('aria-label', soundOn ? '关闭音效' : '开启音效');
  elements.soundToggle.title = soundOn ? '关闭音效' : '开启音效';
}

/** 候选圆点、转盘扇区和动画共用同一套颜色顺序。 */
function buildWheelSegments(sourceState, { forceAllActive = false } = {}) {
  const enabled = getEnabledItems(sourceState);
  const drawnSet = new Set(
    sourceState.settings.noRepeat && !forceAllActive ? sourceState.drawnIds : [],
  );

  return enabled.map((item, index) => ({
    id: item.id,
    label: item.label,
    weight: item.weight,
    color: WHEEL_PALETTE[index % WHEEL_PALETTE.length],
    drawn: drawnSet.has(item.id),
  }));
}

function renderWheel() {
  const segments = buildWheelSegments(state);
  wheel.setSegments(segments);

  let label = '候选转盘，当前没有候选';
  if (segments.length > 0) {
    const names = segments
      .slice(0, 12)
      .map((segment) => segment.label)
      .join('、');
    label = `候选转盘，共 ${segments.length} 个候选：${names}${segments.length > 12 ? ' 等' : ''}`;
  }
  elements.wheelCanvas.setAttribute('aria-label', label);
}

function renderPool() {
  const enabled = getEnabledItems(state);
  const odds = getOdds(state);
  const colorMap = new Map(
    enabled.map((item, index) => [item.id, WHEEL_PALETTE[index % WHEEL_PALETTE.length]]),
  );
  const drawnSet = new Set(state.settings.noRepeat ? state.drawnIds : []);

  elements.poolCount.textContent = `${enabled.length} / ${state.items.length} 启用`;

  if (state.items.length === 0) {
    elements.poolList.innerHTML = `
      <li class="pool-empty">
        <span class="empty-mark" aria-hidden="true">?</span>
        <strong>候选池还是空的</strong>
        <p>在下面添加一个候选，或者点右上角「批量导入」。</p>
      </li>`;
    applyPendingFocus();
    return;
  }

  elements.poolList.innerHTML = state.items
    .map((item) => {
      const isDrawn = state.settings.noRepeat && drawnSet.has(item.id);
      const label = escapeHtml(item.label);
      const color = colorMap.get(item.id) || 'var(--faint)';

      let badgeClass = 'pool-badge';
      let badgeText = formatPercent(odds.get(item.id) ?? 0);
      let badgeTitle = '当前轮次的中奖概率';
      if (!item.enabled) {
        badgeClass += ' is-off';
        badgeText = '已停用';
        badgeTitle = '此候选不会参与抽取';
      } else if (isDrawn) {
        badgeClass += ' is-drawn';
        badgeText = '已抽中';
        badgeTitle = '本轮已抽中，下一轮才会回来';
      }

      const rowClass = [
        'pool-item',
        item.enabled ? '' : 'is-disabled',
        isDrawn ? 'is-drawn' : '',
      ]
        .filter(Boolean)
        .join(' ');

      return `
        <li class="${rowClass}" data-id="${escapeHtml(item.id)}">
          <button
            type="button"
            class="mini-switch"
            role="switch"
            aria-checked="${item.enabled ? 'true' : 'false'}"
            aria-label="${item.enabled ? '停用' : '启用'}候选：${label}"
            title="${item.enabled ? '点击停用' : '点击启用'}"
            data-action="toggle"
          ></button>

          <div class="pool-main">
            <span class="color-dot" aria-hidden="true" style="--dot-color: ${color}"></span>
            <div class="pool-label-wrap">
              <button
                type="button"
                class="pool-label"
                data-action="edit"
                title="编辑名称和权重"
                aria-label="编辑候选：${label}"
              >
                <span>${label}</span>
                <svg class="icon" aria-hidden="true"><use href="#icon-pencil"></use></svg>
              </button>
              <span class="${badgeClass}" title="${badgeTitle}">${badgeText}</span>
            </div>
          </div>

          <label class="weight-field" title="权重 1–99，越大越容易抽中">
            <span aria-hidden="true">×</span>
            <input
              type="number"
              inputmode="numeric"
              min="${LIMITS.WEIGHT_MIN}"
              max="${LIMITS.WEIGHT_MAX}"
              step="1"
              value="${item.weight}"
              data-role="weight"
              aria-label="候选 ${label} 的权重"
            />
          </label>

          <button
            type="button"
            class="row-action"
            data-action="remove"
            aria-label="删除候选：${label}"
            title="删除候选"
          >
            <svg class="icon" aria-hidden="true"><use href="#icon-trash"></use></svg>
          </button>
        </li>`;
    })
    .join('');

  applyPendingFocus();
}

function buildRoundHint({ enabled, eligible, noRepeat, roundComplete, target }) {
  if (spinning) return '命运正在转动，稍等片刻…';

  if (enabled.length === 0) {
    return state.items.length === 0
      ? '候选池是空的。先添加候选，或者点「恢复示例」。'
      : '所有候选都被停用了。打开任意一个开关，就能继续抽取。';
  }

  if (roundComplete) {
    return `本轮 ${enabled.length} 个候选已全部抽完；再抽会自动开启新一轮，也可以点「重开本轮」。`;
  }

  if (noRepeat) {
    if (target < state.settings.count) {
      return `本轮还剩 ${eligible.length} 个候选，本次将抽取 ${target} 个。`;
    }
    if (state.drawnIds.length > 0) {
      return `本轮已抽中 ${state.drawnIds.length} 个，抽过的候选暂时移出；全部抽完会自动重开一轮。`;
    }
    return '抽过的候选会暂时移出本轮，直到全部抽完自动开启新一轮。';
  }

  if (target < state.settings.count) {
    return `当前只有 ${enabled.length} 个启用候选，本次将抽取 ${target} 个。`;
  }
  return '抽过的候选仍会留在池中；一次抽多个时，同一次内不会重复。';
}

function renderStage() {
  const enabled = getEnabledItems(state);
  const eligible = getEligibleItems(state);
  const noRepeat = state.settings.noRepeat;
  const roundComplete = noRepeat && enabled.length > 0 && eligible.length === 0;
  const willReset = roundComplete;
  const available = willReset ? enabled.length : eligible.length;
  const target = Math.min(state.settings.count, available);

  // 忙碌状态
  elements.stageCard.classList.toggle('is-spinning', spinning);
  if (spinning) {
    elements.stageCard.setAttribute('aria-busy', 'true');
  } else {
    elements.stageCard.removeAttribute('aria-busy');
  }
  elements.poolPanel.inert = spinning;
  document.body.classList.toggle('is-spinning', spinning);

  // 顶部状态胶囊
  if (enabled.length === 0) {
    elements.roundStatus.textContent = '等待候选';
    elements.roundStatus.dataset.state = 'empty';
  } else if (noRepeat) {
    if (roundComplete) {
      elements.roundStatus.textContent = '本轮已抽完';
      elements.roundStatus.dataset.state = 'complete';
    } else {
      elements.roundStatus.textContent = `本轮剩余 ${eligible.length} / ${enabled.length}`;
      elements.roundStatus.dataset.state = 'idle';
    }
  } else {
    elements.roundStatus.textContent = '可重复抽取';
    elements.roundStatus.dataset.state = 'idle';
  }

  elements.roundHint.textContent = buildRoundHint({
    enabled,
    eligible,
    noRepeat,
    roundComplete,
    target,
  });

  // 抽取数量
  elements.countValue.textContent = String(state.settings.count);
  elements.countDown.disabled = spinning || state.settings.count <= LIMITS.DRAW_MIN;
  elements.countUp.disabled = spinning || state.settings.count >= LIMITS.DRAW_MAX;

  // 撤销 / 重开本轮 / 清空记录
  elements.undoButton.disabled = spinning || state.history.length === 0;
  elements.resetRoundBtn.hidden = !(noRepeat && state.drawnIds.length > 0);
  elements.resetRoundBtn.disabled = spinning;
  elements.clearHistory.disabled = spinning || state.history.length === 0;

  // 主按钮与中心按钮
  let spinText;
  if (spinning) {
    spinText = '转动中…';
  } else if (enabled.length === 0) {
    spinText = '候选取空';
  } else if (willReset) {
    spinText = target === 1 ? '开启新一轮并抽取' : `新一轮 · 抽 ${target} 个`;
  } else if (target === 1 && state.settings.count === 1) {
    spinText = '开始抽取';
  } else {
    spinText = `抽取 ${target} 个`;
  }

  elements.spinLabel.textContent = spinText;
  elements.spinButton.disabled = spinning || enabled.length === 0;
  elements.hubButton.disabled = spinning || enabled.length === 0;

  if (spinning) {
    elements.hubLabel.textContent = '…';
    elements.hubHint.textContent = 'WAIT';
  } else if (enabled.length === 0) {
    elements.hubLabel.textContent = '空';
    elements.hubHint.textContent = 'EMPTY';
  } else {
    elements.hubLabel.textContent = target > 1 ? `×${target}` : '抽';
    elements.hubHint.textContent = 'GO';
  }

  elements.hubButton.setAttribute(
    'aria-label',
    spinning
      ? '转盘正在转动'
      : enabled.length === 0
        ? '暂无候选可抽'
        : `${spinText}，点击转盘中心`,
  );

  // 候选池外围控件
  elements.openBulk.disabled = spinning;
  elements.enableAll.disabled =
    spinning || state.items.length === 0 || state.items.every((item) => item.enabled);
  elements.disableAll.disabled =
    spinning || state.items.length === 0 || state.items.every((item) => !item.enabled);
  elements.resetPool.disabled = spinning;
  elements.noRepeatToggle.checked = noRepeat;
  elements.noRepeatToggle.disabled = spinning;
}

function renderResult() {
  if (spinning) {
    renderSpinningResult();
    return;
  }

  const entry = state.history.at(-1) || null;
  const count = entry?.winners.length ?? 0;

  elements.resultKicker.textContent = count > 1 ? `本次抽中 ${count} 个` : '本次结果';

  if (!entry) {
    elements.resultTime.textContent = '';
    elements.resultTime.removeAttribute('datetime');
    elements.resultBody.innerHTML = `
      <div class="result-empty">
        <span class="result-empty-icon" aria-hidden="true">✦</span>
        <div>
          <strong>还没开始抽</strong>
          <p>点击「开始抽取」，或者直接按空格键</p>
        </div>
      </div>`;
    return;
  }

  elements.resultTime.textContent = formatResultTime(entry.at);
  elements.resultTime.setAttribute('datetime', new Date(entry.at).toISOString());

  if (count === 1) {
    const winner = entry.winners[0];
    const stamp = entry.resetRound ? '新一轮' : entry.noRepeat ? '不重复' : '可重复';
    elements.resultBody.innerHTML = `
      <div class="result-winner">
        <span class="result-number" aria-hidden="true">01</span>
        <strong class="result-name">${escapeHtml(winner.label)}</strong>
        <span class="result-stamp">${stamp}</span>
      </div>`;
    return;
  }

  elements.resultBody.innerHTML = `
    <div class="result-winners">
      ${entry.winners
        .map(
          (winner, index) => `
            <span class="result-chip" style="--i: ${index}">
              <span class="result-chip-index" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span>
              <strong>${escapeHtml(winner.label)}</strong>
            </span>`,
        )
        .join('')}
    </div>`;
}

function renderSpinningResult() {
  elements.resultKicker.textContent = '命运转动中';
  elements.resultTime.textContent = '';
  elements.resultTime.removeAttribute('datetime');
  elements.resultBody.innerHTML = `
    <div class="result-spinning">
      <span class="spinner-dots" aria-hidden="true"><i></i><i></i><i></i></span>
      <span>正在为你挑选…</span>
    </div>`;
}

function renderHistory() {
  const entries = state.history.slice().reverse();
  elements.historyCount.textContent = entries.length
    ? `共 ${state.history.length} 次抽取，最近在前`
    : '还没有记录';
  elements.clearHistory.disabled = spinning || entries.length === 0;

  if (entries.length === 0) {
    elements.historyList.innerHTML = `
      <div class="history-empty">
        <span class="empty-mark" aria-hidden="true">✦</span>
        <strong>还没有抽取记录</strong>
        <p>第一次转动之后，结果会出现在这里。</p>
      </div>`;
    return;
  }

  elements.historyList.innerHTML = entries
    .map((entry) => {
      const tags = [`<span class="tag">${entry.winners.length > 1 ? `${entry.winners.length} 连抽` : '单抽'}</span>`];
      if (entry.noRepeat) {
        tags.push(
          entry.resetRound
            ? '<span class="tag tag-accent">新一轮</span>'
            : '<span class="tag">不重复</span>',
        );
      } else {
        tags.push('<span class="tag">可重复</span>');
      }
      if (entry.requestedCount > entry.winners.length) {
        tags.push('<span class="tag">候选不足</span>');
      }

      const winners = entry.winners
        .map(
          (winner, index) => `
            <span class="winner-pill">
              <b aria-hidden="true">${String(index + 1).padStart(2, '0')}</b>
              ${escapeHtml(winner.label)}
            </span>`,
        )
        .join('');

      return `
        <article class="history-entry">
          <time
            class="history-time"
            datetime="${escapeHtml(new Date(entry.at).toISOString())}"
            title="${escapeHtml(formatFullDateTime(entry.at))}"
          >${escapeHtml(formatHistoryTime(entry.at))}</time>
          <div class="history-body">
            <div class="history-tags">${tags.join('')}</div>
            <div class="history-winners">${winners}</div>
          </div>
        </article>`;
    })
    .join('');
}

function renderAll() {
  applyTheme();
  renderHeaderControls();
  renderWheel();
  renderPool();
  renderStage();
  renderResult();
  renderHistory();
}

/* ==========================================================================
   抽取流程
   ========================================================================== */

function lockForSpin() {
  elements.stageCard.classList.add('is-spinning');
  elements.stageCard.setAttribute('aria-busy', 'true');
  document.body.classList.add('is-spinning');
  elements.poolPanel.inert = true;

  elements.spinButton.disabled = true;
  elements.hubButton.disabled = true;
  elements.countDown.disabled = true;
  elements.countUp.disabled = true;
  elements.undoButton.disabled = true;
  elements.resetRoundBtn.disabled = true;
  elements.clearHistory.disabled = true;
  elements.openBulk.disabled = true;
  elements.enableAll.disabled = true;
  elements.disableAll.disabled = true;
  elements.resetPool.disabled = true;
  elements.noRepeatToggle.disabled = true;

  elements.spinLabel.textContent = '转动中…';
  elements.hubLabel.textContent = '…';
  elements.hubHint.textContent = 'WAIT';
  elements.hubButton.setAttribute('aria-label', '转盘正在转动');
  renderSpinningResult();
}

async function startSpin() {
  if (spinning) return;

  const outcome = draw(state, state.settings.count, {
    rng: secureRandom,
    now: Date.now(),
  });

  if (!outcome.ok) {
    showToast(errorText(outcome.error), 'error');
    return;
  }

  const previousState = state;
  const animationSegments = buildWheelSegments(previousState, {
    forceAllActive: outcome.entry.resetRound,
  });

  spinning = true;
  state = outcome.state;
  wheel.setSegments(animationSegments);
  lockForSpin();
  persistState();

  const prefersReducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = prefersReducedMotion ? 0 : 4100 + Math.random() * 700;

  // 不阻塞转盘启动：音频上下文需要用户手势才能恢复时，动画照常进行。
  void sound.unlock();

  let completed = false;
  try {
    completed = await wheel.spinTo(outcome.entry.winners[0].id, {
      duration,
      reducedMotion: prefersReducedMotion,
      onTick: () => sound.tick(),
    });
  } catch (error) {
    console.error('转盘动画异常：', error);
  }

  spinning = false;
  renderAll();

  if (!completed) {
    showToast('结果已经记录，但转盘动画没有完成。', 'error');
    return;
  }

  sound.win();
  burstConfetti(elements.confettiLayer, {
    count: outcome.entry.winners.length > 1 ? 64 : 44,
  });

  if (outcome.entry.resetRound) {
    showToast('本轮候选已全部抽过，已自动开启新一轮', 'info');
  }
}

/* ==========================================================================
   设置与候选池操作
   ========================================================================== */

function handleThemeToggle() {
  const next = state.settings.theme === 'dark' ? 'light' : 'dark';
  const result = setTheme(state, next);
  if (!result.ok) return;

  // 主题切换只影响样式；即使正在转动，也不需要重绘列表与结果，避免剧透。
  state = result.state;
  persistState();
  applyTheme();
  renderHeaderControls();
}

function handleSoundToggle() {
  const result = setSoundEnabled(state, !state.settings.sound);
  if (!result.ok) return;

  state = result.state;
  persistState();
  sound.setEnabled(state.settings.sound);
  renderHeaderControls();
  if (state.settings.sound) void sound.unlock();
}

function handleAddCandidate(event) {
  event.preventDefault();
  if (spinning) return;

  const result = addCandidate(state, {
    label: elements.addLabel.value,
    weight: elements.addWeight.value,
  });

  if (!result.ok) {
    showToast(errorText(result.error), 'error');
    elements.addLabel.focus();
    elements.addLabel.select();
    return;
  }

  pendingFocus = { type: 'add' };
  elements.addLabel.value = '';
  elements.addWeight.value = '1';
  commit(result.state);
  showToast(`已添加「${result.item.label}」`);
}

function handleToggleCandidate(id) {
  if (spinning) return;
  const item = state.items.find((candidate) => candidate.id === id);
  if (!item) return;

  const result = updateCandidate(state, id, { enabled: !item.enabled });
  if (!result.ok) {
    showToast(errorText(result.error), 'error');
    return;
  }

  pendingFocus = { type: 'toggle', id };
  commit(result.state);
}

function handleRemoveCandidate(id) {
  if (spinning) return;
  const item = state.items.find((candidate) => candidate.id === id);
  if (!item) return;

  const result = removeCandidate(state, id);
  if (!result.ok) {
    showToast(errorText(result.error), 'error');
    return;
  }

  pendingFocus = { type: 'add' };
  commit(result.state);
  showToast(`已删除「${item.label}」`);
}

function handleWeightChange(input) {
  if (spinning) return;
  const row = input.closest('.pool-item');
  if (!row) return;

  const id = row.dataset.id;
  const result = updateCandidate(state, id, { weight: input.value });
  if (!result.ok) {
    showToast(errorText(result.error), 'error');
    renderPool();
    return;
  }

  pendingFocus = { type: 'weight', id };
  commit(result.state);
}

function openEditDialog(id) {
  if (spinning) return;
  const item = state.items.find((candidate) => candidate.id === id);
  if (!item) {
    showToast('这个候选已经不存在了', 'error');
    return;
  }

  editingId = id;
  elements.editLabel.value = item.label;
  elements.editWeight.value = String(item.weight);
  clearEditError();
  openDialog(elements.editDialog);

  window.requestAnimationFrame(() => {
    elements.editLabel.focus();
    elements.editLabel.select();
  });
}

function showEditError(message) {
  elements.editError.textContent = message;
  elements.editError.hidden = false;
}

function clearEditError() {
  elements.editError.textContent = '';
  elements.editError.hidden = true;
}

function handleEditSubmit(event) {
  event.preventDefault();
  if (!editingId) {
    closeDialog(elements.editDialog);
    return;
  }

  const result = updateCandidate(state, editingId, {
    label: elements.editLabel.value,
    weight: elements.editWeight.value,
  });

  if (!result.ok) {
    showEditError(errorText(result.error));
    if (result.error === 'EMPTY_LABEL' || result.error === 'DUPLICATE_LABEL') {
      elements.editLabel.focus();
      elements.editLabel.select();
    } else {
      elements.editWeight.focus();
    }
    return;
  }

  const id = editingId;
  const updated = result.state.items.find((candidate) => candidate.id === id);
  editingId = null;
  closeDialog(elements.editDialog);
  pendingFocus = { type: 'label', id };
  commit(result.state);
  showToast(`已更新「${updated?.label ?? '候选'}」`);
}

function handleEditClosed() {
  editingId = null;
  clearEditError();
}

function handleResetPool() {
  if (spinning) return;

  askConfirm({
    title: '恢复示例候选池？',
    message: `当前 ${state.items.length} 个候选会被替换为示例候选，本轮进度会重置；抽取记录和设置会保留。`,
    confirmLabel: '恢复示例',
    action: () => {
      if (spinning) return;
      const result = resetCandidates(state, SAMPLE_CANDIDATES);
      commit(result.state);
      showToast('已恢复示例候选池');
    },
  });
}

function handleClearHistory() {
  if (spinning || state.history.length === 0) return;

  askConfirm({
    title: '清空抽取记录？',
    message: '所有历史结果都会被删除，且无法恢复。候选池和设置不会受影响。',
    confirmLabel: '清空记录',
    action: () => {
      if (spinning) return;
      const result = clearHistory(state);
      commit(result.state);
      showToast('抽取记录已清空');
    },
  });
}

function handleUndo() {
  if (spinning) return;
  const result = undoLastDraw(state);
  if (!result.ok) {
    showToast(errorText(result.error), 'error');
    return;
  }

  commit(result.state);
  showToast('已撤销上一抽，轮次进度已恢复');
}

function handleResetRound() {
  if (spinning) return;
  const result = resetRound(state);
  if (!result.ok) return;
  commit(result.state);
  showToast('已重开本轮，所有候选重新参与');
}

/* ==========================================================================
   批量导入
   ========================================================================== */

function getBulkMode() {
  const checked = elements.bulkModeRadios.find((radio) => radio.checked);
  return checked?.value === 'replace' ? 'replace' : 'append';
}

function syncBulkModeUi() {
  const mode = getBulkMode();
  const showHint = mode === 'replace' && state.items.length > 0;
  elements.bulkReplaceHint.hidden = !showHint;
  if (showHint) {
    elements.bulkReplaceHint.textContent = `将清空当前 ${state.items.length} 个候选和本轮进度，抽取记录与设置会保留。`;
  }
}

function showBulkError(message) {
  elements.bulkError.textContent = message;
  elements.bulkError.hidden = false;
  elements.bulkText.setAttribute('aria-invalid', 'true');
  elements.bulkText.focus();
}

function clearBulkError() {
  elements.bulkError.textContent = '';
  elements.bulkError.hidden = true;
  elements.bulkText.removeAttribute('aria-invalid');
}

function openBulkDialog() {
  if (spinning) return;

  elements.bulkText.value = '';
  const appendRadio = elements.bulkModeRadios.find((radio) => radio.value === 'append');
  if (appendRadio) appendRadio.checked = true;
  clearBulkError();
  syncBulkModeUi();
  openDialog(elements.bulkDialog);

  window.requestAnimationFrame(() => elements.bulkText.focus());
}

function handleBulkSubmit(event) {
  event.preventDefault();
  if (spinning) return;

  const parsed = parseBulkText(elements.bulkText.value);
  if (parsed.entries.length === 0) {
    showBulkError(parsed.warnings[0] ? `没有识别到候选：${parsed.warnings[0]}` : '没有识别到候选，请每行写一个名称。');
    return;
  }

  const mode = getBulkMode();
  let nextState;
  let added = 0;
  let skippedDuplicates = 0;
  let limitHit = false;

  if (mode === 'replace') {
    nextState = replaceCandidates(state, parsed.entries).state;
    added = nextState.items.length;
  } else {
    let working = state;
    for (const entry of parsed.entries) {
      const result = addCandidate(working, entry);
      if (result.ok) {
        working = result.state;
        added += 1;
      } else if (result.error === 'DUPLICATE_LABEL') {
        skippedDuplicates += 1;
      } else if (result.error === 'ITEM_LIMIT') {
        limitHit = true;
        break;
      } else {
        break;
      }
    }

    if (added === 0) {
      const reason =
        limitHit || state.items.length >= LIMITS.ITEMS
          ? `候选数量已达上限 ${LIMITS.ITEMS} 个。`
          : skippedDuplicates > 0
            ? '这些候选已经在候选池里了，没有新增。'
            : '没有新增任何候选。';
      showBulkError(reason);
      return;
    }
    nextState = working;
  }

  closeDialog(elements.bulkDialog);
  commit(nextState);

  let summary =
    mode === 'replace' ? `已替换为 ${added} 个候选` : `已添加 ${added} 个候选`;
  const skippedParts = [];
  if (mode === 'append' && skippedDuplicates > 0) skippedParts.push(`${skippedDuplicates} 个重名`);
  if (mode === 'append' && limitHit) skippedParts.push('超出上限的部分');
  if (skippedParts.length > 0) summary += `，跳过 ${skippedParts.join('、')}`;
  showToast(`${summary}。`);

  if (parsed.warnings.length > 0) {
    showToast(
      `导入提示：${parsed.warnings[0]}${parsed.warnings.length > 1 ? `（共 ${parsed.warnings.length} 条）` : ''}`,
      'info',
    );
  }
}

/* ==========================================================================
   事件绑定
   ========================================================================== */

elements.spinButton.addEventListener('click', () => {
  void startSpin();
});
elements.hubButton.addEventListener('click', () => {
  void startSpin();
});

elements.countDown.addEventListener('click', () => {
  if (spinning) return;
  commit(setDrawCount(state, state.settings.count - 1).state);
});

elements.countUp.addEventListener('click', () => {
  if (spinning) return;
  commit(setDrawCount(state, state.settings.count + 1).state);
});

elements.undoButton.addEventListener('click', handleUndo);
elements.resetRoundBtn.addEventListener('click', handleResetRound);

elements.themeToggle.addEventListener('click', handleThemeToggle);
elements.soundToggle.addEventListener('click', handleSoundToggle);

elements.helpOpen.addEventListener('click', () => openDialog(elements.helpDialog));
elements.helpClose.addEventListener('click', () => closeDialog(elements.helpDialog));
elements.helpDone.addEventListener('click', () => closeDialog(elements.helpDialog));

elements.noRepeatToggle.addEventListener('change', () => {
  if (spinning) return;
  commit(setNoRepeat(state, elements.noRepeatToggle.checked).state);
});

elements.poolList.addEventListener('click', (event) => {
  if (spinning) return;
  const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
  if (!target) return;
  const row = target.closest('.pool-item');
  if (!row) return;

  const id = row.dataset.id;
  const action = target.dataset.action;
  if (action === 'toggle') handleToggleCandidate(id);
  else if (action === 'edit') openEditDialog(id);
  else if (action === 'remove') handleRemoveCandidate(id);
});

elements.poolList.addEventListener('change', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.dataset.role === 'weight') handleWeightChange(target);
});

elements.poolList.addEventListener('keydown', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.dataset.role !== 'weight') return;

  if (event.key === 'Enter') {
    event.preventDefault();
    target.blur();
  }
});

elements.addForm.addEventListener('submit', handleAddCandidate);

elements.enableAll.addEventListener('click', () => {
  if (spinning) return;
  commit(setAllCandidatesEnabled(state, true).state);
});

elements.disableAll.addEventListener('click', () => {
  if (spinning) return;
  commit(setAllCandidatesEnabled(state, false).state);
});

elements.resetPool.addEventListener('click', handleResetPool);
elements.clearHistory.addEventListener('click', handleClearHistory);

elements.openBulk.addEventListener('click', openBulkDialog);
elements.bulkClose.addEventListener('click', () => closeDialog(elements.bulkDialog));
elements.bulkCancel.addEventListener('click', () => closeDialog(elements.bulkDialog));
elements.bulkForm.addEventListener('submit', handleBulkSubmit);
elements.bulkForm.addEventListener('input', clearBulkError);

elements.bulkModeRadios.forEach((radio) => {
  radio.addEventListener('change', () => {
    clearBulkError();
    syncBulkModeUi();
  });
});

elements.presetButtons.forEach((button) => {
  button.addEventListener('click', () => {
    const preset = BULK_PRESETS.find((item) => item.id === button.dataset.preset);
    if (!preset) return;
    elements.bulkText.value = preset.text;
    clearBulkError();
    elements.bulkText.focus();
    elements.bulkText.setSelectionRange(preset.text.length, preset.text.length);
  });
});

elements.bulkText.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    elements.bulkForm.requestSubmit();
  }
});

elements.editForm.addEventListener('submit', handleEditSubmit);
elements.editForm.addEventListener('input', clearEditError);
elements.editClose.addEventListener('click', () => closeDialog(elements.editDialog));
elements.editCancel.addEventListener('click', () => closeDialog(elements.editDialog));
elements.editDialog.addEventListener('close', handleEditClosed);

elements.confirmForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const action = confirmAction;
  confirmAction = null;
  closeDialog(elements.confirmDialog);
  if (typeof action === 'function') action();
});
elements.confirmCancel.addEventListener('click', () => {
  confirmAction = null;
  closeDialog(elements.confirmDialog);
});
elements.confirmDialog.addEventListener('close', () => {
  confirmAction = null;
});

// 点击弹窗外部的遮罩关闭弹窗。
for (const dialog of [
  elements.bulkDialog,
  elements.helpDialog,
  elements.editDialog,
  elements.confirmDialog,
]) {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeDialog(dialog);
  });
}

// 全局空格快捷键：焦点不在输入控件、也没有弹窗时触发抽取。
document.addEventListener('keydown', (event) => {
  if (event.code !== 'Space' && event.key !== ' ') return;
  if (event.defaultPrevented || event.repeat) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (document.querySelector('dialog[open]')) return;

  const target = event.target;
  if (
    target instanceof Element &&
    target.closest(
      'input, textarea, select, button, a, summary, label, [contenteditable="true"], [role="button"], [role="switch"], [role="radio"], [role="option"]',
    )
  ) {
    return;
  }

  event.preventDefault();
  void startSpin();
});

/* ==========================================================================
   启动
   ========================================================================== */

renderAll();

if (boot.status === 'empty' || boot.status === 'recovered') {
  persistState();
}
if (boot.status === 'recovered') {
  showToast('本地存档损坏或版本不兼容，已恢复示例数据', 'error');
} else if (boot.status === 'unavailable') {
  showToast('浏览器禁用了本地存储，本次改动不会被保存', 'error');
}
