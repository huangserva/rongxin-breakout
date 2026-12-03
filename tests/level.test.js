/**
 * 关卡数据校验：尺寸、掩体数量、通道宽度、出生点、连通性与封闭性。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { LEVEL, isInsideMap, zoneAt, buildActiveColliders } from '../src/sim/level.js';
import { CONFIG } from '../src/sim/config.js';
import { circleHitsAny, colliderGap } from '../src/sim/collision.js';

const R = CONFIG.player.radius;
const H = CONFIG.player.height;

const byKind = (kind) => LEVEL.colliders.filter((c) => c.kind === kind);
const byZone = (zone) => LEVEL.colliders.filter((c) => c.zone === zone);

test('三个区域的形状与尺寸符合设定', () => {
  const { A, B, C } = LEVEL.zones;
  assert.equal(A.shape, 'rect');
  assert.equal(A.maxX - A.minX, 40);
  assert.equal(A.maxZ - A.minZ, 36);
  assert.equal(B.shape, 'rect');
  assert.equal(B.maxX - B.minX, 44);
  assert.equal(B.maxZ - B.minZ, 40);
  assert.equal(C.shape, 'circle');
  assert.equal(C.r, 20);

  // 整体沿 -Z 推进：A 在 +Z 端，C 在 -Z 端
  assert.ok(A.minZ > B.maxZ, 'A 区应该在 B 区的 +Z 侧');
  assert.ok(B.minZ > C.cz + C.r - 1e-9, 'B 区应该在 C 区的 +Z 侧');
  assert.deepEqual(LEVEL.forward, { x: 0, z: -1 });
});

test('两条通道宽 6、长 8，并各有一道默认打开的闸门', () => {
  assert.equal(LEVEL.corridors.length, 2);
  for (const corridor of LEVEL.corridors) {
    assert.equal(corridor.maxX - corridor.minX, 6, `${corridor.id} 宽度`);
    assert.equal(corridor.maxZ - corridor.minZ, 8, `${corridor.id} 长度`);
  }
  assert.deepEqual(
    LEVEL.corridors.map((c) => c.id),
    ['AB', 'BC'],
  );

  assert.equal(LEVEL.gates.length, 2);
  for (const gate of LEVEL.gates) {
    assert.equal(gate.open, true, `${gate.id} 本步应该默认打开`);
    const corridor = LEVEL.corridors.find((c) => c.id === gate.corridor);
    assert.ok(corridor, `${gate.id} 应该属于一条通道`);
    // 闸门在通道正中，门板横跨整个通道宽度
    assert.ok(Math.abs(gate.z - (corridor.minZ + corridor.maxZ) / 2) < 1e-9);
    assert.equal(gate.door.minX, corridor.minX);
    assert.equal(gate.door.maxX, corridor.maxX);
  }

  // 通道正中间是空的：闸门打开时净宽 6 米
  for (const corridor of LEVEL.corridors) {
    const midZ = (corridor.minZ + corridor.maxZ) / 2;
    const open = buildActiveColliders(LEVEL, {});
    assert.ok(
      !circleHitsAny(0, midZ, R, H, open),
      `${corridor.id} 通道中点被挡住`,
    );
  }
});

test('A 区：四周有墙，8–10 个大小不一的集装箱掩体', () => {
  const walls = byZone('A').filter((c) => c.kind === 'wall');
  assert.ok(walls.length >= 4, 'A 区至少四面墙');
  const covers = byZone('A').filter((c) => c.kind === 'cover');
  assert.ok(
    covers.length >= 8 && covers.length <= 10,
    `A 区掩体数量 ${covers.length} 不在 8–10`,
  );

  // 大小不一：至少 3 种不同的占地尺寸
  const sizes = new Set(covers.map((c) => `${(c.maxX - c.minX).toFixed(2)}x${(c.maxZ - c.minZ).toFixed(2)}`));
  assert.ok(sizes.size >= 3, `掩体尺寸只有 ${sizes.size} 种`);
});

test('B 区：6–8 根圆柱、若干矮墙，中央 10×10 熔池危险区', () => {
  const pillars = byZone('B').filter((c) => c.kind === 'pillar');
  assert.ok(pillars.length >= 6 && pillars.length <= 8, `B 区圆柱数量 ${pillars.length}`);
  for (const p of pillars) {
    assert.equal(p.type, 'cyl');
  }
  const lows = byZone('B').filter((c) => c.kind === 'lowwall');
  assert.ok(lows.length >= 2, 'B 区应该有几段矮墙');
  for (const w of lows) {
    assert.ok(w.y1 <= 1.2, '矮墙高度应该在 1 米左右');
  }

  assert.equal(LEVEL.hazards.length, 1);
  const pool = LEVEL.hazards[0];
  assert.equal(pool.zone, 'B');
  assert.equal(pool.maxX - pool.minX, 10);
  assert.equal(pool.maxZ - pool.minZ, 10);
  const b = LEVEL.zones.B;
  assert.ok(Math.abs((pool.minX + pool.maxX) / 2 - (b.minX + b.maxX) / 2) < 1e-9);
  assert.ok(Math.abs((pool.minZ + pool.maxZ) / 2 - (b.minZ + b.maxZ) / 2) < 1e-9);
});

test('B 区熔池围栏：贴着熔池外沿的一圈矮栏杆，正南正北各留一个 3 米缺口', () => {
  const poolX = LEVEL.hazards[0];
  const rails = byZone('B').filter((c) => c.kind === 'rail');
  assert.equal(rails.length, 6, '围栏应该是 6 段（东西两整段 + 南北各两段）');
  for (const r of rails) {
    assert.equal(r.type, 'box');
    assert.ok(r.y1 <= 1.2, '围栏高度应该在 1.1 米左右，子弹要能越过去');
    // 围栏不能伸进熔池（hazard）范围里
    const overlapsPool =
      r.minX < poolX.maxX && r.maxX > poolX.minX && r.minZ < poolX.maxZ && r.maxZ > poolX.minZ;
    assert.ok(!overlapsPool, `${r.id} 伸进了熔池范围`);
  }
  // 南北两侧的缺口：x ∈ [-1.5, 1.5]
  const south = rails.filter((r) => r.id.startsWith('railB_south')).sort((p, q) => p.minX - q.minX);
  assert.equal(south.length, 2);
  assert.equal(south[0].maxX, -1.5);
  assert.equal(south[1].minX, 1.5);
  const north = rails.filter((r) => r.id.startsWith('railB_north')).sort((p, q) => p.minX - q.minX);
  assert.equal(north.length, 2);
  assert.equal(north[0].maxX, -1.5);
  assert.equal(north[1].minX, 1.5);
});

test('C 区：圆形场地，一圈墙段，4 根对称的半径 1.2 圆柱', () => {
  const walls = byZone('C').filter((c) => c.kind === 'wall');
  assert.ok(walls.length >= 40, `C 区墙段数量 ${walls.length} 太少`);
  const c = LEVEL.zones.C;

  // 墙段围成的圆：每个墙段中心都在半径 20 附近
  for (const w of walls) {
    const cx = (w.minX + w.maxX) / 2;
    const cz = (w.minZ + w.maxZ) / 2;
    const dist = Math.hypot(cx - c.cx, cz - c.cz);
    assert.ok(dist > c.r && dist < c.r + 2, `墙段离圆心 ${dist.toFixed(2)}`);
  }

  const pillars = byZone('C').filter((p) => p.kind === 'pillar');
  assert.equal(pillars.length, 4);
  for (const p of pillars) {
    assert.equal(p.r, 1.2);
  }
  // 对称：到圆心的距离都相等，且两两关于圆心对称
  const dists = pillars.map((p) => Math.hypot(p.x - c.cx, p.z - c.cz));
  for (const d of dists) assert.ok(Math.abs(d - dists[0]) < 1e-9);
  for (const p of pillars) {
    const mirror = pillars.find(
      (q) => Math.abs(q.x - (2 * c.cx - p.x)) < 1e-9 && Math.abs(q.z - (2 * c.cz - p.z)) < 1e-9,
    );
    assert.ok(mirror, `圆柱 (${p.x}, ${p.z}) 没有关于圆心对称的伙伴`);
  }
});

test('每个区域有 1 个玩家出生点和 6 个以上敌人出生点，且都站得住', () => {
  const colliders = buildActiveColliders(LEVEL, {});
  for (const id of ['A', 'B', 'C']) {
    const spawns = LEVEL.spawns[id];
    assert.ok(spawns, `${id} 区缺少出生点数据`);
    assert.ok(spawns.player, `${id} 区缺少玩家出生点`);
    assert.ok(
      spawns.enemies.length >= 6,
      `${id} 区敌人出生点只有 ${spawns.enemies.length} 个`,
    );

    for (const [label, point] of [
      ['玩家', spawns.player],
      ...spawns.enemies.map((e, i) => [`敌人 ${i + 1}`, e]),
    ]) {
      assert.ok(Number.isFinite(point.x) && Number.isFinite(point.z));
      assert.ok(
        !circleHitsAny(point.x, point.z, R + 0.2, H, colliders),
        `${id} 区${label}出生点 (${point.x}, ${point.z}) 卡在碰撞体里或贴着墙`,
      );
      assert.equal(
        zoneAt(LEVEL, point.x, point.z).id,
        id,
        `${id} 区${label}出生点不在 ${id} 区内`,
      );
      // 出生点互相不重叠
      for (const other of [...spawns.enemies, spawns.player]) {
        if (other === point) continue;
        assert.ok(
          Math.hypot(other.x - point.x, other.z - point.z) >= 2,
          `${id} 区${label}出生点与另一个出生点重叠`,
        );
      }
    }
  }
});

test('掩体与掩体、掩体与墙之间：要么贴合，要么至少留 3 米通道', () => {
  const covers = LEVEL.colliders.filter((c) => c.kind !== 'wall');
  let checked = 0;
  for (const a of covers) {
    for (const b of LEVEL.colliders) {
      if (a === b) continue;
      const gap = colliderGap(a, b);
      if (gap <= 0.05) continue; // 贴合或重叠
      assert.ok(
        gap >= 3 - 1e-9,
        `${a.id} 与 ${b.id} 之间只有 ${gap.toFixed(3)} 米，窄于 3 米`,
      );
      checked++;
    }
  }
  assert.ok(checked > 100, `只检查了 ${checked} 对，疑似数据不完整`);
});

/**
 * 网格洪水填充：以玩家半径为可行性判据，算出从起点能走到的所有位置。
 */
function flood(colliders, start, cell = 0.25) {
  const { minX, maxX, minZ, maxZ } = LEVEL.bounds;
  const nx = Math.round((maxX - minX) / cell) + 1;
  const nz = Math.round((maxZ - minZ) / cell) + 1;
  const seen = new Uint8Array(nx * nz);
  const ix = (x) => Math.round((x - minX) / cell);
  const iz = (z) => Math.round((z - minZ) / cell);
  const at = (x, z) => seen[iz(z) * nx + ix(x)] === 1;

  const queue = [iz(start.z) * nx + ix(start.x)];
  seen[queue[0]] = 1;
  let count = 0;
  let outside = 0;

  while (queue.length > 0) {
    const cur = queue.pop();
    count++;
    const cx = cur % nx;
    const cz = (cur - cx) / nx;
    const x = minX + cx * cell;
    const z = minZ + cz * cell;
    if (!isInsideMap(LEVEL, x, z, 1e-6)) outside++;

    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const jx = cx + dx;
      const jz = cz + dz;
      if (jx < 0 || jx >= nx || jz < 0 || jz >= nz) continue;
      const j = jz * nx + jx;
      if (seen[j]) continue;
      const px = minX + jx * cell;
      const pz = minZ + jz * cell;
      if (!isInsideMap(LEVEL, px, pz, 1e-6)) continue;
      if (circleHitsAny(px, pz, R, H, colliders)) continue;
      seen[j] = 1;
      queue.push(j);
    }
  }
  return { at, count, outside, cells: seen, nx, nz };
}

test('三区连通：从 A 区出生点能走到 B 区、C 区的出生点，且走不出地图', () => {
  const colliders = buildActiveColliders(LEVEL, {});
  const result = flood(colliders, LEVEL.spawns.A.player);

  assert.equal(result.outside, 0, '有可达位置落在地图范围之外');
  // 三区加通道的可走面积约 4500 平方米，0.25 米网格 ≈ 7 万格
  assert.ok(result.count > 50000, `可达格子只有 ${result.count} 个，疑似被堵住`);

  for (const id of ['A', 'B', 'C']) {
    const p = LEVEL.spawns[id].player;
    assert.ok(result.at(p.x, p.z), `从 A 区走不到 ${id} 区玩家出生点`);
    for (const e of LEVEL.spawns[id].enemies) {
      assert.ok(result.at(e.x, e.z), `从 A 区走不到 ${id} 区敌人出生点 (${e.x}, ${e.z})`);
    }
  }
});

test('关掉闸门后：通道被堵住，从 A 区走不到 C 区', () => {
  const closed = buildActiveColliders(LEVEL, { gateAB: false, gateBC: false });
  const result = flood(closed, LEVEL.spawns.A.player);
  const b = LEVEL.spawns.B.player;
  const c = LEVEL.spawns.C.player;
  assert.ok(!result.at(b.x, b.z), 'AB 闸门关闭后不应该还能走到 B 区');
  assert.ok(!result.at(c.x, c.z), '闸门关闭后不应该还能走到 C 区');

  // 只关 BC 闸门：A、B 仍连通，C 走不到
  const half = buildActiveColliders(LEVEL, { gateBC: false });
  const halfResult = flood(half, LEVEL.spawns.A.player);
  assert.ok(halfResult.at(b.x, b.z));
  assert.ok(!halfResult.at(c.x, c.z));
});

test('闸门开关状态会改变碰撞体：关闭时门板生效', () => {
  const gate = LEVEL.gates[0];
  const open = buildActiveColliders(LEVEL, { [gate.id]: true });
  const shut = buildActiveColliders(LEVEL, { [gate.id]: false });
  assert.equal(shut.length, open.length + 1);
  assert.ok(shut.some((c) => c.id === gate.door.id));
  assert.ok(!open.some((c) => c.id === gate.door.id));
});
