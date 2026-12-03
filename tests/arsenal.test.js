/**
 * 武器库：霰弹的距离衰减、轨道炮的蓄力与穿透、换枪、三把枪的弹匣独立。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { FIXED_DT } from '../src/sim/config.js';
import { WEAPONS, WEAPON_ORDER, WEAPON_SWITCH } from '../src/sim/weapons.js';
import { EVENT } from '../src/sim/events.js';
import { computeMuzzle } from '../src/sim/weapon.js';
import { idle, aimAt, freezeEntity, collectEvents, run } from './helpers.js';

const RIFLE = WEAPONS.pulseRifle;
const SHOTGUN = WEAPONS.slagShotgun;
const RAIL = WEAPONS.railCannon;

/** 新开一局，玩家站在 A 区出生点 */
function setup() {
  const game = createGame({ seed: 1, targets: true });
  game.teleport(0, 12, 0);
  return game;
}

/** 把一个靶机固定到某处；hp 缺省时给一个很厚的血量，方便统计总伤害 */
function place(game, id, x, z, hp = 5000, patch = {}) {
  freezeEntity(game, id, x, z);
  game.placeEntity(id, x, z, { hp, maxHp: hp, ...patch });
  return game.getEntities().find((e) => e.id === id);
}

/** 换到某个槽位并等切换动作结束 */
function equip(game, slot) {
  game.step(FIXED_DT, idle({ weaponSlot: slot }));
  run(game, WEAPON_SWITCH.duration + 0.05, idle());
  assert.equal(game.getState().arsenal.current, WEAPON_ORDER[slot - 1], `应该换到槽位 ${slot}`);
}

/** 扣一次扳机（按下一步、松开两步），返回这三步里产生的事件 */
function click(game, aim) {
  const events = [];
  for (const fire of [true, false, false]) {
    game.step(FIXED_DT, idle({ ...aim, fire }));
    events.push(...game.drainEvents());
  }
  return events;
}

/** 按住一段时间再松开，返回这段时间里的全部事件 */
function holdAndRelease(game, aim, holdSeconds, afterSeconds = 0.1) {
  const events = [];
  const steps = Math.round(holdSeconds / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    game.step(FIXED_DT, idle({ ...aim, fire: true }));
    events.push(...game.drainEvents());
  }
  const after = Math.round(afterSeconds / FIXED_DT);
  for (let i = 0; i < after; i++) {
    game.step(FIXED_DT, idle({ ...aim }));
    events.push(...game.drainEvents());
  }
  return events;
}

function damageTo(events, id) {
  return events
    .filter((e) => e.type === EVENT.DAMAGE && e.entityId === id)
    .reduce((sum, e) => sum + e.amount, 0);
}

test('武器库是数据驱动的：三把枪各有完整配置', () => {
  assert.deepEqual([...WEAPON_ORDER], ['pulseRifle', 'slagShotgun', 'railCannon']);
  for (const id of WEAPON_ORDER) {
    const w = WEAPONS[id];
    assert.equal(w.id, id);
    assert.ok(typeof w.name === 'string' && w.name.length > 0);
    assert.ok(['auto', 'semi', 'charge'].includes(w.fireMode));
    for (const key of ['damage', 'fireRate', 'magazineSize', 'reloadTime', 'range']) {
      assert.ok(Number.isFinite(w[key]) && w[key] > 0, `${id}.${key} 必须是正数`);
    }
    assert.ok(w.spread && w.recoil && w.muzzle, `${id} 缺少扩散 / 后坐 / 枪口参数`);
    assert.equal(typeof w.pierce, 'boolean');
  }
  assert.equal(RIFLE.pierce, false);
  assert.equal(RAIL.pierce, true);
  assert.equal(SHOTGUN.pellets, 8);
});

test('熔切霰弹：3 米处一发的总伤害明显高于 20 米处', () => {
  const shotAt = (tz) => {
    const game = setup();
    equip(game, 2);
    const target = place(game, 'target-1', 0, tz);
    const aim = aimAt(game, target.x, 1.0, target.z);
    const events = click(game, aim);
    return { events, total: damageTo(events, 'target-1') };
  };

  // 玩家在 (0, 12)：靶机在 (0, 9) 是 3 米，在 (0, -8) 是 20 米
  const near = shotAt(9);
  const far = shotAt(-8);

  assert.equal(near.events.filter((e) => e.type === EVENT.FIRE).length, 1, '一次点击只打一发');
  assert.equal(
    near.events.find((e) => e.type === EVENT.FIRE).pellets.length,
    8,
    '一发 8 颗弹丸',
  );
  assert.equal(near.total, SHOTGUN.pellets * SHOTGUN.damage, '3 米处 8 颗全中：72');
  assert.equal(far.total, 0, `20 米处超出 18 米有效射程，总伤害应为 0，实际 ${far.total}`);
  assert.ok(near.total > far.total * 3, '3 米处应明显高于 20 米处');
});

test('熔切霰弹：9 米内满伤害，9→18 米线性衰减到 30%', () => {
  const shotAt = (tz) => {
    const game = setup();
    equip(game, 2);
    const target = place(game, 'target-1', 0, tz);
    const aim = aimAt(game, target.x, 1.0, target.z);
    const events = click(game, aim);
    return { events, total: damageTo(events, 'target-1') };
  };

  // 按配置算出的衰减系数（测试里独立实现一遍，用来核对逻辑层）
  const factor = (dist) => {
    const f = SHOTGUN.falloff;
    if (dist <= f.fullRange) return 1;
    const k = Math.min(1, (dist - f.fullRange) / (SHOTGUN.range - f.fullRange));
    return 1 + (f.minFactor - 1) * k;
  };

  // 6 米：全部弹丸满伤害
  const close = shotAt(6);
  const closeFire = close.events.find((e) => e.type === EVENT.FIRE);
  const closeHits = closeFire.pellets.filter((p) => p.hit && p.hit.entityId === 'target-1');
  assert.equal(closeHits.length, 8, '6 米处 8 颗全中');
  for (const p of closeHits) {
    assert.equal(p.damage, SHOTGUN.damage, '9 米内不衰减');
  }

  // 11 米（弹丸飞行距离约 9.7 米）：进入衰减区
  const mid = shotAt(1);
  const midFire = mid.events.find((e) => e.type === EVENT.FIRE);
  const midHits = midFire.pellets.filter((p) => p.hit && p.hit.entityId === 'target-1');
  assert.ok(midHits.length > 0, '11 米处应该有弹丸命中');
  for (const p of midHits) {
    const dist = Math.hypot(
      p.hit.point.x - midFire.muzzle.x,
      p.hit.point.y - midFire.muzzle.y,
      p.hit.point.z - midFire.muzzle.z,
    );
    assert.ok(dist > SHOTGUN.falloff.fullRange, `命中距离 ${dist.toFixed(2)} 应在 9 米之外`);
    assert.ok(p.damage < SHOTGUN.damage, '衰减区内的单颗伤害应小于 9');
    assert.ok(p.damage >= SHOTGUN.damage * SHOTGUN.falloff.minFactor, '不应低于 30%');
    assert.ok(
      Math.abs(p.damage - SHOTGUN.damage * factor(dist)) < 1e-9,
      `单颗伤害 ${p.damage} 与线性衰减公式不符（距离 ${dist.toFixed(3)}）`,
    );
  }

  // 17 米（飞行距离约 15.7 米）：衰减到接近 30%，且不超过射程
  const far = shotAt(-5);
  const farFire = far.events.find((e) => e.type === EVENT.FIRE);
  for (const p of farFire.pellets) {
    if (!p.hit) continue;
    const dist = Math.hypot(
      p.hit.point.x - farFire.muzzle.x,
      p.hit.point.y - farFire.muzzle.y,
      p.hit.point.z - farFire.muzzle.z,
    );
    assert.ok(dist <= SHOTGUN.range + 1e-9, `命中距离 ${dist} 不应超过 18 米有效射程`);
  }
});

test('熔切霰弹：半自动（按住只打一发），射速 1.1 发/秒，弹匣 6', () => {
  const game = setup();
  equip(game, 2);
  const target = place(game, 'target-1', 0, 6);
  const aim = aimAt(game, target.x, 1.0, target.z);

  // 按住 2 秒：只应该打出 1 发
  const held = collectEvents(game, 2, idle({ ...aim, fire: true }));
  assert.equal(held.filter((e) => e.type === EVENT.FIRE).length, 1, '按住不放只打一发');
  assert.equal(game.getWeapon().magazine, SHOTGUN.magazineSize - 1);

  // 松开再点：间隔不足 1/1.1 秒时打不出来
  const tooSoon = click(game, aim);
  assert.equal(tooSoon.filter((e) => e.type === EVENT.FIRE).length, 0, '射速限制内不应打出第二发');

  run(game, 1 / SHOTGUN.fireRate + 0.05, idle({ ...aim }));
  const second = click(game, aim);
  assert.equal(second.filter((e) => e.type === EVENT.FIRE).length, 1, '冷却走完后可以再打一发');
  assert.equal(game.getWeapon().magazine, SHOTGUN.magazineSize - 2);
});

test('熔切霰弹：近距离命中把敌人击退约 2.5 米（撞墙就停）', () => {
  const game = setup();
  equip(game, 2);
  // 一只工蜂在正前方 4 米；血量调厚，免得被一枪打死（击退只作用于还活着的敌人）
  const drone = game.spawnEnemy('drone', 0, 8, { ready: true });
  drone.hp = 500;
  drone.maxHp = 500;
  const startZ = drone.z;
  const aim = aimAt(game, 0, 0.4, 8);
  click(game, aim);

  // 击退在 0.16 秒内完成；之后敌人会重新往玩家这边追，所以取这段时间里的最大位移
  let pushed = 0;
  run(game, 0.25, idle({ ...aim }), (i, state) => {
    const e = state.entities.find((item) => item.id === drone.id);
    pushed = Math.max(pushed, startZ - e.z);
  });
  assert.ok(
    pushed > SHOTGUN.knockback.distance - 0.3 && pushed <= SHOTGUN.knockback.distance + 0.05,
    `应该被推开约 ${SHOTGUN.knockback.distance} 米，实际 ${pushed.toFixed(2)} 米`,
  );

  // 贴着墙打：击退距离被墙截断，不会穿墙
  const g2 = setup();
  equip(g2, 2);
  g2.teleport(-16.5, 12, Math.PI / 2); // 面向 -X（西墙内表面在 x = -20）
  const cornered = g2.spawnEnemy('drone', -18.6, 12, { ready: true });
  cornered.hp = 500;
  cornered.maxHp = 500;
  const aimWest = aimAt(g2, -18.6, 0.4, 12);
  click(g2, aimWest);
  let minX = Infinity;
  run(g2, 0.25, idle({ ...aimWest }), (i, state) => {
    minX = Math.min(minX, state.entities.find((item) => item.id === cornered.id).x);
  });
  assert.ok(
    minX >= -20 + cornered.radius - 1e-6,
    `敌人不应该被推进墙里（最远到 x = ${minX}，墙内表面 -20，半径 ${cornered.radius}）`,
  );
  assert.ok(minX < -18.6 - 0.3, '贴墙时仍然会被推开一小段');
});

test('轨道炮：蓄满一发同时击中排成一列的 3 个目标，墙后的目标不受影响', () => {
  const game = setup();
  equip(game, 3);

  // 瞄准北墙（通道口东侧）上的一点：准星射线先打到墙上，弹道就是「枪口 → 墙上的瞄准点」
  const aim = aimAt(game, 5, 1.0, -18);
  const player = game.getState().player;
  const muzzle = computeMuzzle(player, aim.aimYaw, aim.aimPitch, game.getColliders(), {}, RAIL);
  const onBeam = (z) => muzzle.x + (5 - muzzle.x) * ((muzzle.z - z) / (muzzle.z - -18));

  // 三个靶机排在这条弹道上（z = 5 / 3 / 1）。
  // 靶机做成 1 米高的矮靶：相机在角色右后上方，准星射线从靶子上方掠过、落在墙上，
  // 弹道（枪口 → 墙面瞄准点）才会笔直穿过这三个靶子。
  const low = { height: 1.0 };
  place(game, 'target-1', onBeam(5), 5, 5000, low);
  place(game, 'target-2', onBeam(3), 3, 5000, low);
  place(game, 'target-3', onBeam(1), 1, 5000, low);
  // 第四个靶机也在同一条线上，但躲在北墙后面
  place(game, 'target-4', onBeam(-20.5), -20.5, 5000, low);
  // 其余靶机挪开
  place(game, 'target-5', 17.5, -8.5);
  place(game, 'target-6', -12, 14);

  const events = holdAndRelease(game, aim, RAIL.charge.time + 0.1);
  const fire = events.find((e) => e.type === EVENT.FIRE);

  assert.ok(fire, '蓄满后松开应该发射');
  assert.equal(fire.weaponId, 'railCannon');
  assert.deepEqual(
    fire.pierce.hits.map((h) => h.entityId),
    ['target-1', 'target-2', 'target-3'],
    '一发应该按由近到远击中 3 个目标',
  );
  for (const id of ['target-1', 'target-2', 'target-3']) {
    assert.equal(damageTo(events, id), RAIL.damage, `${id} 应该正好受到 140 伤害`);
  }
  assert.equal(damageTo(events, 'target-4'), 0, '墙后的目标不应该受伤');
  assert.equal(fire.hit.surface, 'world', '光束应该停在墙上');
  assert.equal(fire.hit.colliderId, 'wallA_north_e');
  assert.ok(
    Math.abs(fire.pierce.end.z - -18) < 0.05,
    `光束终点应该在墙面上（z = ${fire.pierce.end.z}）`,
  );
  assert.equal(game.getWeapon().magazine, RAIL.magazineSize - 1);
});

test('轨道炮：未蓄满松开不消耗弹药', () => {
  const game = setup();
  equip(game, 3);
  const aim = aimAt(game, 0, 1.0, 0);
  const before = game.getWeapon().magazine;

  const events = holdAndRelease(game, aim, RAIL.charge.time * 0.5);
  assert.equal(events.filter((e) => e.type === EVENT.FIRE).length, 0, '未蓄满不应该发射');
  assert.equal(game.getWeapon().magazine, before, '未蓄满松开不消耗弹药');
  assert.ok(events.some((e) => e.type === EVENT.CHARGE_START), '应该有蓄力开始事件');
  assert.ok(events.some((e) => e.type === EVENT.CHARGE_CANCEL), '应该有蓄力取消事件');
  assert.equal(game.getWeapon().charging, false);

  // 蓄满再松开：这一发才真的打出去
  const full = holdAndRelease(game, aim, RAIL.charge.time + 0.05);
  assert.equal(full.filter((e) => e.type === EVENT.FIRE).length, 1);
  assert.equal(game.getWeapon().magazine, before - 1);
  assert.ok(full.some((e) => e.type === EVENT.CHARGE_FULL), '应该有蓄满事件');
});

test('轨道炮：两发之间最短间隔 0.5 秒；蓄力时移动速度降为 70%', () => {
  const game = setup();
  equip(game, 3);
  const aim = aimAt(game, 0, 1.0, -6);

  // 第一发
  const first = holdAndRelease(game, aim, RAIL.charge.time + 0.05, 0.05);
  assert.equal(first.filter((e) => e.type === EVENT.FIRE).length, 1, '第一发应该打出去');
  // 立刻按住：冷却没走完不能开始蓄力
  const early = collectEvents(game, 0.3, idle({ ...aim, fire: true }));
  assert.equal(early.filter((e) => e.type === EVENT.CHARGE_START).length, 0, '冷却中不能蓄力');
  // 继续按到蓄满再松开：最早也要 0.5 + 0.6 秒之后才出第二发
  const rest = collectEvents(game, 0.5, idle({ ...aim, fire: true }));
  const release = collectEvents(game, 0.1, idle({ ...aim }));
  assert.equal(
    [...early, ...rest, ...release].filter((e) => e.type === EVENT.FIRE).length,
    0,
    '冷却 0.5 秒内不应该出第二发',
  );

  // 蓄力时的移动速度
  const g2 = setup();
  equip(g2, 3);
  run(g2, 0.6, idle({ moveZ: 1 }));
  const normal = g2.getState().player.speed;
  run(g2, 0.5, idle({ moveZ: 1, fire: true }));
  const charging = g2.getState().player.speed;
  assert.ok(Math.abs(normal - 6.5) < 0.05, `常态速度应为 6.5，实际 ${normal}`);
  assert.ok(
    Math.abs(charging - 6.5 * RAIL.charge.moveFactor) < 0.05,
    `蓄力时速度应为 ${6.5 * RAIL.charge.moveFactor}，实际 ${charging}`,
  );
});

test('换枪：数字键直接切换、滚轮循环切换', () => {
  const game = setup();

  game.step(FIXED_DT, idle({ weaponSlot: 3 }));
  run(game, WEAPON_SWITCH.duration + 0.05, idle());
  assert.equal(game.getState().arsenal.current, 'railCannon', '数字键 3 → 轨道炮');

  // 滚轮向下：从最后一把绕回第一把
  game.step(FIXED_DT, idle({ weaponCycle: 1 }));
  run(game, WEAPON_SWITCH.duration + 0.05, idle());
  assert.equal(game.getState().arsenal.current, 'pulseRifle', '滚轮循环应该绕回脉冲步枪');

  // 滚轮向上：回到上一把（轨道炮）
  game.step(FIXED_DT, idle({ weaponCycle: -1 }));
  run(game, WEAPON_SWITCH.duration + 0.05, idle());
  assert.equal(game.getState().arsenal.current, 'railCannon');

  // 切到已经拿着的枪：什么都不发生
  const before = game.getState().arsenal;
  game.step(FIXED_DT, idle({ weaponSlot: 3 }));
  assert.equal(game.getState().arsenal.switching, false);
  assert.equal(game.getState().arsenal.current, before.current);
});

test('换枪：0.3 秒收枪举枪期间不能开火；切换会打断换弹', () => {
  const game = setup();

  // 先用步枪打掉 5 发，再开始换弹
  const aim = aimAt(game, 0, 1.0, 0);
  run(game, 0.6, idle({ ...aim, fire: true }));
  const rifle = game.getArsenal().weapons.pulseRifle;
  const left = rifle.magazine;
  assert.ok(left < RIFLE.magazineSize, '应该已经打掉了一些子弹');

  game.step(FIXED_DT, idle({ reload: true }));
  assert.equal(rifle.reloading, true, '应该开始换弹');

  // 换弹途中换枪：换弹被打断，弹匣保持原样
  const events = [];
  game.step(FIXED_DT, idle({ weaponSlot: 2 }));
  events.push(...game.drainEvents());
  assert.equal(rifle.reloading, false, '换枪应该打断换弹');
  assert.equal(rifle.magazine, left, '被打断的换弹不应该回满弹匣');
  assert.ok(events.some((e) => e.type === EVENT.RELOAD_CANCEL), '应该有换弹取消事件');
  assert.ok(events.some((e) => e.type === EVENT.WEAPON_SWITCH_START), '应该有换枪开始事件');

  // 切换期间一直按着开火键：打不出子弹（这一步结束时切换还剩 3 步没走完）
  const during = collectEvents(game, WEAPON_SWITCH.duration - 4 * FIXED_DT, idle({ fire: true }));
  assert.equal(during.filter((e) => e.type === EVENT.FIRE).length, 0, '切换期间不能开火');
  assert.equal(game.getState().arsenal.switching, true, '此时切换应该还没结束');
  assert.equal(game.getState().arsenal.current, 'slagShotgun', '到一半时已经换成霰弹');

  const done = collectEvents(game, 0.1, idle());
  assert.ok(done.some((e) => e.type === EVENT.WEAPON_SWITCH_END), '应该有换枪完成事件');
  assert.equal(game.getState().arsenal.switching, false);
  // 切换一结束就能开火
  const after = click(game, aim);
  assert.equal(after.filter((e) => e.type === EVENT.FIRE).length, 1, '切换结束后可以开火');
});

test('三把枪的弹匣互相独立', () => {
  const game = setup();
  const arsenal = game.getArsenal();
  const aim = aimAt(game, 0, 1.0, 0);

  // 步枪打 5 发
  run(game, 0.6, idle({ ...aim, fire: true }));
  const rifleLeft = arsenal.weapons.pulseRifle.magazine;
  assert.equal(rifleLeft, RIFLE.magazineSize - arsenal.weapons.pulseRifle.shotsFired);

  // 换到霰弹打 2 发
  equip(game, 2);
  click(game, aim);
  run(game, 1.1, idle({ ...aim }));
  click(game, aim);
  assert.equal(arsenal.weapons.slagShotgun.magazine, SHOTGUN.magazineSize - 2);
  assert.equal(arsenal.weapons.pulseRifle.magazine, rifleLeft, '步枪弹匣不受霰弹影响');

  // 换到轨道炮打 1 发
  equip(game, 3);
  holdAndRelease(game, aim, RAIL.charge.time + 0.05);
  assert.equal(arsenal.weapons.railCannon.magazine, RAIL.magazineSize - 1);
  assert.equal(arsenal.weapons.slagShotgun.magazine, SHOTGUN.magazineSize - 2);
  assert.equal(arsenal.weapons.pulseRifle.magazine, rifleLeft);

  // 换回步枪：弹匣还是原来那 31 发，没有被别的枪的换弹补满
  equip(game, 1);
  assert.equal(arsenal.weapons.pulseRifle.magazine, rifleLeft);
  assert.equal(arsenal.weapons.pulseRifle.reloading, false);

  // 给霰弹换弹：只有霰弹回满
  equip(game, 2);
  game.step(FIXED_DT, idle({ reload: true }));
  run(game, SHOTGUN.reloadTime + 0.05, idle());
  assert.equal(arsenal.weapons.slagShotgun.magazine, SHOTGUN.magazineSize);
  assert.equal(arsenal.weapons.railCannon.magazine, RAIL.magazineSize - 1, '轨道炮弹匣不变');
  assert.equal(arsenal.weapons.pulseRifle.magazine, rifleLeft, '步枪弹匣不变');
});

test('C 区立柱：逻辑层状态切换后碰撞体换成残骸形态', () => {
  const game = createGame({ seed: 1, startZone: 'C' });
  const ids = () => game.getColliders().map((c) => c.id);

  assert.ok(ids().includes('pillarC_1'), '默认是完好的立柱');
  assert.ok(!ids().includes('pillarC_1_stump'));

  game.setPillarsDown(true);
  assert.equal(game.getState().pillarsDown, true);
  assert.ok(!ids().includes('pillarC_1'), '完好的立柱应该被移除');
  assert.ok(ids().includes('pillarC_1_stump'), '换成断柱');
  assert.ok(ids().includes('pillarC_1_debrisA') && ids().includes('pillarC_1_debrisB'), '加上碎块');

  game.setPillarsDown(false);
  assert.equal(game.getState().pillarsDown, false);
  assert.ok(ids().includes('pillarC_1'), '恢复完好的立柱');
  assert.ok(!ids().includes('pillarC_1_stump'));
});
