/**
 * 逻辑层入口：持有全部游戏状态，对外只有这几个东西：
 *
 *   const game = createGame(options)
 *   game.step(dt, input)     // 推进一个固定步长
 *   game.getState()          // 读状态快照（表现层只读它）
 *   game.drainEvents()       // 取走本步产生的事件（表现层与音频层读后即清空）
 *
 * 这一层是纯 JavaScript：不碰浏览器全局对象（窗口、文档、画布），不 import 任何渲染代码，
 * 也不使用运行时的非确定性随机源 —— 同一个种子 + 同一串输入必然得到完全相同的结果。
 *
 * 一个逻辑步的顺序：
 *   瞄准 → 输入意图 → 精确瞄准过渡 → 闪避冲刺 → 常规移动 → 相机 → 武器 → 实体
 */

import { CONFIG, FIXED_DT, AIM_PITCH_MIN, AIM_PITCH_MAX } from './config.js';
import { createRng, normalizeSeed } from './rng.js';
import { LEVEL, zoneAt, buildActiveColliders } from './level.js';
import { moveCircle } from './collision.js';
import { computeCamera, wrapAngle, aimDirection } from './camera.js';
import { createEventQueue } from './events.js';
import { createWeapon, stepWeapon, effectiveAim } from './weapon.js';
import { createDodge, stepDodge, snapshotDodge } from './dodge.js';
import { createEntity, updateEntity, snapshotEntity } from './entities.js';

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
    /** 水平速度大小（不含闪避冲刺，冲刺期间为 0） */
    speed: 0,
    /** 身体朝向（= 瞄准偏航角，不含后坐） */
    yaw: spawn.yaw,
    prevYaw: spawn.yaw,
    /** 瞄准俯仰角（不含后坐） */
    pitch: 0,
    prevPitch: 0,
    /** 累计走过的距离（表现层用它驱动腿部摆动） */
    distance: 0,
    /** 本步是否碰到东西 */
    touching: false,
    /** 无敌标记：闪避起步后的一小段时间为 true，后续敌人伤害要尊重它 */
    invulnerable: false,
    /** 精确瞄准的过渡量 0..1 */
    aimBlend: 0,
    /** 后坐偏移合计（弧度）：表现层算有效朝向你直接用 yaw + recoilYaw */
    recoilYaw: 0,
    recoilPitch: 0,
  };

  const weapon = createWeapon();
  const dodge = createDodge();
  const events = createEventQueue();

  /** 可受伤实体（靶机；后面的敌人也在这里） */
  const entities = [];
  (level.targets || []).forEach((def, index) => {
    entities.push(
      createEntity({ kind: 'target', faction: 'neutral', respawn: true, ...def }, index),
    );
  });

  const _aim = { yaw: 0, pitch: 0 };

  const camera = computeCamera(
    player.x,
    player.z,
    player.yaw,
    player.pitch,
    DEFAULT_ASPECT,
    colliders,
    { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, fov: 0, distance: 0 },
    0,
  );
  const cameraPrev = { ...camera };

  let zone = zoneAt(level, player.x, player.z);
  let tick = 0;

  // 本步收到的输入快照
  const intent = {
    moveX: 0,
    moveZ: 0,
    fire: false,
    aim: false,
    dodge: false,
    reload: false,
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

    // ── 瞄准（玩家意图，不含后坐） ──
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
    intent.reload = input.reload === true;

    // 前向量 (-sin yaw, -cos yaw)，右向量 (cos yaw, -sin yaw)
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const wishX = cosY * mx - sinY * mz;
    const wishZ = -sinY * mx - cosY * mz;

    // ── 精确瞄准过渡：右键按住时平滑拉近，松开平滑复原 ──
    const ads = CONFIG.weapon.ads;
    const aimTarget = intent.aim ? 1 : 0;
    const aimRate = h / ads.blendTime;
    player.aimBlend += clamp(aimTarget - player.aimBlend, -aimRate, aimRate);
    if (player.aimBlend < 0) player.aimBlend = 0;
    if (player.aimBlend > 1) player.aimBlend = 1;

    // ── 闪避冲刺：触发判定 + 本步冲刺位移 ──
    const dashing = stepDodge(
      dodge,
      {
        dodge: intent.dodge,
        wishX,
        wishZ,
        forwardX: -sinY,
        forwardZ: -cosY,
        player,
        colliders,
      },
      h,
      events,
    );
    player.invulnerable = dodge.invulnerableLeft > 0;

    // ── 常规移动：加减速 + 带碰撞的位移（冲刺期间由冲刺接管） ──
    if (dashing) {
      player.vx = 0;
      player.vz = 0;
      player.speed = 0;
      player.touching = false;
      player.distance += Math.hypot(player.x - player.prevX, player.z - player.prevZ);
    } else {
      const { maxSpeed, accelTime, decelTime } = CONFIG.player;
      // 精确瞄准时移动速度降为 moveFactor（60%）
      const speedLimit = maxSpeed * (1 + (ads.moveFactor - 1) * player.aimBlend);
      const targetVx = wishX * speedLimit;
      const targetVz = wishZ * speedLimit;
      const rate = (ml > 1e-6 ? speedLimit / accelTime : maxSpeed / decelTime) * h;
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
      player.distance += Math.hypot(movedX, movedZ);
      player.speed = Math.hypot(player.vx, player.vz);
      player.touching = hit;
    }

    // ── 相机：用含后坐的有效瞄准角 ──
    effectiveAim(weapon, player.yaw, player.pitch, _aim);
    player.recoilYaw = _aim.yaw - player.yaw;
    player.recoilPitch = _aim.pitch - player.pitch;
    computeCamera(
      player.x,
      player.z,
      _aim.yaw,
      _aim.pitch,
      num(input.aspect, DEFAULT_ASPECT),
      colliders,
      camera,
      player.aimBlend,
    );

    // ── 武器 ──
    stepWeapon(
      weapon,
      {
        fire: intent.fire,
        reload: intent.reload,
        moving: player.speed > CONFIG.weapon.spread.moveSpeedThreshold,
        aiming: player.aimBlend > 0.5,
        player,
        camera,
        colliders,
        entities,
        rng,
      },
      h,
      tick,
      events,
    );

    // ── 实体 ──
    for (let i = 0; i < entities.length; i++) {
      updateEntity(entities[i], h, tick, events);
    }

    // ── 后坐偏移：本步开火产生的后坐立刻反映到状态里（相机在武器之前算，
    //    所以画面上的后坐会晚一帧出现，正好让上抬有一个极短的起步） ──
    effectiveAim(weapon, player.yaw, player.pitch, _aim);
    player.recoilYaw = _aim.yaw - player.yaw;
    player.recoilPitch = _aim.pitch - player.pitch;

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
      weapon: { ...weapon },
      dodge: snapshotDodge(dodge),
      entities: entities.map(snapshotEntity),
    };
  }

  /** 取走本步积攒的全部事件并清空（表现层与音频层每帧调一次） */
  function drainEvents() {
    return events.drain();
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
    effectiveAim(weapon, player.yaw, player.pitch, _aim);
    computeCamera(
      player.x,
      player.z,
      _aim.yaw,
      _aim.pitch,
      DEFAULT_ASPECT,
      colliders,
      camera,
      player.aimBlend,
    );
    Object.assign(cameraPrev, camera);
    zone = zoneAt(level, player.x, player.z);
  }

  /**
   * 把某个实体直接放到某处（测试用：摆靶机、冻结运动）。
   * @param {string} id 实体 id
   * @param {number} x
   * @param {number} z
   * @param {object} [patch] 其它要改的字段
   */
  function placeEntity(id, x, z, patch) {
    const e = entities.find((item) => item.id === id);
    if (!e) return false;
    e.x = x;
    e.z = z;
    e.prevX = x;
    e.prevZ = z;
    if (patch) Object.assign(e, patch);
    return true;
  }

  /** 瞄准方向（单位向量），供表现层与测试用 */
  function aimDir(out = { x: 0, y: 0, z: 0 }) {
    effectiveAim(weapon, player.yaw, player.pitch, _aim);
    return aimDirection(_aim.yaw, _aim.pitch, out);
  }

  return {
    step,
    getState,
    drainEvents,
    setGate,
    teleport,
    placeEntity,
    aimDir,
    /** 静态关卡数据 */
    level,
    /** 逻辑层自己的随机数发生器 */
    rng,
    /** 当前参与碰撞的碰撞体（测试用） */
    getColliders: () => colliders,
    /** 实体列表（测试用；表现层请读 getState().entities） */
    getEntities: () => entities,
    /** 武器状态（测试用） */
    getWeapon: () => weapon,
  };
}
