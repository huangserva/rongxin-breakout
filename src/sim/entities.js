/**
 * 可受伤实体。
 *
 * 「可受伤实体」是本步引入的通用概念：任何有生命值、能被射线打中、生命归零会死的东西
 * 都走这一套。靶机是它的第一个使用者，后面的敌人直接基于它扩展（多一个 AI 决策而已）。
 *
 * 一个实体是：
 *   - 竖直圆柱：位置 (x, z)、半径 radius、高度 height（从 y = 0 起算）；
 *   - 有生命值 hp / maxHp；
 *   - 有阵营 faction（'neutral' 靶机、'enemy' 敌人……），方便以后做友伤判定；
 *   - 生命归零 → 进入死亡状态（dead），removeDelay 秒后移除（removed）；
 *   - 被击毁的靶机会在 respawnTime 秒后「在原位重生」（位置保持击毁那一刻的位置）。
 *
 * 实体不参与玩家移动碰撞：本步的靶机是测试用目标，站在原地挨打。
 * 后面加敌人时再决定要不要让它们挡路。
 *
 * 纯数据 + 纯函数：不碰任何浏览器对象，不引入随机源。
 */

import { CONFIG } from './config.js';

/**
 * 由关卡数据里的定义创建一个实体。
 *
 * @param {object} def 关卡里的实体定义
 * @param {number} index 序号（用于生成 id）
 * @returns {object} 实体
 */
export function createEntity(def, index) {
  const target = CONFIG.target;
  const radius = Number.isFinite(def.radius) ? def.radius : target.radius;
  const height = Number.isFinite(def.height) ? def.height : target.height;
  const maxHp = Number.isFinite(def.hp) ? def.hp : target.hp;

  return {
    id: def.id || `entity-${index}`,
    kind: def.kind || 'target',
    faction: def.faction || 'neutral',

    x: def.x,
    y: 0,
    z: def.z,
    prevX: def.x,
    prevZ: def.z,

    radius,
    height,

    hp: maxHp,
    maxHp,

    /** 还能被打、能被射线命中 */
    alive: true,
    /** 已进入死亡状态（表现层播死亡表现，逻辑层不再接受伤害） */
    dead: false,
    /** 进入死亡状态后经过的时间 */
    deadTime: 0,
    /** 已移除：不再参与命中、不再更新位置 */
    removed: false,
    /** 距离重生的剩余时间（0 表示不重生或已经重生） */
    respawnLeft: 0,
    /** 击毁后是否重生、重生间隔 */
    respawns: def.respawn === true,
    respawnTime: Number.isFinite(def.respawnTime) ? def.respawnTime : target.respawnTime,

    /** 最近一次受击发生在第几个逻辑步（表现层据此算闪白；-1 = 没挨过打） */
    lastHitTick: -1,
    /** 累计受击次数（表现层做受击抖动用） */
    hitCount: 0,

    /** 运动方式：{type:'static'} | {type:'line',...} | {type:'circle',...} */
    motion: normalizeMotion(def.motion),

    /** 眩晕剩余时间（秒）：> 0 时原地不动、不攻击（脉冲雷） */
    stunLeft: 0,
    /** 击退：还要被推开多远（米）、方向（单位向量）与速度（米/秒）；位移带碰撞 */
    kbLeft: 0,
    kbDirX: 0,
    kbDirZ: 0,
    kbSpeed: 0,
  };
}

function normalizeMotion(motion) {
  if (!motion || motion.type === 'static') return { type: 'static' };
  if (motion.type === 'line') {
    return {
      type: 'line',
      ax: motion.ax,
      az: motion.az,
      bx: motion.bx,
      bz: motion.bz,
      speed: Number.isFinite(motion.speed) ? motion.speed : CONFIG.target.moverSpeed,
      /** 沿 a→b 的进度 0..1 */
      t: Number.isFinite(motion.t) ? motion.t : 0,
      /** 前进方向：+1 朝 b，-1 朝 a */
      dir: motion.dir === -1 ? -1 : 1,
    };
  }
  if (motion.type === 'circle') {
    return {
      type: 'circle',
      cx: motion.cx,
      cz: motion.cz,
      r: motion.r,
      speed: Number.isFinite(motion.speed) ? motion.speed : CONFIG.target.moverSpeed,
      angle: Number.isFinite(motion.angle) ? motion.angle : 0,
    };
  }
  return { type: 'static' };
}

/**
 * 推进一个实体：运动、死亡计时、重生。
 *
 * @param {object} e 实体
 * @param {number} h 本步时长
 * @param {number} tick 当前逻辑步序号
 * @param {object} [events] 事件队列；重生时往里推 SPAWN
 */
export function updateEntity(e, h, tick, events) {
  e.prevX = e.x;
  e.prevZ = e.z;

  if (e.removed) {
    if (e.respawns && e.respawnLeft > 0) {
      e.respawnLeft -= h;
      if (e.respawnLeft <= 1e-9) {
        respawn(e);
        if (events) events.push(EVENT_SPAWN, { entityId: e.id, x: e.x, z: e.z });
      }
    }
    return;
  }

  if (e.dead) {
    e.deadTime += h;
    if (e.deadTime >= CONFIG.entity.removeDelay - 1e-9) {
      e.removed = true;
      e.deadTime = CONFIG.entity.removeDelay;
      if (e.respawns) {
        // respawnTime 从击毁那一刻算起，这里已经过掉了 removeDelay
        e.respawnLeft = Math.max(0, e.respawnTime - CONFIG.entity.removeDelay);
      }
    }
    return;
  }

  moveEntity(e, h);
}

/** 事件类型在这里只用到 SPAWN；为了不产生循环依赖，直接用字面量 */
const EVENT_SPAWN = 'spawn';

function moveEntity(e, h) {
  const m = e.motion;
  if (m.type === 'static') return;

  if (m.type === 'line') {
    const dx = m.bx - m.ax;
    const dz = m.bz - m.az;
    const len = Math.hypot(dx, dz);
    if (len < 1e-9) return;
    m.t += (m.dir * m.speed * h) / len;
    if (m.t >= 1) {
      // 走到端点：折返，并把超出端点的部分算进回程
      const over = (m.t - 1) * len;
      m.t = 1 - over / len;
      m.dir = -1;
    } else if (m.t <= 0) {
      const over = -m.t * len;
      m.t = over / len;
      m.dir = 1;
    }
    e.x = m.ax + dx * m.t;
    e.z = m.az + dz * m.t;
    return;
  }

  if (m.type === 'circle') {
    m.angle += (m.speed / m.r) * h;
    e.x = m.cx + Math.sin(m.angle) * m.r;
    e.z = m.cz + Math.cos(m.angle) * m.r;
  }
}

/**
 * 对实体造成伤害。
 *
 * @param {object} e 实体
 * @param {number} amount 伤害值
 * @param {number} tick 当前逻辑步序号
 * @returns {null | {dealt: number, killed: boolean}} 没打中（已死 / 已移除）返回 null
 */
export function damageEntity(e, amount, tick) {
  if (!e.alive) return null;
  const dealt = Math.min(e.hp, amount);
  e.hp -= amount;
  if (e.hp < 0) e.hp = 0;
  e.lastHitTick = tick;
  e.hitCount += 1;

  let killed = false;
  if (e.hp <= 0) {
    e.alive = false;
    e.dead = true;
    e.deadTime = 0;
    killed = true;
  }
  return { dealt, killed };
}

/**
 * 让一个敌人眩晕一段时间：原地不动、不攻击。
 * 已经在眩晕的取剩余时间较长者。
 *
 * @param {object} e 实体（只对还活着的敌人生效）
 * @param {number} time 眩晕时长（秒）
 * @returns {boolean} 是否生效
 */
export function stunEntity(e, time) {
  // Boss 不吃眩晕（脉冲雷对它只延长当前招式的前摇，见 boss.js）
  if (!e.alive || e.faction !== 'enemy' || e.kind === 'boss' || !(time > 0)) return false;
  if (time > e.stunLeft) e.stunLeft = time;
  return true;
}

/**
 * 击退：沿 (dirX, dirZ) 把敌人推开 distance 米，用时 duration 秒。
 * 实际位移由敌人主循环带碰撞地推进（撞墙就停），这里只记录意图。
 *
 * @param {object} e 实体（只对还活着的敌人生效）
 * @param {number} dirX 方向 x（不必归一化）
 * @param {number} dirZ 方向 z
 * @param {number} distance 击退距离（米）
 * @param {number} duration 击退用时（秒）
 * @returns {boolean} 是否生效
 */
export function knockbackEntity(e, dirX, dirZ, distance, duration) {
  // Boss 不会被击退（6 米高的钻机）
  if (!e.alive || e.faction !== 'enemy' || e.kind === 'boss') return false;
  const len = Math.hypot(dirX, dirZ);
  if (!(len > 1e-6) || !(distance > 0)) return false;
  e.kbDirX = dirX / len;
  e.kbDirZ = dirZ / len;
  e.kbLeft = distance;
  e.kbSpeed = distance / Math.max(1e-3, duration);
  return true;
}

/** 在原位重生：位置不动，生命回满 */
function respawn(e) {
  e.hp = e.maxHp;
  e.alive = true;
  e.dead = false;
  e.deadTime = 0;
  e.removed = false;
  e.respawnLeft = 0;
  e.lastHitTick = -1;
  e.hitCount = 0;
  e.stunLeft = 0;
  e.kbLeft = 0;
  e.prevX = e.x;
  e.prevZ = e.z;
}

/** 给表现层的只读快照（不含内部引用，方便比较与序列化） */
export function snapshotEntity(e) {
  return {
    id: e.id,
    kind: e.kind,
    faction: e.faction,
    x: e.x,
    y: e.y,
    z: e.z,
    prevX: e.prevX,
    prevZ: e.prevZ,
    radius: e.radius,
    height: e.height,
    hp: e.hp,
    maxHp: e.maxHp,
    alive: e.alive,
    dead: e.dead,
    deadTime: e.deadTime,
    removed: e.removed,
    respawnLeft: e.respawnLeft,
    lastHitTick: e.lastHitTick,
    hitCount: e.hitCount,
    /** 眩晕剩余时间（秒） */
    stunLeft: e.stunLeft,
    /** 击退剩余距离（米） */
    kbLeft: e.kbLeft,
    /** 敌人的 AI 状态（靶机为 null） */
    ai: e.ai ? { ...e.ai } : null,
  };
}
