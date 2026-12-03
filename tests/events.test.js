/**
 * 事件队列：开火 / 命中 / 伤害 / 击毁 / 换弹 / 空仓 / 闪避 / 重生。
 *
 * 事件是表现层与音频层的唯一输入，所以这里逐项核对「事件内容够不够用」：
 * 开火事件数必须等于消耗的弹药数，命中事件必须带命中点和法线。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { CONFIG, FIXED_DT } from '../src/sim/config.js';
import { EVENT } from '../src/sim/events.js';
import { idle, aimAt, freezeEntity, collectEvents } from './helpers.js';

const W = CONFIG.weapon;

function setup(targetX = -5, targetZ = 0) {
  const game = createGame({ seed: 1, targets: true });
  game.teleport(0, 12, 0);
  freezeEntity(game, 'target-1', targetX, targetZ);
  const target = game.getEntities().find((e) => e.id === 'target-1');
  return { game, target };
}

/** 数字数组是否全部有限 */
function allFinite(...values) {
  return values.every((v) => Number.isFinite(v));
}

test('开火事件数等于消耗的弹药数', () => {
  const { game, target } = setup();
  const aim = aimAt(game, target.x, 1.0, target.z);
  const before = game.getWeapon().magazine;

  const events = collectEvents(game, 2, idle({ ...aim, fire: true }));
  const fires = events.filter((e) => e.type === EVENT.FIRE);

  const after = game.getWeapon().magazine;
  const consumed = before - after;
  assert.ok(consumed > 0, '应该消耗了弹药');
  assert.equal(fires.length, consumed, `开火事件 ${fires.length} 个，消耗弹药 ${consumed} 发`);
  assert.equal(game.getWeapon().shotsFired, consumed);
  // 2 秒 × 9 发/秒 = 18 发
  assert.ok(Math.abs(consumed - 18) <= 1, `2 秒应该打 18 发左右，实际 ${consumed}`);
});

test('开火事件带枪口位置、方向、扩散与命中结果', () => {
  const { game, target } = setup();
  const aim = aimAt(game, target.x, 1.0, target.z);
  const events = collectEvents(game, 0.3, idle({ ...aim, fire: true }));
  const fires = events.filter((e) => e.type === EVENT.FIRE);
  assert.ok(fires.length >= 2);

  for (const f of fires) {
    assert.equal(f.weaponId, W.id);
    assert.ok(allFinite(f.muzzle.x, f.muzzle.y, f.muzzle.z), '枪口坐标必须是有限数');
    assert.ok(f.muzzle.y > 0.5 && f.muzzle.y < 2, `枪口高度 ${f.muzzle.y} 不合理`);
    assert.ok(allFinite(f.dir.x, f.dir.y, f.dir.z), '方向必须是有限数');
    const len = Math.hypot(f.dir.x, f.dir.y, f.dir.z);
    assert.ok(Math.abs(len - 1) < 1e-9, `方向应该是单位向量，长度 ${len}`);
    assert.ok(f.spreadDeg > 0 && f.spreadDeg <= W.spread.maxDeg, `扩散 ${f.spreadDeg} 不在范围内`);
    // 枪口在玩家身前：玩家朝 -Z，枪口 z 应该比玩家 z 小
    const p = game.getState().player;
    assert.ok(f.muzzle.z < p.z, '枪口应该在玩家前方');
  }
});

test('命中事件带命中点、法线与被命中对象类型', () => {
  const { game, target } = setup();
  const aim = aimAt(game, target.x, 1.0, target.z);
  const events = collectEvents(game, 0.3, idle({ ...aim, fire: true }));
  const hits = events.filter((e) => e.type === EVENT.HIT);
  assert.ok(hits.length >= 2, '应该有命中事件');

  for (const h of hits) {
    // 命中点
    assert.ok(h.point && allFinite(h.point.x, h.point.y, h.point.z), '命中点必须是有限数');
    // 法线
    assert.ok(h.normal && allFinite(h.normal.x, h.normal.y, h.normal.z), '法线必须是有限数');
    const nlen = Math.hypot(h.normal.x, h.normal.y, h.normal.z);
    assert.ok(Math.abs(nlen - 1) < 1e-9, `法线应该是单位向量，长度 ${nlen}`);
    // 被命中对象类型
    assert.ok(
      ['world', 'ground', 'entity'].includes(h.surface),
      `未知的命中表面类型：${h.surface}`,
    );
    assert.ok(typeof h.kind === 'string' && h.kind.length > 0, '应该带被命中对象的类型');
    if (h.surface === 'entity') {
      assert.equal(h.entityId, 'target-1');
      assert.equal(h.kind, 'target');
    } else {
      assert.equal(h.entityId, null);
    }
  }

  // 打在靶机上的那几发：法线应该大致朝向玩家（圆柱侧面法线是径向的）
  const onTarget = hits.filter((h) => h.surface === 'entity');
  assert.ok(onTarget.length > 0, '应该有打在靶机上的命中');
  for (const h of onTarget) {
    assert.ok(
      Math.abs(h.normal.y) < 0.01,
      `打在靶机侧面上，法线 y 分量应该接近 0，实际 ${h.normal.y}`,
    );
  }
});

test('命中点与开火事件的枪口、方向自洽（落在射线上）', () => {
  const { game, target } = setup();
  const aim = aimAt(game, target.x, 1.0, target.z);
  const events = collectEvents(game, 0.3, idle({ ...aim, fire: true }));

  // 事件按顺序推入：fire 在 hit 之前
  const firstFire = events.findIndex((e) => e.type === EVENT.FIRE);
  const firstHit = events.findIndex((e) => e.type === EVENT.HIT);
  assert.ok(firstFire >= 0 && firstHit > firstFire, '命中事件应该排在开火事件之后');

  const fire = events[firstFire];
  const hit = events[firstHit];
  const dx = hit.point.x - fire.muzzle.x;
  const dy = hit.point.y - fire.muzzle.y;
  const dz = hit.point.z - fire.muzzle.z;
  const dist = Math.hypot(dx, dy, dz);
  assert.ok(dist > 1 && dist <= W.range + 1e-6, `命中距离 ${dist} 不合理`);
  // 命中点应该落在弹道方向上
  const dot = (dx * fire.dir.x + dy * fire.dir.y + dz * fire.dir.z) / dist;
  assert.ok(Math.abs(dot - 1) < 1e-6, `命中点不在弹道方向上，夹角余弦 ${dot}`);
});

test('伤害与击毁事件：击毁事件带实体 id 与位置', () => {
  const { game, target } = setup();
  const aim = aimAt(game, target.x, 1.0, target.z);
  const events = collectEvents(game, 1, idle({ ...aim, fire: true }));

  const damage = events.filter((e) => e.type === EVENT.DAMAGE);
  const destroy = events.filter((e) => e.type === EVENT.DESTROY);

  assert.equal(damage.length, 5, '60 血 / 12 伤害 = 5 次伤害');
  for (const d of damage) {
    assert.equal(d.entityId, 'target-1');
    assert.equal(d.amount, W.damage);
    assert.ok(d.hpLeft >= 0 && d.hpLeft < target.maxHp);
    assert.ok(allFinite(d.point.x, d.point.y, d.point.z));
  }
  assert.equal(destroy.length, 1, '应该正好击毁一次');
  assert.equal(destroy[0].entityId, 'target-1');
  assert.ok(allFinite(destroy[0].x, destroy[0].z), '击毁事件应该带实体位置');
  // 顺序：最后一次伤害 → 击毁
  const lastDamage = events.map((e) => e.type).lastIndexOf(EVENT.DAMAGE);
  const destroyAt = events.map((e) => e.type).indexOf(EVENT.DESTROY);
  assert.ok(destroyAt > lastDamage, '击毁事件应该排在最后一次伤害之后');
  assert.equal(damage[damage.length - 1].killed, true);
  assert.equal(damage[0].killed, false);
});

test('换弹开始与完成事件、空仓事件', () => {
  const { game } = setup();
  const input = idle({ aimPitch: 0.8, fire: true });

  const events = [];
  const steps = Math.round(7 / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    game.step(FIXED_DT, input);
    for (const e of game.drainEvents()) events.push({ ...e, step: i });
    if (events.some((e) => e.type === EVENT.RELOAD_END)) break;
  }

  const starts = events.filter((e) => e.type === EVENT.RELOAD_START);
  const ends = events.filter((e) => e.type === EVENT.RELOAD_END);
  const dry = events.filter((e) => e.type === EVENT.DRY_FIRE);

  assert.equal(starts.length, 1, '应该正好一次换弹开始');
  assert.equal(ends.length, 1, '应该正好一次换弹完成');
  assert.equal(dry.length, 1, '弹匣打空应该报一次空仓');
  assert.equal(starts[0].duration, W.reloadTime);
  assert.equal(ends[0].magazineSize, W.magazineSize);

  // 空仓在换弹开始之前
  assert.ok(dry[0].step <= starts[0].step, '空仓事件应该不晚于换弹开始');
  // 换弹完成在换弹开始之后 1.4 秒
  const reloadSeconds = (ends[0].step - starts[0].step + 1) * FIXED_DT;
  assert.ok(
    Math.abs(reloadSeconds - W.reloadTime) <= 2 * FIXED_DT,
    `换弹用时 ${reloadSeconds.toFixed(3)} 秒`,
  );
});

test('闪避事件只在真正触发时产生', () => {
  const game = createGame({ seed: 1, targets: true });
  game.teleport(0, 0, 0);

  // 冷却期间反复按：只有第一次产生事件
  const events = collectEvents(game, 1.0, idle({ dodge: true }));
  const dodge = events.filter((e) => e.type === EVENT.DODGE);
  assert.equal(dodge.length, 1, `1 秒内按着不放应该只触发一次，实际 ${dodge.length} 次`);
  assert.ok(allFinite(dodge[0].dirX, dodge[0].dirZ));
});

test('重置后事件队列是空的；不推进逻辑就不会产生事件', () => {
  const game = createGame({ seed: 1, targets: true });
  assert.equal(game.drainEvents().length, 0, '新开一局不应该有事件');
  game.step(FIXED_DT, idle({ fire: true }));
  const first = game.drainEvents();
  assert.ok(first.length > 0, '开火应该产生事件');
  assert.equal(game.drainEvents().length, 0, 'drain 之后队列应该清空');
  // drain 返回的是快照，再取一次拿不到旧事件
  const again = game.drainEvents();
  assert.equal(again.length, 0);
});

test('同一串输入产生的事件序列完全一致（确定性）', () => {
  function play() {
    const game = createGame({ seed: 42, targets: true });
    game.teleport(0, 12, 0);
    const out = [];
    for (let i = 0; i < 120; i++) {
      game.step(
        FIXED_DT,
        idle({
          aimYaw: 0.3,
          aimPitch: -0.05,
          fire: i % 3 !== 0,
          dodge: i === 10 || i === 100,
        }),
      );
      for (const e of game.drainEvents()) out.push(e);
    }
    return out;
  }
  const a = play();
  const b = play();
  assert.ok(a.length > 5, '应该产生了不少事件');
  assert.deepEqual(a, b);
});
