/**
 * 逻辑层入口：持有全部游戏状态，对外只有三个东西：
 *
 *   const game = createGame(options)
 *   game.step(dt, input)     // 推进一个固定步长
 *   game.getState()          // 读状态快照（表现层只读它）
 *
 * 这一层是纯 JavaScript：不碰浏览器全局对象（窗口、文档、画布），不 import 任何渲染代码，
 * 也不使用运行时的非确定性随机源 —— 同一个种子 + 同一串输入必然得到完全相同的结果。
 */

import { CONFIG, FIXED_DT, AIM_PITCH_MIN, AIM_PITCH_MAX } from './config.js';
import { createRng, normalizeSeed } from './rng.js';
import { LEVEL, zoneAt, buildActiveColliders } from './level.js';
import { moveCircle } from './collision.js';
import { computeCamera, wrapAngle } from './camera.js';

const DEFAULT_ASPECT = 16 / 9;

function num(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * @param {object} [options]
 * @param {number} [options.seed] 随机种子
 * @param {'A'|'B'|'C'} [options.startZone] 玩家从哪个区域的出生点开始
 * @param {object} [options.level] 关卡数据，默认用 LEVEL
 */
export function createGame(options = {}) {
  const level = options.level || LEVEL;
  const seed = normalizeSeed(
    options.seed === undefined ? CONFIG.sim.defaultSeed : options.seed,
  );
  const startZone =
    options.startZone && level.spawns[options.startZone] ? options.startZone : 'A';
  const rng = createRng(seed);

  // 闸门状态是可变的规则数据；变化时重建生效碰撞体
  const gateOpen = {};
  for (const gate of level.gates) gateOpen[gate.id] = gate.open;
  let colliders = buildActiveColliders(level, gateOpen);

  const spawn = level.spawns[startZone].player;

  const player = {
    x: spawn.x,
    y: 0,
    z: spawn.z,
    prevX: spawn.x,
    prevY: 0,
    prevZ: spawn.z,
    vx: 0,
    vz: 0,
    /** 水平速度大小 */
    speed: 0,
    /** 身体朝向（= 瞄准偏航角） */
    yaw: spawn.yaw,
    prevYaw: spawn.yaw,
    /** 瞄准俯仰角 */
    pitch: 0,
    prevPitch: 0,
    /** 累计走过的距离（表现层用它驱动腿部摆动） */
    distance: 0,
    /** 本步是否碰到东西 */
    touching: false,
  };

  const camera = computeCamera(
    player.x,
    player.z,
    player.yaw,
    player.pitch,
    DEFAULT_ASPECT,
    colliders,
    { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, fov: 0, distance: 0 },
  );
  const cameraPrev = { ...camera };

  let zone = zoneAt(level, player.x, player.z);
  let tick = 0;

  // 本步收到的输入快照（本步不消费 fire / aim / dodge，只如实记录，留给后续步骤）
  const intent = {
    moveX: 0,
    moveZ: 0,
    fire: false,
    aim: false,
    dodge: false,
  };

  function step(dt, input = {}) {
    const h = clamp(num(dt, FIXED_DT), 0, CONFIG.sim.maxDt);
    if (h <= 0) return;

    player.prevX = player.x;
    player.prevY = player.y;
    player.prevZ = player.z;
    player.prevYaw = player.yaw;
    player.prevPitch = player.pitch;
    cameraPrev.x = camera.x;
    cameraPrev.y = camera.y;
    cameraPrev.z = camera.z;
    cameraPrev.tx = camera.tx;
    cameraPrev.ty = camera.ty;
    cameraPrev.tz = camera.tz;
    cameraPrev.fov = camera.fov;

    // ── 瞄准 ──
    const yaw = wrapAngle(num(input.aimYaw, player.yaw));
    const pitch = clamp(
      num(input.aimPitch, player.pitch),
      AIM_PITCH_MIN,
      AIM_PITCH_MAX,
    );
    player.yaw = yaw;
    player.pitch = pitch;

    // ── 移动意图：WASD 相对相机朝向（W = 屏幕前方） ──
    let mx = clamp(num(input.moveX, 0), -1, 1);
    let mz = clamp(num(input.moveZ, 0), -1, 1);
    const ml = Math.hypot(mx, mz);
    if (ml > 1) {
      mx /= ml;
      mz /= ml;
    }
    intent.moveX = mx;
    intent.moveZ = mz;
    intent.fire = input.fire === true;
    intent.aim = input.aim === true;
    intent.dodge = input.dodge === true;

    // 前向量 (-sin yaw, -cos yaw)，右向量 (cos yaw, -sin yaw)
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const wishX = cosY * mx - sinY * mz;
    const wishZ = -sinY * mx - cosY * mz;

    // ── 加减速：速度向量朝目标速度线性逼近 ──
    const { maxSpeed, accelTime, decelTime } = CONFIG.player;
    const targetVx = wishX * maxSpeed;
    const targetVz = wishZ * maxSpeed;
    const rate = (ml > 1e-6 ? maxSpeed / accelTime : maxSpeed / decelTime) * h;
    const dvx = targetVx - player.vx;
    const dvz = targetVz - player.vz;
    const dv = Math.hypot(dvx, dvz);
    if (dv <= rate) {
      player.vx = targetVx;
      player.vz = targetVz;
    } else {
      player.vx += (dvx / dv) * rate;
      player.vz += (dvz / dv) * rate;
    }

    // ── 位移 + 碰撞（推出 + 沿墙滑动） ──
    const startX = player.x;
    const startZ = player.z;
    const hit = moveCircle(
      player,
      CONFIG.player.radius,
      CONFIG.player.height,
      colliders,
      player.vx * h,
      player.vz * h,
      CONFIG.player,
    );
    const movedX = player.x - startX;
    const movedZ = player.z - startZ;
    if (hit) {
      // 用实际位移反推速度：贴墙时速度自动只剩沿墙分量，松开后也从真实速度开始减速
      player.vx = movedX / h;
      player.vz = movedZ / h;
    }
    const moved = Math.hypot(movedX, movedZ);
    player.distance += moved;
    player.speed = Math.hypot(player.vx, player.vz);
    player.touching = hit;

    // ── 相机 ──
    computeCamera(
      player.x,
      player.z,
      player.yaw,
      player.pitch,
      num(input.aspect, DEFAULT_ASPECT),
      colliders,
      camera,
    );

    zone = zoneAt(level, player.x, player.z);
    tick += 1;
  }

  /** 状态快照。表现层只读它，不要改它。 */
  function getState() {
    return {
      tick,
      time: tick * FIXED_DT,
      seed,
      rngState: rng.state,
      startZone,
      player: { ...player },
      camera: { ...camera },
      cameraPrev: { ...cameraPrev },
      zone: { ...zone },
      gates: { ...gateOpen },
      intent: { ...intent },
    };
  }

  /** 开 / 关一道闸门（后续步骤用） */
  function setGate(id, open) {
    if (!(id in gateOpen)) return;
    const next = open === true;
    if (gateOpen[id] === next) return;
    gateOpen[id] = next;
    colliders = buildActiveColliders(level, gateOpen);
  }

  /** 直接把玩家放到某处（调试与测试用） */
  function teleport(x, z, yaw) {
    player.x = x;
    player.z = z;
    player.vx = 0;
    player.vz = 0;
    player.prevX = x;
    player.prevZ = z;
    if (Number.isFinite(yaw)) {
      player.yaw = wrapAngle(yaw);
      player.prevYaw = player.yaw;
    }
    computeCamera(
      player.x,
      player.z,
      player.yaw,
      player.pitch,
      DEFAULT_ASPECT,
      colliders,
      camera,
    );
    Object.assign(cameraPrev, camera);
    zone = zoneAt(level, player.x, player.z);
  }

  return {
    step,
    getState,
    setGate,
    teleport,
    /** 静态关卡数据 */
    level,
    /** 逻辑层自己的随机数发生器 */
    rng,
    /** 当前参与碰撞的碰撞体（测试用） */
    getColliders: () => colliders,
  };
}
