/**
 * 脉冲步枪（武器逻辑）。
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

import { CONFIG, AIM_PITCH_MIN, AIM_PITCH_MAX } from './config.js';
import { aimDirection } from './camera.js';
import { castRay } from './ray.js';
import { damageEntity } from './entities.js';
import { EVENT } from './events.js';

const DEG = Math.PI / 180;
const TWO_PI = Math.PI * 2;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/** 新建一把脉冲步枪（满弹匣） */
export function createWeapon() {
  const w = CONFIG.weapon;
  return {
    id: w.id,
    /** 弹匣里还有几发 */
    magazine: w.magazineSize,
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
    /** 当前总扩散（度）：HUD 的准星按它张开 / 收拢 */
    spreadDeg: w.spread.baseDeg,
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
  };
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
 * 当前总扩散（度）。
 * @param {object} weapon
 * @param {boolean} moving 是否在移动
 * @param {boolean} aiming 是否按着右键精确瞄准
 */
export function currentSpread(weapon, moving, aiming) {
  const s = CONFIG.weapon.spread;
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
 */
export function computeMuzzle(player, yaw, pitch, colliders, out) {
  const m = CONFIG.weapon.muzzle;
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
const _spread = { x: 0, y: 0, z: 0 };
const _u = { x: 0, y: 0, z: 0 };
const _v = { x: 0, y: 0, z: 0 };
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

/** 开始换弹 */
export function startReload(weapon, events) {
  if (weapon.reloading) return false;
  if (weapon.magazine >= CONFIG.weapon.magazineSize) return false;
  weapon.reloading = true;
  weapon.reloadLeft = CONFIG.weapon.reloadTime;
  if (events) events.push(EVENT.RELOAD_START, { duration: CONFIG.weapon.reloadTime });
  return true;
}

/**
 * 推进一个逻辑步的武器状态。
 *
 * @param {object} weapon
 * @param {object} ctx
 * @param {boolean} ctx.fire 是否按着开火键
 * @param {boolean} ctx.reload 是否按了换弹键（本步）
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
export function stepWeapon(weapon, ctx, h, tick, events) {
  const w = CONFIG.weapon;
  const s = w.spread;
  const r = w.recoil;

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

  // ── 换弹 ──
  if (weapon.reloading) {
    weapon.reloadLeft -= h;
    if (weapon.reloadLeft <= 1e-9) {
      weapon.reloading = false;
      weapon.reloadLeft = 0;
      weapon.magazine = w.magazineSize;
      events.push(EVENT.RELOAD_END, { magazineSize: w.magazineSize });
    }
  } else if (ctx.reload) {
    startReload(weapon, events);
  }

  // ── 开火 ──
  // cooldown 允许短暂为负：连射时把「早打了零点几毫秒」记下来，长期平均正好是 fireRate 发/秒。
  // 负余量最多留一步，换弹或松手时清零，避免攒出一串连发。
  weapon.cooldown -= h;
  if (weapon.cooldown < -h) weapon.cooldown = -h;

  if (ctx.fire && !weapon.reloading) {
    if (weapon.magazine > 0) {
      if (weapon.cooldown <= 0) {
        const spreadDeg = currentSpread(weapon, ctx.moving, ctx.aiming);
        fireOnce(weapon, ctx, spreadDeg, tick, events);
        weapon.cooldown += 1 / w.fireRate;
      }
    } else {
      // 弹匣空了：先报一次空仓（表现层播空仓声 / 提示），然后按配置自动换弹
      if (weapon.dryFireCooldown <= 0) {
        events.push(EVENT.DRY_FIRE, {});
        weapon.dryFireCooldown = 0.25;
      }
      if (w.autoReload) startReload(weapon, events);
    }
  }

  if (!ctx.fire || weapon.reloading) {
    if (weapon.cooldown < 0) weapon.cooldown = 0;
  }

  // HUD 用：这一步结束时的扩散
  weapon.spreadDeg = currentSpread(weapon, ctx.moving, ctx.aiming);
}

/** 打出一发：扣弹、判定命中、结算伤害、累加扩散与后坐 */
function fireOnce(weapon, ctx, spreadDeg, tick, events) {
  const w = CONFIG.weapon;
  const s = w.spread;
  const r = w.recoil;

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
    const camHit = castRay(camera, _camDir, colliders, entities, w.range, _camHit);
    if (camHit) {
      aimX = camHit.point.x;
      aimY = camHit.point.y;
      aimZ = camHit.point.z;
    } else {
      aimX = camera.x + _camDir.x * w.range;
      aimY = camera.y + _camDir.y * w.range;
      aimZ = camera.z + _camDir.z * w.range;
    }
  } else {
    // 相机贴在角色身上（被墙拉到了零距离）：退化成沿瞄准方向打
    const dir = aimDirection(player.yaw, player.pitch);
    aimX = camera.x + dir.x * w.range;
    aimY = camera.y + dir.y * w.range;
    aimZ = camera.z + dir.z * w.range;
  }

  // ── 第二段：枪口 → 瞄准点 ──
  effectiveAim(weapon, player.yaw, player.pitch, _aim);
  computeMuzzle(player, _aim.yaw, _aim.pitch, colliders, _muzzle);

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

  // 扩散加在弹道方向上
  applySpread(_dir, spreadDeg, ctx.rng);

  const hit = castRay(_muzzle, _dir, colliders, entities, w.range, _shotHit);

  const muzzle = { x: _muzzle.x, y: _muzzle.y, z: _muzzle.z };
  const dir = { x: _dir.x, y: _dir.y, z: _dir.z };

  let hitInfo = null;
  if (hit) {
    hitInfo = {
      point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
      normal: { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z },
      surface: hit.surface,
      colliderId: hit.collider ? hit.collider.id : null,
      entityId: hit.entity ? hit.entity.id : null,
      /** 被命中对象的类型：world / ground / entity（实体再带 kind，如 target） */
      kind: hit.entity ? hit.entity.kind : hit.surface,
    };
  }

  events.push(EVENT.FIRE, {
    weaponId: weapon.id,
    muzzle,
    dir,
    spreadDeg,
    hit: hitInfo,
  });

  if (hit) {
    events.push(EVENT.HIT, {
      surface: hit.surface,
      point: hitInfo.point,
      normal: hitInfo.normal,
      colliderId: hitInfo.colliderId,
      entityId: hitInfo.entityId,
      kind: hitInfo.kind,
    });

    if (hit.entity) {
      const result = damageEntity(hit.entity, w.damage, tick);
      if (result) {
        events.push(EVENT.DAMAGE, {
          entityId: hit.entity.id,
          amount: result.dealt,
          point: hitInfo.point,
          hpLeft: hit.entity.hp,
          killed: result.killed,
        });
        if (result.killed) {
          events.push(EVENT.DESTROY, {
            entityId: hit.entity.id,
            kind: hit.entity.kind,
            point: hitInfo.point,
            x: hit.entity.x,
            z: hit.entity.z,
            cause: 'shot',
          });
        }
      }
    }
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
