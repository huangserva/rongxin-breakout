/**
 * 测试辅助：构造输入、跑固定步长的模拟。
 * 这里没有任何断言，断言都在各个 *.test.js 里。
 */

import { FIXED_DT, CONFIG } from '../src/sim/config.js';
import { createRng } from '../src/sim/rng.js';
import { circleHitsAny } from '../src/sim/collision.js';
import { aimDirection } from '../src/sim/camera.js';

/** 一份「什么都不按」的输入 */
export function idle(extra = {}) {
  return {
    moveX: 0,
    moveZ: 0,
    aimYaw: 0,
    aimPitch: 0,
    fire: false,
    aim: false,
    dodge: false,
    ...extra,
  };
}

/**
 * 跑 seconds 秒。input 可以是对象，也可以是 (stepIndex) => 对象。
 * onStep(i, state) 每一步之后调用。
 */
export function run(game, seconds, input, onStep) {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    game.step(FIXED_DT, typeof input === 'function' ? input(i) : input);
    if (onStep) onStep(i, game.getState());
  }
  return game.getState();
}

/**
 * 把「朝世界方向 (dx, dz) 走」换算成 moveX / moveZ。
 * 输入层的 WASD 是相对相机朝向的，所以要给定 aimYaw 才能换算。
 */
export function moveToward(dx, dz, aimYaw = 0) {
  const len = Math.hypot(dx, dz) || 1;
  const wx = dx / len;
  const wz = dz / len;
  const s = Math.sin(aimYaw);
  const c = Math.cos(aimYaw);
  return { moveX: c * wx - s * wz, moveZ: -s * wx - c * wz };
}

/** 朝世界方向 (dx, dz) 走的完整输入 */
export function walk(dx, dz, aimYaw = 0, aimPitch = 0) {
  return idle({ ...moveToward(dx, dz, aimYaw), aimYaw, aimPitch });
}

/**
 * 一串固定的输入：每隔 interval 秒切换一次，segments 是 [持续秒数, 输入片段] 列表。
 * 返回 (stepIndex) => 输入。
 */
export function scripted(segments, interval = 0.1) {
  const per = Math.max(1, Math.round(interval / FIXED_DT));
  const timeline = [];
  for (const [seconds, patch] of segments) {
    const count = Math.max(1, Math.round(seconds / FIXED_DT));
    for (let i = 0; i < count; i++) timeline.push(patch);
  }
  return (stepIndex) => {
    const seg = timeline[Math.min(timeline.length - 1, Math.floor(stepIndex / per))];
    return idle(seg);
  };
}

/**
 * 路点跟随：瞄准方向固定为 aimYaw，每一步朝当前路点走，走到就换下一个。
 * 返回 { input(i), done, steps }。
 */
export function waypointScript(game, waypoints, aimYaw = 0, reach = 0.05) {
  let index = 0;
  let steps = 0;

  function input() {
    // 走到的路点直接跳过（可能一帧内连续到好几个）
    while (index < waypoints.length) {
      const p = game.getState().player;
      const t = waypoints[index];
      if (Math.hypot(t.x - p.x, t.z - p.z) > reach) break;
      index += 1;
    }
    if (index >= waypoints.length) return idle({ aimYaw });
    const p = game.getState().player;
    const t = waypoints[index];
    steps += 1;
    return walk(t.x - p.x, t.z - p.z, aimYaw);
  }

  return {
    input,
    get done() {
      return index >= waypoints.length;
    },
    get steps() {
      return steps;
    },
  };
}

/**
 * 用确定性随机数发生器造一串「乱按」的输入（测试确定性与鲁棒性用）。
 */
export function randomInput(seed, steps) {
  const rng = createRng(seed);
  const list = [];
  let yaw = 0;
  let pitch = 0;
  for (let i = 0; i < steps; i++) {
    if (i % 30 === 0) {
      yaw += rng.range(-1.2, 1.2);
      pitch = rng.range(-1.0, 1.0);
    }
    list.push({
      moveX: rng.int(-1, 1),
      moveZ: rng.int(-1, 1),
      aimYaw: yaw,
      aimPitch: pitch,
      fire: rng.chance(0.3),
      aim: rng.chance(0.2),
      dodge: rng.chance(0.1),
      aspect: rng.range(0.4, 2.2),
    });
  }
  return list;
}

/** 玩家圆是否与任何生效碰撞体相交 */
export function playerPenetrates(game, state = game.getState()) {
  const { radius, height } = CONFIG.player;
  return circleHitsAny(
    state.player.x,
    state.player.z,
    radius - 1e-6,
    height,
    game.getColliders(),
  );
}

/** 断言：整个过程没有 NaN、没有穿墙 */
export function assertClean(assert, game, label) {
  return (i, state) => {
    const p = state.player;
    assert.ok(
      Number.isFinite(p.x) && Number.isFinite(p.z) && Number.isFinite(p.vx) && Number.isFinite(p.vz),
      `${label}: 第 ${i} 步坐标出现非数值 (${p.x}, ${p.z})`,
    );
    assert.ok(
      !playerPenetrates(game, state),
      `${label}: 第 ${i} 步玩家与碰撞体相交，位置 (${p.x.toFixed(4)}, ${p.z.toFixed(4)})`,
    );
  };
}

/**
 * 算出「让准星正好指着世界里的某个点」所需的 aimYaw / aimPitch。
 *
 * 准星方向不是瞄准方向本身：相机在角色身后偏右上方，准星射线从相机出发指向视线落点，
 *   视线落点 − 相机位置 = 瞄准方向 × (lookAhead + back) − 右向量 × right
 * 所以要解一个小方程组。这里用解析解 + 几次迭代（相机位置本身又依赖瞄准角）。
 *
 * @param {object} game
 * @param {number} tx 目标点 x
 * @param {number} ty 目标点 y
 * @param {number} tz 目标点 z
 * @param {number} [iterations] 迭代次数
 * @returns {{aimYaw: number, aimPitch: number}} 可以直接塞进输入
 */
export function aimAt(game, tx, ty, tz, iterations = 12) {
  const cam = CONFIG.camera;
  const ads = CONFIG.weapon.ads;
  const p = game.getState().player;
  const k = p.aimBlend;
  const back = cam.back + (ads.back - cam.back) * k;
  const right = cam.right + (ads.right - cam.right) * k;
  const up = cam.up + (ads.up - cam.up) * k;
  const L = cam.lookAhead + back;
  const A = Math.hypot(L, right);

  // 先用「从角色身体指向目标」的方向做初值
  let yaw = Math.atan2(-(tx - p.x), -(tz - p.z));
  let pitch = Math.atan2(ty - up, Math.hypot(tx - p.x, tz - p.z));

  for (let i = 0; i < iterations; i++) {
    const dir = aimDirection(yaw, pitch);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const cx = p.x - dir.x * back + rx * right;
    const cy = up - dir.y * back;
    const cz = p.z - dir.z * back + rz * right;

    let ux = tx - cx;
    let uy = ty - cy;
    let uz = tz - cz;
    const ulen = Math.hypot(ux, uy, uz);
    if (ulen < 1e-9) break;
    ux /= ulen;
    uy /= ulen;
    uz /= ulen;

    // 解析解：见上面注释里的方程组
    const sinPitch = Math.max(-1, Math.min(1, (uy * A) / L));
    const cp = Math.sqrt(Math.max(0, 1 - sinPitch * sinPitch));
    const det = cp * cp * L * L + right * right;
    if (det < 1e-9) break;
    const s = (A * (-ux * cp * L + right * uz)) / det;
    const c = (A * (-cp * L * uz - right * ux)) / det;
    yaw = Math.atan2(s, c);
    pitch = Math.asin(sinPitch);
  }

  return { aimYaw: yaw, aimPitch: pitch };
}

/** 把某个实体摆到指定位置并冻结（测试用） */
export function freezeEntity(game, id, x, z) {
  game.placeEntity(id, x, z, { motion: { type: 'static' } });
}

/** 收集一段时间内产生的全部事件 */
export function collectEvents(game, seconds, input, onStep) {
  const steps = Math.round(seconds / FIXED_DT);
  const all = [];
  for (let i = 0; i < steps; i++) {
    const inp = typeof input === 'function' ? input(i) : input;
    game.step(FIXED_DT, inp);
    const events = game.drainEvents();
    for (const e of events) all.push({ ...e, step: i });
    if (onStep) onStep(i, game.getState(), events);
  }
  return all;
}
