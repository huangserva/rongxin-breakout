/**
 * 掉落物：掉率（种子随机数）、拾取与生效、满血不拾取修复包、20 秒后消失。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { CONFIG, FIXED_DT } from '../src/sim/config.js';
import { EVENT } from '../src/sim/events.js';
import { WEAPON_SWITCH } from '../src/sim/weapons.js';
import { createPickups, rollDrops, spawnPickup } from '../src/sim/pickups.js';
import { createRng } from '../src/sim/rng.js';
import { idle, aimAt, run } from './helpers.js';

const P = CONFIG.pickups;
const K = P.kinds;

function setup() {
  const game = createGame({ seed: 1 });
  game.teleport(0, 12, 0);
  return game;
}

const stepAndCollect = (game, input = idle()) => {
  game.step(FIXED_DT, input);
  return game.drainEvents();
};

test('掉落物：三种都能被拾取并正确生效', () => {
  const game = setup();
  // 先挨一下：护盾扣光，生命剩 30
  game.hurtPlayer(120, 0, 0, 'debug');
  const hurt = game.getState().player;
  assert.equal(hurt.shield, 0);
  assert.equal(hurt.hp, 30);

  // 脉冲雷先扔出去，让它进入冷却；等它落地起爆（一次只有 1 个充能，还在飞时技能不算 ready）
  game.step(FIXED_DT, idle({ grenade: true }));
  game.step(FIXED_DT, idle());
  assert.ok(game.getState().grenade.cooldownLeft > 7, '脉冲雷应该在冷却中');
  run(game, 1.5, idle());
  assert.equal(game.getState().grenade.active, null, '脉冲雷应该已经起爆');
  assert.ok(game.getState().grenade.cooldownLeft > 5, '起爆后脉冲雷仍在冷却中');

  // 三种掉落物都放在玩家脚前 1.2 米（拾取半径 1.5 米）
  for (const kind of ['repair', 'shield', 'charge']) {
    spawnPickup(game.getPickups(), kind, 0, 10.8, null);
  }

  const events = stepAndCollect(game);
  const collected = events.filter((e) => e.type === EVENT.PICKUP_COLLECT);
  assert.deepEqual(
    collected.map((e) => e.kind).sort(),
    ['charge', 'repair', 'shield'],
    '1.5 米内的三种掉落物都应该被拾取',
  );
  assert.equal(game.getPickups().list.length, 0, '拾取后场上不留掉落物');

  const player = game.getState().player;
  assert.equal(player.hp, 30 + K.repair.heal, '修复包回复 25 生命');
  assert.equal(player.shield, player.maxShield, '护盾电池立刻回满护盾');
  assert.equal(game.getState().grenade.cooldownLeft, 0, '技能充能：脉冲雷冷却立即完成');
  assert.equal(game.getState().grenade.ready, true);

  const byKind = Object.fromEntries(collected.map((e) => [e.kind, e]));
  assert.equal(byKind.repair.amount, K.repair.heal);
  assert.equal(byKind.shield.amount, player.maxShield);
});

test('掉落物：满血时不拾取修复包', () => {
  const game = setup();
  spawnPickup(game.getPickups(), 'repair', 0, 10.8, null);

  // 满血站 1 秒：修复包还在
  const events = [];
  for (let i = 0; i < 60; i++) {
    events.push(...stepAndCollect(game));
    assert.equal(game.getState().pickups.length, 1, '满血时修复包不应该被拾取');
  }
  assert.equal(events.filter((e) => e.type === EVENT.PICKUP_COLLECT).length, 0);
  assert.equal(game.getState().player.hp, 100);

  // 只掉护盾（生命仍然是满的）：还是不拾取
  game.hurtPlayer(10, 0, 0, 'debug');
  assert.equal(game.getState().player.hp, 100);
  assert.ok(game.getState().player.shield < 50);
  for (let i = 0; i < 30; i++) events.push(...stepAndCollect(game));
  assert.equal(game.getPickups().list.length, 1, '生命已满时仍然不拾取');

  // 再挨一下，生命掉到 80：这时才拾取，回复量按「还差多少」封顶
  game.hurtPlayer(60, 0, 0, 'debug');
  assert.equal(game.getState().player.hp, 80);
  const batch = stepAndCollect(game);
  const pick = batch.find((e) => e.type === EVENT.PICKUP_COLLECT);
  assert.ok(pick, '掉血之后应该拾取修复包');
  assert.equal(pick.kind, 'repair');
  assert.equal(pick.amount, 20, '回复量封顶到满血');
  assert.equal(game.getState().player.hp, 100);
  assert.equal(game.getPickups().list.length, 0);
});

test('掉落物：1.5 米内才吸附拾取', () => {
  const game = setup();
  game.hurtPlayer(120, 0, 0, 'debug');
  // 放在 1.7 米外
  spawnPickup(game.getPickups(), 'repair', 0, 12 - 1.7, null);
  for (let i = 0; i < 30; i++) stepAndCollect(game);
  assert.equal(game.getPickups().list.length, 1, '1.5 米外不拾取');
  assert.equal(game.getState().player.hp, 30);

  // 往前走 0.4 米
  const events = [];
  for (let i = 0; i < 6; i++) events.push(...stepAndCollect(game, idle({ moveZ: 1 })));
  for (let i = 0; i < 30; i++) events.push(...stepAndCollect(game));
  assert.ok(events.some((e) => e.type === EVENT.PICKUP_COLLECT), '走进 1.5 米后被吸附拾取');
  assert.equal(game.getState().player.hp, 30 + K.repair.heal);
});

test('掉落物：存在 20 秒后消失', () => {
  const game = setup();
  spawnPickup(game.getPickups(), 'shield', 8, 0, null);
  const events = [];
  const steps = Math.round((P.lifetime - 0.1) / FIXED_DT);
  for (let i = 0; i < steps; i++) events.push(...stepAndCollect(game));
  assert.equal(game.getPickups().list.length, 1, '19.9 秒时还在');
  assert.equal(events.filter((e) => e.type === EVENT.PICKUP_EXPIRE).length, 0);

  for (let i = 0; i < 12; i++) events.push(...stepAndCollect(game));
  assert.equal(game.getPickups().list.length, 0, '20 秒后消失');
  const expire = events.filter((e) => e.type === EVENT.PICKUP_EXPIRE);
  assert.equal(expire.length, 1, '应该正好消失一次');
  assert.equal(expire[0].kind, 'shield');
});

test('掉落物：掉率——修复包 10%、护盾电池 6%、技能充能 6%；生命低于 40 时修复包翻倍', () => {
  const count = (hp, trials = 40000) => {
    const rng = createRng(20261203);
    const pickups = createPickups();
    const player = { hp };
    const out = { repair: 0, shield: 0, charge: 0 };
    for (let i = 0; i < trials; i++) {
      pickups.list.length = 0;
      for (const kind of rollDrops(pickups, { x: 0, z: 0 }, player, rng, null)) out[kind] += 1;
    }
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v / trials]));
  };

  const normal = count(100);
  assert.ok(Math.abs(normal.repair - K.repair.dropChance) < 0.01, `修复包掉率 ${normal.repair}`);
  assert.ok(Math.abs(normal.shield - K.shield.dropChance) < 0.01, `护盾电池掉率 ${normal.shield}`);
  assert.ok(Math.abs(normal.charge - K.charge.dropChance) < 0.01, `技能充能掉率 ${normal.charge}`);

  const low = count(K.repair.lowHpThreshold - 1);
  assert.ok(
    Math.abs(low.repair - K.repair.lowHpChance) < 0.01,
    `低血量时修复包掉率应该翻倍到 ${K.repair.lowHpChance}，实际 ${low.repair}`,
  );
  assert.ok(Math.abs(low.shield - K.shield.dropChance) < 0.01, '其它掉落物掉率不变');

  // 阈值本身：生命正好 40 不算低血量
  const edge = count(K.repair.lowHpThreshold);
  assert.ok(Math.abs(edge.repair - K.repair.dropChance) < 0.01);
});

test('掉落物：使用种子随机数（同种子同结果，不同种子不同）', () => {
  const roll = (seed) => {
    const rng = createRng(seed);
    const pickups = createPickups();
    const player = { hp: 100 };
    const out = [];
    for (let i = 0; i < 200; i++) {
      pickups.list.length = 0;
      out.push(rollDrops(pickups, { x: 0, z: 0 }, player, rng, null).join(','));
    }
    return out.join('|');
  };

  assert.equal(roll(7), roll(7), '同一种子两次结果完全一致');
  assert.notEqual(roll(7), roll(8), '不同种子结果不同');
});

test('掉落物：敌人死亡时在死亡位置掉落（集成）', () => {
  /** 用轨道炮一枪打死一只工蜂，返回掉了什么、掉在哪里 */
  const killOne = (seed) => {
    const game = createGame({ seed });
    game.teleport(0, 12, 0);
    // 工蜂从 20 米外冲过来：换枪 + 蓄力大约 1 秒，它还离玩家 13 米左右
    const drone = game.spawnEnemy('drone', 0, -8, { ready: true });
    // 换到轨道炮
    game.step(FIXED_DT, idle({ weaponSlot: 3 }));
    run(game, WEAPON_SWITCH.duration + 0.05, idle());
    // 蓄力并瞄准
    const steps = Math.round((WEAPON_SWITCH.duration + 0.75) / FIXED_DT);
    const events = [];
    for (let i = 0; i < steps; i++) {
      const aim = aimAt(game, drone.x, 0.3, drone.z);
      game.step(FIXED_DT, idle({ ...aim, fire: true }));
      events.push(...game.drainEvents());
    }
    const aim = aimAt(game, drone.x, 0.3, drone.z);
    game.step(FIXED_DT, idle({ ...aim }));
    events.push(...game.drainEvents());
    const destroy = events.find((e) => e.type === EVENT.DESTROY && e.entityId === drone.id);
    return {
      kinds: game.getPickups().list.map((p) => p.kind),
      pickups: game.getPickups().list.map((p) => ({ kind: p.kind, x: p.x, z: p.z })),
      destroy,
      drops: events.filter((e) => e.type === EVENT.PICKUP_DROP),
    };
  };

  const results = [];
  for (let seed = 1; seed <= 30; seed++) results.push(killOne(seed));

  const withDrops = results.filter((r) => r.kinds.length > 0);
  const without = results.filter((r) => r.kinds.length === 0);
  assert.ok(withDrops.length > 0, '30 个种子里应该有掉落的');
  assert.ok(without.length > 0, '30 个种子里应该有不掉的');
  for (const r of results) {
    assert.ok(r.destroy, '工蜂应该被击毁');
    assert.equal(r.drops.length, r.kinds.length, '每个掉落物对应一条掉落事件');
    for (const p of r.pickups) {
      assert.equal(p.x, r.destroy.x, '掉落物在敌人死亡的 x');
      assert.equal(p.z, r.destroy.z, '掉落物在敌人死亡的 z');
    }
  }

  // 同一种子重跑：结果完全一致
  assert.deepEqual(killOne(3), results[2]);
});
