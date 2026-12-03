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

  // ═════════════ 步骤 4：敌人特效与玩家生存反馈 ═════════════
  /** 敌人特效（全部由逻辑层事件驱动，见 enemyFx.js） */
  enemy: {
    /** 出生：地面橙色光圈升起 + 火花（0.5 秒，与逻辑层的出生演出等长） */
    spawn: {
      ring: { radiusFrom: 0.45, radiusTo: 1.5, life: 0.46, innerRatio: 0.82, color: [2.8, 0.95, 0.2] },
      glow: { size: 0.8, life: 0.42, color: [1.5, 0.5, 0.12] },
      sparks: { count: 14, speedMin: 1.5, speedMax: 4.5, lifeMin: 0.25, lifeMax: 0.55, size: 0.018, stretch: 0.03 },
      light: { color: 0xff7a2c, intensity: 16, duration: 0.32, distance: 7 },
    },

    /** 工蜂撕咬：命中时的爪击弧光 */
    claw: {
      /** 弧光由几段亮带拼成，沿弧线排开 */
      segments: 3,
      radius: 0.8,
      arcDeg: 74,
      height: 0.5,
      width: 0.085,
      len: 0.44,
      life: 0.15,
      color: [2.6, 0.8, 0.2],
      sparks: { count: 8, speedMin: 2, speedMax: 6, lifeMin: 0.14, lifeMax: 0.34, size: 0.016, stretch: 0.026 },
    },

    /** 炮手：预警线、炮口闪光 */
    gunner: {
      /** 红色激光预警线：宽度是半宽（米），亮度远高于泛光阈值 */
      telegraph: {
        /** 亮度压在泛光阈值之上一点：再高就会被色调映射洗成白色，看不出是红色激光 */
        width: 0.018,
        color: [1.9, 0.07, 0.04],
        /** 末端光点 */
        dotSize: 0.12,
        dotColor: [2.4, 0.3, 0.1],
        /** 炮口处的蓄能光斑 */
        chargeSize: 0.3,
        chargeColor: [1.8, 0.2, 0.06],
      },
      muzzle: {
        size: 0.55,
        life: 0.07,
        color: [2.8, 1.2, 0.36],
        sparks: { count: 7, speedMin: 3, speedMax: 9, lifeMin: 0.12, lifeMax: 0.3, size: 0.018, stretch: 0.024 },
      },
      light: { color: 0xff7a2c, intensity: 24, duration: 0.1, distance: 9 },
    },

    /** 能量弹 */
    bolt: {
      /** 核心光球（实例化网格） */
      core: { radius: 0.17, color: [3.4, 1.35, 0.3] },
      /** 每帧补一个光晕粒子（寿命极短，叠出拖尾） */
      halo: { size: 0.44, life: 0.07, color: [1.9, 0.66, 0.15] },
      trail: { count: 2, life: 0.26, size: 0.075, sizeEnd: 0.012, color: [1.6, 0.5, 0.1], stretch: 0.02 },
      /** 跟随能量弹的点光（数量有限，池里有空位才给） */
      light: { color: 0xff7a2c, intensity: 15, distance: 7 },
      /** 视觉上从肩炮炮口渐变到逻辑轨迹的时间（秒）：不改逻辑、不增加穿墙风险 */
      blendTime: 0.25,
      /** 撞墙 / 命中：火花、闪光、弹痕 */
      hit: {
        sparks: { count: 14, speedMin: 3, speedMax: 9, lifeMin: 0.2, lifeMax: 0.5, size: 0.02, stretch: 0.024 },
        flash: { size: 0.45, life: 0.12, color: [2.4, 1.0, 0.3] },
        decal: { size: 0.55, color: [0.004, 0.0018, 0.001], alpha: 1.0, life: 9 },
        light: { color: 0xff7a2c, intensity: 18, duration: 0.14, distance: 8 },
      },
      /** 飞满寿命消失：一小团散开的余光 */
      expire: { size: 0.34, life: 0.2, color: [1.4, 0.5, 0.14], sparks: 6 },
    },

    /** 滚雷爆炸（成品级：白闪核心 + 多层火球 + 冲击环 + 碎屑 + 烟 + 焦痕 + 点光 + 震屏） */
    explosion: {
      core: { size: 0.75, sizeEnd: 1.5, life: 0.11, color: [2.4, 2.1, 1.7] },
      flare: { size: 1.7, life: 0.14, color: [1.6, 1.0, 0.5] },
      /** 多层火球：层数、每层几个精灵（加色叠加，亮度压低才不会叠成一片白） */
      fireball: { layers: 3, perLayer: 3, sizeMin: 0.7, sizeMax: 1.5, sizeEndFactor: 1.9, lifeMin: 0.32, lifeMax: 0.62, color: [1.5, 0.5, 0.1], colorHot: [1.9, 1.0, 0.4] },
      ring: { radiusFrom: 0.6, radiusTo: 4.6, life: 0.34, innerRatio: 0.92, color: [2.2, 1.0, 0.34], alpha: 0.7 },
      sparks: { count: 34, speedMin: 5, speedMax: 16, lifeMin: 0.35, lifeMax: 0.95, size: 0.024, stretch: 0.024 },
      debris: { count: 14, speedMin: 4, speedMax: 11, lifeMin: 1.0, lifeMax: 1.6 },
      smoke: { count: 9, size: 0.7, sizeEnd: 2.3, lifeMin: 1.2, lifeMax: 2.0, alpha: 0.3, rise: 1.1 },
      scorch: { size: 2.6, color: [0.003, 0.0016, 0.001], alpha: 1.0, life: 14 },
      light: { color: 0xff8a3c, intensity: 180, duration: 0.25, distance: 20 },
      /** 震屏：离相机这么远以内才有，越近越强 */
      shakeDistance: 26,
      shakeMax: 1,
    },

    /** 工蜂 / 炮手死亡：火花、烟、地面焦痕、一次小闪光 */
    death: {
      flash: { size: 0.7, life: 0.12, color: [2.4, 1.2, 0.4] },
      sparks: { count: 22, speedMin: 3, speedMax: 10, lifeMin: 0.3, lifeMax: 0.8, size: 0.02, stretch: 0.024 },
      debris: { count: 8, speedMin: 3, speedMax: 8, lifeMin: 0.9, lifeMax: 1.4 },
      smoke: { count: 5, size: 0.4, sizeEnd: 1.2, lifeMin: 0.9, lifeMax: 1.5, alpha: 0.26, rise: 0.8 },
      scorch: { size: 1.3, color: [0.003, 0.0016, 0.001], alpha: 0.9, life: 10 },
      light: { color: 0xff8a3c, intensity: 70, duration: 0.18, distance: 11 },
    },

    /** 盾卫：格挡、蓄力、冲撞、撞墙 */
    guard: {
      /** 子弹 / 轨道炮被能量盾挡下：蓝白火花 + 一个小闪光（盾面涟漪在 enemyViews 里） */
      block: {
        sparks: { count: 12, speedMin: 3, speedMax: 9, lifeMin: 0.14, lifeMax: 0.36, size: 0.018, stretch: 0.024, color: [1.1, 1.6, 2.2] },
        flash: { size: 0.4, life: 0.09, color: [0.8, 1.4, 2.0] },
      },
      /** 蓄力开始：脚下一圈红环（预警带本身在 enemyViews 里） */
      windup: { ring: { radiusFrom: 0.6, radiusTo: 2.4, life: 0.5, color: [2.4, 0.3, 0.08], alpha: 0.8 } },
      /** 冲撞：每帧在脚下补的火花与尘土（叠起来就是一条拖尾），以及起步时的一下 */
      charge: {
        sparks: { count: 5, speedMin: 2, speedMax: 7, lifeMin: 0.2, lifeMax: 0.5, size: 0.02, stretch: 0.03 },
        /** 每秒补多少团尘土 */
        dustRate: 60,
        dust: { size: 0.5, sizeEnd: 1.3, lifeMin: 0.4, lifeMax: 0.7, alpha: 0.2 },
        start: {
          sparks: { count: 22, speedMin: 3, speedMax: 10, lifeMin: 0.2, lifeMax: 0.5, size: 0.022, stretch: 0.026 },
          dust: { count: 6, size: 0.6, sizeEnd: 1.6, lifeMin: 0.5, lifeMax: 0.9, alpha: 0.26 },
        },
      },
      /** 撞墙：烟尘、碎屑、焦痕、强震屏 */
      wallHit: {
        sparks: { count: 30, speedMin: 5, speedMax: 15, lifeMin: 0.3, lifeMax: 0.8, size: 0.024, stretch: 0.026 },
        debris: { count: 16, speedMin: 4, speedMax: 10, lifeMin: 1.0, lifeMax: 1.6 },
        smoke: { count: 10, size: 0.8, sizeEnd: 2.4, lifeMin: 1.1, lifeMax: 1.9, alpha: 0.32, rise: 0.9 },
        scorch: { size: 2.2, color: [0.003, 0.0016, 0.001], alpha: 0.9, life: 12 },
        light: { color: 0xff8a3c, intensity: 60, duration: 0.2, distance: 12 },
        shakeDistance: 30,
        shakeMax: 1.4,
      },
      /** 撞到玩家：一串火花 + 震屏（玩家处于无敌时间时只有火花） */
      playerHit: {
        sparks: { count: 20, speedMin: 4, speedMax: 12, lifeMin: 0.2, lifeMax: 0.5, size: 0.022, stretch: 0.026 },
        shakeDistance: 16,
        shakeMax: 0.8,
      },
    },

    /** 爆裂弹头（升级）击杀后的小爆炸：半径 2.5 米的橙白火球 */
    warhead: {
      core: { size: 0.45, sizeEnd: 0.9, life: 0.1, color: [2.2, 1.9, 1.5] },
      fireball: { layers: 2, perLayer: 2, sizeMin: 0.45, sizeMax: 0.9, sizeEndFactor: 1.8, lifeMin: 0.24, lifeMax: 0.44, color: [1.5, 0.5, 0.1], colorHot: [1.9, 1.0, 0.4] },
      ring: { radiusFrom: 0.4, radiusTo: 2.5, life: 0.26, color: [2.0, 0.9, 0.3], alpha: 0.6 },
      sparks: { count: 18, speedMin: 4, speedMax: 12, lifeMin: 0.25, lifeMax: 0.6, size: 0.02, stretch: 0.024 },
      smoke: { count: 3, size: 0.4, sizeEnd: 1.1, lifeMin: 0.8, lifeMax: 1.3, alpha: 0.24, rise: 0.8 },
      scorch: { size: 1.6, color: [0.003, 0.0016, 0.001], alpha: 0.85, life: 10 },
      light: { color: 0xff8a3c, intensity: 70, duration: 0.18, distance: 12 },
      shakeDistance: 14,
      shakeMax: 0.35,
    },

    /** 波次开始：这一波的出生点依次亮起橙色光圈（每个比前一个晚 stagger 秒） */
    wavePoint: {
      ring: { radiusFrom: 0.25, radiusTo: 1.25, life: 0.7, color: [2.6, 0.85, 0.18], alpha: 0.9 },
      stagger: 0.07,
    },
  },

  // ═════════════ 步骤 6：一局的演出（熔池灼烧 / 升级光环 / 闸门蒸汽） ═════════════
  run: {
    /** 熔池灼烧：站在里面时脚下持续冒火；每 0.25 秒结算一次伤害时再炸一小团 */
    lava: {
      flame: { rate: 34, size: 0.34, sizeEnd: 0.75, lifeMin: 0.3, lifeMax: 0.55, riseMin: 1.4, riseMax: 2.6, color: [1.7, 0.62, 0.12] },
      ember: { chance: 0.5, size: 0.016, stretch: 0.03, lifeMin: 0.35, lifeMax: 0.8, riseMin: 2, riseMax: 4.5 },
      burst: { flames: 5, embers: 8, lightColor: 0xff7a2c, lightIntensity: 14, lightDuration: 0.16, lightDistance: 7 },
    },
    /** 升级光环：主角脚下一圈向外扩开的青色光环 + 一圈上升的光点 */
    aura: {
      life: 0.75,
      radiusFrom: 0.6,
      radiusTo: 2.6,
      color: [0.35, 1.6, 1.9],
      motes: 28,
      moteSize: 0.02,
      moteLifeMin: 0.5,
      moteLifeMax: 0.9,
      riseMin: 2.2,
      riseMax: 4.2,
      lightColor: 0x7feaf5,
      lightIntensity: 22,
      lightDuration: 0.3,
      lightDistance: 9,
    },
    /** 闸门开 / 合：门洞两侧与门缝喷出的蒸汽 */
    gate: {
      steam: { duration: 1.4, rate: 60, size: 0.4, sizeEnd: 1.5, lifeMin: 0.7, lifeMax: 1.3, alpha: 0.34, speedMin: 1.2, speedMax: 3.2 },
    },
  },

  /** 玩家受伤 / 死亡反馈（后期 + HUD + 镜头） */
  player: {
    /** 受伤：画面泛红 + 色差 + 震屏，强度按伤害大小缩放（amount / reference） */
    hurt: {
      /** 这么多伤害对应满强度 */
      reference: 35,
      vignette: 0.75,
      chroma: 0.014,
      /** 泛红与色差的衰减时间（秒） */
      decay: 0.5,
      shake: 0.55,
      /** 主角机体的受击抖动（代码补的动作） */
      flinch: 0.2,
      flinchTime: 0.24,
    },
    /** 护盾被打破：一次明显的青色碎裂闪光 */
    shieldBreak: { flash: 1.0, decay: 0.55, chroma: 0.02 },
    /** 生命低于阈值：屏幕边缘持续暗红脉动 */
    lowHp: { strength: 0.5, rate: 1.5 },
    /** 死亡：画面变灰 + 放慢 */
    death: { desat: 1.0, fade: 0.6, timeScale: 0.35 },
    /** 方向弧形指示 */
    arc: { life: 0.6, radius: 0.36, spreadDeg: 44, pool: 4 },
  },

  // ═════════════ 步骤 5：霰弹 / 轨道炮 / 脉冲雷 / 掉落物 / 眩晕 ═════════════

  /** 熔切霰弹：比步枪大一倍的枪口火焰、8 条短促的橙白色弹道、明显的后坐与震屏 */
  shotgun: {
    muzzle: {
      life: 0.09,
      /**
       * 火焰半长 / 半宽：比步枪（0.55 / 0.5）大五成左右。
       * 任务要求「比步枪大一倍」，但火焰面片是沿屏幕方向摆放的，2.2 米长的火舌在近处目标
       * 面前会把敌人整个盖掉（第一版就是这么拍废的）。尺寸取 1.55 倍、亮度压低，
       * 让火焰仍然明显大于步枪，又不遮挡目标。
       */
      length: 0.85,
      width: 0.8,
      jitter: 0.2,
      /** 橙白：红给高、给一点绿，蓝压到接近 0，读成带白芯的橙色火舌 */
      color: [0.95, 0.52, 0.22],
      core: { size: 0.03, color: [0.9, 0.55, 0.22] },
      light: { color: 0xffb060, intensity: 8, duration: 0.09, distance: 16, lift: 0.6 },
      sparks: {
        count: 10,
        speedMin: 7,
        speedMax: 17,
        spread: 0.42,
        lifeMin: 0.12,
        lifeMax: 0.26,
        size: 0.014,
        stretch: 0.022,
        forward: 0.3,
        color: [1.5, 0.85, 0.3],
      },
    },
    /** 8 条弹道：比步枪粗一倍、寿命略长于步枪（让弹道在火焰收掉之后还读得出来） */
    tracer: { life: 0.12, width: 0.1, widthEnd: 0.3, color: [1.9, 1.1, 0.5], tail: 0.05 },
    /** 弹壳放大倍数（霰弹壳比步枪弹壳粗长） */
    casingScale: 1.9,
    /** 镜头后坐倍数与震屏 */
    kick: 2.6,
    shake: 0.3,
  },

  /** 轨道炮：蓄力光粒、蓄满后的光束、冲击环、沿途电弧与烟、灼痕 */
  rail: {
    muzzle: {
      life: 0.09,
      /**
       * 枪口白闪要小而亮：光束本体才是主角。白闪太大（0.95）时它会连同沿途的电弧与烟
       * 在画面中央糊成一团白雾，光束和被贯穿的敌人都看不见。
       */
      length: 0.42,
      width: 0.42,
      jitter: 0.1,
      color: [0.5, 1.0, 1.15],
      core: { size: 0.03, color: [0.6, 0.95, 1.05] },
      light: { color: 0xbff6ff, intensity: 12, duration: 0.14, distance: 20, lift: 0.6 },
      sparks: {
        count: 12,
        speedMin: 8,
        speedMax: 20,
        spread: 0.3,
        lifeMin: 0.14,
        lifeMax: 0.3,
        size: 0.014,
        stretch: 0.026,
        forward: 0.3,
        color: [0.8, 1.3, 1.5],
      },
    },
    /** 光束本体：核心白、外缘青，0.4 秒淡出 */
    beam: {
      life: 0.4,
      /**
       * 半径要克制：越肩机位下光束几乎正对相机，枪口那头的光束离相机只有 3 米，
       * 0.3 米的外缘在屏幕上就是 190 像素宽的一团白（第二版就是这么把敌人全盖掉的）。
       * 细一点才能读成「一条贯穿画面的光柱」，而不是一团雾。
       */
      coreRadius: 0.05,
      glowRadius: 0.15,
      /** 亮度给足：光束在 8–14 米外只有几像素宽，不够亮就只是一条淡线，读不出「贯穿画面」 */
      coreColor: [6, 6, 6],
      glowColor: [0.8, 2.4, 3.0],
      /** 光束两端各留一小段不画（枪口和墙面），避免光柱插进模型里 */
      startPad: 0.25,
      endPad: 0.05,
      /** 对象池大小（两发最短间隔 0.5 秒，光束活 0.4 秒，2 个足够） */
      pool: 2,
    },
    /** 发射瞬间的冲击环：垂直于光束方向的一个扩张圆环 */
    ring: { life: 0.3, radiusFrom: 0.15, radiusTo: 1.5, width: 0.14, color: [0.9, 1.6, 1.9] },
    /** 沿途残留的电弧与烟：每隔这么远放一组（烟减半，免得连成一条白雾带把光束盖掉） */
    trail: { spacing: 1.6, arcCount: 2, smokeCount: 0.5, lifeMin: 0.35, lifeMax: 0.7 },
    /** 命中墙面留下的发红灼痕：先是白热核心，再是一圈暗红余烬，最后是黑色焦痕 */
    scorch: {
      size: 0.7,
      hot: { life: 0.5, color: [2.4, 1.5, 0.8], size: 0.3 },
      ember: { life: 2.6, color: [1.3, 0.28, 0.06], size: 0.42 },
      burn: { life: 14, color: [0.004, 0.0016, 0.001], alpha: 1.0 },
    },
    kick: 3.2,
    shake: 0.6,
    /** FOV 外扩的峰值（度）与回弹弹簧 */
    fov: 3.2,
    /** 蓄力：光粒从多远的地方向枪口汇聚 */
    charge: {
      rate: 110,
      radiusMin: 0.35,
      radiusMax: 0.8,
      life: 0.24,
      size: 0.03,
      stretch: 0.03,
      color: [0.7, 1.4, 1.7],
      /** 蓄满后光粒更密 */
      fullRate: 220,
    },
    casingScale: 0,
  },

  /** 战术技能「脉冲雷」 */
  grenade: {
    /** 飞行拖尾：每帧补几个青色光点 */
    trail: { count: 2, life: 0.3, size: 0.09, sizeEnd: 0.01, color: [0.3, 1.2, 1.5] },
    /** 模型缩放（grenade-a.glb 原始尺寸 0.169 × 0.238 × 0.16） */
    modelScale: 1.5,
    /** 落点预览：虚线弧每隔这么远画一段，地面圆圈半径 = 逻辑层爆炸半径 */
    preview: { dash: 0.42, gap: 0.3, width: 0.035, color: [0.35, 1.3, 1.6], ringWidth: 0.05, ringAlpha: 0.75, dashPool: 40 },
    /** 落地后到起爆的 0.15 秒里：闪烁的青色光点 */
    fuse: { life: 0.16, size: 0.4, color: [0.5, 1.5, 1.8] },
    /** 爆炸：青蓝色电磁球 + 贴地冲击环 + 照亮四周的点光 */
    explode: {
      /**
       * 电磁球：半径不必等于爆炸半径（5 米）—— 半径 5 米的半透明加色球会把整个画面洗白
       * （实测过曝 3.45%）。球只负责「中心那一团电浆」的观感，范围由贴地冲击环交代。
       */
      sphere: { radiusFrom: 0.5, radiusTo: 3.2, life: 0.42, color: [0.2, 0.75, 1.1], intensity: 0.35 },
      core: { size: 0.8, sizeEnd: 1.7, life: 0.12, color: [0.5, 0.9, 1.1] },
      ring: { radiusFrom: 0.6, radiusTo: 5.0, life: 0.42, innerRatio: 0.9, color: [0.35, 1.25, 1.7], alpha: 0.65 },
      arcs: { count: 26, speedMin: 6, speedMax: 16, lifeMin: 0.25, lifeMax: 0.6, size: 0.022, stretch: 0.03, color: [0.6, 1.5, 2.0] },
      smoke: { count: 6, size: 0.5, sizeEnd: 1.5, lifeMin: 0.7, lifeMax: 1.2, alpha: 0.2 },
      light: { color: 0x5fe8ff, intensity: 32, duration: 0.3, distance: 22 },
      shakeDistance: 24,
      shakeMax: 0.8,
    },
  },

  /** 被脉冲雷眩晕的敌人：身上持续的电弧 */
  stun: {
    /** 每只敌人每秒生成多少段电弧 */
    rate: 34,
    /** 电弧离身体表面多远 */
    spread: 0.16,
    lifeMin: 0.07,
    lifeMax: 0.16,
    length: 0.34,
    width: 0.022,
    color: [0.7, 1.6, 2.1],
    /** 头顶的电弧标记 */
    marker: { height: 0.42, size: 0.22, life: 0.09, color: [0.9, 1.8, 2.2] },
  },

  /** 掉落物：悬浮旋转、光柱、点光、拾取时的吸附轨迹与闪光 */
  pickup: {
    /** 三种掉落物的颜色（线性空间）：修复包白绿、护盾电池青色、技能充能黄色 */
    colors: {
      repair: [0.55, 1.5, 0.6],
      shield: [0.3, 1.3, 1.6],
      charge: [1.6, 1.25, 0.25],
    },
    /** 悬浮高度（与逻辑层 CONFIG.pickups.hoverHeight 一致） */
    hover: 0.75,
    spin: 1.8,
    bob: 0.07,
    /** 光柱：高度与半宽。亮度要克制 —— 光柱和点光只是「远远看得见」的提示，掉落物本体才是主角 */
    pillar: { height: 3.4, width: 0.12, alpha: 0.2 },
    /**
     * 灯：只给离玩家最近的两件掉落物配点光（灯的数量必须固定）。
     * 挂在本体上方 1.6 米处：贴太近会把本体照成一团白；挂在正上方 1 米时地面光斑正好叠在本体脚下，
     * 看起来像个光球。拉高之后本体只受一点斜光，地面光斑也散开。
     */
    light: { intensity: 3.0, distance: 5.5, height: 1.6, pool: 2 },
    /** 消失前闪烁（与逻辑层 blinkTime 一致） */
    blink: { rate: 9 },
    /** 拾取：吸附轨迹 0.2 秒飞到玩家胸口，然后闪一下 */
    collect: { fly: 0.2, flashSize: 0.9, flashLife: 0.16, pool: 4 },
  },
});
