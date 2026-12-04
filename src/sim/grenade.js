/**
 * 战术技能「脉冲雷」。
 *
 * 按住 Q 显示落点预览，松开朝准星方向抛出；抛物线飞行，碰到地面、墙或敌人后 0.15 秒起爆：
 *   - 半径 5 米内的敌人受到 40 伤害并眩晕 2 秒（原地不动、不攻击）；
 *   - 受墙体遮挡（起爆点到敌人之间要有视线）；
 *   - 对玩家自己没有伤害。
 * 冷却 8 秒；默认 1 个充能（双联雷仓升级 +1）：
 *   - 扔出去消耗 1 个充能；充能用完时开始冷却，冷却走完补回 1 个；
 *   - 有多个充能时，冷却是逐个补的（补回一个才开始补下一个）；
 *   - 同时最多只有 1 颗在飞。
 *
 * 落点预览（predictGrenade）与实际飞行走同一套积分与碰撞，所以「预览画到哪、它就落到哪」。
 *
 * 纯数学：不碰任何浏览器对象，不引入随机源。
 */

import { CONFIG } from './config.js';
import { EVENT } from './events.js';
import { castRay, rayCylinder, hasLineOfSight } from './ray.js';
import { damageEntity, stunEntity } from './entities.js';

const G = CONFIG.grenade;
const E = CONFIG.enemy;

const _dir = { x: 0, y: 0, z: 0 };
const _hit = {
  t: 0,
  point: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 0 },
  surface: '',
  collider: null,
  entity: null,
};
const _cyl = { t: Infinity, nx: 0, ny: 0, nz: 0 };

/**
 * 新建技能状态
 * @param {number} [maxCharges] 充能数（双联雷仓升级后为 2）
 */
export function createGrenadeSkill(maxCharges = G.charges) {
  return {
    /** 冷却剩余时间（秒）；0 = 没在补充能 */
    cooldownLeft: 0,
    /** 充能上限 */
    maxCharges,
    /** 当前可用充能数 */
    charges: maxCharges,
    /** 正按着 Q（表现层据此画落点预览弧线） */
    aiming: false,
    /** 上一步是否按着 Q（识别「松开」这个动作） */
    wasHeld: false,
    /** 下一颗脉冲雷的编号 */
    nextId: 1,
    /** 正在飞 / 正在起爆倒计时的脉冲雷；同时最多 1 颗 */
    active: null,
    /** 落点预览（按住 Q 且技能可用时每步刷新；点池复用，表现层只读） */
    preview: { points: [], count: 0, landed: false, land: { x: 0, y: 0, z: 0 } },
  };
}

/** 技能是否可用（有充能且没有另一颗还在飞） */
export function grenadeReady(skill) {
  return skill.charges > 0 && !skill.active;
}

/**
 * 改充能上限（双联雷仓升级）：新加出来的充能立刻可用。
 * @param {number} maxCharges
 */
export function setGrenadeCharges(skill, maxCharges) {
  const gained = Math.max(0, maxCharges - skill.maxCharges);
  skill.maxCharges = maxCharges;
  skill.charges = Math.min(maxCharges, skill.charges + gained);
}

/**
 * 算出手点与初速度。
 *
 * 方向取相机视线方向（准星方向），从玩家右肩前方出手；再叠加一个向上的 lift，
 * 这样平视时它也会划出一道弧线，而不是贴着地面滚。
 *
 * @param {object} player
 * @param {object} camera 逻辑层相机
 * @param {object} out { origin: {x,y,z}, velocity: {x,y,z} }
 */
export function computeThrow(player, camera, out) {
  const yaw = player.yaw;
  const pitch = player.pitch;
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);
  // 准星方向：相机 → 视线落点
  let dx = camera.tx - camera.x;
  let dy = camera.ty - camera.y;
  let dz = camera.tz - camera.z;
  const len = Math.hypot(dx, dy, dz);
  if (len > 1e-9) {
    dx /= len;
    dy /= len;
    dz /= len;
  } else {
    const sinP = Math.sin(pitch);
    const cosP = Math.cos(pitch);
    dx = -Math.sin(yaw) * cosP;
    dy = sinP;
    dz = -Math.cos(yaw) * cosP;
  }

  out.origin.x = player.x + rightX * G.origin.right + dx * G.origin.forward;
  out.origin.y = G.origin.up;
  out.origin.z = player.z + rightZ * G.origin.right + dz * G.origin.forward;
  out.velocity.x = dx * G.speed;
  out.velocity.y = dy * G.speed + G.lift;
  out.velocity.z = dz * G.speed;
  return out;
}

/**
 * 推进一颗脉冲雷一步（飞行积分 + 扫掠碰撞）。
 * 命中地面 / 墙 / 敌人后停在命中点上，开始起爆倒计时。
 *
 * @param {object} g 脉冲雷（原地修改）
 * @param {Array} colliders
 * @param {Array} entities
 * @param {number} h 本步时长
 * @returns {boolean} 这一步是否刚落地
 */
function stepProjectile(g, colliders, entities, h) {
  if (g.landed) {
    g.fuseLeft -= h;
    return false;
  }

  g.vy -= G.gravity * h;
  g.flightTime += h;

  _dir.x = g.vx * h;
  _dir.y = g.vy * h;
  _dir.z = g.vz * h;
  const stepLen = Math.hypot(_dir.x, _dir.y, _dir.z);

  let tHit = Infinity;
  let surface = '';
  let normalX = 0;
  let normalY = 1;
  let normalZ = 0;
  let entity = null;

  if (stepLen > 1e-9) {
    _dir.x /= stepLen;
    _dir.y /= stepLen;
    _dir.z /= stepLen;

    // 世界（墙、掩体、地面）
    const world = castRay(g, _dir, colliders, null, stepLen, _hit);
    if (world) {
      tHit = world.t;
      surface = world.surface;
      normalX = world.normal.x;
      normalY = world.normal.y;
      normalZ = world.normal.z;
    }

    // 敌人（按弹体半径膨胀）
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e.alive || e.faction !== 'enemy') continue;
      if (
        rayCylinder(g, _dir, e.x, e.z, e.radius + G.radius, -G.radius, e.height + G.radius, _cyl) &&
        _cyl.t < tHit &&
        _cyl.t <= stepLen
      ) {
        tHit = _cyl.t;
        surface = 'entity';
        entity = e;
        normalX = -_dir.x;
        normalY = -_dir.y;
        normalZ = -_dir.z;
      }
    }
  }

  if (tHit <= stepLen) {
    g.x += _dir.x * tHit;
    g.y += _dir.y * tHit;
    g.z += _dir.z * tHit;
    // 贴在命中面上：往外留出弹体半径，免得模型陷进墙里
    g.x += normalX * G.radius;
    g.y += normalY * G.radius;
    g.z += normalZ * G.radius;
    if (g.y < G.radius) g.y = G.radius;
    g.landed = true;
    g.fuseLeft = G.fuse;
    g.surface = surface;
    g.normalX = normalX;
    g.normalY = normalY;
    g.normalZ = normalZ;
    g.entityId = entity ? entity.id : null;
    return true;
  }

  g.x += _dir.x * stepLen;
  g.y += _dir.y * stepLen;
  g.z += _dir.z * stepLen;
  return false;
}

/**
 * 起爆：范围内的敌人扣血并眩晕；被墙挡住的敌人不受影响。
 * 对玩家没有伤害。
 */
function explode(g, ctx, tick, events) {
  const list = ctx.entities;
  const stunned = [];
  const hit = [];

  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!e.alive || e.faction !== 'enemy') continue;
    const d = Math.hypot(e.x - g.x, e.z - g.z) - e.radius;
    if (d > G.blastRadius) continue;
    const targetY = Math.min(E.eyeHeight, e.height * 0.5 + 0.1);
    if (!hasLineOfSight(g.x, g.y, g.z, e.x, targetY, e.z, ctx.colliders)) continue;

    hit.push(e.id);
    const point = { x: e.x, y: e.height * 0.5, z: e.z };
    // Boss 战：命中 Boss 时由钩子全权结算（部位倍率、无敌），并把当前招式的前摇延长 0.5 秒
    const hook = ctx.hitEntity ? ctx.hitEntity : null;
    const hooked = hook ? hook(e, G.damage, point) : null;
    const result = hooked || damageEntity(e, G.damage, tick);
    if (!result) continue;
    if (hooked && ctx.onEntityHit) ctx.onEntityHit(e);
    events.push(EVENT.DAMAGE, {
      entityId: e.id,
      amount: result.dealt,
      point,
      hpLeft: e.hp,
      killed: result.killed,
      weaponId: 'pulseGrenade',
      part: hooked ? hooked.part : null,
      multiplier: hooked ? hooked.multiplier : 1,
      blocked: hooked ? hooked.blocked === true : false,
    });
    if (hooked) continue; // Boss：不吃眩晕、不走击毁结算
    if (result.killed) {
      // 击毁事件由 settleEnemyDeaths 统一结算（计击杀、滚雷殉爆），这里只标原因
      e.ai.deathCause = 'blast';
      events.push(EVENT.DESTROY, {
        entityId: e.id,
        kind: e.kind,
        point,
        x: e.x,
        z: e.z,
        cause: 'blast',
        weaponId: 'pulseGrenade',
      });
    } else if (stunEntity(e, G.stunTime)) {
      stunned.push(e.id);
      events.push(EVENT.ENEMY_STUN, { entityId: e.id, duration: G.stunTime });
    }
  }

  events.push(EVENT.GRENADE_EXPLODE, {
    grenadeId: g.id,
    x: g.x,
    y: g.y,
    z: g.z,
    radius: G.blastRadius,
    stunned,
    hit,
  });
}

/**
 * 推进技能状态一步：冷却、按住 / 松开、飞行中的脉冲雷。
 *
 * @param {object} skill
 * @param {object} ctx { player, camera, colliders, entities }
 * @param {boolean} ctx.grenade 是否按着 Q
 * @param {boolean} [ctx.grenadeReleased] 这一步里有没有「松开 Q」这个动作（输入层锁存的）
 * @param {boolean} [ctx.dead] 玩家是否已机体损毁
 * @param {number} h
 * @param {number} tick
 * @param {object} events
 */
export function stepGrenade(skill, ctx, h, tick, events) {
  if (skill.cooldownLeft > 0) {
    skill.cooldownLeft -= h;
    if (skill.cooldownLeft <= 1e-9) {
      skill.cooldownLeft = 0;
      if (skill.charges < skill.maxCharges) {
        skill.charges += 1;
        events.push(EVENT.GRENADE_READY, { charges: skill.charges });
      }
      // 还有充能没补回来：接着补下一个
      if (skill.charges < skill.maxCharges) skill.cooldownLeft = G.cooldown;
    }
  }

  const held = ctx.grenade === true && !ctx.dead;
  const released = !ctx.dead && !ctx.grenadeCancelled &&
    (ctx.grenadeReleased === true || (!held && skill.wasHeld));
  skill.aiming = held;
  skill.wasHeld = held;

  // 落点预览：按住 Q 且技能可用时才算（冷却中按住 Q 不画弧线，松手时会被拒绝）
  if (held && grenadeReady(skill)) {
    predictGrenade(ctx.player, ctx.camera, ctx.colliders, ctx.entities, skill.preview, h);
  }

  if (released) {
    if (grenadeReady(skill)) {
      const throwOut = computeThrow(ctx.player, ctx.camera, _throw);
      const g = {
        id: `grenade-${skill.nextId++}`,
        x: throwOut.origin.x,
        y: throwOut.origin.y,
        z: throwOut.origin.z,
        prevX: throwOut.origin.x,
        prevY: throwOut.origin.y,
        prevZ: throwOut.origin.z,
        vx: throwOut.velocity.x,
        vy: throwOut.velocity.y,
        vz: throwOut.velocity.z,
        flightTime: 0,
        landed: false,
        fuseLeft: 0,
        surface: '',
        normalX: 0,
        normalY: 1,
        normalZ: 0,
        entityId: null,
      };
      skill.active = g;
      skill.charges -= 1;
      if (skill.cooldownLeft <= 0) skill.cooldownLeft = G.cooldown;
      events.push(EVENT.GRENADE_THROW, {
        grenadeId: g.id,
        x: g.x,
        y: g.y,
        z: g.z,
        vx: g.vx,
        vy: g.vy,
        vz: g.vz,
      });
    } else {
      events.push(EVENT.GRENADE_DENIED, {
        cooldownLeft: skill.cooldownLeft,
        charges: skill.charges,
      });
    }
  }

  const g = skill.active;
  if (g) {
    g.prevX = g.x;
    g.prevY = g.y;
    g.prevZ = g.z;
    const justLanded = stepProjectile(g, ctx.colliders, ctx.entities, h);
    if (justLanded) {
      events.push(EVENT.GRENADE_LAND, {
        grenadeId: g.id,
        x: g.x,
        y: g.y,
        z: g.z,
        surface: g.surface,
        normal: { x: g.normalX, y: g.normalY, z: g.normalZ },
        fuse: G.fuse,
      });
    }
    if ((g.landed && g.fuseLeft <= 1e-9) || g.flightTime >= G.maxFlightTime) {
      explode(g, ctx, tick, events);
      skill.active = null;
    }
  }
}

const _throw = {
  origin: { x: 0, y: 0, z: 0 },
  velocity: { x: 0, y: 0, z: 0 },
};

/**
 * 落点预览：按与实际飞行完全相同的积分与碰撞，把弧线和落点算出来。
 * 表现层在按住 Q 时每帧调用。
 *
 * @param {object} player
 * @param {object} camera
 * @param {Array} colliders
 * @param {Array} entities
 * @param {{points: Array<{x:number,y:number,z:number}>, count: number, landed: boolean, land: {x:number,y:number,z:number}}} out
 *        points 是复用的点池（前 count 个有效），避免每帧分配
 * @param {number} [step] 预览的积分步长（秒）；要与逻辑步长一致，落点才和实际一致
 * @returns {object} out
 */
export function predictGrenade(player, camera, colliders, entities, out, step = 1 / 60) {
  computeThrow(player, camera, _throw);
  const g = {
    x: _throw.origin.x,
    y: _throw.origin.y,
    z: _throw.origin.z,
    vx: _throw.velocity.x,
    vy: _throw.velocity.y,
    vz: _throw.velocity.z,
    flightTime: 0,
    landed: false,
    fuseLeft: 0,
  };
  out.count = 0;
  out.landed = false;
  out.land.x = g.x;
  out.land.y = g.y;
  out.land.z = g.z;

  const push = () => {
    const p = out.points[out.count] || (out.points[out.count] = { x: 0, y: 0, z: 0 });
    p.x = g.x;
    p.y = g.y;
    p.z = g.z;
    out.count += 1;
  };

  const maxSteps = Math.ceil(G.maxFlightTime / step) + 1;
  for (let i = 0; i < maxSteps; i++) {
    push();
    if (stepProjectile(g, colliders, entities, step)) break;
    if (g.flightTime >= G.maxFlightTime) break;
  }
  push();
  out.landed = g.landed;
  out.land.x = g.x;
  out.land.y = g.y;
  out.land.z = g.z;
  return out;
}

/** 技能充能掉落物：所有充能立刻补满 */
export function resetGrenadeCooldown(skill, events) {
  const wasMissing = skill.cooldownLeft > 0 || skill.charges < skill.maxCharges;
  skill.cooldownLeft = 0;
  skill.charges = skill.maxCharges;
  if (wasMissing) events.push(EVENT.GRENADE_READY, { charges: skill.charges });
}
