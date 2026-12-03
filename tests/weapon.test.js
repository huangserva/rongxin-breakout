/**
 * 脉冲步枪：射速、伤害、击毁时间、换弹、掩体遮挡、扩散、后坐。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGame } from '../src/sim/game.js';
import { CONFIG, FIXED_DT } from '../src/sim/config.js';
import { castRay } from '../src/sim/ray.js';
import { idle, aimAt, freezeEntity, collectEvents } from './helpers.js';

const W = CONFIG.weapon;
const DEG = Math.PI / 180;

/** 新开一局，把 target-1 固定在指定位置，返回 { game, target } */
function setup(targetX = -5, targetZ = 0, playerX = 0, playerZ = 12) {
  const game = createGame({ seed: 1, targets: true });
  game.teleport(playerX, playerZ, 0);
  freezeEntity(game, 'target-1', targetX, targetZ);
  const target = game.getEntities().find((e) => e.id === 'target-1');
  return { game, target };
}

test('持续开火：每秒 9 发，单发 12 伤害', () => {
  const { game, target } = setup();

  // 先让准星对准靶机，再打 1 秒
  const aim = aimAt(game, target.x, 1.0, target.z);
  const events = collectEvents(game, 1, idle({ ...aim, fire: true }));
  const fires = events.filter((e) => e.type === 'fire');
  const hits = events.filter((e) => e.type === 'hit');
  const onTarget = hits.filter((e) => e.entityId === 'target-1');

  assert.ok(
    fires.length >= 8 && fires.length <= 10,
    `1 秒应该打 9 发左右，实际 ${fires.length} 发`,
  );
  assert.equal(hits.length, fires.length, '这个距离上每一发都应该打中东西');
  // 60 血 / 12 伤害 = 5 发击毁，第 6 发起打在靶机后面的墙上
  assert.equal(onTarget.length, 5, `命中靶机 ${onTarget.length} 次，应该正好 5 次击毁`);

  const weapon = game.getWeapon();
  assert.equal(weapon.shotsFired, fires.length);
  assert.equal(weapon.magazine, W.magazineSize - fires.length);
  // 9 发 × 12 伤害 = 108，靶机 60 血已死，所以按伤害事件里的实扣金额核对
  const damage = events.filter((e) => e.type === 'damage' && e.entityId === 'target-1');
  const total = damage.reduce((s, e) => s + e.amount, 0);
  assert.equal(total, target.maxHp, `累计伤害 ${total}，应该正好打光 ${target.maxHp} 血`);
  for (const d of damage) {
    assert.ok(d.amount <= W.damage && d.amount > 0, `单次伤害 ${d.amount} 超出 12`);
  }
});

test('对准固定靶机持续开火：在预期时间内击毁（允许扩散造成少量脱靶）', () => {
  const { game, target } = setup();
  const aim = aimAt(game, target.x, 1.0, target.z);

  // 60 血 / 12 伤害 = 5 发命中；9 发/秒 → 4 个间隔 = 0.444 秒
  const expected = (Math.ceil(target.maxHp / W.damage) - 1) / W.fireRate;
  const maxAllowed = expected * 2.5;

  let destroyedAt = -1;
  const steps = Math.round(maxAllowed / FIXED_DT) + 10;
  for (let i = 0; i < steps; i++) {
    game.step(FIXED_DT, idle({ ...aim, fire: true }));
    for (const e of game.drainEvents()) {
      if (e.type === 'destroy' && e.entityId === 'target-1') destroyedAt = i;
    }
    if (destroyedAt >= 0) break;
  }

  assert.ok(destroyedAt >= 0, '靶机没有被击毁');
  const seconds = destroyedAt * FIXED_DT;
  assert.ok(
    seconds <= maxAllowed,
    `击毁用时 ${seconds.toFixed(3)} 秒，超过上限 ${maxAllowed.toFixed(3)} 秒`,
  );
  assert.ok(
    seconds >= expected - 2 * FIXED_DT,
    `击毁用时 ${seconds.toFixed(3)} 秒，比理论最快 ${expected.toFixed(3)} 秒还短`,
  );
  assert.equal(target.alive, false);
  assert.equal(target.hp, 0);
});

test('弹匣打空后自动换弹，1.4 秒后恢复 36 发', () => {
  const { game } = setup();
  // 朝天开火，打不到任何实体
  const input = idle({ aimYaw: 0, aimPitch: 0.8, fire: true });

  let emptiedAt = -1;
  let reloadedAt = -1;
  let reloadStartAt = -1;
  const steps = Math.round(8 / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    game.step(FIXED_DT, input);
    const weapon = game.getWeapon();
    if (emptiedAt < 0 && weapon.magazine === 0) emptiedAt = i;
    for (const e of game.drainEvents()) {
      if (e.type === 'reloadStart' && reloadStartAt < 0) reloadStartAt = i;
      if (e.type === 'reloadEnd' && reloadedAt < 0) reloadedAt = i;
    }
    if (reloadedAt >= 0) break;
  }

  assert.ok(emptiedAt >= 0, '弹匣没有打空');
  assert.ok(reloadStartAt >= 0, '没有触发自动换弹');
  assert.ok(reloadedAt >= 0, '换弹没有完成');

  // 36 发 / 9 发/秒：首发立即打出，35 个间隔 ≈ 3.89 秒打空
  const emptySeconds = emptiedAt * FIXED_DT;
  assert.ok(
    emptySeconds > 3.6 && emptySeconds < 4.1,
    `打空 36 发用了 ${emptySeconds.toFixed(3)} 秒，不合理`,
  );

  const reloadSeconds = (reloadedAt - reloadStartAt + 1) * FIXED_DT;
  assert.ok(
    Math.abs(reloadSeconds - W.reloadTime) <= 2 * FIXED_DT,
    `换弹用时 ${reloadSeconds.toFixed(3)} 秒，应为 ${W.reloadTime} 秒`,
  );

  // 换弹完成那一刻弹匣回到 36
  const weapon = game.getWeapon();
  assert.equal(weapon.reloading, false);
  assert.ok(
    weapon.magazine >= W.magazineSize - 1,
    `换弹完成后弹匣是 ${weapon.magazine}，应该是 ${W.magazineSize}`,
  );
});

test('按 R 手动换弹：满弹匣时无效，弹匣不满时用时 1.4 秒', () => {
  const { game, target } = setup();
  const aim = aimAt(game, target.x, 1.0, target.z);

  // 满弹匣按 R：不应该开始换弹
  game.step(FIXED_DT, idle({ ...aim, reload: true }));
  assert.equal(game.getWeapon().reloading, false, '满弹匣时不应该换弹');

  // 打掉 3 发
  collectEvents(game, 0.3, idle({ ...aim, fire: true }));
  const before = game.getWeapon().magazine;
  assert.ok(before < W.magazineSize, '应该已经消耗了弹药');

  let startAt = -1;
  let endAt = -1;
  for (let i = 0; i < Math.round(2 / FIXED_DT); i++) {
    game.step(FIXED_DT, idle({ ...aim, reload: i === 0 }));
    for (const e of game.drainEvents()) {
      if (e.type === 'reloadStart' && startAt < 0) startAt = i;
      if (e.type === 'reloadEnd' && endAt < 0) endAt = i;
    }
    if (endAt >= 0) break;
  }
  assert.ok(startAt >= 0 && endAt >= 0, '手动换弹没有完成');
  assert.equal(game.getWeapon().magazine, W.magazineSize);
  assert.ok(
    Math.abs((endAt - startAt + 1) * FIXED_DT - W.reloadTime) <= 2 * FIXED_DT,
    '手动换弹用时不是 1.4 秒',
  );
});

test('枪口与目标之间隔着掩体时，目标不掉血；没有掩体时正常掉血', () => {
  // coverA_3：x[-9.5, -6.5]、z[-2.5, 0.5]、高 2.6
  // 玩家站在掩体南侧，靶机放在掩体正北 —— 连线正好穿过掩体
  const blocked = setup(-8, -4, -8, 3);
  const aimBlocked = aimAt(blocked.game, blocked.target.x, 1.0, blocked.target.z);
  const blockedEvents = collectEvents(blocked.game, 1, idle({ ...aimBlocked, fire: true }));
  const blockedFires = blockedEvents.filter((e) => e.type === 'fire');
  const blockedDamage = blockedEvents.filter((e) => e.type === 'damage');

  assert.ok(blockedFires.length >= 8, '应该正常开火');
  assert.equal(blockedDamage.length, 0, '隔着掩体不应该造成伤害');
  assert.equal(blocked.target.hp, blocked.target.maxHp, '靶机不应该掉血');
  // 子弹应该打在掩体上
  const hits = blockedEvents.filter((e) => e.type === 'hit');
  assert.ok(hits.length > 0, '应该有命中事件（打在掩体上）');
  for (const h of hits) {
    assert.equal(h.surface, 'world', '应该打在墙体 / 掩体上');
    assert.equal(h.colliderId, 'coverA_3', `打在了 ${h.colliderId} 上，应该是 coverA_3`);
  }

  // 对照：同一朝向、同一距离，但中间没有掩体
  const open = setup(-8, 2, -8, 6);
  const aimOpen = aimAt(open.game, open.target.x, 1.0, open.target.z);
  const openEvents = collectEvents(open.game, 1, idle({ ...aimOpen, fire: true }));
  const openDamage = openEvents.filter((e) => e.type === 'damage');
  assert.ok(openDamage.length >= 5, `没有掩体时应该正常掉血，实际只有 ${openDamage.length} 次伤害`);
  assert.ok(open.target.hp < open.target.maxHp || !open.target.alive, '靶机应该掉血');
});

test('枪口贴着墙时不会把子弹打到墙的另一侧', () => {
  // 玩家贴着掩体南面站，枪口本来会伸进掩体里
  const { game, target } = setup(-8, -4, -8, 1.05);
  const aim = aimAt(game, target.x, 1.0, target.z);
  const events = collectEvents(game, 0.5, idle({ ...aim, fire: true }));
  const hits = events.filter((e) => e.type === 'hit');
  assert.ok(hits.length > 0, '应该有命中事件');
  for (const h of hits) {
    assert.equal(h.colliderId, 'coverA_3', `子弹穿过了掩体，打在 ${h.colliderId} 上`);
    // 命中点必须在掩体南面（z >= 0.5），不能跑到北面去
    assert.ok(h.point.z >= 0.5 - 1e-6, `命中点 z = ${h.point.z}，跑到了掩体另一侧`);
  }
  assert.equal(target.hp, target.maxHp);
});

test('扩散：静止首发 0.3 度，连射逐发增大到上限 3 度，停火 0.35 秒后恢复', () => {
  const { game } = setup();
  const S = W.spread;

  // 静止、未开火：首发扩散
  game.step(FIXED_DT, idle());
  assert.ok(
    Math.abs(game.getState().weapon.spreadDeg - S.baseDeg) < 1e-9,
    `静止首发扩散 ${game.getState().weapon.spreadDeg}，应为 ${S.baseDeg}`,
  );

  // 连射：逐发增大（按住 1.5 秒，够打 13 发）
  const spreads = [];
  for (let i = 0; i < Math.round(1.5 / FIXED_DT); i++) {
    game.step(FIXED_DT, idle({ fire: true }));
    spreads.push(game.getState().weapon.spreadDeg);
  }
  for (let i = 1; i < spreads.length; i++) {
    assert.ok(spreads[i] >= spreads[i - 1] - 1e-9, '连射时扩散不应该变小');
  }
  assert.ok(spreads[0] > S.baseDeg, '开火后扩散应该变大');
  assert.ok(
    Math.abs(spreads[spreads.length - 1] - S.maxDeg) < 1e-9,
    `连射后扩散 ${spreads[spreads.length - 1]}，应该顶到上限 ${S.maxDeg}`,
  );
  for (const s of spreads) assert.ok(s <= S.maxDeg + 1e-9, `扩散 ${s} 超过上限`);
  assert.ok(
    game.getWeapon().shotsFired >= 12,
    `1.5 秒应该打出 12 发以上，实际 ${game.getWeapon().shotsFired}`,
  );

  // 停火：0.35 秒内不恢复，之后开始回落
  const atMax = game.getState().weapon.spreadDeg;
  let guard = 0;
  while (game.getWeapon().sinceShot < S.recoverDelay - 2 * FIXED_DT && guard++ < 200) {
    game.step(FIXED_DT, idle());
  }
  assert.ok(
    Math.abs(game.getState().weapon.spreadDeg - atMax) < 1e-6,
    `停火 ${game.getWeapon().sinceShot.toFixed(3)} 秒时扩散变了：${game.getState().weapon.spreadDeg}（原 ${atMax}）`,
  );
  // 再等一小段，扩散必须已经开始回落
  for (let i = 0; i < Math.round(0.2 / FIXED_DT); i++) game.step(FIXED_DT, idle());
  assert.ok(
    game.getState().weapon.spreadDeg < atMax - 0.5,
    `停火 ${game.getWeapon().sinceShot.toFixed(3)} 秒后扩散还是 ${game.getState().weapon.spreadDeg}，应该已经回落`,
  );
  // 一直不按，最终回到首发水平
  for (let i = 0; i < Math.round(3 / FIXED_DT); i++) game.step(FIXED_DT, idle());
  assert.ok(
    Math.abs(game.getState().weapon.spreadDeg - S.baseDeg) < 1e-9,
    `扩散没有完全恢复：${game.getState().weapon.spreadDeg}`,
  );
});

test('扩散：移动时基础扩散 +0.6 度，按住右键精确瞄准时减半', () => {
  const S = W.spread;
  const { game } = setup();

  game.step(FIXED_DT, idle());
  const still = game.getState().weapon.spreadDeg;

  // 走起来
  run(game, 0.3, idle({ moveZ: 1 }));
  const moving = game.getState().weapon.spreadDeg;
  assert.ok(
    Math.abs(moving - (S.baseDeg + S.moveDeg)) < 1e-9,
    `移动时扩散 ${moving}，应为 ${S.baseDeg + S.moveDeg}`,
  );

  // 站着按右键
  const g2 = setup().game;
  run(g2, 0.4, idle({ aim: true }));
  const aiming = g2.getState().weapon.spreadDeg;
  assert.ok(
    Math.abs(aiming - S.baseDeg * S.aimFactor) < 1e-9,
    `瞄准时扩散 ${aiming}，应为 ${S.baseDeg * S.aimFactor}`,
  );
  assert.ok(aiming < still, '瞄准时扩散应该比平时小');

  // 移动 + 瞄准
  const g3 = setup().game;
  run(g3, 0.4, idle({ aim: true, moveZ: 1 }));
  const both = g3.getState().weapon.spreadDeg;
  assert.ok(
    Math.abs(both - (S.baseDeg + S.moveDeg) * S.aimFactor) < 1e-9,
    `移动 + 瞄准时扩散 ${both}`,
  );
});

test('右键精确瞄准：相机拉近到 2.6 米、FOV 收窄 15%、移动速度降为 60%', () => {
  const { game } = setup();
  const ads = W.ads;
  const cam = CONFIG.camera;

  game.step(FIXED_DT, idle({ aspect: 16 / 9 }));
  const normal = game.getState();

  run(game, 0.5, idle({ aim: true, aspect: 16 / 9 }));
  const aiming = game.getState();

  assert.ok(Math.abs(aiming.player.aimBlend - 1) < 1e-9, '瞄准过渡应该走完');
  // 相机沿瞄准方向向后的距离
  const backNormal = Math.hypot(
    normal.camera.x - normal.player.x - Math.cos(0) * cam.right,
    normal.camera.z - normal.player.z + Math.sin(0) * cam.right,
  );
  assert.ok(Math.abs(backNormal - cam.back) < 1e-6, `普通状态相机后退 ${backNormal}`);

  assert.ok(
    Math.abs(aiming.camera.fov - cam.baseFovDeg * ads.fovFactor) < 1e-9,
    `瞄准时 FOV ${aiming.camera.fov}，应为 ${cam.baseFovDeg * ads.fovFactor}`,
  );
  assert.ok(aiming.camera.distance < normal.camera.distance, '瞄准时相机应该更近');

  // 移动速度 60%
  const g2 = setup().game;
  run(g2, 0.5, idle({ aim: true, moveZ: 1 }));
  const aimingSpeed = g2.getState().player.speed;
  assert.ok(
    Math.abs(aimingSpeed - CONFIG.player.maxSpeed * ads.moveFactor) < 1e-6,
    `瞄准时移动速度 ${aimingSpeed}，应为 ${CONFIG.player.maxSpeed * ads.moveFactor}`,
  );

  // 松开后平滑复原（不是瞬间跳回）
  const g3 = setup().game;
  run(g3, 0.5, idle({ aim: true }));
  g3.step(FIXED_DT, idle());
  const mid = g3.getState();
  assert.ok(mid.player.aimBlend > 0 && mid.player.aimBlend < 1, '松开后应该有过渡，而不是瞬间跳回');
});

test('后坐力：每发俯仰上抬约 0.35 度并带少量随机水平偏移，停火后回落一部分', () => {
  const { game } = setup();
  const R = W.recoil;

  const before = game.getState().player;
  game.step(FIXED_DT, idle({ fire: true }));
  const after = game.getState().player;

  const pitchKick = (after.recoilPitch - before.recoilPitch) / DEG;
  assert.ok(
    Math.abs(pitchKick - R.pitchPerShotDeg) < 0.01,
    `一发上抬 ${pitchKick.toFixed(4)} 度，应为 ${R.pitchPerShotDeg}`,
  );
  assert.ok(
    Math.abs(after.recoilYaw) / DEG <= R.yawPerShotDeg + 1e-9,
    `水平偏移 ${(after.recoilYaw / DEG).toFixed(4)} 度，超过 ±${R.yawPerShotDeg}`,
  );

  // 连射 5 发
  const g2 = setup().game;
  collectEvents(g2, 0.6, idle({ fire: true }));
  const during = g2.getState().player;
  const shots = g2.getWeapon().shotsFired;
  const totalPitch = during.recoilPitch / DEG;
  assert.ok(totalPitch > 1.0, `连射 ${shots} 发后累计上抬 ${totalPitch.toFixed(3)} 度，太小`);

  // 停火 3 秒：临时部分回落到 0，永久部分保留
  run(g2, 3, idle());
  const settled = g2.getState().player;
  assert.ok(Math.abs(settled.recoilPitch) < 0.02, `停火后临时后坐没回落：${settled.recoilPitch}`);
  const permanent = settled.recoilPitch / DEG;
  assert.ok(
    permanent > 0.3 && permanent < totalPitch,
    `停火后应该回落一部分：累计 ${totalPitch.toFixed(3)} 度 → 保留 ${permanent.toFixed(3)} 度`,
  );
});

test('射程 80 米：超出射程的实体打不到', () => {
  const origin = { x: 0, y: 1.3, z: 0 };
  const dir = { x: 0, y: 0, z: -1 };
  const entity = { id: 'far', alive: true, x: 0, z: -85, y: 0, radius: 0.45, height: 1.7 };

  const inRange = castRay(origin, dir, [], [entity], W.range);
  assert.equal(inRange, null, '85 米外的实体不应该命中');

  entity.z = -79;
  const hit = castRay(origin, dir, [], [entity], W.range);
  assert.ok(hit && hit.entity === entity, '79 米处的实体应该命中');
  assert.equal(hit.surface, 'entity');
});

/** 跑 seconds 秒（局部小工具，避免和 helpers 里的 run 混淆参数顺序） */
function run(game, seconds, input) {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i++) game.step(FIXED_DT, input);
  return game.getState();
}
