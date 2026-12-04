/**
 * C 区「核心井」的布局、灯光与光柱（纯数据）。
 *
 * 场景构建（zoneC.js）、灯光（render/lighting.js）、体积光（render/volumetrics.js）都读这一份，
 * 保证「灯具模型」「真正的光源」「光柱」在同一个位置。
 *
 * 纪律：
 *   - 环形墙、立柱的外观由碰撞数据生成，这里只放「不影响通行」的陈设与灯具；
 *   - 贴墙的道具凸出墙面不超过 0.4 米（玩家半径 0.5 米，贴墙时身体进不到 0.5 米以内），
 *     其余道具挂在吊顶下面，玩家走不到；
 *   - 所有导出名一律以 C_ 开头（plan.js 用 `export *` 汇总三个区域的文件，重名会冲突）。
 */

import { CEILING_Y, ceilingSpot, pointLight } from './planShared.js';

/** C 区（与 level.js 的 zones.C 一致） */
export const ZONE_C = { cx: 0, cz: -97, r: 20 };

/** 环形墙开口：通道口在正南（+Z）方向，|x| < 4.3（逻辑层的墙段在这里断开） */
export const C_OPENING_HALF_ANGLE = Math.asin(4.3 / 20);

/**
 * 表现层圆弧墙的端头：比开口再往里收 0.1 米，藏在门垛里
 * （圆弧墙的半径是 20.05，所以按 20.05 算角度）。
 */
export const C_WALL_ARC_HALF_ANGLE = Math.asin(4.2 / 20.05);

/** 环形墙分段数：每段一块墙板；段与段之间一根壁柱，壁柱上装一条竖向灯带 */
export const C_WALL_BAYS = 22;

/** 环形墙的墙面构件尺寸（米） */
export const C_WALL = {
  /** 壁柱：切向宽 / 径向凸出 */
  pilasterWidth: 0.62,
  pilasterDepth: 0.2,
  /** 灯带：贴在壁柱朝里的面上 */
  stripWidth: 0.14,
  stripDepth: 0.06,
  stripY0: 1.05,
  stripY1: 6.35,
  /** 踢脚线 */
  skirtingHeight: 0.34,
  skirtingDepth: 0.1,
  /** 腰线（横向钢带） */
  railY: 4.55,
  railHeight: 0.16,
  railDepth: 0.12,
};

/** 竖井：吊顶中央的开口，向上延伸到 34 米 */
export const C_SHAFT = {
  /** 开口半径 */
  r: 8,
  /** 井顶高度 */
  top: 34,
  /** 井口收边：一圈比吊顶低一截的环梁 */
  collarDepth: 0.5,
  collarWidth: 0.55,
  /** 每隔多少米一圈环形结构 */
  ringStep: 2.5,
  /** 环形结构凸出井壁多少米 / 自身多高 */
  ringDepth: 0.8,
  ringHeight: 0.7,
  /** 竖井里的竖肋数量 */
  ribs: 12,
};

/** 地面同心环：从圆心向外。kind 决定用哪种材质（hatch 井口盖板 / rim 围边 / plate 钢板 / grate 格栅） */
export const C_FLOOR_RINGS = [
  { r0: 0, r1: 4.3, kind: 'hatch' },
  { r0: 4.3, r1: 5.0, kind: 'rim' },
  { r0: 5.0, r1: 8.2, kind: 'plate' },
  { r0: 8.2, r1: 10.2, kind: 'grate' },
  { r0: 10.2, r1: 14.2, kind: 'plate' },
  { r0: 14.2, r1: 15.8, kind: 'grate' },
  { r0: 15.8, r1: 20.3, kind: 'plate' },
];

/** 中央井口（本步是盖着的，Boss 以后从这里升起） */
export const C_WELL = {
  /** 盖板 / 围边的高度（贴地，玩家可以走上去） */
  coverY: 0.02,
  rimY: 0.07,
  /** 盖板上的加强筋数量 */
  ribs: 8,
  /** 中心轮毂半径 */
  hubR: 0.9,
  /** 盖板外沿的井口标识环（自发光） */
  markR0: 3.82,
  markR1: 3.98,
  /** 格栅下面的坑有多深 */
  pitDepth: 0.75,
  /** 井口盖板打开后露出的竖井坑有多深 */
  shaftDepth: 3.2,
};

/** 地面引导线（自发光）：{ kind: 'line', x, z0, z1, w } 或 { kind: 'ring', r0, r1 } 或 { kind: 'radial', a, r0, r1, w } */
export const C_FLOOR_MARKS = [
  // 井口围边外侧的标识环
  { kind: 'ring', r0: 5.06, r1: 5.16 },
  // 从通道口到井口的两条引导线
  { kind: 'line', x: -2.3, z0: -92.2, z1: -78.3, w: 0.09 },
  { kind: 'line', x: 2.3, z0: -92.2, z1: -78.3, w: 0.09 },
  // 外环格栅内侧的标识环
  { kind: 'ring', r0: 14.07, r1: 14.15 },
  // 从井口指向四根立柱的放射线（停在格栅之前）
  { kind: 'radial', a: Math.atan2(9, 9), r0: 5.3, r1: 8.05, w: 0.08 },
  { kind: 'radial', a: Math.atan2(9, -9), r0: 5.3, r1: 8.05, w: 0.08 },
  { kind: 'radial', a: Math.atan2(-9, -9), r0: 5.3, r1: 8.05, w: 0.08 },
  { kind: 'radial', a: Math.atan2(-9, 9), r0: 5.3, r1: 8.05, w: 0.08 },
];

/**
 * C 区吊顶灯（4 盏聚光，偏向暗青）。
 * 放在外环的四个斜角上 —— 立柱正上方不能挂灯（柱身一直顶到吊顶）。
 */
export const C_CEILING_LAMPS = [45, 135, 225, 315].map((deg) => {
  const a = (deg * Math.PI) / 180;
  return { x: ZONE_C.cx + Math.sin(a) * 15.5, z: ZONE_C.cz + Math.cos(a) * 15.5, y: CEILING_Y - 0.1 };
});

/** 吊顶下的结构板（挂在吊顶下沿）：沿外环等距排开 */
export const C_CEILING_PANELS = {
  model: 'structurePanel',
  scale: 2.6,
  radius: 12.2,
  count: 8,
};

/**
 * 贴墙道具。
 *   bay      贴在第几段墙板的中线上（0..C_WALL_BAYS-1，0 在通道口东侧）
 *   pilaster 贴在第几根壁柱的墙脚（0..C_WALL_BAYS）
 *   protrude 允许凸出墙面的最大深度（米）
 */
export const C_WALL_PROPS = [
  // 通风口：挂在腰线以上，隔一段一个
  ...[0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20].map((bay) => ({
    model: 'vent',
    bay,
    y: 5.55,
    scale: 2.2,
    protrude: 0.3,
    anchor: 'center',
    note: '通风口',
  })),
  // 管线面板：挂在腰线以下
  ...[1, 3, 5, 7, 9, 11, 13, 15, 17, 19].map((bay) => ({
    model: 'pipesPanel',
    bay,
    y: 1.55,
    scale: 1.4,
    protrude: 0.3,
    anchor: 'center',
    note: '管线面板',
  })),
  // 墙面支架
  ...[2, 6, 10, 14, 18].map((bay) => ({
    model: 'support',
    bay,
    y: 2.6,
    scale: 1.0,
    protrude: 0.3,
    anchor: 'center',
    note: '墙面支架',
  })),
  // 状态屏：通道口两侧各一块，东西墙各一块
  ...[0, 4, 16, 21].map((bay) => ({
    model: 'displayWall',
    bay,
    y: 1.95,
    scale: 1.6,
    protrude: 0.4,
    anchor: 'center',
    note: '状态屏',
  })),
  // 壁柱墙脚墩（两端的壁柱位置是通道口的门垛，不摆）
  ...Array.from({ length: C_WALL_BAYS - 1 }, (_, i) => ({
    model: 'wallPillar',
    pilaster: i + 1,
    y: 0,
    scale: 1.0,
    protrude: 0.42,
    anchor: 'bottom',
    note: '墙脚墩',
  })),
];

/**
 * C 区道具的统一材质调整：下载模型自带的配色偏暖 / 偏杂，
 * 这里统一压成暗青色的金属，和 C 区的配色纪律一致（也让同类道具共用一份材质）。
 */
export const C_PROP_TWEAK = { color: 0x2a3b42, metalness: 0.72, roughness: 0.48 };

/** C 区点光：环形墙竖向青色灯带（3 盏点光近似） */
export const C_POINT_LIGHTS = {
  stripW: { x: -17.5, y: 3.2, z: -97, color: 0x1fd0e0, intensity: 38, distance: 18 },
  stripE: { x: 17.5, y: 3.2, z: -97, color: 0x1fd0e0, intensity: 38, distance: 18 },
  stripN: { x: 0, y: 3.2, z: -114.5, color: 0x1fd0e0, intensity: 38, distance: 18 },
};

/**
 * 竖井天光：从竖井顶上打下来的一盏聚光（render/lighting.js 直接用这一份）。
 * 光源放在竖井里（y = 26），光锥穿过井口落在中央井口一带。
 */
export const C_SKYLIGHT = {
  x: ZONE_C.cx,
  y: 26,
  z: ZONE_C.cz,
  tx: ZONE_C.cx,
  ty: 0,
  tz: ZONE_C.cz,
  color: 0xbdeeff,
  intensity: 340,
  distance: 70,
  angle: 0.25,
  penumbra: 0.75,
  decay: 1.2,
};

/**
 * C 区的点缀光（render/lighting.js 直接用这一份）。
 *   spots  最多 6 盏（高档位 accentSpots = 6），points 最多 3 盏（accentPoints = 3）。
 *   数量固定是为了不触发着色器重编译。
 *   竖井天光排在第一位：中 / 低档位只取前几盏时，天光一定在。
 */
export const C_LIGHT_SET = {
  spots: [C_SKYLIGHT, ...C_CEILING_LAMPS.map((l) => ceilingSpot(l, 0x7fe6f0, 52))],
  points: [
    { ...pointLight(C_POINT_LIGHTS.stripW), id: 'stripW' },
    { ...pointLight(C_POINT_LIGHTS.stripE), id: 'stripE' },
    { ...pointLight(C_POINT_LIGHTS.stripN), id: 'stripN' },
  ],
};

/**
 * C 区自定义光柱（体积光）。字段说明：
 *   x, y, z               光柱顶端（光源）位置
 *   topRadius / bottomRadius   锥形网格的上 / 下半径
 *   height                光柱长度（米）
 *   drop                  锥顶在光源下方多少米（0 = 锥顶就在光源处）
 *   intensity             亮度系数（默认 0.24）
 *   tiltX / tiltZ         倾斜角（弧度）
 *   scaleX / scaleZ       横向压扁 / 拉宽
 * 吊顶灯（C_CEILING_LAMPS）已经各有一根默认形状的光柱，这里只登记竖井天光：
 * 一根较亮的核心光柱 + 一圈更淡的晕。
 *
 * 注意 height 比井顶高度多 6 米：光柱着色器会把最下面 22% 淡出，
 * 锥底埋到地面以下 6 米，这段淡出就被地面挡住，房间里看到的光柱是从上到下都亮的。
 */
export const C_SHAFTS = [
  { x: ZONE_C.cx, y: 33.5, z: ZONE_C.cz, topRadius: 1.3, bottomRadius: 4.9, height: 39.5, drop: 0, intensity: 0.46 },
  { x: ZONE_C.cx, y: 33.5, z: ZONE_C.cz, topRadius: 2.1, bottomRadius: 6.6, height: 39.5, drop: 0, intensity: 0.17 },
];
