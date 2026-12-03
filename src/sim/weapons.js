/**
 * 武器库：每把武器一份配置。逻辑层（weapon.js）按配置执行开火，不写死任何一把枪的数值。
 *
 * 三把枪：
 *   脉冲步枪  pulseRifle   全自动，单发 12，弹匣 36（步骤 3 的那把，行为不变）
 *   熔切霰弹  slagShotgun  半自动，8 颗弹丸 × 9，近距离击退
 *   轨道炮    railCannon   蓄力 0.6 秒后发射穿透射线，单发 140
 *
 * 玩家同时携带这三把，各自独立记录弹匣与后坐；槽位顺序见 WEAPON_ORDER。
 *
 * 纯数据：这里不碰任何浏览器对象，也不做逻辑判断。
 *
 * 单位约定：米、秒、弧度（字段名带 Deg 后缀的才是角度）。
 */

function deepFreeze(obj) {
  for (const key of Object.keys(obj)) {
    const value = obj[key];
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      deepFreeze(value);
    }
  }
  return Object.freeze(obj);
}

/** 槽位顺序：数字键 1 / 2 / 3 与滚轮循环都按这个顺序 */
export const WEAPON_ORDER = Object.freeze(['pulseRifle', 'slagShotgun', 'railCannon']);

/**
 * 换枪：收枪 + 举枪合计的时长；期间不能开火。
 * 逻辑层在切换进行到一半时把「当前武器」换成目标武器（前半段收旧枪，后半段举新枪）。
 */
export const WEAPON_SWITCH = deepFreeze({
  duration: 0.3,
});

/**
 * 右键精确瞄准。三把枪共用同一套相机参数（相机不该因为换枪而跳变）。
 */
export const ADS = deepFreeze({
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
});

/**
 * 逻辑枪口相对玩家脚底的位置（米）：向右、向上、沿瞄准方向向前。
 * 逻辑层用它做命中判定；表现层会量出模型上枪口挂点的实际位置来对齐这组数值。
 *
 * 主角是「头大身矮」的造型：肩高约 0.9 米、头占 0.9–1.8 米。
 * 枪口放在腰部偏上、身体右侧外一点，越肩视角下才不会被头和躯干挡住。
 * 三把枪长短不同，forward 也不同：轨道炮枪管最长。
 */
const MUZZLE = deepFreeze({
  pulseRifle: { right: 0.55, up: 1.0, forward: 0.9 },
  slagShotgun: { right: 0.55, up: 1.0, forward: 0.86 },
  railCannon: { right: 0.55, up: 1.0, forward: 1.12 },
});

export const WEAPONS = deepFreeze({
  /**
   * 脉冲步枪：全自动。
   * 「首发几乎无扩散、连射逐步散开、停火后恢复」这套手感数值都在 spread 里。
   */
  pulseRifle: {
    id: 'pulseRifle',
    name: '脉冲步枪',
    /** 开火方式：auto 全自动 / semi 半自动（每次点击一发）/ charge 蓄力后松开发射 */
    fireMode: 'auto',
    /** 全自动射速：每秒发数 */
    fireRate: 9,
    /** 单发伤害 */
    damage: 12,
    /** 一次开火打出几颗弹丸 */
    pellets: 1,
    /** 弹匣容量；备弹无限 */
    magazineSize: 36,
    /** 换弹用时（秒） */
    reloadTime: 1.4,
    /** 弹匣打空后自动换弹 */
    autoReload: true,
    /** 射程（米）：超出这个距离的射线不算命中 */
    range: 80,
    /** 是否穿透路径上的所有敌人（不穿墙） */
    pierce: false,
    /** 弹丸分布的锥半角（度）：单发武器用 spread 就够了，这里是 0 */
    coneDeg: 0,
    /** 距离衰减：null = 不衰减 */
    falloff: null,
    /** 击退：null = 不击退 */
    knockback: null,
    /** 蓄力：null = 不蓄力 */
    charge: null,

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

    muzzle: MUZZLE.pulseRifle,
    ads: ADS,
  },

  /**
   * 熔切霰弹：半自动，每次点击一发；一发 8 颗弹丸，每颗 9 伤害。
   * 弹丸在 5 度（半角）锥形内按种子随机数分布。
   * 9 米内满伤害，9 → 18 米线性衰减到 30%，超过 18 米（有效射程）不再命中。
   * 满伤害区内命中会给目标一个 2.5 米的击退（带碰撞，撞墙就停）。
   */
  slagShotgun: {
    id: 'slagShotgun',
    name: '熔切霰弹',
    fireMode: 'semi',
    /** 每秒最多 1.1 发 */
    fireRate: 1.1,
    /** 每颗弹丸的伤害 */
    damage: 9,
    pellets: 8,
    magazineSize: 6,
    reloadTime: 1.8,
    autoReload: true,
    /** 有效射程 18 米 */
    range: 18,
    pierce: false,
    /** 弹丸分布的锥半角（度） */
    coneDeg: 5,
    /** 距离衰减：fullRange 米内满伤害，之后线性衰减到 minFactor（到 range 为止） */
    falloff: { fullRange: 9, minFactor: 0.3 },
    /** 击退：命中距离不超过 maxRange 时，沿弹道方向把敌人推开 distance 米，用时 duration */
    knockback: { distance: 2.5, maxRange: 9, duration: 0.16 },
    charge: null,

    /** 霰弹的散布来自锥形；这里只放移动加成与瞄准倍率 */
    spread: {
      baseDeg: 0,
      maxDeg: 0.6,
      perShotDeg: 0,
      recoverDelay: 0.35,
      recoverPerSecDeg: 8,
      moveDeg: 0.6,
      moveSpeedThreshold: 0.5,
      aimFactor: 0.75,
    },

    /** 后坐力明显大于步枪（0.35 度 → 3.2 度） */
    recoil: {
      pitchPerShotDeg: 3.2,
      yawPerShotDeg: 0.9,
      permanentFraction: 0.15,
      recoverDelay: 0.12,
      recoverTime: 0.45,
      maxTempPitchDeg: 9,
      maxPermanentPitchDeg: 14,
    },

    muzzle: MUZZLE.slagShotgun,
    ads: ADS,
  },

  /**
   * 轨道炮：按住蓄力 0.6 秒，蓄满后松开发射；未蓄满松开则取消，不消耗弹药。
   * 蓄力期间移动速度降为 70%。
   * 发射一条穿透射线：穿过路径上的所有敌人（不穿墙），每个目标 140 伤害，射程 80 米。
   */
  railCannon: {
    id: 'railCannon',
    name: '轨道炮',
    fireMode: 'charge',
    /** 两发之间的最短间隔 0.5 秒 */
    fireRate: 2,
    damage: 140,
    pellets: 1,
    magazineSize: 4,
    reloadTime: 2.2,
    autoReload: true,
    range: 80,
    pierce: true,
    coneDeg: 0,
    falloff: null,
    knockback: null,
    /** 蓄力：按住 time 秒蓄满；期间移动速度乘 moveFactor */
    charge: { time: 0.6, moveFactor: 0.7 },

    spread: {
      baseDeg: 0.1,
      maxDeg: 0.4,
      perShotDeg: 0,
      recoverDelay: 0.35,
      recoverPerSecDeg: 8,
      moveDeg: 0.3,
      moveSpeedThreshold: 0.5,
      aimFactor: 0.5,
    },

    recoil: {
      pitchPerShotDeg: 4.5,
      yawPerShotDeg: 0.6,
      permanentFraction: 0.1,
      recoverDelay: 0.15,
      recoverTime: 0.6,
      maxTempPitchDeg: 9,
      maxPermanentPitchDeg: 14,
    },

    muzzle: MUZZLE.railCannon,
    ads: ADS,
  },
});

/** 按 id 取配置（未知 id 返回 null） */
export function getWeaponDef(id) {
  return Object.prototype.hasOwnProperty.call(WEAPONS, id) ? WEAPONS[id] : null;
}
