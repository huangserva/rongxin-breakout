/**
 * 主循环。
 *
 *   逻辑：固定步长 60Hz，用累加器推进，单帧最多补 5 步；
 *   渲染：按显示器刷新率走，位置在两个逻辑步之间插值。
 *
 * 这一层只做接线：把输入层采到的输入喂给逻辑层，把逻辑层的事件分发给表现层 / 音频层 / HUD，
 * 再把状态交给表现层渲染。
 *
 * 网址参数（见 src/params.js）：
 *   ?zone=A|B|C   ?seed=数字   ?fx=low|mid|high   ?whitebox=1   ?debug=1   ?shot=场景名
 *   ?spawn=0（关刷怪）  ?god=1（无敌）  ?targets=1（放回 A 区靶机）
 */

import { createGame } from './sim/game.js';
import { FIXED_DT, CONFIG } from './sim/config.js';
import { FX } from './view/fx/fxConfig.js';
import { createInput } from './input/keyboardMouse.js';
import { createView } from './view/createView.js';
import { createDebugHud } from './view/debugHud.js';
import { createHud } from './view/hud/hud.js';
import { createAudio } from './audio/audio.js';
import { createSfx } from './audio/sfx.js';
import { QUALITY } from './view/quality.js';
import { parseParams } from './params.js';
// [mobile-prep] 移动端生命周期与演示输入集中在入口接线。
import { createMobileSession, createResolutionScaler, readPlatform } from './platform/mobile.js';
import { createTouchControls, touchAimAssist } from './input/touchControls.js';
import { createAutopilot } from './demo/autopilot.js';
import { createCameraDirector } from './demo/cameraDirector.js';
import {
  resolveShot,
  applyShotScene,
  shotInput,
  SHOT_SEED,
  SHOT_SETTLE_FRAMES,
} from './view/shots.js';

const params = parseParams(window.location.search);
// [mobile-prep] URL 中的截图场景保留既有优先级。
const platform = readPlatform(window.location.search);
const shot = resolveShot(params.shot);
if (params.shot && !shot) {
  console.warn(`[shots] 未知的截图场景：「${params.shot}」`);
}

const canvas = document.getElementById('game');
const hudRoot = document.getElementById('hud');
hudRoot.textContent = '熔芯突围 · 步骤 4　加载素材中…';

const game = createGame({
  seed: shot ? SHOT_SEED : params.seed,
  startZone: shot ? shot.zone : params.zone,
  // 截图场景按场景定义开关；普通游玩默认开刷怪、移除靶机（?spawn=0 / ?god=1 / ?targets=1 可改）
  spawn: shot ? shot.spawn === true : params.spawn,
  god: shot ? shot.god === true : params.god,
  targets: shot ? shot.targets === true : params.targets,
});
/** 闸门状态快照：要在截图场景改闸门之前取，这样改动才会通知表现层 */
let gateSnapshot = { ...game.getState().gates };
// [mobile-prep] 三种输入都复用游戏原来的输入协议。
const initialAim = { yaw: game.getState().player.yaw, pitch: 0 };
const input = platform.demo && !shot ? createAutopilot(game, platform.bot)
  : platform.touch && !shot ? createTouchControls({
    ...initialAim,
    sensitivity: platform.touchSensitivity,
    assist: platform.touchAssist
      ? (aspect) => touchAimAssist(game.getState(), game.getColliders(), aspect)
      : undefined,
  }) : createInput(canvas, initialAim);
const qualityId = shot?.fx || (params.quality.forced ? params.quality.id : platform.quality);
const whitebox = shot ? shot.whitebox === true : params.whitebox;
const resolution = createResolutionScaler(platform.touch && !shot);
const cameraDirector = platform.camera && !shot ? createCameraDirector(platform.camera, game.getColliders) : null;
let view;
const debugHud = createDebugHud(hudRoot, { qualityLabel: QUALITY[qualityId].label });
debugHud.setVisible(params.debug && !shot && !platform.clean);
const hud = createHud({
  crosshair: document.getElementById('crosshair'),
  weapon: document.getElementById('hud-weapon'),
  dodge: document.getElementById('hud-dodge'),
  damage: document.getElementById('hud-damage'),
  vitals: document.getElementById('hud-vitals'),
  arcs: document.getElementById('hud-arcs'),
  dead: document.getElementById('hud-dead'),
});

// ── 音频：AudioContext 要等第一次用户点击之后才能创建并恢复 ──
const audio = createAudio();
const sfx = createSfx(audio);
// [mobile-prep] 暂停时挂起音频。静音演示不创建 AudioContext。
const unlockAudio = () => {
  if (platform.sound && mobileSession.canPlay()) audio.unlock();
};
const mobileSession = createMobileSession(platform, {
  canvas, input, shot,
  onPlay: unlockAudio,
  onPause() {
    accumulator = 0;
    resolution.reset();
    drawPaused = true;
    audio.context?.suspend().catch(() => {});
  },
  onRestore() {
    view?.restoreContext?.();
    drawPaused = true;
  },
});
if (platform.sound) {
  window.addEventListener('pointerdown', unlockAudio);
  window.addEventListener('keydown', unlockAudio);
}

if (shot) {
  // 截图场景：隐藏调试文字，把逻辑层摆到固定位置（准星、命中标记、伤害数字照常显示）
  applyShotScene(game, shot);
}

let viewWidth = 0;
let viewHeight = 0;
let aspect = 16 / 9;
// [mobile-prep] 视口、安全区和分辨率的变化都使用现有 resize 入口。
let drawPaused = true;
function resizeView() {
  view.resize(viewWidth, viewHeight, platform.pixelRatioMax, resolution.factor);
  drawPaused = true;
}

function syncViewport() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (!view || width < 1 || height < 1 || (width === viewWidth && height === viewHeight)) return;
  viewWidth = width;
  viewHeight = height;
  aspect = width / height;
  // [mobile-prep]
  mobileSession.setViewport(width, height);
  resizeView();
  // 宽高比交给逻辑层：竖窗口时相机会自动拉远并加大 FOV
  input.setAspect(aspect);
}

let lastTime = performance.now();
let accumulator = 0;
let fps = 0;
let frameMs = 0;
let frameCount = 0;
// [mobile-prep] 重试等待使用前台的实际时间，不受演示慢速参数影响。
let demoDeathTime = 0;

/** 截图场景：逻辑步走到这个数之后冻结画面（不再推进逻辑，特效时间也停住） */
const freezeTick = shot && Number.isFinite(shot.freezeTick) ? shot.freezeTick : null;
let frozenFrames = 0;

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
  const state = game.getState();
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
    fx: view.fxCounts ? view.fxCounts() : null,
    combat: view.combatInfo ? view.combatInfo() : null,
    survival: view.survivalFx ? view.survivalFx() : null,
    sim: {
      aliveEnemies: state.aliveEnemies,
      kills: state.kills,
      hp: state.player.hp,
      shield: state.player.shield,
      dead: state.player.dead,
      bolts: state.bolts.length,
      options: state.options,
    },
    audio: audio.stats(),
    sfx: { ...sfx.counts },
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

  // [mobile-prep] 暂停和上下文丢失时丢弃经过的时间，前台恢复时不补跑。
  if (!mobileSession.canPlay()) {
    accumulator = 0;
    if (drawPaused && !mobileSession.contextLost && !document.hidden) {
      view.render(game.getState(), 1, 0);
      drawPaused = false;
    }
    return;
  }
  if (resolution.sample(frameDt)) resizeView();

  // 机体损毁后画面放慢（只是把时间放慢，不改任何规则）；按 R 从当前区域出生点满状态重来
  let deadNow = game.getState().player.dead;
  // [mobile-prep] 演示阵亡自动重试，触屏用按钮重试。
  demoDeathTime = deadNow && platform.demo ? demoDeathTime + frameDt : 0;
  if (deadNow && !shot && (input.consumeRestart() || mobileSession.consumeRestart() || demoDeathTime >= 2)) {
    game.restart();
    input.setAim(game.getState().player.yaw, 0);
    demoDeathTime = 0;
    deadNow = false;
  }
  mobileSession.setDead(deadNow);
  const timeScale = (deadNow ? FX.player.death.timeScale : 1) * platform.timeScale;

  // ── 固定步长推进逻辑 ──
  // 冻结判定必须在推进之后重新算一次：截图场景里第一帧就可能直接走到冻结步，
  // 若沿用推进前的结果，这一帧会拿真实的 frameDt 去老化粒子、把插值系数算成 0，
  // 枪口火焰 / 弹道 / 点光会在冻结前的一瞬间全部消失。
  // 截图脚本统计帧时间时，有些场景（swarm）要求逻辑继续推进：
  // 冻结画面里没有 AI 与特效的负载，量出来的帧时间不诚实。
  const measureLive = measureRequest !== null && shot && shot.measureLive === true;
  let frozen = freezeTick !== null && game.getState().tick >= freezeTick && !measureLive;
  let steps = 0;
  if (!frozen) {
    accumulator += frameDt * timeScale;
    while (accumulator >= FIXED_DT && steps < CONFIG.sim.maxCatchUpSteps) {
      // 截图场景喂脚本化输入，普通游玩喂真实输入
      // [mobile-prep] 机器人按固定步长采样，与键鼠和触屏使用同一推进入口。
      game.step(FIXED_DT, shot ? shotInput(shot, aspect, game.getState().tick) : input.sample(FIXED_DT));
      accumulator -= FIXED_DT;
      steps += 1;
      if (freezeTick !== null && game.getState().tick >= freezeTick && !measureLive) {
        accumulator = 0;
        break;
      }
    }
    // 补满 5 步还有积压：直接丢掉，宁可慢也不要越追越慢
    if (accumulator >= FIXED_DT) accumulator = 0;
    frozen = freezeTick !== null && game.getState().tick >= freezeTick && !measureLive;
  } else {
    accumulator = 0;
    frozenFrames += 1;
  }

  // ── 事件分发：表现层 / 音频层 / HUD 读完后队列即清空 ──
  const events = game.drainEvents();
  const state = game.getState();
  // 声音按与相机的距离衰减、按相对相机的左右方位做声像：先告诉音频层相机在哪
  if (view.listener) {
    const l = view.listener();
    sfx.setListener(l.x, l.z, l.rx, l.rz);
  }
  view.handleEvents(events, state);
  cameraDirector?.handleEvents(events); // [mobile-prep]
  if (platform.sound) sfx.handleEvents(events); // [mobile-prep]
  hud.handleEvents(events);

  // ── 按刷新率渲染（冻结时特效时间也停住：dt = 0）──
  // 截图场景里特效时间跟着逻辑步走：这样「逻辑第 N 步」对应的画面每次都一样，
  // 不会因为无头浏览器这一帧跑了 1 步还是 2 步而让弹道 / 光斑提前或推迟老化。
  const alpha = frozen ? 1 : accumulator / FIXED_DT;
  const renderDt = frozen ? 0 : shot ? steps * FIXED_DT : frameDt * timeScale;
  view.render(state, alpha, renderDt);
  hud.update(state, renderDt, { camera: view.camera, width: viewWidth, height: viewHeight });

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
  debugHud.update(state, fps, input.isLocked(), {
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

  // 画面稳定之后才通知截图脚本（冻结场景要等冻结后的几帧也画完）
  if (shot && frameCount >= SHOT_SETTLE_FRAMES && (freezeTick === null || frozenFrames >= 6)) {
    window.__shotReady = true;
  }
}

// [mobile-prep] 避免顶层 await，让 Vite 可输出给 Chrome 80 和 Safari 14。
async function start() {
  mobileSession.setViewport(window.innerWidth, window.innerHeight);
  view = await createView(canvas, game.level, {
    qualityId,
    whitebox,
    hideHealthBars: platform.clean || platform.minimalHud,
    cameraDirector,
  });
  if (platform.sound) view.setFootstepHandler((side) => sfx.footstep(side, game.getState().player.speed));
  window.addEventListener('resize', syncViewport);
  syncViewport();
  window.__rongxin = { game, input, view, params, shot, audio, sfx, hud };
  mobileSession.setReady();
  lastTime = performance.now();
  requestAnimationFrame(frame);
}
start().catch((error) => {
  console.error('[rongxin] 游戏加载失败', error);
  mobileSession.setError();
});
