/**
 * 波次表：用数据描述每一波刷什么。
 *
 * 导演（director.js）只读这份表，不写死任何一波的敌人数量。
 * 键是敌人种类（与 CONFIG.enemies 里的 id 一致），值是这一波里这种敌人的数量。
 *
 * 区域推进顺序固定为 A → B → C；C 区本步没有波次（只有一个占位靶，Boss 在下一步加入）。
 *
 * 纯数据：不碰任何浏览器对象。
 */

function deepFreeze(obj) {
  for (const key of Object.keys(obj)) {
    const value = obj[key];
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      deepFreeze(value);
    }
  }
  return Object.freeze(obj);
}

/** 区域推进顺序 */
export const ZONE_ORDER = Object.freeze(['A', 'B', 'C']);

export const WAVES = deepFreeze({
  /** A 区 · 装卸坞：3 波 */
  A: [
    { drone: 8 },
    { drone: 10, gunner: 3 },
    { drone: 10, gunner: 4, roller: 5 },
  ],
  /** B 区 · 熔炼厅：3 波，盾卫从第 2 波开始出现 */
  B: [
    { drone: 10, roller: 6, gunner: 3 },
    { guard: 1, drone: 12, gunner: 4 },
    { guard: 2, gunner: 5, roller: 8, drone: 10 },
  ],
  /** C 区 · 核心井：本步没有波次（占位靶） */
  C: [],
});

/** 某个区域一共有几波 */
export function waveCount(zone) {
  const list = WAVES[zone];
  return list ? list.length : 0;
}

/**
 * 某个区域第 index 波（0 起）的配置；没有这一波返回 null。
 * @returns {null | Record<string, number>}
 */
export function waveSpec(zone, index) {
  const list = WAVES[zone];
  if (!list || index < 0 || index >= list.length) return null;
  return list[index];
}

/** 某一波的敌人总数 */
export function waveTotal(zone, index) {
  const spec = waveSpec(zone, index);
  if (!spec) return 0;
  let n = 0;
  for (const kind of Object.keys(spec)) n += spec[kind];
  return n;
}

/**
 * 某一波按「种类 → 数量」展开成的列表（顺序固定：按种类名的字母序）。
 * 导演会再用种子随机数打乱这个列表，所以同一个种子每次的出场顺序都一样。
 * @returns {string[]}
 */
export function waveRoster(zone, index) {
  const spec = waveSpec(zone, index);
  if (!spec) return [];
  const list = [];
  for (const kind of Object.keys(spec).sort()) {
    for (let i = 0; i < spec[kind]; i++) list.push(kind);
  }
  return list;
}
