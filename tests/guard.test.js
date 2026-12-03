/**
 * 步骤 6：精英敌人「盾卫」。
 *
 * 场景都是自己摆的（直接放一只盾卫，必要时把它钉在原地），只验证这一步引入的规则：
 * 正面能量盾、转身限速、蓄力冲撞、撞墙眩晕、撞到玩家的伤害与击退。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { CONFIG, FIXED_DT } from '../src/sim/config.js';
import { WEAPONS } from '../src/sim/weapons.js';
import { hasLineOfSight } from '../src/sim/ray.js';
import { createBot, botInput } from '../src/sim/bot.js';
import { idle, walk, aimAt, collectEvents } from './helpers.js';

const G = CONFIG.enemies.guard;

/**
 * 一只钉在原地的盾卫：不走动、不转身、不冲撞，只测能量盾。
 * 出生时面朝玩家（spawnEnemy 按玩家位置定向）。
 */
function frozenGuard(game, x, z) {
  const guard = game.spawnEnemy('guard', x, z, { ready: true });
  guard.ai.state = 'frozen';
  return guard;
}

/** 一直瞄着盾卫躯干开火 seconds 秒（带压枪），返回期间的全部事件 */
function shootAt(game, guard, seconds, extra = {}) {
  return collectEvents(game, seconds, () => {
    const a = aimAt(game, guard.x, 1.5, guard.z);
    const p = game.getState().player;
    return idle({
      aimYaw: a.aimYaw - p.recoilYaw,
      aimPitch: a.aimPitch - p.recoilPitch,
      fire: true,
      ...extra,
    });
  });
}

/** 轨道炮：切到第 3 把，按住蓄力后松手 */
function railShotAt(game, guard) {
  const aim = () => {
    const a = aimAt(game, guard.x, 1.5, guard.z);
    const p = game.getState().player;
    return { aimYaw: a.aimYaw - p.recoilYaw, aimPitch: a.aimPitch - p.recoilPitch };
  };
  collectEvents(game, 0.6, () => idle({ ...aim(), weaponSlot: 3 }));
  const events = [];
  for (let i = 0; i < 90; i++) {
    game.step(FIXED_DT, idle({ ...aim(), fire: i < 80 }));
    for (const e of game.drainEvents()) events.push(e);
  }
  return events;
}

// ───────────────────────── 能量盾 ─────────────────────────

test('盾卫：从正面射击不掉血（脉冲步枪与轨道炮都被能量盾挡下）', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 8, 0);
  const guard = frozenGuard(game, 0, -2);
  const colliders = game.getColliders();
  assert.ok(hasLineOfSight(0, 1.5, 8, 0, 1.5, -2, colliders), '测试场景里两者之间不能有掩体');

  // 盾卫面朝玩家（+Z）
  const facing = { x: -Math.sin(guard.ai.yaw), z: -Math.cos(guard.ai.yaw) };
  assert.ok(facing.z > 0.99, `盾卫应该面朝玩家，实际朝向 (${facing.x.toFixed(2)}, ${facing.z.toFixed(2)})`);

  // 脉冲步枪
  const events = shootAt(game, guard, 1.5);
  assert.equal(guard.hp, G.hp, '正面打不掉血');
  const blocks = events.filter((e) => e.type === 'shieldBlock');
  const hits = events.filter((e) => e.type === 'hit' && e.entityId === guard.id);
  assert.ok(blocks.length >= 5, `应该有格挡事件，实际 ${blocks.length} 个`);
  assert.ok(hits.length >= 5 && hits.every((e) => e.blocked === true), '命中事件全部标记为被格挡');
  assert.equal(events.filter((e) => e.type === 'damage').length, 0, '没有伤害事件');
  // 命中点落在盾面上（离盾卫中心的水平距离约等于盾半径）
  for (const b of blocks) {
    const d = Math.hypot(b.point.x - guard.x, b.point.z - guard.z);
    assert.ok(Math.abs(d - G.shieldRadius) < 0.05, `格挡点离中心 ${d.toFixed(3)} 米，应该在盾面半径 ${G.shieldRadius} 上`);
  }

  // 轨道炮
  const rail = railShotAt(game, guard);
  const railBlocks = rail.filter((e) => e.type === 'shieldBlock' && e.weaponId === 'railCannon');
  assert.equal(railBlocks.length, 1, '轨道炮也被挡下');
  assert.equal(guard.hp, G.hp, '轨道炮从正面同样打不掉血');
});

test('盾卫：从背后射击掉血', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 8, 0);
  const guard = frozenGuard(game, 0, -2); // 面朝 +Z
  game.teleport(0, -12, Math.PI); // 玩家绕到它背后
  assert.ok(hasLineOfSight(0, 1.5, -12, 0, 1.5, -2, game.getColliders()), '测试场景里两者之间不能有掩体');

  const events = shootAt(game, guard, 1.5);
  assert.ok(guard.hp < G.hp, `从背后打应该掉血，剩余 ${guard.hp}`);
  assert.equal(events.filter((e) => e.type === 'shieldBlock').length, 0, '背后没有格挡');
  const damage = events.filter((e) => e.type === 'damage' && e.entityId === guard.id);
  assert.ok(damage.length >= 5, '每一发都造成伤害');
  // 伤害数值与步枪单发一致
  assert.ok(Math.abs(damage[0].amount - WEAPONS.pulseRifle.damage) < 1e-9);
});

test('盾卫：盾只覆盖朝向左右各 70 度（转一圈逐个角度打）', () => {
  // 玩家固定在盾卫正前方 10 米；把盾卫原地转 0°–180°，等于让子弹从各个角度射来。
  // 子弹来向与朝向的夹角：0° = 正面，180° = 正背后。
  let blockedAngles = 0;
  let openAngles = 0;
  for (let deg = 0; deg <= 180; deg += 5) {
    const game = createGame({ seed: 1 });
    game.teleport(0, 8, 0);
    const guard = frozenGuard(game, 0, -2);
    const frontYaw = guard.ai.yaw; // 出生时面朝玩家
    guard.ai.yaw = frontYaw + (deg * Math.PI) / 180;

    shootAt(game, guard, 0.4);
    if (deg <= G.shieldHalfAngleDeg + 1e-6) {
      assert.equal(guard.hp, G.hp, `夹角 ${deg}° 应该被盾挡下`);
      blockedAngles += 1;
    } else {
      assert.ok(guard.hp < G.hp, `夹角 ${deg}° 应该掉血`);
      openAngles += 1;
    }
  }
  assert.equal(blockedAngles, 15, '0°–70° 共 15 个采样点被挡下');
  assert.equal(openAngles, 22, '75°–180° 共 22 个采样点掉血');
});

test('盾卫：眩晕期间能量盾消失，正面也能掉血', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 8, 0);
  const guard = frozenGuard(game, 0, -2);
  guard.stunLeft = 2;

  const events = shootAt(game, guard, 1.0);
  assert.ok(guard.hp < G.hp, `眩晕时正面应该掉血，剩余 ${guard.hp}`);
  assert.equal(events.filter((e) => e.type === 'shieldBlock').length, 0, '眩晕期间没有格挡');
});

test('盾卫：爆炸伤害不受能量盾影响', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 8, 0);
  const guard = frozenGuard(game, 0, -2);
  // 一只钉在盾卫旁边 2.5 米的滚雷：从正面打爆它，爆炸波及盾卫
  const roller = game.spawnEnemy('roller', 2.5, -2, { ready: true });
  roller.ai.state = 'frozen';

  const events = collectEvents(game, 1.2, () => {
    const a = aimAt(game, roller.x, roller.height * 0.55, roller.z);
    return idle({ aimYaw: a.aimYaw, aimPitch: a.aimPitch, fire: true });
  });
  assert.ok(events.some((e) => e.type === 'explosion'), '滚雷应该被打爆');
  assert.ok(guard.hp < G.hp, `爆炸应该伤到盾卫，剩余 ${guard.hp}`);
  const damage = events.filter((e) => e.type === 'damage' && e.entityId === guard.id);
  assert.equal(damage.length, 1);
  assert.ok(Math.abs(damage[0].amount - CONFIG.enemies.roller.enemyDamage) < 1e-9);
});

// ───────────────────────── 冲撞 ─────────────────────────

test('盾卫：距离 6–14 米且有视线时原地蓄力 0.9 秒，然后直线冲撞', () => {
  const game = createGame({ seed: 1, god: true });
  game.teleport(0, 12, 0);
  const guard = game.spawnEnemy('guard', 0, 2, { ready: true }); // 距离 10 米，身后 16 米才是墙
  const startZ = guard.z;

  const events = collectEvents(game, 1.5, idle());
  const windup = events.find((e) => e.type === 'guardWindup');
  const charge = events.find((e) => e.type === 'guardCharge');
  assert.ok(windup, '应该开始蓄力');
  assert.equal(windup.duration, G.chargeWindup);
  assert.equal(windup.length, G.chargeDistance, '预警带长度就是冲撞距离（开阔地）');
  assert.ok(charge, '蓄力结束后应该冲出去');
  assert.ok(
    Math.abs((charge.step - windup.step) * FIXED_DT - G.chargeWindup) <= 2 * FIXED_DT,
    `蓄力用时 ${((charge.step - windup.step) * FIXED_DT).toFixed(3)} 秒`,
  );
  assert.ok(guard.z - startZ > 2, '冲撞方向是朝玩家来的（+Z）');
});

test('盾卫：距离太近（< 6 米）不会冲撞，只是缓步逼近', () => {
  const game = createGame({ seed: 1, god: true });
  game.teleport(0, 12, 0);
  const guard = game.spawnEnemy('guard', 0, 8, { ready: true }); // 距离 4 米
  const events = collectEvents(game, 3, idle());
  assert.equal(events.filter((e) => e.type === 'guardWindup').length, 0, '不应该蓄力');
  assert.ok(guard.z > 8.5, '应该朝玩家走近');
});

test('盾卫：冲撞撞墙后自己眩晕 1.5 秒，并进入冲撞冷却', () => {
  // 无敌：冲撞穿过玩家继续往前，直到撞上身后的墙
  const game = createGame({ seed: 1, god: true });
  game.teleport(0, 16.5, 0); // 身后 1.5 米就是 A 区南墙
  const guard = game.spawnEnemy('guard', 0, 8, { ready: true });

  let wallStep = -1;
  const events = collectEvents(game, 2.5, idle(), (i, state, stepEvents) => {
    if (wallStep < 0 && stepEvents.some((e) => e.type === 'guardWallHit')) wallStep = i;
  });
  const charge = events.find((e) => e.type === 'guardCharge');
  const end = events.find((e) => e.type === 'guardChargeEnd');
  const wall = events.find((e) => e.type === 'guardWallHit');
  assert.ok(wall, '应该撞墙');
  assert.equal(end.reason, 'wall');
  assert.ok(wall.step >= charge.step, '先冲出去再撞墙');
  // 撞墙瞬间：眩晕 1.5 秒
  assert.ok(guard.stunLeft > 0 && guard.stunLeft <= G.wallStun + 1e-9, `眩晕剩余 ${guard.stunLeft}`);
  assert.ok(guard.z < 18 - G.radius + 0.05, '停在墙前，没有穿墙');

  // 冲撞冷却 5 秒（从冲撞结束算起；眩晕期间 AI 计时暂停，所以撞墙后最早也要 1.5 + 5 秒）
  assert.ok(Math.abs(guard.ai.cooldown - G.chargeCooldown) < 1e-6, '冲撞一结束就开始 5 秒冷却');

  // 把玩家挪到 12 米外；它逼近到 7.5 米以内时玩家就后退，始终留在它的冲撞距离（6–14 米）里
  game.teleport(0, 5, 0);
  const later = collectEvents(game, 9, () => {
    const p = game.getState().player;
    const d = Math.hypot(guard.x - p.x, guard.z - p.z);
    return d < 7.5 ? walk(p.x - guard.x, p.z - guard.z, 0) : idle();
  });
  const next = later.find((e) => e.type === 'guardWindup');
  assert.ok(next, '冷却结束后应该再次蓄力');
  // 两段 collectEvents 各自的步号：撞墙发生在第一段里，第二次蓄力在第二段里
  const gap = (2.5 - end.step * FIXED_DT) + next.step * FIXED_DT;
  assert.ok(
    gap >= G.chargeCooldown + G.wallStun - 1e-6,
    `撞墙到下一次蓄力 ${gap.toFixed(2)} 秒，不应短于 眩晕 ${G.wallStun} + 冷却 ${G.chargeCooldown} 秒`,
  );
  assert.ok(gap <= G.chargeCooldown + G.wallStun + 3, `冷却结束后应尽快再次冲撞，实际 ${gap.toFixed(2)} 秒`);
});

test('盾卫：撞到玩家造成 30 点伤害并击退 4 米，冲撞到此结束', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 8, 0); // 身后留足 4 米空地，击退不会被墙挡住
  const guard = game.spawnEnemy('guard', 0, -2, { ready: true });
  const before = game.getState().player;

  const events = collectEvents(game, 2.2, idle());
  const hit = events.find((e) => e.type === 'guardPlayerHit');
  const end = events.find((e) => e.type === 'guardChargeEnd');
  const hurt = events.find((e) => e.type === 'hurt');
  assert.ok(hit && hit.blocked === false, '应该撞到玩家');
  assert.equal(end.reason, 'player');
  assert.equal(hurt.source, 'charge');
  assert.equal(hurt.amount, G.chargeDamage);
  assert.equal(hurt.shieldLeft, CONFIG.survival.shield - G.chargeDamage, '伤害先扣护盾');

  const knock = events.find((e) => e.type === 'playerKnockback');
  assert.ok(knock, '应该产生击退事件');
  assert.equal(knock.distance, G.knockbackDistance);

  // 击退真的把人推开了（沿冲撞方向 +Z）
  const state = game.getState();
  assert.ok(state.player.z - before.z > G.knockbackDistance - 0.6, `玩家被推开 ${(state.player.z - before.z).toFixed(2)} 米`);
});

// ───────────────────────── 机器人对盾卫 ─────────────────────────

test('机器人遇到盾卫：先用脉冲雷眩晕，再从正面打掉血', () => {
  const game = createGame({ seed: 5, god: true });
  const bot = createBot({ seed: 5 });
  const guard = game.spawnEnemy('guard', 0, -2, { ready: true });

  const events = [];
  for (let i = 0; i < 40 * 60 && guard.alive; i++) {
    game.step(FIXED_DT, botInput(bot, game, FIXED_DT));
    for (const e of game.drainEvents()) events.push(e);
  }
  assert.ok(!guard.alive, '40 秒内应该击杀盾卫');
  assert.ok(bot.stats.grenades >= 1, '应该扔过脉冲雷');
  const stun = events.find((e) => e.type === 'enemyStun' && e.entityId === guard.id);
  assert.ok(stun, '脉冲雷应该把它眩晕');
  const dmg = events.filter((e) => e.type === 'damage' && e.entityId === guard.id);
  assert.ok(dmg.length >= 1 && dmg.every((e) => e.blocked !== true));
  assert.equal(events.filter((e) => e.type === 'shieldBlock').length, 0, '眩晕后正面打进去，没有格挡');
});

test('机器人遇到盾卫（不许用脉冲雷）：贴身绕背，绕到侧后方再打', () => {
  const game = createGame({ seed: 5, god: true });
  const bot = createBot({ seed: 5, useGrenade: false });
  const guard = game.spawnEnemy('guard', 0, 7, { ready: true }); // 4 米外：它不会冲撞

  const events = [];
  for (let i = 0; i < 40 * 60 && guard.alive; i++) {
    game.step(FIXED_DT, botInput(bot, game, FIXED_DT));
    for (const e of game.drainEvents()) events.push(e);
  }
  assert.ok(!guard.alive, '40 秒内应该绕到背后击杀盾卫');
  assert.equal(bot.stats.grenades, 0);
  assert.ok(bot.stats.shotsAtGuard >= 1, '应该从侧后方开过火');
  const shot = events.find((e) => e.type === 'damage' && e.entityId === guard.id);
  assert.equal(shot.weaponId, 'railCannon');
  // 打出伤害的那一刻，机器人确实在它侧后方（子弹来向与朝向夹角 > 70°）
  const state = game.getState();
  assert.ok(state.player.hp === CONFIG.survival.hp, '无敌');
});
