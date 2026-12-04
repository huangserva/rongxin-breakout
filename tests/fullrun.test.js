/**
 * 步骤 6：把游戏变成「一局」——完整流程、区域推进、熔池、确定性。
 * （步骤 7 起：通关条件从「击毁 C 区占位靶」改成「击败 C 区 Boss 掘心者」。）
 *
 * 完整一局由测试机器人（src/sim/bot.js）代打：无敌、会瞄准开火、会绕盾卫、会选升级、会走进下一区、
 * 会打 Boss。这里断言的是「规则」：波次顺序与数量、闸门状态、时序、升级保留、通关时间、全程无 NaN、
 * 敌人不在墙内 / 地图外；以及同一个种子跑两遍结果完全一致。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { CONFIG, FIXED_DT } from '../src/sim/config.js';
import { circleHitsAny } from '../src/sim/collision.js';
import { isInsideMap } from '../src/sim/level.js';
import { damageEntity } from '../src/sim/entities.js';
import { damageBoss } from '../src/sim/boss.js';
import { WAVES, ZONE_ORDER, waveTotal } from '../src/sim/waves.js';
import { createBot, botInput } from '../src/sim/bot.js';
import { idle, walk, run, collectEvents } from './helpers.js';

const D = CONFIG.director;
const L = CONFIG.lava;
const S = CONFIG.survival;

/**
 * 让机器人打完一整局。返回过程记录；problems 里是发现的异常（测试断言它为空）。
 * @param {number} seed
 * @param {number} [maxSeconds] 模拟时间上限
 */
function playFullRun(seed, maxSeconds = 25 * 60) {
  const game = createGame({ seed, waves: true, god: true });
  const bot = createBot({ seed });
  const level = game.level;
  const out = {
    victory: false,
    time: 0,
    kills: 0,
    /** 每一波实际出生的数量：[{ zone, wave, counts, total }] */
    waves: [],
    /** 击杀序列：按发生顺序 "种类:原因:武器"（A / B 区波次 + Boss 战里召唤的小怪） */
    killSeq: [],
    /** 其中属于 A / B 区波次的击杀 */
    waveKills: [],
    /** 其中属于 Boss 战（召唤出来的工蜂 / 滚雷）的击杀 */
    bossKills: [],
    /** 关键事件时间线：[[时间, 类型, 细节…]] */
    timeline: [],
    /** 波次出生批次：[时间, 这一批几只, 出生前同屏几只, 区域, 第几波] */
    batches: [],
    /** Boss 战里召唤出来的小怪只数（不按波次批次规则出生，单独记） */
    summoned: 0,
    /** 波次出生点离玩家的距离（最小值） */
    minSpawnDistance: Infinity,
    maxAlive: 0,
    upgrades: [],
    botStats: null,
    problems: [],
  };
  const problem = (msg) => {
    if (out.problems.length < 10) out.problems.push(msg);
  };

  const steps = Math.round(maxSeconds / FIXED_DT);
  for (let step = 0; step < steps; step++) {
    game.step(FIXED_DT, botInput(bot, game, FIXED_DT));
    const state = game.getState();
    const t = (step + 1) * FIXED_DT;
    const colliders = game.getColliders();

    // ── 事件 ──
    for (const ev of game.drainEvents()) {
      switch (ev.type) {
        case 'waveStart':
          out.timeline.push([t, 'waveStart', ev.zone, ev.wave, ev.count]);
          break;
        case 'waveCleared':
          out.timeline.push([t, 'waveCleared', ev.zone, ev.wave]);
          break;
        case 'upgradeOffer':
          out.timeline.push([t, 'upgradeOffer', ev.options.map((o) => o.id).join(',')]);
          break;
        case 'upgradePicked':
          out.timeline.push([t, 'upgradePicked', ev.id, ev.level]);
          out.upgrades.push(ev.id);
          break;
        case 'gateOpen':
        case 'gateClose':
          out.timeline.push([t, ev.type, ev.gateId]);
          break;
        case 'zoneEnter':
          out.timeline.push([t, 'zoneEnter', ev.zone]);
          break;
        case 'bossIntroStart':
          out.timeline.push([t, 'bossIntroStart']);
          break;
        case 'bossDefeat':
          out.timeline.push([t, 'bossDefeat']);
          break;
        case 'victory':
          out.timeline.push([t, 'victory']);
          break;
        case 'enemySpawn': {
          // Boss 战里召唤出来的小怪不走「每批 3–5 只、间隔 2–3 秒」的波次规则，单独计数
          if (state.director.phase !== 'wave') {
            out.summoned += 1;
            break;
          }
          const last = out.batches[out.batches.length - 1];
          if (last && last[0] === t) last[1] += 1;
          else out.batches.push([t, 1, state.aliveEnemies - 1, state.director.zone, state.director.wave]);
          out.minSpawnDistance = Math.min(out.minSpawnDistance, Math.hypot(ev.x - state.player.x, ev.z - state.player.z));
          break;
        }
        case 'destroy': {
          const tag = `${ev.kind}:${ev.cause}:${ev.weaponId || ''}`;
          out.killSeq.push(tag);
          (state.director.zone === 'C' ? out.bossKills : out.waveKills).push(tag);
          break;
        }
        default:
          break;
      }
    }

    // ── 数值与位置检查（每步都查玩家，每 0.1 秒查一遍敌人与闸门）──
    const p = state.player;
    if (!Number.isFinite(p.x + p.z + p.vx + p.vz + p.yaw + p.pitch + p.hp + p.shield)) {
      problem(`第 ${step} 步玩家出现非数值`);
      break;
    }
    if (step % 6 === 0) {
      const cam = state.camera;
      if (!Number.isFinite(cam.x + cam.y + cam.z + cam.tx + cam.ty + cam.tz)) problem(`第 ${step} 步相机出现非数值`);
      for (const b of state.bolts) {
        if (!Number.isFinite(b.x + b.y + b.z)) problem(`第 ${step} 步能量弹出现非数值`);
      }
      out.maxAlive = Math.max(out.maxAlive, state.aliveEnemies);
      for (const e of game.getEntities()) {
        if (e.faction !== 'enemy' || !e.alive) continue;
        if (e.kind === 'boss') {
          // Boss 没有 ai 字段；它的碰撞用的是「只挡 Boss 的碰撞体」子集（不含断柱与碎块），
          // 撞柱之后机身会压在断柱上，所以这里只查数值与「是否在地图内」
          if (!Number.isFinite(e.x + e.z + e.hp + e.boss.yaw)) {
            problem(`第 ${step} 步 Boss 出现非数值`);
          }
          if (!isInsideMap(level, e.x, e.z)) {
            problem(`第 ${step} 步 Boss 在地图外 (${e.x.toFixed(2)}, ${e.z.toFixed(2)})`);
          }
          continue;
        }
        if (!Number.isFinite(e.x + e.z + e.hp + e.ai.yaw + e.ai.speed)) {
          problem(`第 ${step} 步 ${e.id} 出现非数值`);
        }
        if (!isInsideMap(level, e.x, e.z)) {
          problem(`第 ${step} 步 ${e.id} 在地图外 (${e.x.toFixed(2)}, ${e.z.toFixed(2)})`);
        }
        if (circleHitsAny(e.x, e.z, e.radius - 0.05, e.height, colliders)) {
          problem(`第 ${step} 步 ${e.id} 在墙体内部 (${e.x.toFixed(2)}, ${e.z.toFixed(2)})`);
        }
      }

      // 闸门规则：只有「整备完、闸门已开、等玩家走进下一区」这一个阶段，通往下一区的闸门开着；
      // 其余任何时候所有闸门都关着
      const d = state.director;
      const open = Object.keys(state.gates).filter((id) => state.gates[id]);
      if (d.phase === 'travel') {
        const expect = `gate${d.zone}${d.nextZone}`;
        if (open.length !== 1 || open[0] !== expect) {
          problem(`第 ${step} 步 travel 阶段闸门状态应为只有 ${expect} 开着，实际 ${JSON.stringify(state.gates)}`);
        }
      } else if (open.length > 0) {
        problem(`第 ${step} 步 ${d.phase} 阶段不应该有闸门开着：${JSON.stringify(state.gates)}`);
      }
    }

    if (out.problems.length > 0) break;
    if (state.director.victory) {
      out.victory = true;
      out.time = t;
      out.kills = state.kills;
      break;
    }
  }

  out.waves = game.getDirector().log.map((w) => ({ ...w, counts: { ...w.counts } }));
  out.botStats = { ...bot.stats };
  return out;
}

/** 按波次表算出「应该出生什么」 */
function expectedWaves() {
  const list = [];
  for (const zone of ZONE_ORDER) {
    WAVES[zone].forEach((spec, i) => {
      list.push({ zone, wave: i + 1, counts: { ...spec }, total: waveTotal(zone, i) });
    });
  }
  return list;
}

function timelineIndex(run, type, ...details) {
  return run.timeline.findIndex((row) => row[1] === type && details.every((d, i) => row[i + 2] === d));
}

// ───────────────────────── 完整一局 ─────────────────────────

test('完整一局：机器人 25 分钟内通关（击败 Boss）；波次顺序与数量、闸门状态、时序都符合规则；全程无 NaN、敌人不在墙内或地图外', () => {
  const t0 = Date.now();
  const run = playFullRun(2026);
  const realMs = Date.now() - t0;

  assert.deepEqual(run.problems, [], '过程中不应出现异常');
  assert.ok(run.victory, '应该通关');
  assert.ok(run.time <= 25 * 60, `通关用时 ${run.time.toFixed(1)} 秒，超过 25 分钟`);
  assert.ok(realMs < 60 * 1000, `完整一局的测试跑了 ${realMs} 毫秒，超过 60 秒`);

  // ── 波次顺序与数量：和波次表逐波一致 ──
  assert.deepEqual(run.waves, expectedWaves(), '每一波实际出生的敌人种类与数量必须与波次表一致');
  const started = run.timeline.filter((r) => r[1] === 'waveStart').map((r) => [r[2], r[3], r[4]]);
  assert.deepEqual(
    started,
    expectedWaves().map((w) => [w.zone, w.wave, w.total]),
    '开波顺序：A 区 3 波 → B 区 3 波，数量与配置一致',
  );
  assert.equal(run.timeline.filter((r) => r[1] === 'waveCleared').length, 6, '6 波全部清空');

  // ── 分批（只算 A / B 区的波次；Boss 战里召唤出来的小怪不走这套规则）：每批 3–5 只，间隔 2–3 秒；
  //    同屏不超过 16；出生点离玩家 ≥ 10 米 ──
  assert.ok(run.batches.length >= 20, `整局应该有几十批出生，实际 ${run.batches.length} 批`);
  for (let i = 0; i < run.batches.length; i++) {
    assert.ok(
      run.batches[i][1] >= D.batchMin && run.batches[i][1] <= D.batchMax,
      `第 ${i + 1} 批 ${run.batches[i][1]} 只，超出每批 3–5 只`,
    );
    if (i > 0 && run.batches[i][3] === run.batches[i - 1][3] && run.batches[i][4] === run.batches[i - 1][4]) {
      // 同一波内的相邻两批
      const gap = run.batches[i][0] - run.batches[i - 1][0];
      assert.ok(gap >= D.batchIntervalMin - 1e-6, `第 ${i} 与第 ${i + 1} 批间隔 ${gap.toFixed(3)} 秒，不足 2 秒`);
      // 同屏名额不够 3 个时这一批会等一等（规则本身允许），其余情况必须是 2–3 秒
      const crowded = run.batches[i][2] > D.maxAlive - D.batchMin;
      if (!crowded) {
        assert.ok(gap <= D.batchIntervalMax + 2 * FIXED_DT, `第 ${i} 与第 ${i + 1} 批间隔 ${gap.toFixed(3)} 秒，超出 2–3 秒`);
      }
    }
  }
  assert.ok(run.maxAlive <= D.maxAlive, `同屏最多 ${run.maxAlive} 只，超过上限 ${D.maxAlive}`);
  assert.ok(run.minSpawnDistance >= D.minSpawnDistance - 1e-6, `出生点离玩家最近 ${run.minSpawnDistance.toFixed(2)} 米，应 ≥ ${D.minSpawnDistance} 米`);

  // ── 事件顺序：清波 → 整备 → 选升级 → 开闸门 → 进下一区（闸门关上）→ …… → 进 C 区 → Boss 登场 → 击败 → 通关 ──
  const order = run.timeline.filter((r) => r[1] !== 'waveStart' && r[1] !== 'waveCleared');
  assert.deepEqual(
    order.map((r) => (r[1].startsWith('gate') ? `${r[1]}:${r[2]}` : r[1])),
    [
      'zoneEnter', 'upgradeOffer', 'upgradePicked', 'gateOpen:gateAB', 'gateClose:gateAB', 'zoneEnter',
      'upgradeOffer', 'upgradePicked', 'gateOpen:gateBC', 'gateClose:gateBC', 'zoneEnter',
      'bossIntroStart', 'bossDefeat', 'victory',
    ],
    '关键事件的顺序：进区 → 清完 3 波 → 整备 → 选升级 → 开闸门 → 进下一区（闸门关上）→ …… → 进 C 区 → Boss 登场 → 击败 → 通关',
  );
  // 选的那张一定是当次给出的三张之一
  const offers = run.timeline.filter((r) => r[1] === 'upgradeOffer');
  const picks = run.timeline.filter((r) => r[1] === 'upgradePicked');
  assert.equal(picks.length, 2);
  for (let i = 0; i < 2; i++) {
    assert.ok(offers[i][2].split(',').includes(picks[i][2]), `第 ${i + 1} 次选的 ${picks[i][2]} 应该在给出的三张里`);
    assert.equal(picks[i][3], 1, '第一次拿到这个升级，层数是 1');
  }
  // 两次三选一各给了 3 个不重复的选项
  for (const row of run.timeline.filter((r) => r[1] === 'upgradeOffer')) {
    const ids = row[2].split(',');
    assert.equal(ids.length, 3);
    assert.equal(new Set(ids).size, 3, '三选一不重复');
  }
  // 升级确实生效了
  assert.equal(run.upgrades.length, 2);

  // 时序：进入区域 2 秒后第 1 波；清波后 5 秒下一波
  const enterA = timelineIndex(run, 'zoneEnter', 'A');
  const firstA = timelineIndex(run, 'waveStart', 'A', 1);
  assert.ok(Math.abs(run.timeline[firstA][0] - run.timeline[enterA][0] - D.firstWaveDelay) <= 2 * FIXED_DT, 'A 区第 1 波在 2 秒后开始');
  for (const [zone, wave] of [['A', 1], ['A', 2], ['B', 1], ['B', 2]]) {
    const cleared = timelineIndex(run, 'waveCleared', zone, wave);
    const next = timelineIndex(run, 'waveStart', zone, wave + 1);
    const gap = run.timeline[next][0] - run.timeline[cleared][0];
    assert.ok(Math.abs(gap - D.intermission) <= 2 * FIXED_DT, `${zone} 区第 ${wave} 波清空到第 ${wave + 1} 波间隔 ${gap.toFixed(3)} 秒，应为 5 秒`);
  }
  // B 区：进区 2 秒后第 1 波
  {
    const enter = timelineIndex(run, 'zoneEnter', 'B');
    const first = timelineIndex(run, 'waveStart', 'B', 1);
    const gap = run.timeline[first][0] - run.timeline[enter][0];
    assert.ok(gap <= D.firstWaveDelay + 2 * FIXED_DT, `进入 B 区后 ${gap.toFixed(3)} 秒就开始，内容应在 2 秒后`);
    assert.ok(gap >= -1e-9);
  }
  // C 区没有波次：进区的同一步 Boss 就开始登场；击败演出演完才通关
  {
    const enter = timelineIndex(run, 'zoneEnter', 'C');
    const intro = timelineIndex(run, 'bossIntroStart');
    const defeat = timelineIndex(run, 'bossDefeat');
    const victory = timelineIndex(run, 'victory');
    assert.ok(enter >= 0 && intro > enter && defeat > intro && victory > defeat, '进 C 区 → 登场 → 击败 → 通关');
    assert.ok(
      run.timeline[intro][0] - run.timeline[enter][0] <= FIXED_DT + 1e-9,
      '进入 C 区的同一步 Boss 就开始登场',
    );
    assert.ok(run.timeline[victory][0] - run.timeline[defeat][0] > 0, '击败演出演完之后才通关');
  }
  // 走进下一区的同一刻，身后的闸门关上
  for (const [gate, zone] of [['gateAB', 'B'], ['gateBC', 'C']]) {
    const close = timelineIndex(run, 'gateClose', gate);
    const enter = timelineIndex(run, 'zoneEnter', zone);
    assert.equal(close + 1, enter, `${gate} 关闭后紧跟着进入 ${zone} 区`);
  }
  // 闸门只在整备之后开
  for (const [gate, zone, wave] of [['gateAB', 'A', 3], ['gateBC', 'B', 3]]) {
    const open = timelineIndex(run, 'gateOpen', gate);
    const cleared = timelineIndex(run, 'waveCleared', zone, wave);
    const picked = run.timeline.findIndex((r, i) => r[1] === 'upgradePicked' && i > cleared);
    assert.ok(cleared < picked && picked < open, `${gate} 在 ${zone} 区清空并选完升级之后才打开`);
  }

  // ── 击杀：101 只波次敌人全部被消灭；Boss 战里召唤出来的小怪另外算；机器人确实对盾卫开过火 ──
  const total = expectedWaves().reduce((n, w) => n + w.total, 0);
  assert.equal(total, 101);
  assert.equal(run.waveKills.length, total, '101 只波次敌人全部被消灭（含自爆的滚雷）');
  assert.equal(run.waveKills.filter((k) => k.startsWith('guard:')).length, 3, '3 只盾卫');
  for (const k of run.bossKills) {
    assert.ok(
      k.startsWith('drone:') || k.startsWith('roller:'),
      `Boss 战里只会有召唤出来的工蜂 / 滚雷被消灭，实际出现 ${k}`,
    );
  }
  assert.equal(run.killSeq.length, run.waveKills.length + run.bossKills.length, '击杀序列 = 波次击杀 + Boss 战击杀');
  assert.ok(run.botStats.shotsAtGuard >= 3, '机器人对盾卫开过火');
  assert.ok(run.botStats.grenades >= 1, '机器人用过脉冲雷');

  console.log(
    `    完整一局：模拟 ${run.time.toFixed(1)} 秒通关（击败 Boss），波次击杀 ${run.waveKills.length} 只` +
      `（其中滚雷自爆 ${run.waveKills.filter((k) => k === 'roller:self:').length} 只）、` +
      `Boss 战召唤 ${run.summoned} 只 / 击杀 ${run.bossKills.length} 只，` +
      `同屏最多 ${run.maxAlive} 只，升级 ${run.upgrades.join(' + ')}，真实耗时 ${realMs} 毫秒`,
  );
});

test('同一种子跑两遍：通关时间与击杀序列完全一致', () => {
  const a = playFullRun(2026);
  const b = playFullRun(2026);
  assert.ok(a.victory && b.victory);
  assert.equal(a.time, b.time, '通关时间一致');
  assert.deepEqual(a.killSeq, b.killSeq, '击杀序列一致');
  assert.deepEqual(a.timeline, b.timeline, '关键事件时间线一致');
  assert.deepEqual(a.waves, b.waves);
  assert.equal(a.kills, b.kills);
});

test('换一个种子也能通关（机器人不是只对某一个种子有效）', () => {
  const run = playFullRun(7);
  assert.deepEqual(run.problems, []);
  assert.ok(run.victory, `种子 7 应该通关，用时 ${run.time.toFixed(1)} 秒`);
  assert.deepEqual(run.waves, expectedWaves());
});

// ───────────────────────── 区域推进（不用机器人，直接按规则推） ─────────────────────────

/** 把场上还活着的敌人直接判死（走正常的死亡结算：计击杀、滚雷殉爆） */
function killAllEnemies(game) {
  let n = 0;
  for (const e of game.getEntities()) {
    if (e.faction !== 'enemy' || !e.alive) continue;
    if (damageEntity(e, 1e9, 0)) n += 1;
  }
  return n;
}

/** 推进到指定阶段（每步清一次场）；到不了返回 false */
function runUntilPhase(game, phase, maxSeconds = 240) {
  for (let i = 0; i < maxSeconds * 60; i++) {
    game.step(FIXED_DT, idle());
    game.drainEvents();
    if (game.getState().director.phase === phase) return true;
    killAllEnemies(game);
  }
  return false;
}

test('开局所有闸门关闭且是实体墙；清空 A 区 → 整备（游戏暂停）→ 选升级 → 开闸门 → 进 B 区后闸门关闭', () => {
  const game = createGame({ seed: 11, waves: true, god: true });
  const level = game.level;
  assert.deepEqual(game.getState().gates, { gateAB: false, gateBC: false }, '开局所有闸门关闭');
  assert.equal(game.getState().director.phase, 'idle', '第一拍之前导演还没开始');
  game.step(FIXED_DT, idle());
  assert.equal(game.getState().director.phase, 'countdown');

  // 闸门是实体墙：从 A 区沿中轴线往通道里走，被挡在门前
  game.teleport(0, -14, 0);
  const gateZ = level.gates.find((g) => g.id === 'gateAB').z;
  run(game, 4, walk(0, -1, 0));
  assert.ok(game.getState().player.z > gateZ + 0.5, `应该被闸门挡在 z=${gateZ} 之前，实际 z=${game.getState().player.z.toFixed(2)}`);
  // 敌人也过不去：流场在闸门处断开
  assert.equal(game.getFlow().distanceAt(0, gateZ - 2), Infinity, '闸门关闭时通道另一侧不可达');
  game.teleport(0, 12, 0);

  // 清空 A 区 3 波 → 整备
  assert.ok(runUntilPhase(game, 'upgrade'), '清空 A 区后应该进入整备');
  let state = game.getState();
  assert.equal(state.director.zone, 'A');
  assert.equal(state.director.offer.length, 3, '三选一');
  assert.equal(state.gates.gateAB, false, '选之前闸门还关着');

  // 整备期间游戏暂停：时间、玩家、敌人都不会动
  const frozen = { time: state.time, x: state.player.x, z: state.player.z, tick: state.tick };
  for (let i = 0; i < 60; i++) game.step(FIXED_DT, idle({ moveZ: 1, fire: true }));
  state = game.getState();
  assert.equal(state.time, frozen.time, '升级界面期间游戏时间不走');
  assert.equal(state.player.z, frozen.z, '升级界面期间玩家不动');
  assert.equal(state.director.phase, 'upgrade');
  assert.equal(game.chooseUpgrade(5), null, '选不存在的第 6 张应该无效');
  assert.equal(state.director.phase, 'upgrade');

  // 选第 2 张 → 层数 +1，闸门打开
  const id = state.director.offer[1].id;
  const picked = game.chooseUpgrade(1);
  assert.deepEqual(picked, { id, level: 1 });
  state = game.getState();
  assert.equal(state.upgrades.levels[id], 1);
  assert.equal(state.gates.gateAB, true, '选完升级，通往 B 区的闸门打开');
  assert.equal(state.director.phase, 'travel');
  assert.equal(state.director.nextZone, 'B');
  game.step(FIXED_DT, idle()); // 流场在下一步里按新碰撞体重算
  assert.ok(game.getFlow().distanceAt(0, gateZ - 2) < Infinity, '闸门打开后通道另一侧可达');

  // 走进 B 区：身后的闸门关闭，2 秒后第 1 波
  const events = [];
  let entered = -1;
  for (let i = 0; i < 20 * 60; i++) {
    game.step(FIXED_DT, walk(0, -1, 0));
    for (const e of game.drainEvents()) events.push({ ...e, step: i });
    if (entered < 0 && game.getState().zone.id === 'B') entered = i;
    if (entered >= 0 && events.some((e) => e.type === 'waveStart')) break;
  }
  const close = events.find((e) => e.type === 'gateClose');
  const enter = events.find((e) => e.type === 'zoneEnter' && e.zone === 'B');
  const start = events.find((e) => e.type === 'waveStart' && e.zone === 'B');
  assert.ok(close && enter && start, '应该有关闸门、进区、开波三个事件');
  assert.equal(close.step, enter.step, '进入 B 区的同一刻身后的闸门关闭');
  assert.ok(Math.abs((start.step - enter.step) * FIXED_DT - D.firstWaveDelay) <= 2 * FIXED_DT, '进区 2 秒后第 1 波开始');
  assert.equal(game.getState().gates.gateAB, false);
  assert.equal(game.getState().gates.gateBC, false);
  assert.equal(game.getState().director.zone, 'B');
});

test('死亡后按 R：从当前区域的第 1 波重来，已获得的升级保留', () => {
  // 不开无敌：敌人每步都被清掉，玩家不会被打死；最后由测试亲手把玩家打爆
  const game = createGame({ seed: 11, waves: true });
  assert.ok(runUntilPhase(game, 'upgrade'));
  const picked = game.chooseUpgrade(0);
  // 走进 B 区（导演跟着切到 B 区），再打到第 2 波
  for (let i = 0; i < 20 * 60 && game.getState().director.zone !== 'B'; i++) game.step(FIXED_DT, walk(0, -1, 0));
  assert.equal(game.getState().director.phase, 'countdown');
  for (let i = 0; i < 30 * 60 && game.getState().director.wave < 2; i++) {
    game.step(FIXED_DT, idle());
    game.drainEvents();
    killAllEnemies(game);
  }
  let state = game.getState();
  assert.equal(state.director.zone, 'B');
  assert.equal(state.director.wave, 2);

  assert.equal(state.player.dead, false, '清场够快，玩家还活着');
  // 被打爆
  assert.equal(game.hurtPlayer(1e6, 0, 0, 'test'), true);
  state = game.getState();
  assert.equal(state.player.dead, true);
  assert.ok(game.drainEvents().some((e) => e.type === 'playerDead'));
  const deadX = state.player.x;
  game.step(FIXED_DT, idle({ moveZ: 1 }));
  assert.equal(game.getState().player.x, deadX, '死亡后不能动');

  // 按 R
  const zoneId = game.restart();
  state = game.getState();
  assert.equal(zoneId, 'B');
  const spawn = game.level.spawns.B.player;
  assert.equal(state.player.x, spawn.x);
  assert.equal(state.player.z, spawn.z);
  assert.equal(state.player.dead, false);
  assert.equal(state.player.hp, S.hp);
  assert.equal(state.player.shield, S.shield);
  assert.equal(state.aliveEnemies, 0, '敌人清空');
  assert.equal(state.director.phase, 'countdown', '从当前区域的第 1 波重来');
  assert.equal(state.director.wave, 0);
  assert.equal(state.director.zone, 'B');
  assert.deepEqual(state.gates, { gateAB: false, gateBC: false });
  assert.equal(state.upgrades.levels[picked.id], 1, '升级保留');

  // 2 秒后第 1 波（8 秒内不会到第 2 波）
  let firstWave = -1;
  for (let i = 0; i < 8 * 60; i++) {
    game.step(FIXED_DT, idle());
    for (const e of game.drainEvents()) if (e.type === 'waveStart' && firstWave < 0) firstWave = i;
  }
  assert.ok(firstWave >= 0 && Math.abs(firstWave * FIXED_DT - D.firstWaveDelay) <= 2 * FIXED_DT);
  assert.equal(game.getState().director.wave, 1, '重来的这一波就是第 1 波');
});

test('C 区 Boss 战：没有波次与占位靶，进区即 Boss 登场；击败 Boss 才通关；?zone=C 直接从 C 区开始', () => {
  const game = createGame({ seed: 3, waves: true, god: true, startZone: 'C' });
  let state = game.getState();
  assert.equal(state.director.phase, 'idle', '第一拍之前导演还没开始');
  assert.equal(state.boss, null, '还没进区，Boss 不存在');

  const events = collectEvents(game, FIXED_DT, idle());
  state = game.getState();
  assert.equal(state.director.phase, 'boss', 'C 区没有波次，进区直接是 Boss 战');
  assert.equal(state.director.victory, false);
  assert.ok(state.boss, 'C 区中央的井口上有 Boss');
  assert.equal(state.boss.kind, 'boss');
  assert.equal(state.boss.hp, CONFIG.boss.hp);
  assert.equal(state.boss.hp, 6000);
  assert.equal(state.boss.boss.mode, 'intro', '默认带登场演出');
  assert.ok(events.some((e) => e.type === 'zoneEnter' && e.zone === 'C'));
  assert.ok(events.some((e) => e.type === 'bossIntroStart'));
  assert.ok(!events.some((e) => e.type === 'coreSpawn'), '不再有占位靶事件');
  assert.equal(state.entities.filter((e) => e.kind === 'core').length, 0, '不再有占位靶实体');
  assert.equal(game.getDirector().log.length, 0, 'C 区没有波次记录');

  // 不打它就不会通关（登场演出 3 秒：升到顶之后咆哮一次）
  const during = collectEvents(game, 2.5, idle());
  assert.ok(during.some((e) => e.type === 'bossRoar'), '登场演出里有咆哮');
  assert.equal(game.getState().director.victory, false, '没打它就不会通关');

  // 等登场演出结束（演出期间 Boss 无敌、玩家不会受伤）
  for (let i = 0; i < 6 * 60 && game.getState().boss.boss.mode !== 'idle'; i++) {
    game.step(FIXED_DT, idle());
    game.drainEvents();
  }
  state = game.getState();
  assert.equal(state.boss.boss.mode, 'idle');
  assert.equal(state.boss.boss.invulnerable, false);

  // 一次伤害打不穿两个阶段：打到 66% → 转阶段（无敌 2 秒）→ 打到 33% → 转阶段 → 最后打空
  const boss = game.getBoss();
  const ctx = game.getBossCtx();
  const bodyPoint = () => ({ x: boss.x, y: CONFIG.boss.height * 0.75, z: boss.z });
  for (const line of [CONFIG.boss.hp * CONFIG.boss.phase2At, CONFIG.boss.hp * CONFIG.boss.phase3At]) {
    const hit = damageBoss(boss, 1e9, bodyPoint(), ctx);
    assert.equal(hit.killed, false, '一次伤害不会直接打死：血量被卡在阶段线上');
    assert.ok(Math.abs(boss.hp - line) < 1e-6, `血量被卡在阶段线（${boss.hp}）`);
    assert.equal(boss.boss.mode, 'shift');
    assert.equal(boss.boss.invulnerable, true);
    for (let i = 0; i < 6 * 60 && boss.boss.mode === 'shift'; i++) {
      game.step(FIXED_DT, idle());
      game.drainEvents();
    }
    assert.equal(boss.boss.mode, 'idle', '转阶段演出结束');
  }
  assert.equal(boss.boss.phase, 3);
  assert.equal(game.getState().director.victory, false, '转阶段期间不会通关');

  // 第三阶段没有阶段线：一次把血打空 → 击败演出 → 通关
  const kill = damageBoss(boss, 1e9, bodyPoint(), ctx);
  assert.equal(kill.killed, true);
  assert.equal(boss.boss.mode, 'dying');
  const after = collectEvents(game, 12, idle());
  assert.ok(after.some((e) => e.type === 'bossDefeat'));
  assert.ok(after.some((e) => e.type === 'victory'), '击败演出演完之后通关');
  state = game.getState();
  assert.equal(state.boss.boss.mode, 'dead');
  assert.equal(state.director.victory, true);
  assert.equal(state.director.phase, 'victory');
});

// ───────────────────────── 熔池 ─────────────────────────

test('熔池：站在里面每秒约 20 点伤害，每 0.25 秒结算一次', () => {
  const game = createGame({ seed: 3 });
  const pool = game.level.hazards.find((h) => h.id === 'pool');
  game.teleport((pool.minX + pool.maxX) / 2, (pool.minZ + pool.maxZ) / 2, 0);
  const before = game.getState().player;
  const total = before.hp + before.shield;

  const events = collectEvents(game, 4, idle());
  const burns = events.filter((e) => e.type === 'lavaBurn');
  const after = game.getState().player;

  assert.equal(burns.length, 16, `4 秒应该结算 16 次，实际 ${burns.length} 次`);
  assert.ok(burns.every((e) => e.amount === L.damagePerSecond * L.tick), '每次 5 点');
  for (let i = 1; i < burns.length; i++) {
    const gap = (burns[i].step - burns[i - 1].step) * FIXED_DT;
    assert.ok(Math.abs(gap - L.tick) <= FIXED_DT + 1e-9, `第 ${i} 次与第 ${i + 1} 次间隔 ${gap.toFixed(3)} 秒，应为 0.25 秒`);
  }
  const lost = total - (after.hp + after.shield);
  assert.ok(Math.abs(lost - 80) < 1e-6, `4 秒共掉 ${lost} 点（护盾 + 生命），应为 80 点`);
  assert.equal(after.inLava, true);
  assert.equal(game.getState().zone.id, 'B');

  // 走出熔池就不再掉血
  game.teleport(pool.maxX + 3, (pool.minZ + pool.maxZ) / 2, 0);
  const hp = game.getState().player.hp + game.getState().player.shield;
  const later = collectEvents(game, 1, idle());
  assert.equal(later.filter((e) => e.type === 'lavaBurn').length, 0);
  assert.ok(game.getState().player.hp + game.getState().player.shield >= hp, '离开熔池后不再受伤');
});
