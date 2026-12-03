/**
 * 越肩相机：偏移量、防穿墙、竖窗口补偿。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { CONFIG, FIXED_DT } from '../src/sim/config.js';
import { LEVEL, isInsideMap, buildActiveColliders } from '../src/sim/level.js';
import { circleHitsAny, raycast } from '../src/sim/collision.js';
import { computeCamera, portraitProfile, aimDirection } from '../src/sim/camera.js';
import { idle } from './helpers.js';

const CAM = CONFIG.camera;
const DEG = Math.PI / 180;

test('默认偏移：向后 4.2、向右 0.9、向上 1.9 米，视线指向瞄准方向前方的点', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 0, 0); // A 区中央，中轴线，前后左右都空
  game.step(FIXED_DT, idle({ aimYaw: 0, aimPitch: 0, aspect: 16 / 9 }));
  const { player: p, camera: c } = game.getState();

  // 瞄准方向是 -Z：相机在角色身后（+Z）、右侧（+X）、上方
  assert.ok(Math.abs(c.x - (p.x + CAM.right)) < 1e-9, `相机 x = ${c.x}`);
  assert.ok(Math.abs(c.z - (p.z + CAM.back)) < 1e-9, `相机 z = ${c.z}`);
  assert.ok(Math.abs(c.y - CAM.up) < 1e-9, `相机 y = ${c.y}`);
  // distance 是相机到角色身体中心的实际距离
  const expected = Math.hypot(CAM.back, CAM.right, CAM.up - CAM.rayStartHeight);
  assert.ok(Math.abs(c.distance - expected) < 1e-9, `相机距离 ${c.distance}，期望 ${expected}`);

  // 视线落点在瞄准方向上
  assert.ok(Math.abs(c.tx - p.x) < 1e-9);
  assert.ok(Math.abs(c.tz - (p.z - CAM.lookAhead)) < 1e-9);
  assert.ok(Math.abs(c.ty - CAM.up) < 1e-9);
  assert.equal(c.fov, CAM.baseFovDeg);
});

test('瞄准方向：yaw 转动与 pitch 抬头的定义', () => {
  const d0 = aimDirection(0, 0);
  assert.ok(Math.abs(d0.x) < 1e-12 && Math.abs(d0.z + 1) < 1e-12, 'yaw=0 指向 -Z');

  const left = aimDirection(Math.PI / 2, 0);
  assert.ok(Math.abs(left.x + 1) < 1e-12, 'yaw 增大向左（-X）转');

  const up = aimDirection(0, 30 * DEG);
  assert.ok(Math.abs(up.y - 0.5) < 1e-12, 'pitch 为正抬头');
  assert.ok(Math.abs(up.z + Math.cos(30 * DEG)) < 1e-12);
});

test('竖窗口（宽高比 < 1）时相机自动拉远并加大 FOV', () => {
  const wide = portraitProfile(16 / 9);
  const square = portraitProfile(1);
  const tall = portraitProfile(0.5);
  const phone = portraitProfile(0.4);

  assert.equal(wide.fov, CAM.baseFovDeg);
  assert.equal(wide.distanceScale, 1);
  assert.equal(square.fov, CAM.baseFovDeg);
  assert.equal(square.distanceScale, 1);
  assert.equal(tall.fov, CAM.portraitFovDeg);
  assert.equal(tall.distanceScale, CAM.portraitDistanceScale);
  assert.ok(phone.fov >= tall.fov - 1e-9, '更窄的窗口不应该把 FOV 收回去');

  // 实际解算：A 区中央，前后左右都空
  const game = createGame({ seed: 1 });
  game.teleport(0, 0, 0);
  game.step(FIXED_DT, idle({ aspect: 16 / 9 }));
  const a = game.getState().camera;
  game.step(FIXED_DT, idle({ aspect: 0.6 }));
  const b = game.getState().camera;
  assert.ok(b.fov > a.fov, '竖窗口 FOV 应该更大');
  assert.ok(b.distance > a.distance, '竖窗口相机应该更远');

  // 竖窗口下角色仍然在画面内：用「相机 → 角色」的方位角验证
  const p = game.getState().player;
  for (const aspect of [16 / 9, 1, 0.5]) {
    const out = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, fov: 0, distance: 0 };
    computeCamera(p.x, p.z, 0, 0, aspect, [], out);
    const vFov = (out.fov * DEG) / 2;
    const hHalf = Math.atan(Math.tan(vFov) * aspect);
    // 角色中心相对相机的水平偏角
    const dx = p.x - out.x;
    const dz = p.z - out.z;
    const offset = Math.atan2(-dx, -dz);
    assert.ok(
      Math.abs(offset) < hHalf,
      `宽高比 ${aspect}: 角色中心偏出画面（偏角 ${offset.toFixed(3)}，半视野 ${hHalf.toFixed(3)}）`,
    );
  }
});

test('相机不穿墙：被墙挡住时沿连线拉近到墙前', () => {
  const game = createGame({ seed: 1 });
  // 背对南墙站着：相机本来应该在墙外
  game.teleport(0, 17.5, 0);
  game.step(FIXED_DT, idle({ aimYaw: 0, aimPitch: 0, aspect: 16 / 9 }));
  const { camera: c, player: p } = game.getState();

  assert.ok(c.z < 18, `相机钻进了南墙：z = ${c.z}`);
  assert.ok(c.distance < CAM.back, '相机应该被拉近');
  // 背靠墙站着时相机会被拉得很近（甚至贴到角色身上）；
  // 这时表现层会把机体隐藏掉，避免机体糊满画面。这里只要求它没有穿墙。
  assert.ok(c.distance >= 0, '相机距离不能为负');
  // 相机必须落在「身体中心 → 期望位置」这条连线上（沿连线拉近，而不是平移）
  const expectedLen = Math.hypot(CAM.back, CAM.right, CAM.up - CAM.rayStartHeight);
  const frac = c.distance / expectedLen;
  assert.ok(Math.abs(c.x - (p.x + CAM.right * frac)) < 1e-9, '相机不在连线上');
  assert.ok(Math.abs(c.y - (CAM.rayStartHeight + (CAM.up - CAM.rayStartHeight) * frac)) < 1e-9);
  assert.ok(Math.abs(c.z - (p.z + CAM.back * frac)) < 1e-9);

  // 相机、角色之间的连线不穿过墙
  const ox = p.x;
  const oy = CAM.rayStartHeight;
  const oz = p.z;
  const dx = c.x - ox;
  const dy = c.y - oy;
  const dz = c.z - oz;
  const len = Math.hypot(dx, dy, dz);
  const hit = raycast(
    { x: ox, y: oy, z: oz },
    { x: dx / len, y: dy / len, z: dz / len },
    game.getColliders(),
    0,
    { infiniteWalls: true },
  );
  assert.ok(hit >= len - 1e-6, '相机与角色之间还有墙');
});

test('相机在任何位置、任何朝向下都不穿墙、不越过墙顶', () => {
  const colliders = buildActiveColliders(LEVEL, {});
  const walls = colliders.filter((c) => c.kind === 'wall');
  const { radius, height } = CONFIG.player;
  const { minX, maxX, minZ, maxZ } = LEVEL.bounds;

  // 在地图上撒一圈采样点（只取玩家站得住的位置）
  const samples = [];
  for (let x = minX; x <= maxX; x += 1.5) {
    for (let z = minZ; z <= maxZ; z += 1.5) {
      if (!isInsideMap(LEVEL, x, z)) continue;
      if (circleHitsAny(x, z, radius, height, colliders)) continue;
      samples.push({ x, z });
    }
  }
  assert.ok(samples.length > 500, `采样点只有 ${samples.length} 个`);

  const pitches = [
    CONFIG.aim.pitchMinDeg * DEG,
    0,
    CONFIG.aim.pitchMaxDeg * DEG,
  ];
  const out = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, fov: 0, distance: 0 };
  let checked = 0;
  let pulledIn = 0;

  for (const s of samples) {
    for (let k = 0; k < 16; k++) {
      const yaw = (k / 16) * Math.PI * 2 - Math.PI;
      for (const pitch of pitches) {
        for (const aspect of [16 / 9, 0.5]) {
          computeCamera(s.x, s.z, yaw, pitch, aspect, colliders, out);
          checked++;

          // 1) 相机球不能与任何墙体相交（墙体按无限高处理）
          assert.ok(
            !circleHitsAny(out.x, out.z, CAM.radius - 1e-6, 1000, walls),
            `相机穿墙：玩家 (${s.x}, ${s.z}) yaw ${yaw.toFixed(2)} pitch ${pitch.toFixed(2)} → 相机 (${out.x.toFixed(3)}, ${out.y.toFixed(3)}, ${out.z.toFixed(3)})`,
          );
          // 2) 相机必须在地图范围内（不能飞到墙外看到墙外）
          assert.ok(
            isInsideMap(LEVEL, out.x, out.z, 0.3),
            `相机飞出了地图：(${out.x.toFixed(3)}, ${out.z.toFixed(3)})`,
          );
          // 3) 相机不钻地
          assert.ok(out.y >= CAM.minHeight - 1e-9, `相机钻地：y = ${out.y}`);
          // 4) 相机到角色身体中心的连线不被墙体挡住
          const dx = out.x - s.x;
          const dy = out.y - CAM.rayStartHeight;
          const dz = out.z - s.z;
          const len = Math.hypot(dx, dy, dz);
          if (len > 1e-6) {
            const hit = raycast(
              { x: s.x, y: CAM.rayStartHeight, z: s.z },
              { x: dx / len, y: dy / len, z: dz / len },
              walls,
              0,
              { infiniteWalls: true },
            );
            assert.ok(
              hit >= len - 1e-6,
              `相机与角色之间隔着墙：玩家 (${s.x}, ${s.z}) yaw ${yaw.toFixed(2)}`,
            );
          }
          if (out.distance < CAM.back * 0.999) pulledIn++;
        }
      }
    }
  }

  assert.ok(checked > 50000, `只检查了 ${checked} 组`);
  assert.ok(pulledIn > 100, '应该至少有一批采样被墙拉近，否则这个测试没测到东西');
});

test('抬头看到极限时相机也不会钻地', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 0, 0);
  game.step(FIXED_DT, idle({ aimPitch: CONFIG.aim.pitchMaxDeg * DEG, aspect: 16 / 9 }));
  const c = game.getState().camera;
  assert.ok(c.y >= CAM.minHeight - 1e-9, `相机高度 ${c.y}`);
  assert.ok(c.distance < CAM.back, '抬头时相机应该被地面拉近');
  assert.ok(Math.abs(c.ty - (CAM.up + Math.sin(CONFIG.aim.pitchMaxDeg * DEG) * CAM.lookAhead)) < 1e-9);
});
