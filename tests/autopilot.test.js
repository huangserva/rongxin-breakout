import assert from 'node:assert/strict';
import test from 'node:test';
import { createAutopilot } from '../src/demo/autopilot.js';
import { angleDelta } from '../src/sim/camera.js';
import { FIXED_DT } from '../src/sim/config.js';
import { EVENT } from '../src/sim/events.js';
import { createGame } from '../src/sim/game.js';
import { collectEvents } from './helpers.js';

test('机器人有最大转速，通过固定步长输入移动、开火并击毁敌人', () => {
  const game = createGame({ spawn: false });
  game.teleport(0, 12, Math.PI);
  game.spawnEnemy('drone', 0, 2, { ready: true });
  const bot = createAutopilot(game);
  const before = game.getState();
  const first = bot.sample(FIXED_DT);
  assert.ok(Math.abs(angleDelta(before.player.yaw, first.aimYaw)) <= 2.8 * FIXED_DT + 1e-9);
  assert.equal(first.fire, false);
  assert.deepEqual(game.getState(), before);
  const events = collectEvents(game, 10, () => bot.sample(FIXED_DT));
  assert.ok(events.some((event) => event.type === EVENT.FIRE));
  assert.ok(events.some((event) => event.type === EVENT.DESTROY && event.cause === 'shot'));
  assert.ok(Math.hypot(game.getState().player.x, game.getState().player.z - 12) > 1);
});

test('机器人遇到空弹匣会走公开的换弹输入', () => {
  const game = createGame({ spawn: false });
  game.getWeapon().magazine = 0;
  const bot = createAutopilot(game);
  const events = collectEvents(game, 4, () => bot.sample(FIXED_DT));
  assert.ok(events.some((event) => event.type === EVENT.RELOAD_START));
  assert.ok(events.some((event) => event.type === EVENT.RELOAD_END));
  assert.ok(game.getState().weapon.magazine > 0);
});

test('近处滚雷预警触发闪避，阵亡后不再开火', () => {
  const game = createGame({ spawn: false });
  game.teleport(0, 12, 0);
  const enemy = game.spawnEnemy('roller', 0, 9, { ready: true });
  game.placeEntity(enemy.id, 0, 9, { ai: { ...enemy.ai, state: 'arm', t: 0.3 } });
  const bot = createAutopilot(game);
  assert.equal(bot.sample(FIXED_DT).dodge, true);
  game.step(FIXED_DT, bot.sample(FIXED_DT));
  assert.ok(game.drainEvents().some((event) => event.type === EVENT.DODGE));
  const defeated = createGame({ spawn: false });
  defeated.hurtPlayer(10000, 0, 9);
  assert.equal(defeated.getState().player.dead, true);
  assert.ok(!createAutopilot(defeated).sample(FIXED_DT).fire);
});

test('演示按 A、B、C 顺序实走并使用三把枪和脉冲雷', () => {
  const game = createGame({ seed: 42, spawn: true });
  const bot = createAutopilot(game);
  const regions = [];
  const guns = new Set();
  let grenadeInCore = false;
  for (let i = 0; i < 55 / FIXED_DT; i++) {
    game.step(FIXED_DT, bot.sample(FIXED_DT));
    const { zone, player } = game.getState();
    assert.equal(player.dead, false);
    if (zone.kind === 'zone' && zone.id !== regions.at(-1)) regions.push(zone.id);
    for (const event of game.drainEvents()) {
      if (event.type === EVENT.FIRE) guns.add(event.weaponId);
      if (event.type === EVENT.GRENADE_THROW && zone.id === 'C') grenadeInCore = true;
    }
  }
  assert.deepEqual(regions, ['A', 'B', 'C']);
  assert.deepEqual([...guns].sort(), ['pulseRifle', 'railCannon', 'slagShotgun']);
  assert.equal(grenadeInCore, true);
});
