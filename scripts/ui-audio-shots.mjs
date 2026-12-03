// 浏览器与静态文件服务只在本次截图命令期间存活。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, createReadStream } from 'node:fs';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { arch, cpus } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = resolve(root, 'dist');
const out = resolve(root, 'docs/shots');
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ogg': 'audio/ogg', '.json': 'application/json',
  '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream',
};
const hd = { width: 1280, height: 720 };
const fhd = { width: 1920, height: 1080 };
const qhd = { width: 2560, height: 1440 };

function staticServer() {
  return createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const file = resolve(dist, `.${decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)}`);
    try {
      if (!file.startsWith(dist + sep) || !(await stat(file)).isFile()) throw new Error('找不到文件');
      response.setHeader('Content-Type', mime[extname(file)] ?? 'application/octet-stream');
      const stream = createReadStream(file);
      stream.on('error', () => response.destroy());
      response.on('close', () => stream.destroy());
      stream.pipe(response);
    } catch {
      response.writeHead(404).end();
    }
  });
}

export async function captureUiAudio(step, argv) {
  assert.ok(existsSync(chrome), '找不到本机 Chrome');
  if (!argv.includes('--no-build')) {
    const build = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], { cwd: root, stdio: 'inherit' });
    assert.equal(build.status, 0, '构建失败');
  }
  await mkdir(join(root, '.tmp'), { recursive: true });
  const profile = await mkdtemp(join(root, '.tmp/ui-audio-chrome-'));
  const server = staticServer();
  const perfOnly = argv.includes('--perf-only');
  const uncapped = argv.includes('--uncapped');
  const checks = [];
  const messages = [];
  let browser;
  const report = { machine: cpus()[0]?.model, arch: arch(), viewport: fhd, timing: uncapped ? 'uncapped' : 'vsync', checks, messages };
  try {
    await new Promise((done, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', done);
    });
    const base = `http://127.0.0.1:${server.address().port}/`;
    browser = await puppeteer.launch({
      executablePath: chrome, userDataDir: profile, headless: true,
      defaultViewport: { ...fhd, deviceScaleFactor: 1 },
      args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run',
        '--window-size=1920,1080', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows', '--autoplay-policy=no-user-gesture-required',
        ...(uncapped ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : []),
        `--disk-cache-dir=${join(profile, 'cache')}`],
      env: { ...process.env, TMPDIR: profile },
    });
    const page = await browser.newPage();
    page.on('console', (entry) => { if (entry.type() === 'error') messages.push(entry.text()); });
    page.on('pageerror', (error) => messages.push(`页面错误：${error.message}`));
    page.on('response', (response) => {
      if (response.status() >= 400) messages.push(`请求失败：${response.status()} ${new URL(response.url()).pathname}`);
    });
    const waitMode = (mode) => page.waitForFunction((value) => document.body.dataset.rxMode === value, {}, mode);
    const load = async (query = '') => {
      await page.goto(base + query, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !!window.__rongxin, { timeout: 90000 });
    };
    const delay = (ms) => new Promise((done) => setTimeout(done, ms));
    const click = (name) => page.click(`[data-action="${name}"]`);
    const lock = () => page.waitForFunction(() => document.pointerLockElement?.id === 'game');
    const unlock = () => page.evaluate(() => document.exitPointerLock());
    const bitmap = async (name, save = true) => {
      await delay(360);
      const layout = await page.evaluate(() => {
        const targets = [...document.querySelectorAll(
          '#rx-title, .rx-menu button, .rx-difficulties, .rx-record, .rx-panel button, .rx-settings fieldset, ' +
          '.rx-rating, .rx-metrics, .rx-upgrades, .rx-objective, .rx-region, .rx-notice, #hud-vitals, #hud-dodge, #hud-weapon',
        )].filter((node) => node.getClientRects().length);
        const boxes = targets.map((node) => ({ name: node.textContent.trim().slice(0, 32), box: node.getBoundingClientRect() }));
        const overflow = boxes.filter(({ box }) =>
          box.left < -1 || box.top < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1).map(({ name }) => name);
        const overlap = [];
        for (const [index, { name, box }] of boxes.entries()) {
          for (const other of boxes.slice(index + 1)) {
            if (Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left) > 2 &&
                Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top) > 2) {
              overlap.push([name, other.name]);
            }
          }
        }
        return { overflow, overlap, width: innerWidth, height: innerHeight, mode: document.body.dataset.rxMode };
      });
      checks.push({ name, ...layout });
      console.log(`· ${name} ${layout.width}×${layout.height}，溢出 ${layout.overflow.length}，重叠 ${layout.overlap.length}`);
      if (save) await page.screenshot({ path: join(out, `ui-audio-${name}.png`) });
    };

    if (step === 8 || argv.includes('--with-ui')) {
      await load();
      await waitMode('menu');
      await bitmap('main-menu');
      await page.setViewport(hd);
      await bitmap('main-menu-720');
      await page.setViewport(qhd);
      await bitmap('main-menu-1440', false);
      await click('settings');
      await bitmap('settings-1440', false);
      await page.setViewport(fhd);
      await bitmap('settings');
      await page.select('[data-setting="quality"]', 'low');
      assert.equal(await page.evaluate(() => window.__rongxin.view.report.quality), 'low');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitMode('menu');
      assert.equal(await page.evaluate(() => window.__rongxin.view.report.quality), 'low');
      await click('settings');
      await page.select('[data-setting="quality"]', 'high');
      await click('back');
      await click('credits');
      assert.ok(await page.$('.rx-credits li'));
      await click('back');
      await click('start');
      await lock();
      await waitMode('playing');
      await unlock();
      await waitMode('paused');
      const pausedAt = await page.evaluate(() => window.__rongxin.game.getTick());
      await bitmap('pause');
      assert.equal(await page.evaluate(() => window.__rongxin.game.getTick()), pausedAt);
      await click('resume');
      await lock();
      await waitMode('playing');
      await page.setViewport(hd);
      await bitmap('hud-720');
      await page.setViewport(fhd);
      await page.evaluate(() => {
        const { game } = window.__rongxin;
        const p = game.getState().player;
        game.hurtPlayer(500, p.x, p.z - 2);
      });
      await waitMode('death');
      await delay(900);
      await bitmap('death');
      await click('retry');
      await lock();
      await waitMode('playing');
      assert.equal(await page.evaluate(() => window.__rongxin.game.isPlayerDead()), false);
      await unlock();
      await waitMode('paused');
      await click('confirm');
      await click('back');
      assert.equal(await page.$eval('#rx-title', (title) => title.textContent), '行动暂停');

      await click('resume');
      await lock();
      await waitMode('playing');
      await page.evaluate(() => {
        const { game, ui } = window.__rongxin;
        game.teleport(1, -87, Math.PI - 0.36);
        ui.onRunEnd('victory', { zone: '核心井', time: 322, kills: 56,
          accuracy: 0.69, damage: 138, maxStreak: 8, upgrades: ['脉冲增幅', '应急护盾'] });
      });
      await waitMode('victory');
      await delay(500);
      await bitmap('result');
      await click('menu');
      await waitMode('menu');
      assert.match(await page.$eval('.rx-record strong', (element) => element.textContent), /05:22/);
    }

    if (step === 9) {
      if (!perfOnly && !argv.includes('--grades-only')) {
        await load();
        await waitMode('menu');
        await click('settings');
        await page.waitForFunction(() => window.__rongxin.audio.stats().decoded >= 30);
        await page.waitForFunction(() => window.__rongxin.liveMix.stats().mode === 'menu');
        const audioStats = await page.evaluate(() => {
          const { audio, liveMix } = window.__rongxin;
          const input = document.querySelector('[data-setting="music"]');
          input.value = '0.32';
          input.dispatchEvent(new Event('input', { bubbles: true }));
          return { ...audio.stats(), score: liveMix.stats() };
        });
        assert.equal(audioStats.volumes.music, 0.32);
        assert.equal(audioStats.state, 'running');
        assert.equal(audioStats.failed.length, 0);
        assert.ok(audioStats.played > 0);
        await click('back');
        report.audio = audioStats;
        await click('start');
        await lock();
        await waitMode('playing');
        await page.evaluate(() => window.__rongxin.ui.setBossBar('调试阶段', 0.5, 2));
        await page.waitForFunction(() => window.__rongxin.liveMix.stats().mode === 'boss2');
        report.audio.bossScore = await page.evaluate(() => window.__rongxin.liveMix.stats());
        await unlock();
      }

      if (!perfOnly) for (const [label, scene] of [
        ['grade-a', 'a-overview'], ['grade-b', 'b-overview'], ['grade-c', 'c-redalert'],
        ['compare-low', 'a-overview-low'], ['compare-whitebox', 'a-overview-whitebox'],
        ['pulse-heat', 'pulse-explode'],
      ]) {
        await load(`?shot=${scene}&fx=high&clean=1`);
        await page.waitForFunction(() => window.__shotReady === true);
        await bitmap(label);
        const pixels = await page.evaluate(async () => (await window.__shotMeasure(120, 60)).pixels);
        checks.at(-1).pixels = pixels;
      }

      if (argv.includes('--profile')) {
        report.profile = [];
        await load('?shot=ui-audio-load-a&fx=high');
        await page.waitForFunction(() => window.__shotReady === true);
        for (const feature of ['base', 'bloom', 'shadows', 'grading', 'fxaa', 'fx', 'lights', 'enemies', 'hud']) {
          const stats = await page.evaluate(async (key) => {
            const { view } = window.__rongxin;
            const passes = view.debugPasses();
            const undo = [];
            if (key === 'bloom') { passes.bloom.enabled = false; undo.push(() => { passes.bloom.enabled = true; }); }
            if (key === 'shadows') { view.renderer.shadowMap.enabled = false; undo.push(() => { view.renderer.shadowMap.enabled = true; }); }
            if (key === 'grading') {
              passes.grade.enabled = false; passes.output.enabled = true;
              undo.push(() => { passes.grade.enabled = true; passes.output.enabled = false; });
            }
            if (key === 'fxaa') { passes.fxaa.enabled = false; undo.push(() => { passes.fxaa.enabled = true; }); }
            if (['fx', 'lights', 'enemies'].includes(key)) {
              view.scene.traverse((object) => {
                const name = object.name;
                const match = key === 'lights' ? object.isPointLight || object.isSpotLight
                  : key === 'enemies' ? /^enemy:(drone|gunner|roller)/.test(name)
                  : /particles|dust|shafts|sparks|steam|heatHaze/i.test(name);
                if (match && object.visible) {
                  const affected = key === 'enemies' ? [] : [object];
                  if (key === 'enemies') object.traverse((node) => { if (node.isMesh) affected.push(node); });
                  for (const node of affected) {
                    node.layers.disable(0);
                    undo.push(() => node.layers.enable(0));
                  }
                }
              });
            }
            if (key === 'hud') {
              document.body.classList.add('rx-profile-no-hud');
              const style = document.createElement('style');
              style.textContent = '.rx-profile-no-hud :is(.rx-overlay,#hud-weapon,#hud-vitals,#hud-dodge,#hud-damage,#hud-arcs,#crosshair){visibility:hidden}';
              document.head.appendChild(style);
              undo.push(() => style.remove());
            }
            try {
              const m = await window.__shotMeasure(1800, 700);
              return { averageMs: m.avgFrameMs, p99Ms: m.p99FrameMs, cpuMs: m.avgFrameCpuMs, calls: m.drawCalls };
            } finally { for (const restore of undo) restore(); }
          }, feature);
          report.profile.push({ feature, ...stats });
          console.log(`· 性能对照 ${feature}：${stats.averageMs.toFixed(2)} ms，CPU 提交 ${stats.cpuMs.toFixed(2)} ms，${stats.calls} 次绘制`);
        }
      }

      report.performance = [];
      for (const zone of argv.includes('--profile') ? [] : ['a', 'b', 'c']) {
        await load(`?shot=ui-audio-load-${zone}&fx=high`);
        await page.waitForFunction(() => window.__shotReady === true);
        const stats = await page.evaluate(async () => {
          const start = window.__rongxin.game.getState();
          const first = { ...window.__rongxin.view.renderer.info.memory };
          const measured = await window.__shotMeasure(5000, 1600);
          const last = { ...window.__rongxin.view.renderer.info.memory };
          return {
            startEnemies: start.aliveEnemies, endEnemies: measured.sim.aliveEnemies, first, last,
            width: measured.pixels.width, height: measured.pixels.height,
            avgMs: measured.avgFrameMs, cpuMs: measured.avgFrameCpuMs, p99Ms: measured.p99FrameMs, medianMs: measured.medianFrameMs,
            frames: measured.frames, renderer: measured.renderer, calls: measured.drawCalls,
            shadowCalls: measured.shadowDrawCalls, sceneCalls: measured.sceneDrawCalls,
            fps: 1000 / measured.avgFrameMs,
          };
        });
        report.performance.push({ zone: zone.toUpperCase(), ...stats });
        console.log(`· ${zone.toUpperCase()} 区 1080p 高画质 ${stats.fps.toFixed(1)} FPS，P99 ${stats.p99Ms.toFixed(1)} ms，存活敌人 ${stats.startEnemies} → ${stats.endEnemies}`);
      }
      if (!perfOnly || argv.includes('--sustain')) {
        await load('?shot=ui-audio-load-b&fx=high&clean=1');
        await page.waitForFunction(() => window.__shotReady === true);
        report.sustain = await page.evaluate(async () => {
          const { game, view, shot } = window.__rongxin;
          const dt = 1 / 60;
          const readings = [];
          for (let minute = 1; minute <= 10; minute++) {
            game.restart();
            game.teleport(shot.x, shot.z, shot.yaw);
            for (const enemy of shot.enemies) game.spawnEnemy(enemy.kind, enemy.x, enemy.z, { ready: true });
            for (let elapsed = 0; elapsed < 3600; elapsed += 60) {
              for (let i = 0; i < 60; i++) {
                game.step(dt, { fire: true, aimYaw: shot.yaw, aimPitch: shot.pitch });
              }
              await new Promise(requestAnimationFrame);
            }
            readings.push({ minute, ...view.renderer.info.memory, programs: view.renderer.info.programs.length });
          }
          return { acceleratedMinutes: 10, readings };
        });
        console.log('· 十分钟固定步长压力与资源计数已完成');
      }
    }
    assert.deepEqual(messages, []);
    assert.ok(checks.every(({ overflow, overlap }) => overflow.length === 0 && overlap.length === 0), '截图检查发现布局冲突');
  } finally {
    try { await browser?.close(); }
    finally {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
      await rm(profile, { recursive: true, force: true });
      await writeFile(join(out, `ui-audio-step${step}${argv.includes('--profile') ? '-profile' : uncapped ? '-uncapped' : ''}-report.json`), `${JSON.stringify(report, null, 2)}\n`);
    }
  }
}
