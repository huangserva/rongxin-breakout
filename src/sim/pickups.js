/**
 * 掉落物。
 *
 * 敌人死亡时按概率掉落（种子随机数）：
 *   修复包    回复 25 生命，掉率 10%；玩家生命低于 40 时翻倍到 20%；生命已满时不拾取
 *   护盾电池  立刻回满护盾，掉率 6%
 *   技能充能  脉冲雷冷却立即完成，掉率 6%
 * 玩家走到 1.5 米内被吸附拾取；存在 20 秒后消失（消失前表现层会让它闪烁）。
 *
 * 纯数据：不碰任何浏览器对象，随机数只从逻辑层的 rng 取。
 */

import { CONFIG } from './config.js';
import { EVENT } from './events.js';
import { resetGrenadeCooldown } from './grenade.js';

const P = CONFIG.pickups;

/** 新建掉落物容器 */
export function createPickups() {
  return {
    /** 当前场上的掉落物 */
    list: [],
    nextId: 1,
  };
}

/** 在指定位置放一个掉落物 */
export function spawnPickup(pickups, kind, x, z, events) {
  const spec = P.kinds[kind];
  if (!spec) return null;
  const p = {
    id: `pickup-${pickups.nextId++}`,
    kind,
    x,
    y: P.hoverHeight,
    z,
    /** 剩余存在时间（秒） */
    life: P.lifetime,
  };
  pickups.list.push(p);
  if (events) {
    events.push(EVENT.PICKUP_DROP, {
      pickupId: p.id,
      kind,
      x: p.x,
      y: p.y,
      z: p.z,
      lifetime: p.life,
    });
  }
  return p;
}

/**
 * 敌人死亡时掷一次骰子。
 * 每种掉落物各掷一次（固定顺序、固定消耗 3 个随机数），所以结果只取决于种子与死亡顺序。
 *
 * @param {object} pickups
 * @param {object} entity 刚死亡的敌人
 * @param {object} player
 * @param {object} rng 逻辑层随机数发生器
 * @param {object} events
 * @returns {string[]} 这次掉出来的种类
 */
export function rollDrops(pickups, entity, player, rng, events) {
  const K = P.kinds;
  const repairChance =
    player.hp < K.repair.lowHpThreshold ? K.repair.lowHpChance : K.repair.dropChance;

  const rollRepair = rng.next();
  const rollShield = rng.next();
  const rollCharge = rng.next();

  const dropped = [];
  if (rollRepair < repairChance) dropped.push('repair');
  if (rollShield < K.shield.dropChance) dropped.push('shield');
  if (rollCharge < K.charge.dropChance) dropped.push('charge');

  for (const kind of dropped) spawnPickup(pickups, kind, entity.x, entity.z, events);
  return dropped;
}

/**
 * 把一个掉落物作用到玩家身上。
 * @returns {number|null} 生效的数值；null = 这个掉落物现在不需要（满血时的修复包），不拾取
 */
function applyPickup(kind, ctx, events) {
  const player = ctx.player;
  const spec = P.kinds[kind];
  if (kind === 'repair') {
    if (player.hp >= player.maxHp) return null;
    const heal = Math.min(spec.heal, player.maxHp - player.hp);
    player.hp += heal;
    return heal;
  }
  if (kind === 'shield') {
    const gained = player.maxShield - player.shield;
    player.shield = player.maxShield;
    return gained;
  }
  if (kind === 'charge') {
    resetGrenadeCooldown(ctx.grenade, events);
    return 0;
  }
  return null;
}

/**
 * 推进掉落物一步：计时、吸附拾取、到时间消失。
 *
 * @param {object} pickups
 * @param {object} ctx { player, grenade }
 * @param {number} h
 * @param {object} events
 */
export function stepPickups(pickups, ctx, h, events) {
  const list = pickups.list;
  const player = ctx.player;
  for (let i = list.length - 1; i >= 0; i--) {
    const p = list[i];
    p.life -= h;
    if (p.life <= 0) {
      events.push(EVENT.PICKUP_EXPIRE, { pickupId: p.id, kind: p.kind, x: p.x, y: p.y, z: p.z });
      list.splice(i, 1);
      continue;
    }
    if (player.dead) continue;
    if (Math.hypot(player.x - p.x, player.z - p.z) > P.pickupRadius) continue;

    const amount = applyPickup(p.kind, ctx, events);
    if (amount === null) continue;
    events.push(EVENT.PICKUP_COLLECT, {
      pickupId: p.id,
      kind: p.kind,
      x: p.x,
      y: p.y,
      z: p.z,
      amount,
    });
    list.splice(i, 1);
  }
}
