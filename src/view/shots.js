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
    title: '无敌模式战斗 20 秒后的越肩视角（多只敌人以不同姿态逼近，主角在开火）',
    zone: 'A',
    x: 0,
    z: 12,
    // 朝向是按逻辑层离线跑出来的：20 秒后 10 只存活敌人里有 8 只落在这个朝向的画面内
    //（都在视锥内、且没有被掩体挡住），5 只在 9 米以内
    yaw: -0.3491,
    pitch: -0.05,
    spawn: true,
    god: true,
    fire: true,
    // 先摆 6 只，其余靠刷怪（每 2.5 秒一只，离玩家至少 12 米）
    enemies: [
      { kind: 'drone', x: -17, z: 15, ready: true },
      { kind: 'gunner', x: 17, z: 15, ready: true },
      { kind: 'roller', x: -17, z: -15, ready: true },
      { kind: 'drone', x: 17, z: -15, ready: true },
      { kind: 'gunner', x: 11, z: -3, ready: true },
      { kind: 'drone', x: -11, z: 3, ready: true },
    ],
    // 19.8 秒：刚好是弹匣里最后一发打出去的那一步（枪口火光与弹道都在画面里），
    // 再晚一步就进入换弹了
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
  game.teleport(scene.x, scene.z, scene.yaw);
  if (scene.gates) {
    for (const [id, open] of Object.entries(scene.gates)) game.setGate(id, open);
  }
  if (scene.entities) {
    for (const [id, patch] of Object.entries(scene.entities)) {
      game.placeEntity(id, patch.x, patch.z, patch);
    }
  }
  if (scene.enemies) {
    for (const e of scene.enemies) {
      game.spawnEnemy(e.kind, e.x, e.z, { ready: e.ready === true });
    }
  }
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
  return {
    moveX: scene.moveX ?? 0,
    moveZ: scene.moveZ ?? 0,
    aimYaw: scene.yaw + drift,
    aimPitch: scene.pitch,
    aspect,
    fire: scene.fire === true,
    aim: scene.aim === true,
    dodge: Number.isFinite(scene.dodgeTick) && tick === scene.dodgeTick,
    reload: Number.isFinite(scene.reloadTick) && tick === scene.reloadTick,
  };
}
