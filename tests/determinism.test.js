/**
 * 确定性：同一个种子 + 同一串输入 → 完全相同的最终状态。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { FIXED_DT, CONFIG } from '../src/sim/config.js';
import { createRng } from '../src/sim/rng.js';
import { randomInput, idle } from './helpers.js';

function play(seed, script, startZone = 'A') {
  const game = createGame({ seed, startZone });
  for (const input of script) game.step(FIXED_DT, input);
  return game;
}

test('同一个种子、同一串输入跑两遍，最终状态完全一致', () => {
  const script = randomInput(7, 60 * 45);
  const a = play(20261203, script);
  const b = play(20261203, script);

  assert.deepEqual(a.getState(), b.getState());
  assert.deepEqual(a.getColliders(), b.getColliders());
  assert.equal(a.rng.state, b.rng.state);

  // 状态不是平凡的：玩家确实被输入带着走了很远
  const start = createGame({ seed: 20261203 }).getState().player;
  const end = a.getState().player;
  const moved = Math.hypot(end.x - start.x, end.z - start.z);
  assert.ok(moved > 3, `玩家几乎没动（${moved.toFixed(2)} 米），这份对照没有意义`);
  assert.ok(a.getState().tick === script.length);
});

test('换一个种子：随机数发生器序列不同（逻辑层当前不消耗随机数，状态本身相同）', () => {
  const script = randomInput(11, 600);
  const a = play(1, script);
  const b = play(2, script);
  assert.notEqual(a.rng.state, b.rng.state, '不同种子应该有不同的随机数状态');
  assert.notEqual(a.rng.next(), b.rng.next(), '不同种子应该给出不同的随机数');
  assert.equal(a.getState().seed, 1);
  assert.equal(b.getState().seed, 2);
});

test('输入不同 → 结果不同（证明上面对照不是恒等）', () => {
  const script = randomInput(7, 600);
  const other = script.map((input) => ({ ...input, moveX: -input.moveX }));
  const a = play(20261203, script);
  const b = play(20261203, other);
  assert.notDeepEqual(a.getState().player, b.getState().player);
});

test('默认种子来自配置，且缺省参数也能运行', () => {
  const game = createGame();
  game.step(FIXED_DT, idle());
  const state = game.getState();
  assert.equal(state.seed, CONFIG.sim.defaultSeed);
  assert.equal(state.startZone, 'A');
  assert.equal(state.player.y, 0, '玩家始终站在地面上');
  assert.equal(state.tick, 1);
  assert.ok(Math.abs(state.time - FIXED_DT) < 1e-12);
});

test('非法参数被安全忽略：未知区域回落到 A，dt 过大被钳制', () => {
  const game = createGame({ startZone: 'Z', seed: 'abc' });
  assert.equal(game.getState().startZone, 'A');
  assert.ok(Number.isFinite(game.getState().seed));

  const before = game.getState().player;
  game.step(5, idle({ moveZ: 1 }));
  const after = game.getState().player;
  const moved = Math.hypot(after.x - before.x, after.z - before.z);
  assert.ok(moved <= CONFIG.player.maxSpeed * CONFIG.sim.maxDt + 1e-9, 'dt 没有被钳制');

  // dt = 0 不推进
  const tick = game.getState().tick;
  game.step(0, idle());
  assert.equal(game.getState().tick, tick);
});

test('随机数发生器只此一家：逻辑层源码里没有 Math.random', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const dir = new URL('../src/sim/', import.meta.url);
  const files = (await readdir(dir)).filter((f) => f.endsWith('.js'));
  assert.ok(files.length >= 5);
  for (const file of files) {
    const raw = await readFile(new URL(file, dir), 'utf8');
    // 去掉注释再查，注释里提到这些词是允许的
    const text = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    assert.ok(!text.includes('Math.random'), `${file} 里出现了 Math.random`);
    for (const forbidden of ['window', 'document', 'canvas']) {
      assert.ok(
        !new RegExp(`\\b${forbidden}\\b`).test(text),
        `${file} 里出现了 ${forbidden}`,
      );
    }
    assert.ok(!text.includes("from 'three'"), `${file} 不应该直接 import three`);
    assert.ok(!text.includes('src/view'), `${file} 不应该引用表现层`);
  }
});
