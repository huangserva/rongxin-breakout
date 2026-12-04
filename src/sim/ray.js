/**
 * 射线检测（带命中点与法线）。
 *
 * 现有的 collision.js#raycast 只回答「多远」，相机防穿墙够用；子弹需要知道
 * 「打在哪里、朝哪个方向弹开」，所以这里另写一套，额外支持地面与可受伤实体。
 *
 * 命中的东西有三种：
 *   - 世界碰撞体（墙、掩体、圆柱、矮墙、闸门）→ surface: 'world'
 *   - 地面 y = 0                                  → surface: 'ground'
 *   - 可受伤实体（竖直圆柱）                      → surface: 'entity'
 *
 * 纯数学：不碰任何浏览器对象，结果只取决于传入的参数。
 */

const EPS = 1e-9;

/** 复用的临时结果，避免在多碰撞体比较时反复分配 */
const _best = {
  t: Infinity,
  nx: 0,
  ny: 0,
  nz: 0,
  surface: '',
  collider: null,
  entity: null,
};
const _cur = { t: Infinity, nx: 0, ny: 0, nz: 0 };

function resetBest() {
  _best.t = Infinity;
  _best.nx = 0;
  _best.ny = 0;
  _best.nz = 0;
  _best.surface = '';
  _best.collider = null;
  _best.entity = null;
}

/**
 * 射线与轴对齐盒子。起点在盒子里时返回 t = 0、法线取射线反方向。
 * @returns {boolean} 是否命中，结果写进 out
 */
function rayBox(o, d, c, out) {
  let t0 = 0;
  let t1 = Infinity;
  let axis = -1;
  let sign = 0;

  // X
  if (Math.abs(d.x) < EPS) {
    if (o.x < c.minX || o.x > c.maxX) return false;
  } else {
    let a = (c.minX - o.x) / d.x;
    let b = (c.maxX - o.x) / d.x;
    let s = -1;
    if (a > b) {
      const tmp = a;
      a = b;
      b = tmp;
      s = 1;
    }
    if (a > t0) {
      t0 = a;
      axis = 0;
      sign = s;
    }
    if (b < t1) t1 = b;
    if (t0 > t1) return false;
  }

  // Z
  if (Math.abs(d.z) < EPS) {
    if (o.z < c.minZ || o.z > c.maxZ) return false;
  } else {
    let a = (c.minZ - o.z) / d.z;
    let b = (c.maxZ - o.z) / d.z;
    let s = -1;
    if (a > b) {
      const tmp = a;
      a = b;
      b = tmp;
      s = 1;
    }
    if (a > t0) {
      t0 = a;
      axis = 2;
      sign = s;
    }
    if (b < t1) t1 = b;
    if (t0 > t1) return false;
  }

  // Y
  if (Math.abs(d.y) < EPS) {
    if (o.y < c.y0 || o.y > c.y1) return false;
  } else {
    let a = (c.y0 - o.y) / d.y;
    let b = (c.y1 - o.y) / d.y;
    let s = -1;
    if (a > b) {
      const tmp = a;
      a = b;
      b = tmp;
      s = 1;
    }
    if (a > t0) {
      t0 = a;
      axis = 1;
      sign = s;
    }
    if (b < t1) t1 = b;
    if (t0 > t1) return false;
  }

  out.t = t0;
  if (axis === 0) {
    out.nx = sign;
    out.ny = 0;
    out.nz = 0;
  } else if (axis === 1) {
    out.nx = 0;
    out.ny = sign;
    out.nz = 0;
  } else if (axis === 2) {
    out.nx = 0;
    out.ny = 0;
    out.nz = sign;
  } else {
    // 起点就在盒子里：法线取射线反方向
    out.nx = -d.x;
    out.ny = -d.y;
    out.nz = -d.z;
  }
  return true;
}

/**
 * 射线与竖直圆柱（世界圆柱与实体共用）。y 范围 [y0, y1]。
 * @returns {boolean} 是否命中，结果写进 out
 */
export function rayCylinder(o, d, cx, cz, r, y0, y1, out) {
  const fx = o.x - cx;
  const fz = o.z - cz;
  const a = d.x * d.x + d.z * d.z;

  let t0 = 0;
  let t1 = Infinity;
  let side = false;

  if (a < EPS) {
    // 几乎竖直的射线：只要轴线落在圆内就贯穿整根圆柱
    if (fx * fx + fz * fz > r * r) return false;
    side = true;
  } else {
    const b = 2 * (fx * d.x + fz * d.z);
    const c = fx * fx + fz * fz - r * r;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return false;
    const sq = Math.sqrt(disc);
    const ta = (-b - sq) / (2 * a);
    const tb = (-b + sq) / (2 * a);
    if (tb < 0) return false;
    t0 = ta > 0 ? ta : 0;
    t1 = tb;
    side = ta > 0;
  }

  let cap = 0;
  if (Math.abs(d.y) < EPS) {
    if (o.y < y0 || o.y > y1) return false;
  } else {
    let u = (y0 - o.y) / d.y;
    let v = (y1 - o.y) / d.y;
    let s = -1;
    if (u > v) {
      const tmp = u;
      u = v;
      v = tmp;
      s = 1;
    }
    if (u > t0) {
      t0 = u;
      cap = s;
      side = false;
    }
    if (v < t1) t1 = v;
  }

  if (t0 > t1) return false;

  out.t = t0;
  if (side) {
    const hx = o.x + d.x * t0 - cx;
    const hz = o.z + d.z * t0 - cz;
    const len = Math.hypot(hx, hz);
    if (len > EPS) {
      out.nx = hx / len;
      out.ny = 0;
      out.nz = hz / len;
    } else {
      out.nx = -d.x;
      out.ny = 0;
      out.nz = -d.z;
    }
  } else if (cap !== 0) {
    out.nx = 0;
    out.ny = cap;
    out.nz = 0;
  } else {
    // 起点就在圆柱里
    out.nx = -d.x;
    out.ny = -d.y;
    out.nz = -d.z;
  }
  return true;
}

/**
 * 射线与球。起点在球里时返回 t = 0。
 * @returns {boolean} 是否命中，结果写进 out
 */
export function raySphere(o, d, cx, cy, cz, r, out) {
  const fx = o.x - cx;
  const fy = o.y - cy;
  const fz = o.z - cz;
  const b = fx * d.x + fy * d.y + fz * d.z;
  const c = fx * fx + fy * fy + fz * fz - r * r;
  if (c <= 0) {
    // 起点就在球里
    out.t = 0;
    out.nx = -d.x;
    out.ny = -d.y;
    out.nz = -d.z;
    return true;
  }
  const disc = b * b - c;
  if (disc < 0) return false;
  const t = -b - Math.sqrt(disc);
  if (t < 0) return false;
  out.t = t;
  out.nx = (fx + d.x * t) / r;
  out.ny = (fy + d.y * t) / r;
  out.nz = (fz + d.z * t) / r;
  return true;
}

/**
 * 打一条射线，返回最近的命中。
 *
 * @param {{x:number,y:number,z:number}} origin 起点
 * @param {{x:number,y:number,z:number}} dir 单位方向
 * @param {Array} colliders 世界碰撞体
 * @param {Array} entities 可受伤实体（只测还活着的）
 * @param {number} maxDist 射程上限
 * @param {object} [out] 结果写入这里；不传则新建
 * @returns {null | {t:number, point:{x,y,z}, normal:{x,y,z}, surface:string, collider:object|null, entity:object|null}}
 */
export function castRay(origin, dir, colliders, entities, maxDist, out) {
  resetBest();

  // 地面
  if (dir.y < -EPS) {
    const t = -origin.y / dir.y;
    if (t >= 0 && t <= maxDist) {
      _best.t = t;
      _best.nx = 0;
      _best.ny = 1;
      _best.nz = 0;
      _best.surface = 'ground';
    }
  }

  // 世界碰撞体
  if (colliders) {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const hit =
        c.type === 'box'
          ? rayBox(origin, dir, c, _cur)
          : rayCylinder(origin, dir, c.x, c.z, c.r, c.y0, c.y1, _cur);
      if (hit && _cur.t < _best.t && _cur.t <= maxDist) {
        _best.t = _cur.t;
        _best.nx = _cur.nx;
        _best.ny = _cur.ny;
        _best.nz = _cur.nz;
        _best.surface = 'world';
        _best.collider = c;
        _best.entity = null;
      }
    }
  }

  // 可受伤实体
  if (entities) {
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e.alive) continue;
      let hit = rayCylinder(origin, dir, e.x, e.z, e.radius, e.y, e.y + e.height, _cur);
      if (hit && _cur.t < _best.t && _cur.t <= maxDist) {
        _best.t = _cur.t;
        _best.nx = _cur.nx;
        _best.ny = _cur.ny;
        _best.nz = _cur.nz;
        _best.surface = 'entity';
        _best.collider = null;
        _best.entity = e;
      }
      // 额外的命中体（Boss 的钻头伸出机身的那一截）：球，取最近的
      const spheres = e.hitSpheres;
      if (spheres) {
        for (let k = 0; k < spheres.length; k++) {
          const s = spheres[k];
          hit = raySphere(origin, dir, s.x, s.y, s.z, s.r, _cur);
          if (hit && _cur.t < _best.t && _cur.t <= maxDist) {
            _best.t = _cur.t;
            _best.nx = _cur.nx;
            _best.ny = _cur.ny;
            _best.nz = _cur.nz;
            _best.surface = 'entity';
            _best.collider = null;
            _best.entity = e;
          }
        }
      }
    }
  }

  if (_best.t === Infinity) return null;

  const result = out || {
    t: 0,
    point: { x: 0, y: 0, z: 0 },
    normal: { x: 0, y: 0, z: 0 },
    surface: '',
    collider: null,
    entity: null,
  };
  result.t = _best.t;
  result.point.x = origin.x + dir.x * _best.t;
  result.point.y = origin.y + dir.y * _best.t;
  result.point.z = origin.z + dir.z * _best.t;
  result.normal.x = _best.nx;
  result.normal.y = _best.ny;
  result.normal.z = _best.nz;
  result.surface = _best.surface;
  result.collider = _best.collider;
  result.entity = _best.entity;
  return result;
}

/**
 * 视线检测：两点之间有没有被关卡碰撞体挡住。
 *
 * 敌人（炮手开火前要看得见玩家、滚雷爆炸要受墙体遮挡）和后面的 Boss 共用这一个函数。
 * 只测世界碰撞体，不测地面、不测实体。目标点本身不算遮挡（射线在到达目标前一点点截止）。
 *
 * @param {number} ax 起点 x
 * @param {number} ay 起点 y
 * @param {number} az 起点 z
 * @param {number} bx 终点 x
 * @param {number} by 终点 y
 * @param {number} bz 终点 z
 * @param {Array} colliders 当前生效的碰撞体
 * @returns {boolean} 看得见为 true
 */
export function hasLineOfSight(ax, ay, az, bx, by, bz, colliders) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return true;
  _losDir.x = dx / len;
  _losDir.y = dy / len;
  _losDir.z = dz / len;
  _losOrigin.x = ax;
  _losOrigin.y = ay;
  _losOrigin.z = az;
  return castRay(_losOrigin, _losDir, colliders, null, len - 1e-3, _losHit) === null;
}

const _losOrigin = { x: 0, y: 0, z: 0 };
const _losDir = { x: 0, y: 0, z: 0 };
const _losHit = {
  t: 0,
  point: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 0 },
  surface: '',
  collider: null,
  entity: null,
};
