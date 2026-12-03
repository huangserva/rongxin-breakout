/**
 * A 区「装卸坞」正式场景。
 *
 * 碰撞仍然只来自逻辑层的关卡数据；这里只负责「外观贴合碰撞体」：
 *   - 墙、掩体的外观直接由碰撞盒生成（误差 0），掩体用下载的集装箱模型铺满；
 *   - 陈设只放在贴墙（凸出不超过 0.45 米）、掩体顶部、吊顶上，玩家走不到的地方。
 *
 * 材质：地面混凝土 + 防滑钢板、墙面金属面板、掩体喷漆金属，全部 PBR，UV 取世界坐标。
 * 配色：冷色钢蓝与深灰；状态灯青色、警示灯橙色。
 */

import * as THREE from 'three';
import { boxGeometry, floorGeometry, StaticBatcher } from './geometry.js';
import { floorDecalGeometry, wallDecalGeometry } from './decals.js';
import {
  ZONE_A,
  WALL_HEIGHT,
  CEILING_Y,
  COVER_TOP,
  CEILING_LAMPS,
  WALL_PROPS,
  WALL_TRIM,
  WALL_RAILS,
  COVER_TOP_PROPS,
  COVER_LOOKS,
  FLOOR_PLATES,
  DECALS,
  POINT_LIGHTS,
} from './plan.js';

const Z = ZONE_A;

function inPlate(minX, maxX, minZ, maxZ) {
  return FLOOR_PLATES.some(
    (p) => minX >= p.minX - 1e-6 && maxX <= p.maxX + 1e-6 && minZ >= p.minZ - 1e-6 && maxZ <= p.maxZ + 1e-6,
  );
}

/**
 * @param {object} options
 * @param {object} options.level 关卡数据
 * @param {object} options.materials 材质库
 * @param {object} options.props 道具工厂
 * @param {object} options.decals 贴花图集
 * @param {object} options.report 统计信息（缺了哪些模型、掩体缩放比例等）
 * @returns {THREE.Group}
 */
export function buildZoneA({ level, materials, props, decals, report }) {
  const batch = new StaticBatcher();

  // ───────── 地面：混凝土 + 防滑钢板分区 ─────────
  const concrete = materials.textured('concrete', { color: 0x7d8998 });
  const plate = materials.textured('diamondPlate', { color: 0x97a5b8 });
  const xs = [Z.minX, -16, -4, 4, 16, Z.maxX];
  const zs = [Z.minZ, -6, 6, Z.maxZ];
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < zs.length - 1; j++) {
      const minX = xs[i];
      const maxX = xs[i + 1];
      const minZ = zs[j];
      const maxZ = zs[j + 1];
      const material = inPlate(minX, maxX, minZ, maxZ) ? plate : concrete;
      batch.add(material, floorGeometry(minX, maxX, minZ, maxZ, 0, material === plate ? 2 : 3), null, false);
    }
  }

  // ───────── 墙：金属面板（外观比碰撞盒高，相机看不到墙外）─────────
  const wallMaterial = materials.textured('wallPanels', { color: 0xa3b3c8 });
  for (const c of level.colliders) {
    if (c.zone !== 'A' || c.kind !== 'wall') continue;
    const skip = ['ny', 'py'];
    // 房间外侧的面永远看不到，不生成
    if (c.minX < Z.minX - 0.01) skip.push('nx');
    if (c.maxX > Z.maxX + 0.01) skip.push('px');
    if (c.minZ < Z.minZ - 0.01) skip.push('nz');
    if (c.maxZ > Z.maxZ + 0.01) skip.push('pz');
    batch.add(
      wallMaterial,
      boxGeometry({ ...c, minY: c.y0, maxY: WALL_HEIGHT }, 2, { skip }),
      null,
      true,
    );
  }

  // ───────── 踢脚线 ─────────
  const trimMaterial = materials.textured('brushedMetal', { color: 0x4d5967 });
  const { skirting, pillars } = WALL_TRIM;
  const skirtingRuns = [
    // [minX, maxX, minZ, maxZ]
    [Z.minX, -3, Z.minZ, Z.minZ + skirting.depth],
    [3, Z.maxX, Z.minZ, Z.minZ + skirting.depth],
    [Z.minX, Z.maxX, Z.maxZ - skirting.depth, Z.maxZ],
    [Z.minX, Z.minX + skirting.depth, Z.minZ, Z.maxZ],
    [Z.maxX - skirting.depth, Z.maxX, Z.minZ, Z.maxZ],
  ];
  for (const [minX, maxX, minZ, maxZ] of skirtingRuns) {
    batch.add(
      trimMaterial,
      boxGeometry({ minX, maxX, minY: 0, maxY: skirting.height, minZ, maxZ }, 1.5, { skip: ['ny'] }),
      null,
      false,
    );
  }

  // ───────── 立柱 ─────────
  const pillarMaterial = materials.textured('brushedMetal', { color: 0x39434f });
  const addPillar = (x, z, alongX) => {
    const half = pillars.width / 2;
    const box = alongX
      ? { minX: x - half, maxX: x + half, minZ: z, maxZ: z + pillars.depth }
      : { minX: x, maxX: x + pillars.depth, minZ: z - half, maxZ: z + half };
    batch.add(
      pillarMaterial,
      boxGeometry({ ...box, minY: 0, maxY: pillars.height }, 1.5, { skip: ['ny', 'py'] }),
      null,
      true,
    );
  };
  for (const x of [-18, -12, -6, 6, 12, 18]) {
    addPillar(x, Z.minZ, true);
    addPillar(x, Z.maxZ - pillars.depth, true);
  }
  for (const z of [-15, -9, -3, 3, 9, 15]) {
    addPillar(Z.minX, z, false);
    addPillar(Z.maxX - pillars.depth, z, false);
  }

  // ───────── 吊顶 + 桁架 ─────────
  const ceilingMaterial = materials.textured('concrete', { color: 0x3b4450 });
  batch.add(ceilingMaterial, floorGeometry(Z.minX, Z.maxX, Z.minZ, Z.maxZ, CEILING_Y, 3, true), null, false);
  const trussMaterial = materials.flat('truss', { color: 0x1b232d, metalness: 0.65, roughness: 0.55 });
  for (const z of [-12, -4, 4, 12]) {
    batch.add(
      trussMaterial,
      boxGeometry({ minX: Z.minX, maxX: Z.maxX, minY: CEILING_Y - 0.7, maxY: CEILING_Y - 0.3, minZ: z - 0.2, maxZ: z + 0.2 }, 1.5),
      null,
      false,
    );
  }
  for (const x of [-10, 0, 10]) {
    batch.add(
      trussMaterial,
      boxGeometry({ minX: x - 0.2, maxX: x + 0.2, minY: CEILING_Y - 0.95, maxY: CEILING_Y - 0.7, minZ: Z.minZ, maxZ: Z.maxZ }, 1.5),
      null,
      false,
    );
  }

  // ───────── 掩体：集装箱 / 货箱铺满碰撞盒 ─────────
  const covers = level.colliders.filter((c) => c.zone === 'A' && c.kind === 'cover');
  covers.forEach((c, index) => {
    const look = COVER_LOOKS[index + 1];
    if (!look) return;
    if (!props.has(look.model)) {
      report.missingModels.push(`A 区掩体 ${c.id} 需要的 ${look.model}`);
      // 兜底：用喷漆金属的盒体，保证外观仍然贴合碰撞体
      const fallback = materials.textured('paintedMetal', { color: look.tint });
      batch.add(fallback, boxGeometry({ ...c, minY: 0, maxY: COVER_TOP }, 2), null, true);
      return;
    }

    const placed = [];
    // 掩体默认套一层世界坐标的喷漆金属细节贴图；木箱这类不合适的可以在 COVER_LOOKS 里写 detail: null
    const detail = look.detail === null ? null : 'paintedMetal';
    if (look.stack === 2) {
      // 货箱堆：沿长边切成两半，各放一个模型
      const alongX = c.maxX - c.minX >= c.maxZ - c.minZ;
      for (let k = 0; k < 2; k++) {
        const target = { minY: 0, maxY: COVER_TOP, minX: c.minX, maxX: c.maxX, minZ: c.minZ, maxZ: c.maxZ };
        if (alongX) {
          target.minX = c.minX + ((c.maxX - c.minX) * k) / 2;
          target.maxX = c.minX + ((c.maxX - c.minX) * (k + 1)) / 2;
        } else {
          target.minZ = c.minZ + ((c.maxZ - c.minZ) * k) / 2;
          target.maxZ = c.minZ + ((c.maxZ - c.minZ) * (k + 1)) / 2;
        }
        placed.push(
          props.bakeFillBox(batch, look.model, target, {
            rotY: look.rotY || 0,
            detail,
            detailTile: 2,
          }),
        );
      }
    } else {
      placed.push(
        props.bakeFillBox(
          batch,
          look.model,
          { minX: c.minX, maxX: c.maxX, minY: 0, maxY: COVER_TOP, minZ: c.minZ, maxZ: c.maxZ },
          { rotY: look.rotY || 0, detail, detailTile: 2 },
        ),
      );
    }

    for (const p of placed) {
      if (!p) continue;
      report.coverScales.push({ id: c.id, model: look.model, ratio: Number(p.ratio.toFixed(3)) });
      if (p.ratio > 1.5) {
        report.warnings.push(`掩体 ${c.id}（${look.model}）非等比缩放 ${p.ratio.toFixed(2)} 倍，超过 1.5 倍上限`);
      }
    }

    // 编号喷字：贴在模型实际摆放后的包围盒的两个最大侧面上
    const rect = decals.rects.get(`cover:${look.label}`);
    const box = placed[0] && placed[0].box;
    if (rect && box) {
      const faces = [
        { face: 'pz', w: box.max.x - box.min.x },
        { face: 'nz', w: box.max.x - box.min.x },
        { face: 'px', w: box.max.z - box.min.z },
        { face: 'nx', w: box.max.z - box.min.z },
      ].sort((a, b) => b.w - a.w);
      for (const f of faces.slice(0, 2)) {
        const w = Math.min(2.0, f.w * 0.55);
        const h = w / rect.aspect;
        batch.add(
          decals.material,
          wallDecalGeometry(rect, box, f.face, w, h, Math.min(1.75, box.max.y * 0.68), 0.05),
          null,
          false,
        );
      }
    }
  });

  // ───────── 贴墙陈设 ─────────
  for (const spec of WALL_PROPS) {
    if (!props.has(spec.model)) {
      report.missingModels.push(`A 区贴墙道具 ${spec.model}`);
      continue;
    }
    const box = props.bakeAgainstWall(batch, spec.model, {
      wall: spec.wall,
      room: Z,
      along: spec.wall === 'n' || spec.wall === 's' ? spec.x : spec.z,
      y: spec.y,
      scale: spec.scale,
      protrude: spec.protrude,
      anchor: spec.anchor || (spec.y > 0.5 && spec.model !== 'shelfTall' ? 'center' : 'bottom'),
    });
    if (box) report.props.push({ model: spec.model, where: `贴${spec.wall}墙`, note: spec.note });
  }

  // ───────── 墙面横向钢梁：沿四面墙等距排开 ─────────
  if (props.has(WALL_RAILS.model)) {
    const railBox = props.bboxOf(WALL_RAILS.model);
    const railLength = (railBox.max.z - railBox.min.z) * WALL_RAILS.scale;
    const gap = 0.15;
    const step = railLength + gap;
    for (const wall of ['n', 's', 'w', 'e']) {
      // 贴南 / 北墙时把模型转 90°，让长轴顺着墙
      const rotY = wall === 'n' || wall === 's' ? Math.PI / 2 : 0;
      for (const [min, max] of WALL_RAILS.ranges[wall]) {
        const count = Math.max(1, Math.floor((max - min + gap) / step));
        const used = count * step - gap;
        const first = min + (max - min - used) / 2 + railLength / 2;
        for (let i = 0; i < count; i++) {
          const along = first + i * step;
          const box = props.bakeAgainstWall(batch, WALL_RAILS.model, {
            wall,
            room: Z,
            along,
            y: WALL_RAILS.y,
            scale: WALL_RAILS.scale,
            protrude: WALL_RAILS.protrude,
            anchor: 'center',
            rotY,
            // 自带贴图偏亮，压到钢蓝色调里，别抢环境的光
            tweak: { color: 0x4f6074, metalness: 0.7, roughness: 0.5 },
          });
          if (box) report.props.push({ model: WALL_RAILS.model, where: `贴${wall}墙`, note: '横向钢梁' });
        }
      }
    }
  } else {
    report.missingModels.push(`A 区墙面钢梁 ${WALL_RAILS.model}`);
  }

  // ───────── 掩体顶部的陈设 ─────────
  for (const spec of COVER_TOP_PROPS) {
    const cover = covers[spec.cover - 1];
    if (!cover || !props.has(spec.model)) {
      if (!props.has(spec.model)) report.missingModels.push(`A 区掩体顶部道具 ${spec.model}`);
      continue;
    }
    const cx = (cover.minX + cover.maxX) / 2 + spec.dx;
    const cz = (cover.minZ + cover.maxZ) / 2 + spec.dz;
    const matrix = props.anchorMatrix(spec.model, cx, COVER_TOP, cz, spec.rotY || 0, spec.scale || 1);
    const box = props.bake(batch, spec.model, { matrix });
    if (box) report.props.push({ model: spec.model, where: `掩体 ${cover.id} 顶部`, note: '' });
  }

  // ───────── 吊顶灯：灯具模型 + 高亮自发光灯体 ─────────
  const lampGlow = materials.emissive(0xdcecff, 2.8);
  for (const lamp of CEILING_LAMPS) {
    if (props.has('lightCeiling')) {
      const matrix = props.anchorMatrix('lightCeiling', lamp.x, lamp.y, lamp.z, 0, 1.6, 'top');
      props.bake(batch, 'lightCeiling', { matrix, tweak: undefined });
      report.props.push({ model: 'lightCeiling', where: '吊顶', note: '冷白顶灯' });
    }
    // 灯体：亮度明显高于 1，交给泛光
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

  // ───────── 警示灯 / 控制台状态灯的灯体 ─────────
  const warnGlow = materials.emissive(0xff6a1a, 3.6);
  batch.add(
    warnGlow,
    boxGeometry(
      {
        minX: POINT_LIGHTS.warn.x - 0.16,
        maxX: POINT_LIGHTS.warn.x + 0.16,
        minY: POINT_LIGHTS.warn.y - 0.12,
        maxY: POINT_LIGHTS.warn.y + 0.12,
        minZ: POINT_LIGHTS.warn.z - 0.42,
        maxZ: POINT_LIGHTS.warn.z - 0.3,
      },
      1,
    ),
    null,
    false,
  );
  const cyanGlow = materials.emissive(0x1fd0e0, 2.6);
  batch.add(
    cyanGlow,
    boxGeometry(
      {
        minX: POINT_LIGHTS.console.x - 0.36,
        maxX: POINT_LIGHTS.console.x - 0.3,
        minY: POINT_LIGHTS.console.y - 0.05,
        maxY: POINT_LIGHTS.console.y + 0.05,
        minZ: POINT_LIGHTS.console.z - 0.5,
        maxZ: POINT_LIGHTS.console.z + 0.5,
      },
      1,
    ),
    null,
    false,
  );

  // ───────── 贴花：引导线 / 斑马线 / 地面喷字 ─────────
  const guideRect = decals.rects.get('guideLine');
  if (guideRect) {
    for (const line of DECALS.guideLines) {
      const segment = 4;
      const count = Math.round(line.d / segment);
      for (let i = 0; i < count; i++) {
        const cz = line.z - line.d / 2 + segment * (i + 0.5);
        batch.add(
          decals.material,
          floorDecalGeometry(guideRect, line.x, cz, line.w, segment, 0.006, 0),
          null,
          false,
        );
      }
    }
  }
  const zebraRect = decals.rects.get('zebra');
  if (zebraRect) {
    for (const z of DECALS.zebra) {
      batch.add(decals.material, floorDecalGeometry(zebraRect, z.x, z.z, z.w, z.d, 0.006, 0), null, false);
    }
  }
  for (const label of DECALS.labels) {
    const rect = decals.rects.get(`floor:${label.text}`);
    if (!rect) continue;
    batch.add(
      decals.material,
      floorDecalGeometry(rect, label.x, label.z, label.w, label.d, 0.006, label.rot || 0),
      null,
      false,
    );
  }

  const group = batch.build({ name: 'zoneA' });
  group.name = 'zoneA';
  return group;
}
