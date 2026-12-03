/**
 * B 区「熔炼厅」基础材质版（步骤 2 只做材质与灯光，完整陈设留到步骤 5）。
 *
 *   - 地面、墙、柱、矮墙全部换成 PBR 材质，色调偏暖；
 *   - 熔池是高亮橙色自发光（颜色贴图同时当自发光贴图），配合泛光与两盏橙色点光照亮周围；
 *   - 熔池四周一圈警示贴花。
 */

import * as THREE from 'three';
import { boxGeometry, cylinderGeometry, floorGeometry, StaticBatcher } from './geometry.js';
import { floorDecalGeometry } from './decals.js';
import { ZONE_B, POOL, WALL_HEIGHT, CEILING_Y, B_CEILING_LAMPS } from './plan.js';

const Z = ZONE_B;

export function buildZoneB({ level, materials, props, decals, report }) {
  const batch = new StaticBatcher();

  // ── 地面：暖色混凝土 ──
  const floor = materials.textured('concrete', { color: 0x6f655c });
  batch.add(floor, floorGeometry(Z.minX, Z.maxX, Z.minZ, Z.maxZ, 0, 3), null, false);

  // ── 墙 ──
  const wall = materials.textured('wallPanels', { color: 0x9d8b78 });
  for (const c of level.colliders) {
    if (c.zone !== 'B' || c.kind !== 'wall') continue;
    const skip = ['ny', 'py'];
    if (c.minX < Z.minX - 0.01) skip.push('nx');
    if (c.maxX > Z.maxX + 0.01) skip.push('px');
    if (c.minZ < Z.minZ - 0.01) skip.push('nz');
    if (c.maxZ > Z.maxZ + 0.01) skip.push('pz');
    batch.add(wall, boxGeometry({ ...c, minY: c.y0, maxY: WALL_HEIGHT }, 2, { skip }), null, true);
  }

  // ── 圆柱 ──
  const pillar = materials.textured('brushedMetal', { color: 0x5b4f45 });
  for (const c of level.colliders) {
    if (c.zone !== 'B' || c.type !== 'cyl') continue;
    batch.add(
      pillar,
      cylinderGeometry({ x: c.x, z: c.z, r: c.r, y0: 0, y1: WALL_HEIGHT }, 1.5, 28),
      null,
      true,
    );
  }

  // ── 矮墙 ──
  const lowwall = materials.textured('paintedMetal', { color: 0x7a6452 });
  for (const c of level.colliders) {
    if (c.zone !== 'B' || c.kind !== 'lowwall') continue;
    batch.add(lowwall, boxGeometry({ ...c, minY: c.y0, maxY: c.y1 }, 2), null, true);
  }

  // ── 吊顶 + 桁架 ──
  const ceiling = materials.textured('concrete', { color: 0x3a302a });
  batch.add(ceiling, floorGeometry(Z.minX, Z.maxX, Z.minZ, Z.maxZ, CEILING_Y, 3, true), null, false);
  const truss = materials.flat('truss', { color: 0x1b232d, metalness: 0.65, roughness: 0.55 });
  for (const z of [-36, -48, -60]) {
    batch.add(
      truss,
      boxGeometry({ minX: Z.minX, maxX: Z.maxX, minY: CEILING_Y - 0.7, maxY: CEILING_Y - 0.3, minZ: z - 0.2, maxZ: z + 0.2 }, 1.5),
      null,
      false,
    );
  }
  for (const x of [-11, 0, 11]) {
    batch.add(
      truss,
      boxGeometry({ minX: x - 0.2, maxX: x + 0.2, minY: CEILING_Y - 0.95, maxY: CEILING_Y - 0.7, minZ: Z.minZ, maxZ: Z.maxZ }, 1.5),
      null,
      false,
    );
  }

  // ── 熔池：高亮橙色自发光 ──
  const lava = materials.textured('lava', { emissiveIntensity: 2.6 });
  batch.add(
    lava,
    floorGeometry(POOL.minX, POOL.maxX, POOL.minZ, POOL.maxZ, 0.02, 4),
    null,
    false,
  );
  // 熔池边框：一圈喷漆金属的矮边（贴地，不挡路）
  const rim = materials.textured('brushedMetal', { color: 0x4a3f38 });
  const rimW = 0.35;
  const rimBoxes = [
    [POOL.minX - rimW, POOL.maxX + rimW, POOL.minZ - rimW, POOL.minZ],
    [POOL.minX - rimW, POOL.maxX + rimW, POOL.maxZ, POOL.maxZ + rimW],
    [POOL.minX - rimW, POOL.minX, POOL.minZ, POOL.maxZ],
    [POOL.maxX, POOL.maxX + rimW, POOL.minZ, POOL.maxZ],
  ];
  for (const [minX, maxX, minZ, maxZ] of rimBoxes) {
    batch.add(rim, floorGeometry(minX, maxX, minZ, maxZ, 0.012, 1.5), null, false);
  }
  // 警示斑马线：熔池四周
  const zebra = decals.rects.get('zebra');
  if (zebra) {
    const cx = (POOL.minX + POOL.maxX) / 2;
    const cz = (POOL.minZ + POOL.maxZ) / 2;
    const w = POOL.maxX - POOL.minX + rimW * 2;
    const d = POOL.maxZ - POOL.minZ + rimW * 2;
    batch.add(decals.material, floorDecalGeometry(zebra, cx, POOL.minZ - rimW - 0.55, w, 0.9, 0.008, 0), null, false);
    batch.add(decals.material, floorDecalGeometry(zebra, cx, POOL.maxZ + rimW + 0.55, w, 0.9, 0.008, 0), null, false);
    batch.add(decals.material, floorDecalGeometry(zebra, POOL.minX - rimW - 0.55, cz, d, 0.9, 0.008, Math.PI / 2), null, false);
    batch.add(decals.material, floorDecalGeometry(zebra, POOL.maxX + rimW + 0.55, cz, d, 0.9, 0.008, Math.PI / 2), null, false);
  }

  // ── 吊顶暖色灯 ──
  const lampGlow = materials.emissive(0xffc890, 4.0);
  for (const lamp of B_CEILING_LAMPS) {
    if (props.has('lightCeiling')) {
      const matrix = props.anchorMatrix('lightCeiling', lamp.x, lamp.y, lamp.z, 0, 1.6, 'top');
      props.bake(batch, 'lightCeiling', { matrix });
      report.props.push({ model: 'lightCeiling', where: 'B 区吊顶', note: '暖色顶灯' });
    }
    const size = 0.34;
    batch.add(
      lampGlow,
      boxGeometry(
        { minX: lamp.x - size, maxX: lamp.x + size, minY: lamp.y - 1.42, maxY: lamp.y - 1.34, minZ: lamp.z - size, maxZ: lamp.z + size },
        1,
        { skip: ['py'] },
      ),
      null,
      false,
    );
  }

  const group = batch.build({ name: 'zoneB' });
  group.name = 'zoneB';
  return group;
}
