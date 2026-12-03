/**
 * 《熔芯突围》全部可调数值集中在这里。
 * 逻辑层（src/sim）与其他层都只从这里读数值，不在各自文件里写死魔法数字。
 *
 * 单位约定：米、秒、弧度（除非字段名带 Deg 后缀，那才是角度）。
 */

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
   * 武器：脉冲步枪（本步唯一的武器）。
   * 「首发几乎无扩散、连射逐步散开、停火后恢复」这套手感数值都在 spread 里。
   */
  weapon: {
    id: 'pulseRifle',
    name: '脉冲步枪',
    /** 全自动射速：每秒发数 */
    fireRate: 9,
    /** 单发伤害 */
    damage: 12,
    /** 弹匣容量；备弹无限 */
    magazineSize: 36,
    /** 换弹用时（秒） */
    reloadTime: 1.4,
    /** 弹匣打空后自动换弹 */
    autoReload: true,
    /** 射程（米）：超出这个距离的射线不算命中 */
    range: 80,

    /**
     * 扩散（度）。当前总扩散 = clamp(基础 + 连射累积 + 移动加成, 0, 上限) × 瞄准倍率。
     * 静止首发 = 基础 0.3 度；连射逐发增大到上限 3 度；停火 recoverDelay 秒后开始回落。
     */
    spread: {
      /** 静止首发的扩散 */
      baseDeg: 0.3,
      /** 总扩散上限 */
      maxDeg: 3,
      /** 每发增加的连射扩散 */
      perShotDeg: 0.3,
      /** 停火多久之后开始恢复 */
      recoverDelay: 0.35,
      /** 恢复速率（度/秒） */
      recoverPerSecDeg: 8,
      /** 移动时额外的基础扩散 */
      moveDeg: 0.6,
      /** 水平速度超过这个值算「移动中」 */
      moveSpeedThreshold: 0.5,
      /** 按住右键精确瞄准时的扩散倍率 */
      aimFactor: 0.5,
    },

    /**
     * 后坐力（度）。每发让俯仰上抬 pitchPerShot，并带 ±yawPerShot 的随机水平偏移。
     * 每发的上抬量里，permanentFraction 那一部分不会回落（要靠压枪抵消），
     * 其余部分在停火后平滑回落到 0。
     */
    recoil: {
      pitchPerShotDeg: 0.35,
      /** 水平随机偏移的幅度（正负各一半） */
      yawPerShotDeg: 0.12,
      /** 不回落的那一部分占比 */
      permanentFraction: 0.4,
      /** 停火多久之后开始回落 */
      recoverDelay: 0.12,
      /** 临时后坐全部回落所需时间 */
      recoverTime: 0.35,
      /** 临时后坐的上限（防止连射把准星顶到天上去） */
      maxTempPitchDeg: 9,
      /** 永久后坐的上限 */
      maxPermanentPitchDeg: 14,
    },

    /**
     * 逻辑枪口相对玩家脚底的位置（米）：向右、向上、沿瞄准方向向前。
     * 逻辑层用它做命中判定；表现层会量出模型上枪口挂点的实际位置来对齐这组数值。
     *
     * 主角是「头大身矮」的造型：肩高约 0.9 米、头占 0.9–1.8 米。
     * 枪口放在腰部偏上、身体右侧外一点，越肩视角下才不会被头和躯干挡住。
     */
    muzzle: {
      right: 0.55,
      up: 1.0,
      forward: 0.9,
    },

    /** 右键精确瞄准 */
    ads: {
      /** 相机沿瞄准方向向后拉近到的距离（越肩 2.6 米） */
      back: 2.6,
      /** 相机向右偏移：主角头大，拉近后要多让出一些，枪才露在头和右臂外侧 */
      right: 1.05,
      /** 相机高度：主角头顶 1.8 米，相机要略高于头顶才是「越肩俯视」而不是平视后脑勺 */
      up: 2.0,
      /** FOV 收窄倍率（0.85 = 收窄 15%） */
      fovFactor: 0.85,
      /** 移动速度倍率（0.6 = 降为 60%） */
      moveFactor: 0.6,
      /** 拉近 / 复原的过渡时间 */
      blendTime: 0.16,
    },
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
    right: 0.9,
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
