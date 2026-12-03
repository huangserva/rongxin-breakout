/**
 * 表现层特效的全部可调数值（时长、尺寸、数量、颜色、强度）。
 *
 * 逻辑层的数值（伤害、射速、扩散、后坐、闪避距离……）在 src/sim/config.js；
 * 这里只放「看起来、听起来怎么样」这一类，改这里不影响任何规则与测试。
 *
 * 单位：米、秒。颜色是线性空间里的 [r, g, b] 倍率 —— 加色粒子的值大于 1 就会进泛光。
 *
 * 火花类数值里的 size 是半宽（米），stretch 是「拖尾覆盖的运动时间」（秒）：
 * 火花沿速度方向拉长后的半长 = size + stretch × 当前速度。
 */

export const FX = Object.freeze({
  /** 枪口火光 */
  muzzle: {
    /** 火焰精灵持续时间 */
    life: 0.05,
    /**
     * 火焰半长 / 半宽（米）：面片面向相机、沿屏幕上枪口方向摆放（见 combatFx.js 的 onFire），
     * 所以这个长度在屏幕上不会被透视压短。
     * 注意 muzzle 贴图里的火焰只占格子三成宽、六成高 —— 有效亮区只有面片的 30% × 60%。
     * 半宽必须明显大于弹道（tracer.width 0.045）：火焰和弹道同为青色、又正好在弹道起点，
     * 有效亮区只比弹道宽一倍时两者会糊成一条粗光带，读不出火焰形状。
     * 0.55 / 0.5 的有效亮区约 33×60 像素（弹道只有 9 像素宽），是一簇读得出尖端的火舌。
     */
    length: 0.55,
    width: 0.5,
    /** 每发在 1 ± jitter 倍之间随机缩放 */
    jitter: 0.28,
    /**
     * 火焰颜色倍率（青白）。可以高于泛光阈值：火焰贴图是纯白图形，亮度给够才会泛光、
     * 才醒目；形状靠贴图自带的 alpha 渐变（尖端淡、底部放射）读出来。
     * 注意白团不是它造成的 —— 是枪口点光把枪口金属件烤白（见 light）。
     */
    color: [0.35, 1.0, 1.2],
    /** 中心亮斑：压在枪口上，给火焰一个发亮的根部；不能盖过火焰本体 */
    core: { size: 0.016, color: [0.22, 0.6, 0.72] },
    /**
     * 瞬时点光：照亮主角和附近的地面墙面（0.06 秒）。
     * 强度不能高：点光离枪口只有半米，强度 9 时枪口金属件的照度会到几百，
     * 在屏幕上烧成一个纯白团，把火焰精灵整个盖掉。4 足够照亮一米外的主角和地面。
     */
    light: { color: 0xbfefff, intensity: 6.5, duration: 0.06, distance: 12, lift: 0.6 },
    /**
     * 向前喷出的火星。起点要放在枪口前方（forward）：开火那一帧火星还挤在枪口，
     * 亮度给高了会和火焰、中心亮斑叠成一片纯白。
     */
    sparks: {
      count: 3,
      speedMin: 5,
      speedMax: 11,
      spread: 0.28,
      lifeMin: 0.1,
      lifeMax: 0.2,
      size: 0.011,
      stretch: 0.02,
      forward: 0.14,
      color: [0.35, 0.75, 0.9],
    },
  },

  /** 弹道拖尾 */
  tracer: {
    life: 0.1,
    /**
     * 半宽（米）；到后面收窄到 widthEnd 倍。
     * 弹道用的是 star 贴图中心那条横带（见 combatFx.js 的 tracerRect），所以这个半宽
     * 就是亮带本身的半宽：0.035 米在 6 米外约 5 像素宽，20 米外还有 2 像素。
     */
    width: 0.045,
    widthEnd: 0.35,
    /**
     * 颜色倍率：只略高于泛光阈值。ACES 色调映射会把过亮的颜色往白里拉，
     * 给到 2.0 以上这条线就读成白色而不是青色了。
     */
    color: [0.08, 1.0, 1.3],
    /** 尾部亮度系数（0 = 完全淡出） */
    tail: 0.02,
  },

  /** 抛壳 */
  casing: {
    speedRight: [2.0, 3.0],
    speedUp: [1.5, 2.3],
    speedBack: [0.2, 0.8],
    /** 落地弹一下之后的存活时间 */
    life: 2.0,
    capacity: 24,
  },

  /** 击中表面（墙、地面） */
  impact: {
    sparks: { count: 16, speedMin: 3, speedMax: 8, lifeMin: 0.18, lifeMax: 0.45, size: 0.02, stretch: 0.022 },
    /**
     * 一小团烟：必须从命中点**上方**冒出来并往上飘。
     * 烟是半透明粒子，渲染顺序在弹痕贴花之后 —— 直接从命中点冒出来的话，
     * 整团灰雾会正好罩在弹痕上，把黑环糊成一片灰，贴花等于看不见。
     */
    smoke: {
      count: 2,
      size: 0.09,
      sizeEnd: 0.24,
      lifeMin: 0.5,
      lifeMax: 0.85,
      alpha: 0.34,
      fadeIn: 0.22,
      /** 沿法线离命中点多远（米） */
      offset: 0.08,
      /** 起点比命中点高多少（米） */
      rise: 0.18,
      /** 向上飘的速度（米/秒） */
      riseSpeed: 0.6,
    },
    /**
     * 瞬时小光斑：只在命中点中心亮一下。
     * 一定要比弹痕外圈小 —— 加色光斑画在贴花上面，一旦半径超过弹痕就把整颗弹痕盖成白团。
     */
    flash: { size: 0.05, life: 0.1, color: [0.8, 0.68, 0.42] },
    ember: { size: 0.03, life: 0.7, color: [1.1, 0.4, 0.1] },
    decal: {
      /** 弹痕贴花上限：满了就覆盖最老的一个 */
      capacity: 64,
      /** 10 秒后淡出 */
      life: 10,
      /** 生命走到这个比例之后才开始淡出 */
      fadeStart: 0.86,
      /**
       * 弹痕外圈半径（米）。要明显大于中心崩口（chip.scale × 这个值），
       * 中间那一圈黑环才是「弹孔」读得出来的关键。
       * 注意灼痕用的是 smoke 贴图（云团只铺满格子六成左右），所以半径要按「看得见的部分」给足。
       */
      sizeMin: 0.36,
      sizeMax: 0.44,
      /**
       * 贴花沿命中法线离表面的距离（米）。
       * 偏移太小（0.004）时贴花和墙面几乎共面，斜着看过去会被墙面深度吃掉；
       * 0.01 米在 5 米外只有 2 个像素的视差，读不出「贴花飘起来」，但足够稳住深度。
       * 中心崩口再往外 0.002 米，保证它盖在灼痕之上。
       */
      offset: 0.01,
      /**
       * 一颗弹痕画两层（各占一个槽位，所以粒子系统容量是 capacity × 2）：
       * 外圈是深色灼痕，中心是露出底金属的亮色崩口。
       * 场景整体偏暗，只画深色灼痕贴在暗色墙板上等于隐形；只画亮色又像闪光不像弹孔。
       *
       * 灼痕用的是 smoke 贴图（半透明云团，alpha 峰值只有 0.74 左右）。
       *
       * alpha **不能超过 1**：场景渲染在 HDR 浮点缓冲里，混合后的背景项是 dst × (1 − alpha)，
       * alpha = 1.8 时这一项变成负增益，正好把贴花自己的暗色抵消掉 ——
       * 实测贴在暗墙上是完全隐形的（贴花其实画出来了，屏幕上一个像素都压不暗）。
       * 1.0 时中心把墙压到原来的四分之一亮度，读得出一个实打实的弹孔。
       */
      /**
       * 灼痕颜色：偏暖的暗红褐（余烬色），而不是纯黑。
       * 西墙是冷色深蓝灰，纯黑灼痕只能把墙压暗 10–20 个灰阶，几乎看不出来；
       * 带一点暖色相之后靠「色相不同」读得出来。
       */
      burn: { color: [0.003, 0.0014, 0.0008], alpha: 1.0 },
      chip: { scale: 0.28, color: [0.11, 0.12, 0.14], alpha: 0.85 },
    },
  },

  /** 击中目标（靶机） */
  targetHit: {
    sparks: { count: 9, speedMin: 2.5, speedMax: 6.5, lifeMin: 0.22, lifeMax: 0.5, size: 0.018, stretch: 0.022 },
    debris: { count: 3, speedMin: 1.5, speedMax: 4, life: 0.65 },
    flash: { size: 0.2, life: 0.08, color: [1.4, 0.6, 0.16] },
    /** 目标受击闪白与抖动 */
    flashWhite: 0.06,
    shakeTime: 0.16,
    shakeAmount: 0.035,
  },

  /** 击毁爆炸 */
  explosion: {
    flash: { size: 0.5, sizeEnd: 1.2, life: 0.18, color: [1.7, 1.0, 0.42] },
    core: { size: 0.7, life: 0.09, color: [1.8, 1.5, 1.2] },
    sparks: { count: 18, speedMin: 3, speedMax: 9, lifeMin: 0.3, lifeMax: 0.75, size: 0.02, stretch: 0.022 },
    smoke: { count: 5, size: 0.4, sizeEnd: 1.15, lifeMin: 0.9, lifeMax: 1.4, alpha: 0.24 },
    light: { color: 0xff8a3c, intensity: 130, duration: 0.24, distance: 15 },
    fragments: { countA: 6, countB: 6, speedMin: 3.5, speedMax: 8, lifeMin: 1.0, lifeMax: 1.5 },
    /** 爆炸离相机这么近时镜头才会被震一下 */
    shakeDistance: 14,
  },

  /** 闪避冲刺 */
  dodge: {
    /** 残影生成间隔（0.32 秒的冲刺里出 4 个） */
    ghostInterval: 0.075,
    /** 残影数量（对象池大小） */
    ghostCount: 4,
    dust: { count: 10, speedMin: 1.2, speedMax: 3.0, size: 0.2, sizeEnd: 0.62, lifeMin: 0.35, lifeMax: 0.6, alpha: 0.34 },
    streak: { count: 6, speedMin: 2.5, speedMax: 5, life: 0.2, size: 0.01, stretch: 0.16 },
    /** 冲刺时机体前倾角度（弧度） */
    lean: 0.34,
  },

  /** 伤害数字 */
  damageNumber: { pool: 16, rise: 46, life: 0.6 },

  /** 命中标记 */
  hitMarker: { life: 0.12, killScale: 1.4 },
});
