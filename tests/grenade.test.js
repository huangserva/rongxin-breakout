/**
 * 战术技能「脉冲雷」：眩晕、墙体遮挡、对玩家无伤害、冷却与充能、落点预览。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { CONFIG, FIXED_DT } from '../src/sim/config.js';
import { LEVEL, box } from '../src/sim/level.js';
import { EVENT } from '../src/sim/events.js';
import { predictGrenade } from '../src/sim/grenade.js';
import { idle, aimAt, collectEvents } from './helpers.js';

const G = CONFIG.grenade;

/** 玩家站在 A 区出生点 */
function setup(level = LEVEL) {
  const game = createGame({ seed: 1, level });
  game.teleport(0, 12, 0);
  return game;
}

/** 按住 Q 一步再松开（抛出），返回抛出那一步的事件 */
function throwGrenade(game, aim) {
  game.step(FIXED_DT, idle({ ...aim, grenade: true }));
  game.step(FIXED_DT, idle({ ...aim }));
  return game.drainEvents();
}

/** 一直跑到出现指定事件（或超时），返回期间的全部事件（每条带上它出现在第几步） */
function until(game, aim, type, maxSeconds = 3) {
  const events = [];
  const steps = Math.round(maxSeconds / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    game.step(FIXED_DT, idle({ ...aim }));
    const batch = game.drainEvents();
    for (const e of batch) events.push({ ...e, step: i });
    if (batch.some((e) => e.type === type)) return events;
  }
  return events;
}

const entity = (game, id) => game.getEntities().find((e) => e.id === id);

test('脉冲雷：范围内的敌人眩晕 2 秒——位移为零、不造成伤害，2 秒后恢复', () => {
  const game = setup();
  // 炮手在正前方 4 米：血量 70，被炸掉 40 之后还活着，会被眩晕
  const gunner = game.spawnEnemy('gunner', 0, 8, { ready: true });
  const aim = aimAt(game, 0, 0.6, 8);
  const hpBefore = game.getState().player.hp + game.getState().player.shield;

  throwGrenade(game, aim);
  const events = until(game, aim, EVENT.GRENADE_EXPLODE);
  const explosion = events.find((e) => e.type === EVENT.GRENADE_EXPLODE);
  assert.ok(explosion, '脉冲雷应该起爆');
  assert.deepEqual(explosion.stunned, [gunner.id], '范围内的炮手应该被眩晕');
  assert.equal(
    events.find((e) => e.type === EVENT.DAMAGE && e.entityId === gunner.id).amount,
    G.damage,
    '应该受到 40 伤害',
  );
  assert.equal(gunner.hp, CONFIG.enemies.gunner.hp - G.damage);

  // ── 眩晕期间：每一步位移都是 0，玩家不掉血，敌人不出手 ──
  // 起爆发生在某一步里（那一步敌人已经不动了）；之后只要眩晕计时还没归零，就逐步核对。
  const x0 = gunner.x;
  const z0 = gunner.z;
  let stunnedSteps = 0;
  let hurt = 0;
  let attacked = 0;
  for (let i = 0; i < 600; i++) {
    const before = game.getState().player.hp + game.getState().player.shield;
    game.step(FIXED_DT, idle({ ...aim }));
    const batch = game.drainEvents();
    const moved = Math.hypot(gunner.x - x0, gunner.z - z0);
    if (gunner.stunLeft <= 0) {
      // 眩晕计时在这一步归零：这是眩晕的最后一步，敌人仍然没有行动
      assert.equal(moved, 0, '眩晕的最后一步位移仍然为零');
      break;
    }
    stunnedSteps += 1;
    assert.equal(moved, 0, '眩晕期间位移必须为零');
    hurt += batch.filter((e) => e.type === EVENT.HURT).length;
    attacked += batch.filter(
      (e) => e.type === EVENT.ENEMY_FIRE || e.type === EVENT.ENEMY_ATTACK,
    ).length;
    const after = game.getState().player.hp + game.getState().player.shield;
    assert.equal(after, before, '眩晕期间玩家不应该掉血');
  }

  assert.equal(hurt, 0, '眩晕期间不应该造成伤害');
  assert.equal(attacked, 0, '眩晕期间敌人不应该出手');
  // 不动的步数 = 起爆那一步 + stunnedSteps + 计时归零的那一步
  const stillSteps = stunnedSteps + 2;
  assert.equal(
    stillSteps,
    Math.round(G.stunTime / FIXED_DT),
    `眩晕应该正好持续 ${G.stunTime} 秒（${Math.round(G.stunTime / FIXED_DT)} 步），实际 ${stillSteps} 步`,
  );
  assert.equal(game.getState().player.hp + game.getState().player.shield, hpBefore);

  // ── 2 秒之后：恢复行动（继续后撤，并且重新开火）──
  const after = collectEvents(game, 3, idle({ ...aim }));
  assert.ok(
    Math.hypot(gunner.x - x0, gunner.z - z0) > 0.5,
    '眩晕结束后敌人应该恢复移动',
  );
  assert.ok(
    after.some((e) => e.type === EVENT.ENEMY_FIRE),
    '眩晕结束后敌人应该恢复攻击',
  );
});

test('脉冲雷：墙后的敌人不受影响', () => {
  // 在 A 区加一堵南北走向的薄墙（x 2.0–2.6，z 3–13）
  const level = {
    ...LEVEL,
    colliders: [...LEVEL.colliders, box('testWall', 'cover', 'A', 2.0, 2.6, 3, 13, 0, 2.6)],
  };
  const game = setup(level);
  const near = game.spawnEnemy('gunner', 0, 8, { ready: true });
  const far = game.spawnEnemy('gunner', 4.2, 8, { ready: true });
  // 两只都在 5 米半径内，但中间隔着墙
  assert.ok(Math.hypot(far.x - near.x, far.z - near.z) - far.radius < G.blastRadius);

  const aim = aimAt(game, 0, 0.6, 8);
  throwGrenade(game, aim);
  const events = until(game, aim, EVENT.GRENADE_EXPLODE);
  const explosion = events.find((e) => e.type === EVENT.GRENADE_EXPLODE);

  assert.ok(explosion, '脉冲雷应该起爆');
  assert.deepEqual(explosion.stunned, [near.id], '只有没被墙挡住的敌人被眩晕');
  assert.deepEqual(explosion.hit, [near.id], '墙后的敌人既不掉血也不眩晕');
  assert.equal(near.hp, CONFIG.enemies.gunner.hp - G.damage);
  assert.equal(far.hp, CONFIG.enemies.gunner.hp, '墙后的敌人不掉血');
  assert.equal(far.stunLeft, 0, '墙后的敌人不眩晕');
  assert.equal(
    events.filter((e) => e.type === EVENT.DAMAGE && e.entityId === far.id).length,
    0,
  );
});

test('脉冲雷：对玩家自己没有伤害', () => {
  const game = setup();
  const before = game.getState().player;
  // 往脚前 3 米的地面扔：玩家自己在 5 米半径内
  const aim = aimAt(game, 0, 0, 9);
  throwGrenade(game, aim);
  const events = until(game, aim, EVENT.GRENADE_EXPLODE);
  const explosion = events.find((e) => e.type === EVENT.GRENADE_EXPLODE);

  assert.ok(explosion, '脉冲雷应该起爆');
  assert.ok(
    Math.hypot(explosion.x - before.x, explosion.z - before.z) < G.blastRadius,
    '起爆点应该在玩家 5 米之内',
  );
  const after = game.getState().player;
  assert.equal(after.hp, before.hp, '生命不变');
  assert.equal(after.shield, before.shield, '护盾不变');
  assert.equal(events.filter((e) => e.type === EVENT.HURT).length, 0);
});

test('脉冲雷：碰到地面 / 墙 / 敌人后都是 0.15 秒起爆', () => {
  const surfaces = {
    ground: (game) => aimAt(game, 0, 0, 6),
    // 贴着东墙站，朝墙面扔
    world: (game) => {
      game.teleport(18.5, 12, -Math.PI / 2);
      return aimAt(game, 20, 1.5, 12);
    },
    entity: (game) => {
      game.spawnEnemy('drone', 0, 7, { ready: true });
      return aimAt(game, 0, 0.4, 7);
    },
  };

  for (const [surface, makeAim] of Object.entries(surfaces)) {
    const game = setup();
    const aim = makeAim(game);
    throwGrenade(game, aim);
    const events = until(game, aim, EVENT.GRENADE_EXPLODE);
    const landAt = events.findIndex((e) => e.type === EVENT.GRENADE_LAND);
    const explodeAt = events.findIndex((e) => e.type === EVENT.GRENADE_EXPLODE);
    assert.ok(landAt >= 0 && explodeAt > landAt, `${surface}：应该先落地再起爆`);
    assert.equal(events[landAt].surface, surface, `应该落在 ${surface} 上`);
    assert.equal(events[landAt].fuse, G.fuse);
    // LAND 出现在第 n 步，EXPLODE 出现在第 n + 9 步：落地后隔 9 个逻辑步（0.15 秒）起爆
    assert.equal(
      events[explodeAt].step - events[landAt].step,
      Math.round(G.fuse / FIXED_DT),
      `${surface}：落地到起爆应该正好 0.15 秒`,
    );
  }
});

test('脉冲雷：冷却 8 秒，一次只有 1 个充能', () => {
  const game = setup();
  const aim = aimAt(game, 0, 0, 6);

  const first = throwGrenade(game, aim);
  assert.equal(first.filter((e) => e.type === EVENT.GRENADE_THROW).length, 1, '应该抛出');
  assert.equal(game.getState().grenade.ready, false);
  assert.ok(Math.abs(game.getState().grenade.cooldownLeft - G.cooldown) < 1e-9, '冷却从 8 秒开始');

  // 立刻再扔：没有充能
  const second = throwGrenade(game, aim);
  assert.equal(second.filter((e) => e.type === EVENT.GRENADE_THROW).length, 0, '冷却中不能再扔');
  assert.equal(second.filter((e) => e.type === EVENT.GRENADE_DENIED).length, 1, '应该报冷却未好');

  // 冷却走完之前一直不行
  const waiting = collectEvents(game, G.cooldown - 0.2, idle({ ...aim }));
  assert.equal(waiting.filter((e) => e.type === EVENT.GRENADE_READY).length, 0);
  assert.equal(game.getState().grenade.ready, false);

  // 8 秒后：充能回来，可以再扔一颗
  const ready = collectEvents(game, 0.3, idle({ ...aim }));
  assert.equal(ready.filter((e) => e.type === EVENT.GRENADE_READY).length, 1, '冷却走完应该报就绪');
  assert.equal(game.getState().grenade.ready, true);
  const third = throwGrenade(game, aim);
  assert.equal(third.filter((e) => e.type === EVENT.GRENADE_THROW).length, 1, '充能回来后可以再扔');
});

test('脉冲雷：按住 Q 的落点预览与实际落点一致', () => {
  const game = setup();
  const aim = aimAt(game, 0, 0, 7);

  game.step(FIXED_DT, idle({ ...aim, grenade: true }));
  const state = game.getState();
  assert.equal(state.grenade.aiming, true, '按住 Q 时应该处于瞄准预览状态');

  const preview = { points: [], count: 0, landed: false, land: { x: 0, y: 0, z: 0 } };
  predictGrenade(state.player, state.camera, game.getColliders(), game.getEntities(), preview);
  assert.ok(preview.count > 5, '预览应该是一条弧线');
  assert.equal(preview.landed, true, '预览应该算出落点');

  // 松开
  game.step(FIXED_DT, idle({ ...aim }));
  game.drainEvents();
  const events = until(game, aim, EVENT.GRENADE_LAND);
  const land = events.find((e) => e.type === EVENT.GRENADE_LAND);
  assert.ok(land, '脉冲雷应该落地');
  assert.ok(
    Math.hypot(land.x - preview.land.x, land.y - preview.land.y, land.z - preview.land.z) < 1e-6,
    `实际落点 (${land.x.toFixed(3)}, ${land.y.toFixed(3)}, ${land.z.toFixed(3)}) 与预览 ` +
      `(${preview.land.x.toFixed(3)}, ${preview.land.y.toFixed(3)}, ${preview.land.z.toFixed(3)}) 不一致`,
  );
});

test('脉冲雷：机体损毁后不能扔', () => {
  const game = setup();
  game.hurtPlayer(999, 0, 0, 'debug');
  assert.equal(game.getState().player.dead, true);
  const events = throwGrenade(game, idle());
  assert.equal(events.filter((e) => e.type === EVENT.GRENADE_THROW).length, 0);
});
