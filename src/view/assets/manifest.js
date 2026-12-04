/**
 * 素材清单（JS 版）：表现层按这份清单加载资源。
 *
 * 与 public/assets/manifest.json 对应 —— 那份是给 scripts/check-assets.mjs 校验用的（逐文件、含作者与许可），
 * 这份是给运行时用的（只写要加载哪些文件、怎么用）。
 * 网址参数 ?whitebox=1 时不加载任何素材。
 */

/** PBR 贴图集：每套包含哪些贴图（对应 public/assets/textures/<slug>_<kind>.jpg） */
export const TEXTURE_SETS = {
  /** 墙面金属面板 */
  wallPanels: {
    slug: 'metalplates006',
    maps: { map: 'color', normalMap: 'normal', roughnessMap: 'roughness', metalnessMap: 'metalness' },
    /** 贴图按世界尺寸平铺：每 tile 米重复一次 */
    tile: 2,
    metalness: 1,
    roughness: 1,
  },
  /** 拉丝 / 磨损金属：掩体边框、闸门、钢结构 */
  brushedMetal: {
    slug: 'metal032',
    maps: { map: 'color', normalMap: 'normal', roughnessMap: 'roughness', metalnessMap: 'metalness' },
    tile: 1.5,
    metalness: 1,
    roughness: 1,
  },
  /** 防滑钢板地面（A 区） */
  diamondPlate: {
    slug: 'diamondplate008c',
    maps: {
      map: 'color',
      normalMap: 'normal',
      roughnessMap: 'roughness',
      metalnessMap: 'metalness',
      aoMap: 'ao',
    },
    tile: 2,
    metalness: 1,
    roughness: 1,
  },
  /** 混凝土地面 */
  concrete: {
    slug: 'concrete034',
    maps: { map: 'color', normalMap: 'normal', roughnessMap: 'roughness' },
    tile: 3,
    metalness: 0,
    roughness: 1,
  },
  /** 喷漆金属：集装箱、货箱、机柜 */
  paintedMetal: {
    slug: 'paintedmetal007',
    maps: {
      map: 'color',
      normalMap: 'normal',
      roughnessMap: 'roughness',
      metalnessMap: 'metalness',
      aoMap: 'ao',
    },
    tile: 2,
    metalness: 1,
    roughness: 1,
  },
  /** 熔岩：B 区熔池（颜色贴图同时当自发光贴图） */
  lava: {
    slug: 'lava004',
    maps: { map: 'color', normalMap: 'normal', roughnessMap: 'roughness' },
    tile: 4,
    metalness: 0,
    roughness: 1,
    emissiveFromColor: true,
  },
  /** 钢格栅：C 区地面的格栅环（Opacity 贴图当 alphaMap，用 alphaTest 镂空） */
  grate: {
    slug: 'metalwalkway008',
    maps: {
      map: 'color',
      normalMap: 'normal',
      roughnessMap: 'roughness',
      metalnessMap: 'metalness',
      alphaMap: 'opacity',
    },
    tile: 2,
    metalness: 1,
    roughness: 1,
  },
};

/** HDRI（Poly Haven，1K .hdr）：区域 → 文件名 */
export const HDRI = {
  empty_warehouse_01: 'hdri/empty_warehouse_01_1k.hdr',
  industrial_workshop_foundry: 'hdri/industrial_workshop_foundry_1k.hdr',
  machine_shop_02: 'hdri/machine_shop_02_1k.hdr',
};

/**
 * 特效贴图（Kenney Particle Pack）。
 * 键名同时是特效图集里的格子名（见 src/view/fx/fxAtlas.js）。
 */
export const FX_TEXTURES = {
  /** 柔光斑：浮尘粒子 */
  glow: 'fx/light_01.png',
  /** 柔和烟尘：光柱里的噪声 */
  smoke: 'fx/smoke_01.png',
  /** 枪口火焰（三种） */
  muzzle01: 'fx/muzzle_01.png',
  muzzle04: 'fx/muzzle_04.png',
  muzzle05: 'fx/muzzle_05.png',
  /** 火花 / 电弧（三种） */
  spark01: 'fx/spark_01.png',
  spark05: 'fx/spark_05.png',
  spark07: 'fx/spark_07.png',
  /** 弹道拖尾（两种细线） */
  trace01: 'fx/trace_01.png',
  trace02: 'fx/trace_02.png',
  /** 团状烟（两种） */
  smoke03: 'fx/smoke_03.png',
  smoke06: 'fx/smoke_06.png',
  /** 弹痕灼痕 */
  scorch: 'fx/scorch_01.png',
  /** 横向镜头光斑 */
  flare: 'fx/flare_01.png',
  /** 柔光圆点：命中光斑 / 火星 */
  star: 'fx/star_05.png',
  /** 爆炸火球 */
  fire: 'fx/fire_01.png',
};

/** 主角模型 */
export const PLAYER_MODEL = 'models/robot.glb';

/**
 * 枪械模型（Kenney Blaster Kit）。
 *   rifle   → 脉冲步枪
 *   shotgun → 熔切霰弹
 *   heavy   → 轨道炮
 *   grenade → 脉冲雷（同包里的 grenade-a.glb）
 */
export const WEAPON_MODELS = {
  rifle: 'models/kenney-blaster-kit/rifle.glb',
  shotgun: 'models/kenney-blaster-kit/shotgun.glb',
  heavy: 'models/kenney-blaster-kit/heavy.glb',
  grenade: 'models/kenney-blaster-kit/grenade-a.glb',
};

/** 靶机模型与击毁碎片（Kenney Blaster Kit） */
export const TARGET_MODELS = {
  target: 'models/kenney-blaster-kit/target.glb',
  fragmentA: 'models/kenney-blaster-kit/target-fragment-a.glb',
  fragmentB: 'models/kenney-blaster-kit/target-fragment-b.glb',
};

/**
 * 敌人模型（Quaternius，poly.pizza 上标注 CC0 的单个模型；许可登记见
 * public/assets/licenses/quaternius-polypizza.txt 与 CREDITS.md）。
 *
 * 备用的大型机甲 / Boss 部件（reserve/ 目录）本步不加载，留在以后用。
 */
export const ENEMY_MODELS = {
  /** 工蜂：Robot Enemy（低矮爬行机） */
  drone: 'models/enemies/drone-robot-enemy.glb',
  /** 炮手：Mech（双足机甲，双肩炮） */
  gunner: 'models/enemies/gunner-mech.glb',
  /** 滚雷：Spiky Ball（带刺球体，无骨骼） */
  roller: 'models/enemies/roller-spiky-ball.glb',
  /** 盾卫：Robot Enemy Large（高腿双足 + 一对前伸钳臂，8 条动画） */
  guard: 'models/enemies/reserve/robot-enemy-large.glb',
};

/**
 * Boss「掘心者」的拼装部件（Quaternius，poly.pizza 上标注 CC0 的单个模型；
 * 许可登记见 public/assets/licenses/quaternius-polypizza.txt 与 CREDITS.md）。
 *
 * Boss 是「模型拼装」的原创设计：底盘 / 躯干 / 炮管来自下面这些模型，
 * 钻头、背部散热核心、胸口装甲板、警示灯是代码生成（见 src/view/boss/bossModel.js）。
 */
export const BOSS_MODELS = {
  /** 躯干 + 肩甲：Mech（隐藏头与腿，放大后作为上半身） */
  mech: 'models/boss/mech.glb',
  /** 底盘 + 履带：Tank（带履带骨骼动画 Forward/Backwards/TurningLeft/Right） */
  chassis: 'models/enemies/reserve/tank.glb',
  /** 两侧炮管：Turret Cannon（左右各一门） */
  cannon: 'models/enemies/reserve/turret-cannon.glb',
};

/**
 * 场景模型：键 → 相对 public/assets/ 的路径。
 * 键名在 src/view/level/props.js 里引用。
 */
export const MODELS = {
  // ── Quaternius（poly.pizza，CC0）──
  containerGreen: 'models/quaternius/container-green.glb',
  containerRed: 'models/quaternius/container-red.glb',
  containerSmall: 'models/quaternius/container-small.glb',
  shippingContainer: 'models/quaternius/shipping-container.glb',
  crateB: 'models/quaternius/crate-b.glb',
  cubeCrate: 'models/quaternius/cube-crate.glb',
  crateA: 'models/quaternius/crate-a.glb',
  scifiContainer: 'models/quaternius/scifi-container.glb',
  scifiCrate: 'models/quaternius/scifi-crate.glb',
  scifiComputer: 'models/quaternius/scifi-computer.glb',
  computer: 'models/quaternius/computer.glb',
  computerLarge: 'models/quaternius/computer-large.glb',
  barrelA: 'models/quaternius/barrel-a.glb',
  barrelB: 'models/quaternius/barrel-b.glb',
  propaneTank: 'models/quaternius/propane-tank.glb',
  pipesA: 'models/quaternius/pipes-a.glb',
  pipe: 'models/quaternius/pipe.glb',
  pipesPanel: 'models/quaternius/pipes-panel.glb',
  vent: 'models/quaternius/vent.glb',
  lightCeiling: 'models/quaternius/light-ceiling-a.glb',
  lightStand: 'models/quaternius/light-stand.glb',
  support: 'models/quaternius/support.glb',
  metalSupport: 'models/quaternius/metal-support.glb',
  shelfTall: 'models/quaternius/shelf-tall.glb',
  pallet: 'models/quaternius/pallet.glb',
  scifiPod: 'models/quaternius/scifi-pod.glb',
  antenna: 'models/quaternius/antenna.glb',
  wallModular: 'models/quaternius/wall-modular.glb',
  // ── 步骤 5 新增（B / C 区陈设）──
  tank: 'models/quaternius/tank.glb',
  structure: 'models/quaternius/structure.glb',
  crateC: 'models/quaternius/crate-c.glb',
  // ── Kenney Space Station Kit（CC0）──
  structurePanel: 'models/kenney-space-station/structure-panel.glb',
  displayWall: 'models/kenney-space-station/display-wall.glb',
  tableInset: 'models/kenney-space-station/table-inset.glb',
  wallDetail: 'models/kenney-space-station/wall-detail.glb',
  wallPillar: 'models/kenney-space-station/wall-pillar.glb',
  kenneyPipe: 'models/kenney-space-station/pipe.glb',
  // ── Kenney Space Kit（CC0）──
  machineGenerator: 'models/kenney-space-kit/machine_generatorLarge.glb',
  machineWireless: 'models/kenney-space-kit/machine_wireless.glb',
  machineBarrel: 'models/kenney-space-kit/machine_barrelLarge.glb',
  satelliteDish: 'models/kenney-space-kit/satelliteDish_large.glb',
  deskComputer: 'models/kenney-space-kit/desk_computerScreen.glb',
  chimney: 'models/kenney-space-kit/chimney_detailed.glb',
};

/** 贴图里哪些是颜色贴图（要设 sRGB），其余按线性处理 */
export const COLOR_MAP_KINDS = new Set(['color']);
