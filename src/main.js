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
 *   ?waves=0（沙盒）  ?god=1（无敌）  ?targets=1（放回 A 区靶机）
 *   ?pillarsdown=1（C 区立柱残骸）  ?redalert=1（C 区全场转红）
 */

import { createGame } from './sim/game.js';
import { createBot, botInput } from './sim/bot.js';
import { hasLineOfSight } from './sim/ray.js';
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
// [ui-audio] 菜单和会话负责流程，主循环保留输入、事件与渲染接线。
import { createSession } from './ui/session.js';
import { DEFAULTS, loadSettings, saveSettings } from './ui/settings.js';
import { EVENT } from './sim/events.js';
import { createLiveMix } from './audio/liveMix.js'; // [ui-audio]
import { applyHitstop, createHitstop } from './view/fx/impact.js';
import { UI_AUDIO_SHOTS } from './view/uiAudioShots.js';
import { createQualityGuard } from './view/qualityGuard.js';
import { bindMobileLifecycle, createResolutionScaler, readPlatform } from './platform/mobile.js';
import { createTouchControls, touchAimAssist } from './input/touchControls.js';
import { createAutopilot } from './demo/autopilot.js';
import { createCameraDirector } from './demo/cameraDirector.js';
import {
  resolveShot,
  applyShotScene,
  shotInput,
  SHOT_SEED,
  SHOT_SETTLE_FRAMES,
  createFightJudge,
  createBossJudge,
} from './view/shots.js';

const params = parseParams(window.location.search);
const shot = resolveShot(params.shot) ?? (Object.prototype.hasOwnProperty.call(UI_AUDIO_SHOTS, params.shot) ? UI_AUDIO_SHOTS[params.shot] : null); // [ui-audio]
if (params.shot && !shot) {
  console.warn(`[shots] 未知的截图场景：「${params.shot}」`);
}

const canvas = document.getElementById('game');
const hudRoot = document.getElementById('hud');
// [ui-audio]
const query = new URLSearchParams(window.location.search);
const platform = readPlatform(window.location.search);
const demo = platform.demo && !shot;
const touch = platform.touch && !shot && !demo;
const soundEnabled = !demo || platform.sound;
const clean = platform.clean || query.get('clean') === '';
const direct = demo || ['zone', 'boss', 'debug', 'waves', 'spawn', 'god', 'targets', 'whitebox', 'pillarsdown', 'redalert']
  .some((key) => query.has(key)) || clean;
const settings = demo ? { ...DEFAULTS, quality: platform.quality } : loadSettings(platform.quality);
const menuGame = createGame({ startZone: 'A' });
menuGame.teleport(1.6, 9, Math.PI - 0.35);
const menuState = menuGame.getState();
let accumulator = 0;
let resetView = false;

const bossMode = shot ? shot.boss === true : params.boss;
const redAlertPreview = shot ? shot.redAlert === true : params.redAlert;
const gameOptions = {
  seed: shot ? SHOT_SEED : params.seed,
  startZone: shot ? shot.zone : bossMode ? 'C' : params.zone,
  // 截图场景按场景定义开关；普通游玩默认开刷怪、移除靶机（?spawn=0 / ?god=1 / ?targets=1 可改）
  waves: bossMode || (shot ? (shot.waves ?? shot.spawn) === true : params.waves),
  // 演示沿用正式波次与闸门规则，默认开启无敌，避免无人录制中断。
  god: shot ? shot.god === true : params.god || (demo && (bossMode || params.waves) && !query.has('god')),
  targets: shot ? shot.targets === true : params.targets,
  pillarsDown: shot ? shot.pillarsDown === true : params.pillarsDown,
  bossPhase: shot ? shot.bossPhase : params.bossPhase,
  bossIntro: shot ? shot.bossIntro === true : params.bossIntro,
  bossFirstMove: shot?.bossFirstMove,
  autoUpgrades: shot ? shot.autoUpgrades : bossMode ? 6 : 0,
};
let game = createGame({ ...gameOptions, difficulty: settings.difficulty });
/** 闸门状态快照：要在截图场景改闸门之前取，这样改动才会通知表现层 */
let gateSnapshot = { ...game.getState().gates };
/** C 区立柱形态快照（逻辑层状态 → 表现层外观） */
let pillarsDownSnapshot = game.getState().pillarsDown === true;
const initialAim = { yaw: game.getState().player.yaw, pitch: 0 };
const input = demo ? createAutopilot(game, platform.bot)
  : touch ? createTouchControls({
    ...initialAim,
    sensitivity: platform.touchSensitivity,
    assist: platform.touchAssist
      ? (aspect) => touchAimAssist(game.getState(), game.getColliders(), aspect)
      : undefined,
    onPause: () => session.pause(),
  }) : createInput(canvas, { ...initialAim, managedLock: true });
const resolution = createResolutionScaler(platform.touch && !shot);
const cameraDirector = demo && platform.camera
  ? createCameraDirector(platform.camera, () => game.getColliders())
  : null;
input.setPreferences?.(settings);

let qualityId = shot?.fx ?? (params.quality.forced ? params.quality.id : settings.quality); // [ui-audio]
const whitebox = shot ? shot.whitebox === true : params.whitebox;

// [ui-audio] 在资产开始加载之前挂载界面；AudioContext 仍由用户手势解锁。
let view;
let debugHud;
const audio = createAudio();
const sfx = createSfx(audio);
const liveMix = createLiveMix(audio); // [ui-audio]
const hitstop = createHitstop();
const qualityGuard = createQualityGuard();
audio.setVolumes(settings);
const unlockAudio = () => {
  if (soundEnabled && !lifecycle.blocked) audio.unlock();
};
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('keydown', unlockAudio);

function setQuality(id) {
  view?.setQuality?.(id);
  qualityId = id;
  document.body.dataset.rxQuality = id;
  debugHud?.setQuality(QUALITY[id].label);
}

const session = createSession({
  canvas, input, settings, direct, scripted: !!shot, touch, autoplay: demo,
  getGame: () => game,
  newRun(difficulty, training) {
    game = createGame({ ...gameOptions, difficulty, training });
    input.resetRoute?.(game);
    window.__rongxin.game = game;
    resetView = true;
  },
  onSettings(key) {
    if (key === 'quality') {
      qualityGuard.cancel(); // [ui-audio] 明确选择优先于自动降档。
      setQuality(settings.quality);
    }
    input.setPreferences?.(settings);
    view?.setShakeScale?.(settings.shake);
    audio.setVolumes(settings); // [ui-audio]
  },
  resetFrame: (next) => {
    accumulator = 0;
    hitstop.reset();
    resolution.reset();
    input.setEnabled?.(next === 'playing' && !lifecycle.blocked);
    if (next === 'playing' && audio.context && soundEnabled && !lifecycle.blocked) audio.unlock();
    if (next === 'menu') resetView = true;
  },
  sound(name) {
    if (soundEnabled) liveMix.sound(name);
    if (name === 'victory') view?.celebrate?.(); // [ui-audio]
  },
});

const lifecycle = bindMobileLifecycle({ ...platform, touch, demo, clean }, {
  canvas,
  onPause() {
    session.pause();
    input.setEnabled?.(false);
    accumulator = 0;
    resolution.reset();
    audio.context?.suspend().catch(() => {});
  },
  onForeground() {
    if ((demo || shot) && soundEnabled && audio.context && !lifecycle.blocked) audio.unlock();
  },
  onBack: () => session.pause(),
  onRestore: () => view?.restoreContext?.(),
});
if (demo) document.body.classList.add('record-demo');
let demoDeathTime = 0;

const hud = createHud({
  crosshair: document.getElementById('crosshair'),
  weapon: document.getElementById('hud-weapon'),
  dodge: document.getElementById('hud-dodge'),
  damage: document.getElementById('hud-damage'),
  vitals: document.getElementById('hud-vitals'),
  arcs: document.getElementById('hud-arcs'),
  touch,
});
let viewWidth = 0;
let viewHeight = 0;
let aspect = 16 / 9;

function resizeView() {
  view.resize(viewWidth, viewHeight, shot ? Infinity : platform.pixelRatioMax, resolution.factor);
}

function syncViewport() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (lifecycle.contextLost || (width === viewWidth && height === viewHeight)) return;
  viewWidth = width;
  viewHeight = height;
  aspect = width / height;
  lifecycle.setViewport(width, height);
  if (session.flow.state === 'playing') input.setEnabled?.(!lifecycle.blocked);
  resizeView();
  input.setAspect(aspect);
}

let lastTime = performance.now();
let fps = 0;
let frameMs = 0;
let frameCount = 0;

/** 截图场景：逻辑步走到这个数之后冻结画面（不再推进逻辑，特效时间也停住） */
let freezeTick = shot && Number.isFinite(shot.freezeTick) ? shot.freezeTick : null;
const freezePhase = shot?.freezePhase;
let phaseHoldLeft;
let shotBot;
let freezeJudge;
const freezeReached = () =>
  (freezeTick !== null && game.getTick() >= freezeTick) ||
  (phaseHoldLeft !== undefined && phaseHoldLeft <= 0);

function prepareShot() {
  if (bossMode) game.step(FIXED_DT, shotInput(shot, aspect, game.getTick()));
  applyShotScene(game, shot);
  if (shot.bot || shot.fastForward) {
    const bot = createBot({ seed: shot.botSeed, pickUpgrades: shot.botPick !== false });
    if (shot.fastForward) {
      const target = shot.fastForward;
      let extra = target.extraTicks ?? 0;
      let reached = false;
      for (let i = 0; i < 15 * 60 * 60; i++) {
        const director = game.getState().director;
        reached ||= director.zone === target.zone && director.phase === target.phase &&
          (target.wave === undefined || director.wave === target.wave);
        if (reached && extra-- <= 0) break;
        game.step(FIXED_DT, botInput(bot, game, FIXED_DT, aspect));
        game.drainEvents();
      }
      if (!reached) console.warn(`[shots] 机器人没能快进到 ${JSON.stringify(target)}`);
      if (!shot.freezeWhen && !freezePhase) freezeTick = game.getTick() + (shot.leadTicks ?? 0);
      if (shot.placeAfterFastForward) game.teleport(shot.x, shot.z, shot.yaw);
      if (Number.isInteger(shot.pickUpgrade)) game.chooseUpgrade(shot.pickUpgrade);
    }
    if (shot.bot) shotBot = bot;
  }
  if (shot.freezeWhen === 'fight') {
    freezeJudge = createFightJudge({
      getState: () => game.getState(), getColliders: () => game.getColliders(), hasLineOfSight,
      aspect, onHit(info) { window.__shotJudge = info; },
    });
  } else if (shot.freezeWhen?.boss) {
    freezeJudge = createBossJudge({
      getState: () => game.getState(),
      kind: shot.freezeWhen.boss,
      onHit(info) { window.__shotJudge = info; },
    });
  }
}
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
    measureRequest = { durationMs, warmupMs, samples: [], cpu: [], t0: null, start: null, last: null, resolve };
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
    avgFrameCpuMs: mr.cpu.reduce((sum, value) => sum + value, 0) / Math.max(1, mr.cpu.length), // [ui-audio]
    medianFrameMs: median,
    p99FrameMs: p99,
    worstFrameMs: samples.length > 0 ? samples[samples.length - 1] : 0,
    pixels: window.__shotFrozenPixels ?? view.measurePixels(),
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
      zone: state.zone,
      gates: state.gates,
      director: state.director,
      boss: state.boss,
      upgrades: state.upgrades.levels,
      inLava: state.player.inLava,
      judge: window.__shotJudge ?? null,
    },
    audio: { ...audio.stats(), score: liveMix.stats() }, // [ui-audio]
    sfx: { ...sfx.counts },
    report: view.report,
  });
}

function syncDirector(state, events) {
  const director = state.director;
  session.setWave(director.enabled && {
    current: director.wave || (director.phase === 'countdown' ? 1 : undefined),
    total: director.waves,
    remaining: director.remaining,
    intermission: director.phase !== 'wave' && director.phase !== 'boss',
    phase: director.phase,
  });
  const boss = state.boss;
  const active = boss?.alive && session.flow.state === 'playing';
  session.setBossBar(active ? CONFIG.boss.name : undefined, active ? boss.hp / boss.maxHp : 0,
    boss?.boss.nextPhase ?? boss?.boss.phase);

  for (const event of events) {
    if (event.type === EVENT.BOSS_PHASE) session.ui.queueNotice(`掘心者 · 第 ${event.phase} 阶段`);
    if (event.type === EVENT.WAVE_START) session.ui.queueNotice(`第 ${event.wave} 波 · ${event.count} 个敌人`);
    if (event.type === EVENT.WAVE_CLEARED) {
      session.ui.queueNotice(`第 ${event.wave} 波已清除${event.last ? ' · 区域已肃清' : ''}`);
    }
    if (event.type === EVENT.GATE_OPEN) session.ui.queueNotice(`闸门已开启 · 前往${event.nextZoneName}`);
    if (event.type === EVENT.GATE_CLOSE) session.ui.queueNotice('身后的闸门已关闭');
  }
}

function frame(now) {
  const cpuStart = measureRequest ? performance.now() : 0; // [ui-audio]
  requestAnimationFrame(frame);

  if (lifecycle.contextLost || !lifecycle.foreground) {
    lastTime = now;
    accumulator = 0;
    return;
  }
  // 每帧核对一次视口，兼容遗漏 resize 事件的嵌入环境。
  syncViewport();

  let frameDt = (now - lastTime) / 1000;
  lastTime = now;
  if (!(frameDt > 0)) frameDt = 0;
  // 切回标签页时第一帧的间隔可能很长：不追帧，避免一口气补很多步
  if (frameDt > 0.25) frameDt = 0.25;

  // [ui-audio] 暂停与结算时保持固定步进完全停止，结算镜头仍可独立播放。
  if (!lifecycle.blocked && resolution.sample(frameDt)) resizeView();
  if (demo && !lifecycle.blocked && session.flow.state === 'death') {
    demoDeathTime += frameDt;
    if (demoDeathTime >= 2) {
      session.retry();
      input.resetRoute();
      demoDeathTime = 0;
    }
  }
  const simulationScale = game.isPlayerDead() ? FX.player.death.timeScale : game.getTimeScale();
  const timeScale = simulationScale * (demo ? platform.timeScale : 1);

  // ── 固定步长推进逻辑 ──
  // 冻结判定必须在推进之后重新算一次：截图场景里第一帧就可能直接走到冻结步，
  // 若沿用推进前的结果，这一帧会拿真实的 frameDt 去老化粒子、把插值系数算成 0，
  // 枪口火焰 / 弹道 / 点光会在冻结前的一瞬间全部消失。
  // 截图脚本统计帧时间时，有些场景（swarm）要求逻辑继续推进：
  // 冻结画面里没有 AI 与特效的负载，量出来的帧时间不诚实。
  const measureLive = measureRequest !== null && shot && shot.measureLive === true;
  let frozen = freezeReached() && !measureLive;
  const judgedEvents = [];
  let steps = 0;
  if (!frozen && !lifecycle.blocked && session.flow.state === 'playing') { // [ui-audio]
    // [ui-audio] 只缩放累加时间，模拟持续使用固定步长。旧截图保持相同定帧语义。
    accumulator += (shot ? frameDt : hitstop.advance(frameDt)) * timeScale;
    while (accumulator >= FIXED_DT && steps < CONFIG.sim.maxCatchUpSteps) {
      const packet = shotBot ? botInput(shotBot, game, FIXED_DT, aspect)
        : shot ? shotInput(shot, aspect, game.getTick()) : input.sample(FIXED_DT);
      if (!session.step(FIXED_DT, packet)) break;
      accumulator -= FIXED_DT;
      steps += 1;
      if (freezeJudge) {
        const events = game.drainEvents();
        judgedEvents.push(...events);
        if (freezeJudge(events)) {
          freezeTick = game.getTick();
          freezeJudge = null;
        }
      }
      if (game.isUpgrading() || (!shot && (game.isPlayerDead() || game.getDirector().victory)) ||
          (freezeReached() && !measureLive)) {
        accumulator = 0;
        break;
      }
    }
    // 补满 5 步还有积压：直接丢掉，宁可慢也不要越追越慢
    if (accumulator >= FIXED_DT) accumulator = 0;
    frozen = freezeReached() && !measureLive;
  } else {
    accumulator = 0;
    frozenFrames += 1;
  }

  // ── 事件分发：表现层 / 音频层 / HUD 读完后队列即清空 ──
  // 整帧只取一次完整状态快照，后面所有表现层共用这一份
  // [ui-audio]
  const batch = game.drainEvents();
  const events = judgedEvents.concat(batch);
  if (resetView) events.unshift({ type: EVENT.RESTART });
  for (const event of events.slice()) {
    if (event.type === EVENT.DESTROY && event.kind === 'guard') event.elite = true;
    if (event.type === EVENT.BOSS_PHASE_SHIFT) events.push({ ...event, type: EVENT.BOSS_PHASE });
    if (event.type === EVENT.BOSS_DEFEAT) events.push({ ...event, type: EVENT.BOSS_DEFEATED });
  }
  resetView = false;
  const state = game.getState();
  if (freezePhase && state.director.phase === freezePhase && phaseHoldLeft === undefined) {
    phaseHoldLeft = shot.freezeHold ?? 0;
  }
  if (phaseHoldLeft > 0) phaseHoldLeft -= frameDt;

  syncDirector(state, events);
  session.update(state, events, frameDt);
  if (state.director.offer && !shotBot?.pickUpgrades && session.showUpgradeChoice(state.director.offer) && demo) {
    session.chooseUpgrade(input.chooseUpgrade(state.director.offer));
  }
  // 声音按与相机的距离衰减、按相对相机的左右方位做声像：先告诉音频层相机在哪
  if (view.listener) {
    const l = view.listener();
    sfx.setListener(l.x, l.z, l.rx, l.rz);
  }
  view.handleEvents(events, state);
  cameraDirector?.handleEvents(events);
  if (soundEnabled) {
    sfx.handleEvents(events);
    liveMix.events(events);
  }
  if (!shot && session.flow.state === 'playing') {
    applyHitstop(events, hitstop);
    if (state.player.dead) session.onRunEnd('death', session.runStats(state));
    else if (events.some((event) => event.type === EVENT.VICTORY)) {
      session.onRunEnd('victory', session.runStats(state));
    }
  }
  if (soundEnabled) liveMix.update(state, session);
  if (events.some((event) => event.type === EVENT.RESTART)) hud.clear(); // [ui-audio]
  hud.handleEvents(events);

  // ── 按刷新率渲染（冻结时特效时间也停住：dt = 0）──
  // 截图场景里特效时间跟着逻辑步走：这样「逻辑第 N 步」对应的画面每次都一样，
  // 不会因为无头浏览器这一帧跑了 1 步还是 2 步而让弹道 / 光斑提前或推迟老化。
  // [ui-audio] 保留旧截图定帧语义，同时给暂停与演出提供独立的表现层时间。
  const mode = session.flow.state;
  const alpha = frozen || mode !== 'playing' ? 1 : accumulator / FIXED_DT;
  const renderDt = frozen || mode === 'paused' || mode === 'upgrade'
    ? 0 : shot ? steps * FIXED_DT : frameDt * timeScale;
  if (mode === 'playing' && !lifecycle.blocked && !shot && !direct && !touch && !params.quality.forced) {
    const next = qualityGuard.sample(frameDt, qualityId);
    if (next) {
      settings.quality = next;
      saveSettings(settings);
      setQuality(next);
      session.ui.queueNotice(`已自动切换至${QUALITY[next].label}画质`);
    }
  }
  const restarting = events.some((event) => event.type === EVENT.RESTART);
  // 闸门状态变了才通知表现层
  for (const id of Object.keys(state.gates)) {
    if (state.gates[id] !== gateSnapshot[id]) {
      view.setGate(id, state.gates[id], restarting);
      gateSnapshot[id] = state.gates[id];
    }
  }
  // C 区立柱形态变了才通知表现层
  const pillarsDownNow = state.pillarsDown === true;
  if (pillarsDownNow !== pillarsDownSnapshot || restarting) {
    view.setPillarsDown(pillarsDownNow);
    pillarsDownSnapshot = pillarsDownNow;
  }

  const renderState = session.presentation(state, renderDt, aspect, menuState);
  const boss = renderState.boss?.boss;
  const alert = mode !== 'menu' && (redAlertPreview ||
    (boss && (boss.nextPhase ?? boss.phase) >= 2 && boss.mode !== 'dying' && boss.mode !== 'dead'));
  view.setRedAlert(Boolean(alert));
  view.render(renderState, alpha, renderDt, frozen || mode === 'paused' ? 0 : frameDt);
  hud.update(state, renderDt, { camera: view.camera, width: viewWidth, height: viewHeight });

  if (frameDt > 0) {
    const instant = 1 / frameDt;
    fps = fps > 0 ? fps + (instant - fps) * 0.1 : instant;
    frameMs = frameMs > 0 ? frameMs + (frameDt * 1000 - frameMs) * 0.1 : frameDt * 1000;
  }
  frameCount += 1;

  if (params.debug && !shot && !clean && !platform.minimalHud) {
    const stats = view.renderStats();
    debugHud.update(state, fps, input.isLocked(), {
      frameMs,
      drawCalls: stats.frame.drawCalls,
      triangles: stats.frame.triangles,
    });
  }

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
      mr.cpu.push(performance.now() - cpuStart); // [ui-audio]
      mr.last = now;
    }
  }

  // 画面稳定之后才通知截图脚本（冻结场景要等冻结后的几帧也画完）
  const needsFreeze = freezePhase || freezeTick !== null || freezeJudge;
  if (shot && frameCount >= SHOT_SETTLE_FRAMES && (!needsFreeze || frozenFrames >= 6)) {
    if (!window.__shotReady) window.__shotFrozenPixels = view.measurePixels();
    window.__shotReady = true;
  }
}

async function start() {
  view = await createView(canvas, game.level, {
    qualityId, whitebox, onProgress: session.ui.progress,
    hideHealthBars: clean || platform.minimalHud,
    cameraDirector,
  });
  setQuality(qualityId);
  view.setShakeScale?.(settings.shake);
  if (pillarsDownSnapshot) view.setPillarsDown(true);
  debugHud = createDebugHud(hudRoot, { qualityLabel: QUALITY[qualityId].label });
  debugHud.setVisible(params.debug && !shot && !clean && !platform.minimalHud);
  if (soundEnabled) view.setFootstepHandler((side) => sfx.footstep(side, game.getPlayerSpeed()));
  for (const [id, open] of Object.entries(gateSnapshot)) view.setGate(id, open, true);
  window.addEventListener('resize', syncViewport);
  syncViewport();
  if (shot) prepareShot();
  window.__rongxin = { game, input, view, params, shot, audio, sfx, hud, ui: session, liveMix, platform };
  if (clean) session.ui.setClean(true);
  session.ready();
  lastTime = performance.now();
  requestAnimationFrame(frame);
}

start().catch((error) => {
  session.ui.announce('无法加载熔炼站，请检查浏览器的 WebGL 支持后重试。');
  console.error(error);
});
