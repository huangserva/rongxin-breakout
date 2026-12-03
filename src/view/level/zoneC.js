/**
 * C 区「核心井」基础材质版（步骤 2 只做材质与灯光，完整陈设留到步骤 5）。
 *
 *   - 地面是半径 20 米的圆盘，环形墙用一段圆弧面（内表面）生成，贴合碰撞体；
 *   - 环形墙上每隔 15° 一条竖向青色灯带（高亮自发光，供泛光使用）；
 *   - 4 根圆柱换成 PBR 材质，色调偏暗青。
 */

import * as THREE from 'three';
import {
  arcWallGeometry,
  boxGeometry,
  cylinderGeometry,
  discGeometry,
  StaticBatcher,
} from './geometry.js';
import {
  ZONE_C,
  WALL_HEIGHT,
  CEILING_Y,
  C_CEILING_LAMPS,
  C_STRIP_STEP_DEG,
} from './plan.js';

/** 环形墙开口（通道口）的半角：让圆弧墙正好接到通道侧墙的外缘 */
const OPENING = Math.asin(4.15 / ZONE_C.r);
const WALL_R = ZONE_C.r + 0.05;

export function buildZoneC({ level, materials, props, report }) {
  const batch = new StaticBatcher();
  const { cx, cz, r } = ZONE_C;

  // ── 地面 ──
  const floor = materials.textured('concrete', { color: 0x5c6b70 });
  batch.add(floor, discGeometry(cx, cz, r + 0.3, 0, 3, 96), null, false);

  // ── 环形墙（内表面）──
  const wall = materials.textured('wallPanels', { color: 0x7f959c });
  batch.add(
    wall,
    arcWallGeometry(cx, cz, WALL_R, OPENING, Math.PI * 2 - OPENING, 0, WALL_HEIGHT, 2, 120),
    null,
    true,
  );
  // 通道口两侧的门垛：把圆弧墙的端头和通道侧墙接上
  const jamb = materials.textured('brushedMetal', { color: 0x33424a });
  for (const sign of [-1, 1]) {
    batch.add(
      jamb,
      boxGeometry(
        {
          minX: sign > 0 ? 3.95 : -4.2,
          maxX: sign > 0 ? 4.2 : -3.95,
          minY: 0,
          maxY: WALL_HEIGHT,
          minZ: cz + r - 0.9,
          maxZ: cz + r + 0.3,
        },
        1.5,
        { skip: ['ny', 'py'] },
      ),
      null,
      true,
    );
  }

  // ── 竖向青色灯带 ──
  const strip = materials.emissive(0x1fd0e0, 3.4);
  const step = (C_STRIP_STEP_DEG * Math.PI) / 180;
  const stripW = 0.16;
  const stripD = 0.08;
  for (let a = OPENING + step / 2; a < Math.PI * 2 - OPENING; a += step) {
    const s = Math.sin(a);
    const c = Math.cos(a);
    // 灯带贴在墙内侧：沿切向宽 stripW，沿径向厚 stripD
    const px = cx + s * (WALL_R - stripD / 2);
    const pz = cz + c * (WALL_R - stripD / 2);
    const tx = c;
    const tz = -s;
    const hw = stripW / 2;
    const hd = stripD / 2;
    const corners = [
      [px - tx * hw - s * hd, pz - tz * hw - c * hd],
      [px + tx * hw - s * hd, pz + tz * hw - c * hd],
      [px + tx * hw + s * hd, pz + tz * hw + c * hd],
      [px - tx * hw + s * hd, pz - tz * hw + c * hd],
    ];
    const minX = Math.min(...corners.map((p) => p[0]));
    const maxX = Math.max(...corners.map((p) => p[0]));
    const minZ = Math.min(...corners.map((p) => p[1]));
    const maxZ = Math.max(...corners.map((p) => p[1]));
    batch.add(
      strip,
      boxGeometry({ minX, maxX, minY: 0.6, maxY: WALL_HEIGHT - 0.8, minZ, maxZ }, 1, { skip: ['ny', 'py'] }),
      null,
      false,
    );
  }

  // ── 圆柱 ──
  const pillar = materials.textured('brushedMetal', { color: 0x3d5058 });
  for (const c of level.colliders) {
    if (c.zone !== 'C' || c.type !== 'cyl') continue;
    batch.add(
      pillar,
      cylinderGeometry({ x: c.x, z: c.z, r: c.r, y0: 0, y1: WALL_HEIGHT }, 1.5, 32),
      null,
      true,
    );
  }

  // ── 吊顶 ──
  const ceiling = materials.textured('concrete', { color: 0x2c3a3f });
  batch.add(ceiling, discGeometry(cx, cz, r + 0.3, CEILING_Y, 3, 96, true), null, false);

  // ── 吊顶灯 ──
  const lampGlow = materials.emissive(0xa8f0f8, 3.6);
  for (const lamp of C_CEILING_LAMPS) {
    if (props.has('lightCeiling')) {
      const matrix = props.anchorMatrix('lightCeiling', lamp.x, lamp.y, lamp.z, 0, 1.6, 'top');
      props.bake(batch, 'lightCeiling', { matrix });
      report.props.push({ model: 'lightCeiling', where: 'C 区吊顶', note: '暗青顶灯' });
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

  const group = batch.build({ name: 'zoneC' });
  group.name = 'zoneC';
  return group;
}
