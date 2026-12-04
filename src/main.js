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
 *   ?waves=0（退回沙盒）  ?god=1（无敌）  ?targets=1（放回 A 区靶机）
 *   ?pillarsdown=1（C 区立柱残骸）  ?redalert=1（C 区全场转红）
 *   ?boss=1（跳过 A/B 区直接打 Boss，自动 6 个升级）  ?bossphase=2|3  ?bossintro=0（跳过登场演出）
 */

import { createGame } from './sim/game.js';
import { createBot, botInput } from './sim/bot.js';
import { FIXED_DT, CONFIG } from './sim/config.js';
import { hasLineOfSight } from './sim/ray.js';
import { FX } from './view/fx/fxConfig.js';
import { createInput } from './input/keyboardMouse.js';
import { createView } from './view/createView.js';
import { createDebugHud } from './view/debugHud.js';
import { createHud } from './view/hud/hud.js';
import { createRunHud } from './view/hud/runHud.js';
import { createBossHud } from './view/hud/bossHud.js';
import { createAudio } from './audio/audio.js';
import { createSfx } from './audio/sfx.js';
import { QUALITY } from './view/quality.js';
import { parseParams } from './params.js';
import {
  resolveShot,
  applyShotScene,
  shotInput,
  createFightJudge,
  createBossJudge,
  SHOT_SEED,
  SHOT_SETTLE_FRAMES,
} from './view/shots.js';

const params = parseParams(window.location.search);
const shot = resolveShot(params.shot);
if (params.shot && !shot) {
  console.error(`[shots] 未知的截图场景：「${params.shot}」`);
}

const canvas = document.getElementById('game');
const hudRoot = document.getElementById('hud');
hudRoot.textContent = '熔芯突围 · 步骤 7　加载素材中…';

/** ?boss=1：跳过 A、B 区直接打 Boss（截图场景也可以用 boss: true 指定） */
const bossMode = shot ? shot.boss === true : params.boss;

const game = createGame({
  seed: shot ? SHOT_SEED : params.seed,
  startZone: shot ? shot.zone : bossMode ? 'C' : params.zone,
  // 截图场景按场景定义开关；普通游玩默认是「一局」（?waves=0 / ?god=1 / ?targets=1 可改）
  // Boss 场景必须开导演：C 区没有波次，导演一进 C 区才会把 Boss 放出来
  waves: shot ? shot.boss === true || (shot.waves ?? shot.spawn) === true : bossMode ? true : params.waves,
  god: shot ? shot.god === true : params.god,
  targets: shot ? shot.targets === true : params.targets,
  pillarsDown: shot ? shot.pillarsDown === true : params.pillarsDown,
  // Boss：阶段起点（?bossphase=2|3）、登场演出开关（?bossintro=0）与截图用的「第一招」
  bossPhase: shot ? shot.bossPhase : params.bossPhase,
  // 截图场景只有显式写了 bossIntro: true 才播登场演出；其余 Boss 场景直接开打
  bossIntro: shot ? shot.bossIntro === true : params.bossIntro,
  bossFirstMove: shot ? shot.bossFirstMove : undefined,
  // ?boss=1 自动给 6 个随机升级（用逻辑层自己的种子随机，方便直接测 Boss 战）
  autoUpgrades: shot ? shot.autoUpgrades : bossMode ? 6 : 0,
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
// 闸门：逻辑层的初始状态（「一局」开局全关）与表现层的关卡默认值可能不同，先同步一次，不播动画
for (const id of Object.keys(gateSnapshot)) view.setGate(id, gateSnapshot[id], true);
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

/**
 * 升级界面选第 index 张卡（0 起）：逻辑层选完并开门之后重新锁定鼠标。
 * @returns {null | {id: string, level: number}}
 */
function pickUpgrade(index) {
  const picked = game.chooseUpgrade(index);
  if (picked && !shot) input.requestLock();
  return picked;
}

/** 「一局」的 HUD：顶部波次条、中央提示、屏幕边缘方位箭头、三选一卡片、熔池灼烧 */
const runHud = createRunHud({
  wave: document.getElementById('hud-wave'),
  banner: document.getElementById('hud-banner'),
  arrows: document.getElementById('hud-arrows'),
  upgrade: document.getElementById('hud-upgrade'),
  burn: document.getElementById('hud-burn'),
  onPick: (index) => pickUpgrade(index),
});

/** Boss 战的 HUD：顶部大血条（66% / 33% 阶段刻度）、名字「掘心者」、阶段提示、通关文字 */
const bossHud = createBossHud({
  root: document.getElementById('hud-boss'),
  damageRoot: document.getElementById('hud-damage'),
});

// ── 音频：AudioContext 要等第一次用户点击之后才能创建并恢复 ──
const audio = createAudio();
const sfx = createSfx(audio);
const unlockAudio = () => audio.unlock();
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('keydown', unlockAudio);
view.setFootstepHandler((side) => sfx.footstep(side, game.getPlayerSpeed()));

// ── 截图场景 ──
/** 画面宽高比（resize 时更新；截图场景的冻结判据也要用，所以先声明） */
let aspect = 16 / 9;
/** 截图场景：逻辑步走到这个数之后冻结画面（不再推进逻辑，特效时间也停住） */
let freezeTick = shot && Number.isFinite(shot.freezeTick) ? shot.freezeTick : null;
/**
 * 截图场景：导演进入这个阶段之后再渲染 freezeHold 秒就冻结。
 * 升级界面期间逻辑步不前进，按步数冻结不了，所以多这一条。
 */
const freezePhase = shot && typeof shot.freezePhase === 'string' ? shot.freezePhase : null;
const freezeHoldMs = shot && Number.isFinite(shot.freezeHold) ? shot.freezeHold * 1000 : 0;
/** 进入 freezePhase 之后还要再渲染多久（秒）；null = 还没进入 */
let freezeHoldLeft = null;
/** 截图场景的机器人（代打）；只有场景写了 bot 才创建 */
let bot = null;
/** 截图场景的冻结判据（wave-fight 用）：每个逻辑步算一次，命中后把 freezeTick 钉在当前步 */
let freezeJudge = null;

/**
 * 截图场景：让机器人把逻辑层快进到指定波次 / 阶段（只跑逻辑、不渲染），期间积攒的事件全部丢弃；
 * 到目标之后再再多跑 extraTicks 步。返回停下时的逻辑步数。
 * @param {object} ffBot createBot() 的返回值
 * @param {{zone: string, phase: string, wave?: number, extraTicks?: number}} target
 */
function fastForwardWithBot(ffBot, target) {
  const maxTicks = 15 * 60 * 60;
  let extra = Number.isFinite(target.extraTicks) ? target.extraTicks : 0;
  let reached = false;
  for (let i = 0; i < maxTicks; i++) {
    const d = game.getState().director;
    if (
      !reached &&
      d.zone === target.zone &&
      d.phase === target.phase &&
      (target.wave === undefined || d.wave === target.wave)
    ) {
      reached = true;
    }
    if (reached && extra <= 0) break;
    if (reached) extra -= 1;
    game.step(FIXED_DT, botInput(ffBot, game, FIXED_DT));
    game.drainEvents();
  }
  if (!reached) console.warn(`[shots] 机器人没能快进到 ${JSON.stringify(target)}`);
  return game.getTick();
}

if (shot) {
  // 截图场景：隐藏调试文字，把逻辑层摆到固定位置（准星、命中标记、伤害数字照常显示）
  // Boss 场景：导演在第一次 step 时才会把 Boss 创建出来，而 entities.boss 的摆位要用到它 ——
  // 先走一步（事件留在队列里，主循环第一帧照常分发给表现层，登场演出从头开始）。
  if (shot.boss === true) game.step(FIXED_DT, shotInput(shot, aspect, game.getTick()));
  applyShotScene(game, shot);
  if (shot.fastForward || shot.bot) {
    const ffBot = createBot({ seed: shot.botSeed, pickUpgrades: shot.botPick !== false });
    if (shot.fastForward) {
      const endTick = fastForwardWithBot(ffBot, shot.fastForward);
      // 快进到目标波次，再让主循环正常渲染 leadTicks 步（弹道 / 爆炸这些特效要新鲜的事件）；
      // 冻结点交给判据的场景（freezeWhen）与按阶段冻结的场景（freezePhase）不钉逻辑步 ——
      // 后者一钉就等于「第一帧就冻结」，升级界面里靠时间推进的卡片滑入动画会拿不到任何时间
      if (!shot.freezeWhen && !shot.freezePhase) freezeTick = endTick + (shot.leadTicks ?? 0);
      // 快进之后把玩家摆到场景指定的位置（闸门、升级界面这类镜头要固定机位）
      if (shot.placeAfterFastForward === true && Number.isFinite(shot.x) && Number.isFinite(shot.z)) {
        game.teleport(shot.x, shot.z, shot.yaw);
      }
      // 截图场景替玩家选第几张升级卡（选完闸门才会开）
      if (Number.isInteger(shot.pickUpgrade)) game.chooseUpgrade(shot.pickUpgrade);
    }
    // 场景写了 bot 才让机器人一直代打；否则机器人只负责快进，之后用脚本化输入
    if (shot.bot === true) bot = ffBot;
  }
  if (shot.freezeWhen === 'fight') {
    freezeJudge = createFightJudge({
      getState: () => game.getState(),
      getColliders: () => game.getColliders(),
      hasLineOfSight,
      aspect,
      onHit: (info) => {
        window.__shotJudge = info;
      },
    });
  } else if (shot.freezeWhen && typeof shot.freezeWhen === 'object' && shot.freezeWhen.boss) {
    freezeJudge = createBossJudge({
      getState: () => game.getState(),
      kind: shot.freezeWhen.boss,
      onHit: (info) => {
        window.__shotJudge = info;
      },
    });
  }
}

let viewWidth = 0;
let viewHeight = 0;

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
window.__rongxin = { game, input, view, params, shot, audio, sfx, hud, runHud, bossHud, bot };

let lastTime = performance.now();
let accumulator = 0;
let fps = 0;
let frameMs = 0;
let frameCount = 0;
/** 上一帧是否停在升级界面（进入时释放鼠标） */
let wasUpgrading = false;
/** 截图场景：冻结之后又渲染了几帧（等这几帧画完才通知截图脚本） */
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
    // 冻结帧上量好的那份（见 __shotReady 那里）；没有就退回当前帧
    pixels: window.__shotFrozenPixels || view.measurePixels(),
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
      /** 步骤 6：所在区域、闸门、波次导演、已拿到的升级 */
      zone: state.zone,
      gates: state.gates,
      director: state.director,
      upgrades: state.upgrades.levels,
      inLava: state.player.inLava,
      /** wave-fight 的冻结判据命中时的说明 */
      judge: window.__shotJudge || null,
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
  // Boss 的演出（转阶段、击败）也有慢动作：逻辑层把倍率放在 getTimeScale() 里，这里取最小的一个。
  // 这里读的是零分配访问器：getState() 每次都会把整份状态深拷贝一遍，主循环每帧要读好几处，
  // 全走 getState() 的话 GC 压力会直接把平均值帧时间拉高。
  const deadNow = game.isPlayerDead();
  if (deadNow && !shot && input.consumeRestart()) {
    game.restart();
    input.setAim(game.getPlayerYaw(), 0);
  }
  const timeScale = deadNow ? FX.player.death.timeScale : game.getTimeScale();

  // ── 升级界面：游戏暂停（逻辑步不推进），鼠标放开；按 1 / 2 / 3 或点卡片选一张 ──
  // 数字键平时是换枪，这里把锁存的「按了哪个数字键」取走交给升级界面。
  const upgrading = !shot && game.isUpgrading();
  if (upgrading && !wasUpgrading) input.releaseLock();
  wasUpgrading = upgrading;
  if (upgrading) {
    const pressed = input.sample();
    if (pressed.weaponSlot >= 1 && pressed.weaponSlot <= 3) pickUpgrade(pressed.weaponSlot - 1);
  }

  // ── 固定步长推进逻辑 ──
  // 冻结判定必须在推进之后重新算一次：截图场景里第一帧就可能直接走到冻结步，
  // 若沿用推进前的结果，这一帧会拿真实的 frameDt 去老化粒子、把插值系数算成 0，
  // 枪口火焰 / 弹道 / 点光会在冻结前的一瞬间全部消失。
  // 截图脚本统计帧时间时，有些场景（swarm）要求逻辑继续推进：
  // 冻结画面里没有 AI 与特效的负载，量出来的帧时间不诚实。
  const measureLive = measureRequest !== null && shot && shot.measureLive === true;
  // 按阶段冻结用「累积的帧时间」计时，不用墙钟：
  // 场景刚切换完的第一帧要编译着色器、上传纹理，实测一帧就能花掉 0.6 秒 ——
  // 用墙钟算「0.5 秒之后」的话，第一帧还没画完就已经过期，等于第二帧就冻结，
  // 升级界面的卡片滑入动画（同样按帧时间推进）会停在透明度 0。
  // 两边用同一个 frameDt，冻结那一刻卡片必然已经滑到位。
  const freezeNow = () =>
    (freezeTick !== null && game.getTick() >= freezeTick) ||
    (freezeHoldLeft !== null && freezeHoldLeft <= 0);
  let frozen = freezeNow() && !measureLive;
  let steps = 0;
  /** 判据启用时，每一步的事件先取走攒起来（判据要看刚发生的事件）；这一帧结束时一次性交给表现层 */
  const judgedEvents = [];
  let judged = false;
  if (!frozen) {
    accumulator += frameDt * timeScale;
    while (accumulator >= FIXED_DT && steps < CONFIG.sim.maxCatchUpSteps) {
      // 截图场景喂脚本化输入（机器人代打或脚本化按键），普通游玩喂真实输入
      const stepInput = bot
        ? botInput(bot, game, FIXED_DT)
        : shot
          ? shotInput(shot, aspect, game.getTick())
          : input.sample();
      game.step(FIXED_DT, stepInput);
      accumulator -= FIXED_DT;
      steps += 1;
      if (freezeJudge) {
        judged = true;
        const stepEvents = game.drainEvents();
        for (let i = 0; i < stepEvents.length; i++) judgedEvents.push(stepEvents[i]);
        if (freezeJudge(stepEvents)) {
          // 判据命中：把冻结点钉在这一步，之后不再判断（帧时间统计期间逻辑照常推进）
          freezeJudge = null;
          freezeTick = game.getTick();
        }
      }
      if (freezeNow() && !measureLive) {
        accumulator = 0;
        break;
      }
    }
    // 补满 5 步还有积压：直接丢掉，宁可慢也不要越追越慢
    if (accumulator >= FIXED_DT) accumulator = 0;
    frozen = freezeNow() && !measureLive;
  } else {
    accumulator = 0;
    frozenFrames += 1;
  }

  // ── 事件分发：表现层 / 音频层 / HUD 读完后队列即清空 ──
  // 整帧只取一次完整状态快照，后面所有表现层共用这一份
  const events = judged ? judgedEvents : game.drainEvents();
  const state = game.getState();
  // 截图场景：导演进入指定阶段后开始计时，到点冻结
  if (freezePhase && freezeHoldLeft === null && state.director && state.director.phase === freezePhase) {
    freezeHoldLeft = freezeHoldMs / 1000;
  }
  if (freezeHoldLeft !== null && !frozen) freezeHoldLeft -= frameDt;
  // 声音按与相机的距离衰减、按相对相机的左右方位做声像：先告诉音频层相机在哪
  if (view.listener) {
    const l = view.listener();
    sfx.setListener(l.x, l.z, l.rx, l.rz);
  }
  view.handleEvents(events, state);
  sfx.handleEvents(events);
  hud.handleEvents(events);
  runHud.handleEvents(events, state);
  bossHud.handleEvents(events, state);

  // ── 按刷新率渲染（冻结时特效时间也停住：dt = 0）──
  // 截图场景里特效时间跟着逻辑步走：这样「逻辑第 N 步」对应的画面每次都一样，
  // 不会因为无头浏览器这一帧跑了 1 步还是 2 步而让弹道 / 光斑提前或推迟老化。
  const alpha = frozen ? 1 : accumulator / FIXED_DT;
  const renderDt = frozen ? 0 : shot ? steps * FIXED_DT : frameDt * timeScale;
  // 墙钟帧时间单独传一份：全屏白闪这类「不跟慢动作走」的效果按它衰减
  view.render(state, alpha, renderDt, frozen ? 0 : frameDt);
  const hudView = { camera: view.camera, width: viewWidth, height: viewHeight };
  hud.update(state, renderDt, hudView);
  // 「一局」HUD 的界面动画（卡片滑入、提示淡入淡出、灼烧脉动）走墙钟时间，不跟逻辑步走：
  // 升级界面期间逻辑是暂停的（steps = 0 → renderDt 恒为 0），跟逻辑步走的话卡片会永远停在
  // 透明度 0、背景也永远不变暗。冻结画面时照旧给 0，动画停在原地，截图可复现。
  // 也不乘 timeScale：机体损毁后的慢动作不该拖慢界面。
  runHud.update(state, frozen ? 0 : frameDt, hudView);
  // Boss HUD（血条残影、名字动画、阶段提示、通关文字）同样走墙钟时间
  bossHud.update(state, frozen ? 0 : frameDt, hudView);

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
  const freezes = freezeTick !== null || freezePhase !== null || freezeJudge !== null;
  if (shot && frameCount >= SHOT_SETTLE_FRAMES && (!freezes || frozenFrames >= 6)) {
    if (window.__shotReady !== true) {
      // 亮度 / 近黑 / 过曝必须量在截图的那一帧上：measureLive 场景在统计帧时间期间逻辑会继续推进，
      // 等统计结束再读像素，量到的已经是十几秒之后的另一帧 —— 和存下来的 PNG 对不上，
      // 验收数字等于在描述一张没人看过的画面。像素读取必须紧跟 render、同一个任务里做，
      // 所以趁通知就绪时读一次存起来，finishMeasure 直接用它。
      window.__shotFrozenPixels = view.measurePixels();
    }
    window.__shotReady = true;
  }
}

requestAnimationFrame(frame);
