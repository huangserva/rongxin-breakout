/**
 * 碰撞：竖直圆柱（玩家、相机）对轴对齐盒子 / 竖直圆柱。
 *
 * 地面是平面、玩家不会跳，所以玩家碰撞是纯 2D（俯视）问题：
 *   - 玩家 = 半径 r 的圆，只看碰撞体的 x/z 轮廓；
 *   - 碰撞体在高度方向上与玩家 [0, height] 有重叠才算数（矮墙照样挡人）。
 *
 * 解法是「推出 + 沿墙滑动」：
 *   把圆心沿接触法线推回到刚好相切的位置。因为只去掉法向分量、保留切向分量，
 *   贴着墙走会自然地沿墙滑行；墙角由多轮迭代收敛，不会卡死也不会来回抖。
 */

const EPS = 1e-9;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/** 玩家（圆）与碰撞体在高度方向上是否有重叠 */
function overlapsHeight(c, height) {
  return c.y0 < height && c.y1 > 0;
}

/**
 * 把圆推出一个盒子。恰好相切（距离 == r）不算碰撞，
 * 这样贴墙滑行时不会每帧都被推一下，也就没有抖动。
 * @returns {boolean} 是否发生了推出
 */
function pushOutBox(pos, r, c) {
  const qx = clamp(pos.x, c.minX, c.maxX);
  const qz = clamp(pos.z, c.minZ, c.maxZ);
  const dx = pos.x - qx;
  const dz = pos.z - qz;
  const d2 = dx * dx + dz * dz;
  if (d2 >= r * r) return false;

  if (d2 > EPS) {
    const d = Math.sqrt(d2);
    const push = r - d;
    pos.x += (dx / d) * push;
    pos.z += (dz / d) * push;
    return true;
  }

  // 圆心已经落在盒子里（极端情况）：沿穿透最浅的轴整段推出去
  const toMinX = pos.x - c.minX;
  const toMaxX = c.maxX - pos.x;
  const toMinZ = pos.z - c.minZ;
  const toMaxZ = c.maxZ - pos.z;
  const m = Math.min(toMinX, toMaxX, toMinZ, toMaxZ);
  if (m === toMinX) pos.x = c.minX - r;
  else if (m === toMaxX) pos.x = c.maxX + r;
  else if (m === toMinZ) pos.z = c.minZ - r;
  else pos.z = c.maxZ + r;
  return true;
}

/** 把圆推出一个竖直圆柱 */
function pushOutCyl(pos, r, c) {
  const dx = pos.x - c.x;
  const dz = pos.z - c.z;
  const rr = r + c.r;
  const d2 = dx * dx + dz * dz;
  if (d2 >= rr * rr) return false;

  if (d2 > EPS) {
    const d = Math.sqrt(d2);
    const push = rr - d;
    pos.x += (dx / d) * push;
    pos.z += (dz / d) * push;
  } else {
    // 圆心与圆柱轴重合：随便挑个方向推出去
    pos.x += rr;
  }
  return true;
}

/**
 * 就地修正一个圆的位置，使它不与任何碰撞体相交。
 * @param {{x: number, z: number}} pos 会被原地修改
 * @param {number} r 圆半径
 * @param {number} height 圆柱高度（玩家身高）
 * @param {Array} colliders
 * @param {number} iterations 最多迭代几轮
 * @returns {number} 推出的总次数（0 表示没有碰到任何东西）
 */
export function resolveCircle(pos, r, height, colliders, iterations = 4) {
  let hits = 0;
  for (let iter = 0; iter < iterations; iter++) {
    let moved = false;
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (!overlapsHeight(c, height)) continue;
      const pushed =
        c.type === 'box' ? pushOutBox(pos, r, c) : pushOutCyl(pos, r, c);
      if (pushed) {
        moved = true;
        hits++;
      }
    }
    if (!moved) break;
  }
  return hits;
}

/**
 * 带碰撞的位移：把位移切成若干小步，每步「移动 + 推出」。
 * 子步位移小于玩家半径，所以不可能一步跨过薄墙。
 * @returns {boolean} 途中是否碰到过东西
 */
export function moveCircle(pos, r, height, colliders, moveX, moveZ, options) {
  const { moveSubstep, collisionIterations } = options;
  const dist = Math.hypot(moveX, moveZ);
  if (dist <= 0) {
    return resolveCircle(pos, r, height, colliders, collisionIterations) > 0;
  }
  const steps = Math.max(1, Math.ceil(dist / moveSubstep));
  const sx = moveX / steps;
  const sz = moveZ / steps;
  let hit = false;
  for (let i = 0; i < steps; i++) {
    pos.x += sx;
    pos.z += sz;
    if (resolveCircle(pos, r, height, colliders, collisionIterations) > 0) {
      hit = true;
    }
  }
  return hit;
}

/**
 * 圆是否与任何碰撞体相交（严格相交，恰好相切不算）。
 * 用于测试与出生点校验。
 */
export function circleHitsAny(x, z, r, height, colliders) {
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (!overlapsHeight(c, height)) continue;
    if (c.type === 'box') {
      const dx = x - clamp(x, c.minX, c.maxX);
      const dz = z - clamp(z, c.minZ, c.maxZ);
      if (dx * dx + dz * dz < r * r - EPS) return true;
    } else {
      const dx = x - c.x;
      const dz = z - c.z;
      const rr = r + c.r;
      if (dx * dx + dz * dz < rr * rr - EPS) return true;
    }
  }
  return false;
}

/**
 * 两个碰撞体之间的净空（俯视 2D）。负数表示重叠，0 表示贴合。
 * 用于校验「通道至少 3 米宽」。
 */
export function colliderGap(a, b) {
  const gapBoxBox = (p, q) => {
    const dx = Math.max(0, p.minX - q.maxX, q.minX - p.maxX);
    const dz = Math.max(0, p.minZ - q.maxZ, q.minZ - p.maxZ);
    return Math.hypot(dx, dz);
  };
  const gapBoxCyl = (p, q) => {
    const dx = q.x - clamp(q.x, p.minX, p.maxX);
    const dz = q.z - clamp(q.z, p.minZ, p.maxZ);
    return Math.hypot(dx, dz) - q.r;
  };
  if (a.type === 'box' && b.type === 'box') return gapBoxBox(a, b);
  if (a.type === 'box' && b.type === 'cyl') return gapBoxCyl(a, b);
  if (a.type === 'cyl' && b.type === 'box') return gapBoxCyl(b, a);
  return Math.hypot(a.x - b.x, a.z - b.z) - a.r - b.r;
}

/**
 * 射线与「膨胀 pad 之后的碰撞体」求最近交点，相机防穿墙用。
 *
 * @param {{x:number,y:number,z:number}} origin
 * @param {{x:number,y:number,z:number}} dir 单位向量
 * @param {Array} colliders
 * @param {number} pad 膨胀半径（相机碰撞半径）
 * @param {{infiniteWalls?: boolean}} [options] infiniteWalls：把墙体当作无限高，
 *        这样相机永远不会越过墙顶看到墙外。
 * @returns {number} 命中参数 t（起点为 0）；没命中返回 Infinity
 */
export function raycast(origin, dir, colliders, pad, options = {}) {
  const infiniteWalls = options.infiniteWalls === true;
  let best = Infinity;

  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const t =
      c.type === 'box'
        ? rayBox(origin, dir, c, pad, infiniteWalls && c.kind === 'wall')
        : rayCyl(origin, dir, c, pad, infiniteWalls && c.kind === 'wall');
    if (t < best) best = t;
  }
  return best;
}

function rayBox(o, d, c, pad, infiniteHeight) {
  let t0 = 0;
  let t1 = Infinity;

  const minX = c.minX - pad;
  const maxX = c.maxX + pad;
  if (Math.abs(d.x) < EPS) {
    if (o.x < minX || o.x > maxX) return Infinity;
  } else {
    let a = (minX - o.x) / d.x;
    let b = (maxX - o.x) / d.x;
    if (a > b) {
      const s = a;
      a = b;
      b = s;
    }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return Infinity;
  }

  const minZ = c.minZ - pad;
  const maxZ = c.maxZ + pad;
  if (Math.abs(d.z) < EPS) {
    if (o.z < minZ || o.z > maxZ) return Infinity;
  } else {
    let a = (minZ - o.z) / d.z;
    let b = (maxZ - o.z) / d.z;
    if (a > b) {
      const s = a;
      a = b;
      b = s;
    }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return Infinity;
  }

  if (!infiniteHeight) {
    const minY = c.y0 - pad;
    const maxY = c.y1 + pad;
    if (Math.abs(d.y) < EPS) {
      if (o.y < minY || o.y > maxY) return Infinity;
    } else {
      let a = (minY - o.y) / d.y;
      let b = (maxY - o.y) / d.y;
      if (a > b) {
        const s = a;
        a = b;
        b = s;
      }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) return Infinity;
    }
  }

  return t0;
}

function rayCyl(o, d, c, pad, infiniteHeight) {
  const rr = c.r + pad;
  const fx = o.x - c.x;
  const fz = o.z - c.z;
  const a = d.x * d.x + d.z * d.z;
  let t0 = 0;
  let t1 = Infinity;

  if (a < EPS) {
    // 射线几乎竖直：只要轴线落在圆内就贯穿整根圆柱
    if (fx * fx + fz * fz > rr * rr) return Infinity;
  } else {
    const b = 2 * (fx * d.x + fz * d.z);
    const cc = fx * fx + fz * fz - rr * rr;
    const disc = b * b - 4 * a * cc;
    if (disc < 0) return Infinity;
    const sq = Math.sqrt(disc);
    t0 = (-b - sq) / (2 * a);
    t1 = (-b + sq) / (2 * a);
  }

  if (!infiniteHeight) {
    const minY = c.y0 - pad;
    const maxY = c.y1 + pad;
    if (Math.abs(d.y) < EPS) {
      if (o.y < minY || o.y > maxY) return Infinity;
    } else {
      let u = (minY - o.y) / d.y;
      let v = (maxY - o.y) / d.y;
      if (u > v) {
        const s = u;
        u = v;
        v = s;
      }
      if (u > t0) t0 = u;
      if (v < t1) t1 = v;
    }
  }

  if (t0 > t1 || t1 < 0) return Infinity;
  return t0 > 0 ? t0 : 0;
}
