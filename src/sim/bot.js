/**
 * 测试用的简易机器人：替玩家把一局打完。
 *
 * 用途：
 *   - 自动化测试里跑完整一局（A 区 3 波 → 升级 → B 区 3 波 → 升级 → C 区占位靶），
 *     断言通关时间、波次顺序、闸门状态、全程无 NaN、敌人不在墙内或地图外；
 *   - 截图场景里代打（?god=1 时由它操作 30 秒，再截那一帧）。
 *
 * 它是「无敌」的（createGame({ god: true })），所以只关心怎么把敌人清掉：
 *   - 找目标：先按「距离 + 相机有没有视线」粗排，再对前几个做真实弹道预演，挑第一个真能打中的；
 *   - 走位：保持在合适的距离上；打不到（被掩体 / 矮护栏挡住）时用网格寻路绕过去；
 *   - 瞄准：解出让准星正好指着目标的 aimYaw / aimPitch（相机在右肩后方、被墙拉近时位置还会变，
 *     所以用逻辑层自己的 computeCamera 做不动点迭代）；
 *   - 开火前预演：完全照搬逻辑层开火的两段弹道（准星射线找瞄准点 → 枪口到瞄准点再打一条），
 *     打不到就换瞄准高度（躯干 → 头 → 腰）再试，仍打不到就去走位——不会出现「看得见却一直打护栏」；
 *   - 盾卫：正面打不动时先扔脉冲雷（眩晕期间盾消失），冷却中就绕到它背后；
 *   - 武器：近身换霰弹，盾卫 / Boss 用轨道炮，其余用脉冲步枪；
 *   - Boss：前两个阶段贴着它绕到背后打散热核心（×2），第三阶段胸口核心外露、正面打；
 *     预警带 / 预警圈 / 熔流圈 / 回旋光束都会躲（躲不开就掐点闪避）；
 *   - 整备：闸门开后沿通道走进下一区；升级界面用机器人自己的随机数随机选一张。
 *
 * 纯数学：不碰任何浏览器对象。随机数只用机器人自己的 rng（种子固定），
 * 不消耗逻辑层的 rng，所以「机器人开没开」不会改变逻辑层的随机序列。
 */

import { CONFIG, AIM_PITCH_MIN, AIM_PITCH_MAX } from './config.js';
import { createRng, normalizeSeed } from './rng.js';
import { computeCamera, angleDelta } from './camera.js';
import { computeMuzzle } from './weapon.js';
import { WEAPONS } from './weapons.js';
import { circleHitsAny } from './collision.js';
import { isInsideMap } from './level.js';
import { castRay, hasLineOfSight } from './ray.js';
import { shieldBlocks } from './enemies.js';

const P = CONFIG.player;
const B = CONFIG.boss;
const CELL = 1.0;
/**
 * 绕盾卫转的半径：贴得越近角速度越快（6.5 米/秒 ÷ 1.9 米 ≈ 196°/秒，远快于它 90°/秒的转身），
 * 才绕得到它背后。盾卫半径 0.9 + 玩家半径 0.4，留一点余量。
 */
const ORBIT_RADIUS = 1.9;
/**
 * 绕 Boss 转的半径：Boss 每秒转 60°（1.047 弧度），6.5 米/秒 ÷ 5 米 = 1.3 弧度/秒，
 * 才绕得到它背后；又不能小于机身半径 3.2 + 玩家半径 0.5。
 */
const BOSS_ORBIT_RADIUS = 5.0;
/** 寻路网格里「站得住」的判定半径：玩家半径 + 一点余量 */
const NAV_RADIUS = P.radius + 0.12;
/** 离熔池边缘这么近的格子不走 */
const HAZARD_MARGIN = 0.8;

const _dir = { x: 0, y: 0, z: 0 };

/**
 * @param {object} [options]
 * @param {number} [options.seed] 机器人自己的随机种子（决定选哪个升级等）
 * @param {boolean} [options.useGrenade] 会不会用脉冲雷；默认会
 * @param {boolean} [options.reposition] 清波长时间停滞时是否重新找站位
 * @param {boolean} [options.pickUpgrades] 升级界面是否替玩家选一张；默认会（截图场景里要停在界面上时关掉）
 */
export function createBot(options = {}) {
  return {
    rng: createRng(normalizeSeed(options.seed === undefined ? 0xb07 : options.seed)),
    /** 寻路网格（碰撞体变了就重建） */
    grid: null,
    /** 当前路径（格子中心点）与走到第几个 */
    path: null,
    pathIndex: 0,
    pathGoalX: NaN,
    pathGoalZ: NaN,
    pathAge: 0,
    /** 横向游走的方向与换向倒计时 */
    strafe: 1,
    strafeTimer: 0,
    /** 脉冲雷：0 没在扔 / 1 按住 / 2 松手 */
    grenadePhase: 0,
    /** 会不会用脉冲雷（关掉就只剩「绕到盾卫背后」这一招，测试里用） */
    useGrenade: options.useGrenade !== false,
    /** 升级界面会不会自己选（关掉就停在界面上，等玩家 / 截图） */
    pickUpgrades: options.pickUpgrades !== false,
    recovery: options.reposition ? { wave: '', remaining: 0, since: 0, goal: null } : null,
    /** 绕盾卫转的方向：+1 / -1，0 = 还没定（按「离它背后更近的那一侧」选） */
    orbitDir: 0,
    orbitTargetId: null,
    /** 想用的武器 id */
    wantWeapon: 'pulseRifle',
    /** 半自动武器的扳机：一步按、下一步松 */
    semiFlip: true,
    /** 步枪点射：扩散大了就暂停开火 */
    burstPause: false,
    /** 上一次解出来的瞄准角（同一目标的下一步从这里热启动，几次迭代就收敛） */
    aim: { yaw: 0, pitch: 0 },
    aimTargetId: null,
    /** 卡住检测 */
    stuckTime: 0,
    stuckX: 0,
    stuckZ: 0,
    /** 统计（测试里可以读） */
    stats: { upgrades: [], grenades: 0, shotsAtGuard: 0 },
  };
}

function inHazard(level, x, z, margin) {
  const list = level.hazards;
  if (!list) return false;
  for (let i = 0; i < list.length; i++) {
    const hz = list[i];
    if (x > hz.minX - margin && x < hz.maxX + margin && z > hz.minZ - margin && z < hz.maxZ + margin) {
      return true;
    }
  }
  return false;
}

// ───────────────────────── 寻路 ─────────────────────────

function buildGrid(level, colliders) {
  const b = level.bounds;
  const cols = Math.ceil((b.maxX - b.minX) / CELL);
  const rows = Math.ceil((b.maxZ - b.minZ) / CELL);
  const count = cols * rows;
  const blocked = new Uint8Array(count);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = b.minX + (c + 0.5) * CELL;
      const z = b.minZ + (r + 0.5) * CELL;
      blocked[r * cols + c] =
        !isInsideMap(level, x, z, NAV_RADIUS) ||
        circleHitsAny(x, z, NAV_RADIUS, P.height, colliders) ||
        inHazard(level, x, z, HAZARD_MARGIN)
          ? 1
          : 0;
    }
  }
  return {
    minX: b.minX,
    minZ: b.minZ,
    cols,
    rows,
    count,
    blocked,
    colliders,
    parent: new Int32Array(count),
    stamp: new Int32Array(count),
    queue: new Int32Array(count),
    stampId: 0,
  };
}

function cellIndex(grid, x, z) {
  let c = Math.floor((x - grid.minX) / CELL);
  let r = Math.floor((z - grid.minZ) / CELL);
  if (c < 0) c = 0;
  else if (c >= grid.cols) c = grid.cols - 1;
  if (r < 0) r = 0;
  else if (r >= grid.rows) r = grid.rows - 1;
  return r * grid.cols + c;
}

function cellCenter(grid, index, out) {
  out.x = grid.minX + ((index % grid.cols) + 0.5) * CELL;
  out.z = grid.minZ + (Math.floor(index / grid.cols) + 0.5) * CELL;
  return out;
}

/** 离某个格子最近的可走格子（它自己可走就返回自己） */
function nearestFree(grid, index) {
  if (!grid.blocked[index]) return index;
  const c0 = index % grid.cols;
  const r0 = Math.floor(index / grid.cols);
  let best = -1;
  let bestD = Infinity;
  for (let dr = -4; dr <= 4; dr++) {
    for (let dc = -4; dc <= 4; dc++) {
      const c = c0 + dc;
      const r = r0 + dr;
      if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) continue;
      const i = r * grid.cols + c;
      if (grid.blocked[i]) continue;
      const d = dc * dc + dr * dr;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  }
  return best;
}

const _a = { x: 0, z: 0 };
const _b = { x: 0, z: 0 };

/**
 * 网格 BFS：从 (sx, sz) 到 (gx, gz) 的路径（格子中心点序列）。
 * 走不到返回 null。
 */
function findPath(grid, sx, sz, gx, gz) {
  const start = nearestFree(grid, cellIndex(grid, sx, sz));
  const goal = nearestFree(grid, cellIndex(grid, gx, gz));
  if (start < 0 || goal < 0) return null;
  if (start === goal) return [cellCenter(grid, goal, { x: 0, z: 0 })];

  grid.stampId += 1;
  const stamp = grid.stampId;
  const { cols, rows, blocked, parent, queue } = grid;
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  grid.stamp[start] = stamp;
  parent[start] = -1;
  let found = false;

  while (head < tail && !found) {
    const cur = queue[head++];
    const cc = cur % cols;
    const cr = Math.floor(cur / cols);
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const c = cc + dc;
        const r = cr + dr;
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
        const next = r * cols + c;
        if (blocked[next] || grid.stamp[next] === stamp) continue;
        // 斜着走不许切墙角
        if (dr !== 0 && dc !== 0 && (blocked[cr * cols + c] || blocked[r * cols + cc])) continue;
        grid.stamp[next] = stamp;
        parent[next] = cur;
        queue[tail++] = next;
        if (next === goal) {
          found = true;
          break;
        }
      }
      if (found) break;
    }
  }
  if (!found) return null;

  const path = [];
  for (let i = goal; i !== -1; i = parent[i]) path.push(cellCenter(grid, i, { x: 0, z: 0 }));
  path.reverse();
  return path;
}

/** 从 (x, z) 沿方向 (dx, dz) 走一段会不会撞墙或踩进熔池 */
function stepFree(level, colliders, x, z, dx, dz, dist) {
  const steps = Math.max(1, Math.ceil(dist / 0.4));
  for (let i = 1; i <= steps; i++) {
    const px = x + (dx * dist * i) / steps;
    const pz = z + (dz * dist * i) / steps;
    if (!isInsideMap(level, px, pz, 0)) return false;
    if (circleHitsAny(px, pz, NAV_RADIUS, P.height, colliders)) return false;
    if (inHazard(level, px, pz, 0.35)) return false;
  }
  return true;
}

/** 直线路径是否通畅 */
function lineFree(level, colliders, x0, z0, x1, z1) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  if (len < 1e-6) return true;
  return stepFree(level, colliders, x0, z0, (x1 - x0) / len, (z1 - z0) / len, len);
}

/**
 * 算出朝 (gx, gz) 走的方向（世界坐标单位向量，写进 out.x / out.z）。
 * 直线不通就走网格路径。走不到时 out 保持 0。
 */
function steerToward(bot, level, colliders, x, z, gx, gz, h, out) {
  out.x = 0;
  out.z = 0;
  const dx = gx - x;
  const dz = gz - z;
  const len = Math.hypot(dx, dz);
  if (len < 0.05) return false;

  if (lineFree(level, colliders, x, z, gx, gz)) {
    out.x = dx / len;
    out.z = dz / len;
    bot.path = null;
    return true;
  }

  bot.pathAge += h;
  const goalMoved = Math.hypot(gx - bot.pathGoalX, gz - bot.pathGoalZ);
  if (!bot.path || goalMoved > 1.5 || bot.pathAge > 0.6 || bot.grid.colliders !== colliders) {
    if (!bot.grid || bot.grid.colliders !== colliders) bot.grid = buildGrid(level, colliders);
    bot.path = findPath(bot.grid, x, z, gx, gz);
    bot.pathIndex = 0;
    bot.pathGoalX = gx;
    bot.pathGoalZ = gz;
    bot.pathAge = 0;
  }
  if (!bot.path || bot.path.length === 0) return false;

  // 跳过已经走到的路点；提前多看一格，让拐弯更顺
  while (bot.pathIndex < bot.path.length - 1) {
    const wp = bot.path[bot.pathIndex];
    if (Math.hypot(wp.x - x, wp.z - z) > 0.75) break;
    bot.pathIndex += 1;
  }
  const wp = bot.path[bot.pathIndex];
  const wx = wp.x - x;
  const wz = wp.z - z;
  const wl = Math.hypot(wx, wz);
  if (wl < 0.05) return false;
  out.x = wx / wl;
  out.z = wz / wl;
  return true;
}

/** 绕盾或追逐炮手停滞时，沿可走路径换到同区的另一个位置。 */
function reposition(bot, state, level, colliders, h, out) {
  const { recovery } = bot;
  const { director, time, player } = state;
  const wave = `${director.zone}${director.wave}`;
  if (wave !== recovery.wave || director.remaining !== recovery.remaining) {
    Object.assign(recovery, { wave, remaining: director.remaining, since: time, goal: null });
  }
  if (!recovery.goal && time - recovery.since >= 14) {
    const points = level.spawns[director.zone].enemies.filter((point) => {
      const distance = Math.hypot(player.x - point.x, player.z - point.z);
      return distance >= 7 && distance <= 20;
    });
    recovery.goal = bot.rng.pick(points) ?? level.spawns[director.zone].player;
    recovery.since = time;
    bot.orbitTargetId = null;
  }
  const goal = recovery.goal;
  if (!goal) return false;
  if (time - recovery.since >= 5 || Math.hypot(player.x - goal.x, player.z - goal.z) < 1.5) {
    recovery.goal = null;
    recovery.since = time;
    return false;
  }
  return steerToward(bot, level, colliders, player.x, player.z, goal.x, goal.z, h, out);
}

// ───────────────────────── 瞄准与命中预演 ─────────────────────────

/**
 * 目标身上的瞄准点高度（占身高的比例）。
 * 先打躯干；枪口只有 1 米高，矮护栏 / 矮掩体会挡住打向躯干的子弹，
 * 这时改打头（弹道更高，能越过去），再不行就打腰。
 */
const AIM_FRACTIONS = [0.55, 0.85, 0.3];

function aimPointY(e, fraction) {
  if (e.kind === 'guard') return e.height * 0.5;
  return Math.max(0.35, e.height * fraction);
}

/** 是不是该打的东西（敌人或 Boss） */
function isHostile(e) {
  return e.faction === 'enemy';
}

const _bt = { x: 0, y: 0, z: 0 };

/**
 * Boss 的瞄准点（世界坐标）：
 *   - 在它背后：瞄背部散热核心（×2）；
 *   - 第三阶段在它正面：瞄外露的胸口核心（×2）；
 *   - 其余：瞄机身正面偏上（避开正面的钻头，钻头只有 ×0.5）。
 */
function bossAimTarget(e, p, out) {
  const b = e.boss;
  const fx = -Math.sin(b.yaw);
  const fz = -Math.cos(b.yaw);
  const dx = p.x - e.x;
  const dz = p.z - e.z;
  const len = Math.hypot(dx, dz) || 1;
  const fwd = (dx * fx + dz * fz) / len;
  if (fwd < -0.45) {
    out.x = e.x + fx * B.backCore.forward;
    out.y = B.backCore.up;
    out.z = e.z + fz * B.backCore.forward;
  } else if (b.phase >= 3 && fwd > 0.3) {
    out.x = e.x + fx * B.chestCore.forward;
    out.y = B.chestCore.up + 0.3;
    out.z = e.z + fz * B.chestCore.forward;
  } else {
    out.x = e.x;
    out.y = B.height * 0.78;
    out.z = e.z;
  }
  return out;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

const _cam = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, fov: 0, distance: 0 };
const _muzzle = { x: 0, y: 0, z: 0 };
const _v = { x: 0, y: 0, z: 0 };
/** 枪口 → 瞄准点 的方向：上一次预演留下的，判能量盾用 */
const _w = { x: 0, y: 0, z: 0 };
const _hitA = {
  t: 0,
  point: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 0 },
  surface: '',
  collider: null,
  entity: null,
};
const _hitB = {
  t: 0,
  point: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 0 },
  surface: '',
  collider: null,
  entity: null,
};
/** 穿透武器预演时只测目标本身（沿途别的敌人挡不住光束） */
const _one = [null];
const _solved = { yaw: 0, pitch: 0 };

/**
 * 解出让准星射线正好指着世界里某个点所需的瞄准角（写入 out.yaw / out.pitch）。
 *
 * 准星射线 = 从相机位置指向「脚底 + 瞄准方向 × lookAhead」的那一点；相机在右肩后上方，
 * 贴墙时还会被拉近，所以这里直接用逻辑层的 computeCamera 做不动点迭代：
 * 按当前角度算出相机位置 → 让射线指向目标 → 得到新角度 → 再算，直到收敛。
 *
 * @param {object} p 玩家状态（只用 x / z）
 * @param {Array} colliders
 * @param {number} aimBlend 精确瞄准过渡量
 * @param {{yaw:number,pitch:number}|null} warm 上一次的解（同一目标热启动），没有就冷启动
 */
function solveAim(p, colliders, aimBlend, tx, ty, tz, out, warm, aspect, distanceScale) {
  let yaw;
  let pitch;
  if (warm) {
    yaw = warm.yaw;
    pitch = warm.pitch;
  } else {
    yaw = Math.atan2(-(tx - p.x), -(tz - p.z));
    pitch = Math.atan2(ty - 1.2, Math.hypot(tx - p.x, tz - p.z));
  }
  for (let i = 0; i < 16; i++) {
    computeCamera(p.x, p.z, yaw, pitch, aspect, colliders, _cam, aimBlend, CONFIG.camera.baseFovDeg, distanceScale);
    const dx = tx - _cam.x;
    const dy = ty - _cam.y;
    const dz = tz - _cam.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) break;
    const ny = Math.atan2(-dx, -dz);
    const np = Math.asin(clamp(dy / len, -1, 1));
    const k = i < 12 ? 1 : 0.5;
    let cameraYaw = yaw;
    let cameraPitch = pitch;
    if (distanceScale > 1) {
      const vx = _cam.tx - _cam.x;
      const vy = _cam.ty - _cam.y;
      const vz = _cam.tz - _cam.z;
      cameraYaw = Math.atan2(-vx, -vz);
      cameraPitch = Math.atan2(vy, Math.hypot(vx, vz));
    }
    const dyaw = angleDelta(cameraYaw, ny) * k;
    const dpitch = (np - cameraPitch) * k;
    yaw += dyaw;
    pitch += dpitch;
    if (Math.abs(dyaw) < 1e-6 && Math.abs(dpitch) < 1e-6) break;
  }
  out.yaw = yaw;
  out.pitch = clamp(pitch, AIM_PITCH_MIN, AIM_PITCH_MAX);
  return out;
}

/**
 * 预演一发零扩散的射击：照搬逻辑层开火的两段弹道
 * （① 准星射线找瞄准点 → ② 枪口 → 瞄准点再打一条），返回这一发最先打到的实体；打不到返回 null。
 * 预演不消耗随机数、不改任何状态。
 */
function simulateShot(p, colliders, entities, weaponId, yaw, pitch, aimBlend, aspect, distanceScale) {
  const def = WEAPONS[weaponId];

  // ① 准星射线：相机 → 视线落点方向
  computeCamera(p.x, p.z, yaw, pitch, aspect, colliders, _cam, aimBlend, CONFIG.camera.baseFovDeg, distanceScale);
  let dx = _cam.tx - _cam.x;
  let dy = _cam.ty - _cam.y;
  let dz = _cam.tz - _cam.z;
  let len = Math.hypot(dx, dy, dz);
  if (len < 1e-9) return null;
  _v.x = dx / len;
  _v.y = dy / len;
  _v.z = dz / len;
  const camHit = castRay(_cam, _v, colliders, entities, def.range, _hitA);
  let ax;
  let ay;
  let az;
  if (camHit) {
    ax = camHit.point.x;
    ay = camHit.point.y;
    az = camHit.point.z;
  } else {
    ax = _cam.x + _v.x * def.range;
    ay = _cam.y + _v.y * def.range;
    az = _cam.z + _v.z * def.range;
  }

  // ② 枪口 → 瞄准点
  computeMuzzle(p, yaw, pitch, colliders, _muzzle, def);
  dx = ax - _muzzle.x;
  dy = ay - _muzzle.y;
  dz = az - _muzzle.z;
  len = Math.hypot(dx, dy, dz);
  if (len < 1e-9) return null;
  _w.x = dx / len;
  _w.y = dy / len;
  _w.z = dz / len;
  const hit = castRay(_muzzle, _w, colliders, entities, def.range, _hitB);
  return hit ? hit.entity : null;
}

/**
 * 为一个目标做开火预演，结果写进 out：
 *   reach  这一发真能打到敌人（没被墙 / 掩体 / 护栏挡住）
 *   shield 打得到，但会被能量盾挡下（盾卫正对着）
 *   yaw / pitch  准星指着目标所需的瞄准角（预演里用过的最后一个）
 */
function planShot(bot, state, colliders, target, weaponId, out, aspect) {
  const p = state.player;
  let entities = state.entities;
  if (WEAPONS[weaponId].pierce) {
    _one[0] = target;
    entities = _one;
  }
  const warm = bot.aimTargetId === target.id ? bot.aim : null;
  const isBoss = target.kind === 'boss';
  if (isBoss) bossAimTarget(target, p, _bt);
  const tx = isBoss ? _bt.x : target.x;
  const tz = isBoss ? _bt.z : target.z;
  out.reach = false;
  out.shield = false;
  for (let i = 0; i < AIM_FRACTIONS.length; i++) {
    const ty = isBoss ? _bt.y : aimPointY(target, AIM_FRACTIONS[i]);
    solveAim(p, colliders, p.aimBlend, tx, ty, tz, _solved, warm, aspect, state.bossZoom);
    if (i === 0) {
      bot.aim.yaw = _solved.yaw;
      bot.aim.pitch = _solved.pitch;
    }
    out.yaw = _solved.yaw;
    out.pitch = _solved.pitch;
    const entity = simulateShot(p, colliders, entities, weaponId, _solved.yaw, _solved.pitch, p.aimBlend, aspect, state.bossZoom);
    if (entity && isHostile(entity)) {
      out.reach = true;
      out.shield = shieldBlocks(entity, _w.x, _w.y, _w.z);
      break;
    }
  }
  bot.aimTargetId = target.id;
  return out;
}

/** 这个距离上该用哪把枪（带一点回差，免得在霰弹 / 步枪之间来回换） */
function weaponFor(bot, e, dist) {
  if (e.kind === 'guard' || e.kind === 'boss') return 'railCannon';
  if (bot.wantWeapon === 'slagShotgun' && dist <= 8) return 'slagShotgun';
  if (dist < 5.5) return 'slagShotgun';
  return 'pulseRifle';
}

// ───────────────────────── 决策 ─────────────────────────

const _move = { x: 0, z: 0 };
const _input = {};
const _plan = { reach: false, shield: false, yaw: 0, pitch: 0 };
/** 候选目标池（复用对象，免得每步分配） */
const _cand = [];
/** 最多对前几个候选做真实弹道预演 */
const MAX_PLAN = 3;

/**
 * 让机器人走一步：返回可以直接喂给 game.step() 的输入对象（复用同一个对象）。
 * 遇到升级界面会直接替玩家选一张（game.chooseUpgrade），再返回输入。
 *
 * @param {object} bot createBot() 的返回值
 * @param {object} game createGame() 的返回值
 * @param {number} [h] 逻辑步长
 * @returns {object} 输入
 */
export function botInput(bot, game, h = 1 / 60, aspect = 16 / 9) {
  const state = game.getState();
  const level = game.level;
  const colliders = game.getColliders();
  const p = state.player;
  const d = state.director;
  const input = _input;
  input.aspect = aspect;
  input.aimYaw = p.yaw;
  input.aimPitch = p.pitch;
  input.moveX = 0;
  input.moveZ = 0;
  input.fire = false;
  input.firePressed = false;
  input.aim = false;
  input.dodge = false;
  input.reload = false;
  input.weaponSlot = 0;
  input.weaponCycle = 0;
  input.grenade = false;
  input.grenadeReleased = false;

  // 升级界面：随机选一张（关掉自动选择时停在界面上）
  if (d.phase === 'upgrade' && d.offer) {
    if (!bot.pickUpgrades) return input;
    const index = bot.rng.int(0, d.offer.length - 1);
    const picked = game.chooseUpgrade(index);
    if (picked) bot.stats.upgrades.push(picked.id);
    return input;
  }
  if (p.dead) return input;

  // 横向游走：每隔一小会儿换个方向
  bot.strafeTimer -= h;
  if (bot.strafeTimer <= 0) {
    bot.strafe = bot.rng.chance(0.5) ? 1 : -1;
    bot.strafeTimer = 1.1 + bot.rng.next() * 0.9;
  }

  // ── 选目标 ──
  // 粗排：按「距离 + 相机有没有视线 + 盾卫正对着」打分。
  // 精查：按顺序对前几个候选做真实弹道预演，挑第一个真能打中的。
  const cam = state.camera;
  let n = 0;
  for (let i = 0; i < state.entities.length; i++) {
    const e = state.entities[i];
    if (!e.alive || !isHostile(e) || e.boss?.invulnerable) continue;
    const dist = Math.hypot(e.x - p.x, e.z - p.z);
    let score = dist;
    if (!hasLineOfSight(cam.x, cam.y, cam.z, e.x, e.height * 0.55, e.z, colliders)) score += 20;
    // Boss 是主要目标：小怪在 8 米开外时先打 Boss
    if (e.kind === 'boss' && dist < 30) score -= 8;
    if (e.kind === 'guard') {
      const dx = e.x - p.x;
      const dz = e.z - p.z;
      const dl = Math.hypot(dx, dz) || 1;
      if (shieldBlocks(e, dx / dl, 0, dz / dl)) score += 6;
    }
    let c = _cand[n];
    if (!c) {
      c = { e: null, score: 0, dist: 0 };
      _cand[n] = c;
    }
    c.e = e;
    c.score = score;
    c.dist = dist;
    n += 1;
  }
  // 小数组插入排序（敌人最多 16 个）
  for (let i = 1; i < n; i++) {
    const c = _cand[i];
    let k = i - 1;
    while (k >= 0 && _cand[k].score > c.score) {
      _cand[k + 1] = _cand[k];
      k -= 1;
    }
    _cand[k + 1] = c;
  }

  let target = null;
  let targetDist = 0;
  for (let i = 0; i < n && i < MAX_PLAN; i++) {
    const e = _cand[i].e;
    planShot(bot, state, colliders, e, weaponFor(bot, e, _cand[i].dist), _plan, aspect);
    if (_plan.reach) {
      target = e;
      targetDist = _cand[i].dist;
      break;
    }
  }
  if (!target && n > 0) {
    // 一个都打不到：朝排第一的那个走位（预演结果里的角度留作瞄准方向）
    target = _cand[0].e;
    targetDist = _cand[0].dist;
    planShot(bot, state, colliders, target, weaponFor(bot, target, targetDist), _plan, aspect);
  }

  let moveX = 0;
  let moveZ = 0;
  /** 调试 / 测试用：这一步的预演结果 */
  bot.lastPlan = _plan;
  bot.lastTargetId = target ? target.id : null;

  if (target) {
    const dx = target.x - p.x;
    const dz = target.z - p.z;
    const dist = targetDist || 1e-6;
    const ux = dx / dist;
    const uz = dz / dist;
    const isGuard = target.kind === 'guard';
    const isBoss = target.kind === 'boss';
    const reach = _plan.reach;
    const shield = _plan.shield;

    // 压枪：输入的是「意图」，实际瞄准角 = 意图 + 后坐偏移。连射时后坐会把子弹越抬越高，
    // 所以要把当前的后坐偏移从解出来的瞄准角里扣掉。
    input.aimYaw = _plan.yaw - p.recoilYaw;
    input.aimPitch = clamp(_plan.pitch - p.recoilPitch, AIM_PITCH_MIN, AIM_PITCH_MAX);

    // ── 武器：近身霰弹，盾卫 / 占位靶轨道炮，其余步枪 ──
    const want = weaponFor(bot, target, dist);
    bot.wantWeapon = want;
    if (state.arsenal.current !== want && !state.arsenal.switching) {
      input.weaponSlot = state.arsenal.slots.findIndex((s) => s.id === want) + 1;
    }

    // ── 走位 ──
    const hold = isBoss || isGuard ? 11 : target.kind === 'gunner' ? 13.5 : want === 'slagShotgun' ? 4 : 9;
    if (isBoss) {
      const b = target.boss;
      if (b.phase < 3) {
        // 前两个阶段：贴着它绕到背后打散热核心（×2）。它被撞晕时原地输出（×1.5）。
        if (bot.orbitTargetId !== target.id) {
          bot.orbitTargetId = target.id;
          bot.orbitDir = 0;
        }
        if (b.mode !== 'stunned') {
          const a = Math.atan2(p.z - target.z, p.x - target.x);
          if (bot.orbitDir === 0) {
            const fx = -Math.sin(b.yaw);
            const fz = -Math.cos(b.yaw);
            let diff = Math.atan2(-fz, -fx) - a;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            bot.orbitDir = diff >= 0 ? 1 : -1;
          }
          const radial = clamp((dist - BOSS_ORBIT_RADIUS) / 1.2, -1, 1);
          moveX = -Math.sin(a) * bot.orbitDir - Math.cos(a) * radial;
          moveZ = Math.cos(a) * bot.orbitDir - Math.sin(a) * radial;
        }
      } else if (dist > 14) {
        // 第三阶段：胸口核心外露，正面就能打 ×2 —— 保持 11 米左右
        moveX = ux;
        moveZ = uz;
      } else if (dist < 9) {
        moveX = -ux;
        moveZ = -uz;
      }
    } else if (isGuard) {
      // 盾卫：正面打不动。先扔脉冲雷（眩晕期间盾消失），同时贴着它绕圈——
      // 绕到侧后方（盾挡不住）就边绕边蓄力轨道炮，不停下来（停下来它 90°/秒就转回来了）。
      // 被眩晕时它转不了身：站定输出。
      const stunned = target.stunLeft > 0.25;
      if (shield && !stunned && bot.useGrenade && state.grenade.ready && dist < 13 && bot.grenadePhase === 0) {
        bot.grenadePhase = 1;
        bot.stats.grenades += 1;
      }
      if (bot.orbitTargetId !== target.id) {
        bot.orbitTargetId = target.id;
        bot.orbitDir = 0;
      }
      if (!stunned) {
        // 机器人相对盾卫的方位角 a；往「它背后」更近的那一侧转，之后一直朝这个方向绕
        const a = Math.atan2(p.z - target.z, p.x - target.x);
        if (bot.orbitDir === 0) {
          const fx = -Math.sin(target.ai.yaw);
          const fz = -Math.cos(target.ai.yaw);
          let diff = Math.atan2(-fz, -fx) - a;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          bot.orbitDir = diff >= 0 ? 1 : -1;
        }
        const radial = clamp((dist - ORBIT_RADIUS) / 1.2, -1, 1);
        moveX = -Math.sin(a) * bot.orbitDir - Math.cos(a) * radial;
        moveZ = Math.cos(a) * bot.orbitDir - Math.sin(a) * radial;
      }
    } else if (!reach) {
      // 打不到（被掩体 / 矮护栏挡住）：绕过去
      if (steerToward(bot, level, colliders, p.x, p.z, target.x, target.z, h, _move)) {
        moveX = _move.x;
        moveZ = _move.z;
      }
    } else if (dist > hold + 2) {
      // 打得中但太远：靠近
      moveX = ux;
      moveZ = uz;
    } else if (dist < 2.2 && !isGuard && !isBoss) {
      // 被贴脸：略微后退，免得和敌人挤在一起
      moveX = -ux * 0.5;
      moveZ = -uz * 0.5;
    }
    // 其余情况站定打：移动会放大扩散，站着不动命中率最高

    // ── 脉冲雷：按住一步（出预览），下一步松手（出手）──
    if (bot.grenadePhase === 1) {
      input.grenade = true;
      bot.grenadePhase = 2;
    } else if (bot.grenadePhase === 2) {
      bot.grenadePhase = 0;
    }

    // ── 开火：预演能打中、且没被能量盾挡着 ──
    const w = state.weapon;
    const slot = state.arsenal.slots.find((s) => s.id === state.arsenal.current);
    const ready = !state.arsenal.switching && slot && !w.reloading;
    if (reach && !shield && ready) {
      if (isGuard) bot.stats.shotsAtGuard += 1;
      if (w.id === 'railCannon') {
        // 轨道炮：按住蓄力，蓄满后下一步松手
        input.fire = !(w.charging && w.chargeFull);
        if (slot.magazine === 0) input.reload = true;
      } else if (slot.magazine > 0) {
        if (w.id === 'pulseRifle') {
          // 步枪点射：连射扩散攒到 1 度就停一下，等它回落到 0.4 度再打（远距离命中率更高）
          if (w.bloom >= 1) bot.burstPause = true;
          else if (w.bloom <= 0.4) bot.burstPause = false;
          input.fire = !bot.burstPause;
        } else {
          // 半自动（霰弹）要一下一下扣：按住不放只打第一发
          input.fire = bot.semiFlip;
          bot.semiFlip = !bot.semiFlip;
        }
      } else {
        input.reload = true;
      }
    }
  } else if (d.phase === 'travel' && d.nextZone) {
    // 闸门已开：走进下一区
    const goal = level.spawns[d.nextZone].player;
    if (steerToward(bot, level, colliders, p.x, p.z, goal.x, goal.z, h, _move)) {
      moveX = _move.x;
      moveZ = _move.z;
    }
  } else if (d.phase === 'intermission' || d.phase === 'countdown') {
    // 间歇：提前走到通往下一区的闸门前等着
    const gate = nextGate(level, d.zone);
    if (gate && steerToward(bot, level, colliders, p.x, p.z, 0, gate.z + 5, h, _move)) {
      moveX = _move.x;
      moveZ = _move.z;
    }
  }

  if (bot.recovery && target && d.phase === 'wave' && reposition(bot, state, level, colliders, h, _move)) {
    moveX = _move.x;
    moveZ = _move.z;
  }
  // ── Boss 战：预警 / 熔流圈 / 光束优先于输出 ──
  if (state.boss && bossEvade(bot, state, h, _move)) {
    moveX = _move.x;
    moveZ = _move.z;
    if (bot.wantDodge) input.dodge = true;
  }
  bot.wantDodge = false;

  // ── 移动方向：撞墙 / 踩熔池就换个角度 ──
  const ml = Math.hypot(moveX, moveZ);
  if (ml > 1e-6) {
    moveX /= ml;
    moveZ /= ml;
    if (!stepFree(level, colliders, p.x, p.z, moveX, moveZ, 0.9)) {
      let found = false;
      for (const turn of [0.6, -0.6, 1.2, -1.2, 1.9, -1.9, 2.6, -2.6]) {
        const c = Math.cos(turn);
        const s = Math.sin(turn);
        const rx = moveX * c - moveZ * s;
        const rz = moveX * s + moveZ * c;
        if (stepFree(level, colliders, p.x, p.z, rx, rz, 0.9)) {
          moveX = rx;
          moveZ = rz;
          found = true;
          break;
        }
      }
      if (!found) {
        moveX = 0;
        moveZ = 0;
      }
      bot.strafe = -bot.strafe;
      // 绕盾卫时撞墙：换个方向绕
      if (bot.lastTargetId !== null && bot.orbitTargetId === bot.lastTargetId) bot.orbitDir = -bot.orbitDir;
    }
  }

  // ── 卡住检测：想走却 1 秒没挪窝，换个游走方向 ──
  if (ml > 1e-6) {
    bot.stuckTime += h;
    if (bot.stuckTime >= 1) {
      if (Math.hypot(p.x - bot.stuckX, p.z - bot.stuckZ) < 0.3) bot.strafe = -bot.strafe;
      bot.stuckTime = 0;
      bot.stuckX = p.x;
      bot.stuckZ = p.z;
    }
  } else {
    bot.stuckTime = 0;
    bot.stuckX = p.x;
    bot.stuckZ = p.z;
  }

  // 世界方向 → 相对相机的输入（W = 屏幕前方）
  const yaw = p.yaw;
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  input.moveX = moveX * cosY - moveZ * sinY;
  input.moveZ = -moveX * sinY - moveZ * cosY;
  return input;
}

// ───────────────────────── Boss 战：躲避 ─────────────────────────

/**
 * Boss 战里的躲避：需要躲时把一个世界方向的移动向量写进 out 并返回 true。
 * 需要掐点闪避时置 bot.wantDodge（由 botInput 转成 input.dodge）。
 *
 * 优先级靠权重叠加：熔流圈 / 预警圈 / 冲撞带 / 光束同时存在时，方向是它们的几何和。
 */
function bossEvade(bot, state, h, out) {
  const bs = state.boss;
  const b = bs.boss;
  const p = state.player;
  if (b.mode === 'dormant' || b.mode === 'dead') return false;
  // 演出期间（登场 / 转阶段 / 击败）玩家不会受伤，不用躲
  if (b.cinematic) return false;

  const dx = p.x - bs.x;
  const dz = p.z - bs.z;
  const dist = Math.hypot(dx, dz) || 1;
  const ux = dx / dist;
  const uz = dz / dist;
  let ex = 0;
  let ez = 0;
  let weight = 0;

  // 1) 熔流预警圈 / 灼烧区：往圈外走
  for (let i = 0; i < b.hazards.length; i++) {
    const hz = b.hazards[i];
    const hx = p.x - hz.x;
    const hzz = p.z - hz.z;
    const hd = Math.hypot(hx, hzz);
    if (hd >= hz.radius + P.radius + 0.7) continue;
    if (hd > 1e-3) {
      ex += (hx / hd) * 3;
      ez += (hzz / hd) * 3;
    } else {
      ex += 3;
    }
    weight += 3;
    if (hz.kind === 'warn' && hz.progress > 0.8) bot.wantDodge = true;
  }

  // 2) 前摇预警
  const t = b.telegraph;
  if (t) {
    if (t.type === 'lane') {
      // 冲撞预警带：垂直于带子，往离得近的那一侧跑
      const along = dx * t.dirX + dz * t.dirZ;
      const lateral = dx * -t.dirZ + dz * t.dirX;
      if (along > -1 && along < t.length + 1 && Math.abs(lateral) < t.width / 2 + P.radius + 0.8) {
        const side = lateral >= 0 ? 1 : -1;
        ex += -t.dirZ * side * 4;
        ez += t.dirX * side * 4;
        weight += 4;
        if (t.progress > 0.75) bot.wantDodge = true;
      }
    } else if (t.type === 'circle') {
      // 震地：往圈外跑，来不及就闪避
      if (dist < t.radius + P.radius + 0.6) {
        ex += ux * 4;
        ez += uz * 4;
        weight += 4;
        if (t.progress > 0.55) bot.wantDodge = true;
      }
    } else if (t.type === 'fan') {
      // 扇形弹幕：横向游走（弹丸之间有缝）
      const rel = Math.abs(angleDelta(b.yaw, Math.atan2(-dx, -dz)));
      if (rel < (t.arcDeg * Math.PI) / 360 + 0.15 && dist > t.inner - 0.5 && dist < t.outer + 0.5) {
        ex += -uz * bot.strafe * 2;
        ez += ux * bot.strafe * 2;
        weight += 2;
      }
    }
  }

  // 3) 冲撞执行中：预警带已经清掉，从招式的运行时数据里取方向
  if (b.mode === 'active' && b.moveId === 'charge' && b.charge) {
    const c = b.charge;
    const rx = p.x - c.startX;
    const rz = p.z - c.startZ;
    const along = rx * c.dirX + rz * c.dirZ;
    const lateral = rx * -c.dirZ + rz * c.dirX;
    if (along > c.traveled - 2 && Math.abs(lateral) < B.moves.charge.laneWidth / 2 + P.radius + 1) {
      const side = lateral >= 0 ? 1 : -1;
      ex += -c.dirZ * side * 5;
      ez += c.dirX * side * 5;
      weight += 5;
    }
  }

  // 4) 回旋光束：顺着它转的方向跑；快扫到身上时用闪避的无敌穿过去
  if (b.beam) {
    const bm = b.beam;
    const bearing = Math.atan2(-dx, -dz);
    let gap = Infinity;
    for (let i = 0; i < 2; i++) {
      const a = i === 0 ? bm.angle : bm.angle + Math.PI;
      const ax = -Math.sin(a);
      const az = -Math.cos(a);
      // 被柱子挡住的光束照不到玩家
      if (dx * ax + dz * az > (i === 0 ? bm.lenA : bm.lenB) + P.radius) continue;
      // 光束还要转多少度才扫到玩家（按光束旋转的方向量）
      let g = angleDelta(bearing, a) * bm.dir;
      if (g < 0) g += Math.PI * 2;
      if (g < gap) gap = g;
    }
    if (gap < 1.2) {
      ex += -Math.cos(bearing) * bm.dir * 3;
      ez += Math.sin(bearing) * bm.dir * 3;
      weight += 3;
      if (gap < 0.22) bot.wantDodge = true;
    }
  }

  if (weight <= 0) return false;
  const len = Math.hypot(ex, ez);
  if (len < 1e-6) return false;
  out.x = ex / len;
  out.z = ez / len;
  return true;
}

function nextGate(level, zone) {
  const order = ['A', 'B', 'C'];
  const next = order[order.indexOf(zone) + 1];
  if (!next) return null;
  for (const g of level.gates) {
    if (g.corridor === `${zone}${next}`) return g;
  }
  return null;
}
