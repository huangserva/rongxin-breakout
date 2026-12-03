/**
 * 临时刷怪（步骤 6 会换成波次系统）。
 *
 * 规则：玩家所在区域每 2.5 秒刷一只敌人，出生点离玩家至少 12 米、玩家看不到
 * （实在都看得见就取最远的那个）；同屏上限 14；比例工蜂 55% / 炮手 25% / 滚雷 20%。
 *
 * 随机只走逻辑层的 rng，所以同一个种子 + 同一串输入，刷出来的敌人完全一样。
 */

import { CONFIG } from './config.js';
import { EVENT } from './events.js';
import { createEnemy, countAliveEnemies } from './enemies.js';
import { hasLineOfSight } from './ray.js';
import { circleHitsAny } from './collision.js';

/** 玩家眼睛高度：判断「看不看得见出生点」用 */
const PLAYER_EYE = 1.6;

export function createSpawner(enabled) {
  return {
    enabled: enabled !== false,
    /** 距离下一次刷怪还有多久 */
    timer: CONFIG.spawner.interval,
    /** 累计刷了多少只 */
    spawned: 0,
    /** 下一只敌人的序号 */
    nextId: 1,
    lastKind: null,
  };
}

/** 按比例抽一个敌人类型 */
export function pickKind(rng) {
  const w = CONFIG.spawner.weights;
  const r = rng.next();
  if (r < w.drone) return 'drone';
  if (r < w.drone + w.gunner) return 'gunner';
  return 'roller';
}

/**
 * 选出生点：离玩家至少 minDistance、没被碰撞体占住、流场走得到。
 * 优先玩家看不到的；都看得到就取最远的。
 * @returns {null | {x: number, z: number}} 选中的出生点；没有合格的返回 null
 */
export function chooseSpawnPoint(ctx) {
  const S = CONFIG.spawner;
  const points = ctx.level.spawns[ctx.spawnZone]?.enemies;
  if (!points || points.length === 0) return null;
  const p = ctx.player;
  const hidden = [];
  let farthest = null;
  let farthestDist = -1;
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const d = Math.hypot(pt.x - p.x, pt.z - p.z);
    if (d < S.minDistance) continue;
    if (circleHitsAny(pt.x, pt.z, CONFIG.enemy.navInflate, 0.8, ctx.colliders)) continue;
    if (ctx.flow.distanceAt(pt.x, pt.z) === Infinity) continue;
    const visible = hasLineOfSight(p.x, PLAYER_EYE, p.z, pt.x, CONFIG.enemy.eyeHeight, pt.z, ctx.colliders);
    if (!visible) hidden.push(pt);
    if (d > farthestDist) {
      farthestDist = d;
      farthest = pt;
    }
  }
  if (hidden.length > 0) return ctx.rng.pick(hidden);
  return farthest;
}

/**
 * 推进刷怪计时；到点且同屏没到上限就刷一只。
 * @returns {null | object} 新刷出来的敌人
 */
export function stepSpawner(spawner, ctx, h) {
  if (!spawner.enabled) return null;
  spawner.timer -= h;
  if (spawner.timer > 0) return null;
  spawner.timer += CONFIG.spawner.interval;

  // [ui-audio] 合并导演后将同屏增量交给导演读取。
  if (countAliveEnemies(ctx.entities) >= CONFIG.spawner.maxAlive + (ctx.difficulty?.extraEnemies ?? 0)) return null;
  const point = chooseSpawnPoint(ctx);
  if (!point) return null;

  const kind = pickKind(ctx.rng);
  const id = `enemy-${spawner.nextId++}`;
  const e = createEnemy(kind, id, point.x, point.z, ctx.difficulty?.health);
  const toX = ctx.player.x - point.x;
  const toZ = ctx.player.z - point.z;
  const toLen = Math.hypot(toX, toZ);
  if (toLen > 1e-6) {
    e.ai.dirX = toX / toLen;
    e.ai.dirZ = toZ / toLen;
  }
  e.ai.yaw = Math.atan2(-toX, -toZ);
  ctx.entities.push(e);
  spawner.spawned += 1;
  spawner.lastKind = kind;
  ctx.events.push(EVENT.ENEMY_SPAWN, { entityId: id, kind, x: point.x, z: point.z });
  return e;
}
