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

test('演示再开一局后，机器人读取新局的状态', () => {
  const previous = createGame();
  const bot = createAutopilot(previous);
  previous.hurtPlayer(10000, 0, 9);
  assert.equal(bot.sample().moveZ, undefined);
  const next = createGame();
  bot.resetRoute(next);
  const input = bot.sample();
  assert.ok(Math.hypot(input.moveX, input.moveZ) > 0);
});

for (const seed of [undefined, 42]) {
  test(`演示用${seed ?? '默认'}种子清完六波、选卡两次并实走至 C 区击败三阶段 Boss`, () => {
    const game = createGame({ seed, waves: true, god: true });
    const bot = createAutopilot(game, seed === 42 ? 'perfect' : 'demo');
    const regions = [];
    const guns = new Set();
    const gates = [];
    const phases = [];
    let defeats = 0;
    let waves = 0;
    let upgrades = 0;
    let grenades = 0;
    for (let i = 0; i < 540 / FIXED_DT && !game.getDirector().victory; i++) {
      const { phase, offer } = game.getDirector();
      if (phase === 'upgrade') assert.ok(game.chooseUpgrade(bot.chooseUpgrade(offer)));
      game.step(FIXED_DT, bot.sample(FIXED_DT));
      for (const event of game.drainEvents()) {
        if (event.type === EVENT.BOSS_PHASE_SHIFT) phases.push(event.phase);
        if (event.type === EVENT.BOSS_DEFEAT) defeats += 1;
        if (event.type === EVENT.ZONE_ENTER) regions.push(event.zone);
        if (event.type === EVENT.FIRE) guns.add(event.weaponId);
        if (event.type === EVENT.WAVE_CLEARED) waves += 1;
        if (event.type === EVENT.UPGRADE_PICKED) upgrades += 1;
        if (event.type === EVENT.GRENADE_THROW) grenades += 1;
        if (event.type === EVENT.GATE_OPEN) gates.push(event.nextZone);
      }
    }
    assert.equal(game.getDirector().victory, true);
    assert.deepEqual(regions, ['A', 'B', 'C']);
    assert.deepEqual(phases, [2, 3]);
    assert.equal(defeats, 1);
    assert.deepEqual(gates, ['B', 'C']);
    assert.equal(waves, 6);
    assert.equal(upgrades, 2);
    assert.deepEqual([...guns].sort(), ['pulseRifle', 'railCannon', 'slagShotgun']);
    assert.ok(grenades > 0);
  });
}
