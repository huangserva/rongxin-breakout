import assert from 'node:assert/strict';
import { createReadStream, statSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root, 'dist');
const shots = join(root, 'docs/mobile');
const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
mkdirSync(shots, { recursive: true });

const server = createServer((request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  const file = join(dist, pathname === '/' ? 'index.html' : pathname);
  if (!file.startsWith(dist + sep) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
    response.writeHead(404).end();
    return;
  }
  response.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
  createReadStream(file).pipe(response);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await puppeteer.launch({
    executablePath: chrome,
    headless: true,
    defaultViewport: { width: 2400, height: 1080, deviceScaleFactor: 1, hasTouch: true, isMobile: true },
    userDataDir: join(root, '.tmp', 'mobile-browser'),
    args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--hide-scrollbars'],
  });
  const page = (await browser.pages())[0];
  const session = await page.createCDPSession();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('requestfailed', (req) => errors.push(`${req.failure()?.errorText} ${req.url()}`));
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(`${res.status()} ${res.url()}`);
  });

  const go = async (query) => {
    await page.goto(url + '/?' + query, { waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.__rongxin), { timeout: 30000 });
    const report = await page.evaluate(() => window.__rongxin.view.report);
    assert.equal(report.whitebox, false);
    assert.equal(report.assetFailures.length, 0);
    assert.equal(report.envFailures.length, 0);
    console.log(`${query} → ${report.quality}，主角模型 ${report.playerModel}`);
    return report;
  };
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) });
  const tick = () => page.evaluate(() => window.__rongxin.game.getState().tick);
  const start = () => page.tap('.mobile-overlay [data-primary]');

  const mid = await go('touch=1&fx=mid&god=1');
  assert.equal(mid.quality, 'mid');
  assert.equal(await tick(), 0);
  await shot('touch-menu');
  await start();
  await page.waitForFunction(() => window.__rongxin.game.getState().tick > 3);

  const send = (type, touchPoints = []) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
  const button = await page.$eval('[data-action="fire"]', (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await send('touchStart', [{ x: 160, y: 840, id: 1 }, { x: 1530, y: 600, id: 2 }, { ...button, id: 3 }]);
  await send('touchMove', [{ x: 185, y: 793, id: 1 }, { x: 1490, y: 588, id: 2 }, { ...button, id: 3 }]);
  await page.waitForFunction(() => {
    const { intent, player } = window.__rongxin.game.getState();
    return intent.fire && intent.moveX > 0 && intent.moveZ > 0 && Math.abs(player.yaw) > 0.05;
  });
  await shot('touch-hud');
  await send('touchEnd');
  await page.waitForFunction(() => {
    const { intent } = window.__rongxin.game.getState();
    return !intent.fire && intent.moveX === 0 && intent.moveZ === 0;
  });
  await page.tap('.mobile-pause');
  const pausedAt = await tick();
  await delay(500);
  assert.equal(await tick(), pausedAt);
  await start();
  await page.waitForFunction((t) => window.__rongxin.game.getState().tick > t, {}, pausedAt);
  await delay(1300);
  await shot('touch-mid');

  const low = await go('touch=1&fx=low&god=1');
  assert.equal(low.quality, 'low');
  await start();
  await page.waitForFunction(() => window.__rongxin.game.getState().tick > 30);
  await shot('touch-low');

  await page.evaluate(() => {
    const { view } = window.__rongxin;
    window.oldEnvironment = view.scene.environment;
    view.renderer.forceContextLoss();
  });
  await page.waitForFunction(() => document.querySelector('#mobile-title').textContent === '正在恢复画面…');
  await page.evaluate(() => window.__rongxin.view.renderer.forceContextRestore());
  await page.waitForFunction(() => {
    const env = window.__rongxin.view.scene.environment;
    return env && env !== window.oldEnvironment && document.querySelector('#mobile-title').textContent === '游戏已暂停';
  });
  await start();
  const restoredAt = await tick();
  await page.waitForFunction((t) => window.__rongxin.game.getState().tick > t, {}, restoredAt);

  await page.setViewport({ width: 1080, height: 1920, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  await page.waitForFunction(() => document.querySelector('#mobile-title').textContent === '请横屏游玩');

  const storageProbe = await page.evaluateOnNewDocument(() => {
    if (!location.search.includes('demo=1')) return;
    for (const type of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(window, type, {
        get() { throw new Error(`演示模式访问了 ${type}`); },
        configurable: true,
      });
    }
  });
  await go('demo=1&clean=1&cam=cine&timescale=0.5&seed=42&fx=mid&god=1');
  await page.waitForFunction(() => window.__rongxin.game.getState().tick > 45);
  const demo = await page.evaluate(() => ({
    hidden: getComputedStyle(document.querySelector('#crosshair')).display === 'none',
    muted: window.__rongxin.audio.context === null,
    noPrompt: document.querySelector('.mobile-overlay').hidden,
    cameraAspect: window.__rongxin.view.camera.aspect,
  }));
  assert.deepEqual(demo, { hidden: true, muted: true, noPrompt: true, cameraAspect: 1080 / 1920 });
  await shot('demo-portrait');
  await page.removeScriptToEvaluateOnNewDocument(storageProbe.identifier);

  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1, hasTouch: false, isMobile: false });
  assert.equal((await go('touch=0&spawn=0')).quality, 'high');
  await page.waitForFunction(() => window.__rongxin.game.getState().tick > 3);
  assert.equal(await page.$('.mobile-controls'), null);
  assert.deepEqual(errors, []);
  console.log('触控、暂停、横屏提示、WebGL 恢复、竖屏静音演示、桌面入口全部通过。');
} finally {
  try {
    if (browser) await browser.close();
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
