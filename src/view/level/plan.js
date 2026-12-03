/**
 * A 区「装卸坞」的陈设布局（纯数据）。
 *
 * 场景构建（zoneA.js）和灯光（render/lighting.js）都读这一份，保证「灯具模型」和「真正的光源」
 * 在同一个位置。
 *
 * 纪律：
 *   - 掩体 / 墙的外观由碰撞数据生成，这里只放「不影响通行」的陈设；
 *   - 贴墙的道具，凸出墙面的深度不超过 0.45 米 —— 玩家半径 0.5 米，贴墙时身体进不到 0.5 米以内，
 *     所以这样摆既不会挡路，也不会穿模；
 *   - 其余道具放在掩体顶部（y = 2.6 米以上）。
 */

/** A 区净空范围（与 level.js 的 zones.A 一致） */
export const ZONE_A = { minX: -20, maxX: 20, minZ: -18, maxZ: 18 };

/** 视觉墙高（碰撞数据里墙高 4 米是白盒尺寸；表现层的墙更高，相机永远看不到墙外） */
export const WALL_HEIGHT = 7;
/** 吊顶高度 */
export const CEILING_Y = 7.4;

/** 掩体高度（与 CONFIG.visuals.coverHeight 一致，道具要放在它上面） */
export const COVER_TOP = 2.6;

/**
 * 吊顶冷白灯：位置 + 光柱参数。
 * 6 盏，全部是真正的聚光光源，下方有可见的照亮范围与光柱。
 */
export const CEILING_LAMPS = [
  { x: -12, z: 8 },
  { x: 0, z: 8 },
  { x: 12, z: 8 },
  { x: -12, z: -8 },
  { x: 0, z: -8 },
  { x: 12, z: -8 },
].map((p) => ({ ...p, y: CEILING_Y - 0.1 }));

/** 光柱：锥形网格的上下半径、高度，以及锥顶在灯具下方多少米 */
export const SHAFT = { topRadius: 0.32, bottomRadius: 2.5, height: CEILING_Y - 1.5, drop: 1.4 };

/**
 * 点状点缀光（每区最多 3 个）。
 *   gate  —— 闸门状态灯：青色（开）/ 红色（关），由逻辑层闸门状态驱动
 *   warn  —— 橙色警示灯
 *   console —— 控制台青色状态灯
 */
export const POINT_LIGHTS = {
  gate: { x: 0, y: 3.9, z: -21.6, color: 0x1fd0e0, intensity: 26, distance: 16 },
  warn: { x: -4.6, y: 3.4, z: -17.5, color: 0xff6a1a, intensity: 18, distance: 12 },
  console: { x: -19.1, y: 1.9, z: 3.2, color: 0x1fd0e0, intensity: 14, distance: 9 },
};

/**
 * 贴墙道具：{ model, x, z, y, rotY, scale, wall }
 *   wall: 道具贴的是哪面墙（'w' | 'e' | 'n' | 's'），用来决定朝向与凸出深度
 *   protrude: 凸出墙面的最大深度（米），超过就往墙里缩
 */
export const WALL_PROPS = [
  // ── 北墙（z = -18，通道口两侧）──
  { model: 'displayWall', x: -6.5, y: 1.5, wall: 'n', scale: 1.6, protrude: 0.4, note: '闸门旁状态屏' },
  { model: 'displayWall', x: 6.5, y: 1.5, wall: 'n', scale: 1.6, protrude: 0.4, note: '闸门旁状态屏' },
  { model: 'shelfTall', x: -11.5, y: 0, wall: 'n', scale: 1.0, protrude: 0.45, note: '货柜' },
  { model: 'shelfTall', x: 13.5, y: 0, wall: 'n', scale: 1.0, protrude: 0.45, note: '货柜' },
  { model: 'vent', x: -16, y: 5.3, wall: 'n', scale: 2.2, protrude: 0.3, note: '通风口' },
  { model: 'vent', x: -8, y: 5.3, wall: 'n', scale: 2.2, protrude: 0.3, note: '通风口' },
  { model: 'vent', x: 8, y: 5.3, wall: 'n', scale: 2.2, protrude: 0.3, note: '通风口' },
  { model: 'vent', x: 16, y: 5.3, wall: 'n', scale: 2.2, protrude: 0.3, note: '通风口' },
  { model: 'pipesPanel', x: -14.2, y: 1.4, wall: 'n', scale: 1.4, protrude: 0.3, note: '管线面板' },
  { model: 'pipesPanel', x: 10.2, y: 1.4, wall: 'n', scale: 1.4, protrude: 0.3, note: '管线面板' },
  // ── 西墙（x = -20）──
  { model: 'computerLarge', x: -19.2, y: 0, z: 3.2, wall: 'w', scale: 1.0, protrude: 0.45, note: '控制台' },
  { model: 'machineGenerator', x: -19.2, y: 0, z: -4.5, wall: 'w', scale: 1.2, protrude: 0.45, note: '发电机' },
  { model: 'machineWireless', x: -19.2, y: 0, z: 11.5, wall: 'w', scale: 1.2, protrude: 0.45, note: '无线电机柜' },
  { model: 'barrelA', x: -19.4, y: 0, z: -12.5, wall: 'w', scale: 1.0, protrude: 0.42, note: '油桶' },
  { model: 'barrelB', x: -19.3, y: 0, z: 14.2, wall: 'w', scale: 0.8, protrude: 0.42, note: '油桶' },
  { model: 'vent', x: -20, y: 5.3, z: -8, wall: 'w', scale: 2.2, protrude: 0.3, note: '通风口' },
  { model: 'vent', x: -20, y: 5.3, z: 8, wall: 'w', scale: 2.2, protrude: 0.3, note: '通风口' },
  { model: 'support', x: -20, y: 3.2, z: -2, wall: 'w', scale: 1.4, protrude: 0.3, note: '墙面支架' },
  { model: 'support', x: -20, y: 3.2, z: 14, wall: 'w', scale: 1.4, protrude: 0.3, note: '墙面支架' },
  { model: 'lightStand', x: -19.3, y: 0, z: 7.4, wall: 'w', scale: 0.9, protrude: 0.45, note: '落地工作灯' },
  // ── 东墙（x = 20）──
  { model: 'scifiComputer', x: 19.3, y: 0, z: -3.4, wall: 'e', scale: 1.2, protrude: 0.45, note: '终端' },
  { model: 'scifiComputer', x: 19.3, y: 0, z: -5.2, wall: 'e', scale: 1.2, protrude: 0.45, note: '终端' },
  { model: 'propaneTank', x: 19.2, y: 0, z: 12.5, wall: 'e', scale: 0.55, protrude: 0.45, note: '储气罐' },
  { model: 'chimney', x: 19.5, y: 0, z: 6.5, wall: 'e', scale: 1.6, protrude: 0.4, note: '排气筒' },
  { model: 'chimney', x: 19.5, y: 0, z: -13.5, wall: 'e', scale: 1.6, protrude: 0.4, note: '排气筒' },
  { model: 'vent', x: 20, y: 5.3, z: -8, wall: 'e', scale: 2.2, protrude: 0.3, note: '通风口' },
  { model: 'vent', x: 20, y: 5.3, z: 8, wall: 'e', scale: 2.2, protrude: 0.3, note: '通风口' },
  { model: 'pipesPanel', x: 20, y: 1.4, z: 1.5, wall: 'e', scale: 1.4, protrude: 0.3, note: '管线面板' },
  { model: 'lightStand', x: 19.3, y: 0, z: -9.5, wall: 'e', scale: 0.9, protrude: 0.45, note: '落地工作灯' },
  // ── 南墙（z = 18）──
  { model: 'machineBarrel', x: -8.5, y: 0, z: 17.6, wall: 's', scale: 1.0, protrude: 0.45, note: '机械罐' },
  { model: 'satelliteDish', x: 9.5, y: 0, z: 17.6, wall: 's', scale: 1.0, protrude: 0.45, note: '天线' },
  { model: 'vent', x: -14, y: 5.3, z: 18, wall: 's', scale: 2.2, protrude: 0.3, note: '通风口' },
  { model: 'vent', x: 14, y: 5.3, z: 18, wall: 's', scale: 2.2, protrude: 0.3, note: '通风口' },
  { model: 'pipesPanel', x: 3.5, y: 1.4, z: 18, wall: 's', scale: 1.4, protrude: 0.3, note: '管线面板' },
  { model: 'pipesPanel', x: -3.5, y: 1.4, z: 18, wall: 's', scale: 1.4, protrude: 0.3, note: '管线面板' },
  // ── 西墙：嵌入式桌台 + 桌面终端 ──
  { model: 'tableInset', y: 0.78, z: 0.8, wall: 'w', scale: 1.3, protrude: 0.45, anchor: 'center', note: '嵌入式桌台' },
  { model: 'deskComputer', y: 1.04, z: 0.8, wall: 'w', scale: 1.1, protrude: 0.45, anchor: 'bottom', note: '桌面终端' },
  // ── 东墙：两台立式终端 ──
  { model: 'computer', y: 0, z: 3.4, wall: 'e', scale: 1.3, protrude: 0.45, note: '立式终端' },
  { model: 'computer', y: 0, z: 4.7, wall: 'e', scale: 1.1, protrude: 0.45, note: '立式终端' },
  // ── 墙角竖管：西北角、东南角各叠三节 ──
  { model: 'pipe', x: -19.3, y: 0, wall: 'n', scale: 0.5, protrude: 0.45, note: '墙角竖管' },
  { model: 'pipe', x: -19.3, y: 1.0, wall: 'n', scale: 0.5, protrude: 0.45, note: '墙角竖管' },
  { model: 'pipe', x: -19.3, y: 2.0, wall: 'n', scale: 0.5, protrude: 0.45, note: '墙角竖管' },
  { model: 'pipe', x: 19.3, y: 0, wall: 's', scale: 0.5, protrude: 0.45, note: '墙角竖管' },
  { model: 'pipe', x: 19.3, y: 1.0, wall: 's', scale: 0.5, protrude: 0.45, note: '墙角竖管' },
  { model: 'pipe', x: 19.3, y: 2.0, wall: 's', scale: 0.5, protrude: 0.45, note: '墙角竖管' },
];

/**
 * 墙面装饰：沿墙等距排布的立柱 / 墙板 / 横向管线。
 * 每项给出「沿墙方向」上的间距与高度。
 */
export const WALL_TRIM = {
  /** 立柱：每根凸出墙面 0.18 米 */
  pillars: { spacing: 6, width: 0.5, depth: 0.18, height: WALL_HEIGHT },
  /** 踢脚线 */
  skirting: { height: 0.32, depth: 0.06 },
  /** 横向管线：离地高度 */
  pipeY: 4.7,
  /** 墙板模块（下载的模型）沿墙的间距 */
  panelSpacing: 8,
  panelY: 2.6,
};

/**
 * A 区四面墙的横向钢梁（metalSupport，模型长轴沿自身 Z，所以贴南 / 北墙时要转 90°）。
 * 高度在踢脚线以上、通风口以下，不会和贴墙道具撞在一起。
 */
export const WALL_RAILS = {
  model: 'metalSupport',
  y: 3.95,
  scale: 0.8,
  protrude: 0.2,
  /** 沿墙方向的可用区间：北墙要让开中间的闸门通道口 */
  ranges: {
    n: [[-19.6, -3.9], [3.9, 19.6]],
    s: [[-19.6, 19.6]],
    w: [[-17.6, 17.6]],
    e: [[-17.6, 17.6]],
  },
};

/**
 * 通道侧墙的装饰：每条通道两面的墙都按同一套摆。
 *   offsets 是相对通道中心（闸门所在 z）的沿墙偏移。
 *   rotY = 0 表示模型长轴顺着墙（通道的墙是沿 Z 方向延伸的）。
 */
export const CORRIDOR_DECOR = [
  // 墙板模块
  { model: 'wallModular', y: 2.3, scale: 1.25, protrude: 0.3, offsets: [-2.75, 2.75], note: '墙板模块' },
  // 墙脚墩
  { model: 'wallPillar', y: 0, scale: 1.0, protrude: 0.45, offsets: [-3.6, -1.9, 1.9, 3.6], note: '墙脚墩' },
  // 横向管线
  { model: 'pipesA', y: 3.95, scale: 0.6, protrude: 0.4, rotY: 0, offsets: [-2.6, 2.6], note: '横向管线' },
  // 管线接头
  { model: 'kenneyPipe', y: 3.95, scale: 1.4, protrude: 0.45, offsets: [-3.7, 3.7], note: '管线接头' },
  // 墙面小装饰
  { model: 'wallDetail', y: 5.2, scale: 1.6, protrude: 0.3, offsets: [-2.6, 2.6], note: '墙面装饰' },
];

/** 通道吊顶下的结构板（挂在吊顶下沿） */
export const CORRIDOR_CEILING_PLATES = {
  model: 'structurePanel',
  scale: 2.6,
  offsets: [-2.4, 2.4],
};

/**
 * 掩体顶部的道具：{ model, cover, dx, dz, rotY, scale }
 *   cover 是掩体编号（1..10），dx/dz 是相对掩体中心的偏移。
 */
export const COVER_TOP_PROPS = [
  { model: 'scifiCrate', cover: 1, dx: -1.6, dz: 0, rotY: 0.3, scale: 1.2 },
  { model: 'scifiCrate', cover: 1, dx: -0.2, dz: 0.1, rotY: -0.4, scale: 1.0 },
  { model: 'pallet', cover: 1, dx: 1.6, dz: 0, rotY: 0.1, scale: 1.4 },
  { model: 'scifiContainer', cover: 2, dx: 0, dz: 1.4, rotY: 1.5708, scale: 1.3 },
  { model: 'crateA', cover: 2, dx: 0.1, dz: -1.5, rotY: 0.5, scale: 1.2 },
  { model: 'scifiPod', cover: 3, dx: 0, dz: 0, rotY: 0, scale: 0.72 },
  { model: 'crateA', cover: 4, dx: -1.8, dz: 0, rotY: 0.2, scale: 1.3 },
  { model: 'scifiCrate', cover: 4, dx: 1.5, dz: 0.1, rotY: 1.1, scale: 1.1 },
  { model: 'scifiContainer', cover: 5, dx: 0, dz: -1.6, rotY: 0, scale: 1.3 },
  { model: 'antenna', cover: 5, dx: 0, dz: 1.9, rotY: 0.7, scale: 1.6 },
  { model: 'pallet', cover: 6, dx: -1.4, dz: 0, rotY: 0.2, scale: 1.5 },
  { model: 'scifiCrate', cover: 6, dx: 0.6, dz: 0.2, rotY: 0.6, scale: 1.3 },
  { model: 'cubeCrate', cover: 7, dx: 0, dz: 0, rotY: 0.4, scale: 0.75 },
  { model: 'crateA', cover: 8, dx: -0.5, dz: 0, rotY: 0.3, scale: 1.2 },
  { model: 'scifiCrate', cover: 9, dx: 0, dz: 0.8, rotY: 0.9, scale: 1.2 },
  { model: 'pallet', cover: 10, dx: 0.9, dz: 0, rotY: 1.4, scale: 1.4 },
  { model: 'crateA', cover: 10, dx: -1.0, dz: 0.1, rotY: 0.8, scale: 1.1 },
];

/**
 * 掩体外观：每个掩体用哪种模型 / 贴图。
 *   kind: 'model' 用下载的模型铺满碰撞盒；'box' 用 PBR 贴图盒体 + 模型细节
 *   model: 键名（MODELS 里）
 *   label: 喷在侧面的编号
 */
export const COVER_LOOKS = {
  1: { kind: 'model', model: 'containerGreen', label: 'A-01', tint: 0x3f6b4a },
  2: { kind: 'model', model: 'containerRed', label: 'A-02', tint: 0x8a3a30, rotY: Math.PI / 2 },
  3: { kind: 'model', model: 'containerSmall', label: 'A-03', tint: 0x2f5f86 },
  4: { kind: 'model', model: 'containerRed', label: 'A-04', tint: 0x8a3a30 },
  5: { kind: 'model', model: 'containerGreen', label: 'A-05', tint: 0x3f6b4a, rotY: Math.PI / 2 },
  // 木箱堆：不套喷漆金属细节贴图（detail: null），材质参数走 props.js 的 MODEL_TWEAK.crateB
  6: { kind: 'model', model: 'crateB', label: 'A-06', tint: 0x6d5a3c, stack: 2, detail: null },
  7: { kind: 'model', model: 'containerSmall', label: 'A-07', tint: 0x2f5f86 },
  // 这个掩体的碰撞盒是 3.0 × 2.6 × 2.6 米（接近立方）。shippingContainer 的长宽比太大，
  // 铺满它要 1.81 倍非等比缩放（超过 1.5 倍上限），所以换成接近立方的 containerSmall。
  8: { kind: 'model', model: 'containerSmall', label: 'A-08', tint: 0x2f5f86 },
  9: { kind: 'model', model: 'shippingContainer', label: 'A-09', tint: 0x7a7f88, rotY: Math.PI / 2 },
  10: { kind: 'model', model: 'shippingContainer', label: 'A-10', tint: 0x7a7f88 },
};

/** 地面分区：中央通道与两侧装卸位用防滑钢板，其余用混凝土 */
export const FLOOR_PLATES = [
  { minX: -4, maxX: 4, minZ: -18, maxZ: 18 },
  { minX: -20, maxX: -16, minZ: -6, maxZ: 6 },
  { minX: 16, maxX: 20, minZ: -6, maxZ: 6 },
];

/** 贴花：引导线、斑马线、区域编号 */
export const DECALS = {
  /** 黄色引导线：中央通道两侧 */
  guideLines: [
    { x: -4.2, z: 0, w: 0.22, d: 34 },
    { x: 4.2, z: 0, w: 0.22, d: 34 },
  ],
  /** 通道口的警示斑马线 */
  zebra: [{ x: 0, z: -16.6, w: 6.4, d: 1.6 }],
  /** 地面喷字 */
  labels: [
    { text: 'A-01', x: -7.6, z: 4.2, w: 5.2, d: 2.2, rot: 0 },
    { text: '装卸坞', x: 0, z: -11.5, w: 5.6, d: 1.9, rot: 0 },
  ],
};

// ───────────────────────── B 区「熔炼厅」基础版 ─────────────────────────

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

// ───────────────────────── C 区「核心井」基础版 ─────────────────────────

/** C 区（与 level.js 的 zones.C 一致） */
export const ZONE_C = { cx: 0, cz: -97, r: 20 };

/** 环形墙开口：通道口在正南（+Z）方向，|x| < 4.3 */
export const C_OPENING_HALF_ANGLE = Math.asin(4.3 / 20);

/** C 区顶灯（4 盏聚光，偏向暗青） */
export const C_CEILING_LAMPS = [
  { x: -9, z: -88 },
  { x: 9, z: -88 },
  { x: -9, z: -106 },
  { x: 9, z: -106 },
].map((p) => ({ ...p, y: CEILING_Y - 0.1 }));

/** C 区点光：环形墙竖向青色灯带（3 盏点光近似） */
export const C_POINT_LIGHTS = {
  stripW: { x: -17.5, y: 3.2, z: -97, color: 0x1fd0e0, intensity: 34, distance: 18 },
  stripE: { x: 17.5, y: 3.2, z: -97, color: 0x1fd0e0, intensity: 34, distance: 18 },
  stripN: { x: 0, y: 3.2, z: -114.5, color: 0x1fd0e0, intensity: 34, distance: 18 },
};

/** C 区环形墙上的竖向青色灯带：每隔多少度一条 */
export const C_STRIP_STEP_DEG = 15;
