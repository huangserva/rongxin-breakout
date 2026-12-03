import assert from 'node:assert/strict';
import { createReadStream, statSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root, 'dist');
const shots = join(root, 'docs/shots');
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
    defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
    userDataDir: join(root, '.tmp', 'merge-browser'),
    args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--hide-scrollbars'],
  });
  const page = (await browser.pages())[0];
  const session = await page.createCDPSession();
  const errors = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error(error);
  });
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
  const shot = (name) => page.screenshot({ path: join(shots, `merge-${name}.png`) });
  const tick = () => page.evaluate(() => window.__rongxin.game.getTick());
  const waitForMode = (mode) => page.waitForFunction(
    (value) => window.__rongxin.ui.flow.state === value, { timeout: 8000 }, mode);
  const start = () => page.tap('#rx-ui [data-action="start"]');

  await go('');
  await waitForMode('menu');
  assert.equal(await tick(), 0);
  await page.waitForSelector('#rx-ui [data-action="start"]', { visible: true });
  await shot('menu');

  await page.evaluateOnNewDocument(() => {
    if (!location.search.includes('demo=1')) return;
    for (const type of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(window, type, {
        get() { throw new Error(`演示模式访问了 ${type}`); },
        configurable: true,
      });
    }
  });
  await go('demo=1&clean=1');
  await waitForMode('playing');
  const beforeDemo = await tick();
  await delay(10000);
  const demo = await page.evaluate(() => {
    const { game, ui, audio } = window.__rongxin;
    const clean = ['#rx-ui', '.rx-overlay', '#crosshair', '#hud-weapon', '#hud-vitals', '#hud-dodge',
      '#hud-damage', '#hud-arcs', '#hud', '.mobile-controls'].every((selector) => {
      const element = document.querySelector(selector);
      return !element || getComputedStyle(element).display === 'none';
    });
    return {
      clean, training: ui.training, muted: audio.context === null, tick: game.getTick(),
    };
  });
  assert.equal(demo.clean, true);
  assert.equal(demo.training, false);
  assert.equal(demo.muted, true);
  assert.ok(demo.tick - beforeDemo >= 300, `10 秒仅推进 ${demo.tick - beforeDemo} 步`);
  console.log(`演示 10 秒，推进 ${demo.tick - beforeDemo} 步`);
  await shot('demo-clean');

  await page.setViewport({ width: 896, height: 414, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await page.evaluateOnNewDocument(() => {
    if (!location.search.includes('touch=1')) return;
    const size = location.search.includes('device=low') ? 4 : 8;
    Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => size });
    Object.defineProperty(navigator, 'deviceMemory', { get: () => size });
  });
  assert.equal((await go('touch=1')).quality, 'mid');
  await waitForMode('menu');
  await start();
  await waitForMode('playing');
  await page.waitForFunction(() => window.__rongxin.game.getTick() > 6);
  assert.equal(await page.evaluate(() => window.__rongxin.ui.training), true);
  assert.ok(await page.evaluate(() => window.__rongxin.view.renderer.getPixelRatio() <= 1));
  await page.waitForSelector('[data-action="weapon"]', { visible: true });
  await shot('touch');
  await page.tap('[data-action="weapon"]');
  await page.waitForFunction(() => window.__rongxin.game.getState().weapon.id === 'slagShotgun');

  const center = (selector) => page.$eval(selector, (element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  });
  const send = (type, touchPoints = []) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
  const fire = await center('[data-action="fire"]');
  await send('touchStart', [{ x: 115, y: 340, id: 1 }, { x: 585, y: 210, id: 2 }, { ...fire, id: 3 }]);
  await send('touchMove', [{ x: 142, y: 293, id: 1 }, { x: 543, y: 198, id: 2 }, { ...fire, id: 3 }]);
  await page.waitForFunction(() => {
    const { intent, player } = window.__rongxin.game.getState();
    return intent.fire && intent.moveX > 0 && intent.moveZ > 0 && Math.abs(player.yaw) > 0.05;
  });
  await send('touchEnd');
  await page.waitForFunction(() => {
    const { intent } = window.__rongxin.game.getState();
    return !intent.fire && intent.moveX === 0 && intent.moveZ === 0;
  });

  const grenade = await center('[data-action="grenade"]');
  await send('touchStart', [{ ...grenade, id: 4 }]);
  await page.waitForFunction(() => window.__rongxin.game.getState().grenade.aiming);
  await send('touchCancel');
  await page.waitForFunction(() => !window.__rongxin.game.getState().grenade.aiming);
  assert.equal(await page.evaluate(() => window.__rongxin.game.getState().grenade.ready), true);
  await page.tap('[data-action="grenade"]');
  await page.waitForFunction(() => window.__rongxin.game.getState().grenade.active !== null);

  await page.tap('.mobile-pause');
  await waitForMode('paused');
  const pausedAt = await tick();
  await delay(350);
  assert.equal(await tick(), pausedAt);
  await page.tap('#rx-ui [data-action="resume"]');
  await waitForMode('playing');

  await page.evaluate(() => {
    const { view } = window.__rongxin;
    window.oldEnvironment = view.scene.environment;
    view.renderer.forceContextLoss();
  });
  await page.waitForFunction(() => document.querySelector('.mobile-panel h1').textContent === '正在恢复画面…');
  await page.evaluate(() => window.__rongxin.view.renderer.forceContextRestore());
  await waitForMode('paused');
  await page.waitForFunction(() => {
    const env = window.__rongxin.view.scene.environment;
    return env && env !== window.oldEnvironment && document.querySelector('.mobile-overlay').hidden;
  });

  await page.setViewport({ width: 414, height: 896, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await page.waitForFunction(() => document.querySelector('.mobile-panel h1').textContent === '请横屏游玩');
  await go('demo=1&clean=1&cam=cine&timescale=0.5&seed=42&fx=mid');
  await page.waitForFunction(() => window.__rongxin.game.getTick() > 20);
  assert.equal(await page.evaluate(() => document.querySelector('.mobile-overlay').hidden), true);
  assert.equal(await page.evaluate(() => window.__rongxin.view.camera.aspect), 414 / 896);

  await page.setViewport({ width: 896, height: 414, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  assert.equal((await go('touch=1&device=low')).quality, 'low');
  await page.tap('#rx-ui [data-action="settings"]');
  await page.select('[data-setting="quality"]', 'high');
  assert.equal(await page.evaluate(() => window.__rongxin.view.report.quality), 'high');
  assert.ok(await page.evaluate(() => window.__rongxin.view.renderer.getPixelRatio() <= 1));
  assert.equal((await go('touch=1&device=low')).quality, 'high');
  assert.deepEqual(errors, []);
  console.log('主菜单、演示、触控、暂停、WebGL 恢复与画质档位均通过');
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
