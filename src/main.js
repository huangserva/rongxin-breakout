/**
 * 主循环。
 *
 *   逻辑：固定步长 60Hz，用累加器推进，单帧最多补 5 步；
 *   渲染：按显示器刷新率走，位置在两个逻辑步之间插值。
 *
 * 这一层只做接线：把输入层采到的输入喂给逻辑层，再把状态交给表现层。
 */

import { createGame } from './sim/game.js';
import { FIXED_DT, CONFIG } from './sim/config.js';
import { createInput } from './input/keyboardMouse.js';
import { createView } from './view/createView.js';
import { createDebugHud } from './view/debugHud.js';
import { parseParams } from './params.js';

const params = parseParams(window.location.search);

const canvas = document.getElementById('game');
const game = createGame({ seed: params.seed, startZone: params.zone });
const input = createInput(canvas, {
  yaw: game.getState().player.yaw,
  pitch: game.getState().player.pitch,
});
const view = createView(canvas, game.level);
const hud = createDebugHud(document.getElementById('hud'));

let viewWidth = 0;
let viewHeight = 0;

function syncViewport() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (width === viewWidth && height === viewHeight) return;
  viewWidth = width;
  viewHeight = height;
  view.resize(width, height);
  // 宽高比交给逻辑层：竖窗口时相机会自动拉远并加大 FOV
  input.setAspect(width / height);
}
window.addEventListener('resize', syncViewport);
syncViewport();

// 调试句柄：控制台里可以直接看逻辑层状态
window.__rongxin = { game, input, view, params };

let lastTime = performance.now();
let accumulator = 0;
let fps = 0;
let gateSnapshot = { ...game.getState().gates };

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
    game.step(FIXED_DT, input.sample());
    accumulator -= FIXED_DT;
    steps += 1;
  }
  // 补满 5 步还有积压：直接丢掉，宁可慢也不要越追越慢
  if (accumulator >= FIXED_DT) accumulator = 0;

  // ── 按刷新率渲染 ──
  const alpha = accumulator / FIXED_DT;
  const state = game.getState();
  view.render(state, alpha);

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
  }
  hud.update(state, fps, input.isLocked());
}

requestAnimationFrame(frame);
