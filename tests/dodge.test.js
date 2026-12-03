/**
 * 闪避冲刺：位移、朝墙不穿墙、冷却、无敌标记、方向。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { CONFIG, FIXED_DT } from '../src/sim/config.js';
import { idle, playerPenetrates, collectEvents } from './helpers.js';

const D = CONFIG.dodge;

/** 玩家放在 A 区中轴线上（前后左右都空），朝 -Z */
function setup(x = 0, z = 0) {
  const game = createGame({ seed: 1 });
  game.teleport(x, z, 0);
  return game;
}

test('闪避位移在 5–6 米之间，方向是当前移动方向', () => {
  // 没有移动输入：朝身后（+Z）冲
  const game = setup(0, 0);
  const before = game.getState().player;

  const events = collectEvents(game, D.duration + 0.05, (i) => idle({ dodge: i === 0 }));
  const dodgeEvents = events.filter((e) => e.type === 'dodge');
  assert.equal(dodgeEvents.length, 1, '应该只触发一次闪避');

  const after = game.getState().player;
  const moved = Math.hypot(after.x - before.x, after.z - before.z);
  assert.ok(moved >= 5 && moved <= 6, `位移 ${moved.toFixed(3)} 米，不在 5–6 米之间`);
  assert.ok(Math.abs(moved - D.distance) < 0.02, `位移 ${moved.toFixed(4)}，应约为 ${D.distance}`);
  // 身后是 +Z
  assert.ok(after.z - before.z > 5.4, `应该朝 +Z 冲，实际 dz = ${(after.z - before.z).toFixed(3)}`);
  assert.ok(Math.abs(after.x - before.x) < 1e-9, '不应该有横向位移');

  // 有移动输入：朝移动方向冲（按 D = 屏幕右方 = +X）。
  // 起点放在 (-6, -5)：这一行的横向通道没有掩体（z = -5 避开了所有掩体的占地）
  const g2 = setup(-6, -5);
  const b2 = g2.getState().player;
  collectEvents(g2, D.duration + 0.05, (i) => idle({ moveX: 1, dodge: i === 0 }));
  const a2 = g2.getState().player;
  assert.ok(
    a2.x - b2.x > 5.4,
    `按 D 应该朝 +X 冲 5.5 米，实际 dx = ${(a2.x - b2.x).toFixed(3)}`,
  );
  assert.ok(Math.abs(a2.z - b2.z) < 1e-9);
});

test('冲刺持续 0.32 秒，之后恢复正常移动', () => {
  const game = setup(0, 0);
  let activeSteps = 0;
  const steps = Math.round(0.6 / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    game.step(FIXED_DT, idle({ dodge: i === 0 }));
    if (game.getState().dodge.active) activeSteps += 1;
  }
  const seconds = activeSteps * FIXED_DT;
  assert.ok(
    Math.abs(seconds - D.duration) <= 2 * FIXED_DT,
    `冲刺持续 ${seconds.toFixed(3)} 秒，应为 ${D.duration} 秒`,
  );
  assert.equal(game.getState().dodge.active, false, '0.6 秒后不应该还在冲刺');
});

test('朝墙闪避不会穿墙', () => {
  // A 区南墙内表面在 z = 18，玩家半径 0.5 → 最远到 z = 17.5
  const game = setup(0, 16);
  const before = game.getState().player;

  collectEvents(game, D.duration + 0.1, (i) => idle({ moveZ: -1, dodge: i === 0 }), (i, s) => {
    assert.ok(!playerPenetrates(game, s), `第 ${i} 步穿墙了，位置 (${s.player.x}, ${s.player.z})`);
  });

  const after = game.getState().player;
  assert.ok(after.z <= 17.5 + 1e-6, `穿墙了：z = ${after.z}`);
  assert.ok(Math.abs(after.z - 17.5) < 0.02, `应该停在墙边 z = 17.5，实际 ${after.z}`);
  assert.ok(
    Math.hypot(after.x - before.x, after.z - before.z) < D.distance,
    '被墙挡住时位移应该小于 5.5 米',
  );

  // 斜着朝墙角冲：也不穿墙
  const g2 = setup(15, 13);
  collectEvents(g2, D.duration + 0.1, (i) => idle({ moveX: 1, moveZ: -1, dodge: i === 0 }), (i, s) => {
    assert.ok(!playerPenetrates(g2, s), `朝墙角冲时第 ${i} 步穿墙了`);
  });
  const a2 = g2.getState().player;
  assert.ok(a2.x <= 20 - 0.5 + 1e-6, `越过东墙：x = ${a2.x}`);
  assert.ok(a2.z <= 18 - 0.5 + 1e-6, `越过南墙：z = ${a2.z}`);
});

test('冷却 1.2 秒：冷却期间再次按下无效', () => {
  const game = setup(0, 0);

  // 第 0 步按下
  game.step(FIXED_DT, idle({ dodge: true }));
  assert.equal(game.getState().dodge.count, 1);

  // 冷却期间反复按：次数不应该增加
  const cooldownSteps = Math.round((D.cooldown - 0.1) / FIXED_DT);
  for (let i = 0; i < cooldownSteps; i++) {
    game.step(FIXED_DT, idle({ dodge: true }));
  }
  assert.equal(game.getState().dodge.count, 1, '冷却期间再按不应该触发');
  assert.ok(game.getState().dodge.cooldownLeft > 0, '此时应该还在冷却');

  // 冷却走完后再按：应该触发第二次（按到触发的那一步为止）
  let triggeredAt = -1;
  for (let i = 0; i < Math.round(0.3 / FIXED_DT); i++) {
    game.step(FIXED_DT, idle({ dodge: true }));
    if (game.getState().dodge.count === 2) {
      triggeredAt = i;
      break;
    }
  }
  assert.ok(triggeredAt >= 0, '冷却结束后再按应该触发第二次');
  assert.ok(
    Math.abs(triggeredAt * FIXED_DT - (D.cooldown - cooldownSteps * FIXED_DT)) <= 2 * FIXED_DT,
    `第二次触发在按下后 ${(triggeredAt * FIXED_DT).toFixed(3)} 秒，冷却应为 ${D.cooldown} 秒`,
  );

  // 冷却从按下那一刻起算：触发的那一步结束时，冷却刚好是满的（下一步才开始递减）
  const state = game.getState();
  assert.ok(
    Math.abs(state.dodge.cooldownLeft - D.cooldown) < 1e-6,
    `冷却剩余 ${state.dodge.cooldownLeft}，应为 ${D.cooldown}`,
  );
});

test('无敌标记：起步后持续 0.25 秒', () => {
  const game = setup(0, 0);

  let invulnerableSteps = 0;
  let firstStep = -1;
  let lastStep = -1;
  const steps = Math.round(0.6 / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    game.step(FIXED_DT, idle({ dodge: i === 0 }));
    if (game.getState().player.invulnerable) {
      invulnerableSteps += 1;
      if (firstStep < 0) firstStep = i;
      lastStep = i;
    }
  }

  assert.equal(firstStep, 0, '按下的那一步就应该无敌');
  const seconds = invulnerableSteps * FIXED_DT;
  assert.ok(
    Math.abs(seconds - D.invulnerableTime) <= 2 * FIXED_DT,
    `无敌持续 ${seconds.toFixed(3)} 秒，应为 ${D.invulnerableTime} 秒`,
  );
  // 无敌比冲刺短：冲刺 0.32 秒，无敌只有 0.25 秒
  assert.ok(
    D.invulnerableTime < D.duration,
    '无敌时间应该比冲刺时间短（冲刺后段不无敌）',
  );
  // 冲刺结束后无敌必须已经结束
  const end = game.getState();
  assert.equal(end.dodge.active, false);
  assert.equal(end.player.invulnerable, false);
});

test('冲刺期间接管移动：不会和走路叠加成更远的距离', () => {
  // 一直按着 W + 冲刺：位移应该仍然是 5.5 米左右，而不是 5.5 + 6.5 × 0.32
  const game = setup(0, 0);
  const before = game.getState().player;
  collectEvents(game, D.duration + 0.05, (i) => idle({ moveZ: 1, dodge: i === 0 }));
  const after = game.getState().player;
  const moved = Math.hypot(after.x - before.x, after.z - before.z);
  assert.ok(moved >= 5 && moved <= 6, `边走边冲刺位移 ${moved.toFixed(3)} 米，不在 5–6 米之间`);
  assert.ok(after.z < before.z, '按 W 应该朝 -Z 冲');
});

test('闪避事件带方向；冲刺时玩家速度归零', () => {
  const game = setup(0, 0);
  const events = collectEvents(game, D.duration + 0.05, (i) => idle({ moveX: -1, dodge: i === 0 }), (i, s) => {
    if (s.dodge.active) {
      assert.equal(s.player.speed, 0, `第 ${i} 步冲刺中速度应该是 0，实际 ${s.player.speed}`);
    }
  });
  const dodge = events.filter((e) => e.type === 'dodge');
  assert.equal(dodge.length, 1);
  assert.ok(Math.abs(dodge[0].dirX + 1) < 1e-9, `按 A 应该朝 -X 冲，dirX = ${dodge[0].dirX}`);
  assert.ok(Math.abs(dodge[0].dirZ) < 1e-9);
  const len = Math.hypot(dodge[0].dirX, dodge[0].dirZ);
  assert.ok(Math.abs(len - 1) < 1e-9, '方向应该是单位向量');
});
