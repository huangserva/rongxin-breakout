/**
 * 截图场景定义（纯数据，不依赖任何模块 —— scripts/shot.mjs 也会直接 import 这个文件）。
 *
 * 每个场景固定：随机种子、玩家位置、相机朝向（yaw / pitch）、画质档位、是否白盒、闸门状态，
 * 以及步骤 3 新增的「脚本化输入」：是否开火、是否精确瞄准、哪一步冲刺、哪一步之后冻结画面。
 * 这样同一个场景每次拍出来的图都可比。
 *
 * 后面每一步要加新的截图场景，只需要在这里追加条目，并在 SHOT_STEPS 里登记。
 */

/** 截图统一用的随机种子 */
export const SHOT_SEED = 20261203;

/** 画面稳定（渲染了这么多帧）之后才把 window.__shotReady 设为 true */
export const SHOT_SETTLE_FRAMES = 24;

/**
 * 每一步要拍哪些场景（npm run shots -- --step N）。
 * @type {Record<number, string[]>}
 */
export const SHOT_STEPS = {
  2: [
    'a-overview',
    'a-cover',
    'a-lightshaft',
    'a-gate',
    'b-base',
    'c-base',
    'a-overview-low',
    'a-overview-whitebox',
  ],
  3: ['fire-muzzle', 'fire-impact', 'fire-target', 'target-destroy', 'dodge', 'ads'],
  4: [
    // 步骤 3 遗留问题的复查镜头（越肩机位修正后重拍）
    'fix-fire',
    'fix-target',
    // 步骤 4 的六个必需场景
    'enemy-lineup',
    'swarm',
    'gunner-telegraph',
    'roller-explode',
    'player-hit',
    'enemy-death',
    // 附加：头顶血条
    'enemy-healthbar',
  ],
  5: [
    'shotgun-fire',
    'railgun-charge',
    'railgun-fire',
    'pulse-explode',
    'pickups',
    'b-overview',
    'b-lava-close',
    'c-overview',
    'c-redalert',
    'c-pillarsdown',
  ],
  6: [
    'shield-front',
    'shield-charge',
    'guard-back',
    'wave-fight',
    'gate-open',
    'upgrade-cards',
    'lava-burn',
  ],
  7: [
    'boss-intro',
    'boss-full',
    'boss-back',
    'boss-charge',
    'boss-pillar',
    'boss-p2',
    'boss-p3-beam',
    'boss-defeat',
  ],
};

/** 连续射击的帧时间测量用这个场景（不拍图，只量 60 秒帧时间） */
export const SUSTAIN_SCENE = 'sustain-fire';

/**
 * 场景表。
 *   zone     从哪个区域出生（决定初始区域氛围，随后会被 teleport 覆盖）
 *   x, z     玩家位置（米）
 *   yaw      瞄准偏航角（0 = 面向 -Z，增大向左转）
 *   pitch    瞄准俯仰角（正 = 抬头）
 *   fx       画质档位；缺省用 high
 *   whitebox 是否切回步骤 1 的白盒外观
 *   gates    闸门 id → 是否打开（缺省用关卡默认值）
 *   ── 步骤 3 新增：脚本化输入 ──
 *   moveX / moveZ   移动输入（相对相机朝向，W = moveZ = 1）
 *                   moveXFrom / moveXTo 只在这两步之间横移（缺省 = 一直按住）
 *   fire            是否按住开火键
 *   aim             是否按住右键精确瞄准
 *   yawDrift        每一步给瞄准偏航角加多少弧度（配合 yawDriftFrom 用；缺省不漂移）
 *   yawDriftFrom    从第几步开始漂移
 *   dodgeTick       在第几个逻辑步按一下冲刺（缺省不按）
 *   reloadTick      在第几个逻辑步按一下换弹（缺省不按）
 *   freezeTick      逻辑步走到这个数之后冻结画面（逻辑不再推进、特效时间停住）
 *   entities        实体 id → { x, z, ... }：把某个靶机摆到指定位置
 *   ── 步骤 4 新增 ──
 *   spawn / god / targets   逻辑层开关（刷怪 / 无敌 / 放回 A 区靶机）
 *   enemies         [{ kind, x, z, ready }]：直接放几只敌人（ready = 跳过出生演出）
 *   measureLive     截图脚本统计帧时间时让逻辑继续推进（冻结画面里没有 AI 负载）
 *   ── 步骤 5 新增 ──
 *   weaponSlot      开场直接切到第几把枪（1 步枪 / 2 霰弹 / 3 轨道炮）；配合 weaponSlotTick 指定在哪一步按
 *   weaponCycle     滚轮方向（+1 / -1），在 weaponCycleTick 那一步滚一下
 *   moveXFrom / moveXTo     只在这两步之间按住横移（缺省 = 一直按住；boss-p2 靠它走出熔流圈）
 *   fireFrom / fireTo   只在这两步之间按住开火键（缺省 fire: true = 一直按住）
 *   grenadeFrom / grenadeTo  只在这两步之间按住 Q（松开即投出）
 *   pickups         [{ kind, x, z }]：直接摆几个掉落物（kind = repair / shield / charge）
 *   pillarsDown     C 区立柱是否以残骸形态出现（逻辑层状态 + 表现层外观）
 *   redAlert        C 区全场转红（表现层开关）
 *   ── 步骤 6 新增 ──
 *   waves           逻辑层开关：是否开启「一局」（波次导演 + 区域推进）；spawn 是它的旧名字
 *   bot             机器人一直代打（截图脚本里由 src/sim/bot.js 操作主角）
 *   botSeed         机器人自己的随机种子（缺省 0xb07）
 *   botPick         机器人遇到升级界面是否自己选（缺省 true；upgrade-cards 场景要停在界面上）
 *   fastForward     { zone, phase, wave?, extraTicks? }：先让机器人把逻辑层快进到这一波 / 阶段
 *                   （只跑逻辑不渲染，期间的事件全部丢弃），再让主循环正常渲染 leadTicks 步
 *   leadTicks       快进结束后还要正常渲染多少步再冻结（缺省 0）
 *   placeAfterFastForward  快进结束后把玩家摆到场景的 x / z / yaw（固定机位）
 *   pickUpgrade     快进结束后替玩家选第几张升级卡（0 起）
 *   freezePhase / freezeHold  导演进入 freezePhase 阶段后再渲染 freezeHold 秒就冻结
 *                   （升级界面期间逻辑步不前进，按步数冻结不了）
 *   freezeWhen      'fight'：由 createFightJudge 逐逻辑步判断「混战成形」的那一步冻结（wave-fight 用）
 *                   { boss: 'barrage' | 'charge' | 'pillar' | 'eruption' | 'beam' | 'defeat' }：
 *                   由 createBossJudge 逐逻辑步判断「Boss 正在出这一招 / 刚撞碎柱子 / 刚大爆炸」冻结
 *   ── 步骤 7 新增 ──
 *   boss            逻辑层开关：Boss 战（跳过 A / B 区，直接从 C 区登场；等价于 ?boss=1）
 *   bossIntro       Boss 登场演出（默认 false = 跳过，直接开打；boss-intro 场景写 true）
 *   bossPhase       Boss 直接从第几阶段开始（2 / 3）
 *   bossFirstMove   Boss 的第一招强制用哪个招式（截图用；只生效一次）
 *   autoUpgrades    开局自动给几个随机升级（?boss=1 给 6 个）
 *   entities.boss   { x, z, yaw, hp, rise }：把 Boss 摆到指定位置 / 朝向 / 血量
 *                   （要先走一步逻辑让导演创建 Boss，main.js 会自动处理）
 *
 * @type {Record<string, object>}
 */
export const SHOT_SCENES = {
  'a-overview': {
    title: 'A 区出生点越肩视角',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: 0,
    pitch: -0.08,
  },
  'a-cover': {
    title: 'A 区主角站在集装箱旁',
    zone: 'A',
    // 掩体 4（集装箱）在 x[4.5, 10.5] z[-0.3, 1.3]，玩家站在它南侧 1.3 米处
    x: 6.6,
    z: 2.6,
    yaw: 0.25,
    pitch: -0.16,
  },
  'a-lightshaft': {
    title: 'A 区朝向顶灯，光柱可见',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: 0,
    pitch: 0.22,
  },
  'a-gate': {
    title: 'A→B 闸门与状态灯（关）',
    zone: 'A',
    x: 0,
    z: -14.5,
    yaw: 0,
    pitch: 0.02,
    gates: { gateAB: false },
  },
  'b-base': {
    title: 'B 区基础材质版（熔池发光）',
    zone: 'B',
    x: 0,
    z: -34,
    yaw: 0,
    pitch: -0.1,
  },
  'c-base': {
    title: 'C 区基础材质版',
    zone: 'C',
    x: 0,
    z: -84,
    yaw: 0,
    pitch: -0.06,
  },
  'a-overview-low': {
    title: 'A 区总览 · 低画质',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: 0,
    pitch: -0.08,
    fx: 'low',
  },
  'a-overview-whitebox': {
    title: 'A 区总览 · 步骤 1 白盒',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: 0,
    pitch: -0.08,
    whitebox: true,
  },

  // ───────── 步骤 3：射击反馈 ─────────
  // 下面几个场景的 yaw / pitch 由 tests/helpers.js 的 aimAt() 解出：
  // 让准星正好指着西墙金属面板（-20, 2.6, -1.1）与 1 号靶机的靶盘中心（-5, 1.28, 0）。
  //
  // 西墙那个点特意挑过：墙面立柱在 z = -3（外观有、碰撞体没有），命中点离它 2 米，
  // 不会被柱身挡住；高度 1.9 米正好让相机平视，命中点落在画面正中。
  // 主角站在离墙 0.8 米处：命中效果在画面里够大。
  'fire-muzzle': {
    title: '开火瞬间：枪口火焰、枪口光、青色弹道',
    zone: 'A',
    x: -19.2,
    z: 0,
    yaw: 1.1371,
    pitch: 0,
    fire: true,
    // 第 1 发就在第 1 步：冻结在生成它的那一帧，火焰 / 弹道 / 点光都是满亮度
    freezeTick: 1,
  },
  'fire-impact': {
    title: '弹道打在金属墙上：火花、烟、弹痕、光斑',
    zone: 'A',
    x: -19.2,
    z: 0,
    yaw: 1.1371,
    pitch: 0,
    fire: true,
    // 9 发/秒 → 第 1、7、14、21 步各一发；冻结在第 4 发之后 3 步（0.05 秒）：
    // 枪口点光刚好熄灭（再晚一点墙面上的高光会把弹痕盖掉）、第 4 发的瞬时光斑还有 5 成亮度，
    // 前面三发的火花已经散开、烟冒出来了
    freezeTick: 24,
    // 准星边打边往右带一点：4 发的弹着点沿墙面排开约 0.7 米，
    // 弹痕贴花才是一颗一颗看得清的，而不是全叠在同一个点上
    yawDrift: -0.004,
    yawDriftFrom: 1,
  },
  'fire-target': {
    title: '命中靶机：闪白、橙色碎屑、伤害数字、命中标记',
    zone: 'A',
    x: -5,
    z: 7.5,
    yaw: 0.0332,
    pitch: -0.0825,
    fire: true,
    // 命中后 3 步：橙色碎屑已经飞开，靶机闪白（0.06 秒）还没结束
    freezeTick: 4,
  },
  'target-destroy': {
    title: '靶机被击毁：爆炸闪光与碎片',
    zone: 'A',
    x: -5,
    z: 7.5,
    yaw: 0.0332,
    pitch: -0.0825,
    fire: true,
    // 5 发击毁（60 生命 / 12 伤害），第 27 步击毁，再过 7 步（0.12 秒）：
    // 爆炸中心的白色核心已经熄灭、闪光还剩一半，碎片已经飞出闪光团 0.4–0.9 米，两者都读得出
    freezeTick: 34,
  },
  dodge: {
    title: '闪避中：前倾、青色残影、脚下尘土',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: 0,
    pitch: -0.06,
    // 朝右冲刺（而不是朝前）：相机跟在主角身后，朝前冲时起步点会落到相机脚下、
    // 画面外，尘土就拍不到了；横向冲刺时起点留在画面左侧，残影横向排开，前倾也看得清
    moveX: 1,
    dodgeTick: 2,
    freezeTick: 14,
  },
  ads: {
    title: '右键精确瞄准：越肩近景，枪口朝向准星',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: 0,
    pitch: -0.05,
    aim: true,
    freezeTick: 20,
  },
  // ───────── 步骤 3 遗留问题复查：越肩机位修正后的开火镜头与打靶镜头 ─────────
  // 参数与步骤 3 的 fire-muzzle / fire-target 相同（机位数值在 src/sim/config.js 的 camera.right）。
  'fix-fire': {
    title: '越肩机位复查：开火瞬间（枪口火光从枪口出现，主角在画面左侧）',
    zone: 'A',
    x: -19.2,
    z: 0,
    yaw: 1.1371,
    pitch: 0,
    fire: true,
    freezeTick: 1,
  },
  'fix-target': {
    title: '越肩机位复查：命中靶机（准星在屏幕正中，主角不挡靶子）',
    zone: 'A',
    x: -5,
    z: 7.5,
    yaw: 0.0332,
    pitch: -0.0825,
    fire: true,
    freezeTick: 4,
    targets: true,
  },

  // ───────── 步骤 4：敌人与生存 ─────────
  'enemy-lineup': {
    title: '三种敌人并排站在 A 区灯光下（不在战斗中）',
    zone: 'A',
    // 主角站在敌人北侧、面朝南：主光从东南上方照下来，影子朝镜头这边落，脚下才看得见阴影；
    // 越肩机位下主角落在画面左侧三分之一（屏幕 x≈614），三只敌人分别在 x≈845 / 1136 / 1430，互不遮挡。
    // 敌人放在离 A 区顶灯（0, 8）6 米远的地方：吊顶聚光不投影，正下方会把主光投出的影子冲掉
    x: 3.0,
    z: 10,
    yaw: Math.PI,
    pitch: -0.06,
    enemies: [
      { kind: 'drone', x: -2.4, z: 14 },
      { kind: 'gunner', x: 0, z: 14 },
      { kind: 'roller', x: 2.4, z: 14 },
    ],
    freezeTick: 30,
    // 0.5 秒出生演出刚结束的那一步：模型完全升起、还没开始追击（出生光圈刚好散掉）
  },
  swarm: {
    title: '无敌模式战斗 20 秒后的越肩视角（多只敌人以不同姿态逼近，主角在开火）',    zone: 'A',
    x: 0,
    z: 12,
    // 朝向是按逻辑层离线跑出来的（.tmp/swarm-yaw2.mjs）：20 秒后 12 只敌人全部存活，
    // 其中 11 只落在这个朝向的画面内（都在视锥内、且没有被掩体挡住），8 只在 9 米以内
    yaw: -1.5708,
    pitch: -0.05,
    god: true,
    fire: true,
    // 步骤 6 移除了步骤 4 的临时刷怪：这一场不再靠刷怪补人，12 只全部直接摆出来。
    // 不放滚雷：滚雷会直冲玩家自爆（半径 4 米），十几只同时到场时一次爆炸就把工蜂全清了，
    // 画面里只剩炮手 —— 滚雷的演出由 roller-explode 场景单独负责。
    enemies: [
      { kind: 'drone', x: -17, z: 15, ready: true },
      { kind: 'gunner', x: 17, z: 15, ready: true },
      { kind: 'drone', x: 17, z: -15, ready: true },
      { kind: 'gunner', x: 11, z: -3, ready: true },
      { kind: 'drone', x: -11, z: 3, ready: true },
      { kind: 'drone', x: -9, z: -14, ready: true },
      { kind: 'drone', x: -17, z: -8, ready: true },
      { kind: 'gunner', x: 18, z: -3, ready: true },
      { kind: 'drone', x: 6, z: 16, ready: true },
      { kind: 'gunner', x: -18, z: 2, ready: true },
      { kind: 'drone', x: 14, z: -15, ready: true },
      { kind: 'drone', x: -5, z: -16, ready: true },
    ],
    freezeTick: 1188,
    measureLive: true,
  },
  'gunner-telegraph': {
    title: '炮手预警线亮起的瞬间（红色激光 + 末端光点）',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: 0,
    pitch: -0.02,
    god: true,
    enemies: [{ kind: 'gunner', x: 1.5, z: -1.5, ready: true }],
    freezeTick: 9,
  },
  'roller-explode': {
    title: '滚雷爆炸瞬间（闪光、火球、冲击环、碎屑）',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: 0,
    pitch: -0.08,
    god: true,
    enemies: [{ kind: 'roller', x: 0.6, z: 8.2, ready: true }],
    // 引信 0.8 秒：第 60 步爆炸，再过 8 步（0.13 秒）白闪已经收掉，
    // 橙色火球、冲击环、碎屑、上升的烟都看得清
    freezeTick: 68,
  },
  'player-hit': {
    title: '玩家受伤瞬间（方向弧形指示、画面边缘泛红）',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: 0,
    pitch: -0.05,
    enemies: [{ kind: 'drone', x: 2.2, z: 10.4, ready: true }],
    // 第 12 步开始前摇、第 30 步咬到：再过 1 步，方向弧与泛红都在最亮的时候
    freezeTick: 31,
  },
  'enemy-death': {
    title: '敌人死亡过程中（死亡动画 + 火花 + 烟 + 地面焦痕）',
    zone: 'A',
    x: 0,
    z: 12,
    // 准星正好指着工蜂的身体（tests/helpers.js 的 aimAt 解出）
    yaw: -0.1897,
    pitch: -0.3527,
    fire: true,
    // 出生演出期间不移动：4 发打死（40 生命 / 12 伤害，第 21 步击毁），
    // 再过 9 步（0.15 秒）：死亡动画播到一半、火花散开、烟冒出来
    enemies: [{ kind: 'drone', x: 1.5, z: 8 }],
    freezeTick: 30,
  },

  // 附加场景（不在六个必需场景里）：验证「受伤后才显示、朝向相机」的头顶血条
  'enemy-healthbar': {
    title: '敌人受伤后的头顶血条（附加场景）',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: -0.1897,
    pitch: -0.3527,
    fire: true,
    // 与 enemy-death 同一只工蜂：第 2 发与第 9 发命中，冻结时生命 16 / 40
    enemies: [{ kind: 'drone', x: 1.5, z: 8 }],
    freezeTick: 10,
  },

  /** 连续射击 60 秒的帧时间测量（不拍图） */
  [SUSTAIN_SCENE]: {
    title: '连续射击 60 秒（帧时间测量）',
    zone: 'A',
    x: -5,
    z: 7.5,
    yaw: 0.0332,
    pitch: -0.0825,
    fire: true,
  },

  // ───────── 步骤 5：武器库（霰弹 / 轨道炮 / 脉冲雷 / 掉落物） ─────────
  // 下面几个场景的 yaw / pitch 都由 tests/helpers.js 的 aimAt() 解出，
  // 关键 tick（开火 / 蓄满 / 起爆 / 击退）都是离线跑逻辑层量出来的，不是估的。
  //
  // 霰弹的弹道是「枪口 → 准星落点」：近处的目标会把后面的挡住，所以两只工蜂左右并排 ——
  // 准星正中那只被 6 颗弹丸轰碎（碎屑朝射击方向飞出），锥边缘那只只挨 1 颗、存活并被击退 2.5 米。
  'shotgun-fire': {
    title: '熔切霰弹近距离轰中工蜂：大枪口火焰、8 条弹道、一只被轰碎、另一只被击退',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: 0.1119,
    pitch: -0.2824,
    weaponSlot: 2,
    // 第 0 步切到霰弹（0.3 秒收枪举枪），第 20 步按下开火键：半自动，上升沿打一发
    fireFrom: 20,
    god: true,
    enemies: [
      { kind: 'drone', x: 0, z: 4.8, ready: true },
      { kind: 'drone', x: 1.1, z: 5.2, ready: true },
    ],
    // 开火后 2 步（0.033 秒）：枪口火焰与 8 条弹道都还在最亮的时候，被击退的那只刚开始离开原位
    freezeTick: 22,
  },
  'railgun-charge': {
    title: '轨道炮蓄满：枪口光球与汇聚的光粒照亮主角',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: 0,
    pitch: -0.02,
    weaponSlot: 3,
    // 一直按住不松手：第 17 步开始蓄力，第 52 步蓄满（0.6 秒），之后保持在蓄满状态
    fireFrom: 0,
    god: true,
    freezeTick: 56,
  },
  'railgun-fire': {
    title: '轨道炮发射瞬间：粗亮光束贯穿一列三只炮手',
    zone: 'A',
    x: 0,
    z: 12,
    // 准星指着 18 米外的 (0, 0.9, -6)：枪口到落点的连线几乎水平，正好穿过三只炮手的身体
    yaw: -0.032,
    pitch: -0.0555,
    weaponSlot: 3,
    // 按住到第 55 步，第 56 步松开：蓄满后松手才发射
    fireFrom: 0,
    fireTo: 56,
    god: true,
    // 三只炮手离玩家 8 / 11 / 14 米：前两只会往后撤到保持距离（约 12 米），但始终在同一条线上
    enemies: [
      { kind: 'gunner', x: 0, z: 4, ready: false },
      { kind: 'gunner', x: 0, z: 1, ready: false },
      { kind: 'gunner', x: 0, z: -2, ready: false },
    ],
    // 发射后 4 步：枪口白闪已经收掉大半，光束（0.4 秒）还剩八成亮度，冲击环正往外张
    freezeTick: 60,
  },
  'pulse-explode': {
    title: '脉冲雷爆炸瞬间：青蓝电磁球、贴地冲击环、三只被电弧缠住的炮手',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: 0,
    pitch: 0,
    // 按住 Q 4 步（落点预览弧线），第 4 步松开投出
    grenadeFrom: 0,
    grenadeTo: 4,
    god: true,
    // 脉冲雷落在三只炮手中间的空地上（离每只 2–3 米，都在 5 米半径内）
    enemies: [
      { kind: 'gunner', x: -1.9, z: 2.6, ready: false },
      { kind: 'gunner', x: 2.1, z: 1.8, ready: false },
      { kind: 'gunner', x: 0.3, z: -0.6, ready: false },
    ],
    // 第 34 步落地、第 43 步起爆；冻结在起爆后 9 步：白热核心已经收掉（过曝降下来），
    // 电磁球还在，贴地冲击环张到 2.2 米，三只炮手身上的眩晕电弧正密
    freezeTick: 52,
  },
  pickups: {
    title: '三种掉落物并排：修复包（白绿）、护盾电池（青）、技能充能（黄）',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: 0,
    pitch: -0.22,
    // 摆在主角右前方（越肩机位下主角在画面左侧，掉落物要落在画面右侧才不被挡住），
    // 离玩家 2.5–4.1 米（拾取半径 1.5 米），只是摆着看，不会被吸走
    pickups: [
      { kind: 'repair', x: 0.6, z: 9.6 },
      { kind: 'shield', x: 2.0, z: 9.6 },
      { kind: 'charge', x: 3.4, z: 9.6 },
    ],
    freezeTick: 40,
  },

  // ───────── 步骤 5：B 区「熔炼厅」与 C 区「核心井」正式场景 ─────────
  'b-overview': {
    title: 'B 区越肩视角：熔池、围栏、管道、暖色光雾',
    zone: 'B',
    x: 0,
    z: -33,
    yaw: 0,
    pitch: -0.06,
  },
  'b-lava-close': {
    title: 'B 区熔池近景：流动的熔液与火星',
    zone: 'B',
    // 熔池 hazard 是 x[-5,5] z[-53,-43]，玩家站在池边 1.5 米处俯看
    x: 0,
    z: -41.5,
    yaw: 0.5,
    pitch: -0.42,
  },
  'c-overview': {
    title: 'C 区越肩视角：环形灯带、四根立柱、竖井天光',
    zone: 'C',
    x: 0,
    z: -81,
    yaw: 0,
    pitch: 0.1,
  },
  'c-redalert': {
    title: 'C 区红色警戒（?redalert=1）',
    zone: 'C',
    x: 0,
    z: -81,
    yaw: 0,
    pitch: 0.1,
    redAlert: true,
  },
  'c-pillarsdown': {
    title: 'C 区立柱残骸形态（?pillarsdown=1）',
    zone: 'C',
    // 碎块是朝外侧（远离井口中心）倒的：从通道口看过去，近处两根立柱的碎块会落在视野外。
    // 站到井口南侧 7 米处（格栅环之外的钢板上）朝北看，北侧两根断柱和它们的四块碎块同框。
    x: 0,
    z: -90,
    yaw: 0,
    pitch: 0.12,
    pillarsDown: true,
  },

  // ───────── 步骤 6：盾卫、波次、区域推进、局内升级 ─────────
  // 关键 tick 都是用 node 离线跑同一份逻辑层量出来的（.tmp/step6-probe.mjs），不是估的。
  //
  // 盾卫放在离玩家 5.4 米处：小于 6 米它不会蓄力冲撞，只会缓步逼近并把盾正对着玩家。
  'shield-front': {
    title: '盾卫正面：子弹打在能量盾上的瞬间（涟漪、蓝白火花、灰色「格挡」）',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: 0,
    pitch: -0.02,
    fire: true,
    god: true,
    enemies: [{ kind: 'guard', x: 0, z: 6.6, ready: true }],
    // 第 1 发在第 1 步就被盾挡下，第 7 步是第 2 发；冻结在第 2 发之后 2 步：
    // 盾面涟漪刚扩散开、蓝白火花还在飞，灰色的「格挡」数字与命中标记都在
    freezeTick: 9,
  },
  'shield-charge': {
    title: '盾卫蓄力冲撞：身体发红、地面冲撞路径预警带',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: 0,
    pitch: -0.1,
    god: true,
    // 离玩家 10 米、有视线：第 1 步就开始蓄力（0.9 秒），第 55 步冲出去
    enemies: [{ kind: 'guard', x: 0, z: 2, ready: true }],
    // 蓄力开始后 0.68 秒：身体已经发红，预警带从盾卫脚下一直铺到玩家身后
    freezeTick: 42,
  },
  'wave-fight': {
    title: 'B 区第 3 波混战（?god=1，测试机器人代打）',
    zone: 'B',
    waves: true,
    god: true,
    bot: true,
    // 机器人先把 B 区前两波打完（逻辑快进，事件丢弃），再从第 3 波开头接着打；
    // 冻结点不写死逻辑步，由 createFightJudge 在浏览器里逐帧现算（画面里 ≥3 种敌人 + 爆炸 + 弹道 + 镜头平视）
    fastForward: { zone: 'B', phase: 'wave', wave: 3 },
    freezeWhen: 'fight',
    // 统计帧时间时让逻辑继续推进：冻结画面里没有 AI 与特效的负载，量出来的帧时间不诚实
    measureLive: true,
  },
  'gate-open': {
    title: 'A→B 闸门开启中：警示灯、蒸汽、状态灯与地面引导箭头',
    zone: 'A',
    x: 0,
    z: -14.5,
    yaw: 0,
    pitch: 0.02,
    waves: true,
    god: true,
    // 机器人打完 A 区三波后停在整备界面（逻辑快进，事件丢弃），随后替玩家选第 1 张卡 → 闸门开启
    fastForward: { zone: 'A', phase: 'upgrade' },
    botPick: false,
    placeAfterFastForward: true,
    pickUpgrade: 0,
    // 开门后 0.8 秒：闸板沉下去一半、门柱顶的警示灯在转、蒸汽还在喷、地面引导箭头已亮起
    leadTicks: 48,
  },
  'upgrade-cards': {
    title: '三选一升级界面：三张卡片、背景变暗并模糊',
    zone: 'A',
    x: 0,
    z: -14.5,
    yaw: 0,
    pitch: 0,
    waves: true,
    god: true,
    // 机器人打完 A 区三波后停在整备界面；机器人不替玩家选，界面就一直停着
    fastForward: { zone: 'A', phase: 'upgrade' },
    botPick: false,
    placeAfterFastForward: true,
    // 进入整备界面后再渲染 0.5 秒（卡片 0.2 秒滑入 + 背景淡入）就冻结
    freezePhase: 'upgrade',
    freezeHold: 0.5,
  },
  'lava-burn': {
    title: '玩家站在熔池里：脚下火焰、画面边缘橙色热浪、灼烧提示',
    zone: 'B',
    // 熔池 hazard 是 x[-5,5] z[-53,-43]，玩家站在池子正中
    x: 0,
    z: -48,
    yaw: 0,
    pitch: -0.25,
    // 每 0.25 秒结算一次：第 15 / 30 / 45 步各扣 5 点护盾；冻结在第 3 次结算之后
    freezeTick: 46,
  },
  // 附加场景：需求里没有要求，但「背部发亮的橙色散热口」是盾卫的弱点提示，值得单独看一眼
  'guard-back': {
    title: '盾卫背面：发亮的橙色散热口（弱点）与能量盾只护住正面的缺口（附加场景）',
    zone: 'A',
    x: 0,
    z: 12,
    yaw: Math.PI,
    pitch: -0.02,
    god: true,
    // 盾卫出生时面朝 (0, 12) 的玩家；随后把玩家挪到它背后 4 米处
    enemies: [{ kind: 'guard', x: 0, z: 6.6, ready: true }],
    playerAfter: { x: 0, z: 2.6, yaw: Math.PI },
    // 盾卫转身 90°/秒，0.1 秒只转了 9 度：趁它还没转过来就冻结
    freezeTick: 6,
  },

  // ───────── 步骤 7：Boss「掘心者」 ─────────
  // 八个场景全部 god: true + autoUpgrades: 6（等同 ?boss=1 的开局），并开 measureLive：
  // 帧时间要在逻辑与特效都在跑的活场景里量，冻结画面里的数字不诚实。
  //
  // 冻结点分两种：boss-intro / boss-back 用固定的逻辑步（登场演出与「趁 Boss 还没转过来」都是按步数算的）；
  // 其余六个交给 createBossJudge 在浏览器里逐逻辑步现算 —— Boss 出招的顺序由逻辑层的随机数决定，
  // Node 与浏览器的 V8 末位不一样，离线量出来的「第几步出冲撞」在浏览器里根本不成立。
  //
  // 玩家离井口 7 米：登场镜头绕 Boss 偏开 45°、离井口 18 米（推近到 15 米），
  // 主角落在画面右侧、离镜头 10 米开外，只占画面高度的两成。
  'boss-intro': {
    title: 'Boss 登场演出：低机位仰拍，机体从井口的烟雾与蒸汽里升起，主角在画面下方',
    zone: 'C',
    boss: true,
    bossIntro: true,
    god: true,
    autoUpgrades: 6,
    x: 0,
    z: -90,
    yaw: 0,
    pitch: 0,
    // 登场 2.0 秒：Boss 升到 91%，镜头已经推近到玩家身后 3.5 米，名字「掘心者」还停在大字状态
    freezeTick: 121,
    measureLive: true,
  },
  'boss-full': {
    title: '第一阶段越肩视角：Boss 全身、旋转的钻头、充能发光的炮口与扇形预警',
    zone: 'C',
    boss: true,
    god: true,
    autoUpgrades: 6,
    x: 0,
    z: -84,
    yaw: 0,
    // Boss 高 6 米、在 13 米外：镜头略微上抬，正好把全身和脚下的扇形预警都收进画面
    pitch: 0.02,
    // 第一招固定是扇形弹幕：这样 Boss 一定还在 10 米开外、没被冲撞带跑
    bossFirstMove: 'barrage',
    freezeWhen: { boss: 'barrage' },
    measureLive: true,
  },
  'boss-back': {
    title: '从背后看 Boss：发亮的背部散热核心（弱点）',
    zone: 'C',
    boss: true,
    god: true,
    autoUpgrades: 6,
    // Boss 面朝 -Z（yaw = 0），玩家站在它背后 9 米处朝它看；它每秒转 60 度，趁还没转过来就冻结
    entities: { boss: { x: 0, z: -97, yaw: 0 } },
    x: 0,
    z: -88,
    yaw: 0,
    pitch: 0.1,
    freezeTick: 16,
    measureLive: true,
  },
  'boss-charge': {
    title: '钻头冲撞前摇：钻头加速发红，地面 5 米宽的红色预警带',
    zone: 'C',
    boss: true,
    god: true,
    autoUpgrades: 6,
    x: 0,
    z: -84,
    yaw: 0,
    pitch: 0.02,
    bossFirstMove: 'charge',
    freezeWhen: { boss: 'charge' },
    measureLive: true,
  },
  'boss-pillar': {
    title: '钻头冲撞撞碎立柱的瞬间：碎石、尘云、强震屏',
    zone: 'C',
    boss: true,
    god: true,
    autoUpgrades: 6,
    // 玩家站在 pillarC_4（9, -88）的正后方：Boss 在井口 (0, -97)，它朝玩家冲过来时
    // 预警带的中线正好穿过这根柱子 → 冲撞途中撞毁它。相机在玩家身后会被 C 区的墙顶回来一点，构图更紧。
    x: 10.77,
    z: -86.23,
    // 镜头对准柱子（9, -88）而不是 Boss：主角在画面左侧、Boss 在右侧，碎块朝镜头飞过来
    yaw: 1.46,
    pitch: 0.04,
    bossFirstMove: 'charge',
    freezeWhen: { boss: 'pillar' },
    measureLive: true,
  },
  'boss-p2': {
    title: '第二阶段：全场红色警报，地面有熔流预警圈和喷发的熔柱',
    zone: 'C',
    boss: true,
    bossPhase: 2,
    god: true,
    autoUpgrades: 6,
    x: 0,
    z: -84,
    yaw: 0,
    pitch: 0.02,
    // 第一招固定是熔流喷发：冲撞会把玩家顶到墙边，相机被墙顶回来就只剩主角的后背
    bossFirstMove: 'eruption',
    // 第一个圈标在脚下、1 秒后喷发：这几步里向左横移 4.2 米走出圈外（圈半径 2.5 + 主角 0.5）。
    // 相机在主角右后方 1.9 米，所以「主角原来的位置」会落在画面右侧而不是正前方；
    // 再把 Boss 起点往左挪 4 米，让画面从左到右依次是 主角 / Boss / 熔柱，互不遮挡。
    // （风摇开始时主角已经在 (0,-84)，所以圈 1 仍然标在原位；Boss 会在 4 秒里自己走到 (-2.9,-91.9)）
    moveX: -1,
    moveXFrom: 207,
    moveXTo: 249,
    entities: { boss: { x: -4, z: -96, yaw: 2.9 } },
    freezeWhen: { boss: 'eruption' },
    measureLive: true,
  },
  'boss-p3-beam': {
    title: '第三阶段：胸口装甲炸开、核心外露，两道回旋光束扫场',
    zone: 'C',
    boss: true,
    bossPhase: 3,
    god: true,
    autoUpgrades: 6,
    x: 0,
    z: -84,
    yaw: 0,
    pitch: 0.02,
    bossFirstMove: 'beam',
    freezeWhen: { boss: 'beam' },
    measureLive: true,
  },
  'boss-defeat': {
    title: '击败的大爆炸瞬间：白闪、冲击波、Boss 下沉',
    zone: 'C',
    boss: true,
    bossPhase: 3,
    god: true,
    autoUpgrades: 6,
    // 只剩 120 点血：步枪打几发就归零（第三阶段胸口核心 ×2、钻头 ×0.5 都够）
    entities: { boss: { hp: 120 } },
    x: 0,
    z: -84,
    yaw: 0,
    pitch: 0.06,
    fire: true,
    freezeWhen: { boss: 'defeat' },
    measureLive: true,
  },
};

/**
 * @param {string} name
 * @returns {object|null} 场景定义；名字不存在时返回 null
 */
export function resolveShot(name) {
  if (!name) return null;
  return Object.prototype.hasOwnProperty.call(SHOT_SCENES, name) ? SHOT_SCENES[name] : null;
}

/**
 * 把逻辑层摆到截图场景要求的位置与闸门状态。
 * 只用逻辑层的公开接口（teleport / setGate / placeEntity），不改任何规则数据。
 * @param {object} game createGame 的结果
 * @param {object} scene SHOT_SCENES 里的一条
 */
export function applyShotScene(game, scene) {
  // 没有写位置的场景（由机器人代打）不动玩家
  if (Number.isFinite(scene.x) && Number.isFinite(scene.z)) game.teleport(scene.x, scene.z, scene.yaw);
  if (scene.gates) {
    for (const [id, open] of Object.entries(scene.gates)) game.setGate(id, open);
  }
  if (scene.pillarsDown !== undefined) game.setPillarsDown(scene.pillarsDown);
  if (scene.entities) {
    for (const [id, patch] of Object.entries(scene.entities)) {
      // patch 里可以只写要改的字段（比如只改 Boss 的血量）：没写的 x / z 保持原位
      game.placeEntity(id, patch.x, patch.z, patch);
    }
  }
  if (scene.enemies) {
    for (const e of scene.enemies) {
      game.spawnEnemy(e.kind, e.x, e.z, { ready: e.ready === true });
    }
  }
  if (scene.pickups) {
    for (const p of scene.pickups) game.placePickup(p.kind, p.x, p.z);
  }
  // 摆完敌人之后再挪玩家：敌人出生时会面朝玩家，之后玩家换到它背后（看散热口 / 弱点）
  if (scene.playerAfter && Number.isFinite(scene.playerAfter.x) && Number.isFinite(scene.playerAfter.z)) {
    game.teleport(scene.playerAfter.x, scene.playerAfter.z, scene.playerAfter.yaw ?? scene.yaw);
  }
}

/**
 * 截图场景 wave-fight 的冻结判据：每个逻辑步算一次，返回 true 就把画面冻结在这一步。
 *
 * 为什么不用固定的逻辑步：机器人的一局是混沌的，而 Node 与浏览器的 V8 版本不同（实测
 * HeadlessChrome 158 与 Node 22 的 Math.exp / Math.cos 等末位不一样），同一条时间线在两个环境里
 * 跑上几十秒就会完全分开 —— Node 里量出来的「第几步最好看」在浏览器里根本不成立。
 * 所以判据放在浏览器里运行时现算：
 *   - 画面里（视锥内 + 有视线）至少 2 种敌人；
 *   - 0.1–0.57 秒之前有一次爆炸发生在画面里、且离玩家 4 米以上（火球已收、冲击环与烟还在，
 *     又不会糊住主角）；
 *   - 0.23 秒内刚开过火（有弹道）；
 *   - 镜头基本平视，且最近 0.2 秒没怎么转（否则刚发生的爆炸可能已经甩出画面）。
 * 画面质量分（敌人种类 / 数量 / 镜头稳定 / 有没有盾卫）达到 12 分才冻结；
 * 进入这一波后先等 warmupTicks 步让混战成形；超过 maxTicks 步还没命中、或者这一波已经打完，就照常冻结。
 *
 * @param {object} options
 * @param {() => object} options.getState 逻辑层状态快照
 * @param {() => Array} options.getColliders 当前生效的碰撞体
 * @param {Function} options.hasLineOfSight src/sim/ray.js 的 hasLineOfSight
 * @param {number} [options.aspect] 画面宽高比
 * @param {number} [options.warmupTicks] 进入这一波后至少再打多少步
 * @param {number} [options.maxTicks] 最多等多少步
 * @param {(info: object) => void} [options.onHit] 命中时把当时的情况交出去（写进截图报告）
 * @returns {(stepEvents: object[]) => boolean}
 */
export function createFightJudge({
  getState,
  getColliders,
  hasLineOfSight,
  aspect = 16 / 9,
  warmupTicks = 480,
  maxTicks = 1800,
  onHit,
}) {
  /** 画面里至少几种敌人（硬条件） */
  const MIN_KINDS = 2;
  /**
   * 爆炸要发生在最近这么多步之内（1.17 秒）。
   * 火球在 0.62 秒后散尽，但火花（0.95 秒）、碎屑（1.6 秒）、烟（2 秒）和地面焦痕还在，
   * 所以这个窗口里的爆炸在画面上仍然一眼能认出来。
   */
  const BLAST_WINDOW = 70;
  /**
   * 爆炸至少过去这么多步才拍（0.33 秒）。
   * 爆炸刚发生的那几步是白闪 + 火球最亮的时候，会把主角和周围敌人整片盖住 ——
   * 冻结在 blastAge = 0 拍出来的图「过曝」检查能过（过曝只统计 >0.98 的像素），
   * 但画面中央是一团白，主角看不清。
   * 实测：滚雷爆炸的白闪核心 0.11 秒、光晕 0.14 秒（fxConfig.js），第 11 步时画面左下仍是一片白黄色光雾；
   * 等到第 20 步白闪和光晕都散了，橙色的火球、飞溅的火花和碎屑还在。
   * 爆炸离主角太近（< BLAST_NEAR）或在屏幕上糊到主角（< BLAST_SCREEN_GAP）时仍然不拍。
   */
  const BLAST_MIN = 20;
  /**
   * 爆炸离玩家至少这么远（米）。
   * 滚雷是冲到玩家身边自爆的，这个距离卡得太死（比如 4 米）会让判据永远等不到 ——
   * 实测 30 秒里画面内 69 次够老的爆炸全部在 4 米以内。火球散尽之后余辉已经不盖主角，所以只留一个很松的下限。
   */
  const BLAST_NEAR = 1;
  /**
   * 爆炸在屏幕上的投影离主角投影至少这么远（归一化屏幕坐标，-1..1）。
   * 贴身爆炸就算只剩烟，糊在主角身上也不好看。
   */
  const BLAST_SCREEN_GAP = 0.25;
  /** 弹道：画面里至少有几发炮手能量弹 */
  const MIN_BOLTS = 1;
  /**
   * 玩家自己的弹道「枪口闪光已散、弹道还在」的步数窗口（按武器分）。
   * 越肩机位下枪口正对镜头，开火瞬间的闪光会糊住主角：
   *   - 脉冲步枪：枪口闪光 0.05 秒（3 步）、弹道 0.1 秒（6 步）→ 第 5–6 步
   *   - 熔切霰弹：枪口闪光 0.09 秒（5 步）、弹道 0.12 秒（7 步）→ 第 6–7 步
   *   - 轨道炮：光束 0.4 秒（24 步）淡出，第 18 步后只剩不到三成亮度 → 第 18–26 步
   * 窗口之外要么闪光正亮、要么弹道已经散了，都不拍。
   */
  const TRACER_WINDOW = {
    pulseRifle: [5, 6],
    slagShotgun: [6, 7],
    railCannon: [18, 26],
  };
  /** 镜头俯仰超过这个弧度就不行（盯着地面看不算混战画面） */
  const MAX_PITCH = 0.45;
  /** 镜头转得太快也不加分（刚发生的爆炸可能已经甩出画面） */
  const SWING_WINDOW = 12;
  const NICE_SWING = 0.25;
  const NICE_PITCH = 0.2;
  const EDGE_X = 0.9;
  const EDGE_Y = 0.85;
  /** 画面质量分达到这个数才冻结 */
  const SCORE_OK = 12;

  let startTick = -1;
  let lastFire = -999;
  /** 最近一次开火用的是哪把枪（弹道的可见窗口按武器分） */
  let lastFireWeapon = null;
  /** 最近的爆炸：{ tick, x, y, z } */
  const blasts = [];
  /** 最近的镜头方向 */
  const dirs = [];
  /** 命中时的说明（写进报告） */
  const info = { hit: false };
  /** 每一道关卡各放行了多少步（判据没命中时用来查是哪一条卡住了） */
  const stats = {
    judged: 0,
    afterWarmup: 0,
    pitchOk: 0,
    kindsOk: 0,
    blastInView: 0,
    blastAgeOk: 0,
    blastFarOk: 0,
    blastGapOk: 0,
    blastOk: 0,
    fireOk: 0,
    scoreOk: 0,
    bestScore: 0,
    bestTick: -1,
  };

  /** 相机基向量：前、右、上 */
  function basis(cam) {
    const fx = cam.tx - cam.x;
    const fy = cam.ty - cam.y;
    const fz = cam.tz - cam.z;
    const fl = Math.hypot(fx, fy, fz) || 1;
    const f = [fx / fl, fy / fl, fz / fl];
    // right = normalize(cross(f, up))，up = (0, 1, 0)
    const rl = Math.hypot(f[2], f[0]) || 1;
    const r = [-f[2] / rl, 0, f[0] / rl];
    // up' = cross(right, forward)
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const tanV = Math.tan((cam.fov * Math.PI) / 360);
    return { f, r, u, tanV, tanH: tanV * aspect };
  }

  /** 世界坐标 → 归一化屏幕坐标（-1..1）；在镜头后面返回 null */
  function project(b, cam, x, y, z) {
    const vx = x - cam.x;
    const vy = y - cam.y;
    const vz = z - cam.z;
    const depth = vx * b.f[0] + vy * b.f[1] + vz * b.f[2];
    if (depth < 0.2) return null;
    return {
      x: (vx * b.r[0] + vy * b.r[1] + vz * b.r[2]) / (depth * b.tanH),
      y: (vx * b.u[0] + vy * b.u[1] + vz * b.u[2]) / (depth * b.tanV),
    };
  }

  const judge = function judge(stepEvents) {
    const state = getState();
    const tick = state.tick;
    if (startTick < 0) startTick = tick;
    for (const ev of stepEvents) {
      if (ev.type === 'explosion' || ev.type === 'grenadeExplode' || ev.type === 'warheadBlast') {
        blasts.push({ tick, x: ev.x, y: ev.y ?? 0.4, z: ev.z, type: ev.type });
      }
      if (ev.type === 'fire') {
        lastFire = tick;
        lastFireWeapon = ev.weaponId;
      }
    }
    while (blasts.length > 0 && tick - blasts[0].tick > BLAST_WINDOW) blasts.shift();

    const cam = state.camera;
    const b = basis(cam);
    dirs.push(b.f);
    while (dirs.length > SWING_WINDOW + 1) dirs.shift();

    const finish = (reason, extra) => {
      info.hit = true;
      info.reason = reason;
      info.stats = stats;
      info.tick = tick;
      info.sinceStart = Number(((tick - startTick) / 60).toFixed(2));
      info.wave = state.director.wave;
      info.alive = state.aliveEnemies;
      Object.assign(info, extra);
      if (onHit) onHit(info);
      return true;
    };

    // 这一波已经打完 / 等太久了：不再挑，照常冻结
    if (state.director.phase !== 'wave' || tick - startTick >= maxTicks) {
      return finish('timeout', { kinds: 0, visible: 0, blastAge: -1, fireAge: -1, score: 0 });
    }
    stats.judged += 1;
    if (tick - startTick < warmupTicks) return false;
    stats.afterWarmup += 1;

    const pitch = Math.asin(Math.max(-1, Math.min(1, b.f[1])));
    if (Math.abs(pitch) > MAX_PITCH) return false;
    stats.pitchOk += 1;

    // 主角泡在熔池里就不拍：熔池自身的辉光加上热浪会盖住主角（lava-burn 场景单独拍这个效果）
    if (state.player && state.player.inLava === true) return false;

    const colliders = getColliders();
    const kinds = {};
    let visible = 0;
    for (const e of state.entities) {
      if (e.faction !== 'enemy' || !e.alive) continue;
      const y = e.height * 0.55;
      const p = project(b, cam, e.x, y, e.z);
      if (!p || Math.abs(p.x) > EDGE_X || Math.abs(p.y) > EDGE_Y) continue;
      if (!hasLineOfSight(cam.x, cam.y, cam.z, e.x, y, e.z, colliders)) continue;
      kinds[e.kind] = (kinds[e.kind] || 0) + 1;
      visible += 1;
    }
    const kindCount = Object.keys(kinds).length;
    if (kindCount < MIN_KINDS) return false;
    stats.kindsOk += 1;

    let blastAge = -1;
    // 主角在屏幕上的位置（越肩机位下它固定在画面中下方，爆炸余辉一旦盖到这里主角就看不清了）
    const hero = project(b, cam, state.player.x, 1.0, state.player.z);
    for (const bl of blasts) {
      const age = tick - bl.tick;
      const p = project(b, cam, bl.x, bl.y + 0.5, bl.z);
      // 投影边界放宽到 1.1：火球和闪光会溢出爆炸点本身，擦着画面边缘的爆炸照样会盖住一大片
      const inView = !!p && Math.abs(p.x) <= 1.1 && Math.abs(p.y) <= 1.1;
      if (inView) stats.blastInView += 1;
      if (!inView) continue;
      // 画面里任何一处爆炸都不能是刚炸开的：只要有一团白闪，这一帧就不拍
      if (age < BLAST_MIN) return false;
      stats.blastAgeOk += 1;
      // 贴着玩家的爆炸直接否决（不是跳过）：余辉会糊在主角身上，放过去就会拍到「主角被光雾盖住」
      if (Math.hypot(bl.x - state.player.x, bl.z - state.player.z) < BLAST_NEAR) return false;
      stats.blastFarOk += 1;
      // 屏幕空间再挡一道：爆炸投影不能落在主角身上
      if (hero && Math.hypot(p.x - hero.x, p.y - hero.y) < BLAST_SCREEN_GAP) return false;
      stats.blastGapOk += 1;
      blastAge = age;
    }
    if (blastAge < 0) return false;
    stats.blastOk += 1;

    const fireAge = tick - lastFire;
    // 弹道：画面里有炮手打出来的能量弹，或者玩家自己的弹道正好在「闪光已散、弹道还在」的那几步
    let boltsInView = 0;
    for (const bolt of state.bolts || []) {
      const p = project(b, cam, bolt.x, bolt.y, bolt.z);
      if (p && Math.abs(p.x) <= 0.95 && Math.abs(p.y) <= 0.95) boltsInView += 1;
    }
    const win = TRACER_WINDOW[lastFireWeapon];
    const tracerOk = !!win && fireAge >= win[0] && fireAge <= win[1];
    if (!tracerOk && boltsInView < MIN_BOLTS) return false;
    stats.fireOk += 1;

    let swing = 0;
    for (const d of dirs) {
      swing = Math.max(swing, Math.acos(Math.min(1, b.f[0] * d[0] + b.f[1] * d[1] + b.f[2] * d[2])));
    }
    const score =
      kindCount * 3 +
      Math.min(visible, 6) +
      (swing <= NICE_SWING ? 3 : 0) +
      (Math.abs(pitch) <= NICE_PITCH ? 3 : 0) +
      (kinds.guard ? 2 : 0);
    if (score > stats.bestScore) {
      stats.bestScore = score;
      stats.bestTick = tick;
    }
    if (score < SCORE_OK) return false;
    stats.scoreOk += 1;

    return finish('fight', {
      kinds: kindCount,
      visible,
      visibleKinds: kinds,
      blastAge,
      fireAge,
      fireWeapon: lastFireWeapon,
      boltsInView,
      score,
      pitch: Number(pitch.toFixed(3)),
      swing: Number(swing.toFixed(3)),
    });
  };
  judge.info = info;
  return judge;
}

/**
 * Boss 场景的冻结判据：每个逻辑步算一次，命中就返回 true（画面冻结在这一步）。
 *
 * 为什么不用固定的逻辑步：Boss 出招的顺序由逻辑层的随机数决定，而 Node 与浏览器的 V8 版本不同
 * （Math.exp / Math.cos 等末位不一样），同一条时间线在两个环境里跑上几十秒就会完全分开。
 * 所以判据放在浏览器里运行时现算：
 *
 *   barrage   扇形弹幕的前摇走到 55%–90%（两门炮已经充能发亮，地面扇形预警接近填满）
 *   charge    钻头冲撞的前摇走到 60%–90%（钻头发红，地面预警带接近填满）
 *   pillar    冲撞撞毁柱子的那一刻（pillarDestroyed 事件）之后 3–6 步：碎石刚炸开
 *   eruption  场上同时有熔流预警圈与灼烧区（一个圈刚喷出、一个还在预警）
 *   beam      回旋光束已经转开 0.8 秒（两道光束 + 沿途灼痕都看得清）
 *   defeat    击败大爆炸（bossDefeatBlastBig 事件）之后 2 步：白闪与冲击波最亮的一刻
 *
 * 超过 maxTicks 步还没命中就照常冻结（info.reason = 'timeout'），不会让截图脚本一直等。
 *
 * @param {object} options
 * @param {() => object} options.getState 逻辑层状态快照
 * @param {string} options.kind 上面的六种之一
 * @param {number} [options.maxTicks] 最多等多少步
 * @param {(info: object) => void} [options.onHit] 命中 / 超时时把当时的情况交出去（写进截图报告）
 * @returns {(stepEvents: object[]) => boolean}
 */
export function createBossJudge({ getState, kind, maxTicks = 60 * 60, onHit }) {
  let startTick = -1;
  /** 触发冻结的那个事件发生在第几步（pillar / defeat 用） */
  let eventTick = -1;
  const info = { hit: false, kind };

  const judge = function judge(stepEvents) {
    const state = getState();
    const tick = state.tick;
    if (startTick < 0) startTick = tick;
    for (let i = 0; i < stepEvents.length; i++) {
      const type = stepEvents[i].type;
      if (kind === 'pillar' && type === 'pillarDestroyed') eventTick = tick;
      if (kind === 'defeat' && type === 'bossDefeatBlastBig') eventTick = tick;
    }

    const boss = state.boss;
    const b = boss && boss.boss ? boss.boss : null;
    let ok = false;
    let progress = -1;
    let warn = 0;
    let burn = 0;
    if (b) {
      progress = b.windupTotal > 0 ? 1 - b.windupLeft / b.windupTotal : -1;
      for (let i = 0; i < b.hazards.length; i++) {
        if (b.hazards[i].kind === 'warn') warn += 1;
        else if (b.hazards[i].kind === 'burn') burn += 1;
      }
      switch (kind) {
        case 'barrage':
          ok = b.mode === 'windup' && b.moveId === 'barrage' && progress >= 0.55 && progress <= 0.9;
          break;
        case 'charge':
          ok = b.mode === 'windup' && b.moveId === 'charge' && progress >= 0.6 && progress <= 0.9;
          break;
        case 'pillar':
          ok = eventTick >= 0 && tick - eventTick >= 3 && tick - eventTick <= 6;
          break;
        case 'eruption':
          ok = warn >= 1 && burn >= 1;
          break;
        case 'beam':
          ok = b.mode === 'active' && b.moveId === 'beam' && b.modeTime >= 0.8;
          break;
        case 'defeat':
          ok = eventTick >= 0 && tick - eventTick >= 2;
          break;
        default:
          break;
      }
    }

    const timeout = tick - startTick >= maxTicks;
    if (!ok && !timeout) return false;
    info.hit = ok;
    info.reason = ok ? kind : 'timeout';
    info.tick = tick;
    info.sinceStart = Number(((tick - startTick) / 60).toFixed(2));
    info.mode = b ? b.mode : null;
    info.moveId = b ? b.moveId : null;
    info.phase = b ? b.phase : null;
    info.hp = boss ? boss.hp : null;
    info.progress = Number(progress.toFixed(3));
    info.warn = warn;
    info.burn = burn;
    info.destroyedPillars = (state.destroyedPillars || []).slice();
    if (onHit) onHit(info);
    return true;
  };
  judge.info = info;
  return judge;
}

/**
 * 「在 [from, to) 这两步之间按住」。
 *   两个都没给   → 用 always（场景写了 fire: true 就是一直按住）
 *   只给 from    → 从 from 一直按到最后
 *   只给 to      → 从第 0 步按到 to
 */
function heldBetween(scene, tick, fromKey, toKey, always) {
  const hasFrom = Number.isFinite(scene[fromKey]);
  const hasTo = Number.isFinite(scene[toKey]);
  if (!hasFrom && !hasTo) return always;
  const from = hasFrom ? scene[fromKey] : 0;
  const to = hasTo ? scene[toKey] : Infinity;
  return tick >= from && tick < to;
}

/**
 * 移动输入（moveX / moveZ）：给定了 moveXFrom / moveXTo 就只在这两步之间按住，否则一直按住。
 * 返回的是数值而不是布尔：逻辑层的 num() 只认有限数字，喂 true 会被当成 0。
 */
function moveBetween(scene, tick, axis) {
  const value = scene[axis] ?? 0;
  if (value === 0) return 0;
  return heldBetween(scene, tick, axis + 'From', axis + 'To', true) ? value : 0;
}

/**
 * 截图场景下喂给逻辑层的脚本化输入：瞄准方向钉死，开火 / 瞄准 / 冲刺 / 换弹按场景定义触发。
 * @param {object} scene SHOT_SCENES 里的一条
 * @param {number} aspect 当前画面宽高比
 * @param {number} tick 当前逻辑步序号
 */
export function shotInput(scene, aspect, tick = 0) {
  const drift = Number.isFinite(scene.yawDrift)
    ? scene.yawDrift * Math.max(0, tick - (scene.yawDriftFrom ?? 0))
    : 0;
  const slotTick = Number.isFinite(scene.weaponSlotTick) ? scene.weaponSlotTick : 0;
  const cycleTick = Number.isFinite(scene.weaponCycleTick) ? scene.weaponCycleTick : 0;
  return {
    moveX: moveBetween(scene, tick, 'moveX'),
    moveZ: moveBetween(scene, tick, 'moveZ'),
    aimYaw: (Number.isFinite(scene.yaw) ? scene.yaw : 0) + drift,
    aimPitch: Number.isFinite(scene.pitch) ? scene.pitch : 0,
    aspect,
    fire: heldBetween(scene, tick, 'fireFrom', 'fireTo', scene.fire === true),
    aim: scene.aim === true,
    dodge: Number.isFinite(scene.dodgeTick) && tick === scene.dodgeTick,
    reload: Number.isFinite(scene.reloadTick) && tick === scene.reloadTick,
    weaponSlot: Number.isInteger(scene.weaponSlot) && tick === slotTick ? scene.weaponSlot : 0,
    weaponCycle: Number.isFinite(scene.weaponCycle) && tick === cycleTick ? scene.weaponCycle : 0,
    grenade: heldBetween(scene, tick, 'grenadeFrom', 'grenadeTo', scene.grenade === true),
  };
}
