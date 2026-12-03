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
 *   ?pillarsdown=1（C 区立柱残骸）  ?redalert=1（C 区全场转红）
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
hudRoot.textContent = '熔芯突围 · 步骤 5　加载素材中…';

const game = createGame({
  seed: shot ? SHOT_SEED : params.seed,
  startZone: shot ? shot.zone : params.zone,
  // 截图场景按场景定义开关；普通游玩默认开刷怪、移除靶机（?spawn=0 / ?god=1 / ?targets=1 可改）
  spawn: shot ? shot.spawn === true : params.spawn,
  god: shot ? shot.god === true : params.god,
  targets: shot ? shot.targets === true : params.targets,
  pillarsDown: shot ? shot.pillarsDown === true : params.pillarsDown,
});
/** 闸门状态快照：要在截图场景改闸门之前取，这样改动才会通知表现层 */
let gateSnapshot = { ...game.getState().gates };
/** C 区立柱形态快照（逻辑层状态 → 表现层外观） */
let pillarsDownSnapshot = game.getState().pillarsDown === true;
const input = createInput(canvas, {
  yaw: game.getState().player.yaw,
  pitch: 0,
});

const qualityId = shot && shot.fx ? shot.fx : params.quality.id;
const whitebox = shot ? shot.whitebox === true : params.whitebox;

const view = await createView(canvas, game.level, { qualityId, whitebox });
/** 红色警戒是表现层开关：?redalert=1 或截图场景指定 */
if (shot ? shot.redAlert === true : params.redAlert) view.setRedAlert(true);
if (pillarsDownSnapshot) view.setPillarsDown(true);
const debugHud = createDebugHud(hudRoot, { qualityLabel: QUALITY[qualityId].label });
debugHud.setVisible(params.debug && !shot);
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
const unlockAudio = () => audio.unlock();
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('keydown', unlockAudio);
view.setFootstepHandler((side) => sfx.footstep(side, game.getPlayerSpeed()));

if (shot) {
  // 截图场景：隐藏调试文字，把逻辑层摆到固定位置（准星、命中标记、伤害数字照常显示）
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
window.__rongxin = { game, input, view, params, shot, audio, sfx, hud };

let lastTime = performance.now();
let accumulator = 0;
let fps = 0;
let frameMs = 0;
let frameCount = 0;

/** 截图场景：逻辑步走到这个数之后冻结画面（不再推进逻辑，特效时间也停住） */
const freezeTick = shot && Number.isFinite(shot.freezeTick) ? shot.freezeTick : null;
let frozenFrames = 0;

/** 截图脚本请求的帧时间 / 像素统计 */
let measureRequest = null;

/**
 * 连续统计一段时间的帧时间，并在统计结束时读回画布像素。
 * 像素读取必须紧跟在 render 之后、同一个任务里完成，所以放在主循环里做。
 *
 * 前 warmupMs 毫秒不采样：场景刚切换完的头一秒在编译着色器、上传纹理、分配对象池，
 * 那一段的帧间隔不代表稳态性能，混进平均值里会让报告失真。
 *
 * @param {number} durationMs 采样时长
 * @param {number} warmupMs 预热时长（不采样）
 */
window.__shotMeasure = (durationMs = 5000, warmupMs = 1500) =>
  new Promise((resolve) => {
    measureRequest = { durationMs, warmupMs, samples: [], t0: null, start: null, last: null, resolve };
  });

function finishMeasure(mr, now) {
  const state = game.getState();
  const samples = mr.samples.slice().sort((a, b) => a - b);
  const avg = samples.reduce((s, v) => s + v, 0) / Math.max(1, samples.length);
  // 中位数：不受偶发卡顿（GC、别的进程抢 CPU）影响的稳态帧时间
  const median = samples.length > 0 ? samples[Math.floor(samples.length / 2)] : 0;
  // 最差 1%：取排序后第 99 百分位
  const p99 = samples.length > 0 ? samples[Math.max(0, Math.ceil(samples.length * 0.99) - 1)] : 0;
  const stats = view.renderStats();
  measureRequest = null;
  mr.resolve({
    frames: samples.length,
    avgFrameMs: avg,
    medianFrameMs: median,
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

  // 机体损毁后画面放慢（只是把时间放慢，不改任何规则）；按 R 从当前区域出生点满状态重来
  // 这里读的是零分配访问器：getState() 每次都会把整份状态深拷贝一遍，主循环每帧要读好几处，
  // 全走 getState() 的话 GC 压力会直接把平均值帧时间拉高。
  const deadNow = game.isPlayerDead();
  if (deadNow && !shot && input.consumeRestart()) {
    game.restart();
    input.setAim(game.getPlayerYaw(), 0);
  }
  const timeScale = deadNow ? FX.player.death.timeScale : 1;

  // ── 固定步长推进逻辑 ──
  // 冻结判定必须在推进之后重新算一次：截图场景里第一帧就可能直接走到冻结步，
  // 若沿用推进前的结果，这一帧会拿真实的 frameDt 去老化粒子、把插值系数算成 0，
  // 枪口火焰 / 弹道 / 点光会在冻结前的一瞬间全部消失。
  // 截图脚本统计帧时间时，有些场景（swarm）要求逻辑继续推进：
  // 冻结画面里没有 AI 与特效的负载，量出来的帧时间不诚实。
  const measureLive = measureRequest !== null && shot && shot.measureLive === true;
  let frozen = freezeTick !== null && game.getTick() >= freezeTick && !measureLive;
  let steps = 0;
  if (!frozen) {
    accumulator += frameDt * timeScale;
    while (accumulator >= FIXED_DT && steps < CONFIG.sim.maxCatchUpSteps) {
      // 截图场景喂脚本化输入，普通游玩喂真实输入
      game.step(FIXED_DT, shot ? shotInput(shot, aspect, game.getTick()) : input.sample());
      accumulator -= FIXED_DT;
      steps += 1;
      if (freezeTick !== null && game.getTick() >= freezeTick && !measureLive) {
        accumulator = 0;
        break;
      }
    }
    // 补满 5 步还有积压：直接丢掉，宁可慢也不要越追越慢
    if (accumulator >= FIXED_DT) accumulator = 0;
    frozen = freezeTick !== null && game.getTick() >= freezeTick && !measureLive;
  } else {
    accumulator = 0;
    frozenFrames += 1;
  }

  // ── 事件分发：表现层 / 音频层 / HUD 读完后队列即清空 ──
  // 整帧只取一次完整状态快照，后面所有表现层共用这一份
  const events = game.drainEvents();
  const state = game.getState();
  // 声音按与相机的距离衰减、按相对相机的左右方位做声像：先告诉音频层相机在哪
  if (view.listener) {
    const l = view.listener();
    sfx.setListener(l.x, l.z, l.rx, l.rz);
  }
  view.handleEvents(events, state);
  sfx.handleEvents(events);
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
  // C 区立柱形态变了才通知表现层
  const pillarsDownNow = state.pillarsDown === true;
  if (pillarsDownNow !== pillarsDownSnapshot) {
    view.setPillarsDown(pillarsDownNow);
    pillarsDownSnapshot = pillarsDownNow;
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
    if (mr.t0 === null) mr.t0 = now;
    if (now - mr.t0 < mr.warmupMs) {
      // 预热期：只跟踪 last，不采样
      mr.last = now;
    } else if (mr.start === null) {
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

requestAnimationFrame(frame);
