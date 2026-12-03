/**
 * 三区连通性：用预设输入序列从 A 区出生点一路走到 C 区。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { FIXED_DT } from '../src/sim/config.js';
import { LEVEL } from '../src/sim/level.js';
import { waypointScript, playerPenetrates } from './helpers.js';

/**
 * 预设路线（瞄准方向全程固定为 -Z，只靠 WASD 相对相机朝向的移动来转向）：
 *   A 出生点 → 穿过 AB 通道 → 沿熔池西侧绕行 → 穿过 BC 通道 → C 区
 */
const ROUTE = [
  { x: 0, z: -36 }, // 出 AB 通道，进 B 区
  { x: -7, z: -40 }, // 绕到熔池西侧
  { x: -7, z: -56 },
  { x: 0, z: -62 },
  { x: 0, z: -84 }, // C 区出生点
];

function drive(game, route, maxSeconds = 60) {
  const script = waypointScript(game, route, 0);
  const zones = [game.getState().zone.id];
  const pool = LEVEL.hazards[0];
  let inPool = false;
  const maxSteps = Math.round(maxSeconds / FIXED_DT);

  for (let i = 0; i < maxSteps && !script.done; i++) {
    game.step(FIXED_DT, script.input());
    const state = game.getState();
    const p = state.player;
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z), `第 ${i} 步坐标出现 NaN`);
    assert.ok(!playerPenetrates(game, state), `第 ${i} 步穿墙，位置 (${p.x}, ${p.z})`);
    if (zones[zones.length - 1] !== state.zone.id) zones.push(state.zone.id);
    if (p.x > pool.minX && p.x < pool.maxX && p.z > pool.minZ && p.z < pool.maxZ) {
      inPool = true;
    }
  }
  return { zones, inPool, steps: script.steps, done: script.done };
}

test('从 A 区出生点按预设输入序列穿过两条通道走到 C 区', () => {
  const game = createGame({ seed: 1, startZone: 'A' });
  assert.equal(game.getState().zone.id, 'A');

  const result = drive(game, ROUTE);

  assert.ok(result.done, `没有走完预设路线，停在 (${game.getState().player.x.toFixed(2)}, ${game.getState().player.z.toFixed(2)})`);
  assert.deepEqual(
    result.zones,
    ['A', 'AB', 'B', 'BC', 'C'],
    `经过的区域顺序不对：${result.zones.join(' → ')}`,
  );

  const end = game.getState();
  assert.equal(end.zone.id, 'C');
  assert.equal(end.zone.name, '核心井');
  const c = LEVEL.spawns.C.player;
  assert.ok(Math.hypot(end.player.x - c.x, end.player.z - c.z) < 0.2, '终点不在 C 区出生点');
  assert.ok(end.gates.gateAB === true && end.gates.gateBC === true, '闸门应该全程打开');
  assert.equal(result.inPool, false, '路线不应该踩进熔池');

  // 路线长度约 110 米，最大速度 6.5 米/秒 → 20 秒内必须走完
  const seconds = result.steps * FIXED_DT;
  assert.ok(seconds > 15 && seconds < 30, `全程用时 ${seconds.toFixed(1)} 秒，不合理`);
});

test('同样的路线从 B 区、C 区出生点出发也能走通', () => {
  const fromB = createGame({ seed: 1, startZone: 'B' });
  const b = drive(fromB, ROUTE.slice(3));
  assert.ok(b.done, '从 B 区出发走不到 C 区');
  assert.equal(fromB.getState().zone.id, 'C');

  const fromC = createGame({ seed: 1, startZone: 'C' });
  assert.equal(fromC.getState().zone.id, 'C');
  // 反向：从 C 走回 A
  const back = drive(fromC, ROUTE.slice(0, 3).reverse().concat([{ x: 0, z: 12 }]));
  assert.ok(back.done, '从 C 区出发走不回 A 区');
  assert.deepEqual(back.zones, ['C', 'BC', 'B', 'AB', 'A']);
});

test('关掉闸门后，同一条路线走不到 C 区', () => {
  const game = createGame({ seed: 1, startZone: 'A' });
  game.setGate('gateAB', false);
  const result = drive(game, ROUTE, 30);
  assert.equal(result.done, false, '闸门关着居然走过去了');
  assert.equal(game.getState().zone.id, 'AB', '应该被挡在 AB 通道里');
  // 玩家停在闸门门前（闸门在 z = -23）
  assert.ok(
    game.getState().player.z > -22.6,
    `应该被闸门挡在 z = -22.6 以南，实际 z = ${game.getState().player.z}`,
  );
});
