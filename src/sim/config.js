/**
 * 《熔芯突围》全部可调数值集中在这里。
 * 逻辑层（src/sim）与其他层都只从这里读数值，不在各自文件里写死魔法数字。
 *
 * 单位约定：米、秒、弧度（除非字段名带 Deg 后缀，那才是角度）。
 */

import { WEAPONS, WEAPON_SWITCH } from './weapons.js';

const DEG = Math.PI / 180;

function deepFreeze(obj) {
  for (const key of Object.keys(obj)) {
    const value = obj[key];
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      deepFreeze(value);
    }
  }
  return Object.freeze(obj);
}

export const CONFIG = deepFreeze({
  /** 固定逻辑步长：主循环按 60Hz 推进 */
  sim: {
    hz: 60,
    /** 单帧最多补几步，超出的积压直接丢弃，避免「死亡螺旋」 */
    maxCatchUpSteps: 5,
    /** 单步 dt 的上限，防止外部传入离谱的 dt 破坏碰撞 */
    maxDt: 1 / 30,
    defaultSeed: 20261203,
  },

  player: {
    radius: 0.5,
    height: 1.8,
    /** 最大水平速度 */
    maxSpeed: 6.5,
    /** 从静止加速到最大速度所需时间 */
    accelTime: 0.12,
    /** 松开输入从最大速度到停下所需时间 */
    decelTime: 0.15,
    /** 单个碰撞子步允许的最大位移（米），必须明显小于 radius，否则会穿过薄墙 */
    moveSubstep: 0.2,
    /** 每个子步里「推出」的迭代轮数 */
    collisionIterations: 6,
  },

  aim: {
    /** 俯仰角范围：正值为抬头，负值为低头 */
    pitchMinDeg: -35,
    pitchMaxDeg: 50,
    /** 鼠标每移动 1 像素对应的弧度 */
    mouseSensitivity: 0.0022,
  },

  /**
   * 武器：三把枪的配置都在 weapons.js 里（数据驱动），这里只保留脉冲步枪那一份的引用，
   * 让「CONFIG.weapon.xxx」这种老写法继续可用。完整武器库见 src/sim/weapons.js。
   */
  weapon: WEAPONS.pulseRifle,

  /** 换枪：收枪 + 举枪的时长与期间不能开火的规则（数值在 weapons.js） */
  weaponSwitch: WEAPON_SWITCH,

  /** 战术技能「脉冲雷」 */
  grenade: {
    id: 'pulseGrenade',
    name: '脉冲雷',
    /** 冷却（秒）；一次只有 1 个充能 */
    cooldown: 8,
    charges: 1,
    /** 出手初速度（米/秒），沿准星方向；再叠加一个向上的 lift */
    speed: 17,
    lift: 2.5,
    /** 重力加速度（米/秒²）：比真实重力大，抛物线更利落 */
    gravity: 20,
    /** 弹体半径（米） */
    radius: 0.18,
    /** 出手点相对玩家脚底：向右、向上、沿瞄准方向向前 */
    origin: { right: 0.42, up: 1.35, forward: 0.35 },
    /** 碰到地面 / 墙 / 敌人后多久起爆（秒） */
    fuse: 0.15,
    /** 起爆半径（米） */
    blastRadius: 5,
    /** 对范围内敌人的伤害（不衰减） */
    damage: 40,
    /** 眩晕时长（秒）：原地不动、不攻击 */
    stunTime: 2,
    /** 最长飞行时间（秒）：超时直接起爆，防止飞出地图 */
    maxFlightTime: 4,
  },

  /** 掉落物 */
  pickups: {
    /** 三种掉落物的规则 */
    kinds: {
      /** 修复包：回复生命 */
      repair: {
        id: 'repair',
        name: '修复包',
        heal: 25,
        dropChance: 0.1,
        /** 玩家生命低于 lowHpThreshold 时掉率翻倍 */
        lowHpChance: 0.2,
        lowHpThreshold: 40,
      },
      /** 护盾电池：立刻回满护盾 */
      shield: {
        id: 'shield',
        name: '护盾电池',
        refillShield: true,
        dropChance: 0.06,
      },
      /** 技能充能：脉冲雷冷却立即完成 */
      charge: {
        id: 'charge',
        name: '技能充能',
        resetGrenadeCooldown: true,
        dropChance: 0.06,
      },
    },
    /** 玩家走到这个距离内就会被吸附拾取（米） */
    pickupRadius: 1.5,
    /** 存在多久之后消失（秒） */
    lifetime: 20,
    /** 消失前这么久开始闪烁（表现层用） */
    blinkTime: 4,
    /** 悬浮高度（米） */
    hoverHeight: 0.75,
  },

  /** 闪避冲刺 */
  dodge: {
    /** 冲刺持续时间 */
    duration: 0.32,
    /** 冲刺总位移（米） */
    distance: 5.5,
    /** 起步后这么久之内无敌 */
    invulnerableTime: 0.25,
    /** 冷却（从按下那一刻起算） */
    cooldown: 1.2,
  },

  /** 可受伤实体（靶机；后续敌人基于同一套） */
  entity: {
    /** 死亡后多久移除（秒） */
    removeDelay: 1,
  },

  /** 玩家生存：生命与护盾 */
  survival: {
    hp: 100,
    shield: 50,
    /** 这么久没受伤之后护盾开始回复（秒） */
    shieldRegenDelay: 4,
    /** 护盾回复速度（每秒） */
    shieldRegenRate: 12,
    /** 生命低于这个值时屏幕边缘持续暗红脉动 */
    lowHpThreshold: 30,
  },

  /** 敌人通用数值 */
  enemy: {
    /** 出生演出时长：期间不移动、不攻击 */
    spawnTime: 0.5,
    /** 受击闪白时长（秒） */
    hitFlashTime: 0.06,
    /** 死亡后多久移除（秒） */
    removeDelay: 1.0,
    /** 移动方向的平滑速率（越大越跟手） */
    turnRate: 10,
    /** 敌人互相重叠时的分离速度（米/秒） */
    separationSpeed: 7,
    /** 流场栅格按这个半径膨胀（取最大的敌人半径） */
    navInflate: 0.6,
    /** 敌人移动的碰撞子步与推出迭代轮数 */
    moveSubstep: 0.2,
    collisionIterations: 4,
    /** 视线检测的起点高度（敌人眼睛）与目标高度（玩家胸口） */
    eyeHeight: 0.9,
    targetHeight: 1.0,
  },

  /** 三种敌人 */
  enemies: {
    /** 工蜂：近战，扁平多足爬行机 */
    drone: {
      radius: 0.45,
      height: 0.62,
      hp: 40,
      /** 分离力用的半径：比碰撞半径略大，免得同种敌人的腿互相穿插 */
      sepRadius: 0.55,
      speed: 6.5,
      /** 进入这个距离开始前摇 */
      biteRange: 1.6,
      /** 前摇时长：身体后缩再前扑 */
      windup: 0.3,
      damage: 10,
      /** 两次撕咬的最小间隔（从前摇开始算） */
      attackInterval: 0.9,
      /** 前摇结束时玩家在这个距离内才算咬到（给玩家留出反应时间） */
      biteReach: 1.9,
      /** 前摇结束后的前扑：位移与用时 */
      lungeDistance: 0.45,
      lungeTime: 0.12,
    },
    /** 炮手：远程，双足步行的炮台 */
    gunner: {
      radius: 0.6,
      height: 1.9,
      hp: 70,
      /** 分离力用的半径：模型宽 2.1 米（肩炮），比 0.6 的碰撞圆大得多 */
      sepRadius: 0.95,
      speed: 3.8,
      /** 想和玩家保持的距离区间 */
      preferMin: 12,
      preferMax: 18,
      /** 两次开火的间隔（从预警开始算） */
      fireInterval: 2.4,
      /** 预警线持续时间：方向在开始时锁定 */
      telegraph: 0.5,
      /** 开火后的后坐硬直 */
      recoverTime: 0.35,
      /** 距离不超过 preferMax + engageSlack 且有视线时才会开火（留一点余量，免得在 18 米线上抖动） */
      engageSlack: 0.5,
      /** 预警线最远画到多远（撞墙则截断） */
      telegraphRange: 40,
      boltSpeed: 16,
      boltRadius: 0.25,
      boltDamage: 14,
      /** 能量弹最长飞行时间（秒） */
      boltLife: 4,
      /** 炮口相对敌人脚底：沿瞄准方向向前、向上 */
      muzzleForward: 0.8,
      muzzleHeight: 1.5,
    },
    /** 滚雷：自爆，带尖刺的球体 */
    roller: {
      radius: 0.5,
      height: 1.0,
      hp: 30,
      sepRadius: 0.6,
      speed: 8,
      /** 进入这个距离后停下并开始闪烁 */
      triggerRange: 2.5,
      /** 闪烁多久之后爆炸 */
      fuse: 0.8,
      blastRadius: 4,
      /** 对玩家的伤害：按距离线性衰减到 playerDamageMinFactor */
      playerDamage: 35,
      playerDamageMinFactor: 0.4,
      /** 对其他敌人的伤害（不衰减） */
      enemyDamage: 60,
      /** 被别的爆炸波及时延迟这么久再殉爆（连锁爆炸错开） */
      chainDelay: 0.12,
    },
    /** 盾卫：精英。正面弧形能量盾挡子弹，绕到侧后方才掉血；会蓄力冲撞 */
    guard: {
      radius: 0.9,
      height: 3.0,
      hp: 260,
      /** 分离力用的半径：模型宽约 4 米 */
      sepRadius: 1.2,
      speed: 3.2,
      /** 转身速度（度/秒）：有限，所以玩家可以绕背 */
      turnRateDeg: 90,
      /** 能量盾覆盖朝向左右各这么多度；这个范围内射来的子弹和轨道炮全部被挡下 */
      shieldHalfAngleDeg: 70,
      /** 能量盾的弧面半径（米）：表现层画盾、算涟漪位置用 */
      shieldRadius: 1.55,
      /** 能量盾的高度范围（相对脚底） */
      shieldHeight: 3.3,
      /** 距离在这个区间内且有视线时才会蓄力冲撞 */
      chargeMinDistance: 6,
      chargeMaxDistance: 14,
      /** 原地蓄力时长：身体发红、地面出现冲撞路径预警 */
      chargeWindup: 0.9,
      /** 冲撞距离与速度 */
      chargeDistance: 12,
      chargeSpeed: 18,
      /** 撞到玩家的伤害与击退（击退距离 / 用时） */
      chargeDamage: 30,
      knockbackDistance: 4,
      knockbackTime: 0.25,
      /** 撞墙后自己眩晕多久 */
      wallStun: 1.5,
      /** 冲撞结束后的硬直：原地不移动 */
      recoverTime: 0.6,
      /** 两次冲撞之间的冷却（从冲撞结束起算） */
      chargeCooldown: 5,
    },
  },

  /** 流场寻路 */
  flow: {
    /** 栅格边长（米） */
    cell: 0.5,
    /** 至少间隔这么久才允许重算（秒）；玩家没换格就不重算 */
    updateInterval: 0.25,
  },

  /** 波次导演（每一波刷什么见 waves.js） */
  director: {
    /** 进入一个区域后多久开始第 1 波 */
    firstWaveDelay: 2,
    /** 一波清空后的间歇：屏幕中央提示「第 X 波已清除」，然后提示「第 X+1 波」 */
    intermission: 5,
    /** 每批出生的敌人数范围 */
    batchMin: 3,
    batchMax: 5,
    /** 批次间隔范围（秒） */
    batchIntervalMin: 2,
    batchIntervalMax: 3,
    /** 同屏上限 */
    maxAlive: 16,
    /** 出生点离玩家至少这么远 */
    minSpawnDistance: 10,
    /** 某一波只剩最后这么多个敌人时，给它们加屏幕边缘的方位箭头 */
    lastEnemies: 3,
  },

  /** 熔池危险区：玩家站在里面持续受伤 */
  lava: {
    /** 每秒伤害 */
    damagePerSecond: 20,
    /** 每隔这么久结算一次（每次 = 每秒伤害 × 结算间隔） */
    tick: 0.25,
  },

  /** C 区占位靶（Boss 在下一步加入） */
  core: {
    hp: 800,
    radius: 2.2,
    height: 4.4,
  },

  /** 靶机（测试用目标） */
  target: {
    hp: 60,
    radius: 0.45,
    height: 1.7,
    /** 击毁后多久在原位重生 */
    respawnTime: 3,
    /** 平移 / 绕圈靶机的线速度（米/秒） */
    moverSpeed: 3,
  },

  camera: {
    /** 越肩相机默认偏移：向后、向右、向上（相对角色脚底） */
    back: 4.2,
    /**
     * 向右的偏移：角色落在画面宽度的约 32% 处（左三分之一），准星在正中、不被挡住。
     * 算式：屏幕横向位置 = 0.5 − (right / back) / tan(hFOV / 2) × 0.5，
     * 16:9、垂直 FOV 60° 时 tan(hFOV/2) = 1.0264 → right / back = 0.369 → 32%。
     */
    right: 1.55,
    up: 1.9,
    /** 视线落点：瞄准方向上离角色多远 */
    lookAhead: 12,
    /** 相机碰撞半径：相机球心离墙至少这么远 */
    radius: 0.25,
    /** 相机离地最低高度（抬头看时相机本来会钻进地面） */
    minHeight: 0.35,
    /** 碰撞命中后额外留的余量 */
    wallMargin: 0.02,
    /** 射线起点（角色身体中心）的高度 */
    rayStartHeight: 0.9,
    /** 横向 FOV 基准（16:9 时的垂直 FOV） */
    baseFovDeg: 60,
    /** 竖窗口（宽高比 → 0.5）时的垂直 FOV */
    portraitFovDeg: 82,
    /** 竖窗口时相机距离放大倍数 */
    portraitDistanceScale: 1.6,
    /** 宽高比从 1 降到这个值时，FOV 与距离线性插值到上面的竖屏参数 */
    portraitAspectRef: 0.5,
    near: 0.1,
    far: 400,
  },

  /** 白盒外观尺寸（表现层用；逻辑层不关心） */
  visuals: {
    wallHeight: 4,
    coverHeight: 2.6,
    pillarHeight: 4,
    lowWallHeight: 1.0,
    gateHeight: 3.2,
    gridStep: 1,
    /** 腿部摆动：每前进 1 米摆动多少弧度 */
    legSwingPerMeter: 2.6,
    legSwingMaxDeg: 38,
    /** 身体朝向跟随瞄准方向的平滑时间（秒），只影响显示 */
    turnSmoothTime: 0.06,
  },
});

/** 把配置里的角度值转成弧度，供逻辑层直接使用 */
export const AIM_PITCH_MIN = CONFIG.aim.pitchMinDeg * DEG;
export const AIM_PITCH_MAX = CONFIG.aim.pitchMaxDeg * DEG;
export const FIXED_DT = 1 / CONFIG.sim.hz;
