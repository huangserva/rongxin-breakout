/**
 * 逻辑层入口：持有全部游戏状态，对外只有这几个东西：
 *
 *   const game = createGame(options)
 *   game.step(dt, input)     // 推进一个固定步长
 *   game.getState()          // 读状态快照（表现层只读它）
 *   game.drainEvents()       // 取走本步产生的事件（表现层与音频层读后即清空）
 *
 * 这一层是纯 JavaScript：不碰浏览器全局对象（窗口、文档、画布），不 import 任何渲染代码，
 * 也不使用运行时的非确定性随机源 —— 同一个种子 + 同一串输入必然得到完全相同的结果。
 *
 * 一个逻辑步的顺序：
 *   瞄准 → 输入意图 → 精确瞄准过渡 → 闪避冲刺 → 常规移动 → 击退 → 熔池 → 相机 → 武器 → 实体
 *
 * 「一局」的规则（步骤 6）：
 *   - waves: true 时进入「一局」：开局所有闸门关闭，由波次导演（director.js）驱动区域推进；
 *   - 升级界面期间游戏暂停（step 直接返回），等 chooseUpgrade()；
 *   - 玩家死亡后按 R：从当前区域的第 1 波重来，已获得的升级保留。
 *
 * C 区 Boss 战（步骤 7）：
 *   - 玩家一进 C 区，导演就调用 host.startBoss()：Boss 从井口升起（boss.js 的状态机）；
 *   - Boss 的伤害结算走 hitEntity 钩子（部位倍率 / 无敌 / 阶段线）；
 *   - 演出期间（登场 / 转阶段 / 击败）玩家不会受伤；击败演出演完才算通关；
 *   - 玩家死在 Boss 战：按 R 从 Boss 登场重来，升级保留，柱子复原。
 */

import { CONFIG, FIXED_DT, AIM_PITCH_MIN, AIM_PITCH_MAX } from './config.js';
import { createRng, normalizeSeed } from './rng.js';
import { LEVEL, zoneAt, buildActiveColliders } from './level.js';
import { moveCircle } from './collision.js';
import { computeCamera, wrapAngle, aimDirection } from './camera.js';
import { createEventQueue, EVENT } from './events.js';
import {
  createArsenal,
  activeWeapon,
  stepArsenal,
  effectiveAim,
  magazineSizeOf,
} from './weapon.js';
import { WEAPONS, WEAPON_ORDER, WEAPON_SWITCH } from './weapons.js';
import { createGrenadeSkill, stepGrenade, grenadeReady, setGrenadeCharges } from './grenade.js';
import { createPickups, rollDrops, spawnPickup, stepPickups } from './pickups.js';
import { createDodge, stepDodge, snapshotDodge } from './dodge.js';
import { createEntity, updateEntity, snapshotEntity } from './entities.js';
import { createFlowField } from './flowfield.js';
import {
  initSurvival,
  stepSurvival,
  damagePlayer,
  raiseShieldCap,
} from './survival.js';
import {
  createEnemy,
  stepEnemies,
  separateEnemies,
  settleEnemyDeaths,
  stepBolts,
  countAliveEnemies,
} from './enemies.js';
import { difficultyFor } from './difficulty.js';
import {
  createDirector,
  stepDirector,
  pickUpgrade,
  resumeAfterUpgrade,
  restartZone,
  snapshotDirector,
} from './director.js';
import {
  createUpgradeLevels,
  computeMods,
  getUpgrade,
  levelOf,
  rollOffer,
  applyUpgrade,
  canUpgrade,
  UPGRADES,
} from './upgrades.js';
import {
  createBoss,
  startBossIntro,
  stepBoss,
  damageBoss,
  bossOnGrenade,
  bossCinematicCamera,
  snapshotBoss,
  refreshBossHitSpheres,
  isBoss,
} from './boss.js';

const DEFAULT_ASPECT = 16 / 9;
/** 低于这个高度的碰撞体挡不住 Boss（矮墙 1.0、残骸 0.7–1.4）；墙 4、掩体 2.6、立柱 4、闸门 3.2 */
const BOSS_MIN_BLOCK_HEIGHT = 2;

function num(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/** 玩家脚下是不是熔池危险区 */
function inHazard(level, x, z) {
  const list = level.hazards;
  if (!list) return false;
  for (let i = 0; i < list.length; i++) {
    const hz = list[i];
    if (x >= hz.minX && x <= hz.maxX && z >= hz.minZ && z <= hz.maxZ) return true;
  }
  return false;
}

/**
 * @param {object} [options]
 * @param {number} [options.seed] 随机种子
 * @param {'A'|'B'|'C'} [options.startZone] 玩家从哪个区域的出生点开始
 * @param {object} [options.level] 关卡数据，默认用 LEVEL
 * @param {boolean} [options.waves] 是否开启「一局」（波次导演 + 区域推进；默认关 = 沙盒）。
 *        游戏入口会打开；旧的 spawn 选项等同于此。
 * @param {boolean} [options.god] 玩家无敌（调试用）
 * @param {boolean} [options.targets] 是否放置 A 区的靶机（默认关；?targets=1 打开）
 * @param {boolean} [options.pillarsDown] C 区立柱是否已是残骸形态（默认否；?pillarsdown=1 预览）
 * @param {1|2|3} [options.bossPhase] Boss 直接从某个阶段开始（?bossphase=2|3）
 * @param {boolean} [options.bossIntro] Boss 登场演出（默认 true；?bossintro=0 跳过）
 * @param {string} [options.bossFirstMove] Boss 的第一招强制用哪个招式 id（截图 / 测试用）
 */
export function createGame(options = {}) {
  const level = options.level || LEVEL;
  const seed = normalizeSeed(
    options.seed === undefined ? CONFIG.sim.defaultSeed : options.seed,
  );
  const startZone =
    options.startZone && level.spawns[options.startZone] ? options.startZone : 'A';
  const rng = createRng(seed);
  const withTargets = options.targets === true;
  const god = options.god === true;
  /** 「一局」模式：波次导演驱动；默认是沙盒（不刷怪、闸门按关卡默认） */
  const runMode = (options.waves ?? options.spawn) === true;

  /** 局内升级：层数表 + 由它换算出来的修正系数 */
  const upgradeLevels = createUpgradeLevels();
  let mods = computeMods(upgradeLevels);

  // 闸门状态是可变的规则数据；变化时重建生效碰撞体。
  // 「一局」开局时所有闸门关闭；沙盒沿用关卡数据里的默认值。
  const gateOpen = {};
  for (const gate of level.gates) gateOpen[gate.id] = runMode ? false : gate.open;
  /** C 区立柱是否全部已是残骸形态（?pillarsdown=1 预览） */
  let pillarsDown = options.pillarsDown === true;
  /** Boss 战里已经被撞毁的立柱 id（按根；按 R 重来时清空 = 柱子复原） */
  const destroyedPillars = new Set();
  let colliders = buildActiveColliders(level, gateOpen, pillarsDown, destroyedPillars);
  /** 只挡 Boss 的碰撞体：墙、掩体、完好的立柱、关着的闸门（残骸和矮墙挡不住 6 米高的钻机） */
  let bossColliders = buildBossColliders(colliders);
  /** 还完好的 C 区立柱 [{ id, x, z, r }]（Boss 冲撞与光束用） */
  let intactPillars = buildIntactPillars();

  function buildBossColliders(list) {
    return list.filter((c) => c.y1 >= BOSS_MIN_BLOCK_HEIGHT);
  }

  function buildIntactPillars() {
    const out = [];
    for (const c of level.colliders) {
      if (pillarsDown || !c.wreckId || destroyedPillars.has(c.id)) continue;
      out.push({ id: c.id, x: c.x, z: c.z, r: c.r });
    }
    return out;
  }

  const spawn = level.spawns[startZone].player;

  const player = {
    x: spawn.x,
    y: 0,
    z: spawn.z,
    prevX: spawn.x,
    prevY: 0,
    prevZ: spawn.z,
    vx: 0,
    vz: 0,
    /** 水平速度大小（不含闪避冲刺，冲刺期间为 0） */
    speed: 0,
    /** 身体朝向（= 瞄准偏航角，不含后坐） */
    yaw: spawn.yaw,
    prevYaw: spawn.yaw,
    /** 瞄准俯仰角（不含后坐） */
    pitch: 0,
    prevPitch: 0,
    /** 累计走过的距离（表现层用它驱动腿部摆动） */
    distance: 0,
    /** 本步是否碰到东西 */
    touching: false,
    /** 无敌标记：闪避起步后的一小段时间为 true，后续敌人伤害要尊重它 */
    invulnerable: false,
    /** 精确瞄准的过渡量 0..1 */
    aimBlend: 0,
    /** 后坐偏移合计（弧度）：表现层算有效朝向你直接用 yaw + recoilYaw */
    recoilYaw: 0,
    recoilPitch: 0,
    /** 被击退（盾卫冲撞）：还要被推开多远、方向与速度；位移带碰撞 */
    kbLeft: 0,
    kbDirX: 0,
    kbDirZ: 0,
    kbSpeed: 0,
    /** 脚下是不是熔池（表现层据此画火焰粒子与热浪） */
    inLava: false,
    /** 站在熔池里累计了多久（每满 0.25 秒结算一次伤害） */
    lavaTime: 0,
  };
  initSurvival(player, god, mods);

  const arsenal = createArsenal();
  const grenade = createGrenadeSkill(mods.grenadeCharges);
  const pickups = createPickups();
  const dodge = createDodge();
  const events = createEventQueue();

  /** 可受伤实体（靶机与敌人都在这里） */
  const entities = [];
  if (withTargets) {
    (level.targets || []).forEach((def, index) => {
      entities.push(
        createEntity({ kind: 'target', faction: 'neutral', respawn: true, ...def }, index),
      );
    });
  }

  /** 流场寻路：闸门开关时重建阻挡格 */
  const flow = createFlowField(level);
  flow.rebuild(colliders);

  /** 炮手的能量弹 */
  const bolts = [];
  const difficulty = difficultyFor(options.difficulty);
  let training = options.training === true;
  /** 敌人编号 */
  let enemySeq = 1;
  /** 累计击杀数（只算玩家打死的） */
  let kills = 0;
  /** 玩家最近一次所在的区域（通道里沿用上一个区域）：重开用 */
  let spawnZone = startZone;
  /** 波次导演 */
  const director = createDirector({ enabled: runMode, zone: startZone });

  /** C 区 Boss（登场后才有；击败后仍留在数组里，mode = 'dead'） */
  let boss = null;
  /** 时间倍率：演出里的慢动作；主循环把它乘在帧时间上（表现层读 getState().timeScale） */
  let timeScale = 1;
  /** Boss 战相机拉远倍数：从 1 平滑过渡到 CONFIG.boss.cameraDistanceScale */
  let bossZoom = 1;

  /** 敌人系统用的上下文：都是逻辑层自己的对象，不产生额外拷贝 */
  const enemyCtx = {
    player,
    /** 闸门开关后 colliders 会换一个新数组，所以用取值器 */
    get colliders() {
      return colliders;
    },
    flow,
    entities,
    bolts,
    events,
    rng,
    level,
    nextBoltId: 1,
    difficulty,
    get kills() {
      return kills;
    },
    set kills(value) {
      kills = value;
    },
    get spawnZone() {
      return spawnZone;
    },
    get mods() {
      return mods;
    },
    /** 把玩家击退（盾卫冲撞）：沿 (dirX, dirZ) 推开 distance 米，用时 duration 秒 */
    knockbackPlayer(dirX, dirZ, distance, duration) {
      const len = Math.hypot(dirX, dirZ);
      if (player.dead || !(len > 1e-6) || !(distance > 0)) return false;
      player.kbDirX = dirX / len;
      player.kbDirZ = dirZ / len;
      player.kbLeft = distance;
      player.kbSpeed = distance / Math.max(1e-3, duration);
      events.push(EVENT.PLAYER_KNOCKBACK, {
        x: player.x,
        z: player.z,
        dirX: player.kbDirX,
        dirZ: player.kbDirZ,
        distance,
        duration,
      });
      return true;
    },
  };

  /** 导演用的上下文 */
  const directorCtx = {
    player,
    level,
    get colliders() {
      return colliders;
    },
    flow,
    entities,
    events,
    rng,
    difficulty,
    get zone() {
      return zone;
    },
  };

  /** 碰撞体变了（闸门开关、立柱被撞毁）：重建 Boss 用的两份缓存与流场 */
  function rebuildColliders() {
    colliders = buildActiveColliders(level, gateOpen, pillarsDown, destroyedPillars);
    bossColliders = buildBossColliders(colliders);
    intactPillars = buildIntactPillars();
    flow.rebuild(colliders);
  }

  /** Boss 上下文：boss.js 只通过它读写外面的世界 */
  const bossCtx = {
    difficulty,
    player,
    level,
    events,
    rng,
    bolts,
    entities,
    get colliders() {
      return colliders;
    },
    /** 只挡 Boss 的碰撞体（墙、掩体、完好的立柱、关着的闸门） */
    get bossColliders() {
      return bossColliders;
    },
    get tick() {
      return tick;
    },
    /** 时间倍率（主循环乘在帧时间上） */
    get timeScale() {
      return timeScale;
    },
    setTimeScale(value) {
      timeScale = value;
    },
    /** 还完好的 C 区立柱 [{ id, x, z, r }] */
    intactPillars: () => intactPillars,
    /** 冲撞撞毁一根柱子：从碰撞体与流场里移除，换成残骸 */
    destroyPillar(id, dirX, dirZ) {
      if (destroyedPillars.has(id)) return false;
      const c = level.colliders.find((item) => item.id === id);
      if (!c || !c.wreckId) return false;
      destroyedPillars.add(id);
      rebuildColliders();
      events.push(EVENT.PILLAR_DESTROYED, {
        pillarId: id,
        x: c.x,
        z: c.z,
        dirX,
        dirZ,
      });
      return true;
    },
    nextBoltId() {
      const id = enemyCtx.nextBoltId;
      enemyCtx.nextBoltId = id + 1;
      return id;
    },
    knockbackPlayer: enemyCtx.knockbackPlayer,
    spawnEnemy: (kind, x, z) => spawnEnemy(kind, x, z),
    /** 场上还活着的小怪数（不含 Boss） */
    countMinions: () => countAliveEnemies(entities),
    /** Boss 被击败：场上的小怪全部自毁（不计击杀、不触发滚雷殉爆） */
    killMinions() {
      for (let i = 0; i < entities.length; i++) {
        const e = entities[i];
        if (e.faction !== 'enemy' || e.kind === 'boss' || !e.alive) continue;
        e.alive = false;
        e.dead = true;
        e.deadTime = 0;
        e.stunLeft = 0;
        e.kbLeft = 0;
        if (e.ai) {
          e.ai.state = 'dead';
          e.ai.speed = 0;
          e.ai.deathCause = 'self';
          e.ai.deathHandled = true;
        }
        events.push(EVENT.DESTROY, {
          entityId: e.id,
          kind: e.kind,
          point: { x: e.x, y: e.height * 0.5, z: e.z },
          x: e.x,
          z: e.z,
          cause: 'self',
        });
      }
    },
  };

  /**
   * 武器 / 脉冲雷命中实体时的结算钩子（ctx.hitEntity）：
   * Boss 由 boss.js 全权结算（部位倍率、无敌、阶段线），其它实体返回 null 走常规结算。
   */
  function hitEntity(entity, amount, point) {
    if (!isBoss(entity)) return null;
    return damageBoss(entity, amount, point, bossCtx);
  }

  /** 脉冲雷命中实体之后的回调（ctx.onEntityHit）：Boss 的当前前摇延长 0.5 秒 */
  function onEntityHit(entity) {
    if (isBoss(entity)) bossOnGrenade(entity, bossCtx);
  }

  /** 玩家进入 C 区：闸门已经在身后关上，Boss 从井口升起 */
  function startBossFight() {
    if (boss && boss.boss.mode !== 'dead') return boss;
    boss = createBoss(bossCtx, { phase: options.bossPhase, firstMove: options.bossFirstMove });
    entities.push(boss);
    startBossIntro(boss, bossCtx, { skipIntro: options.bossIntro === false });
    return boss;
  }

  /**
   * 把某个升级升一层并立刻生效；返回升完之后的层数（已满级 / 未知升级返回 0）。
   * 三选一界面（chooseUpgrade）与调试 / 测试（grantUpgrade）都走这一个入口。
   */
  function grantUpgrade(id) {
    const before = mods;
    const level = applyUpgrade(upgradeLevels, id);
    if (level === 0) return 0;
    mods = computeMods(upgradeLevels);
    // 立刻生效的几项：护盾上限、护盾回复等待、脉冲雷充能数、弹匣与换弹时间
    if (mods.shieldBonus > before.shieldBonus) {
      raiseShieldCap(player, mods.shieldBonus - before.shieldBonus);
    }
    player.shieldRegenDelay = mods.regenDelay;
    if (mods.grenadeCharges > before.grenadeCharges) {
      setGrenadeCharges(grenade, mods.grenadeCharges);
    }
    for (const weaponId of WEAPON_ORDER) {
      const w = arsenal.weapons[weaponId];
      const def = WEAPONS[weaponId];
      if (w.reloading) {
        if (mods.reloadMul !== before.reloadMul) {
          w.reloadLeft *= mods.reloadMul / before.reloadMul;
        }
      } else {
        w.magazine = magazineSizeOf(def, mods);
      }
    }
    return level;
  }

  /** 导演能对宿主做的操作（开关闸门、放敌人、开始 Boss 战、发升级） */
  const host = {
    setGate,
    gateOpen: (id) => gateOpen[id] === true,
    spawnEnemy: (kind, x, z) => spawnEnemy(kind, x, z),
    /** 玩家进入 C 区：Boss 登场 */
    startBoss: startBossFight,
    /** Boss 已击败且击败演出演完（导演据此判定通关） */
    isBossDefeated: () => !!boss && boss.boss.mode === 'dead',
    rollOffer: () =>
      rollOffer(upgradeLevels, rng).map((id) => {
        const def = getUpgrade(id);
        return {
          id,
          name: def.name,
          desc: def.desc,
          level: levelOf(upgradeLevels, id),
          maxLevel: def.maxLevel,
        };
      }),
    applyUpgrade: grantUpgrade,
  };

  const _aim = { yaw: 0, pitch: 0 };

  const camera = computeCamera(
    player.x,
    player.z,
    player.yaw,
    player.pitch,
    DEFAULT_ASPECT,
    colliders,
    { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, fov: 0, distance: 0 },
    0,
  );
  const cameraPrev = { ...camera };

  let zone = zoneAt(level, player.x, player.z);
  let tick = 0;

  // 本步收到的输入快照
  const intent = {
    moveX: 0,
    moveZ: 0,
    fire: false,
    firePressed: false,
    aim: false,
    dodge: false,
    reload: false,
    weaponSlot: 0,
    weaponCycle: 0,
    grenade: false,
    grenadeReleased: false,
  };

  function step(dt, input = {}) {
    const h = clamp(num(dt, FIXED_DT), 0, CONFIG.sim.maxDt);
    if (h <= 0) return;
    // 升级界面期间游戏暂停：逻辑步不推进，等 chooseUpgrade()
    if (director.phase === 'upgrade') return;

    player.prevX = player.x;
    player.prevY = player.y;
    player.prevZ = player.z;
    player.prevYaw = player.yaw;
    player.prevPitch = player.pitch;
    cameraPrev.x = camera.x;
    cameraPrev.y = camera.y;
    cameraPrev.z = camera.z;
    cameraPrev.tx = camera.tx;
    cameraPrev.ty = camera.ty;
    cameraPrev.tz = camera.tz;
    cameraPrev.fov = camera.fov;

    if (!player.dead) {
      // ── 瞄准（玩家意图，不含后坐） ──
      const yaw = wrapAngle(num(input.aimYaw, player.yaw));
      const pitch = clamp(
        num(input.aimPitch, player.pitch),
        AIM_PITCH_MIN,
        AIM_PITCH_MAX,
      );
      player.yaw = yaw;
      player.pitch = pitch;

      // ── 移动意图：WASD 相对相机朝向（W = 屏幕前方） ──
      let mx = clamp(num(input.moveX, 0), -1, 1);
      let mz = clamp(num(input.moveZ, 0), -1, 1);
      const ml = Math.hypot(mx, mz);
      if (ml > 1) {
        mx /= ml;
        mz /= ml;
      }
      intent.moveX = mx;
      intent.moveZ = mz;
      intent.fire = input.fire === true;
      intent.firePressed = input.firePressed === true;
      intent.aim = input.aim === true;
      intent.dodge = input.dodge === true;
      intent.reload = input.reload === true;
      intent.weaponSlot = Number.isInteger(input.weaponSlot) ? input.weaponSlot : 0;
      intent.weaponCycle = input.weaponCycle === 1 || input.weaponCycle === -1 ? input.weaponCycle : 0;
      intent.grenade = input.grenade === true;
      intent.grenadeReleased = input.grenadeReleased === true;

      // 前向量 (-sin yaw, -cos yaw)，右向量 (cos yaw, -sin yaw)
      const sinY = Math.sin(yaw);
      const cosY = Math.cos(yaw);
      const wishX = cosY * mx - sinY * mz;
      const wishZ = -sinY * mx - cosY * mz;

      // ── 精确瞄准过渡：右键按住时平滑拉近，松开平滑复原 ──
      const weaponDef = WEAPONS[arsenal.current];
      const ads = weaponDef.ads;
      const aimTarget = intent.aim ? 1 : 0;
      const aimRate = h / ads.blendTime;
      player.aimBlend += clamp(aimTarget - player.aimBlend, -aimRate, aimRate);
      if (player.aimBlend < 0) player.aimBlend = 0;
      if (player.aimBlend > 1) player.aimBlend = 1;

      // ── 闪避冲刺：触发判定 + 本步冲刺位移 ──
      const dashing = stepDodge(
        dodge,
        {
          dodge: intent.dodge,
          wishX,
          wishZ,
          forwardX: -sinY,
          forwardZ: -cosY,
          player,
          colliders,
          cooldownMul: mods.dodgeCooldownMul,
        },
        h,
        events,
      );
      player.invulnerable = dodge.invulnerableLeft > 0;

      // ── 被击退（盾卫冲撞）：带碰撞地被推开，叠加在常规移动之上 ──
      if (player.kbLeft > 0) {
        const push = Math.min(player.kbLeft, player.kbSpeed * h);
        const fromX = player.x;
        const fromZ = player.z;
        moveCircle(
          player,
          CONFIG.player.radius,
          CONFIG.player.height,
          colliders,
          player.kbDirX * push,
          player.kbDirZ * push,
          CONFIG.player,
        );
        player.distance += Math.hypot(player.x - fromX, player.z - fromZ);
        player.kbLeft -= push;
        if (player.kbLeft <= 1e-6) player.kbLeft = 0;
      }

      // ── 常规移动：加减速 + 带碰撞的位移（冲刺期间由冲刺接管） ──
      if (dashing) {
        player.vx = 0;
        player.vz = 0;
        player.speed = 0;
        player.touching = false;
        player.distance += Math.hypot(player.x - player.prevX, player.z - player.prevZ);
      } else {
        const { maxSpeed, accelTime, decelTime } = CONFIG.player;
        // 液压关节：移动速度 +8% / 层
        const topSpeed = maxSpeed * mods.speedMul;
        // 精确瞄准时移动速度降为 moveFactor（60%）；轨道炮蓄力时再降为 70%
        const charging = activeWeapon(arsenal).charging;
        const chargeFactor = charging && weaponDef.charge ? weaponDef.charge.moveFactor : 1;
        const speedLimit = topSpeed * (1 + (ads.moveFactor - 1) * player.aimBlend) * chargeFactor;
        const targetVx = wishX * speedLimit;
        const targetVz = wishZ * speedLimit;
        const rate = (ml > 1e-6 ? speedLimit / accelTime : topSpeed / decelTime) * h;
        const dvx = targetVx - player.vx;
        const dvz = targetVz - player.vz;
        const dv = Math.hypot(dvx, dvz);
        if (dv <= rate) {
          player.vx = targetVx;
          player.vz = targetVz;
        } else {
          player.vx += (dvx / dv) * rate;
          player.vz += (dvz / dv) * rate;
        }

        const startX = player.x;
        const startZ = player.z;
        const hit = moveCircle(
          player,
          CONFIG.player.radius,
          CONFIG.player.height,
          colliders,
          player.vx * h,
          player.vz * h,
          CONFIG.player,
        );
        const movedX = player.x - startX;
        const movedZ = player.z - startZ;
        if (hit) {
          // 用实际位移反推速度：贴墙时速度自动只剩沿墙分量，松开后也从真实速度开始减速
          player.vx = movedX / h;
          player.vz = movedZ / h;
        }
        player.distance += Math.hypot(movedX, movedZ);
        player.speed = Math.hypot(player.vx, player.vz);
        player.touching = hit;
      }

    } else {
      // 机体损毁：不再响应任何输入，机体原地倒下
      intent.moveX = 0;
      intent.moveZ = 0;
      intent.fire = false;
      intent.firePressed = false;
      intent.aim = false;
      intent.dodge = false;
      intent.reload = false;
      intent.weaponSlot = 0;
      intent.weaponCycle = 0;
      intent.grenade = false;
      intent.grenadeReleased = false;
      player.vx = 0;
      player.vz = 0;
      player.speed = 0;
      player.touching = false;
      player.invulnerable = false;
      player.aimBlend = Math.max(0, player.aimBlend - h / CONFIG.weapon.ads.blendTime);
    }

    // ── 熔池：站在里面每 0.25 秒结算一次（每秒 20 点），无视闪避无敌 ──
    player.inLava = !player.dead && inHazard(level, player.x, player.z);
    if (player.inLava) {
      const L = CONFIG.lava;
      player.lavaTime += h;
      while (player.lavaTime >= L.tick - 1e-9) {
        player.lavaTime -= L.tick;
        const amount = L.damagePerSecond * L.tick;
        if (damagePlayer(player, amount, player.x, player.z, 'lava', events, true)) {
          events.push(EVENT.LAVA_BURN, {
            amount,
            x: player.x,
            z: player.z,
            shieldLeft: player.shield,
            hpLeft: player.hp,
          });
        }
      }
    }

    // ── 相机：用含后坐的有效瞄准角 ──
    effectiveAim(activeWeapon(arsenal), player.yaw, player.pitch, _aim);
    player.recoilYaw = _aim.yaw - player.yaw;
    player.recoilPitch = _aim.pitch - player.pitch;
    // Boss 战：相机平滑拉远并抬高，保证能看到 Boss 全身和地面预警
    const fighting = !!boss && boss.boss.mode !== 'dormant' && boss.boss.mode !== 'dead';
    const zoomTarget = fighting ? CONFIG.boss.cameraDistanceScale : 1;
    const zoomRate = ((CONFIG.boss.cameraDistanceScale - 1) / CONFIG.boss.cameraZoomTime) * h;
    bossZoom += clamp(zoomTarget - bossZoom, -zoomRate, zoomRate);
    computeCamera(
      player.x,
      player.z,
      _aim.yaw,
      _aim.pitch,
      num(input.aspect, DEFAULT_ASPECT),
      colliders,
      camera,
      player.aimBlend,
      clamp(num(input.fov, CONFIG.camera.baseFovDeg), 60, 90), // [ui-audio]
      bossZoom,
    );
    // 演出镜头：登场低机位仰拍推近 / 击败环绕（权重 > 0 时按权重混合）
    if (boss) {
      const cine = bossCinematicCamera(boss, player);
      if (cine.weight > 0) {
        const w = cine.weight;
        camera.x += (cine.x - camera.x) * w;
        camera.y += (cine.y - camera.y) * w;
        camera.z += (cine.z - camera.z) * w;
        camera.tx += (cine.tx - camera.tx) * w;
        camera.ty += (cine.ty - camera.ty) * w;
        camera.tz += (cine.tz - camera.tz) * w;
        camera.fov += (cine.fov - camera.fov) * w;
      }
    }

    // ── 武器（机体损毁后不再开火，但后坐等计时照常推进） ──
    const alive = !player.dead;
    stepArsenal(
      arsenal,
      {
        fire: alive && intent.fire,
        firePressed: alive && intent.firePressed,
        reload: alive && intent.reload,
        weaponSlot: alive ? intent.weaponSlot : 0,
        weaponCycle: alive ? intent.weaponCycle : 0,
        moving: player.speed > WEAPONS[arsenal.current].spread.moveSpeedThreshold,
        aiming: player.aimBlend > 0.5,
        player,
        camera,
        colliders,
        entities,
        rng,
        mods,
        hitEntity,
      },
      h,
      tick,
      events,
    );

    // ── 脉冲雷：抛出、飞行、起爆、眩晕 ──
    stepGrenade(
      grenade,
      {
        player,
        camera,
        colliders,
        entities,
        grenade: alive && intent.grenade,
        grenadeReleased: alive && intent.grenadeReleased,
        grenadeCancelled: input.grenadeCancelled === true,
        dead: !alive,
        hitEntity,
        onEntityHit,
      },
      h,
      tick,
      events,
    );

    // ── 玩家这一枪打死的敌人：计击杀；滚雷立刻爆炸 ──
    settleEnemyDeaths(enemyCtx, tick);

    // ── 靶机 ──
    for (let i = 0; i < entities.length; i++) {
      if (entities[i].faction !== 'enemy') updateEntity(entities[i], h, tick, events);
    }

    // ── 流场：玩家换了格子、且距上次重算已满 0.25 秒才重算 ──
    flow.update(player.x, player.z, tick * FIXED_DT);

    // ── 敌人：AI → 分离力 → 弹丸 ──
    stepEnemies(enemyCtx, h, tick);
    separateEnemies(enemyCtx, h);
    stepBolts(enemyCtx, h);

    // ── Boss：状态机、招式、演出（弹丸在下一步由 stepBolts 推进） ──
    if (boss) stepBoss(boss, bossCtx, h);

    // ── 波次导演：批次出生、清空判定、升级、闸门、区域推进 ──
    if (!training && !player.dead) stepDirector(director, directorCtx, host, h);

    // ── 玩家护盾回复与死亡计时 ──
    stepSurvival(player, h);

    // ── 掉落物：每个死亡的敌人掷一次骰子（只掷一次），然后吸附拾取 / 到时间消失 ──
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (e.faction !== 'enemy' || !e.dead || e.dropsRolled) continue; // Boss 的 dropsRolled 恒为 true
      e.dropsRolled = true;
      rollDrops(pickups, e, player, rng, events);
    }
    stepPickups(pickups, { player, grenade }, h, events);

    // ── 移除已经演完死亡表现的敌人（靶机留在数组里等重生；占位靶死了就移除） ──
    for (let i = entities.length - 1; i >= 0; i--) {
      const e = entities[i];
      if (e.removed && (e.faction === 'enemy' || e.kind === 'core')) entities.splice(i, 1);
    }

    // ── 后坐偏移：本步开火产生的后坐立刻反映到状态里（相机在武器之前算，
    //    所以画面上的后坐会晚一帧出现，正好让上抬有一个极短的起步） ──
    effectiveAim(activeWeapon(arsenal), player.yaw, player.pitch, _aim);
    player.recoilYaw = _aim.yaw - player.yaw;
    player.recoilPitch = _aim.pitch - player.pitch;

    zone = zoneAt(level, player.x, player.z);
    if (zone.kind === 'zone') spawnZone = zone.id;
    tick += 1;
  }

  /** 状态快照。表现层只读它，不要改它。 */
  function getState() {
    const weapon = activeWeapon(arsenal);
    /** Boss 的快照在 entities 里和 boss 字段里是同一个对象 */
    const bossSnap = boss ? { ...snapshotEntity(boss), boss: snapshotBoss(boss) } : null;
    return {
      tick,
      time: tick * FIXED_DT,
      seed,
      rngState: rng.state,
      startZone,
      player: { ...player },
      camera: { ...camera },
      cameraPrev: { ...cameraPrev },
      zone: { ...zone },
      gates: { ...gateOpen },
      /** C 区立柱是否全部已是残骸形态 */
      pillarsDown,
      /** Boss 战里已经被撞毁的 C 区立柱 id（按根；表现层按它把柱子切成残骸） */
      destroyedPillars: [...destroyedPillars],
      intent: { ...intent },
      /** 当前手里的枪 */
      weapon: { ...weapon },
      /** 三把枪的槽位：HUD 按它画武器栏 */
      arsenal: {
        current: arsenal.current,
        switching: arsenal.switching,
        switchLeft: arsenal.switchLeft,
        switchTo: arsenal.switchTo,
        duration: WEAPON_SWITCH.duration,
        slots: WEAPON_ORDER.map((id, index) => {
          const w = arsenal.weapons[id];
          const def = WEAPONS[id];
          return {
            id,
            name: def.name,
            slot: index + 1,
            magazine: w.magazine,
            magazineSize: magazineSizeOf(def, mods),
            reloading: w.reloading,
            reloadLeft: w.reloadLeft,
            cooldown: w.cooldown,
            charging: w.charging,
            charge: w.charge,
          };
        }),
      },
      /** 脉冲雷：充能、冷却、是否正按着 Q、正在飞的那颗 */
      grenade: {
        cooldownLeft: grenade.cooldownLeft,
        cooldown: CONFIG.grenade.cooldown,
        charges: grenade.charges,
        maxCharges: grenade.maxCharges,
        ready: grenadeReady(grenade),
        aiming: grenade.aiming,
        active: grenade.active ? { ...grenade.active } : null,
        /** 落点预览（按住 Q 且技能可用时才有）：points 前 count 个有效，land 是落点 */
        preview: grenade.aiming && grenade.preview.count > 0 ? grenade.preview : null,
      },
      /** 场上的掉落物 */
      pickups: pickups.list.map((p) => ({ ...p })),
      dodge: snapshotDodge(dodge),
      entities: entities.map((e) => (e === boss ? bossSnap : snapshotEntity(e))),
      /** 能量弹（表现层按 id 复用对象池里的光球） */
      bolts: bolts.map((b) => ({ ...b })),
      /** 累计击杀数（只算玩家打死的） */
      kills,
      /** 当前还活着的敌人数 */
      aliveEnemies: countAliveEnemies(entities),
      /** 波次导演：阶段、当前波、剩余敌人、升级三选一……（HUD 与表现层读它） */
      director: snapshotDirector(director, entities, level),
      /** 局内升级：各升级的层数与换算出来的修正系数 */
      upgrades: {
        levels: { ...upgradeLevels },
        mods: { ...mods },
      },
      /** C 区 Boss（还没登场为 null）：实体快照 + boss.js 的状态机快照（与 entities 里的是同一个对象） */
      boss: bossSnap,
      /** 时间倍率：演出里的慢动作；主循环把它乘在帧时间上 */
      timeScale,
      /** Boss 战相机拉远倍数 */
      bossZoom,
      /** 开关：一局 / 无敌 / 靶机 */
      options: { waves: runMode, god: player.god, targets: withTargets },
    };
  }

  /** 取走本步积攒的全部事件并清空（表现层与音频层每帧调一次） */
  function drainEvents() {
    return events.drain();
  }

  /** 开 / 关一道闸门（后续步骤用） */
  function setGate(id, open) {
    if (!(id in gateOpen)) return;
    const next = open === true;
    if (gateOpen[id] === next) return;
    gateOpen[id] = next;
    rebuildColliders();
  }

  /**
   * 把 C 区的立柱全部切成「被撞毁」的残骸形态（或恢复成完好的立柱）。调试 / 截图用；
   * Boss 战里柱子是被冲撞按根撞毁的（bossCtx.destroyPillar）。
   * 碰撞体与流场一起重建；表现层读 getState().pillarsDown / destroyedPillars 切换模型。
   */
  function setPillarsDown(down) {
    const next = down === true;
    if (pillarsDown === next) return;
    pillarsDown = next;
    destroyedPillars.clear();
    rebuildColliders();
  }

  /** 直接把玩家放到某处（调试与测试用） */
  function teleport(x, z, yaw) {
    player.x = x;
    player.z = z;
    player.vx = 0;
    player.vz = 0;
    player.prevX = x;
    player.prevZ = z;
    if (Number.isFinite(yaw)) {
      player.yaw = wrapAngle(yaw);
      player.prevYaw = player.yaw;
    }
    effectiveAim(activeWeapon(arsenal), player.yaw, player.pitch, _aim);
    computeCamera(
      player.x,
      player.z,
      _aim.yaw,
      _aim.pitch,
      DEFAULT_ASPECT,
      colliders,
      camera,
      player.aimBlend,
    );
    Object.assign(cameraPrev, camera);
    zone = zoneAt(level, player.x, player.z);
  }

  /**
   * 把某个实体直接放到某处（测试用：摆靶机、冻结运动）。
   *
   * Boss 的朝向与升起进度不在外层实体上，而在 e.boss 里：patch 里的 yaw / rise 会写进 e.boss
   * （yaw 用逻辑层自己的 wrapAngle 归一化），写完刷新钻头的命中体。
   *
   * @param {string} id 实体 id
   * @param {number} x
   * @param {number} z
   * @param {object} [patch] 其它要改的字段（hp / yaw / rise …）
   */
  function placeEntity(id, x, z, patch) {
    const e = entities.find((item) => item.id === id);
    if (!e) return false;
    // x / z 可以不传（只想改别的字段时）：没传就保持原位
    if (Number.isFinite(x) && Number.isFinite(z)) {
      e.x = x;
      e.z = z;
      e.prevX = x;
      e.prevZ = z;
    }
    if (patch) {
      if (e.boss) {
        if (Number.isFinite(patch.yaw)) {
          e.boss.yaw = wrapAngle(patch.yaw);
          e.boss.prevYaw = e.boss.yaw;
        }
        if (Number.isFinite(patch.rise)) {
          e.boss.rise = patch.rise;
          e.boss.prevRise = patch.rise;
        }
        // yaw / rise 只属于 e.boss，不要写进外层实体
        const { yaw: _yaw, rise: _rise, ...rest } = patch;
        Object.assign(e, rest);
        refreshBossHitSpheres(e);
      } else {
        Object.assign(e, patch);
      }
    }
    return true;
  }

  /** 瞄准方向（单位向量），供表现层与测试用 */
  function aimDir(out = { x: 0, y: 0, z: 0 }) {
    effectiveAim(activeWeapon(arsenal), player.yaw, player.pitch, _aim);
    return aimDirection(_aim.yaw, _aim.pitch, out);
  }

  /**
   * 直接放一只敌人（测试与截图用；不经过波次导演）。
   * @param {'drone'|'gunner'|'roller'|'guard'} kind
   * @param {number} x
   * @param {number} z
   * @param {object} [o]
   * @param {boolean} [o.ready] 跳过出生演出（直接进入追击）
   * @returns {object} 敌人实体
   */
  function spawnEnemy(kind, x, z, o = {}) {
    const id = `enemy-${enemySeq++}`;
    const e = createEnemy(kind, id, x, z, difficulty.health);
    e.ai.yaw = Math.atan2(-(player.x - x), -(player.z - z));
    // 初始移动方向朝玩家，免得第一帧先背对着走
    const toX = player.x - x;
    const toZ = player.z - z;
    const toLen = Math.hypot(toX, toZ);
    if (toLen > 1e-6) {
      e.ai.dirX = toX / toLen;
      e.ai.dirZ = toZ / toLen;
    }
    if (o.ready === true) {
      e.ai.state = 'chase';
      e.ai.t = 0;
    }
    entities.push(e);
    events.push(EVENT.ENEMY_SPAWN, { entityId: id, kind, x, z });
    return e;
  }

  /**
   * 升级界面选第 index 张卡（0 起）。选完游戏继续，并打开通往下一区的闸门。
   * @returns {null | {id: string, level: number}} 不在升级阶段或序号无效返回 null
   */
  function chooseUpgrade(index) {
    if (director.phase !== 'upgrade') return null;
    const picked = pickUpgrade(director, index, host, events);
    if (!picked) return null;
    resumeAfterUpgrade(director, directorCtx, host);
    return picked;
  }

  /**
   * 机体损毁后重新开始：回到当前区域的出生点，生命护盾回满，敌人与弹丸清空。
   * 目标区域取玩家最近一次所在的区域（死在通道里就回到进通道前的那个区域）。
   * 已获得的升级保留；「一局」里从当前区域的第 1 波重来，通往下一区的闸门重新关上。
   */
  function restart() {
    const spawn = level.spawns[spawnZone].player;
    Object.assign(player, {
      x: spawn.x,
      y: 0,
      z: spawn.z,
      prevX: spawn.x,
      prevY: 0,
      prevZ: spawn.z,
      vx: 0,
      vz: 0,
      speed: 0,
      yaw: spawn.yaw,
      prevYaw: spawn.yaw,
      pitch: 0,
      prevPitch: 0,
      distance: 0,
      touching: false,
      invulnerable: false,
      aimBlend: 0,
      recoilYaw: 0,
      recoilPitch: 0,
      kbLeft: 0,
      kbDirX: 0,
      kbDirZ: 0,
      kbSpeed: 0,
      inLava: false,
      lavaTime: 0,
    });
    initSurvival(player, god, mods);
    Object.assign(arsenal, createArsenal());
    Object.assign(grenade, createGrenadeSkill(mods.grenadeCharges));
    pickups.list.length = 0;
    Object.assign(dodge, createDodge());
    for (let i = entities.length - 1; i >= 0; i--) {
      const e = entities[i];
      if (e.faction === 'enemy') entities.splice(i, 1);
    }
    bolts.length = 0;
    // Boss 战：柱子复原、时间倍率与相机拉远复位；导演回到 C 区后 Boss 重新登场
    boss = null;
    pillarsDown = options.pillarsDown === true;
    destroyedPillars.clear();
    timeScale = 1;
    bossZoom = 1;
    rebuildColliders();
    restartZone(director, directorCtx, host);
    events.clear();
    events.push(EVENT.RESTART, {});
    effectiveAim(activeWeapon(arsenal), player.yaw, player.pitch, _aim);
    computeCamera(
      player.x,
      player.z,
      _aim.yaw,
      _aim.pitch,
      DEFAULT_ASPECT,
      colliders,
      camera,
      player.aimBlend,
    );
    Object.assign(cameraPrev, camera);
    zone = zoneAt(level, player.x, player.z);
    return zone.id;
  }

  /**
   * 直接对玩家造成伤害（调试与测试用；正常游戏里伤害只来自敌人）。
   * @param {number} amount
   * @param {number} fromX 伤害来源 x
   * @param {number} fromZ 伤害来源 z
   * @param {string} [source]
   * @returns {boolean} 是否真的扣了血
   */
  function hurtPlayer(amount, fromX, fromZ, source = 'debug') {
    return damagePlayer(player, amount, fromX, fromZ, source, events);
  }

  // ?boss=1：自动给玩家若干个随机升级（用逻辑层自己的种子随机，方便直接测 Boss 战）
  const autoCount = Number.isInteger(options.autoUpgrades) ? Math.max(0, options.autoUpgrades) : 0;
  for (let i = 0; i < autoCount; i++) {
    const ids = UPGRADES.map((u) => u.id).filter((id) => canUpgrade(upgradeLevels, id));
    if (ids.length === 0) break;
    grantUpgrade(rng.pick(ids));
  }

  return {
    step,
    getState,
    drainEvents,
    /**
     * 当前逻辑步数（零分配）。主循环每帧要读好几次 tick（冻结判定、脚本化输入、推进循环），
     * 走 getState() 每次都会把整份状态深拷贝一遍；这个访问器只返回一个数字。
     */
    getTick: () => tick,
    /** 玩家是否已损毁（零分配） */
    isPlayerDead: () => player.dead === true,
    /** 是否停在升级三选一界面（零分配；主循环每帧要读） */
    isUpgrading: () => director.phase === 'upgrade',
    /** 玩家当前朝向（零分配；按 R 重来时用） */
    getPlayerYaw: () => player.yaw,
    /** 玩家当前移动速度（零分配；脚步声回调用） */
    getPlayerSpeed: () => player.speed,
    setGate,
    setPillarsDown,
    teleport,
    placeEntity,
    aimDir,
    spawnEnemy,
    restart,
    finishTraining: () => { training = false; },
    hurtPlayer,
    /** 升级界面选第 index 张卡（0 起） */
    chooseUpgrade,
    /** 静态关卡数据 */
    level,
    /** 逻辑层自己的随机数发生器 */
    rng,
    /** 当前参与碰撞的碰撞体（测试用） */
    getColliders: () => colliders,
    /** 实体列表（测试用；表现层请读 getState().entities） */
    getEntities: () => entities,
    /** 武器状态（测试用）：当前手里的那把 */
    getWeapon: () => activeWeapon(arsenal),
    /** 三把枪的全部状态（测试用） */
    getArsenal: () => arsenal,
    /** 脉冲雷技能状态（测试用） */
    getGrenade: () => grenade,
    /** 掉落物（测试用） */
    getPickups: () => pickups,
    /**
     * 直接在指定位置放一个掉落物（截图场景 / 调试用）。
     * @param {'repair'|'shield'|'charge'} kind
     */
    placePickup(kind, x, z) {
      return spawnPickup(pickups, kind, x, z, events);
    },
    /** 能量弹列表（测试用） */
    getBolts: () => bolts,
    /** 流场（测试用） */
    getFlow: () => flow,
    /** 直接给一个升级（调试与测试用；正常游戏里由三选一界面调用 chooseUpgrade） */
    grantUpgrade,
    /** 波次导演状态（测试用） */
    getDirector: () => director,
    /** 局内升级的层数表（测试用） */
    getUpgrades: () => upgradeLevels,
    /** 当前的升级修正系数（测试用） */
    getMods: () => mods,
    /** C 区 Boss 实体（还没登场为 null；测试用） */
    getBoss: () => boss,
    /** Boss 上下文（测试用） */
    getBossCtx: () => bossCtx,
    /** 当前的时间倍率（演出慢动作；测试用） */
    getTimeScale: () => timeScale,
  };
}
