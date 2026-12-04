/**
 * 《熔芯突围》白盒关卡数据。
 *
 * 纯数据，不依赖任何渲染代码；表现层按这份数据生成白盒几何体，
 * 逻辑层按这份数据做碰撞与区域判定。
 *
 * 坐标约定（单位：米）：
 *   - 地面是 y = 0 的平面，没有坡道和台阶；
 *   - 整体沿 -Z 方向推进：玩家从 A 区（+Z 端）出发，向 -Z 走到 C 区；
 *   - 碰撞体只有两种：轴对齐盒子（type: 'box'）和竖直圆柱（type: 'cyl'）。
 *
 * 布局（沿 Z 轴，净空尺寸）：
 *   A 装卸坞   x[-20, 20]  z[-18, 18]     40 × 36
 *   AB 通道    x[-3, 3]    z[-27, -19]     6 × 8，中间一道闸门
 *   B 熔炼厅   x[-22, 22]  z[-68, -28]    44 × 40，中央 10 × 10 熔池
 *   BC 通道    x[-3, 3]    z[-77, -69]     6 × 8，中间一道闸门
 *   C 核心井   圆心 (0, -97) 半径 20
 */

import { CONFIG } from './config.js';

const WALL_H = CONFIG.visuals.wallHeight;
const COVER_H = CONFIG.visuals.coverHeight;
const PILLAR_H = CONFIG.visuals.pillarHeight;
const LOW_H = CONFIG.visuals.lowWallHeight;
const GATE_H = CONFIG.visuals.gateHeight;
/** C 区立柱被撞毁后剩下的断柱高度（米） */
const WRECK_STUMP_H = 1.4;

/** 轴对齐盒子碰撞体 */
export function box(id, kind, zone, minX, maxX, minZ, maxZ, y0, y1) {
  return { id, kind, zone, type: 'box', minX, maxX, minZ, maxZ, y0, y1 };
}

/** 竖直圆柱碰撞体 */
export function cyl(id, kind, zone, x, z, r, y0, y1) {
  return { id, kind, zone, type: 'cyl', x, z, r, y0, y1 };
}

/** 以 (cx, cz) 为中心、尺寸为 sx × sz 的盒子 */
export function boxAt(id, kind, zone, cx, cz, sx, sz, height) {
  return box(
    id,
    kind,
    zone,
    cx - sx / 2,
    cx + sx / 2,
    cz - sz / 2,
    cz + sz / 2,
    0,
    height,
  );
}

/** 生成 C 区的一圈墙段：轴对齐盒子拼成的近似圆 */
function buildCoreWellWalls(zone, cx, cz, radius) {
  const count = 120;
  const half = 0.65; // 每段盒子半边长（轴对齐，所以切向/径向都取同一值）
  const centerR = radius + 0.85; // 盒子中心所在半径：内缘在 radius-0.07 ~ radius+0.2 之间
  const walls = [];
  for (let i = 0; i < count; i++) {
    const phi = (i / count) * Math.PI * 2; // 从正南（+Z，通道口方向）起算
    const x = cx + Math.sin(phi) * centerR;
    const z = cz + Math.cos(phi) * centerR;
    // 给 BC 通道留出口：通道净宽 6，两侧墙占 x[-4,-3] / x[3,4]
    if (Math.abs(x) < 4.3 && z > cz) continue;
    walls.push(
      box(
        `wallC_${String(i).padStart(3, '0')}`,
        'wall',
        zone,
        x - half,
        x + half,
        z - half,
        z + half,
        0,
        WALL_H,
      ),
    );
  }
  return walls;
}

function buildLevel() {
  const colliders = [];

  // ───────── A 区：装卸坞（40 × 36） ─────────
  colliders.push(
    box('wallA_south', 'wall', 'A', -21, 21, 18, 19, 0, WALL_H),
    // 北墙在通道口处一直延伸到通道净宽（|x| = 3），与通道侧墙严丝合缝，不留凹槽
    box('wallA_north_w', 'wall', 'A', -21, -3, -19, -18, 0, WALL_H),
    box('wallA_north_e', 'wall', 'A', 3, 21, -19, -18, 0, WALL_H),
    box('wallA_west', 'wall', 'A', -21, -20, -19, 19, 0, WALL_H),
    box('wallA_east', 'wall', 'A', 20, 21, -19, 19, 0, WALL_H),
  );

  // A 区集装箱掩体（10 个，大小不一；中轴线 |x| < 3 保持畅通）
  const coversA = [
    // [中心 x, 中心 z, 尺寸 x, 尺寸 z]
    [-13, 8, 6, 2.6],
    [11, 11, 2.6, 6],
    [-8, -1, 3, 3],
    [7.5, 1, 6, 2.6],
    [-14, -9, 2.6, 6],
    [13, -9, 5, 3],
    [6, -13, 2.6, 2.6],
    [-6, 13.5, 3, 2.6],
    [15.5, 2, 2.6, 4],
    [-5, -12, 4, 2.6],
  ];
  coversA.forEach(([cx, cz, sx, sz], i) => {
    colliders.push(boxAt(`coverA_${i + 1}`, 'cover', 'A', cx, cz, sx, sz, COVER_H));
  });

  // ───────── AB 通道（净空 6 × 8） ─────────
  colliders.push(
    box('wallAB_west', 'wall', 'AB', -4, -3, -28, -19, 0, WALL_H),
    box('wallAB_east', 'wall', 'AB', 3, 4, -28, -19, 0, WALL_H),
  );

  // ───────── B 区：熔炼厅（44 × 40） ─────────
  colliders.push(
    box('wallB_south_w', 'wall', 'B', -23, -3, -28, -27, 0, WALL_H),
    box('wallB_south_e', 'wall', 'B', 3, 23, -28, -27, 0, WALL_H),
    box('wallB_north_w', 'wall', 'B', -23, -3, -69, -68, 0, WALL_H),
    box('wallB_north_e', 'wall', 'B', 3, 23, -69, -68, 0, WALL_H),
    box('wallB_west', 'wall', 'B', -23, -22, -69, -28, 0, WALL_H),
    box('wallB_east', 'wall', 'B', 22, 23, -69, -28, 0, WALL_H),
  );

  // B 区圆柱（8 根，半径 1.0）
  const pillarsB = [
    [-10, -40],
    [10, -40],
    [-10, -56],
    [10, -56],
    [-17, -44],
    [17, -44],
    [-17, -52],
    [17, -52],
  ];
  pillarsB.forEach(([x, z], i) => {
    colliders.push(cyl(`pillarB_${i + 1}`, 'pillar', 'B', x, z, 1.0, 0, PILLAR_H));
  });

  // B 区矮墙（6 段，高 1.0）
  const lowWallsB = [
    [-12, -48, 4, 0.6],
    [12, -48, 4, 0.6],
    [-18, -34, 0.6, 4],
    [18, -34, 0.6, 4],
    [-18, -62, 0.6, 4],
    [18, -62, 0.6, 4],
  ];
  lowWallsB.forEach(([cx, cz, sx, sz], i) => {
    colliders.push(boxAt(`lowwallB_${i + 1}`, 'lowwall', 'B', cx, cz, sx, sz, LOW_H));
  });

  /**
   * B 区熔池围栏（步骤 5）：贴着熔池外沿的一圈矮栏杆，高 1.1 米、粗 0.2 米。
   * 正南、正北中间各留一个 3 米宽的缺口（地面上画警示条纹），玩家只能从缺口走进熔池。
   * 栏杆要有碰撞体，表现层才能画出「走不过去」的围栏（外观贴合碰撞体）；
   * 敌人本来就把熔池当成不可走（流场里 hazards 是阻断的），围栏不影响它们绕行。
   * 子弹从 1.35 米高的枪口打出，可以越过 1.1 米的栏杆。
   */
  const RAIL_H = 1.1;
  const rail = (id, minX, maxX, minZ, maxZ) => box(id, 'rail', 'B', minX, maxX, minZ, maxZ, 0, RAIL_H);
  colliders.push(
    rail('railB_west', -5.25, -5.05, -53.25, -42.75),
    rail('railB_east', 5.05, 5.25, -53.25, -42.75),
    rail('railB_southW', -5.05, -1.5, -42.95, -42.75),
    rail('railB_southE', 1.5, 5.05, -42.95, -42.75),
    rail('railB_northW', -5.05, -1.5, -53.25, -53.05),
    rail('railB_northE', 1.5, 5.05, -53.25, -53.05),
  );

  // ───────── BC 通道（净空 6 × 8） ─────────
  colliders.push(
    box('wallBC_west', 'wall', 'BC', -4, -3, -78, -69, 0, WALL_H),
    box('wallBC_east', 'wall', 'BC', 3, 4, -78, -69, 0, WALL_H),
  );

  // ───────── C 区：核心井（半径 20） ─────────
  colliders.push(...buildCoreWellWalls('C', 0, -97, 20));

  // C 区 4 根对称圆柱（半径 1.2）
  const corePillars = [
    [-9, -106],
    [9, -106],
    [-9, -88],
    [9, -88],
  ];
  corePillars.forEach(([x, z], i) => {
    const pillar = cyl(`pillarC_${i + 1}`, 'pillar', 'C', x, z, 1.2, 0, PILLAR_H);
    // 逻辑层状态 pillarsDown = true 时，这根柱子换成 pillarWrecks 里的残骸形态
    pillar.wreckId = `pillarC_${i + 1}`;
    colliders.push(pillar);
  });

  /**
   * C 区立柱被撞毁后的残骸形态（逻辑层状态 pillarsDown = true 时生效）：
   * 每根立柱只剩一截 1.4 米高的断柱，另外有两块朝外侧（远离井口中心）倒下的碎块。
   * 表现层按同一份数据生成残骸模型，所以外观与碰撞体是贴合的。
   */
  const pillarWrecks = corePillars.map(([x, z], i) => {
    // 朝外：远离井口中心 (0, -97)；切向：与它垂直
    const ox = x;
    const oz = z + 97;
    const ol = Math.hypot(ox, oz);
    const ux = ox / ol;
    const uz = oz / ol;
    const tx = -uz;
    const tz = ux;
    const n = i + 1;
    return {
      id: `pillarC_${n}`,
      x,
      z,
      /** 断柱 */
      stump: cyl(`pillarC_${n}_stump`, 'pillarStump', 'C', x, z, 1.2, 0, WRECK_STUMP_H),
      /** 碎块（轴对齐盒） */
      debris: [
        boxAt(`pillarC_${n}_debrisA`, 'debris', 'C', x + ux * 2.9 + tx * 0.6, z + uz * 2.9 + tz * 0.6, 1.8, 1.5, 1.0),
        boxAt(`pillarC_${n}_debrisB`, 'debris', 'C', x + ux * 4.9 - tx * 1.2, z + uz * 4.9 - tz * 1.2, 1.3, 1.1, 0.7),
      ],
    };
  });

  return {
    name: '熔芯突围 · 白盒关卡',
    /** 推进方向：玩家从 +Z 走向 -Z */
    forward: { x: 0, z: -1 },
    /** 墙的厚度：通道两端的墙厚区在通道口处是空的，算作地图的一部分 */
    wallThickness: 1,

    zones: {
      A: { id: 'A', name: '装卸坞', shape: 'rect', minX: -20, maxX: 20, minZ: -18, maxZ: 18 },
      B: { id: 'B', name: '熔炼厅', shape: 'rect', minX: -22, maxX: 22, minZ: -68, maxZ: -28 },
      C: { id: 'C', name: '核心井', shape: 'circle', cx: 0, cz: -97, r: 20 },
    },

    corridors: [
      { id: 'AB', name: 'A→B 通道', from: 'A', to: 'B', minX: -3, maxX: 3, minZ: -27, maxZ: -19 },
      { id: 'BC', name: 'B→C 通道', from: 'B', to: 'C', minX: -3, maxX: 3, minZ: -77, maxZ: -69 },
    ],

    /** 静态碰撞体（不含闸门门板） */
    colliders,

    /** C 区立柱被撞毁后的残骸形态（pillarsDown = true 时替换掉完好的立柱） */
    pillarWrecks,

    /** 危险区域：本步只在数据里标记并在地面画橙色，不做伤害 */
    hazards: [
      { id: 'pool', zone: 'B', name: '熔池', minX: -5, maxX: 5, minZ: -53, maxZ: -43 },
    ],

    /**
     * 靶机（步骤 3 的测试用目标）：3 个固定、2 个沿直线来回平移、1 个绕圈。
     * 全部放在 A 区，都不与掩体 / 墙重叠，中轴线（|x| < 3）留空给玩家走。
     * 生命值、半径、高度、重生时间这些数值在 CONFIG.target 里。
     */
    targets: [
      // ── 固定 ──
      { id: 'target-1', x: -5, z: 0, motion: { type: 'static' } },
      { id: 'target-2', x: 5, z: -4, motion: { type: 'static' } },
      { id: 'target-3', x: -12, z: -4, motion: { type: 'static' } },
      // ── 沿直线来回平移（速度 CONFIG.target.moverSpeed） ──
      {
        id: 'target-4',
        x: -4,
        z: -16.5,
        motion: { type: 'line', ax: -8, az: -16.5, bx: 8, bz: -16.5, t: 0.25 },
      },
      {
        id: 'target-5',
        x: 17.5,
        z: -8.5,
        motion: { type: 'line', ax: 17.5, az: -14, bx: 17.5, bz: -3, t: 0.5 },
      },
      // ── 绕圈 ──
      {
        id: 'target-6',
        x: 0,
        z: 7,
        motion: { type: 'circle', cx: 0, cz: 3.5, r: 3.5, angle: 0 },
      },
    ],

    /**
     * 闸门：open 为 true 时门板不参与碰撞、也不显示；false 时门板挡住通道。
     * frame 是门框装饰（不参与碰撞）。
     */
    gates: [
      {
        id: 'gateAB',
        corridor: 'AB',
        open: true,
        z: -23,
        halfWidth: 3,
        door: box('gateAB_door', 'gateDoor', 'AB', -3, 3, -23.4, -22.6, 0, GATE_H),
        frame: [
          box('gateAB_post_w', 'gateFrame', 'AB', -3.5, -3.02, -23.5, -22.5, 0, GATE_H + 0.6),
          box('gateAB_post_e', 'gateFrame', 'AB', 3.02, 3.5, -23.5, -22.5, 0, GATE_H + 0.6),
          box('gateAB_beam', 'gateFrame', 'AB', -3.5, 3.5, -23.5, -22.5, GATE_H, GATE_H + 0.6),
        ],
      },
      {
        id: 'gateBC',
        corridor: 'BC',
        open: true,
        z: -73,
        halfWidth: 3,
        door: box('gateBC_door', 'gateDoor', 'BC', -3, 3, -73.4, -72.6, 0, GATE_H),
        frame: [
          box('gateBC_post_w', 'gateFrame', 'BC', -3.5, -3.02, -73.5, -72.5, 0, GATE_H + 0.6),
          box('gateBC_post_e', 'gateFrame', 'BC', 3.02, 3.5, -73.5, -72.5, 0, GATE_H + 0.6),
          box('gateBC_beam', 'gateFrame', 'BC', -3.5, 3.5, -73.5, -72.5, GATE_H, GATE_H + 0.6),
        ],
      },
    ],

    /**
     * 出生点：本步只是数据，不使用。
     * yaw = 0 表示面向 -Z（推进方向）。
     */
    spawns: {      A: {
        // 离南墙留足 6 米：出生时相机（向后 4.2 米）不会被墙挡住
        player: { x: 0, z: 12, yaw: 0 },
        enemies: [
          { x: -17, z: 15, yaw: 0 },
          { x: 17, z: 15, yaw: 0 },
          { x: -17, z: -15, yaw: 0 },
          { x: 17, z: -15, yaw: 0 },
          { x: 0, z: -6, yaw: 0 },
          { x: -11, z: 3, yaw: 0 },
          { x: 11, z: -3, yaw: 0 },
          { x: -10, z: -16, yaw: 0 },
        ],
      },
      B: {
        player: { x: 0, z: -34, yaw: 0 },
        enemies: [
          { x: -19, z: -30, yaw: 0 },
          { x: 19, z: -30, yaw: 0 },
          { x: -19, z: -66, yaw: 0 },
          { x: 19, z: -66, yaw: 0 },
          { x: -8, z: -48, yaw: 0 },
          { x: 8, z: -48, yaw: 0 },
          { x: -14, z: -36, yaw: 0 },
          { x: 14, z: -60, yaw: 0 },
        ],
      },
      C: {
        player: { x: 0, z: -84, yaw: 0 },
        enemies: [40, 80, 120, 160, 200, 240, 280, 320].map((deg) => {
          const phi = (deg * Math.PI) / 180;
          return { x: Math.sin(phi) * 15, z: -97 + Math.cos(phi) * 15, yaw: 0 };
        }),
      },
    },

    /** 地图外包框（测试与相机用） */
    bounds: { minX: -24, maxX: 24, minZ: -119, maxZ: 20 },
  };
}

export const LEVEL = buildLevel();

/**
 * 某个点是否在地图可行走范围内（区域或通道的并集）。
 *
 * 通道两端的墙厚区在通道口处是空的（那里没有墙），所以通道的 z 范围要各外扩一个墙厚。
 *
 * @param {object} level
 * @param {number} x
 * @param {number} z
 * @param {number} [margin] 允许的误差
 */
export function isInsideMap(level, x, z, margin = 0) {
  const t = level.wallThickness + margin;
  for (const corridor of level.corridors) {
    if (
      x >= corridor.minX - margin &&
      x <= corridor.maxX + margin &&
      z >= corridor.minZ - t &&
      z <= corridor.maxZ + t
    ) {
      return true;
    }
  }
  for (const zone of Object.values(level.zones)) {
    if (zone.shape === 'rect') {
      if (
        x >= zone.minX - margin &&
        x <= zone.maxX + margin &&
        z >= zone.minZ - margin &&
        z <= zone.maxZ + margin
      ) {
        return true;
      }
    } else {
      const dx = x - zone.cx;
      const dz = z - zone.cz;
      const r = zone.r + margin;
      if (dx * dx + dz * dz <= r * r) return true;
    }
  }
  return false;
}

/**
 * 某个点所在的区域。通道内返回通道信息。
 *
 * 区域范围外扩一个墙厚，这样站在通道口、还没进通道时算作所在的区域，
 * 而不是落到「地图外」。
 *
 * @returns {{id: string, name: string, kind: 'zone'|'corridor'|'outside'}}
 */
export function zoneAt(level, x, z) {
  const t = level.wallThickness;
  for (const zone of Object.values(level.zones)) {
    if (zone.shape === 'rect') {
      if (
        x >= zone.minX - t &&
        x <= zone.maxX + t &&
        z >= zone.minZ - t &&
        z <= zone.maxZ + t
      ) {
        return { id: zone.id, name: zone.name, kind: 'zone' };
      }
    } else {
      const dx = x - zone.cx;
      const dz = z - zone.cz;
      const r = zone.r + t;
      if (dx * dx + dz * dz <= r * r) {
        return { id: zone.id, name: zone.name, kind: 'zone' };
      }
    }
  }
  for (const corridor of level.corridors) {
    if (
      x >= corridor.minX &&
      x <= corridor.maxX &&
      z >= corridor.minZ &&
      z <= corridor.maxZ
    ) {
      return { id: corridor.id, name: corridor.name, kind: 'corridor' };
    }
  }
  return { id: '-', name: '地图外', kind: 'outside' };
}

/**
 * 当前生效的碰撞体：静态碰撞体 + 关闭着的闸门门板。
 * @param {object} level
 * @param {Record<string, boolean>} [gateOpen] 闸门 id → 是否打开；缺省用关卡默认值
 * @param {boolean} [pillarsDown] C 区立柱是否全部已被撞毁（换成残骸形态的碰撞体）
 * @param {Set<string>} [destroyedPillars] Boss 战：已经被撞毁的立柱 id（按根替换成残骸；优先于 pillarsDown）
 */
export function buildActiveColliders(level, gateOpen, pillarsDown = false, destroyedPillars = null) {
  let list = level.colliders;
  const wrecks = level.pillarWrecks || [];
  if (destroyedPillars && destroyedPillars.size > 0) {
    list = list.filter((c) => !(c.wreckId && destroyedPillars.has(c.wreckId)));
    for (const wreck of wrecks) {
      if (destroyedPillars.has(wreck.id)) list.push(wreck.stump, ...wreck.debris);
    }
  } else if (pillarsDown && wrecks.length > 0) {
    list = list.filter((c) => !c.wreckId);
    for (const wreck of wrecks) {
      list.push(wreck.stump, ...wreck.debris);
    }
  } else {
    list = list.slice();
  }
  for (const gate of level.gates) {
    const open = gateOpen && gate.id in gateOpen ? gateOpen[gate.id] : gate.open;
    if (!open) list.push(gate.door);
  }
  return list;
}
