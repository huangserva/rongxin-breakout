/**
 * 截图自查工具：npm run shots -- --step 2
 *
 * 流程：
 *   1. 先构建（vite build）；
 *   2. 启动 vite preview（固定端口 4173）；
 *   3. 用 puppeteer-core 驱动本机 Chrome（无头 + GPU），视口 1920×1080；
 *   4. 逐个打开该步的截图场景（?shot=场景名），等 window.__shotReady，再等 2 秒，截图；
 *   5. 连续统计 5 秒帧时间，并读回画布像素算亮度；
 *   6. 结果写入 docs/shots/step<N>-<场景名>.png 与 docs/shots/step<N>-report.json。
 *
 * 无论成功还是出错，finally 里都会关闭浏览器并结束 preview 服务。
 *
 * 可选参数：
 *   --step N        第几步（默认 2）
 *   --only a,b      只拍这几个场景（调试用；可以是 SHOT_SCENES 里的任意场景，不限于该步登记的）
 *   --tag 名字      报告文件加后缀（--only 调试时用，避免覆盖正式的 step<N>-report.json）
 *   --no-build      跳过构建（调试用）
 *   --no-sustain    跳过「连续射击 60 秒」的帧时间测量（默认第 3 步会做）
 *
 * 并发：本机内存只有 16GB，同时只允许开一个无头浏览器 + 一个 preview 服务。
 * 脚本启动时先抢一个全局文件锁（系统临时目录里的 rongxin-shot.lock），抢不到就排队等待；
 * 持有者进程已经不在了（异常退出没来得及删锁）就自动接管。锁在进程退出时释放。
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

import { SHOT_STEPS, SHOT_SCENES, SUSTAIN_SCENE } from '../src/view/shots.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = 4173;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const VIEWPORT = { width: 1920, height: 1080 };
const READY_TIMEOUT_MS = 90_000;
const SETTLE_MS = 2000;
/**
 * 单个场景的帧时间采样时长（毫秒）。
 * 5 秒（约 280 帧）对 18 毫秒这个阈值太短：同一场景在同样的机器上两次实测 17.86 / 18.80 毫秒，
 * 差的只是那 5 秒里别的进程抢了多少 CPU。8 秒（约 480 帧）能把这种瞬时负载摊薄一半。
 */
const MEASURE_MS = 8000;
/** 采样前的预热时长（毫秒）：不采样，只让着色器编译、纹理上传这些一次性的开销过去 */
const MEASURE_WARMUP_MS = 2500;
/** 连续射击的帧时间测量时长（毫秒） */
const SUSTAIN_MS = 60_000;
/** 全局截图锁：同一时间只允许一个截图进程（一个无头浏览器 + 一个 preview） */
const LOCK_PATH = join(tmpdir(), 'rongxin-shot.lock');
/** 排队等锁最多等这么久（毫秒） */
const LOCK_WAIT_MS = 30 * 60_000;

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** 抢全局截图锁：抢不到就等；持有者已经不在了就接管 */
async function acquireLock() {
  const start = Date.now();
  let announced = false;
  for (;;) {
    try {
      const fd = openSync(LOCK_PATH, 'wx');
      writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
      closeSync(fd);
      process.on('exit', releaseLock);
      return;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      let holder = null;
      try {
        holder = JSON.parse(readFileSync(LOCK_PATH, 'utf8'));
      } catch {
        // 锁文件刚被删 / 内容不完整：下一轮重试
      }
      if (!holder || !Number.isInteger(holder.pid) || !processAlive(holder.pid)) {
        try {
          unlinkSync(LOCK_PATH);
        } catch {
          // 已经被别人删了
        }
        continue;
      }
      if (!announced) {
        console.log(`· 等待截图锁（持有者 pid ${holder.pid}，${holder.at}）…`);
        announced = true;
      }
      if (Date.now() - start > LOCK_WAIT_MS) {
        throw new Error(`等待截图锁超时（${LOCK_PATH}）`);
      }
      await sleep(2000);
    }
  }
}

function releaseLock() {
  try {
    const holder = JSON.parse(readFileSync(LOCK_PATH, 'utf8'));
    if (holder.pid !== process.pid) return;
    unlinkSync(LOCK_PATH);
  } catch {
    // 没有锁或已经释放
  }
}

function parseArgs(argv) {
  const out = { step: 2, only: null, tag: '', build: true, sustain: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--step') out.step = Number(argv[++i]);
    else if (arg === '--only') out.only = String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--tag') out.tag = String(argv[++i] || '').replace(/[^a-zA-Z0-9_-]/g, '');
    else if (arg === '--no-build') out.build = false;
    else if (arg === '--no-sustain') out.sustain = false;
  }
  return out;
}

/** 等 preview 服务起来（轮询首页） */
async function waitForServer(url, timeoutMs = 30_000) {
  const start = Date.now();
  for (;;) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // 还没起来
    }
    if (Date.now() - start > timeoutMs) throw new Error(`等待 ${url} 超时`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

function isSoftwareRenderer(name) {
  return /swiftshader|llvmpipe|software|basic render/i.test(String(name || ''));
}

function round(value, digits = 4) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const step = args.step;
  const names = SHOT_STEPS[step];
  if (!names) {
    console.error(`✗ src/view/shots.js 里没有登记第 ${step} 步的截图场景`);
    process.exit(1);
  }
  const sceneNames = args.only ? args.only : names;
  if (sceneNames.length === 0) {
    console.error('✗ --only 没有匹配到任何场景');
    process.exit(1);
  }
  for (const name of sceneNames) {
    if (!SHOT_SCENES[name]) {
      console.error(`✗ 未定义的场景：${name}`);
      process.exit(1);
    }
  }

  const chromePath = CHROME_CANDIDATES.find((p) => existsSync(p));
  if (!chromePath) {
    console.error('✗ 找不到本机 Chrome（/Applications/Google Chrome.app/Contents/MacOS/Google Chrome）');
    process.exit(1);
  }

  // ── 0. 全局锁：同一时间只开一个无头浏览器 + 一个 preview ──
  await acquireLock();

  // ── 1. 构建 ──
  if (args.build) {
    console.log('· 构建中…');
    const result = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    if (result.status !== 0) {
      console.error('✗ 构建失败');
      process.exit(1);
    }
  }

  const outDir = join(ROOT, 'docs', 'shots');
  mkdirSync(outDir, { recursive: true });

  let preview = null;
  let browser = null;
  let failed = false;

  try {
    // ── 2. 启动 preview ──
    preview = spawn(
      process.execPath,
      ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let previewLog = '';
    preview.stdout.on('data', (d) => (previewLog += d));
    preview.stderr.on('data', (d) => (previewLog += d));
    preview.on('exit', (code) => {
      // 143 = 我们自己发的 SIGTERM，不算异常
      if (code !== 0 && code !== null && code !== 143) console.error(`· preview 退出码 ${code}\n${previewLog}`);
    });
    await waitForServer(BASE_URL);
    console.log(`· preview 已启动：${BASE_URL}`);

    // ── 3. 启动浏览器（整个过程只开这一个实例）──
    browser = await puppeteer.launch({
      executablePath: chromePath,
      headless: true,
      defaultViewport: { ...VIEWPORT, deviceScaleFactor: 1 },
      args: [
        '--use-angle=metal',
        '--enable-gpu',
        '--ignore-gpu-blocklist',
        '--enable-webgl',
        `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
        '--hide-scrollbars',
        '--mute-audio',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
      ],
    });

    const page = await browser.newPage();
    /** @type {string[]} */
    let pageProblems = [];
    page.on('console', (msg) => {
      const type = msg.type();
      if (type === 'error' || type === 'warning') pageProblems.push(`[console.${type}] ${msg.text()}`);
    });
    page.on('pageerror', (err) => {
      pageProblems.push(`[pageerror] ${err && err.message ? err.message : String(err)}`);
    });
    page.on('response', (res) => {
      if (res.status() >= 400) pageProblems.push(`[http ${res.status()}] ${res.url()}`);
    });

    const scenes = [];
    let rendererString = 'unknown';

    // ── 4. 逐个场景 ──
    for (const name of sceneNames) {
      const scene = SHOT_SCENES[name];
      if (!scene) {
        console.error(`✗ 未定义的场景：${name}`);
        failed = true;
        continue;
      }
      pageProblems = [];
      const query = new URLSearchParams({ shot: name });
      if (scene.fx) query.set('fx', scene.fx);
      if (scene.whitebox) query.set('whitebox', '1');
      const url = `${BASE_URL}?${query.toString()}`;
      const file = `step${step}-${name}.png`;

      console.log(`· ${name}（${scene.title}）`);
      try {
        await page.goto(url, { waitUntil: 'load', timeout: READY_TIMEOUT_MS });
        await page.waitForFunction('window.__shotReady === true', { timeout: READY_TIMEOUT_MS });
      } catch (err) {
        // 场景没就绪：把页面里收集到的警告 / 错误打出来，否则只能看到一个超时
        console.error(`✗ ${name} 未就绪：${err.message}`);
        for (const problem of pageProblems.slice(0, 12)) console.error(`    ${problem}`);
        const probe = await page
          .evaluate(() => ({
            ready: window.__shotReady ?? null,
            hud: document.getElementById('hud')?.textContent?.slice(0, 120) ?? null,
          }))
          .catch(() => null);
        console.error(`    页面状态：${JSON.stringify(probe)}`);
        failed = true;
        continue;
      }
      await new Promise((r) => setTimeout(r, SETTLE_MS));
      await page.screenshot({ path: join(outDir, file), type: 'png' });

      // ── 5. 统计 ──
      // Boss 战的特效种类多、着色器编译更久：预热期拉长到 6 秒，别让编译卡顿落进采样期
      const warmupMs = name.startsWith('boss-') ? 6000 : MEASURE_WARMUP_MS;
      const measured = await page.evaluate(
        ([ms, warmup]) => window.__shotMeasure(ms, warmup),
        [MEASURE_MS, warmupMs],
      );
      rendererString = measured.renderer || rendererString;

      const software = isSoftwareRenderer(measured.renderer);
      const lv = measured.report || {};
      const entry = {
        name,
        title: scene.title,
        file,
        url,
        quality: scene.fx || 'high',
        whitebox: scene.whitebox === true,
        width: measured.pixels.width,
        height: measured.pixels.height,
        avgLuma: round(measured.pixels.avgLuma),
        darkRatio: round(measured.pixels.darkRatio),
        overRatio: round(measured.pixels.overRatio),
        frames: measured.frames,
        avgFrameMs: round(measured.avgFrameMs, 3),
        /** 中位数：不受偶发卡顿（GC、别的进程抢 CPU）影响的稳态帧时间 */
        medianFrameMs: round(measured.medianFrameMs, 3),
        p99FrameMs: round(measured.p99FrameMs, 3),
        worstFrameMs: round(measured.worstFrameMs, 3),
        drawCalls: measured.drawCalls,
        triangles: measured.triangles,
        sceneDrawCalls: measured.sceneDrawCalls,
        sceneTriangles: measured.sceneTriangles,
        shadowDrawCalls: measured.shadowDrawCalls,
        shadowTriangles: measured.shadowTriangles,
        lights: measured.lights,
        /** 特效对象池占用、持枪与靶机情况、音频统计（步骤 3 起） */
        fx: measured.fx || null,
        combat: measured.combat || null,
        /** 步骤 4：表现层的生存反馈强度与逻辑层的敌人 / 生存状态 */
        survival: measured.survival || null,
        sim: measured.sim || null,
        audio: measured.audio || null,
        sfx: measured.sfx || null,
        softwareRendering: software,
        frameTimeValid: !software,
        /** 素材与关卡构建情况（白盒场景没有这些内容） */
        level: {
          playerModel: lv.playerModel ?? null,
          assetFailures: lv.assetFailures || [],
          envFailures: lv.envFailures || [],
          missingModels: lv.missingModels || [],
          warnings: lv.warnings || [],
          /** 每个掩体用的模型与非等比缩放倍数（上限 1.5） */
          coverScales: lv.coverScales || [],
          /** 实际摆放的下载模型道具 */
          props: lv.props || [],
        },
        problems: pageProblems.slice(0, 20),
      };
      if (software) {
        entry.note = '渲染器是软件渲染，帧时间数据无效';
      }
      scenes.push(entry);

      console.log(
        `    亮度 ${entry.avgLuma}  近黑 ${(entry.darkRatio * 100).toFixed(1)}%  过曝 ${(entry.overRatio * 100).toFixed(2)}%  ` +
          `帧 平均 ${entry.avgFrameMs}ms / 中位 ${entry.medianFrameMs}ms / 最差1% ${entry.p99FrameMs}ms  ` +
          `draw ${entry.drawCalls}（场景 ${entry.sceneDrawCalls}）  三角形 ${entry.triangles}`,
      );
      if (pageProblems.length > 0) {
        console.log(`    页面警告/错误 ${pageProblems.length} 条：${pageProblems.slice(0, 3).join(' | ')}`);
      }
      const lvIssues = [
        ...entry.level.assetFailures,
        ...entry.level.envFailures,
        ...entry.level.missingModels,
        ...entry.level.warnings,
      ];
      if (lvIssues.length > 0) {
        console.log(`    素材 / 关卡问题 ${lvIssues.length} 条：${lvIssues.slice(0, 3).join(' | ')}`);
      }
    }

    // ── 5b. 连续射击 60 秒的帧时间（步骤 3 起）+ 音频自检 ──
    let sustainFire = null;
    let audioSelfCheck = null;
    if (args.sustain && !args.only && step >= 3 && SHOT_SCENES[SUSTAIN_SCENE]) {
      const scene = SHOT_SCENES[SUSTAIN_SCENE];
      console.log(`· ${SUSTAIN_SCENE}（${scene.title}）`);
      pageProblems = [];
      await page.goto(`${BASE_URL}?shot=${SUSTAIN_SCENE}`, { waitUntil: 'load', timeout: READY_TIMEOUT_MS });
      await page.waitForFunction('window.__shotReady === true', { timeout: READY_TIMEOUT_MS });
      // 模拟一次点击：AudioContext 只能在这个用户手势里创建并恢复
      await page.mouse.click(VIEWPORT.width / 2, VIEWPORT.height / 2);
      await new Promise((r) => setTimeout(r, 3000));
      const measured = await page.evaluate((ms) => window.__shotMeasure(ms), SUSTAIN_MS);
      const state = await page.evaluate(() => {
        const g = window.__rongxin;
        const s = g.game.getState();
        return { shotsFired: s.weapon.shotsFired, tick: s.tick, magazine: s.weapon.magazine };
      });
      audioSelfCheck = {
        note: '无头浏览器静音运行：这里只验证「能创建、能解码、能触发」，听不到声音',
        audio: measured.audio,
        sfx: measured.sfx,
      };
      sustainFire = {
        scene: SUSTAIN_SCENE,
        title: scene.title,
        seconds: SUSTAIN_MS / 1000,
        frames: measured.frames,
        avgFrameMs: round(measured.avgFrameMs, 3),
        medianFrameMs: round(measured.medianFrameMs, 3),
        p99FrameMs: round(measured.p99FrameMs, 3),
        worstFrameMs: round(measured.worstFrameMs, 3),
        renderer: measured.renderer,
        softwareRendering: isSoftwareRenderer(measured.renderer),
        frameTimeValid: !isSoftwareRenderer(measured.renderer),
        drawCalls: measured.drawCalls,
        sceneDrawCalls: measured.sceneDrawCalls,
        triangles: measured.triangles,
        lights: measured.lights,
        shotsFired: state.shotsFired,
        /** 60 秒里平均每秒打出多少发（含换弹时间） */
        shotsPerSecond: round(state.shotsFired / (SUSTAIN_MS / 1000), 3),
        fx: measured.fx,
        problems: pageProblems.slice(0, 20),
      };
      console.log(
        `    60 秒 ${sustainFire.frames} 帧，平均 ${sustainFire.avgFrameMs}ms / 中位 ${sustainFire.medianFrameMs}ms / 最差1% ${sustainFire.p99FrameMs}ms，` +
          `共打出 ${sustainFire.shotsFired} 发（${sustainFire.shotsPerSecond} 发/秒）`,
      );
      console.log(
        `    音频：状态 ${audioSelfCheck.audio.state}，解码 ${audioSelfCheck.audio.decoded} 个，` +
          `触发 ${audioSelfCheck.audio.played} 次，去重 ${audioSelfCheck.audio.deduped}，` +
          `超限丢弃 ${audioSelfCheck.audio.droppedByLimit}，失败 ${audioSelfCheck.audio.failed.length} 条`,
      );
    }

    // ── 6. 验收数值（只记录，不因为不达标而失败；不达标由人工调整后重拍）──
    const highScenes = scenes.filter((s) => s.quality === 'high' && !s.whitebox);
    const acceptance = {
      lumaRange: [0.14, 0.5],
      darkRatioMax: 0.4,
      overRatioMax: 0.02,
      avgFrameMsMax: 18,
      zoneADrawCallsMax: 250,
      checks: [],
    };
    for (const s of highScenes) {
      // 过曝上限：步骤 2–6 是 2%；步骤 7 的 Boss 场景放宽到 3%，击败大爆炸那一张允许到 15%
      const overMax = s.name === 'boss-defeat' ? 0.15 : s.name.startsWith('boss-') ? 0.03 : 0.02;
      acceptance.checks.push({
        scene: s.name,
        avgLumaOk: s.avgLuma >= 0.14 && s.avgLuma <= 0.5,
        darkRatioOk: s.darkRatio <= 0.4,
        overRatioOk: s.overRatio <= overMax,
        overRatioMax: overMax,
        avgFrameMsOk: s.frameTimeValid ? s.avgFrameMs <= 18 : null,
        avgFrameMs: s.avgFrameMs,
        /** 稳态帧时间（去掉偶发卡顿）：中位数超过 18ms 才是真的跑不动 */
        medianFrameMsOk: s.frameTimeValid ? s.medianFrameMs <= 18 : null,
        medianFrameMs: s.medianFrameMs,
      });
    }
    if (sustainFire) {
      acceptance.checks.push({
        scene: SUSTAIN_SCENE,
        sustainAvgFrameMsOk: sustainFire.frameTimeValid ? sustainFire.avgFrameMs <= 18 : null,
        avgFrameMs: sustainFire.avgFrameMs,
      });
    }
    // 步骤 4：swarm 场景（14 只带骨骼的敌人 + 弹丸特效）的平均帧时间不超过 18 毫秒
    for (const s of scenes.filter((x) => x.name === 'swarm')) {
      acceptance.checks.push({
        scene: s.name,
        swarmAvgFrameMsOk: s.frameTimeValid ? s.avgFrameMs <= 18 : null,
        avgFrameMs: s.avgFrameMs,
        aliveEnemies: s.sim ? s.sim.aliveEnemies : null,
      });
    }
    // 步骤 6：wave-fight（B 区第 3 波混战，机器人代打）的平均帧时间不超过 18 毫秒、过曝不超过 2%
    for (const s of scenes.filter((x) => x.name === 'wave-fight')) {
      acceptance.checks.push({
        scene: s.name,
        waveFightAvgFrameMsOk: s.frameTimeValid ? s.avgFrameMs <= 18 : null,
        avgFrameMs: s.avgFrameMs,
        waveFightOverRatioOk: s.overRatio <= 0.02,
        overRatio: s.overRatio,
        aliveEnemies: s.sim ? s.sim.aliveEnemies : null,
        director: s.sim ? s.sim.director : null,
        judge: s.sim ? s.sim.judge : null,
      });
    }
    // 步骤 7：Boss 战的八个场景 —— 平均帧时间不超过 18 毫秒；除 boss-defeat 外过曝不超过 3%，
    // boss-defeat（击败大爆炸的白闪）允许到 15%
    for (const s of scenes.filter((x) => x.name.startsWith('boss-'))) {
      const overMax = s.name === 'boss-defeat' ? 0.15 : 0.03;
      acceptance.checks.push({
        scene: s.name,
        bossAvgFrameMsOk: s.frameTimeValid ? s.avgFrameMs <= 18 : null,
        avgFrameMs: s.avgFrameMs,
        bossOverRatioOk: s.overRatio <= overMax,
        overRatioMax: overMax,
        overRatio: s.overRatio,
        /** 冻结判据命中时的情况（boss-intro / boss-back 用固定逻辑步，这里没有 judge） */
        judge: s.sim ? s.sim.judge : null,
      });
    }
    for (const s of scenes.filter((x) => x.name.startsWith('a-'))) {
      acceptance.checks.push({
        scene: s.name,
        zoneADrawCallsOk: s.sceneDrawCalls <= 250,
        sceneDrawCalls: s.sceneDrawCalls,
      });
    }

    const report = {
      step,
      generatedAt: new Date().toISOString(),
      viewport: VIEWPORT,
      renderer: rendererString,
      /**
       * 测量期间的系统负载（1 / 5 / 15 分钟平均）。帧时间的平均值会被别的进程抢 CPU 拉高，
       * 所以报告里同时给平均值与中位数，并记下当时机器有多忙。
       */
      systemLoad: loadavg().map((v) => round(v, 2)),
      softwareRendering: isSoftwareRenderer(rendererString),
      frameTimeValid: !isSoftwareRenderer(rendererString),
      note: isSoftwareRenderer(rendererString)
        ? '渲染器是软件渲染（SwiftShader 等），帧时间数据无效'
        : '帧时间在无头 Chrome + 本机 GPU 下测得',
      measureSeconds: MEASURE_MS / 1000,
      measureWarmupSeconds: MEASURE_WARMUP_MS / 1000,
      sustainFire,
      audioSelfCheck,
      brightness: '显示空间（sRGB 编码后）Rec.709 加权亮度；近黑 < 0.04，过曝 > 0.98',
    brightnessNote:
      '像素统计量在「截图那一帧」的 WebGL 画布上（冻结帧，见 src/main.js 的 __shotReady），' +
      '不含 DOM 里的 HUD；存下来的 PNG 还叠了一层 HUD，所以两者会有零点几个百分点的出入。',
      scenes,
      acceptance,
    };
    const reportPath = join(outDir, `step${step}-report${args.tag ? `-${args.tag}` : ''}.json`);
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`· 报告：${reportPath}`);
    console.log(`· 渲染器：${rendererString}`);
    if (report.softwareRendering) console.log('· 渲染器是软件渲染，帧时间数据无效');
  } catch (err) {
    failed = true;
    console.error('✗ 截图过程出错：', err && err.stack ? err.stack : err);
  } finally {
    // ── 无论成功还是出错：关浏览器、关 preview ──
    if (browser) {
      try {
        await browser.close();
      } catch {
        // 忽略
      }
    }
    if (preview) {
      preview.kill('SIGTERM');
      // 给一点时间让端口释放
      await new Promise((r) => setTimeout(r, 300));
    }
    releaseLock();
  }

  process.exit(failed ? 1 : 0);
}

// [ui-audio] 这两步验证真实菜单状态及三区调色。
const selectedStep = Number(process.argv[process.argv.indexOf('--step') + 1]);
if ([8, 9].includes(selectedStep)) {
  const { captureUiAudio } = await import('./ui-audio-shots.mjs');
  await captureUiAudio(selectedStep, process.argv.slice(2));
} else main();
