/**
 * 闪避冲刺（逻辑）。
 *
 * 按一下冲刺键：朝当前移动方向冲出去；没有移动输入时朝身后冲。
 *   - 持续 duration 秒，总位移 distance 米（无遮挡时正好这么多）；
 *   - 全程走带碰撞的位移（moveCircle），所以朝墙冲不会穿墙；
 *   - 起步后 invulnerableTime 秒内无敌（玩家带 invulnerable 标记，后续敌人伤害要尊重它）；
 *   - 冷却 cooldown 秒，从按下那一刻起算，冷却期间再按无效。
 *
 * 冲刺期间接管移动：常规的加速 / 位移全部停掉，速度归零，
 * 这样「位移约 5.5 米」是确定的，不会和走路叠加成更远的距离。
 * 冲刺结束后从零开始按当前输入重新加速。
 *
 * 纯数学：不碰任何浏览器对象。
 */

import { CONFIG } from './config.js';
import { moveCircle } from './collision.js';
import { EVENT } from './events.js';

export function createDodge() {
  return {
    /** 正在冲刺 */
    active: false,
    /** 本次冲刺还剩多久 */
    timeLeft: 0,
    /** 冲刺方向（单位向量，世界坐标） */
    dirX: 0,
    dirZ: 0,
    /** 冷却剩余时间；> 0 时再按无效 */
    cooldownLeft: 0,
    /** 无敌剩余时间；> 0 时玩家无敌 */
    invulnerableLeft: 0,
    /** 本次冲刺已经走过的距离（米） */
    travelled: 0,
    /** 累计触发次数（测试与统计用） */
    count: 0,
  };
}

/**
 * 推进一个逻辑步的闪避状态。
 *
 * @param {object} dodge
 * @param {object} ctx
 * @param {boolean} ctx.dodge 本步是否按了冲刺键
 * @param {number} ctx.wishX 本步的移动意图（世界方向，x）
 * @param {number} ctx.wishZ 本步的移动意图（世界方向，z）
 * @param {number} ctx.forwardX 瞄准方向的水平分量（x）
 * @param {number} ctx.forwardZ 瞄准方向的水平分量（z）
 * @param {object} ctx.player 会被 moveCircle 原地移动
 * @param {Array} ctx.colliders
 * @param {number} [ctx.cooldownMul] 冷却倍率（矢量喷口升级）；缺省 1
 * @param {number} h 本步时长
 * @param {object} events 事件队列
 * @returns {boolean} 本步是否处于冲刺中（含刚起步的那一步）
 */
export function stepDodge(dodge, ctx, h, events) {
  const d = CONFIG.dodge;
  const cooldownMul = ctx.cooldownMul > 0 ? ctx.cooldownMul : 1;

  if (dodge.cooldownLeft > 0) dodge.cooldownLeft = Math.max(0, dodge.cooldownLeft - h);
  if (dodge.invulnerableLeft > 0) dodge.invulnerableLeft = Math.max(0, dodge.invulnerableLeft - h);

  // 触发：有按键、没在冲刺、冷却已过
  if (ctx.dodge && !dodge.active && dodge.cooldownLeft <= 0) {
    let dx = ctx.wishX;
    let dz = ctx.wishZ;
    const len = Math.hypot(dx, dz);
    if (len > 1e-6) {
      dx /= len;
      dz /= len;
    } else {
      // 没有移动输入：朝身后
      dx = -ctx.forwardX;
      dz = -ctx.forwardZ;
    }
    dodge.active = true;
    dodge.timeLeft = d.duration;
    dodge.dirX = dx;
    dodge.dirZ = dz;
    dodge.cooldownLeft = d.cooldown * cooldownMul;
    dodge.invulnerableLeft = d.invulnerableTime;
    dodge.travelled = 0;
    dodge.count += 1;
    events.push(EVENT.DODGE, { dirX: dx, dirZ: dz });
  }

  if (dodge.active) {
    // 最后一步可能不足一个整步：只走剩下的时间，保证总位移正好是 distance
    const step = Math.min(h, dodge.timeLeft);
    const move = (d.distance / d.duration) * step;
    moveCircle(
      ctx.player,
      CONFIG.player.radius,
      CONFIG.player.height,
      ctx.colliders,
      dodge.dirX * move,
      dodge.dirZ * move,
      CONFIG.player,
    );
    dodge.travelled += move;
    dodge.timeLeft -= step;
    if (dodge.timeLeft <= 1e-9) {
      dodge.active = false;
      dodge.timeLeft = 0;
    }
  }

  return dodge.active;
}

/** 给表现层 / 后续敌人的只读快照 */
export function snapshotDodge(dodge) {
  return {
    active: dodge.active,
    timeLeft: dodge.timeLeft,
    dirX: dodge.dirX,
    dirZ: dodge.dirZ,
    cooldownLeft: dodge.cooldownLeft,
    invulnerableLeft: dodge.invulnerableLeft,
    travelled: dodge.travelled,
    count: dodge.count,
  };
}
