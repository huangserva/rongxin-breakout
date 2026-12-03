/**
 * 三个区域共用的布局常量与灯具辅助函数（纯数据）。
 *
 * A / B / C 各自的陈设布局分别放在 plan.js / planB.js / planC.js 里，
 * 这三个文件都从这里取共用常量，避免互相 import 造成循环依赖。
 */

/** A 区净空范围（与 level.js 的 zones.A 一致） */
export const ZONE_A = { minX: -20, maxX: 20, minZ: -18, maxZ: 18 };

/** 视觉墙高（碰撞数据里墙高 4 米是白盒尺寸；表现层的墙更高，相机永远看不到墙外） */
export const WALL_HEIGHT = 7;

/** 吊顶高度 */
export const CEILING_Y = 7.4;

/** 掩体高度（与 CONFIG.visuals.coverHeight 一致，道具要放在它上面） */
export const COVER_TOP = 2.6;

/**
 * 光柱的默认形状：锥形网格的上下半径、高度，以及锥顶在灯具下方多少米。
 * 单盏灯可以用自己的 topRadius / bottomRadius / height / drop / intensity / tiltX / tiltZ 覆盖
 * （见 render/volumetrics.js）。
 */
export const SHAFT = { topRadius: 0.32, bottomRadius: 2.5, height: CEILING_Y - 1.5, drop: 1.4 };

/**
 * 吊顶灯的聚光参数：下方要有一块看得见的照亮范围。
 * @param {{x:number, y:number, z:number}} lamp
 * @param {number} color
 * @param {number} intensity
 */
export function ceilingSpot(lamp, color, intensity) {
  return {
    x: lamp.x,
    // 灯具模型从 lamp.y 往下挂 1.3 米左右，光源放在灯具下方，灯具本体不会挡住自己
    y: lamp.y - 1.55,
    z: lamp.z,
    tx: lamp.x,
    ty: 0,
    tz: lamp.z,
    color,
    intensity,
    distance: 22,
    angle: 0.95,
    penumbra: 0.55,
    decay: 1.4,
  };
}

/** 点光规格 */
export function pointLight(p) {
  return {
    x: p.x,
    y: p.y,
    z: p.z,
    color: p.color,
    intensity: p.intensity,
    distance: p.distance,
    decay: 1.6,
  };
}
