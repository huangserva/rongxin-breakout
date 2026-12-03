/**
 * 逻辑层专用的可设种子随机数发生器（mulberry32）。
 *
 * 逻辑层禁止使用运行时的非确定性随机源（随机数一律从这里取）：同一个种子 + 同一串输入必须得到完全相同的结果，
 * 测试才能复现、存档才能回放。
 *
 * 只依赖 32 位整数运算，跨平台结果一致。
 */

const UINT32 = 4294967296;

/**
 * @param {number} [seed] 任意整数；会被折叠成 32 位无符号整数
 */
export function createRng(seed = 1) {
  let state = normalizeSeed(seed);

  /** @returns {number} [0, 1) 均匀分布 */
  function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / UINT32;
  }

  /** @returns {number} [min, max) 均匀分布 */
  function range(min, max) {
    return min + (max - min) * next();
  }

  /** @returns {number} [min, max] 闭区间整数 */
  function int(min, max) {
    return min + Math.floor(next() * (max - min + 1));
  }

  /** @returns {boolean} 以概率 p 返回 true */
  function chance(p) {
    return next() < p;
  }

  /** @returns {*} 数组里的随机一项（空数组返回 undefined） */
  function pick(list) {
    if (!list || list.length === 0) return undefined;
    return list[int(0, list.length - 1)];
  }

  return {
    next,
    range,
    int,
    chance,
    pick,
    /** 当前内部状态，可用于存盘与比对确定性 */
    get state() {
      return state;
    },
    set state(value) {
      state = normalizeSeed(value);
    },
  };
}

/** 把任意数值折叠成 32 位无符号整数种子 */
export function normalizeSeed(seed) {
  const n = Number(seed);
  if (!Number.isFinite(n)) return 1;
  return n >>> 0;
}
