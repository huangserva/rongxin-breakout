/**
 * 靶机与可受伤实体：数量与运动方式、生命值、受伤、死亡、移除、原位重生。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { CONFIG, FIXED_DT } from '../src/sim/config.js';
import { circleHitsAny } from '../src/sim/collision.js';
import { castRay } from '../src/sim/ray.js';
import { idle, aimAt, freezeEntity, collectEvents, run } from './helpers.js';

const T = CONFIG.target;

test('A 区有 6 个靶机：3 个固定、2 个沿直线来回平移、1 个绕圈，生命值都是 60', () => {
  const game = createGame({ seed: 1, targets: true });
  const entities = game.getEntities();

  assert.equal(entities.length, 6, `靶机数量 ${entities.length}，应为 6`);

  const staticOnes = entities.filter((e) => e.motion.type === 'static');
  const lineOnes = entities.filter((e) => e.motion.type === 'line');
  const circleOnes = entities.filter((e) => e.motion.type === 'circle');
  assert.equal(staticOnes.length, 3, '应该 3 个固定靶机');
  assert.equal(lineOnes.length, 2, '应该 2 个平移靶机');
  assert.equal(circleOnes.length, 1, '应该 1 个绕圈靶机');

  for (const e of entities) {
    assert.equal(e.hp, 60, `${e.id} 生命值 ${e.hp}，应为 60`);
    assert.equal(e.maxHp, 60);
    assert.equal(e.kind, 'target');
    assert.equal(e.faction, 'neutral');
    assert.ok(e.radius > 0 && e.height > 0, '应该有半径与高度');
    assert.equal(e.alive, true);
    assert.equal(e.dead, false);
    assert.equal(e.removed, false);
  }

  // 全部在 A 区，且不与任何碰撞体重叠（靶机不参与玩家碰撞，但摆放要合理）
  const colliders = game.getColliders();
  for (const e of entities) {
    assert.ok(
      Math.abs(e.x) <= 20 && Math.abs(e.z) <= 18,
      `${e.id} 在 (${e.x}, ${e.z})，不在 A 区内`,
    );
    assert.ok(
      !circleHitsAny(e.x, e.z, e.radius, e.height, colliders),
      `${e.id} 在 (${e.x}, ${e.z}) 与碰撞体重叠`,
    );
  }
});

test('平移靶机：速度 3 米/秒，沿直线在两端之间来回', () => {
  const game = createGame({ seed: 1, targets: true });
  const e = game.getEntities().find((item) => item.motion.type === 'line');
  const m = e.motion;
  const len = Math.hypot(m.bx - m.ax, m.bz - m.az);

  // 记录一小段轨迹
  const samples = [];
  for (let i = 0; i < Math.round(2 / FIXED_DT); i++) {
    game.step(FIXED_DT, idle());
    samples.push({ x: e.x, z: e.z });
  }

  // 速度
  let total = 0;
  for (let i = 1; i < samples.length; i++) {
    total += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].z - samples[i - 1].z);
  }
  const speed = total / (2 - FIXED_DT);
  assert.ok(Math.abs(speed - T.moverSpeed) < 0.01, `平移速度 ${speed.toFixed(4)}，应为 ${T.moverSpeed}`);

  // 始终在 a–b 这条线段上
  for (const s of samples) {
    const t = ((s.x - m.ax) * (m.bx - m.ax) + (s.z - m.az) * (m.bz - m.az)) / (len * len);
    assert.ok(t >= -1e-6 && t <= 1 + 1e-6, `跑出了线段：t = ${t}`);
    // 到直线的垂直距离
    const perp =
      Math.abs((s.x - m.ax) * (m.bz - m.az) - (s.z - m.az) * (m.bx - m.ax)) / len;
    assert.ok(perp < 1e-6, `偏离直线 ${perp} 米`);
  }

  // 跑足够久会折返：方向会翻转
  let flips = 0;
  let prev = m.dir;
  for (let i = 0; i < Math.round((len * 2.2) / T.moverSpeed / FIXED_DT); i++) {
    game.step(FIXED_DT, idle());
    if (m.dir !== prev) {
      flips += 1;
      prev = m.dir;
    }
  }
  assert.ok(flips >= 2, `跑两个来回应该折返至少 2 次，实际 ${flips} 次`);
});

test('绕圈靶机：线速度 3 米/秒，轨迹是圆', () => {
  const game = createGame({ seed: 1, targets: true });
  const e = game.getEntities().find((item) => item.motion.type === 'circle');
  const m = e.motion;

  const samples = [];
  for (let i = 0; i < Math.round(2 / FIXED_DT); i++) {
    game.step(FIXED_DT, idle());
    samples.push({ x: e.x, z: e.z });
    const r = Math.hypot(e.x - m.cx, e.z - m.cz);
    assert.ok(Math.abs(r - m.r) < 1e-6, `离圆心 ${r}，应为 ${m.r}`);
  }

  let total = 0;
  for (let i = 1; i < samples.length; i++) {
    total += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].z - samples[i - 1].z);
  }
  const speed = total / (2 - FIXED_DT);
  // 折线逼近圆弧，线速度会略小于圆弧速度，容差放到 1%
  assert.ok(
    Math.abs(speed - T.moverSpeed) < T.moverSpeed * 0.01,
    `绕圈线速度 ${speed.toFixed(4)}，应为 ${T.moverSpeed}`,
  );
});

test('固定靶机不动', () => {
  const game = createGame({ seed: 1, targets: true });
  const statics = game.getEntities().filter((e) => e.motion.type === 'static');
  const before = statics.map((e) => ({ x: e.x, z: e.z }));
  run(game, 3, idle());
  statics.forEach((e, i) => {
    assert.equal(e.x, before[i].x, `${e.id} 动了`);
    assert.equal(e.z, before[i].z, `${e.id} 动了`);
  });
});

test('生命归零 → 进入死亡状态 → 1 秒后移除 → 3 秒后原位重生', () => {
  const game = createGame({ seed: 1, targets: true });
  game.teleport(0, 12, 0);
  freezeEntity(game, 'target-1', -5, 0);
  const target = game.getEntities().find((e) => e.id === 'target-1');
  const aim = aimAt(game, target.x, 1.0, target.z);

  // 打到击毁为止
  let destroyStep = -1;
  const steps = Math.round(1 / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    game.step(FIXED_DT, idle({ ...aim, fire: true }));
    for (const ev of game.drainEvents()) {
      if (ev.type === 'destroy') destroyStep = i;
    }
    if (destroyStep >= 0) break;
  }
  assert.ok(destroyStep >= 0, '靶机没有被击毁');

  // 击毁那一刻：死亡状态、还能存在
  assert.equal(target.alive, false);
  assert.equal(target.dead, true);
  assert.equal(target.removed, false);
  assert.equal(target.hp, 0);

  // 击毁后不再接受伤害，也不再被射线命中
  const origin = { x: target.x, y: 1, z: target.z + 5 };
  const dir = { x: 0, y: 0, z: -1 };
  assert.equal(castRay(origin, dir, [], [target], 80), null, '死掉的靶机不应该再被命中');

  // 位置冻结在击毁处
  const deadX = target.x;
  const deadZ = target.z;
  run(game, 0.5, idle());
  assert.equal(target.x, deadX, '死亡期间不应该移动');
  assert.equal(target.z, deadZ);
  assert.equal(target.dead, true, '0.5 秒时应该还在死亡状态');
  assert.equal(target.removed, false);

  // 1 秒后移除
  run(game, 0.6, idle());
  assert.equal(target.removed, true, `死亡 ${target.deadTime.toFixed(3)} 秒后应该已移除`);
  assert.equal(target.alive, false);

  // 3 秒后原位重生
  let spawnStep = -1;
  for (let i = 0; i < Math.round(3 / FIXED_DT); i++) {
    game.step(FIXED_DT, idle());
    for (const ev of game.drainEvents()) {
      if (ev.type === 'spawn' && ev.entityId === 'target-1') spawnStep = i;
    }
    if (spawnStep >= 0) break;
  }
  assert.ok(spawnStep >= 0, '靶机没有重生');
  const totalAfterDestroy = 0.5 + 0.6 + spawnStep * FIXED_DT;
  assert.ok(
    Math.abs(totalAfterDestroy - T.respawnTime) <= 2 * FIXED_DT,
    `击毁到重生用了 ${totalAfterDestroy.toFixed(3)} 秒，应为 ${T.respawnTime} 秒`,
  );

  assert.equal(target.alive, true);
  assert.equal(target.dead, false);
  assert.equal(target.removed, false);
  assert.equal(target.hp, target.maxHp, '重生后生命值应该回满');
  assert.equal(target.x, deadX, '应该在原位重生');
  assert.equal(target.z, deadZ);
});

test('移动靶机被击毁后停在原位，重生后继续运动', () => {
  const game = createGame({ seed: 1, targets: true });
  const mover = game.getEntities().find((e) => e.motion.type === 'line');
  const id = mover.id;

  // 先让它跑一会儿
  run(game, 0.5, idle());
  const atDeath = { x: mover.x, z: mover.z };

  // 直接扣血到死（用 damageEntity 的等价路径：这里用 placeEntity 改状态模拟已被击毁）
  game.placeEntity(id, mover.x, mover.z, { hp: 0, alive: false, dead: true, deadTime: 0 });
  run(game, 3.2, idle());

  assert.equal(mover.alive, true, '应该已经重生');
  assert.ok(
    Math.hypot(mover.x - atDeath.x, mover.z - atDeath.z) > 0.01,
    '重生后应该继续运动',
  );
});

test('可受伤实体：受伤、记录受击时刻与次数', () => {
  const game = createGame({ seed: 1, targets: true });
  game.teleport(0, 12, 0);
  freezeEntity(game, 'target-1', -5, 0);
  const target = game.getEntities().find((e) => e.id === 'target-1');
  const aim = aimAt(game, target.x, 1.0, target.z);

  assert.equal(target.lastHitTick, -1, '一开始没挨过打');

  game.step(FIXED_DT, idle({ ...aim, fire: true }));
  assert.equal(target.hp, 48, '一发应该扣 12');
  assert.equal(target.lastHitTick, 0, '应该记下受击发生在第几步');
  assert.equal(target.hitCount, 1);

  game.step(FIXED_DT, idle({ ...aim }));
  assert.equal(target.hp, 48, '不开火不应该掉血');
});

test('靶机不参与玩家碰撞：玩家可以从它身边走过', () => {
  const game = createGame({ seed: 1, targets: true });
  freezeEntity(game, 'target-1', 0, 5);
  game.teleport(0, 8, 0);

  // 朝靶机走 1 秒（6.5 米），应该直接穿过它
  const before = game.getState().player;
  run(game, 1, idle({ moveZ: 1 }));
  const after = game.getState().player;
  assert.ok(before.z - after.z > 6, `应该走过靶机，实际只走了 ${(before.z - after.z).toFixed(2)} 米`);
});
