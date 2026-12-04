/**
 * C 区 Boss「掘心者」：失控的主钻机（步骤 7）。
 *
 * 结构：一个状态机 + 一张招式表。
 *
 *   dormant ──(玩家进入 C 区)──▶ intro ──▶ idle ──▶ windup ──▶ active ──▶ recover ──▶ idle …
 *                                            │           │
 *                                            └─ stunned ◀┘（冲撞撞柱 / 撞墙）
 *
 *   生命降到 66% / 33% → shift（转阶段，2 秒无敌）→ idle
 *   生命归零 → dying（连续小爆炸 → 大爆炸 + 时间放慢 + 下沉）→ dead（通关）
 *
 * 每个招式是一个独立对象（BOSS_MOVES 里的一个条目）：
 *   - available(boss)          这一招在当前阶段能不能出现
 *   - canUse(boss, ctx, dist)  现在用不用得上（距离 / 朝向）
 *   - begin(boss, ctx)         前摇开始：锁定方向，把预警形状写进 boss.telegraph
 *   - tick(boss, ctx, h)       前摇 / 执行期间每步都要推进的逻辑（熔流喷发排圈）
 *   - start(boss, ctx)         前摇结束、招式出手；返回 true 表示一招打完（直接收招）
 *   - active(boss, ctx, h)     执行期每步调用；返回 true 表示执行完毕
 *   - end(boss, ctx)           收招（清掉这一招留下的状态）
 * 数值全部来自 CONFIG.boss.moves[id]；前摇时长只会 ≥ 配置值（脉冲雷命中会再延长 0.5 秒）。
 *
 * 演出（登场 / 转阶段 / 击败）也在这里推进：「演出期间玩家不受伤、Boss 无敌」是规则的一部分，
 * 表现层只负责按事件与状态把它画出来。
 *
 * 伤害区域以预警显示的形状为准：预警在 begin() 里锁定，之后不再跟着玩家转。
 *
 * 纯数据 + 纯函数：不碰任何浏览器对象，随机数只从逻辑层的 rng 取。
 */

import { CONFIG } from './config.js';
import { EVENT } from './events.js';
import { createEntity } from './entities.js';
import { damagePlayer } from './survival.js';
import { createBolt } from './enemies.js';
import { moveCircle, circleHitsAny, raycast } from './collision.js';
import { wrapAngle, angleDelta } from './camera.js';

const B = CONFIG.boss;
const DEG = Math.PI / 180;
const PLAYER_R = CONFIG.player.radius;
const PLAYER_H = CONFIG.player.height;
/** 光束没有撞到任何东西时的长度上限（米） */
const BEAM_MAX = 60;
/** 钻头命中体：沿钻头轴线排开的几个球（让伸出机身的那截钻头也能被打中） */
const DRILL_SPHERES = 4;

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smooth(t) {
  const k = clamp01(t);
  return k * k * (3 - 2 * k);
}

/** 从 from 转到 to，最多转 maxStep 弧度 */
function turnToward(from, to, maxStep) {
  const d = angleDelta(from, to);
  if (Math.abs(d) <= maxStep) return to;
  return wrapAngle(from + Math.sign(d) * maxStep);
}

/** 从 (x, z) 看向 (tx, tz) 的偏航角（yaw = 0 朝 -Z，与玩家 / 敌人一致） */
function yawTo(x, z, tx, tz) {
  return Math.atan2(-(tx - x), -(tz - z));
}

// ───────────────────────── 创建 ─────────────────────────

/**
 * 创建一个 Boss 实体（放在 C 区中央的井口上，尚未登场）。
 *
 * @param {object} ctx Boss 上下文（见 game.js 的 bossCtx）
 * @param {object} [options]
 * @param {1|2|3} [options.phase] 直接从某个阶段开始（?bossphase=2|3）
 * @param {boolean} [options.skipIntro] 跳过登场演出（?bossintro=0）
 * @param {string} [options.firstMove] 第一招强制用哪个招式 id（截图 / 测试用；只生效一次）
 */
export function createBoss(ctx, options = {}) {
  const zoneC = ctx.level.zones && ctx.level.zones.C;
  const x = zoneC ? zoneC.cx : 0;
  const z = zoneC ? zoneC.cz : -97;
  const e = createEntity(
    {
      id: B.id,
      kind: 'boss',
      faction: 'enemy',
      x,
      z,
      radius: B.radius,
      height: B.height,
      hp: B.hp * (ctx.difficulty?.health ?? 1),
      respawn: false,
    },
    0,
  );

  const phase = options.phase === 2 || options.phase === 3 ? options.phase : 1;
  const hpAt = phase === 3 ? B.phase3At : phase === 2 ? B.phase2At : 1;
  if (phase > 1) e.hp = e.maxHp * hpAt;

  const yaw = yawTo(x, z, ctx.player.x, ctx.player.z);
  e.boss = {
    /** 当前阶段 1 / 2 / 3 */
    phase,
    /**
     * dormant 还没登场 / intro 登场演出 / idle 招式间隙 / windup 前摇 / active 执行 /
     * recover 收招 / stunned 眩晕 / shift 转阶段 / dying 击败演出 / dead 已击败
     */
    mode: 'dormant',
    modeTime: 0,
    /** 当前招式 id（没有为 null） */
    moveId: null,
    /** 当前招式已经持续多久（含前摇） */
    moveTime: 0,
    /** 前摇剩余时间与总时长（脉冲雷命中会让两者都 +0.5 秒） */
    windupLeft: 0,
    windupTotal: 0,
    /** 收招剩余时间 / 距离下一招还有多久 */
    recoverLeft: 0,
    gapLeft: 0,
    /** 上一招的 id：同一招不连续出现两次 */
    lastMoveId: null,
    /** 截图 / 测试指定的「第一招」（只生效一次）：BOSS_MOVES 里的 id；用完即清 */
    forceMove: typeof options.firstMove === 'string' && BOSS_MOVES[options.firstMove] ? options.firstMove : null,
    /** 眩晕剩余时间与原因（pillar 撞柱 / wall 撞墙） */
    stunLeft: 0,
    stunCause: null,
    /** 无敌：登场 / 转阶段 / 击败演出期间 */
    invulnerable: false,
    /** 演出中：玩家不会受到伤害 */
    cinematic: false,
    /** 登场升起进度 0..1 与下沉进度 0..1 */
    rise: 0,
    prevRise: 0,
    sink: 0,
    /** 机身朝向（弧度）与上一步的朝向 */
    yaw,
    prevYaw: yaw,
    /** 本步的前进速度与转身角速度（表现层驱动履带） */
    speed: 0,
    turnSpeed: 0,
    /** 当前招式的运行时数据 */
    m: {},
    /** 当前预警形状（表现层照着画；伤害判定也用它） */
    telegraph: null,
    /** 场上的熔流预警圈（kind: warn）与灼烧区（kind: burn） */
    hazards: [],
    hazardSeq: 1,
    /** 距离下一次召唤还有多久（仅第二阶段计时） */
    summonLeft: 0,
    /** 回旋光束（仅第三阶段；执行期间有值） */
    beam: null,
    /** 转阶段 / 击败演出的计时 */
    shift: null,
    defeat: null,
    /** 统计（测试与汇报用） */
    stats: { moves: {}, damageTaken: 0, damageDealt: 0 },
  };

  /** Boss 不掉掉落物 */
  e.dropsRolled = true;
  /** 钻头的命中体（世界坐标的球；每步更新） */
  e.hitSpheres = [];
  for (let i = 0; i < DRILL_SPHERES; i++) e.hitSpheres.push({ x, y: B.drill.up, z, r: 1 });
  updateHitSpheres(e);

  return e;
}

/** 让 Boss 登场：进入登场演出（或直接进入战斗） */
export function startBossIntro(e, ctx, options = {}) {
  const b = e.boss;
  b.modeTime = 0;
  if (options.skipIntro === true) {
    b.rise = 1;
    b.prevRise = 1;
    b.mode = 'idle';
    b.gapLeft = B.introGap[0] * (ctx.difficulty?.bossInterval ?? 1);
    return;
  }
  b.mode = 'intro';
  b.invulnerable = true;
  beginCinematic(b, ctx);
  b.m = { roared: false };
  ctx.events.push(EVENT.BOSS_INTRO_START, {
    x: e.x,
    z: e.z,
    duration: B.introTime,
    skip: false,
  });
}

/** 这个实体是不是 Boss */
export function isBoss(e) {
  return !!e && e.kind === 'boss' && !!e.boss;
}

// ───────────────────────── 命中部位 ─────────────────────────

/**
 * 命中点打在哪个部位：core（背部散热核心 / 第三阶段外露的胸口核心）、
 * drill（正面钻头）、body（机身装甲）。
 *
 * 判定只看命中点在机身上的位置：
 *   - 背部核心是一个球，伸出机身后表面，所以只有绕到背后才打得到；
 *   - 胸口核心在第三阶段装甲炸开后才算；
 *   - 钻头是机身正前方的一根锥体，锥面附近都算钻头。
 */
export function classifyHit(e, point) {
  const b = e.boss;
  const fx = -Math.sin(b.yaw);
  const fz = -Math.cos(b.yaw);
  const dx = point.x - e.x;
  const dz = point.z - e.z;
  const forward = dx * fx + dz * fz;
  const side = dx * -fz + dz * fx;
  const y = point.y;

  const bc = B.backCore;
  if (Math.hypot(forward - bc.forward, y - bc.up, side) <= bc.radius) return 'core';

  if (b.phase >= 3) {
    const cc = B.chestCore;
    if (Math.hypot(forward - cc.forward, y - cc.up, side) <= cc.radius) return 'core';
  }

  const d = B.drill;
  if (forward >= d.forwardBase - 0.5 && forward <= d.forwardTip + 0.2) {
    const t = clamp01((forward - d.forwardBase) / (d.forwardTip - d.forwardBase));
    const radius = d.radiusBase * (1 - t);
    if (Math.hypot(y - d.up, side) <= radius + 0.3) return 'drill';
  }
  return 'body';
}

/** 部位伤害倍率（不含眩晕加成） */
export function partMultiplier(part) {
  if (part === 'core') return B.coreDamageMul;
  if (part === 'drill') return B.drillDamageMul;
  return 1;
}

function updateHitSpheres(e) {
  const b = e.boss;
  const d = B.drill;
  const fx = -Math.sin(b.yaw);
  const fz = -Math.cos(b.yaw);
  const n = e.hitSpheres.length;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const f = d.forwardBase + (d.forwardTip - d.forwardBase) * t;
    const s = e.hitSpheres[i];
    s.x = e.x + fx * f;
    s.y = d.up;
    s.z = e.z + fz * f;
    s.r = d.radiusBase * (1 - t) + 0.1;
  }
}

/** 把 Boss 摆到别处 / 转了个朝向之后刷新钻头的命中体（测试与截图用） */
export function refreshBossHitSpheres(e) {
  if (e && e.boss) updateHitSpheres(e);
}

/**
 * 对 Boss 结算一次伤害（武器 / 脉冲雷都走这里）：
 *   - 登场、转阶段、击败演出期间无敌（blocked）；
 *   - 部位倍率：核心 ×2、钻头 ×0.5、机身 ×1；眩晕期间再 ×1.5；
 *   - 一次打不穿两个阶段：血量被卡在阶段线上，然后进入转阶段。
 *
 * @param {object} e Boss 实体
 * @param {number} amount 修正前的伤害
 * @param {{x:number,y:number,z:number}} point 命中点
 * @param {object} ctx Boss 上下文
 * @returns {null | {dealt:number, killed:boolean, part:string, multiplier:number, blocked:boolean}}
 */
export function damageBoss(e, amount, point, ctx) {
  const b = e.boss;
  if (!e.alive) return null;
  if (b.invulnerable || b.mode === 'dormant') {
    return { dealt: 0, killed: false, part: 'armor', multiplier: 0, blocked: true };
  }

  const part = classifyHit(e, point);
  let multiplier = partMultiplier(part);
  if (b.mode === 'stunned') multiplier *= B.stunDamageMul;

  let damage = amount * multiplier;
  /** 阶段线：一次伤害最多把血量压到这条线上 */
  const floor = b.phase === 1 ? e.maxHp * B.phase2At : b.phase === 2 ? e.maxHp * B.phase3At : 0;
  if (b.phase < 3 && e.hp - damage < floor) damage = Math.max(0, e.hp - floor);

  const dealt = Math.min(e.hp, damage);
  e.hp -= dealt;
  if (e.hp < 1e-6) e.hp = 0;
  e.lastHitTick = ctx.tick;
  e.hitCount += 1;
  b.stats.damageTaken += dealt;

  ctx.events.push(EVENT.BOSS_PART_HIT, {
    part,
    multiplier,
    amount: dealt,
    x: point.x,
    y: point.y,
    z: point.z,
  });

  if (e.hp <= 0) {
    startDefeat(e, b, ctx);
    return { dealt, killed: true, part, multiplier, blocked: false };
  }
  if (b.phase < 3 && e.hp <= floor + 1e-6) {
    startShift(e, b, ctx, b.phase + 1);
  }
  return { dealt, killed: false, part, multiplier, blocked: false };
}

/**
 * 脉冲雷命中 Boss：眩晕无效，但当前招式的前摇延长 0.5 秒。
 * （伤害与无敌判定在 damageBoss 里，这里只处理前摇。）
 */
export function bossOnGrenade(e, ctx) {
  const b = e.boss;
  if (b.mode !== 'windup') return false;
  b.windupLeft += B.grenadeWindupExtend;
  b.windupTotal += B.grenadeWindupExtend;
  if (b.telegraph) b.telegraph.progress = clamp01(1 - b.windupLeft / b.windupTotal);
  ctx.events.push(EVENT.BOSS_WINDUP_EXTEND, {
    moveId: b.moveId,
    extra: B.grenadeWindupExtend,
    duration: b.windupTotal,
  });
  return true;
}

// ───────────────────────── 主循环 ─────────────────────────

/**
 * 推进 Boss 一步。
 * @param {object} e Boss 实体
 * @param {object} ctx Boss 上下文
 * @param {number} h 本步时长
 */
export function stepBoss(e, ctx, h) {
  const b = e.boss;
  e.prevX = e.x;
  e.prevZ = e.z;
  b.prevYaw = b.yaw;
  b.prevRise = b.rise;
  b.speed = 0;
  b.turnSpeed = 0;
  b.modeTime += h;

  switch (b.mode) {
    case 'dormant':
      return;
    case 'intro':
      stepIntro(e, b, ctx, h);
      break;
    case 'idle':
      stepIdle(e, b, ctx, h);
      break;
    case 'windup':
      stepWindup(e, b, ctx, h);
      break;
    case 'active':
      stepActive(e, b, ctx, h);
      break;
    case 'recover':
      stepRecover(e, b, ctx, h);
      break;
    case 'stunned':
      stepStunned(e, b, ctx, h);
      break;
    case 'shift':
      stepShift(e, b, ctx, h);
      break;
    case 'dying':
      stepDying(e, b, ctx, h);
      break;
    default:
      // dead：什么都不做，等通关判定
      break;
  }

  stepHazards(e, b, ctx, h);
  if (b.mode !== 'dormant' && b.mode !== 'dead') pushPlayerOut(e, b, ctx);
  updateHitSpheres(e);
}

function setMode(b, mode) {
  b.mode = mode;
  b.modeTime = 0;
}

function beginCinematic(b, ctx) {
  b.cinematic = true;
  ctx.player.immune = true;
}

function endCinematic(b, ctx) {
  b.cinematic = false;
  ctx.player.immune = false;
}

/** 清掉 Boss 自己留在场上的东西：预警、熔流圈、光束、弹幕（其它敌人的弹不动） */
function clearBossOwned(b, ctx) {
  b.hazards.length = 0;
  b.telegraph = null;
  b.beam = null;
  b.m = {};
  const bolts = ctx.bolts;
  for (let i = bolts.length - 1; i >= 0; i--) {
    if (bolts[i].owner === 'boss') bolts.splice(i, 1);
  }
  ctx.setTimeScale(1);
}

// ── 登场 ──

function stepIntro(e, b, ctx, h) {
  const T = B.introTime;
  b.rise = clamp01(b.modeTime / (T * 0.72));
  const want = yawTo(e.x, e.z, ctx.player.x, ctx.player.z);
  const before = b.yaw;
  b.yaw = turnToward(b.yaw, want, B.turnRateDeg * DEG * h);
  b.turnSpeed = angleDelta(before, b.yaw) / h;

  // 升到顶之后咆哮一次（表现层：强震屏 + 冲击波圆环 + 名字与大血条）
  if (!b.m.roared && b.rise >= 1) {
    b.m.roared = true;
    ctx.events.push(EVENT.BOSS_ROAR, { x: e.x, z: e.z, strength: 1 });
  }
  if (b.modeTime >= T) {
    b.rise = 1;
    b.invulnerable = false;
    endCinematic(b, ctx);
    setMode(b, 'idle');
    b.gapLeft = ctx.rng.range(B.introGap[0], B.introGap[1]) * (ctx.difficulty?.bossInterval ?? 1);
    ctx.events.push(EVENT.BOSS_INTRO_END, { x: e.x, z: e.z });
  }
}

// ── 招式间隙 ──

function stepIdle(e, b, ctx, h) {
  faceAndAdvance(e, b, ctx, h);

  // 召唤（仅第二阶段）：冷却走完就在两招之间插一次；场上小怪太多就跳过这一轮
  if (b.phase === 2) {
    b.summonLeft -= h;
    if (b.summonLeft <= 1e-9) {
      b.summonLeft = B.moves.summon.interval * (ctx.difficulty?.bossInterval ?? 1);
      if (ctx.countMinions() > B.moves.summon.skipAbove) {
        ctx.events.push(EVENT.BOSS_SUMMON, {
          x: e.x,
          z: e.z,
          points: [],
          drones: 0,
          rollers: 0,
          skipped: true,
        });
      } else {
        beginMove(e, b, ctx, 'summon');
        return;
      }
    }
  }

  b.gapLeft -= h;
  if (b.gapLeft <= 1e-9) {
    const id = pickMove(e, b, ctx);
    if (id) beginMove(e, b, ctx, id);
    else b.gapLeft = 0.3; // 没有能用的招式（只剩刚用过的那一招）：稍后再试
  }
}

/** 转身（每秒 60 度）+ 距离够远就朝前开；玩家贴脸时往后撤 */
function faceAndAdvance(e, b, ctx, h) {
  const p = ctx.player;
  const dx = p.x - e.x;
  const dz = p.z - e.z;
  const dist = Math.hypot(dx, dz);
  const want = yawTo(e.x, e.z, p.x, p.z);
  const before = b.yaw;
  b.yaw = turnToward(b.yaw, want, B.turnRateDeg * DEG * h);
  b.turnSpeed = angleDelta(before, b.yaw) / h;

  if (p.dead) return;
  const speed = b.phase >= 3 ? B.speedPhase3 : B.speed;
  if (dist > B.keepDistance) {
    // 走的是「朝向」而不是「玩家方向」：转身慢，所以路线是弧线；没怎么对准玩家时先慢慢挪
    const facing = Math.cos(angleDelta(b.yaw, want));
    const v = facing > 0.5 ? speed : speed * 0.3;
    moveBoss(e, -Math.sin(b.yaw) * v * h, -Math.cos(b.yaw) * v * h, ctx);
    b.speed = v;
  } else if (dist < B.backOffDistance) {
    // 玩家贴脸：往后撤，把距离拉开到弹幕 / 冲撞放得出来为止（见 CONFIG.boss.backOffDistance）
    const v = speed * B.backOffSpeedScale;
    moveBoss(e, Math.sin(b.yaw) * v * h, Math.cos(b.yaw) * v * h, ctx);
    b.speed = -v;
  }
}

/** 带碰撞的位移：只和墙、掩体、完好的立柱、关着的闸门碰撞（残骸与矮墙挡不住 6 米高的钻机） */
function moveBoss(e, mx, mz, ctx) {
  return moveCircle(e, e.radius, e.height, ctx.bossColliders, mx, mz, BOSS_MOVE_OPTIONS);
}
const BOSS_MOVE_OPTIONS = { moveSubstep: 0.25, collisionIterations: 4 };

// ── 选招 ──

/** 轮换招式表（召唤不在轮换里：它有自己的 20 秒计时） */
const ROTATION = ['barrage', 'charge', 'slam', 'eruption', 'beam'];

function pickMove(e, b, ctx) {
  const p = ctx.player;
  const dist = Math.hypot(p.x - e.x, p.z - e.z);
  // 截图 / 测试可以指定第一招（BOSS_MOVES 里的 id）；只生效一次
  if (b.forceMove) {
    const forced = b.forceMove;
    b.forceMove = null;
    if (BOSS_MOVES[forced] && BOSS_MOVES[forced].available(b)) return forced;
  }
  const candidates = [];
  let total = 0;
  for (let i = 0; i < ROTATION.length; i++) {
    const id = ROTATION[i];
    const move = BOSS_MOVES[id];
    if (id === b.lastMoveId) continue; // 同一招不连续出现两次
    if (!move.available(b)) continue;
    if (!move.canUse(e, b, ctx, dist)) continue;
    candidates.push(id);
    total += move.weight;
  }
  if (candidates.length === 0) {
    // 兜底：除了「刚用过的那一招」之外一招都用不了（玩家贴在脸上、上一招又恰好是震地，
    // 退又退不动 —— 例如被顶在墙角）。这时不能让 Boss 永远站着不动：允许再出一次上一招。
    const id = b.lastMoveId;
    if (id && BOSS_MOVES[id] && BOSS_MOVES[id].available(b) && BOSS_MOVES[id].canUse(e, b, ctx, dist)) {
      return id;
    }
    return null;
  }
  let roll = ctx.rng.next() * total;
  for (let i = 0; i < candidates.length; i++) {
    roll -= BOSS_MOVES[candidates[i]].weight;
    if (roll <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

function beginMove(e, b, ctx, id) {
  const move = BOSS_MOVES[id];
  const cfg = B.moves[id];
  b.moveId = id;
  b.moveTime = 0;
  b.windupTotal = cfg.windup;
  b.windupLeft = cfg.windup;
  b.m = {};
  b.telegraph = null;
  move.begin(e, b, ctx);
  b.lastMoveId = id;
  b.stats.moves[id] = (b.stats.moves[id] || 0) + 1;
  setMode(b, 'windup');
  ctx.events.push(EVENT.BOSS_MOVE_WINDUP, {
    moveId: id,
    x: e.x,
    z: e.z,
    yaw: b.yaw,
    duration: cfg.windup,
    shape: b.telegraph ? { ...b.telegraph } : null,
  });
}

function stepWindup(e, b, ctx, h) {
  const move = BOSS_MOVES[b.moveId];
  b.moveTime += h;
  b.windupLeft -= h;
  if (move.tick) move.tick(e, b, ctx, h);
  if (b.telegraph) b.telegraph.progress = clamp01(1 - b.windupLeft / b.windupTotal);
  if (b.windupLeft > 1e-9) return;

  b.telegraph = null;
  ctx.events.push(EVENT.BOSS_MOVE_START, { moveId: b.moveId, x: e.x, z: e.z, yaw: b.yaw });
  const done = move.start(e, b, ctx) === true;
  if (done) finishMove(e, b, ctx);
  else setMode(b, 'active');
}

function stepActive(e, b, ctx, h) {
  const move = BOSS_MOVES[b.moveId];
  b.moveTime += h;
  if (move.tick) move.tick(e, b, ctx, h);
  const done = move.active(e, b, ctx, h);
  // 'stunned'：招式自己撞晕了（冲撞撞柱 / 撞墙），状态已经由 stun() 接管
  if (done === true) finishMove(e, b, ctx);
}

function finishMove(e, b, ctx) {
  const id = b.moveId;
  const move = BOSS_MOVES[id];
  if (move.end) move.end(e, b, ctx);
  ctx.events.push(EVENT.BOSS_MOVE_END, { moveId: id, x: e.x, z: e.z });
  b.telegraph = null;
  b.moveId = null;
  b.m = {};
  b.recoverLeft = B.moves[id].recover * (ctx.difficulty?.bossInterval ?? 1);
  setMode(b, 'recover');
}

function stepRecover(e, b, ctx, h) {
  b.recoverLeft -= h;
  if (b.recoverLeft > 1e-9) return;
  setMode(b, 'idle');
  const range = B.gap[b.phase];
  b.gapLeft = ctx.rng.range(range[0], range[1]) * (ctx.difficulty?.bossInterval ?? 1);
}

// ── 眩晕 ──

function stun(e, b, ctx, duration, cause) {
  if (b.moveId) ctx.events.push(EVENT.BOSS_MOVE_END, { moveId: b.moveId, x: e.x, z: e.z });
  b.telegraph = null;
  b.moveId = null;
  b.m = {};
  b.stunLeft = duration;
  b.stunCause = cause;
  setMode(b, 'stunned');
  ctx.events.push(EVENT.BOSS_STUN, { x: e.x, z: e.z, duration, cause });
}

function stepStunned(e, b, ctx, h) {
  b.stunLeft -= h;
  if (b.stunLeft > 1e-9) return;
  ctx.events.push(EVENT.BOSS_STUN_END, {});
  b.stunCause = null;
  setMode(b, 'idle');
  const range = B.gap[b.phase];
  b.gapLeft = ctx.rng.range(range[0], range[1]) * (ctx.difficulty?.bossInterval ?? 1);
}

// ── 转阶段 ──

function startShift(e, b, ctx, nextPhase) {
  clearBossOwned(b, ctx);
  b.moveId = null;
  b.invulnerable = true;
  beginCinematic(b, ctx);
  b.shift = { next: nextPhase, realLeft: B.phaseShiftTime, roared: false };
  setMode(b, 'shift');
  ctx.events.push(EVENT.BOSS_PHASE_SHIFT, {
    phase: nextPhase,
    x: e.x,
    z: e.z,
    duration: B.phaseShiftTime,
  });
}

function stepShift(e, b, ctx, h) {
  const s = b.shift;
  const S = B.phaseShiftSlowmo;
  // 主循环把帧时间乘了 timeScale，所以这里用 h / timeScale 还原出真实时间
  s.realLeft -= h / ctx.timeScale;
  const elapsed = B.phaseShiftTime - s.realLeft;
  ctx.setTimeScale(elapsed < S.realTime ? S.scale : 1);
  if (!s.roared && elapsed >= S.realTime + 0.5) {
    s.roared = true;
    ctx.events.push(EVENT.BOSS_ROAR, { x: e.x, z: e.z, strength: 1 });
  }
  if (s.realLeft > 1e-9) return;

  ctx.setTimeScale(1);
  b.phase = s.next;
  b.invulnerable = false;
  b.shift = null;
  endCinematic(b, ctx);
  if (b.phase === 2) b.summonLeft = B.moves.summon.interval * (ctx.difficulty?.bossInterval ?? 1);
  setMode(b, 'idle');
  const range = B.gap[b.phase];
  b.gapLeft = ctx.rng.range(range[0], range[1]) * (ctx.difficulty?.bossInterval ?? 1);
  ctx.events.push(EVENT.BOSS_PHASE_SHIFT_END, { phase: b.phase });
}

// ── 击败 ──

function startDefeat(e, b, ctx) {
  e.alive = false;
  e.dead = true;
  e.deadTime = 0;
  clearBossOwned(b, ctx);
  b.moveId = null;
  b.invulnerable = true;
  beginCinematic(b, ctx);
  const D = B.defeat;
  b.defeat = {
    stage: 'small',
    realLeft: D.smallExplosionTime + D.slowmoRealTime,
    nextBlast: 0.2,
    orbit: yawTo(e.x, e.z, ctx.player.x, ctx.player.z),
  };
  setMode(b, 'dying');
  ctx.events.push(EVENT.BOSS_DEFEAT, {
    x: e.x,
    z: e.z,
    duration: D.smallExplosionTime,
  });
}

function stepDying(e, b, ctx, h) {
  const D = B.defeat;
  const d = b.defeat;
  d.realLeft -= h / ctx.timeScale;
  const elapsed = D.smallExplosionTime + D.slowmoRealTime - d.realLeft;

  if (d.stage === 'small') {
    // 连续小爆炸：每 0.22 秒在机身上随机一处
    d.nextBlast -= h;
    if (d.nextBlast <= 0) {
      d.nextBlast += 0.22;
      const a = ctx.rng.range(0, Math.PI * 2);
      const r = ctx.rng.range(0.4, 2.6);
      ctx.events.push(EVENT.BOSS_DEFEAT_BLAST, {
        x: e.x + Math.sin(a) * r,
        y: ctx.rng.range(1.2, B.height - 0.6),
        z: e.z + Math.cos(a) * r,
      });
    }
    if (elapsed < D.smallExplosionTime) return;

    d.stage = 'big';
    ctx.setTimeScale(D.slowmoScale);
    ctx.killMinions();
    ctx.events.push(EVENT.BOSS_DEFEAT_BLAST_BIG, {
      x: e.x,
      z: e.z,
      slowmoScale: D.slowmoScale,
      slowmoRealTime: D.slowmoRealTime,
    });
    return;
  }

  // 大爆炸之后：时间放慢，Boss 下沉
  const slowSim = D.slowmoRealTime * D.slowmoScale;
  b.sink = clamp01((elapsed - D.smallExplosionTime) / slowSim);
  if (d.realLeft > 1e-9) return;

  ctx.setTimeScale(1);
  b.sink = 1;
  b.invulnerable = false;
  endCinematic(b, ctx);
  b.defeat = null;
  setMode(b, 'dead');
  ctx.events.push(EVENT.BOSS_DEFEAT_END, { x: e.x, z: e.z });
}

// ───────────────────────── 熔流预警圈 / 灼烧区 ─────────────────────────

function stepHazards(e, b, ctx, h) {
  const list = b.hazards;
  if (list.length === 0) return;
  const p = ctx.player;
  const cfg = B.moves.eruption;
  for (let i = list.length - 1; i >= 0; i--) {
    const hz = list[i];
    // 刚标出来的圈在标出的这一步不计时：预警时长从「玩家看到圈」的那一帧起算满 1 秒
    if (hz.fresh) {
      hz.fresh = false;
      continue;
    }
    hz.age += h;
    if (hz.kind === 'warn') {
      hz.progress = clamp01(hz.age / hz.warn);
      if (hz.age < hz.warn) continue;
      // 到时间：喷出熔柱，圈内玩家受伤
      const inside = Math.hypot(p.x - hz.x, p.z - hz.z) <= hz.radius + PLAYER_R;
      const hit = inside && damagePlayer(p, cfg.damage * (ctx.difficulty?.damage ?? 1), hz.x, hz.z, 'bossEruption', ctx.events);
      ctx.events.push(EVENT.BOSS_ERUPTION, {
        hazardId: hz.id,
        x: hz.x,
        z: hz.z,
        radius: hz.radius,
        damage: cfg.damage,
        hit,
      });
      if (hit) b.stats.damageDealt += cfg.damage * (ctx.difficulty?.damage ?? 1);
      // 之后是 4 秒的灼烧区
      hz.kind = 'burn';
      hz.left = cfg.burnTime;
      hz.acc = 0;
      hz.progress = 1;
      continue;
    }
    // burn
    hz.left -= h;
    if (hz.left <= 0) {
      list.splice(i, 1);
      continue;
    }
    if (p.dead || Math.hypot(p.x - hz.x, p.z - hz.z) > hz.radius + PLAYER_R) {
      hz.acc = 0;
      continue;
    }
    hz.acc += h;
    while (hz.acc >= cfg.burnTick - 1e-9) {
      hz.acc -= cfg.burnTick;
      const amount = cfg.burnDps * cfg.burnTick;
      if (damagePlayer(p, amount * (ctx.difficulty?.damage ?? 1), hz.x, hz.z, 'bossBurn', ctx.events)) {
        b.stats.damageDealt += amount * (ctx.difficulty?.damage ?? 1);
        ctx.events.push(EVENT.BOSS_BURN, {
          hazardId: hz.id,
          x: hz.x,
          z: hz.z,
          amount,
          shieldLeft: p.shield,
          hpLeft: p.hp,
        });
      }
    }
  }
}

/** 这个点能不能放预警圈：不在墙里、在 C 区场地内 */
function spotOk(x, z, ctx) {
  const zoneC = ctx.level.zones && ctx.level.zones.C;
  if (zoneC) {
    const r = (zoneC.radius || 20) - 1.5;
    if (Math.hypot(x - zoneC.cx, z - zoneC.cz) > r) return false;
  }
  return !circleHitsAny(x, z, 0.6, PLAYER_H, ctx.colliders);
}

// ───────────────────────── 招式表 ─────────────────────────

/**
 * 扇形弹幕：前摇 0.7 秒（两门炮发光 + 地面扇形预警），向正前方 80 度扇形内
 * 发射 3 排（第三阶段 5 排）、每排 7 颗能量弹，排间隔 0.35 秒。
 * 奇数排错开半格：相邻两排的弹丸不重合，弹丸之间留有可以穿过的缝。
 */
const barrage = {
  id: 'barrage',
  weight: 3,
  available: () => true,
  canUse: (e, b, ctx, dist) => dist >= 6.5 && dist <= 23,
  begin(e, b) {
    const cfg = B.moves.barrage;
    b.telegraph = {
      type: 'fan',
      x: e.x,
      z: e.z,
      yaw: b.yaw,
      arcDeg: cfg.arcDeg,
      inner: B.bolt.dangerInner,
      outer: B.bolt.dangerOuter,
      progress: 0,
    };
  },
  start(e, b) {
    const cfg = B.moves.barrage;
    b.m = {
      rowsLeft: b.phase >= 3 ? cfg.rowsPhase3 : cfg.rows,
      rows: b.phase >= 3 ? cfg.rowsPhase3 : cfg.rows,
      rowIndex: 0,
      rowTimer: 0,
      tail: 0.15,
    };
  },
  active(e, b, ctx, h) {
    const cfg = B.moves.barrage;
    const m = b.m;
    m.rowTimer -= h;
    if (m.rowsLeft > 0 && m.rowTimer <= 1e-9) {
      fireBarrageRow(e, b, ctx, m.rowIndex, m.rows);
      m.rowIndex += 1;
      m.rowsLeft -= 1;
      m.rowTimer += cfg.rowInterval;
    }
    if (m.rowsLeft > 0) return false;
    m.tail -= h;
    return m.tail <= 0;
  },
};

function fireBarrageRow(e, b, ctx, rowIndex, rows) {
  const cfg = B.moves.barrage;
  const spec = B.bolt;
  const n = cfg.perRow;
  const arc = cfg.arcDeg * DEG;
  const step = arc / (n - 1);
  // 奇数排整体错开半格
  const shift = rowIndex % 2 === 1 ? step / 2 : 0;
  const fx = -Math.sin(b.yaw);
  const fz = -Math.cos(b.yaw);
  const rx = Math.cos(b.yaw);
  const rz = -Math.sin(b.yaw);
  // 弹道略微向下：瞄着 aimDistance 米外、离地 aimHeight 的点
  const dy = (spec.aimHeight - spec.muzzleHeight) / spec.aimDistance;
  const inv = 1 / Math.hypot(1, dy);

  for (let i = 0; i < n; i++) {
    const a = -arc / 2 + step * i + shift;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const dirX = (fx * ca + rx * sa) * inv;
    const dirZ = (fz * ca + rz * sa) * inv;
    // 左右两门炮交替出弹
    const sideSign = i % 2 === 0 ? -1 : 1;
    const bolt = createBolt(
      ctx.nextBoltId(),
      e.x + fx * spec.muzzleForward + rx * spec.muzzleSide * sideSign,
      spec.muzzleHeight,
      e.z + fz * spec.muzzleForward + rz * spec.muzzleSide * sideSign,
      dirX,
      dy * inv,
      dirZ,
      { speed: cfg.speed, radius: spec.radius, damage: cfg.damage * (ctx.difficulty?.damage ?? 1), life: spec.life, owner: 'boss' },
    );
    ctx.bolts.push(bolt);
  }
  ctx.events.push(EVENT.BOSS_BARRAGE_ROW, {
    row: rowIndex + 1,
    rows,
    count: n,
    x: e.x,
    z: e.z,
    yaw: b.yaw,
    arcDeg: cfg.arcDeg,
  });
}

/**
 * 钻头冲撞：前摇 1.1 秒（钻头加速 + 地面 5 米宽直线预警带），沿预警带冲出 26 米、速度 22。
 * 命中伤害 40 并击退；撞上柱子 → 柱子被撞毁、Boss 眩晕 3 秒（期间受伤 ×1.5）；
 * 撞墙 → 眩晕 1 秒。
 */
const charge = {
  id: 'charge',
  weight: 3,
  available: () => true,
  canUse(e, b, ctx, dist) {
    const cfg = B.moves.charge;
    if (dist < 5) return false; // 贴身时不冲撞
    // 预警带必须真的压在玩家身上：玩家在带内（左右偏 1.8 米以内）、带长够得着
    const fx = -Math.sin(b.yaw);
    const fz = -Math.cos(b.yaw);
    const dx = ctx.player.x - e.x;
    const dz = ctx.player.z - e.z;
    const along = dx * fx + dz * fz;
    const lateral = Math.abs(dx * -fz + dz * fx);
    return along > 0 && along <= cfg.distance && lateral <= 1.8;
  },
  begin(e, b, ctx) {
    const cfg = B.moves.charge;
    const dirX = -Math.sin(b.yaw);
    const dirZ = -Math.cos(b.yaw);
    const reach = laneReach(e, dirX, dirZ, ctx);
    b.m = { dirX, dirZ, startX: e.x, startZ: e.z, traveled: 0, reach, hitPlayer: false };
    b.telegraph = {
      type: 'lane',
      x: e.x,
      z: e.z,
      dirX,
      dirZ,
      length: reach,
      width: cfg.laneWidth,
      progress: 0,
    };
  },
  start() {},
  active(e, b, ctx, h) {
    const cfg = B.moves.charge;
    const m = b.m;
    let remaining = cfg.speed * h;

    while (remaining > 1e-6) {
      const step = Math.min(remaining, 0.2);
      remaining -= step;
      e.x += m.dirX * step;
      e.z += m.dirZ * step;
      m.traveled += step;
      b.speed = cfg.speed;

      // 柱子：按预警带的宽度判定（预警带盖到柱子才算撞上）
      const pillar = pillarInLane(e, b, ctx);
      if (pillar) {
        m.traveled = Math.max(0, pillar.along - pillar.r - e.radius);
        ctx.destroyPillar(pillar.id, m.dirX, m.dirZ);
        ctx.events.push(EVENT.BOSS_PILLAR_HIT, {
          pillarId: pillar.id,
          x: pillar.x,
          z: pillar.z,
          dirX: m.dirX,
          dirZ: m.dirZ,
          stun: B.pillarStun,
        });
        chargeHitPlayer(e, b, ctx);
        stun(e, b, ctx, B.pillarStun, 'pillar');
        return 'stunned';
      }

      // 墙：身体碰到就停
      if (circleHitsAny(e.x, e.z, e.radius, e.height, ctx.bossColliders)) {
        e.x -= m.dirX * step;
        e.z -= m.dirZ * step;
        m.traveled -= step;
        chargeHitPlayer(e, b, ctx);
        ctx.events.push(EVENT.BOSS_WALL_HIT, {
          x: e.x,
          z: e.z,
          dirX: m.dirX,
          dirZ: m.dirZ,
          stun: B.wallStun,
        });
        stun(e, b, ctx, B.wallStun, 'wall');
        return 'stunned';
      }

      if (m.traveled >= cfg.distance) break;
    }

    chargeHitPlayer(e, b, ctx);
    return m.traveled >= cfg.distance;
  },
};

/** 预警带从 Boss 出发能伸多远：到第一处墙（沿中线）或第一根被带子盖住的柱子为止 */
function laneReach(e, dirX, dirZ, ctx) {
  const cfg = B.moves.charge;
  const max = cfg.distance + e.radius;
  _o.x = e.x;
  _o.y = 1;
  _o.z = e.z;
  _d.x = dirX;
  _d.y = 0;
  _d.z = dirZ;
  const wall = raycast(_o, _d, ctx.bossColliders, 0);
  let reach = Math.min(max, wall);
  const pillars = ctx.intactPillars();
  for (let i = 0; i < pillars.length; i++) {
    const p = pillars[i];
    const rx = p.x - e.x;
    const rz = p.z - e.z;
    const along = rx * dirX + rz * dirZ;
    const lateral = Math.abs(rx * -dirZ + rz * dirX);
    if (lateral > cfg.laneWidth / 2 + p.r || along < 0) continue;
    const stop = along - p.r;
    if (stop < reach) reach = stop;
  }
  return Math.max(reach, 0);
}

const _o = { x: 0, y: 0, z: 0 };
const _d = { x: 0, y: 0, z: 0 };

/** 冲撞途中：当前已经扫过的预警带里有没有盖住完好的柱子 */
function pillarInLane(e, b, ctx) {
  const cfg = B.moves.charge;
  const m = b.m;
  const pillars = ctx.intactPillars();
  for (let i = 0; i < pillars.length; i++) {
    const p = pillars[i];
    const rx = p.x - m.startX;
    const rz = p.z - m.startZ;
    const along = rx * m.dirX + rz * m.dirZ;
    const lateral = Math.abs(rx * -m.dirZ + rz * m.dirX);
    if (lateral > cfg.laneWidth / 2 + p.r) continue;
    if (along < 0) continue; // 机身背后的柱子不在预警带里（laneReach 也是这么算的）
    if (along - p.r > m.traveled + e.radius) continue; // 还没到
    return { id: p.id, x: p.x, z: p.z, r: p.r, along };
  }
  return null;
}

/** 冲撞命中玩家：预警带扫过的部分与玩家圆柱相交就算命中（一次冲撞只结算一次） */
function chargeHitPlayer(e, b, ctx) {
  const cfg = B.moves.charge;
  const m = b.m;
  if (m.hitPlayer) return;
  const p = ctx.player;
  if (p.dead) return;
  const rx = p.x - m.startX;
  const rz = p.z - m.startZ;
  const along = rx * m.dirX + rz * m.dirZ;
  const lateral = Math.abs(rx * -m.dirZ + rz * m.dirX);
  const front = Math.min(m.traveled + e.radius, m.reach);
  if (along < -PLAYER_R || along > front + PLAYER_R) return;
  if (lateral > cfg.laneWidth / 2 + PLAYER_R) return;
  m.hitPlayer = true;
  const hit = damagePlayer(p, cfg.damage * (ctx.difficulty?.damage ?? 1), e.x, e.z, 'bossCharge', ctx.events);
  if (hit) {
    b.stats.damageDealt += cfg.damage * (ctx.difficulty?.damage ?? 1);
    ctx.knockbackPlayer(m.dirX, m.dirZ, cfg.knockbackDistance, cfg.knockbackTime);
  }
  ctx.events.push(EVENT.BOSS_CHARGE_HIT, {
    x: p.x,
    z: p.z,
    dirX: m.dirX,
    dirZ: m.dirZ,
    damage: cfg.damage,
    blocked: !hit,
  });
}

/**
 * 震地：玩家在 7 米内才用；前摇 0.8 秒（抬起身体 + 半径 8 米的圆形预警），
 * 砸下时圈内伤害 30，闪避的无敌可以躲过。
 */
const slam = {
  id: 'slam',
  weight: 2.5,
  available: () => true,
  canUse: (e, b, ctx, dist) => dist <= B.slamRange,
  begin(e, b) {
    const cfg = B.moves.slam;
    b.telegraph = { type: 'circle', x: e.x, z: e.z, radius: cfg.radius, progress: 0 };
  },
  start(e, b, ctx) {
    const cfg = B.moves.slam;
    const p = ctx.player;
    const inside = Math.hypot(p.x - e.x, p.z - e.z) <= cfg.radius + PLAYER_R;
    const hit = inside && damagePlayer(p, cfg.damage * (ctx.difficulty?.damage ?? 1), e.x, e.z, 'bossSlam', ctx.events);
    if (hit) b.stats.damageDealt += cfg.damage * (ctx.difficulty?.damage ?? 1);
    ctx.events.push(EVENT.BOSS_SLAM, {
      x: e.x,
      z: e.z,
      radius: cfg.radius,
      damage: cfg.damage,
      hit,
    });
    return true;
  },
};

/**
 * 熔流喷发（第二阶段起）：在玩家脚下及周围随机位置依次标出 5 个半径 2.5 米的橙色预警圈，
 * 每个预警 1 秒，相邻两个间隔 0.4 秒；到时间喷出熔柱（伤害 28）并留下 4 秒的灼烧区（每秒 15）。
 */
const eruption = {
  id: 'eruption',
  weight: 3,
  available: (b) => b.phase >= 2,
  canUse: () => true,
  begin(e, b, ctx) {
    b.m = { marked: 0, nextMark: 0 };
    markEruption(e, b, ctx);
    b.m.nextMark = B.moves.eruption.interval;
  },
  tick(e, b, ctx, h) {
    const cfg = B.moves.eruption;
    const m = b.m;
    m.nextMark -= h;
    while (m.marked < cfg.count && m.nextMark <= 1e-9) {
      markEruption(e, b, ctx);
      m.nextMark += cfg.interval;
    }
  },
  start() {},
  active(e, b) {
    if (b.m.marked < B.moves.eruption.count) return false;
    for (let i = 0; i < b.hazards.length; i++) {
      if (b.hazards[i].kind === 'warn') return false;
    }
    return true;
  },
};

function markEruption(e, b, ctx) {
  const cfg = B.moves.eruption;
  const m = b.m;
  const p = ctx.player;
  let x = p.x;
  let z = p.z;
  if (m.marked > 0) {
    // 其余的圈在玩家周围随机（不出场地、不压在墙上）
    for (let tries = 0; tries < 8; tries++) {
      const a = ctx.rng.range(0, Math.PI * 2);
      const d = ctx.rng.range(cfg.radius * 0.9, cfg.spread);
      const cx = p.x + Math.sin(a) * d;
      const cz = p.z + Math.cos(a) * d;
      if (spotOk(cx, cz, ctx)) {
        x = cx;
        z = cz;
        break;
      }
    }
  }
  const id = b.hazardSeq++;
  b.hazards.push({ id, kind: 'warn', x, z, radius: cfg.radius, warn: cfg.warnTime, age: 0, progress: 0, fresh: true });
  ctx.events.push(EVENT.BOSS_ERUPTION_WARN, {
    hazardId: id,
    x,
    z,
    radius: cfg.radius,
    delay: cfg.warnTime,
  });
  m.marked += 1;
}

/**
 * 召唤（仅第二阶段）：从场地边缘的出生点召来 工蜂 ×4 + 滚雷 ×2。
 * 前摇 0.8 秒（出生点出现红色预警圈）；场上小怪超过 8 个时这一轮跳过（由 stepIdle 处理）。
 */
const summon = {
  id: 'summon',
  weight: 0,
  available: (b) => b.phase === 2,
  canUse: () => true,
  begin(e, b, ctx) {
    const cfg = B.moves.summon;
    const all = (ctx.level.spawns.C && ctx.level.spawns.C.enemies) || [];
    // 洗牌后取前 6 个没被堵住的出生点
    const pool = all.slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = ctx.rng.int(0, i);
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    const need = cfg.drones + cfg.rollers;
    const points = [];
    for (let i = 0; i < pool.length && points.length < need; i++) {
      const pt = pool[i];
      if (circleHitsAny(pt.x, pt.z, 0.8, PLAYER_H, ctx.colliders)) continue;
      points.push({ x: pt.x, z: pt.z });
    }
    b.m = { points };
    b.telegraph = { type: 'points', points, radius: 1.3, progress: 0 };
  },
  start(e, b, ctx) {
    const cfg = B.moves.summon;
    const points = b.m.points;
    let drones = 0;
    let rollers = 0;
    for (let i = 0; i < points.length; i++) {
      const kind = i < cfg.drones ? 'drone' : 'roller';
      if (kind === 'drone') drones += 1;
      else rollers += 1;
      ctx.spawnEnemy(kind, points[i].x, points[i].z);
    }
    ctx.events.push(EVENT.BOSS_SUMMON, {
      x: e.x,
      z: e.z,
      points: points.map((pt) => ({ x: pt.x, z: pt.z })),
      drones,
      rollers,
      skipped: false,
    });
    return true;
  },
};

/**
 * 回旋光束（仅第三阶段）：前摇 1.2 秒（身体中段亮起 + 地面两条相对的红色直线），
 * 然后两道贯穿全场的相对光束绕 Boss 旋转 300 度（每秒 55 度，顺逆时针随机）。
 * 光束离地 1 米，碰到持续受伤（每秒 45，按 0.1 秒结算）；会被尚存的柱子挡住。
 */
const beam = {
  id: 'beam',
  weight: 3,
  available: (b) => b.phase >= 3,
  canUse: () => true,
  begin(e, b, ctx) {
    const dir = ctx.rng.chance(0.5) ? 1 : -1;
    // 初始方向：机身朝向（正对玩家），玩家必须先离开这条线
    b.m = { angle: b.yaw, dir, swept: 0 };
    b.telegraph = {
      type: 'lines',
      x: e.x,
      z: e.z,
      angle: b.yaw,
      dir,
      length: BEAM_MAX,
      progress: 0,
    };
  },
  start(e, b, ctx) {
    const cfg = B.moves.beam;
    const m = b.m;
    b.beam = {
      angle: m.angle,
      dir: m.dir,
      swept: 0,
      lenA: 0,
      lenB: 0,
      /** 光束末端挡在哪个碰撞体上（表现层画火花用） */
      blockA: null,
      blockB: null,
      /** 玩家已经连续被光束照到多久（满 0.1 秒结算一次） */
      contact: 0,
      touched: false,
    };
    updateBeamLengths(e, b, ctx);
    ctx.events.push(EVENT.BOSS_BEAM_START, {
      x: e.x,
      z: e.z,
      angle: m.angle,
      dir: m.dir,
      sweepDeg: cfg.sweepDeg,
      duration: cfg.sweepDeg / cfg.angularSpeedDeg,
    });
  },
  active(e, b, ctx, h) {
    const cfg = B.moves.beam;
    const bm = b.beam;
    const w = cfg.angularSpeedDeg * DEG * h;
    bm.angle = wrapAngle(bm.angle + bm.dir * w);
    bm.swept += w;
    updateBeamLengths(e, b, ctx);
    beamTouchPlayer(e, b, ctx, h);
    return bm.swept >= cfg.sweepDeg * DEG - 1e-9;
  },
  end(e, b, ctx) {
    b.beam = null;
    ctx.events.push(EVENT.BOSS_BEAM_END, {});
  },
};

/** 两道光束各自的长度：从机身轴线沿方向打一条射线，被墙 / 完好的柱子挡住 */
function updateBeamLengths(e, b, ctx) {
  const cfg = B.moves.beam;
  const bm = b.beam;
  for (let i = 0; i < 2; i++) {
    const a = i === 0 ? bm.angle : wrapAngle(bm.angle + Math.PI);
    _o.x = e.x;
    _o.y = cfg.height;
    _o.z = e.z;
    _d.x = -Math.sin(a);
    _d.y = 0;
    _d.z = -Math.cos(a);
    const t = raycast(_o, _d, ctx.bossColliders, 0);
    const len = Math.min(t, BEAM_MAX);
    const key = i === 0 ? 'blockA' : 'blockB';
    const prev = bm[key];
    if (t < BEAM_MAX) {
      const hit = findColliderAt(ctx.bossColliders, _o, _d, t);
      if (hit && hit.kind === 'pillar' && hit.id !== prev) {
        ctx.events.push(EVENT.BOSS_BEAM_PILLAR, {
          pillarId: hit.id,
          x: e.x + _d.x * t,
          z: e.z + _d.z * t,
        });
      }
      bm[key] = hit ? hit.id : null;
    } else {
      bm[key] = null;
    }
    if (i === 0) bm.lenA = len;
    else bm.lenB = len;
  }
}

/** 找出射线在 t 处撞上的是哪个碰撞体（只用于判断是不是柱子） */
function findColliderAt(colliders, origin, dir, t) {
  let best = null;
  let bestT = t + 0.05;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const cx = c.type === 'box' ? (c.minX + c.maxX) / 2 : c.x;
    const cz = c.type === 'box' ? (c.minZ + c.maxZ) / 2 : c.z;
    const rx = cx - origin.x;
    const rz = cz - origin.z;
    const along = rx * dir.x + rz * dir.z;
    if (along < 0) continue;
    const lateral = Math.abs(rx * -dir.z + rz * dir.x);
    const r = c.type === 'box' ? Math.hypot(c.maxX - c.minX, c.maxZ - c.minZ) / 2 : c.r;
    if (lateral > r + 0.01) continue;
    const surface = along - (c.type === 'box' ? Math.min(c.maxX - c.minX, c.maxZ - c.minZ) / 2 : c.r);
    if (surface < bestT) {
      bestT = surface;
      best = c;
    }
  }
  return best;
}

/** 光束照到玩家：按 0.1 秒结算一次；闪避无敌期间不计时 */
function beamTouchPlayer(e, b, ctx, h) {
  const cfg = B.moves.beam;
  const bm = b.beam;
  const p = ctx.player;
  if (p.dead) return;
  const dx = p.x - e.x;
  const dz = p.z - e.z;
  let touching = false;
  for (let i = 0; i < 2; i++) {
    const a = i === 0 ? bm.angle : wrapAngle(bm.angle + Math.PI);
    const ax = -Math.sin(a);
    const az = -Math.cos(a);
    const along = dx * ax + dz * az;
    const lateral = Math.abs(dx * -az + dz * ax);
    const len = i === 0 ? bm.lenA : bm.lenB;
    if (along >= cfg.startOffset && along <= len + PLAYER_R && lateral <= cfg.halfWidth + PLAYER_R) {
      touching = true;
      break;
    }
  }
  if (!touching || p.invulnerable) {
    bm.contact = 0;
    bm.touched = touching;
    return;
  }
  bm.touched = true;
  bm.contact += h;
  // 减一个极小量：6 个 1/60 秒累加起来是 0.09999999999999999，不减会晚一步才结算
  while (bm.contact >= cfg.tick - 1e-9) {
    bm.contact -= cfg.tick;
    const amount = cfg.dps * cfg.tick;
    if (damagePlayer(p, amount * (ctx.difficulty?.damage ?? 1), e.x, e.z, 'bossBeam', ctx.events)) b.stats.damageDealt += amount * (ctx.difficulty?.damage ?? 1);
  }
}

/** 招式表：轮换招式 + 召唤。测试遍历这张表断言前摇时长。 */
export const BOSS_MOVES = Object.freeze({
  barrage,
  charge,
  slam,
  eruption,
  summon,
  beam,
});

// ───────────────────────── 玩家与机身 ─────────────────────────

/** 把玩家从机身里推出来（带碰撞；闪避无敌时可以直接穿过去） */
function pushPlayerOut(e, b, ctx) {
  const p = ctx.player;
  if (p.dead || p.invulnerable || b.rise < 0.5 || b.sink > 0.2) return;
  const dx = p.x - e.x;
  const dz = p.z - e.z;
  const min = e.radius + PLAYER_R;
  const d2 = dx * dx + dz * dz;
  if (d2 >= min * min) return;
  const d = Math.sqrt(d2);
  let nx = Math.cos(b.yaw);
  let nz = -Math.sin(b.yaw);
  if (d > 1e-6) {
    nx = dx / d;
    nz = dz / d;
  }
  const push = min - d;
  moveCircle(p, PLAYER_R, PLAYER_H, ctx.colliders, nx * push, nz * push, CONFIG.player);
}

// ───────────────────────── 演出镜头 ─────────────────────────

const _cine = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, fov: 0, weight: 0 };

/**
 * 演出镜头（登场仰拍推近 / 击败环绕）。
 * 返回一个权重与一组机位：权重 > 0 时，game.js 把玩家相机按权重混合过去。
 *
 * @param {object} e Boss 实体
 * @param {object} player 玩家
 * @param {object} [out] 结果写入这里
 * @returns {{x:number,y:number,z:number,tx:number,ty:number,tz:number,fov:number,weight:number}}
 */
export function bossCinematicCamera(e, player, out = _cine) {
  const b = e.boss;
  out.weight = 0;

  if (b.mode === 'intro') {
    const IC = B.introCamera;
    const t = b.modeTime / B.introTime;
    if (t < IC.holdFrom || t > 1) return out;
    const push = smooth((t - IC.holdFrom) / (IC.holdTo - IC.holdFrom));
    const dist = IC.distance + (IC.pushTo - IC.distance) * push;
    // 机位在「Boss → 玩家」方向上，再绕 Boss 偏开 orbitDeg：主角落在画面一侧，不挡住 Boss 的正面
    let dx = player.x - e.x;
    let dz = player.z - e.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    const a = IC.orbitDeg * DEG;
    const cx = dx * Math.cos(a) - dz * Math.sin(a);
    const cz = dx * Math.sin(a) + dz * Math.cos(a);
    out.x = e.x + cx * dist;
    out.y = IC.height;
    out.z = e.z + cz * dist;
    out.tx = e.x;
    out.ty = IC.lookHeight;
    out.tz = e.z;
    out.fov = IC.fovDeg;
    // 切入是硬切；holdTo 之后平滑还给玩家
    out.weight = t <= IC.holdTo ? 1 : 1 - smooth((t - IC.holdTo) / (1 - IC.holdTo));
    return out;
  }

  if (b.mode === 'dying' && b.defeat && b.defeat.stage === 'big') {
    const D = B.defeat;
    // 只算「进入大爆炸之后」经过的时间：前面那段是连续小爆炸，镜头不环绕
    const elapsed = D.smallExplosionTime + D.slowmoRealTime - b.defeat.realLeft;
    const k = clamp01((elapsed - D.smallExplosionTime) / D.slowmoRealTime);
    // 环绕：从玩家所在的一侧开始，绕着 Boss 慢慢转
    // （方向用逻辑层的朝向约定：yaw = 0 朝 -Z，所以世界方向是 (-sin, -cos)）
    const a = b.defeat.orbit + k * 0.9;
    const radius = 13;
    out.x = e.x - Math.sin(a) * radius;
    out.y = 3.4;
    out.z = e.z - Math.cos(a) * radius;
    out.tx = e.x;
    out.ty = 3.0 - b.sink * 2.2;
    out.tz = e.z;
    out.fov = 52;
    out.weight = k < 0.85 ? 1 : 1 - smooth((k - 0.85) / 0.15);
    return out;
  }

  return out;
}

// ───────────────────────── 快照 ─────────────────────────

/** 给表现层的只读快照 */
export function snapshotBoss(e) {
  const b = e.boss;
  return {
    phase: b.phase,
    nextPhase: b.shift?.next,
    mode: b.mode,
    modeTime: b.modeTime,
    moveId: b.moveId,
    moveTime: b.moveTime,
    windupLeft: b.windupLeft,
    windupTotal: b.windupTotal,
    recoverLeft: b.recoverLeft,
    gapLeft: b.gapLeft,
    lastMoveId: b.lastMoveId,
    stunLeft: b.stunLeft,
    stunCause: b.stunCause,
    invulnerable: b.invulnerable,
    cinematic: b.cinematic,
    rise: b.rise,
    prevRise: b.prevRise,
    sink: b.sink,
    yaw: b.yaw,
    prevYaw: b.prevYaw,
    speed: b.speed,
    turnSpeed: b.turnSpeed,
    telegraph: b.telegraph ? { ...b.telegraph } : null,
    /** 冲撞执行中的运行时数据（前摇里看 telegraph.lane） */
    charge: b.moveId === 'charge' && b.m.dirX !== undefined ? { ...b.m } : null,
    hazards: b.hazards.map((hz) => ({ ...hz })),
    beam: b.beam ? { ...b.beam } : null,
    summonLeft: b.summonLeft,
    stats: { moves: { ...b.stats.moves }, damageTaken: b.stats.damageTaken, damageDealt: b.stats.damageDealt },
  };
}
