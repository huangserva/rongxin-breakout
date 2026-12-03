/**
 * 逻辑层事件队列。
 *
 * 每个逻辑步把发生的事（开火、命中、击毁、换弹、空仓、闪避、受伤……）按顺序推进来，
 * 表现层与音频层每帧调一次 drain() 取走并清空。之后所有特效和声音都由事件驱动，
 * 逻辑层自己不知道有特效和声音这回事。
 *
 * 事件只是「发生了什么 + 在哪里 + 多少」，不含任何表现用的参数（颜色、时长、贴图），
 * 那些由表现层自己决定。
 *
 * 确定性：事件内容只来自逻辑状态，不引入任何随机源。
 */

/** 事件类型常量。表现层按这些字符串分发。 */
export const EVENT = Object.freeze({
  /** 开火一发：{ weaponId, muzzle, dir, spreadDeg, hit } */
  FIRE: 'fire',
  /** 子弹命中：{ surface, point, normal, colliderId, entityId, kind } */
  HIT: 'hit',
  /** 对实体造成伤害：{ entityId, amount, point, hpLeft, killed } */
  DAMAGE: 'damage',
  /** 实体被击毁：{ entityId, point } */
  DESTROY: 'destroy',
  /** 实体重生：{ entityId } */
  SPAWN: 'spawn',
  /** 开始换弹：{ duration } */
  RELOAD_START: 'reloadStart',
  /** 换弹完成：{ magazineSize } */
  RELOAD_END: 'reloadEnd',
  /** 空仓扣扳机：{} */
  DRY_FIRE: 'dryFire',
  /** 开始闪避：{ dirX, dirZ } */
  DODGE: 'dodge',
  /** 玩家受伤：{ amount, fromX, fromZ }（本步没有敌人，但事件类型先留好） */
  HURT: 'hurt',
});

const EMPTY = Object.freeze([]);

export function createEventQueue() {
  /** @type {Array<object>} */
  let events = [];

  return {
    /**
     * 记录一个事件。
     * @param {string} type EVENT 里的常量
     * @param {object} [data] 事件数据；会被浅拷贝进事件对象
     */
    push(type, data) {
      const event = data ? { type, ...data } : { type };
      events.push(event);
      return event;
    },

    /**
     * 取走当前积攒的全部事件并清空。
     * 没有事件时返回同一个冻结的空数组，避免每帧分配。
     */
    drain() {
      if (events.length === 0) return EMPTY;
      const out = events;
      events = [];
      return out;
    },

    /** 当前积攒了多少事件（不清空；测试与调试用） */
    get length() {
      return events.length;
    },

    /** 丢弃全部事件（切换场景、重置时用） */
    clear() {
      events = [];
    },
  };
}
