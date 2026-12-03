/**
 * 主循环。
 *
 *   逻辑：固定步长 60Hz，用累加器推进，单帧最多补 5 步；
 *   渲染：按显示器刷新率走，位置在两个逻辑步之间插值。
 *
 * 这一层只做接线：把输入层采到的输入喂给逻辑层，再把状态交给表现层。
 *
 * 网址参数（见 src/params.js）：
 *   ?zone=A|B|C   ?seed=数字   ?fx=low|mid|high   ?whitebox=1   ?debug=1   ?shot=场景名
 */

import { createGame } from './sim/game.js';
import { FIXED_DT, CONFIG } from './sim/config.js';
import { createInput } from './input/keyboardMouse.js';
import { createView } from './view/createView.js';
import { createDebugHud } from './view/debugHud.js';
import { QUALITY } from './view/quality.js';
import { parseParams } from './params.js';
import {
  resolveShot,
  applyShotScene,
  shotInput,
  SHOT_SEED,
  SHOT_SETTLE_FRAMES,
} from './view/shots.js';

const params = parseParams(window.location.search);
const shot = resolveShot(params.shot);
if (params.shot && !shot) {
  console.warn(`[shots] 未知的截图场景：「${params.shot}」`);
}

const canvas = document.getElementById('game');
const hudRoot = document.getElementById('hud');
hudRoot.textContent = '熔芯突围 · 步骤 2　加载素材中…';

const game = createGame({
  seed: shot ? SHOT_SEED : params.seed,
  startZone: shot ? shot.zone : params.zone,
});
/** 闸门状态快照：要在截图场景改闸门之前取，这样改动才会通知表现层 */
let gateSnapshot = { ...game.getState().gates };
const input = createInput(canvas, {
  yaw: game.getState().player.yaw,
  pitch: 0,
});

const qualityId = shot && shot.fx ? shot.fx : params.quality.id;
const whitebox = shot ? shot.whitebox === true : params.whitebox;

const view = await createView(canvas, game.level, { qualityId, whitebox });
const hud = createDebugHud(hudRoot, { qualityLabel: QUALITY[qualityId].label });
hud.setVisible(params.debug && !shot);

if (shot) {
  // 截图场景：隐藏准星与调试文字，把逻辑层摆到固定位置
  const crosshair = document.getElementById('crosshair');
  if (crosshair) crosshair.style.display = 'none';
  applyShotScene(game, shot);
}

let viewWidth = 0;
let viewHeight = 0;
let aspect = 16 / 9;

function syncViewport() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (width === viewWidth && height === viewHeight) return;
  viewWidth = width;
  viewHeight = height;
  aspect = width / height;
  view.resize(width, height);
  // 宽高比交给逻辑层：竖窗口时相机会自动拉远并加大 FOV
  input.setAspect(aspect);
}
window.addEventListener('resize', syncViewport);
syncViewport();

// 调试句柄：控制台里可以直接看逻辑层状态
window.__rongxin = { game, input, view, params, shot };

let lastTime = performance.now();
let accumulator = 0;
let fps = 0;
let frameMs = 0;
let frameCount = 0;

/** 截图脚本请求的帧时间 / 像素统计 */
let measureRequest = null;

/**
 * 连续统计一段时间的帧时间，并在统计结束时读回画布像素。
 * 像素读取必须紧跟在 render 之后、同一个任务里完成，所以放在主循环里做。
 * @param {number} durationMs
 */
window.__shotMeasure = (durationMs = 5000) =>
  new Promise((resolve) => {
    measureRequest = { durationMs, samples: [], start: null, last: null, resolve };
  });

function finishMeasure(mr, now) {
  const samples = mr.samples.slice().sort((a, b) => a - b);
  const avg = samples.reduce((s, v) => s + v, 0) / Math.max(1, samples.length);
  // 最差 1%：取排序后第 99 百分位
  const p99 = samples.length > 0 ? samples[Math.max(0, Math.ceil(samples.length * 0.99) - 1)] : 0;
  const stats = view.renderStats();
  measureRequest = null;
  mr.resolve({
    frames: samples.length,
    avgFrameMs: avg,
    p99FrameMs: p99,
    worstFrameMs: samples.length > 0 ? samples[samples.length - 1] : 0,
    pixels: view.measurePixels(),
    drawCalls: stats.frame.drawCalls,
    triangles: stats.frame.triangles,
    sceneDrawCalls: stats.scene.drawCalls,
    sceneTriangles: stats.scene.triangles,
    shadowDrawCalls: stats.shadow.drawCalls,
    shadowTriangles: stats.shadow.triangles,
    renderer: view.rendererName(),
    lights: view.lightCounts(),
    report: view.report,
  });
}

function frame(now) {
  requestAnimationFrame(frame);

  // 每帧核对一次视口：只靠 resize 事件在某些环境（嵌入、模拟器）下会漏
  syncViewport();

  let frameDt = (now - lastTime) / 1000;
  lastTime = now;
  if (!(frameDt > 0)) frameDt = 0;
  // 切回标签页时第一帧的间隔可能很长：不追帧，避免一口气补很多步
  if (frameDt > 0.25) frameDt = 0.25;

  // ── 固定步长推进逻辑 ──
  accumulator += frameDt;
  let steps = 0;
  while (accumulator >= FIXED_DT && steps < CONFIG.sim.maxCatchUpSteps) {
    // 截图场景喂固定输入，普通游玩喂真实输入
    game.step(FIXED_DT, shot ? shotInput(shot, aspect) : input.sample());
    accumulator -= FIXED_DT;
    steps += 1;
  }
  // 补满 5 步还有积压：直接丢掉，宁可慢也不要越追越慢
  if (accumulator >= FIXED_DT) accumulator = 0;

  // ── 按刷新率渲染 ──
  const alpha = accumulator / FIXED_DT;
  const state = game.getState();
  view.render(state, alpha, frameDt);

  // 闸门状态变了才通知表现层
  for (const id of Object.keys(state.gates)) {
    if (state.gates[id] !== gateSnapshot[id]) {
      view.setGate(id, state.gates[id]);
      gateSnapshot[id] = state.gates[id];
    }
  }

  if (frameDt > 0) {
    const instant = 1 / frameDt;
    fps = fps > 0 ? fps + (instant - fps) * 0.1 : instant;
    frameMs = frameMs > 0 ? frameMs + (frameDt * 1000 - frameMs) * 0.1 : frameDt * 1000;
  }
  frameCount += 1;

  const stats = view.renderStats();
  hud.update(state, fps, input.isLocked(), {
    frameMs,
    drawCalls: stats.frame.drawCalls,
    triangles: stats.frame.triangles,
  });

  // ── 截图脚本的度量请求 ──
  if (measureRequest) {
    const mr = measureRequest;
    if (mr.start === null) {
      mr.start = now;
      mr.last = now;
    } else if (now - mr.start >= mr.durationMs) {
      finishMeasure(mr, now);
    } else {
      mr.samples.push(now - mr.last);
      mr.last = now;
    }
  }

  // 画面稳定之后才通知截图脚本
  if (shot && frameCount >= SHOT_SETTLE_FRAMES) {
    window.__shotReady = true;
  }
}

requestAnimationFrame(frame);
