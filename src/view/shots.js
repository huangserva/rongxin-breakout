/**
 * 截图场景定义（纯数据，不依赖任何模块 —— scripts/shot.mjs 也会直接 import 这个文件）。
 *
 * 每个场景固定：随机种子、玩家位置、相机朝向（yaw / pitch）、画质档位、是否白盒、闸门状态。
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
};

/**
 * 场景表。
 *   zone     从哪个区域出生（决定初始区域氛围，随后会被 teleport 覆盖）
 *   x, z     玩家位置（米）
 *   yaw      瞄准偏航角（0 = 面向 -Z，增大向左转）
 *   pitch    瞄准俯仰角（正 = 抬头）
 *   fx       画质档位；缺省用 high
 *   whitebox 是否切回步骤 1 的白盒外观
 *   gates    闸门 id → 是否打开（缺省用关卡默认值）
 *
 * @type {Record<string, {title: string, zone: 'A'|'B'|'C', x: number, z: number, yaw: number, pitch: number, fx?: 'low'|'mid'|'high', whitebox?: boolean, gates?: Record<string, boolean>}>}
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
 * 只用逻辑层的公开接口（teleport / setGate），不改任何规则数据。
 * @param {object} game createGame 的结果
 * @param {object} scene SHOT_SCENES 里的一条
 */
export function applyShotScene(game, scene) {
  game.teleport(scene.x, scene.z, scene.yaw);
  if (scene.gates) {
    for (const [id, open] of Object.entries(scene.gates)) game.setGate(id, open);
  }
}

/**
 * 截图场景下喂给逻辑层的固定输入：不动、不开火，只把瞄准方向钉死。
 * @param {object} scene SHOT_SCENES 里的一条
 * @param {number} aspect 当前画面宽高比
 */
export function shotInput(scene, aspect) {
  return {
    moveX: 0,
    moveZ: 0,
    aimYaw: scene.yaw,
    aimPitch: scene.pitch,
    aspect,
    fire: false,
    aim: false,
    dodge: false,
  };
}
