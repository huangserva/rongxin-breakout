/**
 * 各区域的氛围参数（纯数据）。
 *
 * 表现层按玩家所在区域把这些参数平滑插值到渲染器、环境光、雾和主光上：
 *   A 装卸坞：冷白 + 钢蓝
 *   B 熔炼厅：暖橙
 *   C 核心井：暗青
 *
 * 通道（AB / BC）不单独定义，而是取两端区域的中间值。
 *
 * 颜色一律用线性空间的 [r, g, b]（0..1），方便直接插值。
 */

function hex(value) {
  const r = ((value >> 16) & 255) / 255;
  const g = ((value >> 8) & 255) / 255;
  const b = (value & 255) / 255;
  // sRGB → 线性
  const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return [toLinear(r), toLinear(g), toLinear(b)];
}

export const ZONE_TUNING = {
  A: {
    id: 'A',
    /** 用哪张 HDRI 做环境光照（assets.hdri 里的键） */
    env: 'empty_warehouse_01',
    /** 环境光色调：乘到 HDRI 上 */
    envTint: [0.86, 0.95, 1.0],
    envIntensity: 0.55,
    fogColor: hex(0x131c27),
    fogDensity: 0.014,
    bgTop: hex(0x22303f),
    bgBottom: hex(0x070a0f),
    keyColor: hex(0xdcebff),
    keyIntensity: 3.2,
    /** 主光方向（从目标指向光源），会归一化 */
    keyDir: [0.42, 1.0, 0.3],
    exposure: 1.0,
  },
  B: {
    id: 'B',
    env: 'industrial_workshop_foundry',
    envTint: [1.0, 0.7, 0.42],
    envIntensity: 0.42,
    fogColor: hex(0x24130a),
    fogDensity: 0.017,
    bgTop: hex(0x33190b),
    bgBottom: hex(0x0b0503),
    keyColor: hex(0xffb878),
    keyIntensity: 1.5,
    keyDir: [-0.3, 1.0, 0.38],
    exposure: 1.02,
  },
  C: {
    id: 'C',
    env: 'machine_shop_02',
    envTint: [0.42, 0.88, 1.0],
    envIntensity: 0.34,
    fogColor: hex(0x07191d),
    fogDensity: 0.019,
    bgTop: hex(0x0c2a31),
    bgBottom: hex(0x03090b),
    keyColor: hex(0x8fe8f0),
    keyIntensity: 1.0,
    keyDir: [0.22, 1.0, -0.32],
    exposure: 0.96,
  },
};

/** 通道取两端区域的平均 */
export const CORRIDOR_TUNING = {
  AB: mixTuning(ZONE_TUNING.A, ZONE_TUNING.B, 'AB'),
  BC: mixTuning(ZONE_TUNING.B, ZONE_TUNING.C, 'BC'),
};

function mixTuning(a, b, id) {
  const out = { id };
  for (const key of Object.keys(a)) {
    const va = a[key];
    const vb = b[key];
    if (Array.isArray(va)) out[key] = va.map((v, i) => (v + vb[i]) / 2);
    else if (typeof va === 'number') out[key] = (va + vb) / 2;
    else out[key] = va;
  }
  // 环境贴图取较近的一端（通道很窄，看不出差别），强度按平均
  out.env = a.env;
  return out;
}

/**
 * 逻辑层给的区域信息 → 氛围参数。
 * @param {{id: string, kind: string}} zone
 */
export function tuningFor(zone) {
  if (!zone) return ZONE_TUNING.A;
  if (zone.kind === 'corridor') return CORRIDOR_TUNING[zone.id] || ZONE_TUNING.A;
  return ZONE_TUNING[zone.id] || ZONE_TUNING.A;
}

/** 两组参数的线性插值（数组逐分量，数字直接插，其余取 from） */
export function lerpTuning(from, to, t, out = {}) {
  for (const key of Object.keys(from)) {
    const a = from[key];
    const b = to[key];
    if (Array.isArray(a)) {
      const o = out[key] || (out[key] = []);
      for (let i = 0; i < a.length; i++) o[i] = a[i] + (b[i] - a[i]) * t;
    } else if (typeof a === 'number') {
      out[key] = a + (b - a) * t;
    } else {
      out[key] = t < 0.5 ? a : b;
    }
  }
  return out;
}

/** 配色纪律：环境冷色钢蓝与深灰；友方 / 交互物青色；危险 / 敌方橙红 */
export const PALETTE = {
  /** 友方、玩家、状态灯（开） */
  cyan: 0x1fd0e0,
  /** 危险、警示、敌方 */
  orange: 0xff6a1a,
  /** 警示灯 / 闸门关闭 */
  red: 0xff3b2f,
  /** 引导线 */
  yellow: 0xf2c230,
  /** 环境钢蓝 */
  steel: 0x2a3a4d,
  /** 环境深灰 */
  dark: 0x1a2029,
};
