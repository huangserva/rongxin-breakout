/**
 * 流场寻路。
 *
 * 整张关卡栅格化成 0.5 米的网格，被盒子、圆柱、关闭的闸门占据的格子（按敌人半径膨胀）
 * 和熔池危险区都标成不可走。以玩家所在格为源做一次最短路（Dijkstra，8 邻接，斜向不许切角），
 * 得到每个格子到玩家的距离；敌人只要沿距离下降的方向走，就一定能绕开障碍走到玩家身边。
 *
 * 更新节奏：每 0.25 秒最多重算一次，而且只在玩家换了格子时才真的重算。
 *
 * 纯数据 + 纯函数：不碰任何浏览器对象，不引入随机源。所有缓冲区在创建时一次分配，
 * 之后每次重算都不产生垃圾。
 */

import { CONFIG } from './config.js';
import { isInsideMap } from './level.js';

const SQRT2 = Math.SQRT2;

/** 8 个邻接方向：前 4 个是正向，后 4 个是斜向 */
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DZ = [0, 0, 1, -1, 1, -1, 1, -1];

/** 敌人低于这个高度时，低于它的碰撞体挡不住它 */
const MIN_ENEMY_HEIGHT = 0.8;

export function createFlowField(level, { boundaryMargin = 0 } = {}) {
  const cell = CONFIG.flow.cell;
  const inflate = CONFIG.enemy.navInflate;
  const bounds = level.bounds;
  const cols = Math.ceil((bounds.maxX - bounds.minX) / cell);
  const rows = Math.ceil((bounds.maxZ - bounds.minZ) / cell);
  const count = cols * rows;

  /** 1 = 不可走 */
  const blocked = new Uint8Array(count);
  /** 到玩家的路程（米）；走不到为 Infinity */
  const dist = new Float32Array(count);

  // 二叉堆（按距离从小到大弹出）；懒删除，所以容量要留余量
  const heapCap = count * 4;
  const heapKey = new Float32Array(heapCap);
  const heapNode = new Int32Array(heapCap);
  let heapSize = 0;
  let poppedKey = 0;

  let sourceIndex = -1;
  let lastComputeTime = -Infinity;
  let recomputes = 0;

  function push(key, node) {
    if (heapSize >= heapCap) return;
    let i = heapSize++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heapKey[parent] <= key) break;
      heapKey[i] = heapKey[parent];
      heapNode[i] = heapNode[parent];
      i = parent;
    }
    heapKey[i] = key;
    heapNode[i] = node;
  }

  function pop() {
    const top = heapNode[0];
    poppedKey = heapKey[0];
    heapSize -= 1;
    if (heapSize > 0) {
      const key = heapKey[heapSize];
      const node = heapNode[heapSize];
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= heapSize) break;
        if (child + 1 < heapSize && heapKey[child + 1] < heapKey[child]) child += 1;
        if (heapKey[child] >= key) break;
        heapKey[i] = heapKey[child];
        heapNode[i] = heapNode[child];
        i = child;
      }
      heapKey[i] = key;
      heapNode[i] = node;
    }
    return top;
  }

  function cellX(x) {
    const ix = Math.floor((x - bounds.minX) / cell);
    return ix < 0 ? 0 : ix >= cols ? cols - 1 : ix;
  }

  function cellZ(z) {
    const iz = Math.floor((z - bounds.minZ) / cell);
    return iz < 0 ? 0 : iz >= rows ? rows - 1 : iz;
  }

  /**
   * 重新标出不可走的格子。闸门开关之后调用一次。
   * @param {Array} colliders 当前生效的碰撞体
   */
  function rebuild(colliders) {
    blocked.fill(0);
    // 还没算过距离场：全部标成「走不到」，不要留一堆假的 0
    dist.fill(Infinity);

    // 地图之外。注意这里不能用负的 margin 去「收缩」地图：isInsideMap 的 margin 是允许的误差，
    // 负值会把通道口那条墙厚带（区域与通道的交界）也算成地图外，通道就和区域断开了。
    // 贴近墙的格子由下面的碰撞体膨胀负责标成不可走。
    for (let iz = 0; iz < rows; iz++) {
      const cz = bounds.minZ + (iz + 0.5) * cell;
      for (let ix = 0; ix < cols; ix++) {
        const cx = bounds.minX + (ix + 0.5) * cell;
        if (!isInsideMap(level, cx, cz, boundaryMargin)) blocked[iz * cols + ix] = 1;
      }
    }

    // 碰撞体：只标它包围盒（外扩 inflate）覆盖到的格子
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (c.y0 >= MIN_ENEMY_HEIGHT || c.y1 <= 0.05) continue;
      let minX;
      let maxX;
      let minZ;
      let maxZ;
      if (c.type === 'box') {
        minX = c.minX;
        maxX = c.maxX;
        minZ = c.minZ;
        maxZ = c.maxZ;
      } else {
        minX = c.x - c.r;
        maxX = c.x + c.r;
        minZ = c.z - c.r;
        maxZ = c.z + c.r;
      }
      const ix0 = cellX(minX - inflate);
      const ix1 = cellX(maxX + inflate);
      const iz0 = cellZ(minZ - inflate);
      const iz1 = cellZ(maxZ + inflate);
      for (let iz = iz0; iz <= iz1; iz++) {
        const cz = bounds.minZ + (iz + 0.5) * cell;
        for (let ix = ix0; ix <= ix1; ix++) {
          const cx = bounds.minX + (ix + 0.5) * cell;
          let gap;
          if (c.type === 'box') {
            const dx = cx < minX ? minX - cx : cx > maxX ? cx - maxX : 0;
            const dz = cz < minZ ? minZ - cz : cz > maxZ ? cz - maxZ : 0;
            gap = Math.hypot(dx, dz);
          } else {
            gap = Math.hypot(cx - c.x, cz - c.z) - c.r;
          }
          if (gap < inflate) blocked[iz * cols + ix] = 1;
        }
      }
    }

    // 危险区（熔池）：对敌人视为不可走
    for (const hazard of level.hazards || []) {
      const ix0 = cellX(hazard.minX - inflate);
      const ix1 = cellX(hazard.maxX + inflate);
      const iz0 = cellZ(hazard.minZ - inflate);
      const iz1 = cellZ(hazard.maxZ + inflate);
      for (let iz = iz0; iz <= iz1; iz++) {
        for (let ix = ix0; ix <= ix1; ix++) blocked[iz * cols + ix] = 1;
      }
    }

    // 碰撞体变了：下次 update 强制重算
    sourceIndex = -1;
    lastComputeTime = -Infinity;
  }

  function compute(source) {
    dist.fill(Infinity);
    heapSize = 0;
    dist[source] = 0;
    push(0, source);
    while (heapSize > 0) {
      const node = pop();
      const d = poppedKey;
      if (d > dist[node]) continue;
      const ix = node % cols;
      const iz = (node - ix) / cols;
      for (let k = 0; k < 8; k++) {
        const nx = ix + DX[k];
        const nz = iz + DZ[k];
        if (nx < 0 || nz < 0 || nx >= cols || nz >= rows) continue;
        const ni = nz * cols + nx;
        if (blocked[ni]) continue;
        let step = cell;
        if (k >= 4) {
          // 斜向：两个正交邻格都得能走，否则会切着墙角穿过去
          if (blocked[iz * cols + nx] || blocked[nz * cols + ix]) continue;
          step = cell * SQRT2;
        }
        const nd = d + step;
        if (nd < dist[ni]) {
          dist[ni] = nd;
          push(nd, ni);
        }
      }
    }
  }

  /**
   * 以玩家位置为源更新距离场。
   * @param {number} px 玩家 x
   * @param {number} pz 玩家 z
   * @param {number} time 当前模拟时间（秒）
   * @returns {boolean} 这一步是否真的重算了
   */
  function update(px, pz, time) {
    const index = cellZ(pz) * cols + cellX(px);
    if (index === sourceIndex) return false;
    if (time - lastComputeTime < CONFIG.flow.updateInterval - 1e-9) return false;
    sourceIndex = index;
    lastComputeTime = time;
    recomputes += 1;
    compute(index);
    return true;
  }

  /**
   * 取某一点的前进方向（沿距离下降最快的方向）。
   *
   * 方向是 8 个邻格「下降量 × 单位方向」的加权和，比「指向最低邻格中心」更平滑，
   * 走出来的路线不会贴着 45 度网格折线。
   *
   * @param {number} x
   * @param {number} z
   * @param {object} out 写入 { x, z, dist, reachable }
   * @returns {object} out
   */
  function sample(x, z, out) {
    const ix = cellX(x);
    const iz = cellZ(z);
    const self = iz * cols + ix;
    const here = dist[self];
    let sumX = 0;
    let sumZ = 0;
    let bestIndex = -1;
    let bestDist = here;

    for (let k = 0; k < 8; k++) {
      const nx = ix + DX[k];
      const nz = iz + DZ[k];
      if (nx < 0 || nz < 0 || nx >= cols || nz >= rows) continue;
      const ni = nz * cols + nx;
      const nd = dist[ni];
      if (nd === Infinity) continue;
      // 玩家所在的格子即使贴着墙（被膨胀标成不可走）也是合法的目标
      if (blocked[ni] && ni !== sourceIndex) continue;
      if (k >= 4) {
        const sideA = iz * cols + nx;
        const sideB = nz * cols + ix;
        if ((blocked[sideA] && sideA !== sourceIndex) || (blocked[sideB] && sideB !== sourceIndex)) {
          continue;
        }
      }
      if (nd >= here) continue;
      const inv = k >= 4 ? Math.SQRT1_2 : 1;
      // 自己这一格走不到（被挤到了膨胀带里），邻格却走得到：只认方向，权重都给 1。
      // 不能用 here - nd：Infinity - 有限值会让加权和变成 ±Infinity，再相除就是 NaN，
      // 敌人的移动方向一旦变成 NaN 就再也恢复不了。
      const drop = here === Infinity ? 1 : here - nd;
      sumX += DX[k] * inv * drop;
      sumZ += DZ[k] * inv * drop;
      if (nd < bestDist) {
        bestDist = nd;
        bestIndex = ni;
      }
    }

    out.dist = here;
    if (bestIndex < 0) {
      out.x = 0;
      out.z = 0;
      out.reachable = false;
      return out;
    }

    const len = Math.hypot(sumX, sumZ);
    if (len > 1e-6 && Number.isFinite(len)) {
      out.x = sumX / len;
      out.z = sumZ / len;
    } else {
      // 邻格都比这里远但加权和抵消了（极少见）：退化成指向最低邻格的中心
      const bx = bounds.minX + ((bestIndex % cols) + 0.5) * cell;
      const bz = bounds.minZ + (Math.floor(bestIndex / cols) + 0.5) * cell;
      const l = Math.hypot(bx - x, bz - z) || 1;
      out.x = (bx - x) / l;
      out.z = (bz - z) / l;
    }
    out.reachable = true;
    return out;
  }

  /** 某点到玩家的路程（米）；走不到返回 Infinity */
  function distanceAt(x, z) {
    return dist[cellZ(z) * cols + cellX(x)];
  }

  /** 某个格子是否被标成不可走 */
  function isBlocked(x, z) {
    return blocked[cellZ(z) * cols + cellX(x)] === 1;
  }

  return {
    rebuild,
    update,
    sample,
    distanceAt,
    isBlocked,
    /** 栅格尺寸（调试与测试用） */
    grid: { cols, rows, cell, count },
    /** 距离场与阻挡格的只读视图（测试用） */
    get dist() {
      return dist;
    },
    get blocked() {
      return blocked;
    },
    /** 累计重算次数 */
    get recomputes() {
      return recomputes;
    },
  };
}
