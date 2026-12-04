/**
 * 波次导演：把一局游戏切成「区域 → 波次 → 批次」。
 *
 * 每一波刷什么完全由 waves.js 的数据决定，这里只负责时序与出生点：
 *   1. 进入一个区域 → 2 秒后开始第 1 波；
 *   2. 一波内分批出生（每批 3–5 个，间隔 2–3 秒），同屏上限 16；
 *      出生点离玩家至少 10 米，优先选玩家视野外的；
 *   3. 一波清空 → 5 秒间歇（提示「第 X 波已清除」，然后提示「第 X+1 波」）；
 *   4. 一个区域的波次全部清空 → 「整备」：三选一升级（游戏暂停）；
 *   5. 选完升级 → 通往下一区的闸门打开 → 玩家走进下一区 → 身后的闸门关闭 → 回到第 1 步；
 *   6. 最后一个区域（C 区）没有波次：Boss 战。玩家一进 C 区闸门就在身后关上，Boss 从井口升起；
 *      击败 Boss（且击败演出演完）即通关。
 *
 * 纯数据 + 纯函数：不碰任何浏览器对象，随机数只从逻辑层的 rng 取。
 * 导演不直接改别的模块，只通过 host 上那几个函数（开关闸门、放敌人、发升级），
 * 也不在创建时推任何事件——一切都在 stepDirector 里发生。
 */

import { CONFIG } from './config.js';
import { EVENT } from './events.js';
import { ZONE_ORDER, waveCount, waveRoster } from './waves.js';
import { countAliveEnemies } from './enemies.js';
import { hasLineOfSight } from './ray.js';
import { circleHitsAny } from './collision.js';

const D = CONFIG.director;
const E = CONFIG.enemy;

/**
 * @param {object} [options]
 * @param {boolean} [options.enabled] 是否启用导演（关掉 = 沙盒：不刷怪、不推进区域）
 * @param {string} [options.zone] 起始区域
 */
export function createDirector(options = {}) {
  return {
    enabled: options.enabled === true,
    /** 当前所在区域 */
    zone: options.zone || 'A',
    /**
     * idle 等待开局 / countdown 开波前的倒计时 / wave 战斗中 / intermission 波间间歇 /
     * upgrade 三选一（游戏暂停）/ travel 闸门已开、等玩家走进下一区 / boss Boss 战 / victory 通关
     */
    phase: 'idle',
    /** 当前阶段剩余时间（countdown / intermission） */
    timer: 0,
    /** 当前是第几波（0 起）；-1 = 还没开始 */
    waveIndex: -1,
    /** 本波还没出生的敌人：[{ kind, point }]（point 是波次开始时预分配的出生点） */
    queue: [],
    /** 距下一批出生还有多久 */
    batchTimer: 0,
    /** 本波敌人总数 */
    total: 0,
    /** 本波已出生数 */
    spawned: 0,
    /** 本波已出生的种类统计 */
    spawnedKinds: {},
    /** 本波用到的出生点（表现层按这个顺序点亮橙色光圈） */
    spawnPoints: [],
    /** 三选一的候选项（upgrade 阶段） */
    offer: null,
    /** C 区 Boss 战进行中（Boss 还没被击败） */
    bossFight: false,
    /** 已通关 */
    victory: false,
    /** 统计：每一波实际出生的数量 [{ zone, wave, counts, total }]（测试用） */
    log: [],
  };
}

function zoneName(level, id) {
  const z = level.zones && level.zones[id];
  return z && z.name ? z.name : id;
}

/** 通往下一区的闸门（最后一个区域返回 null） */
function gateToNext(level, zone) {
  const next = ZONE_ORDER[ZONE_ORDER.indexOf(zone) + 1];
  if (!next) return null;
  const corridor = `${zone}${next}`;
  for (const g of level.gates) {
    if (g.corridor === corridor) return g;
  }
  return null;
}

/** 出生点当前能不能用：离玩家够远、站得住、流场走得到 */
function pointUsable(ctx, point) {
  const p = ctx.player;
  if (Math.hypot(point.x - p.x, point.z - p.z) < D.minSpawnDistance) return false;
  if (circleHitsAny(point.x, point.z, E.navInflate, 1.0, ctx.colliders)) return false;
  return ctx.flow.distanceAt(point.x, point.z) !== Infinity;
}

/**
 * 选一个出生点：优先玩家视野外且离玩家 ≥ 10 米的；其次视野内最远的；
 * 都被占满 / 都不合格时放宽到「离玩家最远且站得住」。
 */
function choosePoint(ctx, zone, used) {
  const p = ctx.player;
  const points = (ctx.level.spawns[zone] && ctx.level.spawns[zone].enemies) || [];
  const hidden = [];
  const visible = [];
  let farthest = null;
  let farthestDist = -1;
  for (const pt of points) {
    if (used.has(pt)) continue;
    if (circleHitsAny(pt.x, pt.z, E.navInflate, 1.0, ctx.colliders)) continue;
    const dist = Math.hypot(pt.x - p.x, pt.z - p.z);
    if (dist > farthestDist) {
      farthestDist = dist;
      farthest = pt;
    }
    if (dist < D.minSpawnDistance) continue;
    if (ctx.flow.distanceAt(pt.x, pt.z) === Infinity) continue;
    if (hasLineOfSight(p.x, 1.6, p.z, pt.x, 0.9, pt.z, ctx.colliders)) visible.push(pt);
    else hidden.push(pt);
  }
  if (hidden.length > 0) return ctx.rng.pick(hidden);
  if (visible.length > 0) {
    let best = visible[0];
    let bestDist = -1;
    for (const pt of visible) {
      const dist = Math.hypot(pt.x - p.x, pt.z - p.z);
      if (dist > bestDist) {
        bestDist = dist;
        best = pt;
      }
    }
    return best;
  }
  return farthest || points[0];
}

/** 开始一波：按配置展开、打乱、给每个敌人预分配出生点 */
function startWave(d, ctx, index) {
  const zone = d.zone;
  const roster = waveRoster(zone, index);
  const rng = ctx.rng;
  // Fisher–Yates：同一个种子每次的出场顺序都一样
  for (let i = roster.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    const tmp = roster[i];
    roster[i] = roster[j];
    roster[j] = tmp;
  }

  d.waveIndex = index;
  d.total = roster.length;
  d.spawned = 0;
  d.spawnedKinds = {};
  d.queue = roster.map((kind) => ({ kind, point: null }));
  d.batchTimer = 0;
  d.phase = 'wave';

  const used = new Set();
  const points = [];
  const counts = {};
  for (const item of d.queue) {
    const pt = choosePoint(ctx, zone, used);
    item.point = pt;
    used.add(pt);
    if (!points.includes(pt)) points.push(pt);
    counts[item.kind] = (counts[item.kind] || 0) + 1;
  }
  d.spawnPoints = points;

  ctx.events.push(EVENT.WAVE_START, {
    zone,
    zoneName: zoneName(ctx.level, zone),
    wave: index + 1,
    total: waveCount(zone),
    count: d.total,
    counts,
    points: points.map((pt) => ({ x: pt.x, z: pt.z })),
  });
}

/**
 * 出生一批：每批 3–5 个，受同屏上限约束；出生不了返回 false（下一拍再试）。
 *
 * 两条约束保证「每批都是 3–5 个」：
 *   - 同屏剩余名额不足 3 个就整批等一等（不为了凑数只放 1–2 只）；
 *   - 不把尾巴留成 1–2 只：那样最后一批就不足 3 个了。
 */
function spawnBatch(d, ctx, host) {
  const room = D.maxAlive + (ctx.difficulty?.extraEnemies ?? 0) - countAliveEnemies(ctx.entities);
  if (room < D.batchMin || d.queue.length === 0) return false;
  let n = Math.min(d.queue.length, room, ctx.rng.int(D.batchMin, D.batchMax));
  const rest = d.queue.length - n;
  if (rest > 0 && rest < D.batchMin) {
    // 剩下 1–2 只：要么把这一批缩到「正好剩 3 只」，要么（这一波只剩 4–5 只时）一次放完
    const shrink = d.queue.length - D.batchMin;
    n = shrink >= D.batchMin ? shrink : d.queue.length;
  }
  if (n > room) return false;
  const used = new Set();
  for (let i = 0; i < n; i++) {
    const item = d.queue.shift();
    let pt = item.point;
    if (!pt || !pointUsable(ctx, pt)) pt = choosePoint(ctx, d.zone, used);
    used.add(pt);
    host.spawnEnemy(item.kind, pt.x, pt.z);
    d.spawned += 1;
    d.spawnedKinds[item.kind] = (d.spawnedKinds[item.kind] || 0) + 1;
  }
  return true;
}

/** 打开通往下一区的闸门，进入「前往下一区」阶段 */
function openGate(d, ctx, host) {
  const gate = gateToNext(ctx.level, d.zone);
  const next = ZONE_ORDER[ZONE_ORDER.indexOf(d.zone) + 1];
  if (!gate || !next) return false;
  host.setGate(gate.id, true);
  const x = (gate.door.minX + gate.door.maxX) / 2;
  const z = (gate.door.minZ + gate.door.maxZ) / 2;
  ctx.events.push(EVENT.GATE_OPEN, {
    gateId: gate.id,
    x,
    z,
    zone: d.zone,
    nextZone: next,
    nextZoneName: zoneName(ctx.level, next),
  });
  d.phase = 'travel';
  return true;
}

/** 进入一个区域：有波次就等 2 秒开第 1 波；没有波次（C 区）就开始 Boss 战 */
function enterZone(d, ctx, host, zone) {
  d.zone = zone;
  d.waveIndex = -1;
  d.queue = [];
  d.total = 0;
  d.spawned = 0;
  d.spawnedKinds = {};
  d.spawnPoints = [];
  d.offer = null;
  ctx.events.push(EVENT.ZONE_ENTER, { zone, zoneName: zoneName(ctx.level, zone) });
  if (waveCount(zone) > 0) {
    d.phase = 'countdown';
    d.timer = D.firstWaveDelay;
  } else {
    // 最后一个区域（C 区）：Boss 战。登场、阶段、击败都由 boss.js 的状态机推进
    d.phase = 'boss';
    d.bossFight = true;
    host.startBoss();
  }
}

/**
 * 推进导演一步。升级界面期间（phase === 'upgrade'）什么都不做——游戏由 createGame 暂停。
 *
 * @param {object} d 导演状态
 * @param {object} ctx { player, level, colliders, flow, entities, events, rng, zone }
 * @param {object} host { setGate, gateOpen, spawnEnemy, startBoss, isBossDefeated, rollOffer }
 * @param {number} h 本步时长
 */
export function stepDirector(d, ctx, host, h) {
  if (!d.enabled) return;

  switch (d.phase) {
    case 'idle':
      enterZone(d, ctx, host, d.zone);
      return;

    case 'countdown':
      d.timer -= h;
      if (d.timer <= 1e-9) startWave(d, ctx, 0);
      return;

    case 'wave': {
      if (d.queue.length > 0) {
        d.batchTimer -= h;
        if (d.batchTimer <= 1e-9 && spawnBatch(d, ctx, host)) {
          d.batchTimer = ctx.rng.range(D.batchIntervalMin, D.batchIntervalMax);
        }
        return;
      }
      if (countAliveEnemies(ctx.entities) === 0) {
        const total = waveCount(d.zone);
        const last = d.waveIndex + 1 >= total;
        d.log.push({
          zone: d.zone,
          wave: d.waveIndex + 1,
          counts: { ...d.spawnedKinds },
          total: d.spawned,
        });
        ctx.events.push(EVENT.WAVE_CLEARED, {
          zone: d.zone,
          zoneName: zoneName(ctx.level, d.zone),
          wave: d.waveIndex + 1,
          total,
          last,
        });
        if (!last) {
          d.phase = 'intermission';
          d.timer = D.intermission;
          return;
        }
        const offer = host.rollOffer();
        d.offer = offer.length > 0 ? offer : null;
        if (d.offer) {
          d.phase = 'upgrade';
          ctx.events.push(EVENT.UPGRADE_OFFER, { options: offer.map((o) => ({ ...o })) });
          return;
        }
        // 没有升级可选：直接开门
        if (!openGate(d, ctx, host)) d.phase = 'victory';
      }
      return;
    }

    case 'intermission':
      d.timer -= h;
      if (d.timer <= 1e-9) startWave(d, ctx, d.waveIndex + 1);
      return;

    case 'travel': {
      const next = ZONE_ORDER[ZONE_ORDER.indexOf(d.zone) + 1];
      const z = ctx.zone;
      if (!next || !(z && z.kind === 'zone' && z.id === next)) return;
      // 玩家已经走进下一区：身后的闸门关上
      const gate = gateToNext(ctx.level, d.zone);
      if (gate) {
        host.setGate(gate.id, false);
        ctx.events.push(EVENT.GATE_CLOSE, {
          gateId: gate.id,
          x: (gate.door.minX + gate.door.maxX) / 2,
          z: (gate.door.minZ + gate.door.maxZ) / 2,
        });
      }
      enterZone(d, ctx, host, next);
      return;
    }

    case 'boss':
      // Boss 被击败、且击败演出演完 → 通关
      if (!host.isBossDefeated()) return;
      d.bossFight = false;
      d.victory = true;
      d.phase = 'victory';
      ctx.events.push(EVENT.VICTORY, { zone: d.zone });
      return;

    default:
      // upgrade：等玩家选；victory：通关后什么都不做
      return;
  }
}

/**
 * 玩家在升级界面选第 index 张卡（0 起）。
 * @returns {null | {id: string, level: number}} 选中的升级；不在升级阶段或序号无效返回 null
 */
export function pickUpgrade(d, index, host, events) {
  if (d.phase !== 'upgrade' || !d.offer) return null;
  if (!Number.isInteger(index) || index < 0 || index >= d.offer.length) return null;
  const picked = d.offer[index];
  const level = host.applyUpgrade(picked.id);
  d.offer = null;
  events.push(EVENT.UPGRADE_PICKED, {
    id: picked.id,
    name: picked.name,
    level,
    index,
  });
  return { id: picked.id, level };
}

/**
 * 选完升级之后：打开闸门（由 createGame 在 pickUpgrade 之后调用）。
 * @returns {boolean} 是否真的开了门
 */
export function resumeAfterUpgrade(d, ctx, host) {
  if (d.phase !== 'upgrade') return false;
  if (!openGate(d, ctx, host)) d.phase = 'victory';
  return true;
}

/**
 * 玩家死亡后按 R：从当前区域的第 1 波重来（升级保留）。
 * 已经开着的闸门重新关上；C 区从 Boss 登场重新开始（柱子复原）。
 */
export function restartZone(d, ctx, host) {
  if (!d.enabled) return;
  const gate = gateToNext(ctx.level, d.zone);
  if (gate && host.gateOpen(gate.id)) host.setGate(gate.id, false);
  d.queue = [];
  d.offer = null;
  d.waveIndex = -1;
  d.total = 0;
  d.spawned = 0;
  d.spawnedKinds = {};
  d.spawnPoints = [];
  d.victory = false;
  d.bossFight = false;
  if (waveCount(d.zone) > 0) {
    d.phase = 'countdown';
    d.timer = D.firstWaveDelay;
  } else {
    d.phase = 'idle';
  }
}

/** 给 HUD / 表现层的只读快照 */
export function snapshotDirector(d, entities, level) {
  const alive = countAliveEnemies(entities);
  return {
    enabled: d.enabled,
    phase: d.phase,
    zone: d.zone,
    zoneName: zoneName(level, d.zone),
    /** 当前第几波（1 起）；还没开始为 0 */
    wave: d.waveIndex + 1,
    /** 本区域一共几波 */
    waves: waveCount(d.zone),
    /** 本波剩余敌人数（还没出生 + 还活着） */
    remaining: d.queue.length + alive,
    alive,
    queued: d.queue.length,
    total: d.total,
    /** 只剩最后几只：给它们加屏幕边缘的方位箭头 */
    showArrows: d.phase === 'wave' && d.queue.length === 0 && alive > 0 && alive <= D.lastEnemies,
    /** 整备阶段：闸门已开，等玩家走进下一区 */
    nextZone: d.phase === 'travel' ? ZONE_ORDER[ZONE_ORDER.indexOf(d.zone) + 1] || null : null,
    offer: d.offer ? d.offer.map((o) => ({ ...o })) : null,
    /** C 区 Boss 战进行中 */
    bossFight: d.phase === 'boss',
    victory: d.victory,
  };
}
