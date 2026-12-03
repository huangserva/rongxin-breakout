/**
 * 局内升级：三选一。
 *
 * 12 个升级，每个最多叠 3 层（双联雷仓只能选 1 次）。
 * 导演在「一个区域的波次全部清空」时调用 rollOffer()，从未满级的升级里用种子随机数抽 3 个；
 * 玩家选定之后调用 applyUpgrade() 把层数 +1，再由 computeMods() 换算成逻辑层各处要用的修正系数。
 *
 * 数值约定：
 *   - 升级默认零加成：computeMods(全 0 层) 的每一项都必须等于「没有升级」时的值，
 *     这样之前步骤里写死默认数值的测试不会被影响。
 *   - 每层的加成是线性叠加的（3 层过载弹芯 = 伤害 +45%，不是 1.15³）。
 *   - 「向下取整 / 钳制」都写在 computeMods 里，各处逻辑只读结果，不再自己判断。
 *
 * 纯数据 + 纯函数：不碰任何浏览器对象，随机数只从逻辑层的 rng 取。
 */

import { CONFIG } from './config.js';

/** 每层的效果数值（集中在这里，改数值只改这一处） */
export const UPGRADE_TUNING = Object.freeze({
  /** 过载弹芯：每层全武器伤害 +15% */
  overchargeDamage: 0.15,
  /** 高速供弹：每层射速 +12% */
  rapidFeedRate: 0.12,
  /** 扩容弹匣：每层弹匣 +30%（向上取整） */
  magExpand: 0.3,
  /** 快速装填：每层换弹时间 -20%；下限是原来的 40% */
  quickReload: 0.2,
  quickReloadFloor: 0.4,
  /** 液压关节：每层移动速度 +8% */
  hydraulicSpeed: 0.08,
  /** 矢量喷口：每层闪避冷却 -25%；下限是原来的 25% */
  vectorNozzle: 0.25,
  vectorNozzleFloor: 0.25,
  /** 强化护盾：每层护盾上限 +25 */
  reinforcedShield: 25,
  /** 应急回路：每层护盾开始回复的等待时间 -1 秒；下限 1 秒 */
  emergencyCircuit: 1,
  emergencyCircuitFloor: 1,
  /** 回收协议：每层每次击杀回复 3 点护盾 */
  recycleShield: 3,
  /** 弱点扫描：每层 +15% 暴击率，暴击伤害 ×2 */
  weakpointChance: 0.15,
  weakpointMultiplier: 2,
  /** 双联雷仓：脉冲雷充能数 +1（只能选 1 次） */
  dualBayCharges: 1,
  /** 爆裂弹头：霰弹 / 轨道炮击杀时的小爆炸，半径 2.5 米，每层伤害 30 */
  warheadRadius: 2.5,
  warheadDamage: 30,
});

const T = UPGRADE_TUNING;

/**
 * 12 个升级。desc 是升级卡片上的一句说明（玩家看得懂，不带内部术语）。
 * maxLevel：最多能叠几层。
 */
export const UPGRADES = Object.freeze([
  { id: 'overcharge', name: '过载弹芯', desc: '全武器伤害 +15%', maxLevel: 3 },
  { id: 'rapidFeed', name: '高速供弹', desc: '射速 +12%', maxLevel: 3 },
  { id: 'magExpand', name: '扩容弹匣', desc: '弹匣 +30%（向上取整）', maxLevel: 3 },
  { id: 'quickReload', name: '快速装填', desc: '换弹时间 -20%', maxLevel: 3 },
  { id: 'hydraulic', name: '液压关节', desc: '移动速度 +8%', maxLevel: 3 },
  { id: 'vectorNozzle', name: '矢量喷口', desc: '闪避冷却 -25%', maxLevel: 3 },
  { id: 'reinforcedShield', name: '强化护盾', desc: '护盾上限 +25', maxLevel: 3 },
  { id: 'emergencyCircuit', name: '应急回路', desc: '护盾开始回复的等待时间 -1 秒', maxLevel: 3 },
  { id: 'recycle', name: '回收协议', desc: '每次击杀回复 3 点护盾', maxLevel: 3 },
  { id: 'weakpoint', name: '弱点扫描', desc: '15% 概率造成 2 倍伤害（每层 +15%）', maxLevel: 3 },
  { id: 'dualBay', name: '双联雷仓', desc: '脉冲雷充能数 +1（只能选 1 次）', maxLevel: 1 },
  {
    id: 'burstWarhead',
    name: '爆裂弹头',
    desc: '霰弹和轨道炮击杀的敌人产生半径 2.5 米、伤害 30 的小爆炸（每层 +30）',
    maxLevel: 3,
  },
]);

/** 按 id 取升级定义（未知 id 返回 null） */
export function getUpgrade(id) {
  for (let i = 0; i < UPGRADES.length; i++) {
    if (UPGRADES[i].id === id) return UPGRADES[i];
  }
  return null;
}

/** 新开一局时的层数表：全部 0 层 */
export function createUpgradeLevels() {
  const levels = {};
  for (const u of UPGRADES) levels[u.id] = 0;
  return levels;
}

/** 某个升级当前的层数 */
export function levelOf(levels, id) {
  return levels[id] || 0;
}

/** 某个升级还能不能再选 */
export function canUpgrade(levels, id) {
  const def = getUpgrade(id);
  return def !== null && levelOf(levels, id) < def.maxLevel;
}

/**
 * 把某个升级升一层。
 * @returns {number} 升完之后的层数；不能升（未知 / 已满级）返回 0
 */
export function applyUpgrade(levels, id) {
  if (!canUpgrade(levels, id)) return 0;
  levels[id] = levelOf(levels, id) + 1;
  return levels[id];
}

/**
 * 从未满级的升级里用种子随机数抽 count 个（不放回）。
 * 候选不足 count 个时返回全部候选；一个都没有时返回空数组。
 *
 * @param {Record<string, number>} levels
 * @param {object} rng 逻辑层随机数发生器
 * @param {number} [count]
 * @returns {string[]} 升级 id
 */
export function rollOffer(levels, rng, count = 3) {
  const pool = [];
  for (const u of UPGRADES) {
    if (canUpgrade(levels, u.id)) pool.push(u.id);
  }
  const n = Math.min(count, pool.length);
  // 部分 Fisher–Yates：只把前 n 个位置洗好
  for (let i = 0; i < n; i++) {
    const j = i + rng.int(0, pool.length - 1 - i);
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, n);
}

/**
 * 把层数表换算成逻辑层各处要用的修正系数。
 * 全 0 层时每一项都是「没有升级」的值。
 *
 * @param {Record<string, number>} levels
 * @returns {object} mods
 */
export function computeMods(levels) {
  const L = (id) => levelOf(levels, id);
  return {
    /** 武器伤害倍率 */
    damageMul: 1 + T.overchargeDamage * L('overcharge'),
    /** 射速倍率（开火间隔 = 1 / (射速 × 倍率)） */
    fireRateMul: 1 + T.rapidFeedRate * L('rapidFeed'),
    /** 弹匣倍率（实际弹匣 = 向上取整(基础 × 倍率)） */
    magazineMul: 1 + T.magExpand * L('magExpand'),
    /** 换弹时间倍率 */
    reloadMul: Math.max(T.quickReloadFloor, 1 - T.quickReload * L('quickReload')),
    /** 移动速度倍率 */
    speedMul: 1 + T.hydraulicSpeed * L('hydraulic'),
    /** 闪避冷却倍率 */
    dodgeCooldownMul: Math.max(T.vectorNozzleFloor, 1 - T.vectorNozzle * L('vectorNozzle')),
    /** 护盾上限额外加值 */
    shieldBonus: T.reinforcedShield * L('reinforcedShield'),
    /** 护盾开始回复前的等待时间（秒） */
    regenDelay: Math.max(
      T.emergencyCircuitFloor,
      CONFIG.survival.shieldRegenDelay - T.emergencyCircuit * L('emergencyCircuit'),
    ),
    /** 每次击杀回复的护盾 */
    killShield: T.recycleShield * L('recycle'),
    /** 暴击率（暴击 = 伤害 ×2） */
    critChance: T.weakpointChance * L('weakpoint'),
    /** 暴击伤害倍率 */
    critMul: T.weakpointMultiplier,
    /** 脉冲雷充能数 */
    grenadeCharges: 1 + T.dualBayCharges * L('dualBay'),
    /** 爆裂弹头小爆炸的伤害（0 = 没选过，不触发） */
    warheadDamage: T.warheadDamage * L('burstWarhead'),
    /** 爆裂弹头小爆炸的半径 */
    warheadRadius: T.warheadRadius,
  };
}

/** 没有升级时的修正系数（冻结的常量，逻辑层各处拿它当默认值） */
export const NO_MODS = Object.freeze(computeMods(createUpgradeLevels()));
