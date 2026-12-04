/**
 * 武器逻辑（数据驱动）。
 *
 * 每把枪的数值都在 weapons.js 里；这里只负责「按配置执行」：
 *   - 开火方式：auto 全自动 / semi 半自动（每次点击一发）/ charge 蓄力后松开发射
 *   - 弹丸：单发、霰弹的多颗弹丸（锥形分布）、轨道炮的穿透射线
 *   - 换弹、扩散、后坐、击退、距离衰减
 *   - 玩家同时携带三把枪：各自独立记录弹匣与后坐；换枪有收枪举枪动作，期间不能开火
 *
 * 这里只管「打了几发、打没打中、掉多少血」，不管任何表现：
 * 表现层的枪口火光、弹道、抛壳、火花和音频层的开火声全部由事件队列驱动。
 *
 * 命中判定（两段式射线）：
 *   1. 从相机位置沿准星方向打一条射线 → 得到瞄准点（没打中东西就取射程尽头的点）；
 *   2. 从枪口位置朝这个瞄准点再打一条射线 → 以这条射线的结果为准。
 * 这样做是因为越肩视角下相机在角色身后偏右，第一条射线可能打中角色身边的掩体，
 * 而准星明明指着远处；第二条从枪口出发，子弹才会落在准星指着的地方。
 *
 * 扩散加在第二条射线上（子弹相对准星随机偏一点）。
 *
 * 纯数学：不碰任何浏览器对象，随机数只从逻辑层的 rng 取。
 */

import { AIM_PITCH_MIN, AIM_PITCH_MAX } from './config.js';
import { WEAPONS, WEAPON_ORDER, WEAPON_SWITCH, getWeaponDef } from './weapons.js';
import { aimDirection } from './camera.js';
import { castRay, rayCylinder } from './ray.js';
import { damageEntity, knockbackEntity } from './entities.js';
import { EVENT } from './events.js';
import { NO_MODS } from './upgrades.js';
import { shieldBlocks, shieldHitPoint } from './enemies.js';

const DEG = Math.PI / 180;
const TWO_PI = Math.PI * 2;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * 局内升级对枪械数值的修正（缺省 mods = 没有升级，数值与配置一致）：
 *   扩容弹匣  弹匣容量 = 向上取整(基础 × 倍率)
 *   快速装填  换弹时间 = 基础 × 倍率
 *   高速供弹  开火间隔 = 1 / (射速 × 倍率)
 */
export function magazineSizeOf(def, mods = NO_MODS) {
  return Math.ceil(def.magazineSize * mods.magazineMul);
}

export function reloadTimeOf(def, mods = NO_MODS) {
  return def.reloadTime * mods.reloadMul;
}

export function fireIntervalOf(def, mods = NO_MODS) {
  return 1 / (def.fireRate * mods.fireRateMul);
}

/** 新建一把枪的状态（满弹匣）。数值全部来自 weapons.js 的配置。 */
export function createWeaponState(id) {
  const def = WEAPONS[id];
  return {
    id: def.id,
    /** 弹匣里还有几发 */
    magazine: def.magazineSize,
    /** 距下一发还要多久（秒）；可以短暂为负，保留开火节奏的余量 */
    cooldown: 0,
    /** 正在换弹 */
    reloading: false,
    /** 换弹剩余时间 */
    reloadLeft: 0,
    /** 连射累积扩散（度） */
    bloom: 0,
    /** 距上一发过去了多久（秒） */
    sinceShot: 1e9,
    /** 当前总扩散（度）：HUD 的准星按它张开 / 收拢（霰弹还要加上弹丸锥角） */
    spreadDeg: def.spread.baseDeg + def.coneDeg,
    /** 临时后坐（弧度）：停火后平滑回落 */
    recoilPitch: 0,
    recoilYaw: 0,
    /** 永久后坐（弧度）：不回落，要靠压枪抵消 */
    recoilPermPitch: 0,
    recoilPermYaw: 0,
    /** 空仓扣扳机的最小间隔 */
    dryFireCooldown: 0,
    /** 累计打出的发数（测试与统计用） */
    shotsFired: 0,
    /** 上一步扳机是否按着（半自动靠它识别「按下」这个动作） */
    triggerHeld: false,
    /** 蓄力中 / 已蓄的时间（秒）/ 是否已蓄满 */
    charging: false,
    charge: 0,
    chargeFull: false,
  };
}

/**
 * 玩家携带的三把枪。
 * @returns {{current: string, switching: boolean, switchLeft: number, switchTo: string|null, swapped: boolean, weapons: Record<string, object>}}
 */
export function createArsenal() {
  const weapons = {};
  for (const id of WEAPON_ORDER) weapons[id] = createWeaponState(id);
  return {
    /** 当前手里的枪 */
    current: WEAPON_ORDER[0],
    /** 正在收枪 / 举枪 */
    switching: false,
    /** 切换剩余时间（秒） */
    switchLeft: 0,
    /** 要换到哪把 */
    switchTo: null,
    /** 这次切换是否已经把「当前武器」换成了目标（前半段收旧枪，后半段举新枪） */
    swapped: false,
    weapons,
  };
}

/** 当前手里的枪的状态 */
export function activeWeapon(arsenal) {
  return arsenal.weapons[arsenal.current];
}

/** 换枪是否进行中（期间不能开火、不能换弹、不能蓄力） */
export function isSwitching(arsenal) {
  return arsenal.switching;
}

/**
 * 有效瞄准角 = 玩家意图 + 后坐偏移。
 * 压枪之所以有效，是因为鼠标下拉改的是「意图」，它直接抵消这里的偏移。
 *
 * @param {object} weapon
 * @param {number} yaw 玩家意图偏航
 * @param {number} pitch 玩家意图俯仰
 * @param {{yaw:number, pitch:number}} out
 */
export function effectiveAim(weapon, yaw, pitch, out) {
  out.yaw = yaw + weapon.recoilYaw + weapon.recoilPermYaw;
  out.pitch = clamp(
    pitch + weapon.recoilPitch + weapon.recoilPermPitch,
    AIM_PITCH_MIN,
    AIM_PITCH_MAX,
  );
  return out;
}

/**
 * 当前总扩散（度）：武器自身的扩散（基础 + 连射累积 + 移动加成，再乘瞄准倍率）。
 * 不含霰弹的弹丸锥角（那个在开火时加在弹丸分布上）。
 * @param {object} weapon
 * @param {boolean} moving 是否在移动
 * @param {boolean} aiming 是否按着右键精确瞄准
 */
export function currentSpread(weapon, moving, aiming) {
  const s = WEAPONS[weapon.id].spread;
  let total = s.baseDeg + weapon.bloom + (moving ? s.moveDeg : 0);
  if (total > s.maxDeg) total = s.maxDeg;
  if (aiming) total *= s.aimFactor;
  return total;
}

/**
 * 逻辑枪口的世界坐标。
 *
 * 先按「右 / 上 / 前」三个偏移算出来，再从身体中心向枪口打一条短射线：
 * 玩家贴着墙站时枪口会伸进墙里，那样子弹会从墙的另一侧飞出去。
 * 被挡住就把枪口沿连线拉回到墙前。
 *
 * @param {object} player
 * @param {number} yaw 有效偏航
 * @param {number} pitch 有效俯仰
 * @param {Array} colliders
 * @param {{x:number,y:number,z:number}} out
 * @param {object} [def] 武器配置；缺省用脉冲步枪的
 */
export function computeMuzzle(player, yaw, pitch, colliders, out, def = WEAPONS.pulseRifle) {
  const m = def.muzzle;
  const dir = aimDirection(yaw, pitch);
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);

  const bx = player.x;
  const by = m.up;
  const bz = player.z;

  let tx = bx + rightX * m.right + dir.x * m.forward;
  let ty = by + dir.y * m.forward;
  let tz = bz + rightZ * m.right + dir.z * m.forward;

  const dx = tx - bx;
  const dy = ty - by;
  const dz = tz - bz;
  const len = Math.hypot(dx, dy, dz);

  if (len > 1e-6 && colliders && colliders.length > 0) {
    _blockOrigin.x = bx;
    _blockOrigin.y = by;
    _blockOrigin.z = bz;
    _blockDir.x = dx / len;
    _blockDir.y = dy / len;
    _blockDir.z = dz / len;
    const hit = castRay(_blockOrigin, _blockDir, colliders, null, len + 0.06, _blockHit);
    if (hit) {
      const k = Math.max(0, hit.t - 0.06) / len;
      tx = bx + dx * k;
      ty = by + dy * k;
      tz = bz + dz * k;
    }
  }

  out.x = tx;
  out.y = ty;
  out.z = tz;
  return out;
}

const _blockOrigin = { x: 0, y: 0, z: 0 };
const _blockDir = { x: 0, y: 0, z: 0 };
const _blockHit = {
  t: 0,
  point: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 0 },
  surface: '',
  collider: null,
  entity: null,
};

/** 模块级临时量 */
const _aim = { yaw: 0, pitch: 0 };
const _camDir = { x: 0, y: 0, z: 0 };
const _muzzle = { x: 0, y: 0, z: 0 };
const _dir = { x: 0, y: 0, z: 0 };
const _pelletDir = { x: 0, y: 0, z: 0 };
const _spread = { x: 0, y: 0, z: 0 };
const _u = { x: 0, y: 0, z: 0 };
const _v = { x: 0, y: 0, z: 0 };
const _cyl = { t: Infinity, nx: 0, ny: 0, nz: 0 };
const _camHit = {
  t: 0,
  point: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 0 },
  surface: '',
  collider: null,
  entity: null,
};
const _shotHit = {
  t: 0,
  point: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 0 },
  surface: '',
  collider: null,
  entity: null,
};

/**
 * 在以 dir 为轴、半角 spreadDeg 的圆锥内随机取一个方向（圆盘内均匀）。
 * @param {{x:number,y:number,z:number}} dir 单位向量，原地改写
 * @param {number} spreadDeg 半角（度）
 * @param {object} rng 逻辑层随机数发生器
 */
function applySpread(dir, spreadDeg, rng) {
  if (!(spreadDeg > 0)) return dir;

  const radius = Math.tan(spreadDeg * DEG) * Math.sqrt(rng.next());
  const phi = rng.next() * TWO_PI;

  // 垂直于 dir 的两个基向量：u = dir × (0,1,0) = (-dir.z, 0, dir.x)，v = dir × u
  let ux = -dir.z;
  let uz = dir.x;
  let ulen = Math.hypot(ux, uz);
  if (ulen < 1e-6) {
    // dir 几乎竖直：换一个不平行的参考方向
    ux = 1;
    uz = 0;
    ulen = 1;
  }
  _u.x = ux / ulen;
  _u.y = 0;
  _u.z = uz / ulen;

  _v.x = dir.y * _u.z - dir.z * _u.y;
  _v.y = dir.z * _u.x - dir.x * _u.z;
  _v.z = dir.x * _u.y - dir.y * _u.x;

  const cu = Math.cos(phi) * radius;
  const cv = Math.sin(phi) * radius;
  _spread.x = dir.x + _u.x * cu + _v.x * cv;
  _spread.y = dir.y + _u.y * cu + _v.y * cv;
  _spread.z = dir.z + _u.z * cu + _v.z * cv;
  const len = Math.hypot(_spread.x, _spread.y, _spread.z);
  dir.x = _spread.x / len;
  dir.y = _spread.y / len;
  dir.z = _spread.z / len;
  return dir;
}

/**
 * 距离衰减系数：fullRange 米内是 1，之后线性降到 minFactor（到 range 为止）。
 * 没有配置衰减的武器恒为 1。
 */
function falloffFactor(def, dist) {
  const f = def.falloff;
  if (!f) return 1;
  if (dist <= f.fullRange) return 1;
  const span = def.range - f.fullRange;
  if (!(span > 0)) return f.minFactor;
  const k = clamp((dist - f.fullRange) / span, 0, 1);
  return 1 + (f.minFactor - 1) * k;
}

/**
 * 开始换弹
 * @param {object} [mods] 升级修正系数
 */
export function startReload(weapon, events, mods = NO_MODS) {
  if (weapon.reloading) return false;
  const def = WEAPONS[weapon.id];
  const size = magazineSizeOf(def, mods);
  if (weapon.magazine >= size) return false;
  const duration = reloadTimeOf(def, mods);
  weapon.reloading = true;
  weapon.reloadLeft = duration;
  if (events) {
    events.push(EVENT.RELOAD_START, { weaponId: weapon.id, duration });
  }
  return true;
}

/** 取消换弹（换枪时打断）：弹匣保持原样 */
function cancelReload(weapon, events) {
  if (!weapon.reloading) return;
  weapon.reloading = false;
  weapon.reloadLeft = 0;
  events.push(EVENT.RELOAD_CANCEL, { weaponId: weapon.id });
}

/** 取消蓄力（换枪 / 松手未蓄满）：不消耗弹药 */
function cancelCharge(weapon, events, reason) {
  if (!weapon.charging) return;
  weapon.charging = false;
  weapon.charge = 0;
  weapon.chargeFull = false;
  events.push(EVENT.CHARGE_CANCEL, { weaponId: weapon.id, reason });
}

/**
 * 请求换到某把枪。正在换弹 / 蓄力会被打断。
 * @param {object} arsenal
 * @param {string} id 目标武器 id
 * @param {object} events
 * @returns {boolean} 是否真的开始切换
 */
export function requestSwitch(arsenal, id, events) {
  if (!getWeaponDef(id)) return false;
  const target = arsenal.switching ? arsenal.switchTo : arsenal.current;
  if (id === target) return false;

  if (!arsenal.switching) {
    const cur = arsenal.weapons[arsenal.current];
    cancelReload(cur, events);
    cancelCharge(cur, events, 'switch');
  }
  arsenal.switching = true;
  arsenal.switchTo = id;
  arsenal.switchLeft = WEAPON_SWITCH.duration;
  arsenal.swapped = false;
  events.push(EVENT.WEAPON_SWITCH_START, {
    from: arsenal.current,
    to: id,
    duration: WEAPON_SWITCH.duration,
  });
  return true;
}

/** 按槽位号（1 起）换枪 */
export function requestSwitchSlot(arsenal, slot, events) {
  const id = WEAPON_ORDER[slot - 1];
  return id ? requestSwitch(arsenal, id, events) : false;
}

/** 滚轮循环换枪：direction = +1 下一把，-1 上一把 */
export function cycleWeapon(arsenal, direction, events) {
  const base = arsenal.switching ? arsenal.switchTo : arsenal.current;
  const index = WEAPON_ORDER.indexOf(base);
  const next = WEAPON_ORDER[(index + (direction > 0 ? 1 : -1) + WEAPON_ORDER.length) % WEAPON_ORDER.length];
  return requestSwitch(arsenal, next, events);
}

/**
 * 推进一个逻辑步的武器状态。
 *
 * @param {object} arsenal
 * @param {object} ctx
 * @param {boolean} ctx.fire 是否按着开火键
 * @param {boolean} [ctx.firePressed] 这一步里有没有「按下开火键」这个动作（输入层锁存的；测试里靠 fire 的升降沿）
 * @param {boolean} ctx.reload 是否按了换弹键（本步）
 * @param {number} [ctx.weaponSlot] 按了数字键几（1 起；0 / 缺省 = 没按）
 * @param {number} [ctx.weaponCycle] 滚轮方向：+1 / -1 / 0
 * @param {boolean} ctx.moving 玩家是否在移动
 * @param {boolean} ctx.aiming 是否按着精确瞄准
 * @param {object} ctx.player
 * @param {object} ctx.camera 逻辑层相机（提供准星位置与视线落点）
 * @param {Array} ctx.colliders
 * @param {Array} ctx.entities
 * @param {object} ctx.rng
 * @param {number} h 本步时长
 * @param {number} tick 当前逻辑步序号
 * @param {object} events 事件队列
 */
export function stepArsenal(arsenal, ctx, h, tick, events) {
  // ── 换枪请求 ──
  if (Number.isInteger(ctx.weaponSlot) && ctx.weaponSlot >= 1) {
    requestSwitchSlot(arsenal, ctx.weaponSlot, events);
  }
  if (ctx.weaponCycle) cycleWeapon(arsenal, ctx.weaponCycle, events);

  // ── 推进切换：到一半时把当前武器换成目标 ──
  if (arsenal.switching) {
    arsenal.switchLeft -= h;
    if (!arsenal.swapped && arsenal.switchLeft <= WEAPON_SWITCH.duration * 0.5 + 1e-9) {
      arsenal.current = arsenal.switchTo;
      arsenal.swapped = true;
    }
    if (arsenal.switchLeft <= 1e-9) {
      arsenal.switching = false;
      arsenal.switchLeft = 0;
      arsenal.switchTo = null;
      arsenal.swapped = false;
      events.push(EVENT.WEAPON_SWITCH_END, { weaponId: arsenal.current });
    }
  }

  // 没在手里的枪：只让计时往前走（后坐回落、扩散恢复、冷却），不响应任何操作
  for (const id of WEAPON_ORDER) {
    if (id === arsenal.current) continue;
    tickPassive(arsenal.weapons[id], h);
  }

  const weapon = arsenal.weapons[arsenal.current];
  stepWeapon(weapon, arsenal.switching, ctx, h, tick, events);
}

/** 没在手里的枪的被动计时 */
function tickPassive(weapon, h) {
  const def = WEAPONS[weapon.id];
  const s = def.spread;
  const r = def.recoil;
  weapon.sinceShot += h;
  if (weapon.dryFireCooldown > 0) weapon.dryFireCooldown -= h;
  if (weapon.cooldown > 0) weapon.cooldown = Math.max(0, weapon.cooldown - h);
  if (weapon.sinceShot > s.recoverDelay && weapon.bloom > 0) {
    weapon.bloom -= s.recoverPerSecDeg * h;
    if (weapon.bloom < 0) weapon.bloom = 0;
  }
  if (weapon.sinceShot > r.recoverDelay) {
    const k = Math.exp(-h / r.recoverTime);
    weapon.recoilPitch *= k;
    weapon.recoilYaw *= k;
    if (Math.abs(weapon.recoilPitch) < 1e-5) weapon.recoilPitch = 0;
    if (Math.abs(weapon.recoilYaw) < 1e-5) weapon.recoilYaw = 0;
  }
}

/** 推进当前武器一步 */
function stepWeapon(weapon, switching, ctx, h, tick, events) {
  const def = WEAPONS[weapon.id];
  const s = def.spread;
  const r = def.recoil;
  const fire = ctx.fire === true;
  const mods = ctx.mods || NO_MODS;

  weapon.sinceShot += h;
  if (weapon.dryFireCooldown > 0) weapon.dryFireCooldown -= h;

  // ── 扩散恢复：停火一小段时间后开始回落 ──
  if (weapon.sinceShot > s.recoverDelay && weapon.bloom > 0) {
    weapon.bloom -= s.recoverPerSecDeg * h;
    if (weapon.bloom < 0) weapon.bloom = 0;
  }

  // ── 后坐回落：临时后坐按指数衰减 ──
  if (weapon.sinceShot > r.recoverDelay) {
    const k = Math.exp(-h / r.recoverTime);
    weapon.recoilPitch *= k;
    weapon.recoilYaw *= k;
    if (Math.abs(weapon.recoilPitch) < 1e-5) weapon.recoilPitch = 0;
    if (Math.abs(weapon.recoilYaw) < 1e-5) weapon.recoilYaw = 0;
  }

  // 「按下开火键」这个动作：输入层锁存的 firePressed，或 fire 的上升沿
  const pressed = ctx.firePressed === true || (fire && !weapon.triggerHeld);
  weapon.triggerHeld = fire;

  // ── 换弹 ──
  if (weapon.reloading) {
    weapon.reloadLeft -= h;
    if (weapon.reloadLeft <= 1e-9) {
      weapon.reloading = false;
      weapon.reloadLeft = 0;
      const size = magazineSizeOf(def, mods);
      weapon.magazine = size;
      events.push(EVENT.RELOAD_END, { weaponId: weapon.id, magazineSize: size });
    }
  } else if (ctx.reload && !switching) {
    startReload(weapon, events, mods);
  }

  // ── 开火 ──
  // cooldown 允许短暂为负：连射时把「早打了零点几毫秒」记下来，长期平均正好是 fireRate 发/秒。
  // 负余量最多留一步，换弹或松手时清零，避免攒出一串连发。
  weapon.cooldown -= h;
  if (weapon.cooldown < -h) weapon.cooldown = -h;

  if (switching) {
    // 收枪 / 举枪期间不能开火；蓄力也被打断
    cancelCharge(weapon, events, 'switch');
  } else if (def.fireMode === 'charge') {
    stepChargeWeapon(weapon, def, fire, ctx, h, tick, events);
  } else {
    const trigger = def.fireMode === 'semi' ? pressed : fire;
    if (trigger && !weapon.reloading) {
      if (weapon.magazine > 0) {
        if (weapon.cooldown <= 0) {
          const spreadDeg = currentSpread(weapon, ctx.moving, ctx.aiming);
          fireOnce(weapon, def, ctx, spreadDeg, tick, events);
          weapon.cooldown += fireIntervalOf(def, mods);
        }
      } else {
        dryFire(weapon, def, events, mods);
      }
    }
  }

  if (!fire || weapon.reloading || def.fireMode === 'semi') {
    if (weapon.cooldown < 0) weapon.cooldown = 0;
  }

  // HUD 用：这一步结束时的扩散（霰弹再加上弹丸锥角）
  weapon.spreadDeg = currentSpread(weapon, ctx.moving, ctx.aiming) + def.coneDeg;
}

/** 空仓扣扳机：报一次空仓，然后按配置自动换弹 */
function dryFire(weapon, def, events, mods = NO_MODS) {
  if (weapon.dryFireCooldown <= 0) {
    events.push(EVENT.DRY_FIRE, { weaponId: weapon.id });
    weapon.dryFireCooldown = 0.25;
  }
  if (def.autoReload) startReload(weapon, events, mods);
}

/**
 * 蓄力武器（轨道炮）：按住蓄力，蓄满后松开发射；未蓄满松开则取消，不消耗弹药。
 */
function stepChargeWeapon(weapon, def, fire, ctx, h, tick, events) {
  const charge = def.charge;
  if (weapon.reloading) {
    cancelCharge(weapon, events, 'reload');
    return;
  }
  if (fire) {
    if (weapon.magazine <= 0) {
      cancelCharge(weapon, events, 'empty');
      dryFire(weapon, def, events, ctx.mods);
      return;
    }
    if (weapon.cooldown > 0) {
      // 上一发的间隔还没走完：不能开始蓄力
      cancelCharge(weapon, events, 'cooldown');
      return;
    }
    if (!weapon.charging) {
      weapon.charging = true;
      weapon.charge = 0;
      weapon.chargeFull = false;
      events.push(EVENT.CHARGE_START, { weaponId: weapon.id, duration: charge.time });
    }
    weapon.charge = Math.min(charge.time, weapon.charge + h);
    if (!weapon.chargeFull && weapon.charge >= charge.time - 1e-6) {
      weapon.chargeFull = true;
      events.push(EVENT.CHARGE_FULL, { weaponId: weapon.id });
    }
    return;
  }

  // 松开：蓄满才发射
  if (!weapon.charging) return;
  if (weapon.chargeFull && weapon.magazine > 0 && weapon.cooldown <= 0) {
    weapon.charging = false;
    weapon.charge = 0;
    weapon.chargeFull = false;
    const spreadDeg = currentSpread(weapon, ctx.moving, ctx.aiming);
    fireOnce(weapon, def, ctx, spreadDeg, tick, events);
    weapon.cooldown += fireIntervalOf(def, ctx.mods);
  } else {
    cancelCharge(weapon, events, 'release');
  }
}

/**
 * 打出一发：扣弹、判定命中、结算伤害、累加扩散与后坐。
 * 按配置分三种走法：穿透射线（轨道炮）/ 多颗弹丸（霰弹）/ 单发（步枪）。
 */
function fireOnce(weapon, def, ctx, spreadDeg, tick, events) {
  const s = def.spread;
  const r = def.recoil;

  weapon.magazine -= 1;
  weapon.shotsFired += 1;
  weapon.sinceShot = 0;

  const player = ctx.player;
  const camera = ctx.camera;
  const colliders = ctx.colliders;
  const entities = ctx.entities;

  // ── 第一段：准星射线（相机 → 视线落点） ──
  _camDir.x = camera.tx - camera.x;
  _camDir.y = camera.ty - camera.y;
  _camDir.z = camera.tz - camera.z;
  const clen = Math.hypot(_camDir.x, _camDir.y, _camDir.z);
  let aimX;
  let aimY;
  let aimZ;
  if (clen > 1e-9) {
    _camDir.x /= clen;
    _camDir.y /= clen;
    _camDir.z /= clen;
    const camHit = castRay(camera, _camDir, colliders, entities, def.range, _camHit);
    if (camHit) {
      aimX = camHit.point.x;
      aimY = camHit.point.y;
      aimZ = camHit.point.z;
    } else {
      aimX = camera.x + _camDir.x * def.range;
      aimY = camera.y + _camDir.y * def.range;
      aimZ = camera.z + _camDir.z * def.range;
    }
  } else {
    // 相机贴在角色身上（被墙拉到了零距离）：退化成沿瞄准方向打
    const dir = aimDirection(player.yaw, player.pitch);
    aimX = camera.x + dir.x * def.range;
    aimY = camera.y + dir.y * def.range;
    aimZ = camera.z + dir.z * def.range;
  }

  // ── 第二段：枪口 → 瞄准点 ──
  effectiveAim(weapon, player.yaw, player.pitch, _aim);
  computeMuzzle(player, _aim.yaw, _aim.pitch, colliders, _muzzle, def);

  _dir.x = aimX - _muzzle.x;
  _dir.y = aimY - _muzzle.y;
  _dir.z = aimZ - _muzzle.z;
  const dlen = Math.hypot(_dir.x, _dir.y, _dir.z);
  if (dlen > 1e-9) {
    _dir.x /= dlen;
    _dir.y /= dlen;
    _dir.z /= dlen;
  } else {
    const dir = aimDirection(_aim.yaw, _aim.pitch);
    _dir.x = dir.x;
    _dir.y = dir.y;
    _dir.z = dir.z;
  }

  const muzzle = { x: _muzzle.x, y: _muzzle.y, z: _muzzle.z };

  if (def.pierce) {
    firePiercing(weapon, def, ctx, spreadDeg, muzzle, tick, events);
  } else {
    firePellets(weapon, def, ctx, spreadDeg, muzzle, tick, events);
  }

  // ── 扩散与后坐：这一发打完之后累加 ──
  const bloomMax = Math.max(0, s.maxDeg - s.baseDeg);
  weapon.bloom = Math.min(bloomMax, weapon.bloom + s.perShotDeg);

  const kickPitch = r.pitchPerShotDeg * DEG;
  const kickYaw = (ctx.rng.next() * 2 - 1) * r.yawPerShotDeg * DEG;
  const perm = r.permanentFraction;
  weapon.recoilPitch = Math.min(
    r.maxTempPitchDeg * DEG,
    weapon.recoilPitch + kickPitch * (1 - perm),
  );
  weapon.recoilYaw += kickYaw * (1 - perm);
  weapon.recoilPermPitch = Math.min(
    r.maxPermanentPitchDeg * DEG,
    weapon.recoilPermPitch + kickPitch * perm,
  );
  weapon.recoilPermYaw += kickYaw * perm;
}

/** 把一次命中整理成事件里用的普通对象 */
function hitInfoOf(hit) {
  return {
    point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
    normal: { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z },
    surface: hit.surface,
    colliderId: hit.collider ? hit.collider.id : null,
    entityId: hit.entity ? hit.entity.id : null,
    /** 被命中对象的类型：world / ground / entity（实体再带 kind，如 target） */
    kind: hit.entity ? hit.entity.kind : hit.surface,
  };
}

/**
 * 扣血 + 生成伤害 / 击毁事件（先攒着，等开火事件推出去之后再按顺序推）；返回是否击毁。
 *
 * ctx.hitEntity 是 Boss 战的钩子：命中 Boss 时由它全权结算
 * （部位倍率、无敌、阶段线都在 boss.js 里），这里只负责把结果写成事件。
 * 钩子返回 null 表示这个实体不归它管，按常规结算。
 */
function damageAndReport(entity, amount, point, tick, out, weaponId, crit = false, ctx = null) {
  const hook = ctx && ctx.hitEntity ? ctx.hitEntity : null;
  const hooked = hook ? hook(entity, amount, point) : null;
  const result = hooked || damageEntity(entity, amount, tick);
  if (!result) return false;
  out.push({
    type: EVENT.DAMAGE,
    entityId: entity.id,
    amount: result.dealt,
    point: { x: point.x, y: point.y, z: point.z },
    hpLeft: entity.hp,
    killed: result.killed,
    weaponId,
    crit,
    /** Boss 的命中部位（core / drill / body / armor）与实际倍率；其它实体为 null / 1 */
    part: hooked ? hooked.part : null,
    multiplier: hooked ? hooked.multiplier : 1,
    /** Boss 无敌（登场 / 转阶段 / 击败演出）：这一发没掉血 */
    blocked: hooked ? hooked.blocked === true : false,
  });
  if (result.killed && !hooked) {
    if (entity.ai) entity.ai.deathWeapon = weaponId;
    out.push({
      type: EVENT.DESTROY,
      entityId: entity.id,
      kind: entity.kind,
      point: { x: point.x, y: point.y, z: point.z },
      x: entity.x,
      z: entity.z,
      cause: 'shot',
      weaponId,
    });
  }
  return result.killed;
}

/**
 * 一次命中打在实体上该结算多少伤害：基础伤害 × 过载弹芯 × 距离衰减 ×（弱点扫描暴击 ×2）。
 * 只有选了弱点扫描才会掷随机数（没选时不消耗 rng，之前的随机序列不变）。
 * @returns {number} 伤害值
 */
function rollDamage(def, dist, ctx, out) {
  const mods = ctx.mods || NO_MODS;
  let damage = def.damage * mods.damageMul * falloffFactor(def, dist);
  out.crit = false;
  if (mods.critChance > 0 && ctx.rng.chance(mods.critChance)) {
    damage *= mods.critMul;
    out.crit = true;
  }
  return damage;
}

const _roll = { crit: false };
const _shieldPoint = { x: 0, y: 0, z: 0 };

/**
 * 子弹被能量盾挡下：把命中点换到盾面上，生成「格挡」事件（灰色命中标记 + 「格挡」数字 + 涟漪 + 金属声）。
 * @returns {object} 改写后的命中信息
 */
function blockOnShield(hit, muzzle, dir, weaponId, pellet, followUps) {
  const e = hit.entity;
  shieldHitPoint(e, muzzle, dir, hit.point, _shieldPoint);
  const info = hitInfoOf(hit);
  info.surface = 'entity';
  info.colliderId = null;
  info.point.x = _shieldPoint.x;
  info.point.y = _shieldPoint.y;
  info.point.z = _shieldPoint.z;
  // 盾面法线：从盾卫中心指向命中点（水平方向）
  let nx = _shieldPoint.x - e.x;
  let nz = _shieldPoint.z - e.z;
  const len = Math.hypot(nx, nz) || 1;
  nx /= len;
  nz /= len;
  info.normal.x = nx;
  info.normal.y = 0;
  info.normal.z = nz;
  followUps.push({
    type: EVENT.HIT,
    ...info,
    weaponId,
    pellet,
    blocked: true,
  });
  followUps.push({
    type: EVENT.SHIELD_BLOCK,
    entityId: e.id,
    weaponId,
    point: { x: info.point.x, y: info.point.y, z: info.point.z },
    normal: { x: info.normal.x, y: info.normal.y, z: info.normal.z },
    dirX: dir.x,
    dirY: dir.y,
    dirZ: dir.z,
  });
  return info;
}

/**
 * 单发 / 多颗弹丸：每颗弹丸一条射线，各自结算命中、伤害与距离衰减。
 * 霰弹的弹丸在「武器扩散 + 弹丸锥角」的圆锥内按种子随机数分布。
 */
function firePellets(weapon, def, ctx, spreadDeg, muzzle, tick, events) {
  const colliders = ctx.colliders;
  const entities = ctx.entities;
  const cone = spreadDeg + def.coneDeg;

  const pellets = [];
  /** 命中事件与伤害事件先攒着：开火事件要排在它们前面 */
  const followUps = [];
  /** 近距离被命中的敌人 → 击退（每个目标一发只推一次） */
  const knockTargets = new Map();

  for (let i = 0; i < def.pellets; i++) {
    _pelletDir.x = _dir.x;
    _pelletDir.y = _dir.y;
    _pelletDir.z = _dir.z;
    // 扩散加在弹道方向上
    applySpread(_pelletDir, cone, ctx.rng);

    const hit = castRay(muzzle, _pelletDir, colliders, entities, def.range, _shotHit);
    const pellet = {
      dir: { x: _pelletDir.x, y: _pelletDir.y, z: _pelletDir.z },
      hit: null,
      damage: 0,
      crit: false,
    };

    if (hit) {
      if (hit.entity && shieldBlocks(hit.entity, _pelletDir.x, _pelletDir.y, _pelletDir.z)) {
        // 正面打在能量盾上：子弹停在盾面，不掉血、不击退
        pellet.hit = blockOnShield(hit, muzzle, _pelletDir, weapon.id, i, followUps);
      } else {
        const info = hitInfoOf(hit);
        pellet.hit = info;
        followUps.push({
          type: EVENT.HIT,
          ...info,
          weaponId: weapon.id,
          pellet: i,
          blocked: false,
        });

        if (hit.entity) {
          const damage = rollDamage(def, hit.t, ctx, _roll);
          pellet.damage = damage;
          pellet.crit = _roll.crit;
          damageAndReport(hit.entity, damage, info.point, tick, followUps, weapon.id, _roll.crit, ctx);

          const kb = def.knockback;
          if (kb && hit.t <= kb.maxRange && !knockTargets.has(hit.entity)) {
            knockTargets.set(hit.entity, { x: hit.entity.x - muzzle.x, z: hit.entity.z - muzzle.z });
          }
        }
      }
    }
    pellets.push(pellet);
  }

  events.push(EVENT.FIRE, {
    weaponId: weapon.id,
    muzzle,
    /** 主方向（第一颗弹丸的方向；单发武器就是这一发的方向） */
    dir: pellets[0].dir,
    spreadDeg,
    coneDeg: def.coneDeg,
    hit: pellets[0].hit,
    pellets,
    pierce: null,
  });
  for (const followUp of followUps) events.push(followUp.type, followUp);

  // 击退：沿「枪口 → 目标」的水平方向推开，带碰撞
  const kb = def.knockback;
  if (kb) {
    for (const [entity, dir] of knockTargets) {
      knockbackEntity(entity, dir.x, dir.z, kb.distance, kb.duration);
    }
  }
}

/**
 * 穿透射线（轨道炮）：先求出射线打到墙 / 地面的距离，再把这条线段上的所有敌人都结算一遍。
 * 墙后的目标不会被击中（线段在墙那里就截断了）。
 */
function firePiercing(weapon, def, ctx, spreadDeg, muzzle, tick, events) {
  const colliders = ctx.colliders;
  const entities = ctx.entities;

  // 扩散加在弹道方向上
  applySpread(_dir, spreadDeg, ctx.rng);
  const dir = { x: _dir.x, y: _dir.y, z: _dir.z };

  const wall = castRay(muzzle, dir, colliders, null, def.range, _shotHit);
  const tWall = wall ? wall.t : def.range;

  /** 射线与每个还活着的实体的圆柱求交，取进入点 */
  const struck = [];
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e.alive) continue;
    if (!rayCylinder(muzzle, dir, e.x, e.z, e.radius, e.y, e.y + e.height, _cyl)) continue;
    if (_cyl.t >= tWall) continue;
    struck.push({ entity: e, t: _cyl.t });
  }
  struck.sort((a, b) => a.t - b.t);

  const followUps = [];
  const hits = [];
  let endT = tWall;
  let blocked = false;
  for (const { entity, t } of struck) {
    if (shieldBlocks(entity, dir.x, dir.y, dir.z)) {
      // 轨道炮打在能量盾上：光束停在这里，后面的目标不再被击中
      _shotHit.entity = entity;
      _shotHit.point.x = muzzle.x + dir.x * t;
      _shotHit.point.y = muzzle.y + dir.y * t;
      _shotHit.point.z = muzzle.z + dir.z * t;      const info = blockOnShield(_shotHit, muzzle, dir, weapon.id, 0, followUps);
      hits.push({ entityId: entity.id, kind: entity.kind, point: info.point, killed: false, damage: 0, blocked: true });
      endT = t;
      blocked = true;
      break;
    }
    const point = {
      x: muzzle.x + dir.x * t,
      y: muzzle.y + dir.y * t,
      z: muzzle.z + dir.z * t,
    };
    const damage = rollDamage(def, t, ctx, _roll);
    const killed = damageAndReport(entity, damage, point, tick, followUps, weapon.id, _roll.crit, ctx);
    hits.push({ entityId: entity.id, kind: entity.kind, point, killed, damage, blocked: false });
  }

  const wallInfo = wall && !blocked ? hitInfoOf(wall) : null;
  if (wallInfo) {
    followUps.unshift({
      type: EVENT.HIT,
      ...wallInfo,
      weaponId: weapon.id,
      pellet: 0,
      blocked: false,
    });
  }

  events.push(EVENT.FIRE, {
    weaponId: weapon.id,
    muzzle,
    dir,
    spreadDeg,
    coneDeg: 0,
    hit: wallInfo,
    pellets: null,
    pierce: {
      /** 光束的终点（墙面 / 地面上的点、能量盾面上的点，或射程尽头） */
      end: {
        x: muzzle.x + dir.x * endT,
        y: muzzle.y + dir.y * endT,
        z: muzzle.z + dir.z * endT,
      },
      /** 光束是否被能量盾挡下 */
      blocked,
      /** 沿途被击中的目标，按离枪口由近到远 */
      hits,
    },
  });
  for (const followUp of followUps) events.push(followUp.type, followUp);
}
