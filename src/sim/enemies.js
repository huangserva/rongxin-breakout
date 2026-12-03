/**
 * 敌人：三种 AI、能量弹、爆炸。
 *
 * 三种敌人共用一套「出生 → 追击 → 攻击 → 硬直」的状态机骨架，区别只在决策：
 *   工蜂  近战：沿流场追玩家，1.6 米内前摇 0.3 秒后撕咬；
 *   炮手  远程：保持 12–18 米且有视线，预警 0.5 秒（方向锁定）后打出一颗能量弹；
 *   滚雷  自爆：冲到 2.5 米内停下闪烁 0.8 秒后爆炸；被打死也会立刻爆炸。
 *
 * 纯数据 + 纯函数：不碰任何浏览器对象，不引入随机源（刷怪的比例随机在 spawner.js 里走逻辑层 rng）。
 * 所有表现（动画、特效、声音）都由这里推出去的事件驱动。
 */

import { CONFIG } from './config.js';
import { EVENT } from './events.js';
import { createEntity, damageEntity } from './entities.js';
import { moveCircle, resolveCircle, raycast } from './collision.js';
import { hasLineOfSight, castRay, rayCylinder } from './ray.js';
import { damagePlayer } from './survival.js';
import { angleDelta } from './camera.js';

const E = CONFIG.enemy;
const ENEMY_MOVE = { moveSubstep: E.moveSubstep, collisionIterations: E.collisionIterations };
const ENEMY_KINDS = ['drone', 'gunner', 'roller'];

const _flow = { x: 0, z: 0, dist: Infinity, reachable: false };
const _origin = { x: 0, y: 0, z: 0 };
const _dir = { x: 0, y: 0, z: 0 };
const _cyl = { t: Infinity, nx: 0, ny: 0, nz: 0 };
const _hit = {
  t: 0,
  point: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 0 },
  surface: '',
  collider: null,
  entity: null,
};

export function isEnemyKind(kind) {
  return ENEMY_KINDS.includes(kind);
}

/**
 * 创建一个敌人实体。
 * @param {'drone'|'gunner'|'roller'} kind
 * @param {string} id
 * @param {number} x
 * @param {number} z
 */
// [ui-audio] 难度倍率按对局传入，禁止修改全局敌人配置。
export function createEnemy(kind, id, x, z, healthScale = 1) {
  const spec = CONFIG.enemies[kind];
  const e = createEntity(
    {
      id,
      kind,
      faction: 'enemy',
      x,
      z,
      radius: spec.radius,
      height: spec.height,
      hp: spec.hp * healthScale,
      respawn: false,
    },
    0,
  );
  e.sepRadius = spec.sepRadius ?? spec.radius;
  /** 掉落物已经掷过骰子（每个敌人只掷一次） */
  e.dropsRolled = false;
  e.ai = {    /** spawn 出生 / chase 追击 / windup 前摇 / strike 前扑 / telegraph 预警 / recover 硬直 / arm 闪烁 / chain 殉爆倒计时 / idle 玩家已死 */
    state: 'spawn',
    /** 进入当前状态后经过的时间 */
    t: 0,
    /** 距离下一次攻击还能等多久 */
    cooldown: 0,
    /** 平滑后的移动方向（单位向量） */
    dirX: 0,
    dirZ: -1,
    /** 本步的实际移动速度（表现层按它换算动画播放速率，不滑步） */
    speed: 0,
    /** 朝向（与玩家同一套约定：yaw = 0 面向 -Z） */
    yaw: 0,
    /** 攻击锁定的方向 / 瞄准点 */
    aimX: 0,
    aimY: 0,
    aimZ: 0,
    aimDirX: 0,
    aimDirY: 0,
    aimDirZ: -1,
    /** 预警线的终点（沿锁定方向打到墙为止） */
    aimEndX: x,
    aimEndY: 0,
    aimEndZ: z,
    /** 死亡原因：shot 玩家击毁 / blast 被爆炸波及 / self 自爆 / chain 殉爆 */
    deathCause: null,
    /** 死亡已经结算过（爆炸、计数都做完了） */
    deathHandled: false,
  };
  return e;
}

function setState(ai, state) {
  ai.state = state;
  ai.t = 0;
}

/** 朝某个方向平滑转身 */
function faceToward(e, dirX, dirZ, h) {
  const target = Math.atan2(-dirX, -dirZ);
  const k = 1 - Math.exp(-E.turnRate * h);
  e.ai.yaw += angleDelta(e.ai.yaw, target) * k;
}

/**
 * 带碰撞地移动一个敌人，方向先做平滑。
 * @param {boolean} [instant] 不做平滑（锁定方向的前扑）
 */
function moveEnemy(e, dirX, dirZ, speed, h, colliders, instant = false) {
  const ai = e.ai;
  if (instant) {
    ai.dirX = dirX;
    ai.dirZ = dirZ;
  } else {
    // 方向向量做指数平滑。这里刻意不把它归一化成单位向量：
    // 「插值 + 归一化」在正好反向时是个不动点（-1 插值后还是 -1），敌人会永远背对目标跑。
    // 保留长度的好处是掉头时速度会先降下来再提上去，转弯半径也更自然。
    const k = 1 - Math.exp(-E.turnRate * h);
    ai.dirX += (dirX - ai.dirX) * k;
    ai.dirZ += (dirZ - ai.dirZ) * k;
    const len = Math.hypot(ai.dirX, ai.dirZ);
    if (len > 1) {
      ai.dirX /= len;
      ai.dirZ /= len;
    } else if (len < 1e-6) {
      ai.dirX = dirX;
      ai.dirZ = dirZ;
    }
  }
  const startX = e.x;
  const startZ = e.z;
  moveCircle(e, e.radius, e.height, colliders, ai.dirX * speed * h, ai.dirZ * speed * h, ENEMY_MOVE);
  ai.speed = Math.hypot(e.x - startX, e.z - startZ) / h;
}

/** 追玩家：近处且看得见就直冲， otherwise 沿流场 */
function chaseDirection(e, ctx, dx, dz, dist, los) {
  if (dist < 2.4 && los) {
    _flow.x = dx / dist;
    _flow.z = dz / dist;
    _flow.reachable = true;
    return;
  }
  ctx.flow.sample(e.x, e.z, _flow);
  if (!_flow.reachable) {
    _flow.x = dx / dist;
    _flow.z = dz / dist;
    _flow.reachable = true;
  }
}

// ───────────────────────── 工蜂 ─────────────────────────

function stepDrone(e, ctx, h) {
  const ai = e.ai;
  const spec = CONFIG.enemies.drone;
  const p = ctx.player;
  const dx = p.x - e.x;
  const dz = p.z - e.z;
  const dist = Math.hypot(dx, dz) || 1e-6;
  const los =
    dist < 6 && hasLineOfSight(e.x, E.eyeHeight, e.z, p.x, E.targetHeight, p.z, ctx.colliders);

  if (ai.state === 'chase') {
    if (dist <= spec.biteRange && los) {
      // 已经贴到身边：冷却没好就原地盯着玩家，不再往前冲（否则会绕着玩家打转）
      faceToward(e, dx / dist, dz / dist, h);
      if (ai.cooldown <= 0) {
        setState(ai, 'windup');
        ai.aimX = dx / dist;
        ai.aimZ = dz / dist;
        ctx.events.push(EVENT.ENEMY_WINDUP, {
          entityId: e.id,
          kind: e.kind,
          x: e.x,
          z: e.z,
          duration: spec.windup,
        });
      } else {
        ai.speed = 0;
      }
      return;
    }
    chaseDirection(e, ctx, dx, dz, dist, los);
    moveEnemy(e, _flow.x, _flow.z, spec.speed, h, ctx.colliders);
    faceToward(e, _flow.x, _flow.z, h);
    return;
  }

  if (ai.state === 'windup') {
    // 前摇：原地不动，给玩家反应时间（后缩再前扑是表现层的动作）
    ai.speed = 0;
    faceToward(e, ai.aimX, ai.aimZ, h);
    if (ai.t >= spec.windup) {
      const hit = dist <= spec.biteReach && los;
      ctx.events.push(EVENT.ENEMY_ATTACK, {
        entityId: e.id,
        kind: e.kind,
        x: e.x,
        z: e.z,
        hit,
        dirX: ai.aimX,
        dirZ: ai.aimZ,
      });
      if (hit) damagePlayer(p, spec.damage * (ctx.difficulty?.damage ?? 1), e.x, e.z, 'bite', ctx.events);
      ai.cooldown = spec.attackInterval - spec.windup;
      setState(ai, 'strike');
    }
    return;
  }

  if (ai.state === 'strike') {
    // 前扑：朝锁定的方向扑出一小段
    moveEnemy(e, ai.aimX, ai.aimZ, spec.lungeDistance / spec.lungeTime, h, ctx.colliders, true);
    if (ai.t >= spec.lungeTime) setState(ai, 'chase');
  }
}

// ───────────────────────── 炮手 ─────────────────────────

function stepGunner(e, ctx, h) {
  const ai = e.ai;
  const spec = CONFIG.enemies.gunner;
  const p = ctx.player;
  const dx = p.x - e.x;
  const dz = p.z - e.z;
  const dist = Math.hypot(dx, dz) || 1e-6;
  const los = hasLineOfSight(e.x, spec.muzzleHeight, e.z, p.x, E.targetHeight, p.z, ctx.colliders);

  if (ai.state === 'chase') {
    faceToward(e, dx / dist, dz / dist, h);
    if (ai.cooldown <= 0 && los && dist <= spec.preferMax + spec.engageSlack) {
      // 预警：锁定玩家当前位置，之后不再跟踪
      setState(ai, 'telegraph');
      ai.cooldown = spec.fireInterval - spec.telegraph;
      ai.aimX = p.x;
      ai.aimY = E.targetHeight;
      ai.aimZ = p.z;
      const mx = e.x + (dx / dist) * spec.muzzleForward;
      const my = spec.muzzleHeight;
      const mz = e.z + (dz / dist) * spec.muzzleForward;
      let ax = ai.aimX - mx;
      let ay = ai.aimY - my;
      let az = ai.aimZ - mz;
      const al = Math.hypot(ax, ay, az) || 1;
      ax /= al;
      ay /= al;
      az /= al;
      ai.aimDirX = ax;
      ai.aimDirY = ay;
      ai.aimDirZ = az;
      // 预警线终点：沿锁定方向打到墙或地面为止
      _origin.x = mx;
      _origin.y = my;
      _origin.z = mz;
      _dir.x = ax;
      _dir.y = ay;
      _dir.z = az;
      const hit = castRay(_origin, _dir, ctx.colliders, null, spec.telegraphRange, _hit);
      if (hit) {
        ai.aimEndX = hit.point.x;
        ai.aimEndY = hit.point.y;
        ai.aimEndZ = hit.point.z;
      } else {
        ai.aimEndX = mx + ax * spec.telegraphRange;
        ai.aimEndY = my + ay * spec.telegraphRange;
        ai.aimEndZ = mz + az * spec.telegraphRange;
      }
      ctx.events.push(EVENT.ENEMY_TELEGRAPH, {
        entityId: e.id,
        fromX: mx,
        fromY: my,
        fromZ: mz,
        toX: ai.aimEndX,
        toY: ai.aimEndY,
        toZ: ai.aimEndZ,
        duration: spec.telegraph,
      });
      return;
    }

    // 走位：太远或没视线 → 沿流场靠近；太近 → 后退；中间 → 原地保持
    if (!los || dist > spec.preferMax) {
      ctx.flow.sample(e.x, e.z, _flow);
      if (_flow.reachable) {
        moveEnemy(e, _flow.x, _flow.z, spec.speed, h, ctx.colliders);
      } else {
        moveEnemy(e, dx / dist, dz / dist, spec.speed, h, ctx.colliders);
      }
    } else if (dist < spec.preferMin) {
      moveEnemy(e, -dx / dist, -dz / dist, spec.speed, h, ctx.colliders);
    } else {
      ai.speed = 0;
    }
    return;
  }

  if (ai.state === 'telegraph') {
    ai.speed = 0;
    faceToward(e, ai.aimDirX, ai.aimDirZ, h);
    if (ai.t >= spec.telegraph) {
      const mx = e.x + ai.aimDirX * spec.muzzleForward;
      const my = spec.muzzleHeight;
      const mz = e.z + ai.aimDirZ * spec.muzzleForward;
      const boltId = `bolt-${ctx.nextBoltId++}`;
      ctx.bolts.push(createBolt(boltId, mx, my, mz, ai.aimDirX, ai.aimDirY, ai.aimDirZ, ctx.difficulty?.damage));
      ctx.events.push(EVENT.ENEMY_FIRE, {
        entityId: e.id,
        boltId,
        x: mx,
        y: my,
        z: mz,
        dirX: ai.aimDirX,
        dirY: ai.aimDirY,
        dirZ: ai.aimDirZ,
      });
      setState(ai, 'recover');
    }
    return;
  }

  if (ai.state === 'recover') {
    ai.speed = 0;
    if (ai.t >= spec.recoverTime) setState(ai, 'chase');
  }
}

// ───────────────────────── 滚雷 ─────────────────────────

function stepRoller(e, ctx, h, tick) {
  const ai = e.ai;
  const spec = CONFIG.enemies.roller;
  const p = ctx.player;
  const dx = p.x - e.x;
  const dz = p.z - e.z;
  const dist = Math.hypot(dx, dz) || 1e-6;

  if (ai.state === 'chase') {
    const los =
      dist < 4 && hasLineOfSight(e.x, E.eyeHeight, e.z, p.x, E.targetHeight, p.z, ctx.colliders);
    chaseDirection(e, ctx, dx, dz, dist, los);
    moveEnemy(e, _flow.x, _flow.z, spec.speed, h, ctx.colliders);
    faceToward(e, _flow.x, _flow.z, h);
    if (dist <= spec.triggerRange) {
      setState(ai, 'arm');
      ai.speed = 0;
      ctx.events.push(EVENT.ENEMY_ARM, {
        entityId: e.id,
        x: e.x,
        z: e.z,
        duration: spec.fuse,
      });
    }
    return;
  }

  if (ai.state === 'arm') {
    ai.speed = 0;
    if (ai.t >= spec.fuse) detonate(e, ctx, 'self', tick);
  }
}

/** 让一个还活着的敌人立刻死亡并自爆（滚雷的引信到点） */
function detonate(e, ctx, cause, tick) {
  e.hp = 0;
  e.alive = false;
  e.dead = true;
  e.deadTime = 0;
  e.ai.deathCause = cause;
  e.ai.deathHandled = true;
  e.ai.state = 'dead';
  ctx.events.push(EVENT.DESTROY, {
    entityId: e.id,
    kind: e.kind,
    point: { x: e.x, y: e.height * 0.5, z: e.z },
    x: e.x,
    z: e.z,
    cause,
  });
  blast(ctx, e.x, e.height * 0.5, e.z, e, tick);
}

// ───────────────────────── 爆炸 ─────────────────────────

/**
 * 滚雷爆炸：对玩家与半径内的其他敌人造成伤害，被墙体挡住的目标不受伤。
 *
 * @param {object} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {object|null} source 引爆的那只滚雷（不伤到自己）
 * @param {number} tick
 */
export function blast(ctx, x, y, z, source, tick) {
  const spec = CONFIG.enemies.roller;
  const radius = spec.blastRadius;
  ctx.events.push(EVENT.EXPLOSION, {
    x,
    y,
    z,
    radius,
    cause: source ? source.ai.deathCause || 'self' : 'self',
  });

  // 玩家：按距离线性衰减到 40%
  const p = ctx.player;
  if (!p.dead) {
    const d = Math.hypot(p.x - x, p.z - z);
    if (d <= radius && hasLineOfSight(x, y, z, p.x, E.targetHeight, p.z, ctx.colliders)) {
      const factor = 1 - (1 - spec.playerDamageMinFactor) * (d / radius);
      damagePlayer(p, spec.playerDamage * factor * (ctx.difficulty?.damage ?? 1), x, z, 'blast', ctx.events);
    }
  }

  // 其他敌人：不衰减；被波及致死的滚雷延迟一小会儿再殉爆
  const list = ctx.entities;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (e === source || !e.alive || e.faction !== 'enemy') continue;
    const d = Math.hypot(e.x - x, e.z - z) - e.radius;
    if (d > radius) continue;
    if (!hasLineOfSight(x, y, z, e.x, Math.min(E.eyeHeight, e.height * 0.5 + 0.1), e.z, ctx.colliders)) {
      continue;
    }
    const result = damageEntity(e, spec.enemyDamage, tick);
    if (!result) continue;
    ctx.events.push(EVENT.DAMAGE, {
      entityId: e.id,
      amount: result.dealt,
      point: { x: e.x, y: e.height * 0.5, z: e.z },
      hpLeft: e.hp,
      killed: result.killed,
    });
    if (result.killed) {
      e.ai.deathCause = 'blast';
      e.ai.deathHandled = true;
      e.ai.state = e.kind === 'roller' ? 'chain' : 'dead';
      e.ai.t = 0;
      ctx.events.push(EVENT.DESTROY, {
        entityId: e.id,
        kind: e.kind,
        point: { x: e.x, y: e.height * 0.5, z: e.z },
        x: e.x,
        z: e.z,
        cause: 'blast',
      });
    }
  }
}

// ───────────────────────── 能量弹 ─────────────────────────

export function createBolt(id, x, y, z, dx, dy, dz, damageScale = 1) { // [ui-audio]
  const spec = CONFIG.enemies.gunner;
  return {
    id,
    x,
    y,
    z,
    prevX: x,
    prevY: y,
    prevZ: z,
    dx,
    dy,
    dz,
    speed: spec.boltSpeed,
    radius: spec.boltRadius,
    damage: spec.boltDamage * damageScale,
    life: spec.boltLife,
  };
}

/**
 * 推进全部能量弹。
 *
 * 每一步都做扫掠检测：把「本步的位移」当成一条线段，分别对
 *   世界碰撞体（按弹丸半径膨胀）、地面、玩家圆柱（按弹丸半径膨胀）
 * 求最近交点，取最近的。所以弹丸不可能穿过薄墙，也不可能一步跳过玩家。
 * 玩家处于闪避无敌时弹丸直接穿过去，不掉血。
 */
export function stepBolts(ctx, h) {
  const bolts = ctx.bolts;
  const p = ctx.player;
  for (let i = bolts.length - 1; i >= 0; i--) {
    const b = bolts[i];
    b.prevX = b.x;
    b.prevY = b.y;
    b.prevZ = b.z;
    const step = b.speed * h;
    _origin.x = b.x;
    _origin.y = b.y;
    _origin.z = b.z;
    _dir.x = b.dx;
    _dir.y = b.dy;
    _dir.z = b.dz;

    const tWorld = raycast(_origin, _dir, ctx.colliders, b.radius);
    let tGround = Infinity;
    if (b.dy < -1e-9) {
      const t = (b.radius - b.y) / b.dy;
      if (t >= 0) tGround = t;
    }
    let tPlayer = Infinity;
    if (!p.dead && !p.invulnerable) {
      // 玩家是逻辑层里的一个圆点，半径与身高在配置里
      if (
        rayCylinder(
          _origin,
          _dir,
          p.x,
          p.z,
          CONFIG.player.radius + b.radius,
          -b.radius,
          CONFIG.player.height + b.radius,
          _cyl,
        )
      ) {
        tPlayer = _cyl.t;
      }
    }

    const t = Math.min(tWorld, tGround, tPlayer);
    if (t <= step) {
      let surface = 'world';
      if (tPlayer <= tWorld && tPlayer <= tGround) surface = 'player';
      else if (tGround <= tWorld) surface = 'ground';

      const point = { x: b.x + b.dx * t, y: b.y + b.dy * t, z: b.z + b.dz * t };
      const normal = { x: -b.dx, y: -b.dy, z: -b.dz };
      if (surface === 'ground') {
        point.y = 0;
        normal.x = 0;
        normal.y = 1;
        normal.z = 0;
      } else if (surface === 'world') {
        // 膨胀求交得到的是弹丸球心撞上去的位置；再打一条不膨胀的射线取真实表面上的点与法线
        const exact = castRay(_origin, _dir, ctx.colliders, null, t + b.radius + 0.05, _hit);
        if (exact) {
          point.x = exact.point.x;
          point.y = exact.point.y;
          point.z = exact.point.z;
          normal.x = exact.normal.x;
          normal.y = exact.normal.y;
          normal.z = exact.normal.z;
        }
      }

      ctx.events.push(EVENT.BOLT_HIT, { boltId: b.id, surface, point, normal });
      if (surface === 'player') damagePlayer(p, b.damage, b.x - b.dx, b.z - b.dz, 'bolt', ctx.events);
      bolts.splice(i, 1);
      continue;
    }

    b.x += b.dx * step;
    b.y += b.dy * step;
    b.z += b.dz * step;
    b.life -= h;
    if (b.life <= 0) {
      ctx.events.push(EVENT.BOLT_EXPIRE, { boltId: b.id, x: b.x, y: b.y, z: b.z });
      bolts.splice(i, 1);
    }
  }
}

// ───────────────────────── 主循环 ─────────────────────────

/**
 * 推进全部敌人一步：AI、死亡计时、殉爆倒计时。
 * @param {object} ctx { player, colliders, flow, entities, bolts, events, nextBoltId, kills }
 */
export function stepEnemies(ctx, h, tick) {
  const list = ctx.entities;
  const roller = CONFIG.enemies.roller;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (e.faction !== 'enemy') continue;
    const ai = e.ai;
    e.prevX = e.x;
    e.prevZ = e.z;

    if (e.dead) {
      ai.speed = 0;
      if (ai.state === 'chain') {
        ai.t += h;
        if (ai.t >= roller.chainDelay) {
          ai.state = 'dead';
          blast(ctx, e.x, e.height * 0.5, e.z, e, tick);
        }
      }
      e.deadTime += h;
      if (e.deadTime >= E.removeDelay - 1e-9) e.removed = true;
      continue;
    }

    // ── 眩晕：原地不动、不攻击，AI 的计时也暂停（2 秒后接着原来的状态往下走）──
    if (e.stunLeft > 0) {
      e.stunLeft -= h;
      if (e.stunLeft <= 1e-9) e.stunLeft = 0;
      ai.speed = 0;
      continue;
    }

    // ── 击退：带碰撞地被推开，期间 AI 不行动（撞墙就停）──
    if (e.kbLeft > 0) {
      const step = Math.min(e.kbLeft, e.kbSpeed * h);
      const startX = e.x;
      const startZ = e.z;
      moveCircle(e, e.radius, e.height, ctx.colliders, e.kbDirX * step, e.kbDirZ * step, ENEMY_MOVE);
      ai.speed = Math.hypot(e.x - startX, e.z - startZ) / h;
      e.kbLeft -= step;
      if (e.kbLeft <= 1e-6) e.kbLeft = 0;
      continue;
    }

    if (ai.cooldown > 0) ai.cooldown -= h;
    ai.t += h;

    if (ai.state === 'spawn') {
      ai.speed = 0;
      if (ai.t >= E.spawnTime) setState(ai, 'chase');
      continue;
    }

    if (ctx.player.dead) {
      // 玩家机体损毁后敌人原地待命（等按 R 重开）
      ai.speed = 0;
      continue;
    }

    if (e.kind === 'drone') stepDrone(e, ctx, h);
    else if (e.kind === 'gunner') stepGunner(e, ctx, h);
    else if (e.kind === 'roller') stepRoller(e, ctx, h, tick);
  }
}

/**
 * 敌人之间的分离力 + 敌人与玩家的不重叠 + 被挤进墙里时再推出来。
 */
export function separateEnemies(ctx, h) {
  const list = ctx.entities;
  const p = ctx.player;
  const maxPush = E.separationSpeed * h;
  /** 眩晕 / 击退中的敌人原地不动：既不被推开，也不参与互相推挤 */
  const fixed = (e) => e.stunLeft > 0 || e.kbLeft > 0;
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (!a.alive || a.faction !== 'enemy') continue;
    const aFixed = fixed(a);
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      if (!b.alive || b.faction !== 'enemy') continue;
      const bFixed = fixed(b);
      if (aFixed && bFixed) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const d = Math.hypot(dx, dz);
      const min = (a.sepRadius ?? a.radius) + (b.sepRadius ?? b.radius);
      if (d >= min) continue;
      // 有一方固定时，全部的推出量都由另一方承担
      const push = Math.min(min - d, maxPush) * (aFixed || bFixed ? 1 : 0.5);
      const nx = d > 1e-6 ? dx / d : 1;
      const nz = d > 1e-6 ? dz / d : 0;
      if (!aFixed) {
        a.x -= nx * push;
        a.z -= nz * push;
      }
      if (!bFixed) {
        b.x += nx * push;
        b.z += nz * push;
      }
    }
    if (aFixed) continue;
    // 玩家：只推敌人，不推玩家（玩家半径在配置里）
    const dx = a.x - p.x;
    const dz = a.z - p.z;
    const d = Math.hypot(dx, dz);
    const min = (a.sepRadius ?? a.radius) + CONFIG.player.radius;
    if (d < min) {
      const nx = d > 1e-6 ? dx / d : 1;
      const nz = d > 1e-6 ? dz / d : 0;
      const push = min - d;
      a.x += nx * push;
      a.z += nz * push;
    }
    resolveCircle(a, a.radius, a.height, ctx.colliders, E.collisionIterations);
  }
}

/**
 * 玩家这一枪打死的敌人：结算击杀数；滚雷被打死时立刻爆炸。
 * 在武器步之后调用（武器已经把它们标成 dead 并推了 DESTROY 事件）。
 */
export function settleEnemyDeaths(ctx, tick) {
  const list = ctx.entities;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (e.faction !== 'enemy' || !e.dead || e.ai.deathHandled) continue;
    e.ai.deathHandled = true;
    e.ai.deathCause = 'shot';
    ctx.kills += 1;
    if (e.kind === 'roller') {
      e.ai.state = 'dead';
      blast(ctx, e.x, e.height * 0.5, e.z, e, tick);
    }
  }
}

/** 还活着的敌人数 */
export function countAliveEnemies(entities) {
  let n = 0;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (e.faction === 'enemy' && e.alive) n += 1;
  }
  return n;
}
