/**
 * 步骤 4：敌人与 AI、玩家生命与护盾、死亡与重开、临时刷怪。
 *
 * 每个测试都自己摆场景（直接放敌人、必要时冻结），只验证这一步引入的规则。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { CONFIG, FIXED_DT } from '../src/sim/config.js';
import { circleHitsAny } from '../src/sim/collision.js';
import { isInsideMap } from '../src/sim/level.js';
import { createBolt } from '../src/sim/enemies.js';
import { idle, aimAt, collectEvents, run } from './helpers.js';

const E = CONFIG.enemies;
const S = CONFIG.survival;
const P = CONFIG.player;

/** 冻结一只敌人：AI 不动、不攻击（只用来当被炸的目标） */
function freeze(enemy) {
  enemy.ai.state = 'idle';
  return enemy;
}

// ───────────────────────── 工蜂 ─────────────────────────

test('工蜂：空旷处能走到玩家身边并撕咬；伤害先扣护盾再扣生命', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 0, 0);
  const drone = game.spawnEnemy('drone', 0, -10, { ready: true });
  const startZ = drone.z;

  let closest = Infinity;
  const events = collectEvents(game, 4, idle(), () => {
    closest = Math.min(closest, Math.hypot(drone.x, drone.z));
  });

  const windup = events.find((e) => e.type === 'enemyWindup');
  const attack = events.find((e) => e.type === 'enemyAttack');
  const hurt = events.find((e) => e.type === 'hurt');

  assert.ok(windup, '4 秒内应该出现前摇');
  assert.ok(attack, '前摇之后应该出手');
  assert.equal(attack.hit, true, '玩家站着不动，应该被咬到');
  assert.ok(windup.step < attack.step, '先前摇再出手');

  assert.ok(hurt, '应该产生受伤事件');
  assert.equal(hurt.source, 'bite');
  assert.equal(hurt.amount, E.drone.damage);
  assert.equal(hurt.shieldLeft, S.shield - E.drone.damage, '护盾先扣');
  assert.equal(hurt.hpLeft, S.hp, '生命此时还没动');

  assert.ok(drone.z > startZ + 5, `工蜂应该已经走到玩家身边（z ${startZ} → ${drone.z.toFixed(2)}）`);
  assert.ok(closest <= E.drone.biteReach + 1e-6, `最近距离 ${closest.toFixed(2)} 应该进入撕咬范围`);
});

test('流场：工蜂与玩家之间隔着集装箱时能绕过去', () => {
  const game = createGame({ seed: 1 });
  // 集装箱 coverA_3 占 x[-9.5,-6.5]、z[-2.5,0.5]；玩家在它南侧，工蜂在北侧
  game.teleport(-8, 2.5, 0);
  const drone = game.spawnEnemy('drone', -8, -5, { ready: true });
  const flow = game.getFlow();
  game.step(FIXED_DT, idle()); // 走一步让流场先算出来

  assert.ok(flow.isBlocked(-8, -1), '集装箱所在的格子应该被标成不可走');
  const detour = flow.distanceAt(-8, -5);
  assert.ok(Number.isFinite(detour), '工蜂所在的格子应该走得到玩家');
  assert.ok(detour > 7.5, `绕行路程 ${detour.toFixed(2)} 应该长于直线距离 7.5`);

  let maxOff = 0;
  let penetrated = false;
  const events = collectEvents(game, 5, idle(), () => {
    maxOff = Math.max(maxOff, Math.abs(drone.x + 8));
    if (circleHitsAny(drone.x, drone.z, drone.radius - 0.02, drone.height, game.getColliders())) {
      penetrated = true;
    }
  });

  assert.ok(
    events.some((e) => e.type === 'hurt' && e.source === 'bite'),
    '5 秒内应该绕过去咬到玩家',
  );
  assert.ok(maxOff > 1.5, `绕行时横向偏离 ${maxOff.toFixed(2)} 米，应该明显离开直线`);
  assert.equal(penetrated, false, '绕行途中不应该穿进集装箱');
});

// ───────────────────────── 炮手 ─────────────────────────

test('能量弹：被墙挡住不会穿墙伤到玩家（扫掠检测）', () => {
  const game = createGame({ seed: 1 });
  game.setGate('gateAB', false); // 关上 AB 通道的闸门：门板厚 0.8 米
  game.teleport(0, -25, 0); // 玩家在通道里、门板另一侧
  const before = game.getState().player;

  // 从 A 区朝玩家打一颗能量弹（玩家在 -Z 方向，所以弹丸朝 -Z 飞）
  game.getBolts().push(createBolt('bolt-test', 0, 1.5, -20, 0, -0.03, -0.9995));
  const events = collectEvents(game, 1, idle());

  const hit = events.find((e) => e.type === 'boltHit');
  assert.ok(hit, '能量弹应该命中');
  assert.equal(hit.surface, 'world', '应该打在门板上');
  assert.ok(Math.abs(hit.point.z + 22.6) < 1e-6, `命中点 z = ${hit.point.z}，应该是门板南面 -22.6`);
  assert.equal(game.getBolts().length, 0, '命中后弹丸消失');

  const after = game.getState().player;
  assert.equal(after.shield, before.shield, '隔墙不应该掉护盾');
  assert.equal(after.hp, before.hp, '隔墙不应该掉生命');
  assert.equal(events.filter((e) => e.type === 'hurt').length, 0, '不应该有受伤事件');
});

test('能量弹：玩家在弹丸到达前闪避（无敌）则不掉血', () => {
  // 对照：站着不动会被打中
  const control = createGame({ seed: 1 });
  control.teleport(0, 0, 0);
  control.spawnEnemy('gunner', 0, -14, { ready: true });
  const controlHurt = collectEvents(control, 3, idle()).find(
    (e) => e.type === 'hurt' && e.source === 'bolt',
  );
  assert.ok(controlHurt, '对照组：站着不动应该被能量弹打中');
  assert.equal(controlHurt.amount, E.gunner.boltDamage);

  // 实验：迎着弹丸朝炮手方向闪避，弹丸正好在无敌时间内穿过玩家
  const game = createGame({ seed: 1 });
  game.teleport(0, 0, 0);
  game.spawnEnemy('gunner', 0, -14, { ready: true });
  let dodged = false;
  let closest = Infinity;
  let touchedWhileInvulnerable = false;
  const events = collectEvents(game, 3, () => {
    const p = game.getState().player;
    const bolt = game.getBolts()[0];
    let dodge = false;
    if (bolt) {
      const d = Math.hypot(bolt.x - p.x, bolt.z - p.z);
      closest = Math.min(closest, d);
      if (p.invulnerable && d <= P.radius + E.gunner.boltRadius) touchedWhileInvulnerable = true;
      if (!dodged && d <= 6) {
        dodge = true;
        dodged = true;
      }
    }
    return idle({ dodge, moveZ: dodge ? 1 : 0, aimYaw: 0 });
  });

  assert.ok(dodged, '应该触发了闪避');
  assert.ok(events.some((e) => e.type === 'dodge'), '应该产生闪避事件');
  assert.equal(events.filter((e) => e.type === 'hurt').length, 0, '无敌时间内不应该受伤');
  assert.ok(touchedWhileInvulnerable, `弹丸应该确实穿过了玩家（最近 ${closest.toFixed(2)} 米），否则这个测试没有意义`);
  assert.equal(game.getState().player.shield, S.shield);
  assert.equal(game.getState().player.hp, S.hp);
});

test('炮手：保持 12–18 米且有视线，预警线方向锁定后不再跟踪', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 0, 0);
  const gunner = game.spawnEnemy('gunner', 0, -20, { ready: true });
  const events = collectEvents(game, 2, idle());
  const telegraph = events.find((e) => e.type === 'enemyTelegraph');
  assert.ok(telegraph, '2 秒内应该亮起预警线');
  assert.equal(telegraph.duration, E.gunner.telegraph);
  // 预警线的终点打在墙上（或者到最大射程），不会穿过墙
  assert.ok(telegraph.toZ > 0 && telegraph.toZ <= 18.0001, `预警线终点 z = ${telegraph.toZ}`);

  // 预警开始后玩家横向走开：预警线方向不变，弹丸也不拐弯
  const fire = events.find((e) => e.type === 'enemyFire');
  assert.ok(fire, '预警结束后应该开火');
  assert.ok(Math.abs(fire.dirX) < 1e-6, '锁定方向没有跟着玩家转');
  const d = Math.hypot(gunner.x, gunner.z);
  assert.ok(
    d >= E.gunner.preferMin - 0.6 && d <= E.gunner.preferMax + E.gunner.engageSlack + 1e-6,
    `炮手开火时距离 ${d.toFixed(2)} 米，应该已经贴近到 12–18 米区间`,
  );
});

// ───────────────────────── 滚雷 ─────────────────────────

test('滚雷：被击毁时对 3 米内的工蜂造成伤害；隔墙的目标不受伤', () => {
  const game = createGame({ seed: 1 });
  game.setGate('gateAB', false);
  game.teleport(0, -10, 0);
  const roller = game.spawnEnemy('roller', 0, -21.5);
  const near = freeze(game.spawnEnemy('drone', 2.2, -21.5)); // 空旷处，距离 2.2 米
  const behind = freeze(game.spawnEnemy('drone', 0, -25)); // 门板另一侧，距离 3.5 米
  freeze(roller);

  const aim = aimAt(game, roller.x, 0.5, roller.z);
  const events = collectEvents(game, 1.5, idle({ ...aim, fire: true }));

  const explosion = events.find((e) => e.type === 'explosion');
  assert.ok(explosion, '滚雷被打死时应该立刻爆炸');
  assert.equal(explosion.radius, E.roller.blastRadius);
  assert.ok(
    events.some((e) => e.type === 'destroy' && e.entityId === roller.id && e.cause === 'shot'),
    '滚雷的击毁原因应该是玩家击毁',
  );

  assert.equal(near.hp, 0, '3 米内的工蜂应该被炸死');
  assert.equal(near.dead, true);
  assert.equal(near.ai.deathCause, 'blast');

  assert.equal(behind.hp, E.drone.hp, '隔墙的工蜂不应该受伤');
  assert.equal(behind.dead, false);

  const player = game.getState().player;
  assert.equal(player.shield, S.shield, '11 米外的玩家不应该受伤');
  assert.equal(player.hp, S.hp);
});

test('滚雷：冲到 2.5 米内停下闪烁 0.8 秒后自爆，对玩家的伤害按距离衰减', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 0, 0);
  const roller = game.spawnEnemy('roller', 0, -9, { ready: true });
  const events = collectEvents(game, 3, idle());

  const arm = events.find((e) => e.type === 'enemyArm');
  const explosion = events.find((e) => e.type === 'explosion');
  assert.ok(arm, '进入 2.5 米应该开始闪烁');
  assert.equal(arm.duration, E.roller.fuse);
  assert.ok(explosion, '闪烁结束后应该爆炸');
  assert.equal(explosion.step - arm.step, Math.round(E.roller.fuse / FIXED_DT), '闪烁时长应为 0.8 秒');

  // 爆炸前它已经停下
  assert.ok(Math.hypot(roller.x, roller.z) <= E.roller.triggerRange + 0.3);

  const hurt = events.find((e) => e.type === 'hurt' && e.source === 'blast');
  assert.ok(hurt, '2.5 米内的玩家应该被炸到');
  const d = Math.hypot(explosion.x, explosion.z);
  const expected = E.roller.playerDamage * (1 - (1 - E.roller.playerDamageMinFactor) * (d / E.roller.blastRadius));
  assert.ok(Math.abs(hurt.amount - expected) < 1e-6, `伤害 ${hurt.amount}，按距离 ${d.toFixed(2)} 应为 ${expected.toFixed(3)}`);
});

// ───────────────────────── 玩家生存 ─────────────────────────

test('护盾：4 秒未受伤后以每秒 12 回复；生命不自动回复', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 0, 0);

  assert.equal(game.hurtPlayer(60, 0, -5, 'bite'), true);
  let player = game.getState().player;
  assert.equal(player.shield, 0, '60 点伤害先扣光 50 点护盾');
  assert.equal(player.hp, S.hp - 10, '剩下 10 点扣生命');
  const events = game.drainEvents();
  assert.equal(events.filter((e) => e.type === 'hurt').length, 1);
  assert.equal(events.filter((e) => e.type === 'shieldBreak').length, 1, '护盾被打破应该有一次碎裂事件');

  player = run(game, 3.9, idle()).player;
  assert.equal(player.shield, 0, '4 秒之前不回复');

  player = run(game, 2.1, idle()).player;
  assert.ok(
    Math.abs(player.shield - 12 * 2) < 0.5,
    `受伤 6 秒后护盾应为 ${12 * 2} 左右，实际 ${player.shield.toFixed(2)}`,
  );
  assert.equal(player.hp, S.hp - 10, '生命不自动回复');
});

test('闪避无敌时间内不受任何伤害', () => {
  const game = createGame({ seed: 1 });
  game.teleport(0, 0, 0);
  // 第一步按下闪避：这一帧玩家进入无敌
  game.step(FIXED_DT, idle({ dodge: true, moveZ: 1 }));
  assert.equal(game.getState().player.invulnerable, true);
  game.drainEvents();
  assert.equal(game.hurtPlayer(40, 0, -5, 'bite'), false, '无敌时不应该扣血');
  assert.equal(game.getState().player.shield, S.shield);
  assert.equal(game.getState().player.hp, S.hp);
});

test('死亡与重开：生命归零进入死亡状态、输入失效；重开后回到区域出生点并清空敌人', () => {
  const game = createGame({ seed: 3 });
  game.teleport(4, 6, 0);
  game.spawnEnemy('drone', 4, 0, { ready: true });

  game.hurtPlayer(500, 4, 0, 'bite');
  let state = game.getState();
  assert.equal(state.player.dead, true);
  assert.equal(state.player.hp, 0);
  const deadEvents = game.drainEvents();
  assert.equal(deadEvents.filter((e) => e.type === 'playerDead').length, 1);

  // 死亡后按什么键都不动
  const deadX = state.player.x;
  const deadZ = state.player.z;
  state = run(game, 1, idle({ moveX: 1, moveZ: 1, fire: true, dodge: true }));
  assert.equal(state.player.x, deadX, '死亡后不应该再移动');
  assert.equal(state.player.z, deadZ);
  assert.equal(state.weapon.magazine, CONFIG.weapon.magazineSize, '死亡后不应该再开火');

  // 重开
  const zoneId = game.restart();
  assert.equal(zoneId, 'A');
  const restartEvents = game.drainEvents();
  assert.equal(restartEvents.filter((e) => e.type === 'restart').length, 1);
  state = game.getState();
  const spawn = game.level.spawns.A.player;
  assert.equal(state.player.x, spawn.x);
  assert.equal(state.player.z, spawn.z);
  assert.equal(state.player.dead, false);
  assert.equal(state.player.hp, S.hp);
  assert.equal(state.player.shield, S.shield);
  assert.equal(state.aliveEnemies, 0, '敌人应该被清空');
  assert.equal(state.bolts.length, 0);

  // 重开后又能动了
  state = run(game, 0.5, idle({ moveZ: 1, aimYaw: 0 }));
  assert.ok(state.player.z < spawn.z - 0.5, '重开后应该能正常移动');
});

// ───────────────────────── 波次导演（原地站着不动的一局） ─────────────────────────

test('无敌玩家在 A 区原地站 60 秒：第 1 波 8 只工蜂分批出生，无异常、无 NaN、不在墙内或地图外', () => {
  const game = createGame({ seed: 7, god: true, waves: true });
  const level = game.level;
  const colliders = game.getColliders();
  const kinds = { drone: 0, gunner: 0, roller: 0 };
  /** 每个出生批次：第几个逻辑步、这一批几只 */
  const batches = [];
  let maxAlive = 0;
  let maxTotal = 0;

  for (let i = 0; i < 60 * 60; i++) {
    game.step(FIXED_DT, idle());
    const state = game.getState();
    const p = state.player;

    assert.ok(
      Number.isFinite(p.x) && Number.isFinite(p.z) && Number.isFinite(p.vx) && Number.isFinite(p.vz),
      `第 ${i} 步玩家坐标出现非数值`,
    );
    assert.equal(p.hp, S.hp, '无敌时生命不变');
    assert.equal(p.shield, S.shield, '无敌时护盾不变');
    assert.equal(p.dead, false);

    maxAlive = Math.max(maxAlive, state.aliveEnemies);
    assert.ok(state.aliveEnemies <= CONFIG.director.maxAlive, `第 ${i} 步存活敌人 ${state.aliveEnemies} 超过上限`);

    const entities = game.getEntities();
    let total = 0;
    for (const e of entities) {
      if (e.faction !== 'enemy') continue;
      total += 1;
      assert.ok(
        Number.isFinite(e.x) && Number.isFinite(e.z) && Number.isFinite(e.ai.yaw) && Number.isFinite(e.ai.speed),
        `第 ${i} 步 ${e.id} 出现非数值`,
      );
      assert.ok(isInsideMap(level, e.x, e.z), `第 ${i} 步 ${e.id} 在地图外 (${e.x.toFixed(2)}, ${e.z.toFixed(2)})`);
      assert.ok(
        !circleHitsAny(e.x, e.z, e.radius - 0.05, e.height, colliders),
        `第 ${i} 步 ${e.id} 在墙体内部 (${e.x.toFixed(2)}, ${e.z.toFixed(2)})`,
      );
    }
    maxTotal = Math.max(maxTotal, total);
    assert.ok(total <= CONFIG.director.maxAlive + 4, `第 ${i} 步敌人实体数 ${total} 异常（死亡的表现期最多 4 只）`);

    for (const ev of game.drainEvents()) {
      if (ev.type === 'enemySpawn') {
        kinds[ev.kind] += 1;
        const last = batches[batches.length - 1];
        if (last && last.tick === i) last.size += 1;
        else batches.push({ tick: i, size: 1 });
      }
      assert.notEqual(ev.type, 'hurt', '无敌时不应该有受伤事件');
    }
  }

  const d = game.getDirector();
  assert.equal(d.phase, 'wave', '站着不动打不完第 1 波，应该一直停在 wave 阶段');
  assert.equal(d.waveIndex, 0);
  assert.equal(d.queue.length, 0, '这一波应该已经全部出生');
  assert.equal(d.spawned, 8, `第 1 波配置是工蜂 ×8，实际出生 ${d.spawned}`);
  assert.equal(kinds.drone, 8, '第 1 波只有工蜂');
  assert.equal(kinds.gunner + kinds.roller, 0);

  // 分批：每批 3–5 只，批次间隔 2–3 秒（多等一步的误差）
  assert.ok(batches.length >= 2, `8 只应该分 2–3 批出生，实际 ${batches.length} 批`);
  for (let b = 0; b < batches.length; b++) {
    assert.ok(
      batches[b].size >= CONFIG.director.batchMin && batches[b].size <= CONFIG.director.batchMax,
      `第 ${b + 1} 批 ${batches[b].size} 只，超出每批 3–5 只`,
    );
    if (b > 0) {
      const gap = (batches[b].tick - batches[b - 1].tick) * FIXED_DT;
      assert.ok(
        gap >= CONFIG.director.batchIntervalMin - 1e-6 && gap <= CONFIG.director.batchIntervalMax + FIXED_DT + 1e-6,
        `第 ${b} 批与第 ${b + 1} 批间隔 ${gap.toFixed(3)} 秒，超出 2–3 秒`,
      );
    }
  }
  // 第 1 波在进入区域 2 秒后开始
  assert.ok(
    batches[0].tick * FIXED_DT >= CONFIG.director.firstWaveDelay - 1e-6 &&
      batches[0].tick * FIXED_DT <= CONFIG.director.firstWaveDelay + FIXED_DT + 1e-6,
    `第 1 波应该从第 2 秒开始，实际 ${(batches[0].tick * FIXED_DT).toFixed(3)} 秒`,
  );
  assert.ok(maxAlive >= 3 && maxAlive <= CONFIG.director.maxAlive, `同屏最多 ${maxAlive} 只`);
  assert.ok(maxTotal <= CONFIG.director.maxAlive, `敌人实体数最多 ${maxTotal}`);
  assert.ok(game.getFlow().recomputes <= 60 / CONFIG.flow.updateInterval + 2, '玩家不动时流场最多重算一次');
});
