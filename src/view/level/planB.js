/**
 * B 区「熔炼厅」的布局（纯数据）。
 *
 * 场景构建（zoneB.js）和灯光（render/lighting.js）都读这一份，保证「灯具模型」和「真正的光源」
 * 在同一个位置。
 *
 * 纪律：
 *   - 掩体 / 墙 / 圆柱 / 矮墙 / 围栏的外观由碰撞数据生成，这里只放「不影响通行」的陈设；
 *   - 贴墙的道具，凸出墙面的深度不超过 0.45 米 —— 玩家半径 0.5 米，贴墙时身体进不到 0.5 米以内；
 *     离地 2.6 米以上的管线不受这条限制（镜头和角色都够不到）；
 *   - 所有导出名一律以 B_ 开头（plan.js 用 `export *` 汇总三个区域的文件，重名会冲突）。
 */

import { CEILING_Y, ceilingSpot, pointLight } from './planShared.js';

/** B 区净空范围（与 level.js 的 zones.B 一致） */
export const ZONE_B = { minX: -22, maxX: 22, minZ: -68, maxZ: -28 };

/** 熔池（与 level.js 的 hazards[0] 一致） */
export const POOL = { minX: -5, maxX: 5, minZ: -53, maxZ: -43 };

/** B 区吊顶暖色灯（4 盏聚光） */
export const B_CEILING_LAMPS = [
  { x: -11, z: -36 },
  { x: 11, z: -36 },
  { x: -11, z: -60 },
  { x: 11, z: -60 },
].map((p) => ({ ...p, y: CEILING_Y - 0.1 }));

/** B 区点光：熔池两盏（照亮周围）+ 一盏警示灯 */
export const B_POINT_LIGHTS = {
  poolA: { x: -2.5, y: 1.6, z: -48, color: 0xff5a12, intensity: 60, distance: 20 },
  poolB: { x: 2.5, y: 1.6, z: -48, color: 0xff7a22, intensity: 60, distance: 20 },
  warn: { x: 0, y: 3.4, z: -29.5, color: 0xff6a1a, intensity: 18, distance: 12 },
};

/**
 * B 区的点缀光（render/lighting.js 直接用这一份）。
 *   spots  最多 6 盏（高档位 accentSpots = 6），points 最多 3 盏（accentPoints = 3）。
 *   数量固定是为了不触发着色器重编译。
 */
export const B_LIGHT_SET = {
  spots: B_CEILING_LAMPS.map((l) => ceilingSpot(l, 0xffb070, 90)),
  points: [
    { ...pointLight(B_POINT_LIGHTS.poolA), id: 'poolA' },
    { ...pointLight(B_POINT_LIGHTS.poolB), id: 'poolB' },
    { ...pointLight(B_POINT_LIGHTS.warn), id: 'warn' },
  ],
};

/**
 * 熔池的外观：池沿矮边画在 hazard 范围之内（宽 curb 米、高 curbHeight 米，不挡路），
 * 熔液面比地面略高；警示斑马线贴在围栏外侧。
 */
export const B_POOL_LOOK = {
  curb: 0.3,
  curbHeight: 0.16,
  lavaY: 0.06,
  /** 围栏外沿到熔池边的距离（围栏碰撞盒在池边外 0.05–0.25 米） */
  railOuter: 0.25,
  zebraWidth: 0.8,
  /** 热浪噪声片：宽 × 高（米）与亮度 */
  hazeWidth: 6.0,
  hazeHeight: 1.8,
  hazeIntensity: 0.7,
};

/**
 * 熔池围栏的外观参数。围栏的碰撞盒只有 0.2 米厚、1.1 米高，
 * 所有部件（立柱 / 顶杆 / 中杆 / 底杆 / 格栅嵌板）都必须画在这个盒子里。
 */
export const B_RAIL = {
  /** 立柱截面边长 */
  post: 0.12,
  /** 立柱的最大间距 */
  postSpacing: 1.5,
  /** 顶杆警示条纹每一段的长度 */
  stripe: 0.3,
  /** 顶杆下沿（顶杆上沿 = 碰撞盒顶 1.1 米） */
  topY0: 1.0,
  /** 中杆 / 底杆的上下沿与截面 */
  midY0: 0.62,
  midY1: 0.68,
  bottomY0: 0.1,
  bottomY1: 0.16,
  bar: 0.08,
  /** 下半截格栅嵌板的厚度 */
  grille: 0.03,
};

/**
 * 熔炉立式罐体：8 根半径 1.0 的圆柱碰撞体的外观（误差 ≤0.2 米）。
 *   裙座 → 罐身 → 三道箍环 → 观火缝（一圈发光）→ 顶部肩台 → 烟道接进吊顶。
 */
export const B_TANK = {
  bodyR: 0.96,
  skirtR: 1.1,
  skirtH: 0.3,
  topY: 5.4,
  flueR: 0.5,
  hoopR: 1.02,
  hoopH: 0.16,
  hoops: [1.2, 2.6, 4.0],
  glowY0: 0.52,
  glowY1: 0.68,
};

/** 墙面熔炉外壳：贴西 / 东墙，凸出墙面 depth 米（加强筋凸出 ribDepth 米，仍 ≤0.45） */
export const B_FURNACE_SHELLS = [
  { wall: 'w', along: -40 },
  { wall: 'w', along: -56 },
  { wall: 'e', along: -40 },
  { wall: 'e', along: -56 },
].map((s) => ({ ...s, width: 4.4, height: 4.7, depth: 0.38, ribDepth: 0.45 }));

/**
 * 墙面粗管道：贴墙的水平圆管，离地 5 米以上（不影响通行）。
 *   offset 是管心离墙面的距离；n / s 墙的管子让开中间的通道口（|x| < 3.4）。
 */
export const B_WALL_PIPES = [
  { wall: 'w', y: 5.3, r: 0.22, offset: 0.3 },
  { wall: 'w', y: 5.95, r: 0.3, offset: 0.36 },
  { wall: 'e', y: 5.3, r: 0.22, offset: 0.3 },
  { wall: 'e', y: 5.95, r: 0.3, offset: 0.36 },
  { wall: 'n', y: 5.5, r: 0.28, offset: 0.34 },
  { wall: 's', y: 5.5, r: 0.28, offset: 0.34 },
];

/** 北墙高处的窗口（斜射光柱的来源）：自发光面板 + 深色窗框 */
export const B_WINDOWS = [
  { along: -14, width: 2.4, y0: 5.85, y1: 6.95 },
  { along: 14, width: 2.4, y0: 5.85, y1: 6.95 },
];

/**
 * 蒸汽口：墙上的 vent 模型 + 间歇喷出的蒸汽粒子。
 *   period / phase / burst  喷发周期（秒）、相位、每次喷发的时长（秒）
 */
export const B_STEAM_VENTS = [
  { wall: 'w', along: -48.5, y: 3.3, period: 7.5, phase: 0.4, burst: 1.8 },
  { wall: 'w', along: -64.5, y: 3.3, period: 9.2, phase: 3.6, burst: 1.6 },
  { wall: 'e', along: -48.5, y: 3.3, period: 8.3, phase: 1.9, burst: 1.8 },
  { wall: 'e', along: -64.5, y: 3.3, period: 10.1, phase: 5.3, burst: 1.6 },
];

/**
 * 贴墙陈设（下载的模型）。
 *   wall      贴哪面墙：'n'（z = -68）| 's'（z = -28）| 'w'（x = -22）| 'e'（x = 22）
 *   along     沿墙方向的位置（n/s 墙给 x，w/e 墙给 z）
 *   y         底面高度（anchor = 'center' 时是中心高度）
 *   protrude  凸出墙面的最大深度（米），超过就往墙里缩
 *   rotY      覆盖默认朝向（管线这类长件要顺着墙放）
 * 墙面熔炉外壳占掉西 / 东墙的 z ∈ [-42.2, -37.8] 与 [-58.2, -53.8]。
 */
export const B_WALL_PROPS = [
  // ── 西墙（x = -22）──
  { model: 'pipe', wall: 'w', along: -30.2, y: 0, scale: 0.5, protrude: 0.45, note: '墙角竖管' },
  { model: 'pipe', wall: 'w', along: -30.2, y: 1.0, scale: 0.5, protrude: 0.45, note: '墙角竖管' },
  { model: 'pipe', wall: 'w', along: -30.2, y: 2.0, scale: 0.5, protrude: 0.45, note: '墙角竖管' },
  { model: 'machineGenerator', wall: 'w', along: -33.6, y: 0, scale: 1.2, protrude: 0.45, note: '发电机' },
  { model: 'scifiComputer', wall: 'w', along: -36.4, y: 0, scale: 1.2, protrude: 0.45, note: '熔炉终端' },
  { model: 'pipesPanel', wall: 'w', along: -45.4, y: 1.4, scale: 1.4, protrude: 0.3, note: '管线面板' },
  { model: 'vent', wall: 'w', along: -48.5, y: 3.3, scale: 1.6, protrude: 0.3, note: '蒸汽口' },
  { model: 'barrelA', wall: 'w', along: -50.8, y: 0, scale: 1.0, protrude: 0.42, note: '油桶' },
  { model: 'barrelB', wall: 'w', along: -52.0, y: 0, scale: 0.8, protrude: 0.42, note: '油桶' },
  { model: 'shelfTall', wall: 'w', along: -60.6, y: 0, scale: 1.0, protrude: 0.45, note: '货柜' },
  { model: 'support', wall: 'w', along: -62.4, y: 3.2, scale: 1.4, protrude: 0.3, note: '墙面支架' },
  { model: 'vent', wall: 'w', along: -64.5, y: 3.3, scale: 1.6, protrude: 0.3, note: '蒸汽口' },
  { model: 'propaneTank', wall: 'w', along: -66.6, y: 0, scale: 0.55, protrude: 0.45, note: '储气罐' },
  { model: 'support', wall: 'w', along: -31.6, y: 3.2, scale: 1.4, protrude: 0.3, note: '墙面支架' },
  // ── 东墙（x = 22）──
  { model: 'pipe', wall: 'e', along: -30.2, y: 0, scale: 0.5, protrude: 0.45, note: '墙角竖管' },
  { model: 'pipe', wall: 'e', along: -30.2, y: 1.0, scale: 0.5, protrude: 0.45, note: '墙角竖管' },
  { model: 'pipe', wall: 'e', along: -30.2, y: 2.0, scale: 0.5, protrude: 0.45, note: '墙角竖管' },
  { model: 'machineGenerator', wall: 'e', along: -33.6, y: 0, scale: 1.2, protrude: 0.45, note: '发电机' },
  { model: 'scifiComputer', wall: 'e', along: -36.4, y: 0, scale: 1.2, protrude: 0.45, note: '熔炉终端' },
  { model: 'pipesPanel', wall: 'e', along: -45.4, y: 1.4, scale: 1.4, protrude: 0.3, note: '管线面板' },
  { model: 'vent', wall: 'e', along: -48.5, y: 3.3, scale: 1.6, protrude: 0.3, note: '蒸汽口' },
  { model: 'crateC', wall: 'e', along: -50.8, y: 0, scale: 1.0, protrude: 0.45, note: '货箱' },
  { model: 'scifiCrate', wall: 'e', along: -52.2, y: 0, scale: 0.9, protrude: 0.45, note: '货箱' },
  { model: 'shelfTall', wall: 'e', along: -60.6, y: 0, scale: 1.0, protrude: 0.45, note: '货柜' },
  { model: 'support', wall: 'e', along: -62.4, y: 3.2, scale: 1.4, protrude: 0.3, note: '墙面支架' },
  { model: 'vent', wall: 'e', along: -64.5, y: 3.3, scale: 1.6, protrude: 0.3, note: '蒸汽口' },
  { model: 'propaneTank', wall: 'e', along: -66.6, y: 0, scale: 0.55, protrude: 0.45, note: '储气罐' },
  { model: 'support', wall: 'e', along: -31.6, y: 3.2, scale: 1.4, protrude: 0.3, note: '墙面支架' },
  // ── 南墙（z = -28，通道口两侧）──
  { model: 'wallPillar', wall: 's', along: -3.7, y: 0, scale: 1.0, protrude: 0.45, note: '通道口门垛' },
  { model: 'wallPillar', wall: 's', along: 3.7, y: 0, scale: 1.0, protrude: 0.45, note: '通道口门垛' },
  { model: 'displayWall', wall: 's', along: -7, y: 1.5, scale: 1.6, protrude: 0.4, note: '状态屏' },
  { model: 'displayWall', wall: 's', along: 7, y: 1.5, scale: 1.6, protrude: 0.4, note: '状态屏' },
  { model: 'kenneyPipe', wall: 's', along: -10.5, y: 3.95, scale: 1.4, protrude: 0.45, note: '管线接头' },
  { model: 'pipesPanel', wall: 's', along: -13.5, y: 1.4, scale: 1.4, protrude: 0.3, note: '管线面板' },
  { model: 'lightStand', wall: 's', along: 10.5, y: 0, scale: 0.9, protrude: 0.45, note: '落地工作灯' },
  { model: 'pipesA', wall: 's', along: 14, y: 3.95, scale: 0.6, protrude: 0.4, rotY: Math.PI / 2, note: '横向管线' },
  { model: 'wallModular', wall: 's', along: 18.5, y: 2.3, scale: 1.25, protrude: 0.3, note: '墙板模块' },
  // ── 北墙（z = -68，通道口两侧）──
  { model: 'wallPillar', wall: 'n', along: -3.7, y: 0, scale: 1.0, protrude: 0.45, note: '通道口门垛' },
  { model: 'wallPillar', wall: 'n', along: 3.7, y: 0, scale: 1.0, protrude: 0.45, note: '通道口门垛' },
  { model: 'pipesA', wall: 'n', along: -6.5, y: 3.95, scale: 0.6, protrude: 0.4, rotY: Math.PI / 2, note: '横向管线' },
  { model: 'pipesA', wall: 'n', along: 6.5, y: 3.95, scale: 0.6, protrude: 0.4, rotY: Math.PI / 2, note: '横向管线' },
  { model: 'pipesPanel', wall: 'n', along: -9.5, y: 1.4, scale: 1.4, protrude: 0.3, note: '管线面板' },
  { model: 'pipesPanel', wall: 'n', along: 9.5, y: 1.4, scale: 1.4, protrude: 0.3, note: '管线面板' },
  { model: 'barrelA', wall: 'n', along: -12.2, y: 0, scale: 1.0, protrude: 0.42, note: '油桶' },
  { model: 'barrelB', wall: 'n', along: -13.3, y: 0, scale: 0.8, protrude: 0.42, note: '油桶' },
  { model: 'crateC', wall: 'n', along: 12.2, y: 0, scale: 1.0, protrude: 0.45, note: '货箱' },
  { model: 'scifiCrate', wall: 'n', along: 13.6, y: 0, scale: 0.9, protrude: 0.45, note: '货箱' },
  { model: 'shelfTall', wall: 'n', along: -17.5, y: 0, scale: 1.0, protrude: 0.45, note: '货柜' },
  { model: 'shelfTall', wall: 'n', along: 17.5, y: 0, scale: 1.0, protrude: 0.45, note: '货柜' },
];

/**
 * 吊顶下的暗部轮廓：吊轨（metalSupport 模型）+ 桥式起重梁 + 小车 + 浇包 + 料斗。
 * 全部挂在熔池正上方，离地 3.7 米以上。
 */
export const B_OVERHEAD = {
  /** 吊轨：沿 Z 方向的两条轨道，模型长轴沿自身 Z（段数与缩放由 zoneB.js 按模型实际长度算） */
  rails: { model: 'metalSupport', x: [-8.5, 8.5], y: 6.2, z0: -64, z1: -36 },
  /** 桥式起重梁（代码几何体） */
  bridge: { z: -48, half: 0.45, y0: 5.72, y1: 6.02, x: 9.0 },
  /** 小车（挂在梁下） */
  trolley: { x0: 1.2, x1: 2.6, y0: 5.42, y1: 5.72, z: -48, half: 0.3 },
  /** 浇包：罐体 + 吊梁 + 里面的熔液（自发光） */
  ladle: { x: 1.9, z: -48, r: 0.62, y0: 3.75, y1: 4.55 },
  /** 料斗：上宽下窄的漏斗 + 出料口 */
  hopper: { x: -2.4, z: -48, rTop: 0.95, rBottom: 0.32, y0: 4.25, y1: 5.25, spoutR: 0.3, spoutY0: 4.0 },
};

/** 火星粒子的对象池容量（按画质档位） */
export const B_SPARK_CAP = { high: 160, mid: 90, low: 40 };

/** 蒸汽粒子的对象池容量（按画质档位） */
export const B_STEAM_CAP = { high: 70, mid: 40, low: 16 };

/**
 * B 区自定义光柱（体积光）。每项是一盏「看得见的光柱」，字段：
 *   x, y, z        光柱顶端（光源）的位置
 *   color          颜色
 *   topRadius      顶端半径（缺省用 planShared.js 的 SHAFT.topRadius）
 *   bottomRadius   落地半径
 *   height         锥体高度
 *   drop           锥顶在光源下方多少米
 *   intensity      亮度（缺省 0.24）
 *   tiltX / tiltZ  倾斜角（弧度）：tiltX > 0 底端偏向 -Z；tiltZ > 0 底端偏向 +X
 *   scaleX / scaleZ 横向压扁 / 拉宽（做扁平的暖色光雾用）
 *
 * 吊顶灯（B_CEILING_LAMPS）已经各有一根默认形状的光柱，这里只登记额外的。
 */
export const B_SHAFTS = [
  // 熔池上方的暖色光雾：一根压得很低、很宽的锥体，底端罩住整个熔池
  { x: 0, y: 2.7, z: -48, topRadius: 1.8, bottomRadius: 3.4, height: 2.2, drop: 0.2, intensity: 0.18, note: '熔池上方的暖色光雾' },
  // 北墙两扇高窗斜射下来的光柱：tiltX < 0 让底端偏向 +Z（朝房间里倒）
  { x: -14, y: 6.8, z: -67.5, color: 0xffd2a0, topRadius: 0.5, bottomRadius: 1.3, height: 7.6, drop: 0.15, tiltX: -0.62, intensity: 0.28, note: '北墙高窗斜射光柱' },
  { x: 14, y: 6.8, z: -67.5, color: 0xffd2a0, topRadius: 0.5, bottomRadius: 1.3, height: 7.6, drop: 0.15, tiltX: -0.62, intensity: 0.28, note: '北墙高窗斜射光柱' },
];
