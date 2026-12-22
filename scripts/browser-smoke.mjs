#!/usr/bin/env node
/**
 * 可选的浏览器冒烟测试（零依赖，使用本机 Chrome / Edge 的 DevTools 协议）。
 *
 * 用法：
 *   npm run test:browser
 *   QA_OUTPUT=docs/screenshots npm run test:browser
 *   CHROME_PATH="C:\...\chrome.exe" npm run test:browser
 *
 * 说明：
 * - 脚本会自行启动静态服务器和一个临时 Chrome 配置目录；
 * - 覆盖：初始渲染、真实转动、多抽、撤销、添加/编辑/权重/启停、批量追加与替换、
 *   主题切换、刷新后持久化、减少动态效果、移动端横向溢出检查，并输出截图；
 * - 需要 Node.js 22+（使用内置 WebSocket 与 fetch）。
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WHEEL_PALETTE } from '../src/ui/palette.js';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const SERVER_ENTRY = path.join(ROOT, 'scripts', 'serve.mjs');
const ARTIFACT_DIR = path.resolve(ROOT, process.env.QA_OUTPUT || 'qa-artifacts');
const STATE_KEY = 'fortune-wheel.state.v1';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function logStep(message) {
  console.log(`\n• ${message}`);
}

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.BROWSER_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);

  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error('没有找到 Chrome/Edge。请设置 CHROME_PATH 环境变量后重试。');
  }
  return found;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} ${url}`);
  return response.json();
}

async function waitForHttp(url, { timeout = 15000, label = url } = {}) {
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await sleep(150);
  }
  throw new Error(`等待 ${label} 超时：${lastError?.message ?? '未知错误'}`);
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    let sequence = 0;
    const pending = new Map();
    const listeners = new Map();

    const failAll = (error) => {
      for (const entry of pending.values()) entry.reject(error);
      pending.clear();
    };

    socket.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          return new Promise((res, rej) => {
            const id = ++sequence;
            pending.set(id, { res, rej, method });
            socket.send(JSON.stringify({ id, method, params }));
          });
        },
        on(method, handler) {
          if (!listeners.has(method)) listeners.set(method, []);
          listeners.get(method).push(handler);
        },
        close() {
          try {
            socket.close();
          } catch {
            // 已关闭。
          }
        },
      });
    });

    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id) {
        const entry = pending.get(message.id);
        if (!entry) return;
        pending.delete(message.id);
        if (message.error) {
          entry.rej(new Error(`${entry.method}: ${message.error.message}`));
        } else {
          entry.res(message.result);
        }
        return;
      }
      for (const handler of listeners.get(message.method) ?? []) {
        handler(message.params);
      }
    });

    socket.addEventListener('error', () => {
      reject(new Error('与浏览器 DevTools 的连接失败'));
      failAll(new Error('与浏览器 DevTools 的连接失败'));
    });

    socket.addEventListener('close', () => {
      failAll(new Error('DevTools 连接已关闭'));
    });
  });
}

async function main() {
  await mkdir(ARTIFACT_DIR, { recursive: true });

  const appPort = await getFreePort();
  const appUrl = `http://127.0.0.1:${appPort}/`;
  const appServer = spawn(process.execPath, [SERVER_ENTRY, `--port=${appPort}`], {
    cwd: ROOT,
    stdio: 'ignore',
    windowsHide: true,
  });

  let chrome = null;
  let browserCdp = null;
  let profileDir = null;

  try {
    await waitForHttp(appUrl, { label: '静态服务器启动' });
    logStep('静态服务器已启动');

    const browserPath = findBrowser();
    profileDir = await mkdtemp(path.join(os.tmpdir(), 'fortune-wheel-qa-'));
    const debugPort = await getFreePort();
    let browserStderr = '';
    chrome = spawn(
      browserPath,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-sync',
        '--mute-audio',
        '--force-color-profile=srgb',
        `--user-data-dir=${profileDir}`,
        `--remote-debugging-port=${debugPort}`,
        '--window-size=1440,1000',
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
    );
    chrome.stderr.on('data', (chunk) => {
      browserStderr = `${browserStderr}${chunk.toString()}`.slice(-6000);
    });

    const deadline = Date.now() + 20000;
    let target = null;
    while (Date.now() < deadline) {
      if (chrome.exitCode !== null) {
        throw new Error(`浏览器提前退出（代码 ${chrome.exitCode}）：\n${browserStderr}`);
      }
      try {
        const targets = await fetchJson(`http://127.0.0.1:${debugPort}/json/list`);
        target = targets.find((item) => item.type === 'page' && item.webSocketDebuggerUrl);
        if (target) break;
      } catch {
        // 继续等待。
      }
      await sleep(200);
    }
    if (!target) throw new Error(`等待浏览器调试端口超时：\n${browserStderr}`);

    browserCdp = await connectCdp(target.webSocketDebuggerUrl);
    await browserCdp.send('Page.enable');
    await browserCdp.send('Runtime.enable');
    await browserCdp.send('Log.enable');
    logStep('浏览器调试会话已连接');

    const runtimeErrors = [];
    browserCdp.on('Runtime.exceptionThrown', (params) => {
      runtimeErrors.push(
        params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || '未知异常',
      );
    });
    browserCdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type !== 'error') return;
      runtimeErrors.push(
        params.args
          .map((arg) => arg.value ?? arg.description ?? '')
          .filter(Boolean)
          .join(' '),
      );
    });
    browserCdp.on('Log.entryAdded', (params) => {
      if (params.entry?.level !== 'error') return;
      runtimeErrors.push(`${params.entry.source}: ${params.entry.text}`);
    });

    const evaluate = async (expression) => {
      const response = await browserCdp.send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
        userGesture: true,
      });
      if (response.exceptionDetails) {
        const detail =
          response.exceptionDetails.exception?.description || response.exceptionDetails.text;
        throw new Error(`页面脚本执行失败：${detail}\n表达式：${expression.slice(0, 180)}`);
      }
      return response.result?.value;
    };

    const waitFor = async (expression, { timeout = 10000, label = '条件', interval = 100 } = {}) => {
      const end = Date.now() + timeout;
      let lastError = null;
      while (Date.now() < end) {
        try {
          if (await evaluate(`Boolean(${expression})`)) return;
        } catch (error) {
          lastError = error;
        }
        await sleep(interval);
      }
      throw new Error(`等待超时：${label}${lastError ? `（${lastError.message}）` : ''}`);
    };

    const setViewport = async (width, height, { mobile = false, scale = 1 } = {}) => {
      await browserCdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: scale,
        mobile,
      });
      await sleep(180);
    };

    const setMedia = async ({ colorScheme = 'light', reducedMotion = false } = {}) => {
      const features = [{ name: 'prefers-color-scheme', value: colorScheme }];
      // prefers-reduced-motion 不设置即代表 no-preference；显式设置更稳定。
      features.push({
        name: 'prefers-reduced-motion',
        value: reducedMotion ? 'reduce' : 'no-preference',
      });
      await browserCdp.send('Emulation.setEmulatedMedia', { features });
      await sleep(80);
    };

    const capture = async (fileName, { fullPage = false } = {}) => {
      const params = {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: fullPage,
      };
      if (fullPage) {
        const metrics = await browserCdp.send('Page.getLayoutMetrics');
        const size = metrics.cssContentSize;
        params.clip = {
          x: size.x,
          y: size.y,
          width: size.width,
          height: size.height,
          scale: 1,
        };
      }
      const result = await browserCdp.send('Page.captureScreenshot', params);
      await writeFile(path.join(ARTIFACT_DIR, fileName), Buffer.from(result.data, 'base64'));
      console.log(`  截图已保存：${path.join(ARTIFACT_DIR, fileName)}`);
    };

    const setInput = async (selector, value) => {
      await evaluate(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) throw new Error('找不到输入框：' + ${JSON.stringify(selector)});
        element.focus();
        element.value = ${JSON.stringify(value)};
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
    };

    const click = async (selector) => {
      await evaluate(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) throw new Error('找不到元素：' + ${JSON.stringify(selector)});
        element.click();
      })()`);
    };

    const readUi = async () =>
      evaluate(`(() => {
        const rows = [...document.querySelectorAll('#pool-list .pool-item')].map((row) => ({
          label: row.querySelector('.pool-label span')?.textContent ?? '',
          weight: row.querySelector('[data-role="weight"]')?.value ?? '',
          enabled: row.querySelector('[data-action="toggle"]')?.getAttribute('aria-checked') === 'true',
          badge: row.querySelector('.pool-badge')?.textContent ?? '',
        }));
        return {
          title: document.title,
          heading: document.querySelector('.hero h1')?.textContent.trim() ?? '',
          theme: document.documentElement.dataset.theme,
          rows,
          injectedImages: document.querySelectorAll('#pool-list img, #result-body img, #history-list img').length,
          poolCount: document.getElementById('pool-count')?.textContent ?? '',
          status: document.getElementById('round-status')?.textContent ?? '',
          statusState: document.getElementById('round-status')?.dataset.state ?? '',
          spinLabel: document.getElementById('spin-label')?.textContent ?? '',
          spinDisabled: document.getElementById('spin-button')?.disabled ?? false,
          countValue: document.getElementById('count-value')?.textContent ?? '',
          noRepeat: document.getElementById('no-repeat-toggle')?.checked ?? false,
          resultName: document.querySelector('#result-body .result-name')?.textContent ?? null,
          resultChips: [...document.querySelectorAll('#result-body .result-chip strong')].map((node) => node.textContent),
          resultKicker: document.getElementById('result-kicker')?.textContent ?? '',
          historyCount: document.getElementById('history-count')?.textContent ?? '',
          historyRows: document.querySelectorAll('#history-list .history-entry').length,
          undoDisabled: document.getElementById('undo-button')?.disabled ?? false,
          poolInert: document.getElementById('pool-panel')?.inert ?? false,
          stageBusy: document.getElementById('stage-card')?.classList.contains('is-spinning') ?? false,
          canvasWidth: document.getElementById('wheel-canvas')?.width ?? 0,
          overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
          toasts: [...document.querySelectorAll('#toast-region .toast')].map((node) => node.textContent),
        };
      })()`);

    const getStoredState = async () =>
      evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(STATE_KEY)}))`);

    /**
     * 通过读取转盘顶部扇区的像素颜色判断指针指向。
     * 只在“可重复模式”下使用：没有置灰扇区时，颜色才能和色板一一对应。
     */
    const getPointerColorIndex = async () => {
      const rgbPalette = WHEEL_PALETTE.map((hex) => [
        parseInt(hex.slice(1, 3), 16),
        parseInt(hex.slice(3, 5), 16),
        parseInt(hex.slice(5, 7), 16),
      ]);

      return evaluate(`(() => {
        const canvas = document.getElementById('wheel-canvas');
        const ctx = canvas.getContext('2d');
        const size = canvas.width;
        const center = size / 2;
        const palette = ${JSON.stringify(rgbPalette)};
        const counts = new Array(palette.length).fill(0);

        for (const radiusFactor of [0.55, 0.65, 0.75]) {
          const y = Math.round(center - size * 0.432 * radiusFactor);
          for (let offset = -0.05; offset <= 0.05001; offset += 0.01) {
            const x = Math.round(center + size * offset);
            const pixel = ctx.getImageData(x, y, 1, 1).data;
            let best = -1;
            let bestDistance = Infinity;
            palette.forEach((rgb, index) => {
              const distance =
                Math.abs(pixel[0] - rgb[0]) + Math.abs(pixel[1] - rgb[1]) + Math.abs(pixel[2] - rgb[2]);
              if (distance < bestDistance) {
                bestDistance = distance;
                best = index;
              }
            });
            if (bestDistance <= 12) counts[best] += 1;
          }
        }

        let dominant = -1;
        counts.forEach((count, index) => {
          if (count > (counts[dominant] ?? -1)) dominant = index;
        });
        return { dominant, counts };
      })()`);
    };

    const spinAndWait = async ({ expectedWinners = null, timeout = 20000 } = {}) => {
      const before = await getStoredState();
      await click('#spin-button');
      await waitFor("!document.getElementById('stage-card').classList.contains('is-spinning')", {
        timeout,
        label: '一次抽取完成',
      });
      const after = await getStoredState();
      assert.equal(after.history.length, before.history.length + 1, '历史记录应增加 1 条');
      const latest = after.history.at(-1);
      if (expectedWinners !== null) {
        assert.equal(latest.winners.length, expectedWinners, '实际抽中数量应符合预期');
      }
      return latest;
    };

    // ---------- 首次加载 ----------
    await setViewport(1440, 1000);
    await setMedia({ colorScheme: 'light', reducedMotion: false });
    await browserCdp.send('Page.navigate', { url: appUrl });
    await waitFor(
      "document.readyState === 'complete' && document.querySelectorAll('#pool-list .pool-item').length === 8",
      { label: '页面完成首次渲染' },
    );
    await waitFor("document.getElementById('wheel-canvas').width > 100", { label: '转盘画布尺寸' });
    await sleep(250);

    let ui = await readUi();
    let state = await getStoredState();
    assert.match(ui.title, /命运转盘/);
    assert.equal(ui.theme, 'light');
    assert.equal(ui.rows.length, 8);
    assert.equal(state.items.length, 8);
    assert.equal(ui.status, '本轮剩余 8 / 8');
    assert.equal(ui.spinLabel, '开始抽取');
    assert.equal(ui.spinDisabled, false);
    assert.equal(ui.countValue, '1');
    assert.equal(ui.noRepeat, true);
    assert.equal(ui.historyRows, 0);
    assert.equal(ui.overflowX, false, '桌面端不应出现横向滚动');
    assert.equal(ui.canvasWidth > 100, true);
    console.log(`  页面标题：${ui.title}`);
    console.log(`  主标题：${ui.heading}`);

    await capture('01-desktop-initial.png');
    await capture('01-desktop-initial-full.png', { fullPage: true });
    logStep('首次加载与初始截图通过');

    // ---------- 正常转动（真实动画） ----------
    await click('#spin-button');
    await waitFor("document.getElementById('stage-card').classList.contains('is-spinning')", {
      label: '转盘进入转动状态',
    });
    ui = await readUi();
    assert.equal(ui.spinDisabled, true);
    assert.equal(ui.poolInert, true, '转动时候选池应暂时不可操作');
    assert.equal(ui.toasts.length, 0);
    console.log('  转动中：候选池已锁定，主按钮已禁用');

    await waitFor("!document.getElementById('stage-card').classList.contains('is-spinning')", {
      timeout: 25000,
      label: '首次真实转动完成',
    });
    const stateAfterFirst = await getStoredState();
    assert.equal(stateAfterFirst.history.length, 1);
    const firstEntry = stateAfterFirst.history.at(-1);
    assert.equal(firstEntry.winners.length, 1);
    await sleep(250);
    ui = await readUi();
    assert.equal(ui.stageBusy, false);
    assert.equal(ui.poolInert, false);
    assert.equal(ui.resultName, firstEntry.winners[0].label);
    assert.equal(ui.resultKicker, '本次结果');
    assert.equal(ui.historyRows, 1);
    assert.match(ui.historyCount, /共 1 次抽取/);
    assert.equal(ui.status, '本轮剩余 7 / 8');
    assert.equal(ui.undoDisabled, false);

    state = await getStoredState();
    assert.equal(state.history.length, 1);
    assert.equal(state.drawnIds.length, 1);
    assert.equal(state.settings.sound, true);
    console.log(`  第一次抽取结果：${firstEntry.winners[0].label}`);
    logStep('真实转动、候选锁定与结果写入通过');

    // ---------- 后续功能用“减少动态效果”加速 ----------
    await setMedia({ colorScheme: 'light', reducedMotion: true });

    await click('#count-up');
    await click('#count-up');
    ui = await readUi();
    assert.equal(ui.countValue, '3');
    assert.equal(ui.spinLabel, '抽取 3 个');

    const multiEntry = await spinAndWait({ expectedWinners: 3, timeout: 10000 });
    state = await getStoredState();
    assert.equal(new Set(multiEntry.winners.map((winner) => winner.id)).size, 3, '多抽内部不应重复');
    assert.equal(state.drawnIds.length, 4);
    ui = await readUi();
    assert.equal(ui.resultChips.length, 3);
    assert.equal(ui.resultKicker, '本次抽中 3 个');
    assert.equal(ui.status, '本轮剩余 4 / 8');
    assert.equal(ui.historyRows, 2);
    console.log(`  三连抽结果：${multiEntry.winners.map((winner) => winner.label).join('、')}`);
    logStep('三连抽、结果展示与轮次进度通过');

    // ---------- 撤销 ----------
    await click('#undo-button');
    await waitFor("document.querySelectorAll('#history-list .history-entry').length === 1", {
      label: '撤销后历史恢复为 1 条',
    });
    state = await getStoredState();
    assert.equal(state.history.length, 1);
    assert.equal(state.drawnIds.length, 1, '撤销后应恢复上一抽之前的轮次进度');
    ui = await readUi();
    assert.equal(ui.resultName, firstEntry.winners[0].label, '撤销后结果区应回退到上一抽');
    assert.equal(ui.status, '本轮剩余 7 / 8');
    await click('#count-down');
    await click('#count-down');
    assert.equal((await readUi()).countValue, '1');
    logStep('撤销与结果回退通过');

    // ---------- 添加、转义安全、编辑、权重、启停 ----------
    await setInput('#add-label', '<img src=x onerror=a()>');
    await setInput('#add-weight', '2');
    await evaluate("document.getElementById('add-form').requestSubmit()");
    await waitFor("document.querySelectorAll('#pool-list .pool-item').length === 9", {
      label: '首个候选添加完成',
    });
    ui = await readUi();
    assert.equal(ui.rows.length, 9);
    assert.equal(ui.injectedImages, 0, '候选名称必须被转义，不能注入 HTML');
    assert.ok(ui.rows.some((row) => row.label.includes('<img')), '应保留原始文本内容');
    await evaluate(`(() => {
      const row = [...document.querySelectorAll('#pool-list .pool-item')]
        .find((item) => item.querySelector('.pool-label span')?.textContent.includes('<img'));
      row?.querySelector('[data-action="remove"]')?.click();
    })()`);
    await waitFor("document.querySelectorAll('#pool-list .pool-item').length === 8", {
      label: '移除测试注入候选',
    });

    await setInput('#add-label', '测试候选');
    await setInput('#add-weight', '2');
    await evaluate("document.getElementById('add-form').requestSubmit()");
    await waitFor("document.querySelectorAll('#pool-list .pool-item').length === 9", {
      label: '添加普通候选',
    });
    state = await getStoredState();
    assert.ok(state.items.some((item) => item.label === '测试候选' && item.weight === 2));

    await click('#open-bulk');
    await waitFor("document.getElementById('bulk-dialog').open", { label: '批量导入弹窗打开' });
    await setInput('#bulk-text', '测试候选\n新候选 | 2\n- 第三个');
    await evaluate("document.getElementById('bulk-form').requestSubmit()");
    await waitFor("!document.getElementById('bulk-dialog').open", { label: '批量导入弹窗关闭' });
    await waitFor("document.querySelectorAll('#pool-list .pool-item').length === 11", {
      label: '批量追加完成',
    });
    state = await getStoredState();
    assert.equal(state.items.length, 11);
    assert.equal(state.items.filter((item) => item.label === '测试候选').length, 1, '重名项应被跳过');
    assert.ok(state.items.some((item) => item.label === '新候选' && item.weight === 2));
    assert.ok(state.items.some((item) => item.label === '第三个'));
    ui = await readUi();
    assert.ok(ui.toasts.some((text) => text.includes('已添加 2 个候选')));
    console.log(`  批量追加后候选数：${state.items.length}`);

    await evaluate("document.querySelector('#pool-list .pool-item [data-action=edit]').click()");
    await waitFor("document.getElementById('edit-dialog').open", { label: '编辑弹窗打开' });
    await setInput('#edit-label', '改名火锅');
    await setInput('#edit-weight', '7');
    await evaluate("document.getElementById('edit-form').requestSubmit()");
    await waitFor("!document.getElementById('edit-dialog').open", { label: '编辑弹窗关闭' });
    state = await getStoredState();
    assert.equal(state.items[0].label, '改名火锅');
    assert.equal(state.items[0].weight, 7);

    await setInput('#pool-list .pool-item [data-role="weight"]', '2');
    await waitFor("document.querySelector('#pool-list .pool-item [data-role=\"weight\"]').value === '2'", {
      label: '权重更新',
    });
    state = await getStoredState();
    assert.equal(state.items[0].weight, 2);

    await evaluate("document.querySelector('#pool-list .pool-item [data-action=toggle]').click()");
    await waitFor("document.querySelector('#pool-list .pool-item [data-action=toggle]').getAttribute('aria-checked') === 'false'", {
      label: '候选停用',
    });
    state = await getStoredState();
    assert.equal(state.items[0].enabled, false);
    await evaluate("document.querySelector('#pool-list .pool-item [data-action=toggle]').click()");
    await waitFor("document.querySelector('#pool-list .pool-item [data-action=toggle]').getAttribute('aria-checked') === 'true'", {
      label: '候选重新启用',
    });
    state = await getStoredState();
    assert.equal(state.items[0].enabled, true);
    logStep('添加、转义、编辑、权重与启停通过');

    // ---------- 批量替换模板 ----------
    await click('#open-bulk');
    await waitFor("document.getElementById('bulk-dialog').open", { label: '批量导入弹窗再次打开' });
    await evaluate("document.querySelector('[data-preset=\"weekend\"]').click()");
    await evaluate("document.querySelector('input[name=\"bulk-mode\"][value=\"replace\"]').click()");
    await waitFor("!document.getElementById('bulk-replace-hint').hidden", { label: '替换提示显示' });
    await evaluate("document.getElementById('bulk-form').requestSubmit()");
    await waitFor("!document.getElementById('bulk-dialog').open", { label: '批量替换弹窗关闭' });
    await waitFor("document.querySelectorAll('#pool-list .pool-item').length === 7", {
      label: '模板替换候选池',
    });
    state = await getStoredState();
    assert.equal(state.items[0].label, '公园野餐');
    assert.equal(state.items.length, 7);
    assert.deepEqual(state.drawnIds, [], '替换候选后本轮进度应重置');
    assert.equal(state.history.length, 1, '替换候选不应清空历史');
    assert.equal((await readUi()).status, '本轮剩余 7 / 7');

    // ---------- 恢复示例（确认弹窗） ----------
    await click('#reset-pool');
    await waitFor("document.getElementById('confirm-dialog').open", { label: '恢复示例确认弹窗' });
    await click('#confirm-ok');
    await waitFor("!document.getElementById('confirm-dialog').open", { label: '确认弹窗关闭' });
    await waitFor("document.querySelectorAll('#pool-list .pool-item').length === 8", {
      label: '恢复 8 个示例候选',
    });
    state = await getStoredState();
    assert.equal(state.items[0].label, '火锅');
    assert.equal(state.history.length, 1, '恢复示例应保留历史');
    logStep('批量替换、恢复示例与确认弹窗通过');

    // ---------- 主题、刷新持久化、清空记录 ----------
    await click('#theme-toggle');
    await waitFor("document.documentElement.dataset.theme === 'dark'", { label: '切换到深色主题' });
    assert.equal((await getStoredState()).settings.theme, 'dark');

    await browserCdp.send('Page.reload', { ignoreCache: true });
    await waitFor(
      "document.readyState === 'complete' && document.querySelectorAll('#pool-list .pool-item').length === 8 && document.documentElement.dataset.theme === 'dark'",
      { label: '刷新后恢复深色主题与候选池' },
    );
    await sleep(250);
    state = await getStoredState();
    ui = await readUi();
    assert.equal(ui.theme, 'dark');
    assert.equal(state.history.length, 1, '刷新后历史应保留');
    assert.equal(ui.resultName, firstEntry.winners[0].label);
    console.log('  刷新后深色主题、候选池、历史与上次结果均已恢复');

    await click('#clear-history');
    await waitFor("document.getElementById('confirm-dialog').open", { label: '清空记录确认弹窗' });
    await click('#confirm-ok');
    await waitFor("!document.getElementById('confirm-dialog').open", { label: '清空记录确认关闭' });
    await waitFor("document.querySelectorAll('#history-list .history-entry').length === 0", {
      label: '历史记录清空',
    });
    state = await getStoredState();
    assert.equal(state.history.length, 0);
    ui = await readUi();
    assert.equal(ui.resultName, null, '清空历史后结果区应回到空态');
    assert.equal(ui.resultChips.length, 0);
    assert.equal(ui.resultKicker, '本次结果');
    logStep('主题切换、刷新持久化与清空记录通过');

    // ---------- 生成最终展示截图所需的状态 ----------
    await setMedia({ colorScheme: 'light', reducedMotion: true });
    await click('#theme-toggle');
    await waitFor("document.documentElement.dataset.theme === 'light'", { label: '切回浅色主题' });
    await setViewport(1440, 1000);
    await evaluate('window.scrollTo(0, 0)');
    for (let index = 0; index < 3; index += 1) {
      await spinAndWait({ expectedWinners: 1, timeout: 10000 });
    }
    // 等“抽取记录已清空”的提示消失，截图更干净。
    await sleep(3100);
    state = await getStoredState();
    ui = await readUi();
    assert.equal(state.history.length, 3);
    assert.equal(state.drawnIds.length, 3);
    assert.equal(ui.status, '本轮剩余 5 / 8');
    assert.equal(ui.historyRows, 3);
    assert.equal(ui.overflowX, false);

    await capture('02-desktop-result-light.png');
    await capture('02-desktop-result-light-full.png', { fullPage: true });

    // 弹窗视觉检查
    await click('#help-open');
    await waitFor("document.getElementById('help-dialog').open", { label: '玩法弹窗打开' });
    await sleep(200);
    await capture('05-help-dialog.png');
    await click('#help-close');
    await waitFor("!document.getElementById('help-dialog').open", { label: '玩法弹窗关闭' });

    await click('#open-bulk');
    await waitFor("document.getElementById('bulk-dialog').open", { label: '批量导入弹窗打开（截图）' });
    await sleep(200);
    await capture('05-bulk-dialog.png');
    await click('#bulk-cancel');
    await waitFor("!document.getElementById('bulk-dialog').open", { label: '批量导入弹窗关闭（截图）' });

    await evaluate("document.querySelector('#pool-list .pool-item [data-action=edit]').click()");
    await waitFor("document.getElementById('edit-dialog').open", { label: '编辑弹窗打开（截图）' });
    await sleep(200);
    await capture('05-edit-dialog.png');
    await click('#edit-cancel');
    await waitFor("!document.getElementById('edit-dialog').open", { label: '编辑弹窗关闭（截图）' });

    state = await getStoredState();
    assert.equal(state.items.length, 8, '打开并取消弹窗不应改变候选');
    assert.equal(state.history.length, 3, '打开并取消弹窗不应改变历史');
    assert.equal(state.drawnIds.length, 3, '打开并取消弹窗不应改变轮次进度');

    await click('#theme-toggle');
    await waitFor("document.documentElement.dataset.theme === 'dark'", { label: '展示用深色主题' });
    await sleep(250);
    await capture('03-desktop-result-dark.png');
    await click('#theme-toggle');
    await waitFor("document.documentElement.dataset.theme === 'light'", { label: '切回浅色主题' });

    await setViewport(390, 844, { mobile: true, scale: 2 });
    await setMedia({ colorScheme: 'light', reducedMotion: true });
    await evaluate('window.scrollTo(0, 0)');
    await sleep(400);
    ui = await readUi();
    assert.equal(ui.overflowX, false, '移动端不应出现横向滚动');
    await capture('04-mobile-light.png');
    await capture('04-mobile-light-full.png', { fullPage: true });
    logStep('桌面浅色、桌面深色、移动端截图已生成');

    // ---------- 指针与结果一致性回归 ----------
    // 可重复模式下所有扇区都是不透明纯色，才能用顶部像素颜色判断指针位置。
    await setViewport(1440, 1000);
    await setMedia({ colorScheme: 'light', reducedMotion: true });
    await click('#no-repeat-toggle');
    await waitFor("document.getElementById('round-status').textContent === '可重复抽取'", {
      label: '关闭本轮不重复',
    });

    for (let round = 0; round < 3; round += 1) {
      const entry = await spinAndWait({ expectedWinners: 1, timeout: 10000 });
      const stored = await getStoredState();
      const enabled = stored.items.filter((item) => item.enabled);
      const winnerIndex = enabled.findIndex((item) => item.id === entry.winners[0].id);
      const pointer = await getPointerColorIndex();
      const expectedColorIndex = ((winnerIndex % WHEEL_PALETTE.length) + WHEEL_PALETTE.length) % WHEEL_PALETTE.length;
      assert.equal(
        pointer.dominant,
        expectedColorIndex,
        `指针颜色 ${pointer.dominant} 与抽中候选「${entry.winners[0].label}」的颜色 ${expectedColorIndex} 不一致`,
      );
      console.log(`  指针回归：${entry.winners[0].label} 与转盘顶部颜色一致（#${expectedColorIndex}）`);
    }
    logStep('转盘指针与抽中结果一致性通过');

    // ---------- 空格快捷键 ----------
    const beforeKeyboard = await getStoredState();
    await evaluate(`document.body.dispatchEvent(new KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      bubbles: true,
      cancelable: true,
    }))`);
    await waitFor("!document.getElementById('stage-card').classList.contains('is-spinning')", {
      label: '空格快捷键触发的抽取完成',
    });
    const afterKeyboard = await getStoredState();
    assert.equal(afterKeyboard.history.length, beforeKeyboard.history.length + 1, '空格键应触发一次抽取');
    logStep('空格快捷键触发抽取通过');

    // 控制台错误（忽略浏览器自身的资源/网络噪声之前，先打印出来便于排查）。
    assert.deepEqual(runtimeErrors, [], `页面产生了运行时错误：\n${runtimeErrors.join('\n')}`);

    console.log('\n全部浏览器检查通过 ✔');
    console.log(`截图目录：${ARTIFACT_DIR}`);
  } finally {
    try {
      if (browserCdp) await Promise.race([browserCdp.send('Browser.close'), sleep(1000)]);
    } catch {
      // 忽略关闭异常。
    }
    browserCdp?.close();

    if (chrome && chrome.exitCode === null) {
      chrome.kill();
    }
    if (profileDir) {
      await sleep(300);
      await rm(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }).catch(
        () => {},
      );
    }
    if (appServer.exitCode === null) appServer.kill();
  }
}

main().catch((error) => {
  console.error('\n浏览器冒烟测试失败：');
  console.error(error);
  process.exitCode = 1;
});
