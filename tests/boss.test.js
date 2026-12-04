/**
 * 步骤 7：C 区 Boss「掘心者」。
 *
 * 这里断言的是 Boss 战的「规则」：阶段线与无敌、冲撞撞柱、弱点倍率、回旋光束的遮挡与闪避、
 * 每个招式的前摇时长，以及「机器人能不能在限定时间内打赢」「玩家死了重来会怎样」。
 *
 * 逻辑层（src/sim/boss.js）只读不改。为了让局面确定，测试会直接摆位、或改 Boss 的运行时状态
 * （朝向 / 上一招 / 招式间隙）——每一处都在注释里写明了为什么。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { CONFIG, FIXED_DT } from '../src/sim/config.js';
import { BOSS_MOVES, classifyHit, damageBoss, partMultiplier } from '../src/sim/boss.js';
import { wrapAngle } from '../src/sim/camera.js';
import { createBot, botInput } from '../src/sim/bot.js';
import { collectEvents, idle } from './helpers.js';

const B = CONFIG.boss;
const PLAYER_R = CONFIG.player.radius;

/** 从 (x, z) 看向 (tx, tz) 的偏航角（与逻辑层一致：yaw = 0 朝 -Z） */
function yawTo(x, z, tx, tz) {
  return Math.atan2(-(tx - x), -(tz - z));
}

/** 机身装甲上的一点（机身正上方：不在两个核心球里，也不在钻头锥里） */
function bodyPoint(e) {
  return { x: e.x, y: B.height * 0.75, z: e.z };
}

/** 机身局部坐标（forward / up / side）→ 世界坐标；forward 为正表示机身正前方 */
function localPoint(e, forward, up, side = 0) {
  const yaw = e.boss.yaw;
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  return { x: e.x + fx * forward - fz * side, y: up, z: e.z + fz * forward + fx * side };
}

/** 开一局直接进 C 区打 Boss，并推进到 Boss 已经存在（跳过登场演出） */
function bossGame(options = {}) {
  const game = createGame({ seed: 5, startZone: 'C', waves: true, bossIntro: false, ...options });
  game.step(FIXED_DT, idle());
  const e = game.getBoss();
  assert.ok(e, '进入 C 区后 Boss 应该已经生成');
  return { game, e, b: e.boss, ctx: game.getBossCtx() };
}

// ───────────────────────── 1. 阶段阈值与无敌 ─────────────────────────

test('熔毁难度缩短 Boss 招式间歇并按倍率调整生命，阶段线按实际生命计算', () => {
  const standard = bossGame();
  const { e, b, ctx } = bossGame({ difficulty: 'meltdown' });
  assert.equal(e.maxHp, B.hp * 1.2);
  assert.equal(b.gapLeft, standard.b.gapLeft * 0.8);
  damageBoss(e, 1e9, bodyPoint(e), ctx);
  assert.equal(e.hp, e.maxHp * B.phase2At);
  assert.equal(b.mode, 'shift');
});

test('玩家先损毁时本局失败，Boss 先被击败时保护玩家直至结算', () => {
  for (const playerFirst of [true, false]) {
    const { game, e, ctx } = bossGame({ bossPhase: 3 });
    if (playerFirst) game.hurtPlayer(10000, e.x, e.z);
    damageBoss(e, 1e9, bodyPoint(e), ctx);
    if (!playerFirst) game.hurtPlayer(10000, e.x, e.z);
    const events = collectEvents(game, 7, idle);
    assert.equal(game.isPlayerDead(), playerFirst);
    assert.equal(game.getDirector().victory, !playerFirst);
    assert.equal(events.filter(({ type }) => type === 'victory').length, playerFirst ? 0 : 1);
  }
});

test('阶段线：血量到 66% / 33% 进转阶段；转阶段 2 秒无敌、玩家不受伤；一次伤害不会跨两个阶段', () => {
  const { game, e, b, ctx } = bossGame();
  assert.equal(b.mode, 'idle', '跳过登场演出时 Boss 直接进入招式间隙');
  assert.equal(b.invulnerable, false);
  assert.equal(e.hp, B.hp, '满血 6000');
  assert.equal(b.phase, 1);

  // 没打到阶段线：不转阶段
  const first = damageBoss(e, 1000, bodyPoint(e), ctx);
  assert.equal(first.dealt, 1000);
  assert.equal(e.hp, B.hp - 1000);
  assert.equal(b.mode, 'idle', '血量还在 66% 以上，不会转阶段');

  // 一次大伤害：血量被卡在 66% 阶段线上，进入转阶段
  const shift = damageBoss(e, 1e9, bodyPoint(e), ctx);
  assert.equal(shift.blocked, false, '这一下本身是算数的');
  assert.ok(Math.abs(e.hp - B.hp * B.phase2At) < 1e-6, `血量被卡在 66%（${e.hp}）`);
  assert.equal(b.mode, 'shift');
  assert.equal(b.phase, 1, '阶段要等转阶段演出演完才变');
  assert.equal(b.invulnerable, true);
  assert.ok(game.drainEvents().some((ev) => ev.type === 'bossPhaseShift' && ev.phase === 2), '发出转阶段事件');

  // 转阶段期间无敌：伤害不扣血
  const hp = e.hp;
  const blocked = damageBoss(e, 500, bodyPoint(e), ctx);
  assert.equal(blocked.blocked, true, '转阶段期间伤害被挡掉');
  assert.equal(blocked.dealt, 0);
  assert.equal(e.hp, hp, '无敌期间不扣血');
  assert.equal(game.getState().player.immune, true, '演出期间玩家不受伤');

  // 演出持续 2 秒「真实时间」：开头 0.4 秒是慢动作（timeScale 0.4），要按 h / timeScale 还原
  let real = 0;
  let steps = 0;
  let sawSlowmo = false;
  while (b.mode === 'shift' && steps < 600) {
    const scale = game.getTimeScale();
    if (scale !== 1) sawSlowmo = true;
    game.step(FIXED_DT, idle());
    game.drainEvents();
    real += FIXED_DT / scale;
    steps += 1;
  }
  assert.ok(sawSlowmo, '转阶段开头应该有慢动作');
  assert.ok(Math.abs(real - B.phaseShiftTime) <= FIXED_DT, `转阶段真实时长 ${real.toFixed(3)} 秒，应为 2 秒`);
  assert.equal(b.phase, 2, '演出结束后进入第二阶段');
  assert.equal(b.mode, 'idle');
  assert.equal(b.invulnerable, false, '演出结束后恢复可打');
  assert.equal(game.getState().player.immune, false);
  assert.ok(Math.abs(e.hp - B.hp * B.phase2At) < 1e-6, '一次伤害没有跨到 33%：血量还停在 66%');

  // 第二阶段：一次大伤害把血量卡在 33%，再转一次阶段
  const shift2 = damageBoss(e, 1e9, bodyPoint(e), ctx);
  assert.equal(shift2.blocked, false);
  assert.ok(Math.abs(e.hp - B.hp * B.phase3At) < 1e-6, `血量被卡在 33%（${e.hp}）`);
  assert.equal(b.mode, 'shift');
  assert.equal(b.phase, 2);
  assert.equal(damageBoss(e, 500, bodyPoint(e), ctx).blocked, true, '第二次转阶段同样无敌');
  let steps2 = 0;
  while (b.mode === 'shift' && steps2 < 600) {
    game.step(FIXED_DT, idle());
    game.drainEvents();
    steps2 += 1;
  }
  assert.equal(b.phase, 3);
  assert.equal(b.mode, 'idle');
  assert.ok(Math.abs(e.hp - B.hp * B.phase3At) < 1e-6, '血量仍停在 33%');

  // 第三阶段没有阶段线了：一次伤害可以直接打死
  const kill = damageBoss(e, 1e9, bodyPoint(e), ctx);
  assert.equal(kill.killed, true);
  assert.equal(e.hp, 0);
  assert.equal(b.mode, 'dying', '血量归零进入击败演出');
  assert.equal(b.invulnerable, true);
});

// ───────────────────────── 2. 钻头冲撞撞柱 ─────────────────────────

test('钻头冲撞撞柱：柱子从碰撞体里消失并记入 destroyedPillars，Boss 眩晕 3 秒且受伤 ×1.5', () => {
  const { game, e, b, ctx } = bossGame();

  // 摆位：Boss 在 (-6, -97)，正对 pillarC_3（-9, -88），玩家站在柱子另一侧 12 米处。
  // 这条冲撞线上只有 pillarC_3 一根柱子（其余三根的横向偏差都超过预警带半宽 + 柱半径）。
  game.placeEntity('boss', -6, -97);
  game.teleport(-9.79, -85.62, 0);
  b.yaw = yawTo(e.x, e.z, -9.79, -85.62);
  b.prevYaw = b.yaw;
  // 把上一招记成弹幕、间隙清零：这样选招时只剩冲撞一个候选（震地要 7 米内，熔流 / 光束要第二、三阶段）
  b.lastMoveId = 'barrage';
  b.gapLeft = 0;

  const intactBefore = ctx.intactPillars().map((p) => p.id);
  assert.ok(intactBefore.includes('pillarC_3'), '开局 4 根柱子都是完好的');
  assert.ok(game.getColliders().some((c) => c.id === 'pillarC_3'), '完好的柱子在碰撞体里');
  assert.deepEqual(game.getState().destroyedPillars, []);

  const events = [];
  let hitStep = -1;
  for (let i = 0; i < 600 && hitStep < 0; i++) {
    game.step(FIXED_DT, idle());
    for (const ev of game.drainEvents()) {
      events.push({ ...ev, step: i });
      if (ev.type === 'bossPillarHit') hitStep = i;
    }
  }
  assert.ok(hitStep >= 0, '冲撞应该撞上柱子');
  const windup = events.find((ev) => ev.type === 'bossMoveWindup');
  assert.equal(windup.moveId, 'charge', '这一招是冲撞');
  assert.ok(
    events.some((ev) => ev.type === 'pillarDestroyed' && ev.pillarId === 'pillarC_3'),
    '发出柱子被撞毁的事件',
  );
  assert.ok(
    events.some((ev) => ev.type === 'bossPillarHit' && ev.pillarId === 'pillarC_3' && ev.stun === B.pillarStun),
    '撞柱事件里带着眩晕时长',
  );

  // 柱子：从碰撞体里消失（换成残骸），记入 destroyedPillars，不再是「完好立柱」
  const ids = game.getColliders().map((c) => c.id);
  assert.ok(!ids.includes('pillarC_3'), '被撞毁的柱子不再参与碰撞');
  assert.ok(ids.includes('pillarC_3_stump'), '换成断柱 + 碎块');
  assert.deepEqual(game.getState().destroyedPillars, ['pillarC_3']);
  assert.deepEqual(ctx.intactPillars().map((p) => p.id), ['pillarC_1', 'pillarC_2', 'pillarC_4']);

  // Boss：撞晕 3 秒
  assert.equal(b.mode, 'stunned');
  assert.equal(b.stunCause, 'pillar');
  assert.equal(b.stunLeft, B.pillarStun, '眩晕时长 = 配置的 3 秒');
  assert.equal(game.getState().player.hp + game.getState().player.shield, CONFIG.survival.hp + CONFIG.survival.shield, '柱子挡在中间，玩家没被撞到');

  // 眩晕期间伤害 ×1.5：打机身 100 → 150
  const hit = damageBoss(e, 100, bodyPoint(e), ctx);
  assert.equal(hit.part, 'body');
  assert.equal(hit.multiplier, B.stunDamageMul, '眩晕期间伤害倍率 1.5');
  assert.equal(hit.dealt, 150, '打机身 100 → 150');

  // 眩晕真实持续 3 秒（从 bossStun 到 bossStunEnd）
  let stunSteps = 0;
  while (b.mode === 'stunned' && stunSteps < 600) {
    game.step(FIXED_DT, idle());
    for (const ev of game.drainEvents()) if (ev.type === 'bossStunEnd') events.push({ ...ev, step: hitStep + 1 + stunSteps });
    stunSteps += 1;
  }
  const stun = events.find((ev) => ev.type === 'bossStun');
  const stunEnd = events.find((ev) => ev.type === 'bossStunEnd');
  assert.ok(stun && stunEnd, '有眩晕开始与结束两个事件');
  assert.equal(stun.duration, B.pillarStun);
  assert.ok(
    Math.abs((stunEnd.step - stun.step) * FIXED_DT - B.pillarStun) <= FIXED_DT,
    `眩晕持续 ${((stunEnd.step - stun.step) * FIXED_DT).toFixed(3)} 秒，应为 3 秒`,
  );
  assert.equal(b.mode, 'idle', '眩晕结束后回到招式间隙');
  assert.equal(b.stunCause, null);
});

// ───────────────────────── 3. 弱点倍率 ─────────────────────────

test('弱点倍率：背部核心 ×2、正面钻头 ×0.5、第三阶段胸口核心 ×2；前两阶段胸口只算机身 ×1', () => {
  assert.equal(partMultiplier('core'), B.coreDamageMul);
  assert.equal(partMultiplier('drill'), B.drillDamageMul);
  assert.equal(partMultiplier('body'), 1);

  // 命中点：背部核心球心、钻头锥面上的一点、胸口核心球心、胸口球内（钻头锥之外）的一点
  const points = (e) => ({
    back: localPoint(e, B.backCore.forward, B.backCore.up),
    drill: localPoint(e, 3.6, B.drill.up),
    chestCenter: localPoint(e, B.chestCore.forward, B.chestCore.up),
    // 胸口核心球内、但高出钻头锥的一点（机器人第三阶段瞄的就是这里）
    chest: localPoint(e, B.chestCore.forward, B.chestCore.up + 0.3),
  });

  // ── 第一阶段 ──
  {
    const { e, b, ctx } = bossGame();
    assert.equal(b.phase, 1);
    const pt = points(e);
    // 反算：命中点换回机身局部坐标，应当正好落在背部核心球里（而且在机身背后）
    const dx = pt.back.x - e.x;
    const dz = pt.back.z - e.z;
    const fx = -Math.sin(b.yaw);
    const fz = -Math.cos(b.yaw);
    const forward = dx * fx + dz * fz;
    const side = dx * -fz + dz * fx;
    assert.ok(forward < 0, '背部核心在机身背后');
    assert.ok(
      Math.hypot(forward - B.backCore.forward, pt.back.y - B.backCore.up, side) <= B.backCore.radius,
      '命中点落在背部核心球内',
    );
    assert.equal(classifyHit(e, pt.back), 'core', '从背后打才判定为背部核心');

    let hit = damageBoss(e, 100, bodyPoint(e), ctx);
    assert.equal(hit.part, 'body');
    assert.equal(hit.multiplier, 1, '机身 ×1');
    assert.equal(hit.dealt, 100);

    hit = damageBoss(e, 100, pt.back, ctx);
    assert.equal(hit.part, 'core', '背部核心');
    assert.equal(hit.multiplier, 2, '背部核心 ×2');
    assert.equal(hit.dealt, 200);

    // 同一个世界点，机身转 180° 之后它就在正面了：不算核心（必须绕到背后才打得到）
    b.yaw = wrapAngle(b.yaw + Math.PI);
    assert.notEqual(classifyHit(e, pt.back), 'core', '从正面打同一个点不算背部核心');
    b.yaw = wrapAngle(b.yaw + Math.PI);

    hit = damageBoss(e, 100, pt.drill, ctx);
    assert.equal(hit.part, 'drill', '正面钻头');
    assert.equal(hit.multiplier, 0.5, '钻头 ×0.5');
    assert.equal(hit.dealt, 50);

    assert.notEqual(classifyHit(e, pt.chestCenter), 'core', '第一阶段胸口核心还没外露，不算弱点');
    hit = damageBoss(e, 100, pt.chest, ctx);
    assert.equal(hit.part, 'body', '第一阶段胸口只算机身');
    assert.equal(hit.multiplier, 1);
    assert.equal(hit.dealt, 100);
    assert.equal(b.phase, 1, '这些伤害加起来还不到阶段线');
  }

  // ── 第二阶段 ──
  {
    const { e, b, ctx } = bossGame({ bossPhase: 2 });
    assert.equal(b.phase, 2);
    const pt = points(e);
    assert.notEqual(classifyHit(e, pt.chestCenter), 'core', '第二阶段胸口核心同样没外露');
    const hit = damageBoss(e, 100, pt.chest, ctx);
    assert.equal(hit.part, 'body', '第二阶段胸口只算机身');
    assert.equal(hit.multiplier, 1);
    assert.equal(hit.dealt, 100);
  }

  // ── 第三阶段 ──
  {
    const { e, b, ctx } = bossGame({ bossPhase: 3 });
    assert.equal(b.phase, 3);
    const pt = points(e);

    let hit = damageBoss(e, 100, pt.chestCenter, ctx);
    assert.equal(hit.part, 'core', '第三阶段胸口核心外露');
    assert.equal(hit.multiplier, 2, '胸口核心 ×2');
    assert.equal(hit.dealt, 200);

    hit = damageBoss(e, 100, pt.drill, ctx);
    assert.equal(hit.part, 'drill', '钻头仍然只算钻头');
    assert.equal(hit.multiplier, 0.5);
    assert.equal(hit.dealt, 50);

    hit = damageBoss(e, 100, pt.back, ctx);
    assert.equal(hit.part, 'core', '背部核心仍然 ×2');
    assert.equal(hit.dealt, 200);
  }
});

// ───────────────────────── 4. 回旋光束 ─────────────────────────

/**
 * 造一个「下一招必定是回旋光束」的局面。
 * 第三阶段 + 跳过登场；把 Boss 挪到场地北侧 (0, -110)，玩家留在 C 区出生点（距离 26 米）：
 *   - 距离 > 23 米 → 弹幕（6.5–23 米）与震地（7 米内）都用不上；
 *   - 机身背对玩家 → 冲撞的预警带压不到玩家（带子要落在玩家身上才用得上）；
 *   - 把上一招记成熔流喷发 → 同一招不连续出现两次。
 * 于是候选只剩回旋光束，选招结果不依赖随机数。
 */
function beamGame(seed) {
  const game = createGame({ seed, startZone: 'C', waves: true, bossPhase: 3, bossIntro: false });
  game.step(FIXED_DT, idle());
  const e = game.getBoss();
  const b = e.boss;
  game.placeEntity('boss', 0, -110);
  const p = game.getState().player;
  b.yaw = wrapAngle(yawTo(e.x, e.z, p.x, p.z) + Math.PI);
  b.prevYaw = b.yaw;
  b.lastMoveId = 'eruption';
  b.gapLeft = 0;
  game.step(FIXED_DT, idle());
  game.drainEvents();
  assert.equal(b.moveId, 'beam', '下一招应该是回旋光束');
  assert.equal(b.mode, 'windup');
  return { game, e, b };
}

/**
 * 从光束前摇一路跑到光束收招，记录：受伤事件、光束「正对玩家」的步数、
 * 其中被挡住（够不着玩家）的步数、被照到的步数、无敌期间被照到的步数、接触计时的最大值。
 * @param {boolean} dodge 被光束照到且当前不无敌时，下一步按下闪避
 */
function runBeam(game, dodge = false) {
  const e = game.getBoss();
  const b = e.boss;
  const cfg = B.moves.beam;
  const out = {
    events: [],
    hurts: [],
    aimedSteps: 0,
    blockedSteps: 0,
    touchSteps: 0,
    invulnTouchSteps: 0,
    maxContact: 0,
    dodges: 0,
    steps: 0,
  };
  let dodgeNext = false;

  for (let i = 0; i < 1500; i++) {
    game.step(FIXED_DT, idle({ dodge: dodgeNext }));
    if (dodgeNext) {
      out.dodges += 1;
      dodgeNext = false;
    }
    out.steps += 1;
    const state = game.getState();
    for (const ev of game.drainEvents()) {
      out.events.push({ ...ev, step: i });
      if (ev.type === 'hurt') out.hurts.push({ ...ev, step: i });
    }

    const bm = state.boss.boss.beam;
    if (!bm) {
      // 前摇期间光束还不存在；收招之后光束结束
      if (b.mode !== 'windup') break;
      continue;
    }
    out.maxContact = Math.max(out.maxContact, bm.contact);
    if (bm.touched) {
      out.touchSteps += 1;
      if (state.player.invulnerable) out.invulnTouchSteps += 1;
      else if (dodge) dodgeNext = true;
    }

    // 光束正对玩家（横向偏差在判定带内）时，末端被什么挡住、够不够得着玩家
    const dx = state.player.x - e.x;
    const dz = state.player.z - e.z;
    for (let k = 0; k < 2; k++) {
      const a = k === 0 ? bm.angle : bm.angle + Math.PI;
      const ax = -Math.sin(a);
      const az = -Math.cos(a);
      const along = dx * ax + dz * az;
      const lateral = Math.abs(dx * -az + dz * ax);
      if (along < cfg.startOffset || lateral > cfg.halfWidth + PLAYER_R) continue;
      out.aimedSteps += 1;
      const len = k === 0 ? bm.lenA : bm.lenB;
      const block = k === 0 ? bm.blockA : bm.blockB;
      if (block && along > len + PLAYER_R) out.blockedSteps += 1;
    }
  }
  return out;
}

test('回旋光束：躲在完好的柱子后面全程不受伤；站在空地不动会被灼烧（每 0.1 秒 4.5 点）；闪避无敌期间不结算', () => {
  const cfg = B.moves.beam;

  // ── 情形一：玩家站在 pillarC_1（-9, -106）正后方（柱子夹在 Boss 与玩家之间）──
  {
    const { game } = beamGame(5);
    game.teleport(-10.97, -105.13, 0);
    const before = game.getState().player;
    const total = before.hp + before.shield;
    const r = runBeam(game);

    assert.ok(r.events.some((ev) => ev.type === 'bossBeamStart'), '光束出手');
    assert.ok(r.events.some((ev) => ev.type === 'bossBeamEnd'), '光束扫完全程并收招');
    assert.ok(r.aimedSteps > 0, '光束确实扫到过玩家所在的方向');
    assert.equal(r.blockedSteps, r.aimedSteps, '每一次正对玩家时都被这根柱子挡住、够不着玩家');
    assert.ok(
      r.events.some((ev) => ev.type === 'bossBeamPillar' && ev.pillarId === 'pillarC_1'),
      '发出过「光束打在柱子上」的事件',
    );
    assert.equal(r.hurts.length, 0, '躲在柱子后面全程不受伤');
    const after = game.getState().player;
    assert.equal(after.hp + after.shield, total, '生命与护盾一点没掉');
    assert.equal(game.getBoss().boss.stats.damageDealt, 0);
    assert.deepEqual(game.getState().destroyedPillars, [], '光束不会撞毁柱子');
  }

  // ── 情形二：玩家站在空地不动（离 Boss 4.5 米）──
  {
    const { game } = beamGame(5);
    game.teleport(0, -105.5, 0);
    const before = game.getState().player;
    const total = before.hp + before.shield;
    const r = runBeam(game);

    assert.ok(r.hurts.length >= 2, `站在空地上会被光束灼烧（实际 ${r.hurts.length} 次）`);
    const amount = cfg.dps * cfg.tick;
    assert.equal(amount, 4.5, '每次结算 = 每秒 45 × 0.1 秒');
    for (const h of r.hurts) {
      assert.equal(h.source, 'bossBeam');
      assert.equal(h.amount, amount, '单次伤害 = dps × tick');
    }
    // 同一趟扫过里的相邻两次结算相隔 0.1 秒（跨趟的那一次间隔远大于 0.1 秒）
    for (let i = 1; i < r.hurts.length; i++) {
      const gap = (r.hurts[i].step - r.hurts[i - 1].step) * FIXED_DT;
      if (gap < 0.5) {
        assert.ok(Math.abs(gap - cfg.tick) <= FIXED_DT + 1e-9, `相邻两次结算间隔 ${gap.toFixed(3)} 秒，应为 0.1 秒`);
      }
    }
    const after = game.getState().player;
    assert.equal(total - (after.hp + after.shield), r.hurts.length * amount, '掉的血正好等于结算次数 × 4.5');
    assert.equal(game.getBoss().boss.stats.damageDealt, r.hurts.length * amount);
  }

  // ── 情形三：被光束照到时用闪避的无敌穿过去 ──
  {
    const { game } = beamGame(5);
    game.teleport(0, -105.5, 0);
    const before = game.getState().player;
    const total = before.hp + before.shield;
    const r = runBeam(game, true);

    assert.ok(r.dodges >= 1, '应该至少闪避了一次');
    assert.ok(r.touchSteps > 0, '光束确实扫到过玩家');
    assert.ok(r.invulnTouchSteps > 0, '有被照到的步数落在闪避无敌窗口内');
    assert.ok(
      r.maxContact <= FIXED_DT + 1e-9,
      `接触计时在无敌期间不累计（最大 ${r.maxContact.toFixed(4)} 秒，只到「第一次被照到的那一步」）`,
    );
    assert.equal(r.hurts.length, 0, '无敌期间不结算伤害');
    const after = game.getState().player;
    assert.equal(after.hp + after.shield, total, '生命与护盾一点没掉');
    assert.equal(game.getBoss().boss.stats.damageDealt, 0);
  }
});

// ───────────────────────── 5. 前摇时长 ─────────────────────────

/** 规格里的前摇下限（秒） */
const WINDUP_SPEC = {
  barrage: 0.7,
  charge: 1.1,
  slam: 0.8,
  eruption: 1.0,
  summon: 0.8,
  beam: 1.2,
};

/**
 * 让机器人打一段 Boss 战，把每个招式「前摇开始 → 出手」的真实时长量出来。
 * 返回 { windups: { 招式: [时长…] }, eruptionWarn: [...], scaledSteps }。
 */
function measureWindups(seed, options, seconds) {
  const game = createGame({ seed, startZone: 'C', waves: true, god: true, autoUpgrades: 6, ...options });
  const bot = createBot({ seed });
  /** 前摇 / 出手事件所在的那几步里时间倍率不是 1 的话，按步数算时长就不准了 */
  const scaledSteps = new Set();
  const events = collectEvents(game, seconds, () => botInput(bot, game, FIXED_DT), (i, state) => {
    if (state.timeScale !== 1) scaledSteps.add(i);
  });

  const windups = {};
  const open = {};
  for (const ev of events) {
    if (ev.type === 'bossMoveWindup') {
      open[ev.moveId] = ev;
    } else if (ev.type === 'bossMoveStart') {
      const from = open[ev.moveId];
      if (!from) continue;
      delete open[ev.moveId];
      (windups[ev.moveId] ||= []).push({ seconds: (ev.step - from.step) * FIXED_DT, from: from.step, to: ev.step });
    }
  }

  // 熔流喷发：按「每一招」把预警圈分组（第一个圈和前摇事件在同一步里产生）
  const warnEvents = events.filter((ev) => ev.type === 'bossEruptionWarn');
  const eruptEvents = events.filter((ev) => ev.type === 'bossEruption');
  const starts = events.filter((ev) => ev.type === 'bossMoveWindup' && ev.moveId === 'eruption').map((ev) => ev.step);
  const eruptionWarn = starts.map((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : Infinity;
    const warns = warnEvents.filter((ev) => ev.step >= start && ev.step < end);
    return warns.map((w, k) => {
      const hit = eruptEvents.find((ev) => ev.hazardId === w.hazardId);
      return {
        delay: w.delay,
        gapToNext: k + 1 < warns.length ? (warns[k + 1].step - w.step) * FIXED_DT : null,
        warnToErupt: hit ? (hit.step - w.step) * FIXED_DT : null,
      };
    });
  });

  return { windups, eruptionWarn, scaledSteps, events };
}

test('前摇时长：配置值不低于规格；在真实对局里实测每个招式的前摇都不短于配置值', () => {
  // ── 配置 ──
  assert.deepEqual(Object.keys(BOSS_MOVES).sort(), Object.keys(WINDUP_SPEC).sort(), '招式表与规格表一一对应');
  for (const [id, spec] of Object.entries(WINDUP_SPEC)) {
    const cfg = B.moves[id];
    assert.ok(cfg.windup >= spec, `${id} 的前摇配置 ${cfg.windup} 秒，不应低于规格的 ${spec} 秒`);
  }

  // ── 实测：机器人对局，合起来覆盖全部 6 个招式 ──
  // 前两场是完整对局（一场从第一阶段打起，一场直接从第二阶段打起，覆盖召唤）。
  // 第三场只跑 8 秒：从第三阶段起、固定第一招是回旋光束。
  // 光束是第三阶段才有的招式，而无敌机器人 65 秒左右就能把 Boss 打掉 —— 留在第三阶段的时间只有十几秒、
  // 最多出三四招，按权重随机抽不到光束的概率有四成左右。靠运气覆盖招式会让这条测试时绿时红，
  // 所以单独开一局把它钉死（8 秒里只会出这一招，不会多出一组不完整的熔流预警圈）。
  const fights = [
    measureWindups(11, {}, 100),
    measureWindups(5, { bossPhase: 2 }, 100),
    measureWindups(7, { bossPhase: 3, bossFirstMove: 'beam' }, 8),
  ];
  const measured = {};
  for (const fight of fights) {
    for (const [id, list] of Object.entries(fight.windups)) {
      for (const w of list) {
        assert.ok(
          !fight.scaledSteps.has(w.from) && !fight.scaledSteps.has(w.to),
          `${id} 的前摇期间时间倍率应当是 1（否则按步数算的真实时长不准）`,
        );
        assert.ok(
          w.seconds >= B.moves[id].windup - 1e-9,
          `${id} 实测前摇 ${w.seconds.toFixed(4)} 秒，不应短于配置的 ${B.moves[id].windup} 秒`,
        );
        (measured[id] ||= []).push(w.seconds);
      }
    }
  }
  assert.deepEqual(
    Object.keys(measured).sort(),
    Object.keys(WINDUP_SPEC).sort(),
    '这几场对局合起来应该把 6 个招式都用到过',
  );
  for (const [id, list] of Object.entries(measured)) {
    console.log(`    前摇实测 ${id}：配置 ${B.moves[id].windup} 秒，实测 ${list.map((s) => s.toFixed(3)).join(' / ')} 秒`);
  }

  // ── 熔流喷发的预警圈：每个圈预警 1 秒、相邻两圈间隔 0.4 秒 ──
  const cfg = B.moves.eruption;
  const groups = fights.flatMap((f) => f.eruptionWarn).filter((g) => g.length > 0);
  assert.ok(groups.length >= 2, '应该至少出现过两招熔流喷发');
  let measuredWarns = 0;
  for (const group of groups) {
    assert.equal(group.length, cfg.count, `每一招标出 ${cfg.count} 个预警圈`);
    for (let i = 0; i < group.length; i++) {
      assert.equal(group[i].delay, cfg.warnTime, '预警事件里写的预警时长是 1 秒');
      if (group[i].gapToNext !== null) {
        assert.ok(
          Math.abs(group[i].gapToNext - cfg.interval) <= FIXED_DT,
          `相邻两圈间隔 ${group[i].gapToNext.toFixed(4)} 秒，应为 0.4 秒`,
        );
      }
      if (group[i].warnToErupt !== null) {
        measuredWarns += 1;
        // 预警圈在产生的那一步就开始计时（markEruption 与 stepHazards 在同一步里），所以从预警事件到喷发
        // 事件比配置的 1 秒少一个逻辑步（0.9833 秒）；这里按「不短于 1 秒 - 1 步」断言。
        assert.ok(
          group[i].warnToErupt >= cfg.warnTime - FIXED_DT - 1e-9,
          `预警圈从预警到喷发 ${group[i].warnToErupt.toFixed(4)} 秒，不应短于 1 秒（差一个逻辑步以内）`,
        );
      }
    }
  }
  assert.ok(measuredWarns >= cfg.count, `至少要有一招的 ${cfg.count} 个圈全部喷发完（实际量到 ${measuredWarns} 个）`);
});

// ───────────────────────── 6. 无敌机器人 8 分钟内击败 ─────────────────────────

test('无敌机器人（?boss=1）8 分钟内击败掘心者；全程每一步都没有 NaN', () => {
  const seed = 2026;
  const game = createGame({ seed, startZone: 'C', waves: true, god: true, autoUpgrades: 6 });
  const bot = createBot({ seed });
  const maxSteps = Math.round((8 * 60) / FIXED_DT);
  const bad = [];
  const note = (msg) => {
    if (bad.length < 8) bad.push(msg);
  };

  let victory = false;
  let steps = 0;
  for (; steps < maxSteps; steps++) {
    game.step(FIXED_DT, botInput(bot, game, FIXED_DT));
    game.drainEvents();
    const state = game.getState();

    // 玩家
    const p = state.player;
    if (!Number.isFinite(p.x + p.z + p.vx + p.vz + p.hp + p.shield + p.yaw + p.pitch)) {
      note(`第 ${steps} 步玩家出现非数值`);
    }
    // 相机
    const cam = state.camera;
    if (!Number.isFinite(cam.x + cam.y + cam.z + cam.tx + cam.ty + cam.tz + cam.fov)) {
      note(`第 ${steps} 步相机出现非数值`);
    }
    // 能量弹
    for (const bolt of state.bolts) {
      if (!Number.isFinite(bolt.x + bolt.y + bolt.z)) note(`第 ${steps} 步能量弹出现非数值`);
    }
    // Boss：坐标 / 朝向 / 血量 / 熔流圈 / 光束
    const boss = state.boss;
    if (boss) {
      const bb = boss.boss;
      if (!Number.isFinite(boss.x + boss.z + boss.hp + bb.yaw + bb.rise + bb.sink + bb.modeTime)) {
        note(`第 ${steps} 步 Boss 出现非数值`);
      }
      for (const hz of bb.hazards) {
        if (!Number.isFinite(hz.x + hz.z + hz.radius + hz.age)) note(`第 ${steps} 步熔流圈出现非数值`);
      }
      if (bb.beam && !Number.isFinite(bb.beam.angle + bb.beam.swept + bb.beam.lenA + bb.beam.lenB + bb.beam.contact)) {
        note(`第 ${steps} 步光束出现非数值`);
      }
    }

    if (state.director.victory) {
      victory = true;
      break;
    }
  }

  assert.deepEqual(bad, [], '全程不应出现非数值');
  const used = (steps + 1) * FIXED_DT;
  assert.ok(victory, `机器人应该在 8 分钟内击败 Boss（实际模拟 ${used.toFixed(1)} 秒）`);
  assert.ok(used <= 8 * 60, `用时 ${used.toFixed(1)} 秒，超过 8 分钟`);
  const state = game.getState();
  assert.equal(state.boss.boss.mode, 'dead', 'Boss 处于已击败状态');
  assert.equal(state.boss.hp, 0);
  assert.equal(state.director.phase, 'victory');
  console.log(
    `    无敌机器人：模拟 ${used.toFixed(1)} 秒击败掘心者（血量 ${B.hp}），` +
      `招式 ${JSON.stringify(state.boss.boss.stats.moves)}`,
  );
});

// ───────────────────────── 7. 非无敌 + 6 升级：三个种子（只记录） ─────────────────────────

test('非无敌 + 6 个升级的机器人打完整场 Boss 战（三个种子，只记录不断言）', () => {
  for (const seed of [11, 22, 33]) {
    const game = createGame({ seed, startZone: 'C', waves: true, autoUpgrades: 6 });
    const bot = createBot({ seed });
    const maxSteps = Math.round((8 * 60) / FIXED_DT);
    let damageTaken = 0;
    let steps = 0;
    let result = '超时';
    for (; steps < maxSteps; steps++) {
      game.step(FIXED_DT, botInput(bot, game, FIXED_DT));
      for (const ev of game.drainEvents()) {
        if (ev.type === 'hurt') damageTaken += ev.amount;
      }
      const state = game.getState();
      if (state.director.victory) {
        result = '胜';
        break;
      }
      if (state.player.dead) {
        result = '负';
        break;
      }
    }
    const state = game.getState();
    const boss = state.boss;
    const moves = boss ? boss.boss.stats.moves : {};
    const movesText = Object.keys(WINDUP_SPEC)
      .map((id) => `${id}=${moves[id] || 0}`)
      .join(' ');
    console.log(
      `    种子 ${seed}：${result}，模拟 ${((steps + 1) * FIXED_DT).toFixed(1)} 秒，` +
        `剩余生命 ${state.player.hp.toFixed(0)} + 护盾 ${state.player.shield.toFixed(0)}，` +
        `受伤总量 ${damageTaken.toFixed(1)}，Boss 剩余 ${boss ? boss.hp.toFixed(0) : '-'}，` +
        `招式 ${movesText}，撞毁柱子 ${JSON.stringify(state.destroyedPillars)}`,
    );
  }
});

// ───────────────────────── 便宜的回归：死亡后重来 ─────────────────────────

test('玩家死亡后 game.restart()：Boss 重新登场、柱子复原、升级保留', () => {
  const game = createGame({ seed: 9, startZone: 'C', waves: true, autoUpgrades: 2 });
  game.step(FIXED_DT, idle());
  let state = game.getState();
  assert.equal(state.director.phase, 'boss', 'C 区没有波次，进区直接是 Boss 战');
  assert.equal(state.boss.boss.mode, 'intro', '默认带登场演出');

  // 等登场演出结束（演出期间玩家不会受伤，没法打死）
  for (let i = 0; i < 6 * 60 && game.getState().boss.boss.mode !== 'idle'; i++) {
    game.step(FIXED_DT, idle());
    game.drainEvents();
  }
  assert.equal(game.getState().boss.boss.mode, 'idle');
  assert.equal(game.getState().player.immune, false);

  // 撞毁一根柱子
  assert.equal(game.getBossCtx().destroyPillar('pillarC_1', 0, -1), true);
  state = game.getState();
  assert.deepEqual(state.destroyedPillars, ['pillarC_1']);
  assert.ok(!game.getColliders().some((c) => c.id === 'pillarC_1'), '被撞毁的柱子不在碰撞体里');
  const levels = { ...state.upgrades.levels };
  assert.ok(Object.values(levels).some((n) => n > 0), '开局自带 2 个升级');

  // 打死玩家
  assert.equal(game.hurtPlayer(1e6, 0, 0, 'test'), true);
  assert.equal(game.getState().player.dead, true);

  // 按 R
  assert.equal(game.restart(), 'C', '还是从 C 区重来');
  state = game.getState();
  assert.equal(state.player.dead, false);
  assert.equal(state.player.hp, CONFIG.survival.hp);
  assert.equal(state.boss, null, '重来后 Boss 要重新登场');
  assert.deepEqual(state.destroyedPillars, [], '柱子复原');
  assert.ok(game.getColliders().some((c) => c.id === 'pillarC_1'), '完好的柱子回到碰撞体里');
  assert.deepEqual(state.upgrades.levels, levels, '升级保留');
  assert.equal(state.director.phase, 'idle', '导演回到「准备进区」');
  assert.equal(state.director.victory, false);

  // 下一步：Boss 从井口重新升起
  const events = collectEvents(game, FIXED_DT * 2, idle());
  state = game.getState();
  assert.ok(events.some((ev) => ev.type === 'bossIntroStart'), '重新发出登场事件');
  assert.ok(state.boss, 'Boss 重新生成');
  assert.equal(state.boss.boss.mode, 'intro');
  assert.equal(state.boss.boss.phase, 1);
  assert.equal(state.boss.hp, B.hp, '血量回到满值');
  assert.equal(state.director.phase, 'boss');
});
