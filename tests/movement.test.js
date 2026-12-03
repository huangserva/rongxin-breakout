/**
 * 角色移动与碰撞：
 *   - 朝墙连续走 3 秒不穿墙、坐标没有 NaN；
 *   - 朝墙角 45 度走 3 秒不卡死，之后仍能沿墙滑动；
 *   - 贴墙滑行不抖动；
 *   - 加速 / 减速时间符合配置。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { CONFIG, FIXED_DT } from '../src/sim/config.js';
import { isInsideMap } from '../src/sim/level.js';
import { idle, run, walk, randomInput, assertClean, playerPenetrates } from './helpers.js';

const R = CONFIG.player.radius;
const MAX = CONFIG.player.maxSpeed;

test('朝墙连续移动 3 秒：没有穿过去，坐标没有 NaN', () => {
  const cases = [
    // [说明, 起点 x, 起点 z, 世界方向 dx, dz, 撞到的墙面, 墙面位置]
    ['A 区南墙', 0, 4, 0, 1, 'z', 18],
    ['A 区西墙', -8, 17, -1, 0, 'x', -20],
    ['A 区东墙', 5, 17, 1, 0, 'x', 20],
    ['A 区北墙（通道口以西）', -11, -5, 0, -1, 'z', -18],
    ['B 区西墙', -10, -50, -1, 0, 'x', -22],
    ['B 区东墙', 10, -50, 1, 0, 'x', 22],
    ['B 区北墙（通道口以东）', 10, -60, 0, -1, 'z', -68],
    ['B 区南墙（通道口以西）', -8, -45, 0, 1, 'z', -28],
    ['C 区北侧弧墙', 0, -104, 0, -1, 'radial', 20],
    ['C 区东侧弧墙', 6, -97, 1, 0, 'radial', 20],
  ];

  for (const [label, sx, sz, dx, dz, axis, wall] of cases) {
    const game = createGame({ seed: 1 });
    game.teleport(sx, sz, 0);
    const start = game.getState().player;

    // 朝墙走整整 3 秒（180 步）
    const end = run(game, 3, walk(dx, dz, 0), assertClean(assert, game, label));

    assert.ok(
      Number.isFinite(end.player.x) && Number.isFinite(end.player.z),
      `${label}: 坐标出现 NaN`,
    );
    assert.ok(!playerPenetrates(game, end), `${label}: 结束时与碰撞体相交`);
    assert.ok(
      isInsideMap(game.level, end.player.x, end.player.z),
      `${label}: 走出了地图`,
    );

    if (axis === 'radial') {
      // C 区是圆：玩家到圆心的距离不能超过「半径 − 玩家半径 + 弧墙拼接误差」
      const c = game.level.zones.C;
      const dist = Math.hypot(end.player.x - c.cx, end.player.z - c.cz);
      assert.ok(
        dist <= c.r - R + 0.35,
        `${label}: 越过弧墙，到圆心距离 ${dist.toFixed(3)}`,
      );
      assert.ok(dist > c.r - R - 0.35, `${label}: 没走到墙边（${dist.toFixed(3)}）`);
    } else {
      const value = axis === 'x' ? end.player.x : end.player.z;
      const dir = axis === 'x' ? Math.sign(dx) : Math.sign(dz);
      // 玩家圆心应停在「墙面往回退一个半径」的位置
      const stopAt = wall - dir * R;
      assert.ok(
        value * dir <= stopAt * dir + 1e-6,
        `${label}: 穿墙了，${axis} = ${value.toFixed(4)}，墙面在 ${wall}`,
      );
      assert.ok(
        Math.abs(value - stopAt) < 0.05,
        `${label}: 应该停在墙边 ${stopAt}，实际 ${value.toFixed(4)}`,
      );
    }

    // 确实走了不短的距离（说明撞墙前在移动，不是原地不动）
    const moved = Math.hypot(end.player.x - start.x, end.player.z - start.z);
    assert.ok(moved > 5, `${label}: 移动距离过短 ${moved.toFixed(2)}`);
  }
});

test('朝墙角 45 度移动 3 秒：停在墙角、不抖动，之后仍能沿墙滑走（没有卡死）', () => {
  const game = createGame({ seed: 1 });
  // A 区西南角：西墙内表面 x = -20，南墙内表面 z = 18
  game.teleport(-15, 13, 0);

  const trail = [];
  run(game, 3, walk(-1, 1, 0), (i, s) => {
    trail.push({ x: s.player.x, z: s.player.z });
  });

  const atCorner = game.getState().player;
  assert.ok(Number.isFinite(atCorner.x) && Number.isFinite(atCorner.z));
  assert.ok(!playerPenetrates(game), '顶在墙角时穿墙了');
  assert.ok(Math.abs(atCorner.x - (-20 + R)) < 0.02, `没贴到西墙：x = ${atCorner.x}`);
  assert.ok(Math.abs(atCorner.z - (18 - R)) < 0.02, `没贴到南墙：z = ${atCorner.z}`);

  // 最后 1 秒位置完全稳定 = 没有抖动
  const tail = trail.slice(-60);
  for (let i = 1; i < tail.length; i++) {
    const d = Math.hypot(tail[i].x - tail[i - 1].x, tail[i].z - tail[i - 1].z);
    assert.ok(d < 1e-9, `顶在墙角时第 ${i} 步抖动，位移 ${d}`);
  }

  // 没有卡死：改成沿西墙向北走，1 秒内必须明显前进
  const before = game.getState().player;
  run(game, 1, walk(0, -1, 0), assertClean(assert, game, '离开墙角'));
  const after = game.getState().player;
  assert.ok(
    before.z - after.z > 4,
    `离开墙角后沿墙只走了 ${(before.z - after.z).toFixed(3)} 米，疑似卡死`,
  );
  assert.ok(Math.abs(after.x - (-20 + R)) < 0.02, '沿西墙滑动时离开了墙面');

  // 反过来沿南墙向东走，同样能走
  const before2 = game.getState().player;
  run(game, 1, walk(1, 0, 0), assertClean(assert, game, '沿南墙'));
  const after2 = game.getState().player;
  assert.ok(after2.x - before2.x > 4, '沿南墙滑动失败');
});

test('贴墙 45 度斜走：沿墙滑动，垂直墙方向不反向（不抖动）', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 16.5, 0); // A 区南侧，离南墙 1.5 米

  const zs = [];
  const xs = [];
  run(game, 3, walk(-1, 1, 0), (i, s) => {
    zs.push(s.player.z);
    xs.push(s.player.x);
  });

  const end = game.getState().player;
  assert.ok(Math.abs(end.z - (18 - R)) < 1e-6, `应贴住南墙，z = ${end.z}`);
  assert.ok(end.x < -12, `应沿墙向左滑出很远，x = ${end.x}`);

  // 垂直墙方向（z）单调不降：没有任何一帧被推回或来回弹
  for (let i = 1; i < zs.length; i++) {
    assert.ok(zs[i] >= zs[i - 1] - 1e-12, `第 ${i} 步在垂直墙方向回弹了`);
  }
  // 贴稳之后 z 不再变化
  const tail = zs.slice(-60);
  for (let i = 1; i < tail.length; i++) {
    assert.ok(Math.abs(tail[i] - tail[i - 1]) < 1e-9, '贴墙后仍在抖动');
  }
  // 沿墙方向始终在前进
  for (let i = 1; i < xs.length; i++) {
    assert.ok(xs[i] <= xs[i - 1] + 1e-12, `第 ${i} 步沿墙方向停住了`);
  }

  // 沿墙速度应接近 6.5 × cos45°
  const speed = Math.hypot(end.vx, end.vz);
  assert.ok(
    Math.abs(speed - MAX * Math.SQRT1_2) < 0.01,
    `沿墙速度 ${speed.toFixed(4)} 不等于 ${(MAX * Math.SQRT1_2).toFixed(4)}`,
  );
});

test('撞上掩体的棱角：绕过或贴面滑动，不会卡死', () => {
  const game = createGame({ seed: 1 });
  // coverA_3：x[-9.5, -6.5]，z[-2.5, 0.5]，从正对它的角的位置斜着走过去
  game.teleport(-6, 4, 0);

  const trail = [];
  run(game, 3, walk(-1, -1, 0), (i, s) => {
    trail.push({ x: s.player.x, z: s.player.z });
    assert.ok(!playerPenetrates(game, s), `第 ${i} 步穿进掩体`);
  });

  const tail = trail.slice(-30);
  const moved = Math.hypot(tail[tail.length - 1].x - tail[0].x, tail[tail.length - 1].z - tail[0].z);
  assert.ok(moved > 1, `最后半秒几乎没动（${moved.toFixed(3)} 米），疑似卡在棱角上`);
});

test('加速到最大约 0.12 秒，松开约 0.15 秒停下，对角线不超速', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 10, 0);

  // 起步
  const speeds = [];
  for (let i = 0; i < 12; i++) {
    game.step(FIXED_DT, idle({ moveZ: 1 }));
    speeds.push(game.getState().player.speed);
  }
  assert.ok(speeds[0] > 0.8 && speeds[0] < 1.0, `第一步速度 ${speeds[0]}`);
  const reach = speeds.findIndex((v) => v >= MAX - 1e-9);
  assert.ok(reach >= 6 && reach <= 8, `到达最大速度用了 ${reach + 1} 步`);

  // 松开
  const decel = [];
  for (let i = 0; i < 15; i++) {
    game.step(FIXED_DT, idle());
    decel.push(game.getState().player.speed);
  }
  const stop = decel.findIndex((v) => v <= 1e-9);
  assert.ok(stop >= 7 && stop <= 10, `停下用了 ${stop + 1} 步`);
  assert.ok(decel[decel.length - 1] <= 1e-9, '松开后没有停下');

  // 对角线
  const g2 = createGame({ seed: 1 });
  run(g2, 0.5, idle({ moveX: 1, moveZ: 1 }));
  const diag = g2.getState().player.speed;
  assert.ok(Math.abs(diag - MAX) < 1e-9, `对角线速度 ${diag} 超过最大速度`);
});

test('俯仰角被限制在 -35 到 50 度', () => {
  const game = createGame({ seed: 1 });
  game.step(FIXED_DT, idle({ aimPitch: 3 }));
  assert.ok(
    Math.abs(game.getState().player.pitch - (50 * Math.PI) / 180) < 1e-12,
    '向上没有被限制在 50 度',
  );
  game.step(FIXED_DT, idle({ aimPitch: -3 }));
  assert.ok(
    Math.abs(game.getState().player.pitch - (-35 * Math.PI) / 180) < 1e-12,
    '向下没有被限制在 -35 度',
  );
});

test('WASD 相对相机朝向：W 是屏幕前方', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 10, 0);
  run(game, 0.5, idle({ moveZ: 1, aimYaw: 0 }));
  assert.ok(game.getState().player.z < 9, 'aimYaw = 0 时 W 应该朝 -Z 走');

  // 相机右转 90 度（yaw = -π/2 → 朝 +X），W 应该朝 +X 走
  const g2 = createGame({ seed: 1 });
  g2.teleport(0, 10, 0);
  run(g2, 0.5, idle({ moveZ: 1, aimYaw: -Math.PI / 2 }));
  const p = g2.getState().player;
  assert.ok(p.x > 1, `相机朝 +X 时 W 应该朝 +X 走，实际 x = ${p.x}`);
  assert.ok(Math.abs(p.z - 10) < 1e-6, '相机朝 +X 时 W 不应该改变 z');

  // 同一个相机朝向下，D 应该朝屏幕右方（相机朝 +X 看时，右手边是 +Z）
  const g3 = createGame({ seed: 1 });
  g3.teleport(0, 10, 0);
  run(g3, 0.5, idle({ moveX: 1, aimYaw: -Math.PI / 2 }));
  assert.ok(g3.getState().player.z > 11, '相机朝 +X 时 D 应该朝 +Z 走');
});

test('随机乱按 90 秒：始终不穿墙、不出地图、坐标没有 NaN', () => {
  const game = createGame({ seed: 99 });
  const script = randomInput(2026, 90 * 60);
  const { minX, maxX, minZ, maxZ } = game.level.bounds;

  script.forEach((input, i) => {
    game.step(FIXED_DT, input);
    const s = game.getState();
    const p = s.player;
    assert.ok(
      Number.isFinite(p.x) && Number.isFinite(p.z) && Number.isFinite(s.camera.x),
      `第 ${i} 步出现 NaN`,
    );
    assert.ok(!playerPenetrates(game, s), `第 ${i} 步穿墙，位置 (${p.x}, ${p.z})`);
    assert.ok(isInsideMap(game.level, p.x, p.z), `第 ${i} 步走出地图`);
    assert.ok(
      p.x >= minX && p.x <= maxX && p.z >= minZ && p.z <= maxZ,
      `第 ${i} 步超出地图外包框`,
    );
    assert.ok(Math.hypot(p.vx, p.vz) <= MAX + 1e-9, `第 ${i} 步超速`);
  });
});
