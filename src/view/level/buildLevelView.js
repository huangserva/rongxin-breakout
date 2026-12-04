/**
 * 成品关卡装配：A 区正式场景 + B / C 区基础材质版 + 两条通道 + 闸门。
 *
 * 所有外观都从逻辑层的关卡数据生成：
 *   - 墙、掩体、圆柱、矮墙直接用碰撞盒生成几何体；
 *   - 通道的地面要盖住两端「墙厚区」（那里没有墙，是通道口）。
 */

import * as THREE from 'three';
import { boxGeometry, floorGeometry, StaticBatcher } from './geometry.js';
import { createDecalAtlas, drawGuideLine, drawLabel, drawZebra } from './decals.js';
import { buildZoneA } from './zoneA.js';
import { buildZoneB } from './zoneB.js';
import { buildZoneC } from './zoneC.js';
import { buildGates } from './gates.js';
import { WALL_HEIGHT, CEILING_Y, DECALS, COVER_LOOKS, CORRIDOR_DECOR, CORRIDOR_CEILING_PLATES } from './plan.js';
import { makeRand } from './decals.js';

function buildCorridors({ level, materials, props, report }) {
  const batch = new StaticBatcher();
  const floor = materials.textured('diamondPlate', { color: 0x8f9dae });
  const wall = materials.textured('wallPanels', { color: 0x9fb0c4 });
  const ceiling = materials.textured('concrete', { color: 0x333c48 });
  const t = level.wallThickness;

  for (const corridor of level.corridors) {
    const minZ = corridor.minZ - t;
    const maxZ = corridor.maxZ + t;
    batch.add(floor, floorGeometry(corridor.minX, corridor.maxX, minZ, maxZ, 0, 2), null, false);
    batch.add(ceiling, floorGeometry(corridor.minX, corridor.maxX, minZ, maxZ, CEILING_Y, 3, true), null, false);

    // 侧墙装饰：两面墙各摆一套（凸出不超过 0.45 米，玩家贴墙走不会穿模）
    const centerZ = (corridor.minZ + corridor.maxZ) / 2;
    for (const wallId of ['w', 'e']) {
      for (const spec of CORRIDOR_DECOR) {
        if (!props.has(spec.model)) {
          report.missingModels.push(`通道 ${corridor.id} 装饰 ${spec.model}`);
          continue;
        }
        for (const offset of spec.offsets) {
          const box = props.bakeAgainstWall(batch, spec.model, {
            wall: wallId,
            room: corridor,
            along: centerZ + offset,
            y: spec.y,
            scale: spec.scale,
            protrude: spec.protrude,
            anchor: spec.y > 0 ? 'center' : 'bottom',
            rotY: spec.rotY,
          });
          if (box) report.props.push({ model: spec.model, where: `${corridor.id} 通道${wallId === 'w' ? '西' : '东'}墙`, note: spec.note });
        }
      }
    }

    // 吊顶下的结构板
    if (props.has(CORRIDOR_CEILING_PLATES.model)) {
      for (const offset of CORRIDOR_CEILING_PLATES.offsets) {
        const matrix = props.anchorMatrix(
          CORRIDOR_CEILING_PLATES.model,
          (corridor.minX + corridor.maxX) / 2,
          CEILING_Y,
          centerZ + offset,
          0,
          CORRIDOR_CEILING_PLATES.scale,
          'top',
        );
        const box = props.bake(batch, CORRIDOR_CEILING_PLATES.model, { matrix });
        if (box) report.props.push({ model: CORRIDOR_CEILING_PLATES.model, where: `${corridor.id} 通道吊顶`, note: '结构板' });
      }
    } else {
      report.missingModels.push(`通道 ${corridor.id} 吊顶结构板 ${CORRIDOR_CEILING_PLATES.model}`);
    }
  }

  for (const c of level.colliders) {
    if (c.kind !== 'wall' || (c.zone !== 'AB' && c.zone !== 'BC')) continue;
    // 通道侧墙：只有朝里的面看得见，两端插在区域墙里
    const inner = c.maxX <= 0 ? 'px' : 'nx';
    const skip = ['ny', 'py', 'nz', 'pz', inner === 'px' ? 'nx' : 'px'];
    batch.add(wall, boxGeometry({ ...c, minY: c.y0, maxY: WALL_HEIGHT }, 2, { skip }), null, true);
  }

  const group = batch.build({ name: 'corridors' });
  group.name = 'corridors';
  return group;
}

/**
 * @param {object} options
 * @param {object} options.level 关卡数据
 * @param {object} options.materials 材质库
 * @param {object} options.props 道具工厂
 * @param {number} options.anisotropy
 * @param {object} [options.quality] 画质档位（低档位要关闭 / 简化熔池着色器与热浪）
 * @param {object} [options.assets] loadAssets 的结果（区域里的粒子 / 自定义着色器要直接用贴图）
 * @returns {{
 *   group: THREE.Group,
 *   setGate: (id: string, open: boolean) => void,
 *   update: (dt: number) => void,
 *   setRedAlert: (on: boolean) => void,
 *   setPillarsDown: (on: boolean) => void,
 *   report: object,
 *   dispose: () => void
 * }}
 */
export function buildFinishedLevel({ level, materials, props, anisotropy, quality, assets }) {
  const report = {
    /** 需要的模型没加载成功（会退化成盒体或直接跳过） */
    missingModels: [],
    /** 每个掩体的非等比缩放倍数 */
    coverScales: [],
    warnings: [],
    /** 实际摆放的下载模型道具 */
    props: [],
  };

  // ── 贴花图集：引导线、斑马线、地面喷字、掩体编号 ──
  const rand = makeRand(20261203);
  const specs = [
    { key: 'guideLine', w: 32, h: 512, draw: (ctx, w, h) => drawGuideLine(ctx, w, h, rand) },
    { key: 'zebra', w: 1024, h: 256, draw: (ctx, w, h) => drawZebra(ctx, w, h, rand) },
  ];
  for (const label of DECALS.labels) {
    specs.push({
      key: `floor:${label.text}`,
      w: 512,
      h: Math.round((512 * label.d) / label.w),
      draw: (ctx, w, h) => drawLabel(ctx, w, h, rand, label.text),
    });
  }
  for (const look of Object.values(COVER_LOOKS)) {
    specs.push({
      key: `cover:${look.label}`,
      w: 256,
      h: 128,
      draw: (ctx, w, h) => drawLabel(ctx, w, h, rand, look.label, '#dde3ea'),
    });
  }
  const decals = createDecalAtlas({ width: 2048, height: 1024, anisotropy, specs });

  const group = new THREE.Group();
  group.name = 'level';

  const context = { level, materials, props, decals, report, quality, assets };
  const zoneGroups = [buildZoneA(context), buildZoneB(context), buildZoneC(context)];
  for (const zoneGroup of zoneGroups) group.add(zoneGroup);
  group.add(buildCorridors(context));

  const gates = buildGates({ level, materials });
  group.add(gates.group);

  // ── 各区域挂上来的动态钩子 ──
  // 区域文件（zoneB.js / zoneC.js）把需要逐帧更新的东西和状态开关挂在 group.userData 上：
  //   userData.update(dt)            每帧调用（熔液流动、蒸汽、火星、灯带闪烁……）
  //   userData.setRedAlert(on)       红色警戒开关（只有 C 区实现）
  //   userData.setPillarsDown(on)    C 区立柱残骸形态
  //   userData.dispose()             释放自己建的贴图 / 材质
  // 这里统一收集并转发，区域文件不需要知道彼此存在。
  const zoneHooks = zoneGroups.map((zoneGroup) => zoneGroup.userData || {});

  return {
    group,
    setGate: gates.setGate,
    report,
    decals,

    /** 逐帧更新各区域的动态部分与闸门动画 */
    update(dt) {
      for (const hooks of zoneHooks) {
        if (typeof hooks.update === 'function') hooks.update(dt);
      }
      gates.update(dt);
    },

    // [ui-audio] 将画质传给已加载的区域和贴花。
    setQuality(next) {
      decals.texture.anisotropy = next.anisotropy;
      decals.texture.needsUpdate = true;
      for (const hooks of zoneHooks) hooks.setQuality?.(next);
    },
    /** 是否有闸门正在开合（截图报告用） */
    gatesMoving: () => gates.moving(),

    /** 红色警戒（?redalert=1 预览） */
    setRedAlert(on) {
      for (const hooks of zoneHooks) {
        if (typeof hooks.setRedAlert === 'function') hooks.setRedAlert(on);
      }
    },

    /** C 区立柱的残骸形态（逻辑层状态切换时由 main.js 通知） */
    setPillarsDown(on) {
      for (const hooks of zoneHooks) {
        if (typeof hooks.setPillarsDown === 'function') hooks.setPillarsDown(on);
      }
    },

    /** C 区某一根立柱的残骸形态（Boss 撞毁哪根换哪根；重开时逐根复原） */
    setPillarWrecked(id, on) {
      for (const hooks of zoneHooks) {
        if (typeof hooks.setPillarWrecked === 'function') hooks.setPillarWrecked(id, on);
      }
    },

    /** C 区井口盖板的打开程度 0..1（Boss 登场 / 击败下沉） */
    setHatchOpen(k) {
      for (const hooks of zoneHooks) {
        if (typeof hooks.setHatchOpen === 'function') hooks.setHatchOpen(k);
      }
    },

    dispose() {
      for (const hooks of zoneHooks) {
        if (typeof hooks.dispose === 'function') hooks.dispose();
      }
      group.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
      });
      decals.material.dispose();
      decals.texture.dispose();
    },
  };
}
