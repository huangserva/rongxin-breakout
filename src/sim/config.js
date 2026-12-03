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
