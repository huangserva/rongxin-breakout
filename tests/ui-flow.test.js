import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFlow } from '../src/ui/flow.js';
import { createGame } from '../src/sim/game.js';
import { FIXED_DT, CONFIG } from '../src/sim/config.js';
import { EVENT } from '../src/sim/events.js';
import { createRunStats, rateRun } from '../src/ui/runStats.js';

test('菜单拒绝跳到结算，暂停与升级状态冻结模拟', () => {
  const flow = createFlow();
  const game = createGame();
  assert.equal(flow.move('menu'), true);
  assert.equal(flow.move('victory'), false);
  assert.equal(flow.move('playing'), true);
  assert.equal(flow.step(game, FIXED_DT, { moveZ: 1 }), true);
  for (const screen of ['paused', 'upgrade']) {
    assert.equal(flow.move(screen), true);
    const snapshot = game.getState();
    assert.equal(flow.step(game, FIXED_DT, { moveZ: 1, fire: true }), false);
    assert.deepEqual(game.getState(), snapshot);
    assert.equal(flow.move('playing'), true);
  }
  assert.equal(flow.move('death'), true);
  assert.equal(flow.move('menu'), true);
});

test('难度实际改变敌人生命和近战伤害，并隔离各局配置', () => {
  for (const [difficulty, health, damage] of [
    ['patrol', 0.85, 0.70], ['standard', 1, 1], ['meltdown', 1.2, 1.35],
  ]) {
    const game = createGame({ difficulty });
    const pos = game.getState().player;
    const drone = game.spawnEnemy('drone', pos.x, pos.z - 1.35, { ready: true });
    assert.equal(drone.maxHp, CONFIG.enemies.drone.hp * health);
    let hurt;
    for (let i = 0; i < 200 && !hurt; i++) {
      game.step(FIXED_DT);
      hurt = game.drainEvents().find((event) => event.type === EVENT.HURT);
    }
    assert.ok(hurt, `${difficulty} 的测试工蜂应能命中`);
    assert.equal(hurt.amount, CONFIG.enemies.drone.damage * damage);
  }
});

test('每次击发最多计一次命中，穿透、多弹丸和空击可混用', () => {
  const stats = createRunStats();
  stats.reset(10, 9);
  stats.consume([
    { type: EVENT.FIRE, pellets: [{ hit: { entityId: 'a' } }, { hit: { entityId: 'b' } }] },
    { type: EVENT.FIRE, pierce: { hits: [{ entityId: 'c' }, { entityId: 'd' }] } },
    { type: EVENT.FIRE, hit: { surface: 'world', entityId: null } },
    { type: EVENT.DESTROY, kind: 'drone', cause: 'shot' },
    { type: EVENT.DESTROY, kind: 'roller', cause: 'self' },
  ], 16);
  stats.consume([{ type: EVENT.DESTROY, kind: 'gunner', cause: 'blast' }], 18);
  const snapshot = stats.snapshot({ time: 19, kills: 11 });
  assert.equal(snapshot.time, 9);
  assert.equal(snapshot.kills, 2);
  assert.equal(snapshot.accuracy, 2 / 3);
  assert.equal(snapshot.maxStreak, 2);
  assert.equal(snapshot.upgrades, null);
  assert.equal(rateRun(snapshot), 'S');
  assert.equal(rateRun({ time: 420, damage: 200, accuracy: 0.52 }), 'A');
  assert.equal(rateRun({ time: 600, damage: 300, accuracy: 0.34 }), 'B');
  assert.equal(rateRun({ time: 900, damage: 100, accuracy: 0.8 }), 'C');
  assert.equal(rateRun({ time: 30, damage: 0, accuracy: null }), null);
});


test('正式导演等待引导结束，并按难度限制同时在场的敌人', () => {
  const limit = CONFIG.director.maxAlive;
  for (const difficulty of ['standard', 'meltdown']) {
    const game = createGame({ waves: true, training: true, difficulty });
    for (let i = 0; i < 3 / FIXED_DT; i++) game.step(FIXED_DT);
    assert.equal(game.getDirector().phase, 'idle');
    assert.equal(game.getState().aliveEnemies, 0);
    game.finishTraining();
    while (game.getDirector().phase !== 'wave' && game.getTick() <= 6 / FIXED_DT) game.step(FIXED_DT);
    assert.equal(game.getDirector().phase, 'wave');
    for (let i = 0; i < limit; i++) game.spawnEnemy('drone', 0, -12);
    game.step(FIXED_DT);
    const { aliveEnemies } = game.getState();
    if (difficulty === 'standard') assert.equal(aliveEnemies, limit);
    else assert.ok(aliveEnemies > limit && aliveEnemies <= limit + 4);
  }
});
