/**
 * 步骤 6：局内三选一升级。
 *
 * 纯函数部分（层数表、修正系数、三选一抽取）直接测；
 * 「游戏里真的生效」的部分用沙盒 + grantUpgrade（调试接口）逐项验证。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { CONFIG, FIXED_DT } from '../src/sim/config.js';
import { WEAPONS } from '../src/sim/weapons.js';
import { createRng } from '../src/sim/rng.js';
import {
  UPGRADES,
  NO_MODS,
  createUpgradeLevels,
  levelOf,
  canUpgrade,
  applyUpgrade,
  rollOffer,
  computeMods,
} from '../src/sim/upgrades.js';
import { idle, walk, aimAt, collectEvents } from './helpers.js';

const S = CONFIG.survival;
const P = CONFIG.player;

/** 沙盒里的一只钉在原地的敌人：血量可改，不会还手 */
function dummy(game, kind, x, z, hp) {
  const e = game.spawnEnemy(kind, x, z, { ready: true });
  e.ai.state = 'frozen';
  if (hp !== undefined) e.hp = hp;
  return e;
}

/**
 * 瞄着目标开火 seconds 秒（带压枪：连射后坐会把子弹越抬越高，要把后坐偏移从瞄准角里扣掉）
 */
function fireAt(game, target, seconds, extra = {}) {
  return collectEvents(game, seconds, () => {
    const a = aimAt(game, target.x, target.height * 0.55, target.z);
    const p = game.getState().player;
    return idle({
      aimYaw: a.aimYaw - p.recoilYaw,
      aimPitch: Math.max(-1.2, Math.min(1.2, a.aimPitch - p.recoilPitch)),
      fire: true,
      ...extra,
    });
  });
}

/** 切到第 slot 把枪并等切完 */
function switchTo(game, slot) {
  game.step(FIXED_DT, idle({ weaponSlot: slot }));
  for (let i = 0; i < 60 && game.getState().arsenal.switching; i++) game.step(FIXED_DT, idle());
  game.drainEvents();
}

// ───────────────────────── 数据 ─────────────────────────

test('12 个升级：名称、说明、层数上限与规格一致', () => {
  const spec = [
    ['overcharge', '过载弹芯', 3],
    ['rapidFeed', '高速供弹', 3],
    ['magExpand', '扩容弹匣', 3],
    ['quickReload', '快速装填', 3],
    ['hydraulic', '液压关节', 3],
    ['vectorNozzle', '矢量喷口', 3],
    ['reinforcedShield', '强化护盾', 3],
    ['emergencyCircuit', '应急回路', 3],
    ['recycle', '回收协议', 3],
    ['weakpoint', '弱点扫描', 3],
    ['dualBay', '双联雷仓', 1],
    ['burstWarhead', '爆裂弹头', 3],
  ];
  assert.equal(UPGRADES.length, 12);
  assert.deepEqual(
    UPGRADES.map((u) => [u.id, u.name, u.maxLevel]),
    spec,
  );
  for (const u of UPGRADES) {
    assert.ok(u.desc && u.desc.length >= 6, `${u.id} 要有一句玩家看得懂的说明`);
  }
});

test('零层 = 没有任何加成（之前步骤里写死的默认数值不受影响）', () => {
  const mods = computeMods(createUpgradeLevels());
  assert.deepEqual({ ...mods }, { ...NO_MODS });
  assert.equal(mods.damageMul, 1);
  assert.equal(mods.fireRateMul, 1);
  assert.equal(mods.magazineMul, 1);
  assert.equal(mods.reloadMul, 1);
  assert.equal(mods.speedMul, 1);
  assert.equal(mods.dodgeCooldownMul, 1);
  assert.equal(mods.shieldBonus, 0);
  assert.equal(mods.regenDelay, S.shieldRegenDelay);
  assert.equal(mods.killShield, 0);
  assert.equal(mods.critChance, 0);
  assert.equal(mods.grenadeCharges, 1);
  assert.equal(mods.warheadDamage, 0);

  const game = createGame({ seed: 1 });
  assert.deepEqual({ ...game.getMods() }, { ...NO_MODS }, '新开一局没有任何加成');
  assert.equal(game.getState().arsenal.slots[0].magazineSize, WEAPONS.pulseRifle.magazineSize);
  assert.equal(game.getState().player.maxShield, S.shield);
});

test('每层的数值：线性叠加，最多 3 层', () => {
  const levels = createUpgradeLevels();
  applyUpgrade(levels, 'overcharge');
  assert.equal(computeMods(levels).damageMul, 1.15);
  applyUpgrade(levels, 'overcharge');
  applyUpgrade(levels, 'overcharge');
  assert.ok(Math.abs(computeMods(levels).damageMul - 1.45) < 1e-12, '3 层 = +45%（线性，不是 1.15³）');

  levels.rapidFeed = 1;
  assert.ok(Math.abs(computeMods(levels).fireRateMul - 1.12) < 1e-12);
  levels.magExpand = 2;
  assert.ok(Math.abs(computeMods(levels).magazineMul - 1.6) < 1e-12);
  levels.quickReload = 3;
  assert.ok(Math.abs(computeMods(levels).reloadMul - 0.4) < 1e-12, '3 层 = -60%');
  levels.hydraulic = 1;
  assert.ok(Math.abs(computeMods(levels).speedMul - 1.08) < 1e-12);
  levels.vectorNozzle = 2;
  assert.ok(Math.abs(computeMods(levels).dodgeCooldownMul - 0.5) < 1e-12);
  levels.reinforcedShield = 3;
  assert.equal(computeMods(levels).shieldBonus, 75);
  levels.emergencyCircuit = 2;
  assert.equal(computeMods(levels).regenDelay, S.shieldRegenDelay - 2);
  levels.emergencyCircuit = 3;
  assert.equal(computeMods(levels).regenDelay, 1, '等待时间下限 1 秒');
  levels.recycle = 2;
  assert.equal(computeMods(levels).killShield, 6);
  levels.weakpoint = 2;
  assert.ok(Math.abs(computeMods(levels).critChance - 0.3) < 1e-12);
  assert.equal(computeMods(levels).critMul, 2);
  levels.dualBay = 1;
  assert.equal(computeMods(levels).grenadeCharges, 2);
  levels.burstWarhead = 2;
  assert.equal(computeMods(levels).warheadDamage, 60);
  assert.equal(computeMods(levels).warheadRadius, 2.5);
});

test('层数上限：每个最多 3 层，双联雷仓只能选 1 次', () => {
  for (const u of UPGRADES) {
    const levels = createUpgradeLevels();
    for (let i = 0; i < u.maxLevel; i++) {
      assert.equal(canUpgrade(levels, u.id), true, `${u.id} 第 ${i + 1} 层应该能选`);
      assert.equal(applyUpgrade(levels, u.id), i + 1);
    }
    assert.equal(canUpgrade(levels, u.id), false, `${u.id} 满级后不能再选`);
    assert.equal(applyUpgrade(levels, u.id), 0, '满级后再升返回 0，层数不变');
    assert.equal(levelOf(levels, u.id), u.maxLevel);
  }
  assert.equal(applyUpgrade(createUpgradeLevels(), 'noSuchUpgrade'), 0, '未知升级无效');
  assert.equal(canUpgrade(createUpgradeLevels(), 'noSuchUpgrade'), false);
});

test('三选一：从未满级的升级里用种子随机抽 3 个，不重复；同种子同结果', () => {
  const levels = createUpgradeLevels();
  const a = rollOffer(levels, createRng(42));
  const b = rollOffer(levels, createRng(42));
  assert.equal(a.length, 3);
  assert.equal(new Set(a).size, 3, '三张不重复');
  assert.deepEqual(a, b, '同种子同结果');
  for (const id of a) assert.equal(canUpgrade(levels, id), true);

  // 满级的不再出现；候选不足 3 个时给全部
  for (const u of UPGRADES) if (u.id !== 'dualBay' && u.id !== 'recycle') levels[u.id] = u.maxLevel;
  for (let i = 0; i < 200; i++) {
    const offer = rollOffer(levels, createRng(1000 + i));
    assert.equal(offer.length, 2);
    assert.deepEqual([...offer].sort(), ['dualBay', 'recycle']);
  }
  levels.dualBay = 1;
  levels.recycle = 3;
  assert.deepEqual(rollOffer(levels, createRng(1)), [], '全部满级时没有可选的');
});

// ───────────────────────── 游戏里真的生效 ─────────────────────────

test('过载弹芯：全武器伤害 +15% / 层', () => {
  for (const [level, expected] of [[0, 12], [1, 12 * 1.15], [2, 12 * 1.3]]) {
    const game = createGame({ seed: 1 });
    game.teleport(0, 8, 0);
    for (let i = 0; i < level; i++) game.grantUpgrade('overcharge');
    const drone = dummy(game, 'drone', 0, 3);
    const events = fireAt(game, drone, 0.2);
    const dmg = events.find((e) => e.type === 'damage');
    assert.ok(Math.abs(dmg.amount - expected) < 1e-9, `${level} 层：伤害 ${dmg.amount}，应为 ${expected}`);
  }
});

test('高速供弹：射速 +12% / 层', () => {
  const count = (level) => {
    const game = createGame({ seed: 1 });
    game.teleport(0, 8, 0);
    for (let i = 0; i < level; i++) game.grantUpgrade('rapidFeed');
    const drone = dummy(game, 'drone', 0, 3, 1e9);
    return fireAt(game, drone, 2).filter((e) => e.type === 'fire').length;
  };
  const base = count(0);
  const fast = count(1);
  assert.ok(Math.abs(base - 18) <= 1, `基础射速 9 发/秒，2 秒 ${base} 发`);
  assert.ok(Math.abs(fast - 20.16) <= 1, `+12% 后 10.08 发/秒，2 秒 ${fast} 发`);
});

test('扩容弹匣：弹匣 +30%，向上取整', () => {
  const sizes = [0, 1, 2, 3].map((level) => {
    const game = createGame({ seed: 1 });
    for (let i = 0; i < level; i++) game.grantUpgrade('magExpand');
    return game.getState().arsenal.slots.map((s) => s.magazineSize);
  });
  assert.deepEqual(sizes[0], [36, 6, 4]);
  assert.deepEqual(sizes[1], [47, 8, 6], '36×1.3 = 46.8 → 47；6×1.3 = 7.8 → 8；4×1.3 = 5.2 → 6');
  assert.deepEqual(sizes[2], [58, 10, 7]);
  assert.deepEqual(sizes[3], [69, 12, 8]);

  // 真的能打这么多发：打空弹匣才自动换弹
  const game = createGame({ seed: 1 });
  game.teleport(0, 8, 0);
  game.grantUpgrade('magExpand');
  const drone = dummy(game, 'drone', 0, 3, 1e9);
  const events = fireAt(game, drone, 6);
  const reloadAt = events.findIndex((e) => e.type === 'reloadStart');
  assert.ok(reloadAt > 0, '打空后应该自动换弹');
  const shotsBeforeReload = events.slice(0, reloadAt).filter((e) => e.type === 'fire').length;
  assert.equal(shotsBeforeReload, 47, `换弹前应该正好打出 47 发，实际 ${shotsBeforeReload}`);
});

test('快速装填：换弹时间 -20% / 层', () => {
  const reloadTime = (level) => {
    const game = createGame({ seed: 1 });
    for (let i = 0; i < level; i++) game.grantUpgrade('quickReload');
    let steps = 0;
    game.step(FIXED_DT, idle({ fire: true })); // 先打掉一发，弹匣不满才能换弹
    game.drainEvents();
    assert.equal(game.getState().weapon.magazine, 35);
    game.step(FIXED_DT, idle({ reload: true }));
    while (game.getState().weapon.reloading && steps < 600) {
      game.step(FIXED_DT, idle());
      steps += 1;
    }
    return (steps + 1) * FIXED_DT;
  };
  assert.ok(Math.abs(reloadTime(0) - 1.4) < 0.03, `基础 1.4 秒，实际 ${reloadTime(0).toFixed(3)}`);
  assert.ok(Math.abs(reloadTime(1) - 1.12) < 0.03, `1 层 1.12 秒，实际 ${reloadTime(1).toFixed(3)}`);
  assert.ok(Math.abs(reloadTime(2) - 0.84) < 0.03, `2 层 0.84 秒，实际 ${reloadTime(2).toFixed(3)}`);
});

test('液压关节：移动速度 +8% / 层', () => {
  const topSpeed = (level) => {
    const game = createGame({ seed: 1 });
    game.teleport(0, 14, 0);
    for (let i = 0; i < level; i++) game.grantUpgrade('hydraulic');
    run1s(game);
    return game.getState().player.speed;
  };
  function run1s(game) {
    for (let i = 0; i < 60; i++) game.step(FIXED_DT, walk(0, -1, 0));
  }
  assert.ok(Math.abs(topSpeed(0) - P.maxSpeed) < 1e-6, `基础 ${P.maxSpeed}`);
  assert.ok(Math.abs(topSpeed(1) - P.maxSpeed * 1.08) < 1e-6, `1 层 ${P.maxSpeed * 1.08}`);
  assert.ok(Math.abs(topSpeed(3) - P.maxSpeed * 1.24) < 1e-6, `3 层 ${P.maxSpeed * 1.24}`);
});

test('矢量喷口：闪避冷却 -25% / 层', () => {
  const cooldown = (level) => {
    const game = createGame({ seed: 1 });
    game.teleport(0, 14, 0);
    for (let i = 0; i < level; i++) game.grantUpgrade('vectorNozzle');
    game.step(FIXED_DT, idle({ moveZ: 1, dodge: true }));
    return game.getState().dodge.cooldownLeft;
  };
  assert.ok(Math.abs(cooldown(0) - CONFIG.dodge.cooldown) < 1e-6);
  assert.ok(Math.abs(cooldown(1) - CONFIG.dodge.cooldown * 0.75) < 1e-6);
  assert.ok(Math.abs(cooldown(3) - CONFIG.dodge.cooldown * 0.25) < 1e-6, '3 层 = 原来的 25%');
});

test('强化护盾：护盾上限 +25 / 层，立刻回满到新上限', () => {
  const game = createGame({ seed: 1 });
  assert.equal(game.getState().player.maxShield, S.shield);
  assert.equal(game.grantUpgrade('reinforcedShield'), 1);
  let p = game.getState().player;
  assert.equal(p.maxShield, S.shield + 25);
  assert.equal(p.shield, S.shield + 25, '选完立刻补满新上限');
  game.grantUpgrade('reinforcedShield');
  game.grantUpgrade('reinforcedShield');
  p = game.getState().player;
  assert.equal(p.maxShield, S.shield + 75);
  assert.equal(game.grantUpgrade('reinforcedShield'), 0, '第 4 层无效');
  assert.equal(game.getState().player.maxShield, S.shield + 75);
});

test('应急回路：护盾开始回复的等待时间 -1 秒 / 层（下限 1 秒）', () => {
  const game = createGame({ seed: 1 });
  assert.equal(game.getState().player.shieldRegenDelay, S.shieldRegenDelay);
  game.grantUpgrade('emergencyCircuit');
  assert.equal(game.getState().player.shieldRegenDelay, S.shieldRegenDelay - 1);
  game.grantUpgrade('emergencyCircuit');
  game.grantUpgrade('emergencyCircuit');
  assert.equal(game.getState().player.shieldRegenDelay, 1);

  // 真的更早开始回复：2 层时（等待 2 秒）受伤后 2.5 秒应该已经回了一点护盾，3 层时只要 1 秒
  const started = (level) => {
    const g = createGame({ seed: 1 });
    for (let i = 0; i < level; i++) g.grantUpgrade('emergencyCircuit');
    g.hurtPlayer(10, 0, 0, 'test');
    const shield0 = g.getState().player.shield;
    for (let i = 0; i < Math.round(1.6 * 60); i++) g.step(FIXED_DT, idle());
    return g.getState().player.shield > shield0;
  };
  assert.equal(started(0), false, '没升级：1.6 秒时还没开始回复（要等 4 秒）');
  assert.equal(started(3), true, '3 层：1 秒后就开始回复');
});

test('回收协议：每次击杀回复 3 点护盾', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 8, 0);
  game.grantUpgrade('recycle');
  assert.equal(game.hurtPlayer(30, 0, 0, 'test'), true);
  const shield0 = game.getState().player.shield;
  assert.equal(shield0, S.shield - 30);

  const drone = dummy(game, 'drone', 0, 3);
  const events = fireAt(game, drone, 1);
  const killStep = events.find((e) => e.type === 'destroy').step;
  assert.ok(killStep >= 0, '应该击杀');
  // 击杀那一步护盾 +3
  const shieldAfter = game.getState().player.shield;
  assert.equal(shieldAfter, shield0 + 3, `击杀后护盾 ${shieldAfter}，应为 ${shield0 + 3}`);

  // 没选这个升级：击杀不回护盾
  const plain = createGame({ seed: 1 });
  plain.teleport(0, 8, 0);
  plain.hurtPlayer(30, 0, 0, 'test');
  const d2 = dummy(plain, 'drone', 0, 3);
  fireAt(plain, d2, 1);
  assert.equal(plain.getState().player.shield, S.shield - 30);
});

test('弱点扫描：15% 概率造成 2 倍伤害，伤害事件带 crit 标记', () => {
  const run = (level) => {
    const game = createGame({ seed: 9 });
    game.teleport(0, 8, 0);
    for (let i = 0; i < level; i++) game.grantUpgrade('weakpoint');
    const drone = dummy(game, 'drone', 0, 3, 1e9);
    const dmg = fireAt(game, drone, 9).filter((e) => e.type === 'damage');
    return { total: dmg.length, crits: dmg.filter((e) => e.crit).length, dmg };
  };
  const plain = run(0);
  assert.ok(plain.total >= 50, `样本 ${plain.total} 发`);
  assert.equal(plain.crits, 0, '没选弱点扫描：不会暴击');
  assert.ok(plain.dmg.every((e) => e.amount === 12));

  const one = run(1);
  assert.ok(one.total >= 50);
  assert.ok(one.crits > 0, '应该出现暴击');
  const ratio = one.crits / one.total;
  assert.ok(ratio > 0.05 && ratio < 0.3, `暴击率 ${(ratio * 100).toFixed(1)}%，应接近 15%`);
  for (const e of one.dmg) {
    if (e.crit) assert.equal(e.amount, 24, '暴击 = 2 倍伤害');
    else assert.equal(e.amount, 12);
  }

  const three = run(3);
  const ratio3 = three.crits / three.total;
  assert.ok(ratio3 > 0.3 && ratio3 < 0.55, `3 层暴击率 ${(ratio3 * 100).toFixed(1)}%，应接近 45%`);
});

test('双联雷仓：脉冲雷充能数 +1，只能选 1 次', () => {
  const game = createGame({ seed: 1 });
  let g = game.getState().grenade;
  assert.equal(g.maxCharges, 1);
  assert.equal(g.charges, 1);
  assert.equal(game.grantUpgrade('dualBay'), 1);
  g = game.getState().grenade;
  assert.equal(g.maxCharges, 2, '充能数 +1');
  assert.equal(g.charges, 2, '立刻多一颗');
  assert.equal(game.grantUpgrade('dualBay'), 0, '只能选 1 次');
  assert.equal(game.getState().grenade.maxCharges, 2);
  assert.equal(canUpgrade(game.getUpgrades(), 'dualBay'), false);

  // 扔掉一颗后还剩一颗，两颗都扔完才进入冷却
  const thrown = collectEvents(game, 6, (i) => idle({ grenade: i % 2 === 0 }));
  assert.ok(thrown.filter((e) => e.type === 'grenadeThrow').length >= 1);
});

test('爆裂弹头：霰弹 / 轨道炮击杀触发半径 2.5 米、伤害 30 的小爆炸；步枪击杀不触发', () => {
  const game = createGame({ seed: 4 });
  game.teleport(0, 8, 0);
  game.grantUpgrade('burstWarhead');

  // 霰弹击杀 A（旁边 2 米是 B），小爆炸波及 B
  const a = dummy(game, 'drone', 0, 3);
  const b = dummy(game, 'drone', 2, 3, 100);
  switchTo(game, 2);
  // 半自动：一下一下扣扳机（按住不放只打第一发）
  let events = fireAt(game, a, 0.8, { fire: false });
  events = events.concat(
    collectEvents(game, 0.8, (i) => {
      const aim = aimAt(game, a.x, a.height * 0.55, a.z);
      return idle({ ...aim, fire: i % 2 === 0 });
    }),
  );
  const blast = events.find((e) => e.type === 'warheadBlast');
  assert.ok(blast, '霰弹击杀应该触发小爆炸');
  assert.equal(blast.radius, 2.5);
  assert.equal(blast.damage, 30);
  assert.ok(Math.hypot(blast.x - a.x, blast.z - a.z) < 0.5, '爆炸发生在被击杀的敌人脚下');
  assert.equal(b.hp, 70, '2 米外的 B 受到 30 点伤害');
  assert.equal(game.getState().player.hp, S.hp, '小爆炸不伤玩家');

  // 步枪击杀 C：不触发
  const c = dummy(game, 'drone', -3, 3);
  switchTo(game, 1);
  events = fireAt(game, c, 1);
  assert.ok(events.some((e) => e.type === 'destroy' && e.entityId === c.id));
  assert.equal(events.filter((e) => e.type === 'warheadBlast').length, 0, '步枪击杀不触发');

  // 轨道炮击杀 D：触发（按住蓄力 0.6 秒后松手）
  // D 单独摆在另一条线上：轨道炮是穿透射线，别把 B 也一起打死了
  const d = dummy(game, 'drone', -3, -2);
  switchTo(game, 3);
  events = collectEvents(game, 1.2, (i) => {
    const aim = aimAt(game, d.x, d.height * 0.55, d.z);
    return idle({ ...aim, fire: i < 50 });
  });
  assert.ok(events.some((e) => e.type === 'destroy' && e.entityId === d.id), '轨道炮应该击杀 D');
  assert.equal(events.filter((e) => e.type === 'warheadBlast').length, 1, '轨道炮击杀触发小爆炸');

  // 没选这个升级：什么都不触发
  const plain = createGame({ seed: 4 });
  plain.teleport(0, 8, 0);
  const e = dummy(plain, 'drone', 0, 3);
  switchTo(plain, 2);
  const none = collectEvents(plain, 0.8, (i) => {
    const aim = aimAt(plain, e.x, e.height * 0.55, e.z);
    return idle({ ...aim, fire: i % 2 === 0 });
  });
  assert.ok(none.some((x) => x.type === 'destroy'));
  assert.equal(none.filter((x) => x.type === 'warheadBlast').length, 0);
});
