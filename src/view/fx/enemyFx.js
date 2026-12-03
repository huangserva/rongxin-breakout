/**
 * 敌方特效总装：把逻辑层的敌人事件翻译成粒子、光环、能量弹、碎块。
 *
 * 只读事件与状态，不改任何规则数据；每一种特效的参数都在 fxConfig.js 的 FX.enemy 里。
 * 所有东西都来自对象池 / 实例化，循环里不新建任何几何体、材质、贴图：
 *
 *   出生光圈 / 爆炸冲击环  池化的环形网格（8 个，各带一份材质，只在初始化时创建）
 *   预警线 / 爪击弧光       加色粒子系统里的「固定朝向」粒子（1 次绘制调用）
 *   能量弹                  实例化网格（核心球，1 次绘制调用）+ 粒子拖尾 + 2 盏常驻点光
 *   瞬时点光                复用战斗特效那 4 盏点光池（灯的数量越多，每个像素的着色越贵）
 *   火花 / 火球 / 烟        加色与半透明两套粒子系统
 *   地面焦痕                贴花粒子系统
 *   碎屑                    实例化刚体碎块（带重力，落地弹一下）
 *
 * 炮手的表现层修正：逻辑层的弹丸从敌人正前方出发（中心、高 1.5 米），
 * 这里把预警线与炮口闪光画在肩炮炮口上，能量弹在最初 0.25 秒内从炮口横向偏移
 * 渐变到逻辑轨迹 —— 不改逻辑，所以不会增加穿墙风险。
 */

import * as THREE from 'three';
import { CONFIG } from '../../sim/config.js';
import { EVENT } from '../../sim/events.js';
import { FX } from './fxConfig.js';
import { createParticleSystem } from './particles.js';
import { createChunkSystem } from './chunks.js';

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _side = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _muzzle = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();

/** 固定种子的随机数：同一个截图场景每次粒子都一样 */
function makeRand(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 在单位球面上随机取一个方向（可指定「以 n 为中心」的半球倾向） */
function randomDir(rand, out, around, bias = 0) {
  const u = rand() * 2 - 1;
  const phi = rand() * Math.PI * 2;
  const s = Math.sqrt(Math.max(0, 1 - u * u));
  out.set(s * Math.cos(phi), u, s * Math.sin(phi));
  if (around && bias !== 0) out.addScaledVector(around, bias).normalize();
  return out;
}

/** 环形网格池：平躺在地面上的加色圆环（出生光圈 / 冲击环） */
function createRingPool(scene, count) {
  const geometry = new THREE.RingGeometry(0.8, 1, 64);
  geometry.rotateX(-Math.PI / 2);
  const rings = [];
  for (let i = 0; i < count; i++) {
    const material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `enemyRing${i}`;
    mesh.visible = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 6;
    scene.add(mesh);
    rings.push({ mesh, material, active: false, age: 0, life: 0.5, from: 1, to: 1, alpha: 1 });
  }
  let cursor = 0;

  return {
    rings,
    /**
     * @param {number} x @param {number} z
     * @param {object} cfg { radiusFrom, radiusTo, life, color, alpha }
     */
    spawn(x, z, cfg) {
      let slot = null;
      for (let k = 0; k < rings.length; k++) {
        const candidate = rings[(cursor + k) % rings.length];
        if (!candidate.active) {
          slot = candidate;
          cursor = (cursor + k + 1) % rings.length;
          break;
        }
      }
      // 都在忙：顶掉最老的那个
      if (!slot) {
        slot = rings[cursor];
        cursor = (cursor + 1) % rings.length;
      }
      slot.active = true;
      slot.age = 0;
      slot.life = cfg.life;
      slot.from = cfg.radiusFrom;
      slot.to = cfg.radiusTo;
      slot.alpha = cfg.alpha ?? 1;
      slot.material.color.setRGB(cfg.color[0], cfg.color[1], cfg.color[2]);
      slot.material.opacity = slot.alpha;
      slot.mesh.position.set(x, 0.035, z);
      slot.mesh.scale.setScalar(cfg.radiusFrom);
      slot.mesh.visible = true;
    },
    update(dt) {
      for (const slot of rings) {
        if (!slot.active) continue;
        slot.age += dt;
        const t = slot.age / slot.life;
        if (t >= 1) {
          slot.active = false;
          slot.mesh.visible = false;
          continue;
        }
        // 先快后慢地扩开，亮度随之衰减
        const ease = 1 - (1 - t) * (1 - t);
        slot.mesh.scale.setScalar(slot.from + (slot.to - slot.from) * ease);
        slot.material.opacity = slot.alpha * (1 - t) * (1 - t);
      }
    },
    clear() {
      for (const slot of rings) {
        slot.active = false;
        slot.mesh.visible = false;
      }
    },
    get active() {
      let n = 0;
      for (const slot of rings) if (slot.active) n += 1;
      return n;
    },
    dispose() {
      for (const slot of rings) {
        scene.remove(slot.mesh);
        slot.material.dispose();
      }
      geometry.dispose();
    },
  };
}

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {THREE.Camera} options.camera
 * @param {object} options.atlas 特效图集
 * @param {object} options.materials 材质库
 * @param {object} options.level 关卡静态数据（碎屑落地高度用）
 * @param {object} options.cameraKick 镜头震动
 * @param {object} options.enemyViews 敌人视图（取炮手肩炮炮口的世界坐标）
 * @param {THREE.Vector3|null} [options.gunnerMuzzle] 炮手肩炮炮口在敌人局部空间的位置
 * @param {object} options.lights 瞬时点光池（与战斗特效共用）
 */
export function createEnemyFx({ scene, camera, atlas, materials, level, cameraKick, enemyViews, lights, gunnerMuzzle = null }) {
  const rand = makeRand(0x7e11c0de);
  const group = new THREE.Group();
  group.name = 'enemyFx';
  scene.add(group);

  // ── 粒子系统 ──
  const add = createParticleSystem({ capacity: 900, atlas, blending: 'add', renderOrder: 9, name: 'enemyFxAdd' });
  const alpha = createParticleSystem({ capacity: 260, atlas, blending: 'alpha', renderOrder: 8, name: 'enemyFxAlpha' });
  const decal = createParticleSystem({
    capacity: 40,
    atlas,
    blending: 'alpha',
    polygonOffset: true,
    renderOrder: 3,
    name: 'enemyFxDecal',
  });
  group.add(decal.mesh, alpha.mesh, add.mesh);

  /** 预警线 / 爪击弧光用的亮带：star 贴图中心那条横带（与弹道同一块） */
  const bandRect = atlas.subRect('star', 0.4, 0.6, 0.4775, 0.5205);

  // ── 跟随能量弹的点光：固定 1 盏，平时强度为 0（灯的数量不能变，否则全部材质要重编译）──
  // 只给离相机最近的那颗弹配灯：每多一盏点光，画面里每个像素都要多算一次 BRDF，
  // 实测一盏点光在 1080p 下约 0.7 毫秒，而能量弹同时在飞的很少超过 1 颗
  const BOLT_LIGHTS = 1;
  const boltLights = [];
  for (let i = 0; i < BOLT_LIGHTS; i++) {
    const light = new THREE.PointLight(FX.enemy.bolt.light.color, 0, FX.enemy.bolt.light.distance, 2);
    light.name = `enemyBoltLight${i}`;
    light.castShadow = false;
    scene.add(light);
    boltLights.push(light);
  }

  // ── 环形网格池 ──
  const rings = createRingPool(scene, 8);

  // ── 能量弹核心：实例化网格 ──
  const BOLT_CAPACITY = 12;
  const coreGeometry = new THREE.IcosahedronGeometry(1, 2);
  const coreMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
  coreMaterial.color.setRGB(
    FX.enemy.bolt.core.color[0],
    FX.enemy.bolt.core.color[1],
    FX.enemy.bolt.core.color[2],
  );
  const cores = new THREE.InstancedMesh(coreGeometry, coreMaterial, BOLT_CAPACITY);
  cores.name = 'enemyBolts';
  cores.count = 0;
  cores.frustumCulled = false;
  cores.castShadow = false;
  cores.receiveShadow = false;
  cores.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(cores);

  // ── 金属碎屑（带重力）──
  const shardGeometry = new THREE.TetrahedronGeometry(0.07, 0);
  const shardMaterial = materials.flat('fx.enemyShard', {
    color: 0x2b3038,
    emissive: 0xff5a1a,
    emissiveIntensity: 0.55,
    metalness: 0.7,
    roughness: 0.45,
  });
  const shards = createChunkSystem({
    geometry: shardGeometry,
    material: shardMaterial,
    capacity: 64,
    castShadow: false,
    name: 'enemyShards',
  });
  group.add(shards.mesh);

  /** 能量弹的视觉槽位：id → { age, ox, oy, oz }（ox.. 是炮口偏移，随时间渐变到 0） */
  const boltSlots = new Map();
  /** 本帧出现过的弹丸 id */
  const seenBolts = new Set();

  /** 支撑面高度：碎屑落在掩体顶面或地面上 */
  const colliders = (level && level.colliders) || [];
  function surfaceAt(x, z, y) {
    let best = 0;
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const top = c.y1;
      if (top <= best || top > y + 0.05) continue;
      if (c.type === 'box') {
        if (x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ) best = top;
      } else if (c.type === 'cyl') {
        if (Math.hypot(x - c.x, z - c.z) <= c.r) best = top;
      }
    }
    return best;
  }

  /**
   * 炮口的世界坐标：优先用实例上的肩炮炮口；实例还没摆好位置时，
   * 按瞄准方向把「逻辑炮口」（敌人正前方、中心、高 1.5 米）换算到肩炮炮口。
   * @param {object} ev 事件（带 entityId）
   * @param {number} fromX @param {number} fromY @param {number} fromZ 逻辑炮口
   * @param {number} dirX @param {number} dirZ 瞄准方向（水平分量，不必归一化）
   */
  function muzzleOf(ev, fromX, fromY, fromZ, dirX, dirZ) {
    if (ev.entityId && enemyViews && enemyViews.muzzleWorld(ev.entityId, _muzzle)) return _muzzle;
    if (!gunnerMuzzle) return _muzzle.set(fromX, fromY, fromZ);
    const len = Math.hypot(dirX, dirZ) || 1;
    const fx = dirX / len;
    const fz = dirZ / len;
    // 前向 (fx, fz) 对应的右向量 = (-fz, fx)（逻辑层约定：前向 (-sin yaw, -cos yaw)，右向 (cos yaw, -sin yaw)）
    const rx = -fz;
    const rz = fx;
    const G = CONFIG.enemies.gunner;
    const px = fromX - fx * G.muzzleForward;
    const pz = fromZ - fz * G.muzzleForward;
    return _muzzle.set(
      px + rx * gunnerMuzzle.x - fx * gunnerMuzzle.z,
      fromY - G.muzzleHeight + gunnerMuzzle.y,
      pz + rz * gunnerMuzzle.x - fz * gunnerMuzzle.z,
    );
  }

  /** 一串火花（cfg.color 可选：默认橙色） */
  function sparks(x, y, z, cfg, around, bias, speedBias = 0) {
    const color = cfg.color || [1.7, 0.7, 0.18];
    for (let i = 0; i < cfg.count; i++) {
      randomDir(rand, _a, around, bias);
      const speed = cfg.speedMin + rand() * (cfg.speedMax - cfg.speedMin) + speedBias;
      add.spawn({
        mode: 'velocity',
        cell: ['spark05', 'spark07', 'star'][(rand() * 3) | 0],
        x,
        y,
        z,
        vx: _a.x * speed,
        vy: _a.y * speed,
        vz: _a.z * speed,
        gravity: 9,
        drag: 1.3,
        stretch: cfg.stretch,
        size: cfg.size * (0.8 + rand() * 0.7),
        life: cfg.lifeMin + rand() * (cfg.lifeMax - cfg.lifeMin),
        r: color[0],
        g: color[1],
        b: color[2],
        alpha: 1,
        floorY: 0.01,
      });
    }
  }

  /** 按离相机的距离衰减的震屏 */
  function shakeAt(x, z, distance, max) {
    if (!cameraKick) return;
    _cam.setFromMatrixPosition(camera.matrixWorld);
    const dist = Math.hypot(_cam.x - x, _cam.z - z);
    if (dist < distance) cameraKick.shake(max * (0.15 + 0.85 * (1 - dist / distance)));
  }

  /** 一团往上飘的烟 */
  function smoke(x, y, z, cfg, spread) {
    for (let i = 0; i < cfg.count; i++) {
      randomDir(rand, _a, UP, 0.8);
      alpha.spawn({
        cell: rand() < 0.5 ? 'smoke03' : 'smoke06',
        x: x + _a.x * spread,
        y: y + _a.y * spread,
        z: z + _a.z * spread,
        vx: _a.x * 1.3,
        vy: _a.y * 1.3 + (cfg.rise ?? 0.6),
        vz: _a.z * 1.3,
        drag: 1.5,
        size: cfg.size * (0.8 + rand() * 0.5),
        sizeEnd: cfg.sizeEnd * (0.8 + rand() * 0.5),
        life: cfg.lifeMin + rand() * (cfg.lifeMax - cfg.lifeMin),
        r: 0.4,
        g: 0.38,
        b: 0.38,
        alpha: cfg.alpha,
        fadeIn: 0.1,
        rot: rand() * 6.28,
        rotSpeed: (rand() * 2 - 1) * 0.9,
      });
    }
  }

  /** 地面焦痕贴花（平躺在地上） */
  function scorch(x, z, cfg) {
    const a = rand() * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    decal.spawn({
      mode: 'fixed',
      cell: 'scorch',
      x,
      y: 0.02,
      z,
      ax: ca,
      ay: 0,
      az: sa,
      bx: -sa,
      by: 0,
      bz: ca,
      size: cfg.size,
      len: cfg.size,
      life: cfg.life,
      r: cfg.color[0],
      g: cfg.color[1],
      b: cfg.color[2],
      alpha: cfg.alpha,
      fadeOutStart: 0.8,
    });
  }

  /**
   * 带重力的碎屑。
   * @param {{x:number, z:number, speed:number}|null} [push] 额外的水平推力：被霰弹近距离轰死时，
   *        碎块朝射击方向飞出去（方向从玩家指向敌人）
   */
  function debris(x, y, z, cfg, count, push = null) {
    for (let i = 0; i < count; i++) {
      randomDir(rand, _a, UP, 0.6);
      const speed = cfg.speedMin + rand() * (cfg.speedMax - cfg.speedMin);
      const boost = push ? push.speed * (0.6 + rand() * 0.8) : 0;
      shards.spawn({
        x: x + _a.x * 0.2,
        y: y + _a.y * 0.2,
        z: z + _a.z * 0.2,
        vx: _a.x * speed * (push ? 0.5 : 1) + (push ? push.x * boost : 0),
        vy: _a.y * speed + 2.2,
        vz: _a.z * speed * (push ? 0.5 : 1) + (push ? push.z * boost : 0),
        rotX: rand() * 6.28,
        rotY: rand() * 6.28,
        rotZ: rand() * 6.28,
        spinX: (rand() * 2 - 1) * 16,
        spinY: (rand() * 2 - 1) * 16,
        spinZ: (rand() * 2 - 1) * 16,
        scale: 0.7 + rand() * 1.1,
        radius: 0.04,
        life: cfg.lifeMin + rand() * (cfg.lifeMax - cfg.lifeMin),
      });
    }
  }

  // ═══════════════ 各种事件 → 特效 ═══════════════

  function onSpawn(ev) {
    const sp = FX.enemy.spawn;
    rings.spawn(ev.x, ev.z, sp.ring);
    add.spawn({
      cell: 'glow',
      x: ev.x,
      y: 0.15,
      z: ev.z,
      size: sp.glow.size,
      sizeEnd: sp.glow.size * 1.6,
      life: sp.glow.life,
      r: sp.glow.color[0],
      g: sp.glow.color[1],
      b: sp.glow.color[2],
      alpha: 0.9,
      fadeOutStart: 0.2,
    });
    // 火花从光圈里往上喷
    for (let i = 0; i < sp.sparks.count; i++) {
      const ang = rand() * Math.PI * 2;
      const r = 0.3 + rand() * 0.6;
      const speed = sp.sparks.speedMin + rand() * (sp.sparks.speedMax - sp.sparks.speedMin);
      add.spawn({
        mode: 'velocity',
        cell: ['spark05', 'spark07'][(rand() * 2) | 0],
        x: ev.x + Math.cos(ang) * r,
        y: 0.05,
        z: ev.z + Math.sin(ang) * r,
        vx: Math.cos(ang) * 0.6,
        vy: speed,
        vz: Math.sin(ang) * 0.6,
        gravity: 5,
        drag: 1.2,
        stretch: sp.sparks.stretch,
        size: sp.sparks.size * (0.8 + rand() * 0.6),
        life: sp.sparks.lifeMin + rand() * (sp.sparks.lifeMax - sp.sparks.lifeMin),
        r: 1.7,
        g: 0.72,
        b: 0.2,
        alpha: 1,
      });
    }
    lights.flash(ev.x, 0.6, ev.z, sp.light.color, sp.light.intensity, sp.light.duration, sp.light.distance);
  }

  /** 工蜂撕咬：沿弧线排开的三段亮带 + 向前喷的火花 */
  function onClaw(ev) {
    const c = FX.enemy.claw;
    _cam.setFromMatrixPosition(camera.matrixWorld);
    const base = Math.atan2(ev.dirZ, ev.dirX);
    const spread = (c.arcDeg * Math.PI) / 180;
    for (let i = 0; i < c.segments; i++) {
      const k = c.segments > 1 ? i / (c.segments - 1) - 0.5 : 0;
      const ang = base + k * spread;
      const px = ev.x + Math.cos(ang) * c.radius;
      const pz = ev.z + Math.sin(ang) * c.radius;
      // 亮带沿弧线切线方向
      _dir.set(-Math.sin(ang), 0, Math.cos(ang));
      _side.subVectors(_cam, _p.set(px, c.height, pz)).cross(_dir);
      if (_side.lengthSq() < 1e-8) _side.set(0, 1, 0);
      _side.normalize();
      add.spawn({
        mode: 'fixed',
        rect: bandRect,
        x: px,
        y: c.height,
        z: pz,
        ax: _side.x,
        ay: _side.y,
        az: _side.z,
        bx: _dir.x,
        by: _dir.y,
        bz: _dir.z,
        size: c.width,
        len: c.len,
        life: c.life,
        r: c.color[0],
        g: c.color[1],
        b: c.color[2],
        alpha: 1,
      });
    }
    _dir.set(ev.dirX, 0.25, ev.dirZ).normalize();
    sparks(ev.x + ev.dirX * 0.8, c.height, ev.z + ev.dirZ * 0.8, c.sparks, _dir, 1.2);
  }

  /**
   * 正在亮着的预警线：entityId → 这条线占用的粒子槽位。
   * 预警线是「固定时长」的一次性粒子，逻辑层在敌人被眩晕 / 被击杀时不会再发任何事件来结束它，
   * 所以表现层要自己记着槽位，收到 ENEMY_STUN / DESTROY 时立刻收掉 ——
   * 否则被眩晕的炮手身上还挂着一条红激光，玩家会以为还要挨一枪。
   */
  /** 波次开始时排队等待亮起的出生点光圈（按延迟依次出现） */
  const pendingRings = [];
  /** 盾卫冲撞时尘土的生成累加器（按时间而不是按帧补，帧率低时数量不变） */
  let dustAcc = 0;
  const telegraphSlots = new Map();

  /** 立刻收掉某个敌人还在亮的预警线（被眩晕 / 被击杀时调用） */
  function cancelTelegraph(entityId) {
    const slots = telegraphSlots.get(entityId);
    if (!slots) return false;
    for (const i of slots) add.expire(i);
    telegraphSlots.delete(entityId);
    return true;
  }

  /**
   * 炮手预警线：红色激光 + 末端光点 + 炮口蓄能光斑。
   * 方向在亮起时锁定：终点取「亮起这一步的玩家位置」，之后玩家怎么走都不跟。
   * （逻辑层的事件里 toX.. 是这条线打到墙 / 地面为止的位置，方向与这里完全一致。）
   * @param {object} ev
   * @param {object} [state] 逻辑层状态快照（取玩家位置）
   */
  function onTelegraph(ev, state) {
    const t = FX.enemy.gunner.telegraph;
    const p = state && state.player;
    const toX = p ? p.x : ev.toX;
    const toY = p ? CONFIG.enemy.targetHeight : ev.toY;
    const toZ = p ? p.z : ev.toZ;
    const start = muzzleOf(ev, ev.fromX, ev.fromY, ev.fromZ, toX - ev.fromX, toZ - ev.fromZ);
    _dir.set(toX - start.x, toY - start.y, toZ - start.z);
    const length = _dir.length();
    if (length < 1e-3) return;
    _dir.multiplyScalar(1 / length);
    _cam.setFromMatrixPosition(camera.matrixWorld);
    _side.subVectors(_cam, start).cross(_dir);
    if (_side.lengthSq() < 1e-8) _side.set(0, 1, 0);
    _side.normalize();
    const mx = start.x + _dir.x * length * 0.5;
    const my = start.y + _dir.y * length * 0.5;
    const mz = start.z + _dir.z * length * 0.5;
    const life = ev.duration ?? 0.5;
    const slots = [];
    // 细而亮的主线
    slots.push(
      add.spawn({
        mode: 'fixed',
        rect: bandRect,
        x: mx,
        y: my,
        z: mz,
        ax: _side.x,
        ay: _side.y,
        az: _side.z,
        bx: _dir.x,
        by: _dir.y,
        bz: _dir.z,
        size: t.width,
        len: length * 0.5,
        life,
        r: t.color[0],
        g: t.color[1],
        b: t.color[2],
        alpha: 1,
        fadeOutStart: 0.88,
      }),
    );
    // 外面一圈宽而淡的光晕
    slots.push(
      add.spawn({
        mode: 'fixed',
        rect: bandRect,
        x: mx,
        y: my,
        z: mz,
        ax: _side.x,
        ay: _side.y,
        az: _side.z,
        bx: _dir.x,
        by: _dir.y,
        bz: _dir.z,
        size: t.width * 3.5,
        len: length * 0.5,
        life,
        r: t.color[0] * 0.18,
        g: t.color[1] * 0.18,
        b: t.color[2] * 0.18,
        alpha: 0.5,
        fadeOutStart: 0.88,
      }),
    );
    // 末端光点
    slots.push(
      add.spawn({
        cell: 'star',
        x: toX,
        y: toY,
        z: toZ,
        size: t.dotSize,
        sizeEnd: t.dotSize * 1.3,
        life,
        r: t.dotColor[0],
        g: t.dotColor[1],
        b: t.dotColor[2],
        alpha: 1,
        fadeOutStart: 0.88,
      }),
    );
    // 炮口蓄能
    slots.push(
      add.spawn({
        cell: 'glow',
        x: start.x,
        y: start.y,
        z: start.z,
        size: t.chargeSize * 0.5,
        sizeEnd: t.chargeSize,
        life,
        r: t.chargeColor[0],
        g: t.chargeColor[1],
        b: t.chargeColor[2],
        alpha: 1,
        fadeOutStart: 0.9,
      }),
    );
    // 同一个敌人重新亮线：先把上一条收掉，免得两条线叠在一起
    if (ev.entityId) {
      cancelTelegraph(ev.entityId);
      telegraphSlots.set(ev.entityId, slots);
    }
  }

  /** 炮手开火：炮口闪光 + 记录这一发从肩炮炮口到逻辑轨迹的偏移 */
  function onFire(ev) {
    const g = FX.enemy.gunner;
    const m = muzzleOf(ev, ev.x, ev.y, ev.z, ev.dirX, ev.dirZ);
    add.spawn({
      cell: ['muzzle01', 'muzzle04', 'muzzle05'][(rand() * 3) | 0],
      x: m.x,
      y: m.y,
      z: m.z,
      size: g.muzzle.size,
      sizeEnd: g.muzzle.size * 1.4,
      life: g.muzzle.life,
      r: g.muzzle.color[0],
      g: g.muzzle.color[1],
      b: g.muzzle.color[2],
      alpha: 1,
      rot: rand() * 6.28,
    });
    add.spawn({
      cell: 'star',
      x: m.x,
      y: m.y,
      z: m.z,
      size: g.muzzle.size * 0.7,
      life: g.muzzle.life * 0.8,
      r: 3.0,
      g: 2.2,
      b: 1.4,
      alpha: 1,
    });
    _dir.set(ev.dirX, ev.dirY, ev.dirZ).normalize();
    sparks(m.x, m.y, m.z, g.muzzle.sparks, _dir, 1.6);
    lights.flash(m.x, m.y, m.z, g.light.color, g.light.intensity, g.light.duration, g.light.distance);

    // 能量弹的视觉偏移：从肩炮炮口渐变到逻辑轨迹
    if (ev.boltId !== undefined) {
      boltSlots.set(ev.boltId, { age: 0, ox: m.x - ev.x, oy: m.y - ev.y, oz: m.z - ev.z });
    }
  }

  /** 能量弹撞墙 / 命中玩家：火花、闪光、弹痕 */
  function onBoltHit(ev) {
    const h = FX.enemy.bolt.hit;
    const p = ev.point;
    const n = _b.set(ev.normal.x, ev.normal.y, ev.normal.z).normalize();
    sparks(p.x + n.x * 0.03, p.y + n.y * 0.03, p.z + n.z * 0.03, h.sparks, n, 1.3);
    add.spawn({
      cell: 'star',
      x: p.x + n.x * 0.05,
      y: p.y + n.y * 0.05,
      z: p.z + n.z * 0.05,
      size: h.flash.size,
      sizeEnd: h.flash.size * 1.5,
      life: h.flash.life,
      r: h.flash.color[0],
      g: h.flash.color[1],
      b: h.flash.color[2],
      alpha: 1,
    });
    // 弹痕：贴在命中表面上（法线朝向）
    if (Math.abs(n.y) > 0.7) {
      scorch(p.x, p.z, { size: h.decal.size, color: h.decal.color, alpha: h.decal.alpha, life: h.decal.life });
    } else {
      // 竖直表面：贴花的两根轴取「水平切向」与「竖直方向」
      _side.set(n.z, 0, -n.x);
      if (_side.lengthSq() < 1e-6) _side.set(1, 0, 0);
      _side.normalize();
      decal.spawn({
        mode: 'fixed',
        cell: 'scorch',
        x: p.x + n.x * 0.012,
        y: p.y + n.y * 0.012,
        z: p.z + n.z * 0.012,
        ax: _side.x,
        ay: _side.y,
        az: _side.z,
        bx: 0,
        by: 1,
        bz: 0,
        size: h.decal.size,
        len: h.decal.size,
        life: h.decal.life,
        r: h.decal.color[0],
        g: h.decal.color[1],
        b: h.decal.color[2],
        alpha: h.decal.alpha,
        fadeOutStart: 0.8,
      });
    }
    lights.flash(p.x + n.x * 0.3, p.y + n.y * 0.3, p.z + n.z * 0.3, h.light.color, h.light.intensity, h.light.duration, h.light.distance);
    boltSlots.delete(ev.boltId);
  }

  /** 能量弹飞满寿命：一小团散开的余光 */
  function onBoltExpire(ev) {
    const e = FX.enemy.bolt.expire;
    add.spawn({
      cell: 'glow',
      x: ev.x,
      y: ev.y,
      z: ev.z,
      size: e.size,
      sizeEnd: e.size * 1.8,
      life: e.life,
      r: e.color[0],
      g: e.color[1],
      b: e.color[2],
      alpha: 0.9,
    });
    sparks(ev.x, ev.y, ev.z, { ...e, count: e.sparks, speedMin: 1, speedMax: 4, lifeMin: 0.15, lifeMax: 0.35, size: 0.014, stretch: 0.02 }, UP, 0.2);
    boltSlots.delete(ev.boltId);
  }

  /** 滚雷爆炸 */
  function onExplosion(ev) {
    const ex = FX.enemy.explosion;
    const { x, y, z } = ev;
    _cam.setFromMatrixPosition(camera.matrixWorld);

    // 白色闪光核心 + 一次镜头光斑
    add.spawn({
      cell: 'star',
      x,
      y,
      z,
      size: ex.core.size,
      sizeEnd: ex.core.sizeEnd,
      life: ex.core.life,
      r: ex.core.color[0],
      g: ex.core.color[1],
      b: ex.core.color[2],
      alpha: 1,
    });
    add.spawn({
      cell: 'flare',
      x,
      y,
      z,
      size: ex.flare.size,
      sizeEnd: ex.flare.size * 1.4,
      life: ex.flare.life,
      r: ex.flare.color[0],
      g: ex.flare.color[1],
      b: ex.flare.color[2],
      alpha: 1,
    });

    // 多层火球：里层小而白热，外层大而橙
    const fb = ex.fireball;
    for (let layer = 0; layer < fb.layers; layer++) {
      const k = fb.layers > 1 ? layer / (fb.layers - 1) : 0;
      for (let i = 0; i < fb.perLayer; i++) {
        randomDir(rand, _a, UP, 0.35);
        const off = 0.25 + layer * 0.5;
        const size = fb.sizeMin + (fb.sizeMax - fb.sizeMin) * k * (0.75 + rand() * 0.5);
        add.spawn({
          cell: 'fire',
          x: x + _a.x * off,
          y: Math.max(0.25, y + _a.y * off * 0.7),
          z: z + _a.z * off,
          vx: _a.x * (1.5 + layer),
          vy: Math.abs(_a.y) * (1.2 + layer) + 0.6,
          vz: _a.z * (1.5 + layer),
          drag: 2.4,
          size,
          sizeEnd: size * fb.sizeEndFactor,
          life: fb.lifeMin + rand() * (fb.lifeMax - fb.lifeMin) + layer * 0.08,
          r: fb.colorHot[0] + (fb.color[0] - fb.colorHot[0]) * k,
          g: fb.colorHot[1] + (fb.color[1] - fb.colorHot[1]) * k,
          b: fb.colorHot[2] + (fb.color[2] - fb.colorHot[2]) * k,
          alpha: 0.85,
          rot: rand() * 6.28,
          rotSpeed: (rand() * 2 - 1) * 2.2,
          fadeOutPow: 1.5,
        });
      }
    }

    // 向外扩散的冲击环（贴地）
    rings.spawn(x, z, ex.ring);

    // 火花、碎屑、上升的烟、地面焦痕
    sparks(x, y, z, ex.sparks, UP, 0.45);
    debris(x, y, z, ex.debris, ex.debris.count);
    smoke(x, y + 0.2, z, ex.smoke, 0.7);
    scorch(x, z, ex.scorch);

    // 照亮周围的瞬时点光
    lights.flash(x, y + 0.6, z, ex.light.color, ex.light.intensity, ex.light.duration, ex.light.distance);

    // 按距离衰减的震屏
    shakeAt(x, z, ex.shakeDistance, ex.shakeMax);
  }

  // ═════════════ 步骤 6：盾卫、波次出生点、爆裂弹头 ═════════════

  /** 子弹 / 轨道炮被能量盾挡下：蓝白火花 + 一个小闪光（盾面涟漪由 enemyViews 负责） */
  function onShieldBlock(ev) {
    const cfg = FX.enemy.guard.block;
    const p = ev.point;
    _dir.set(ev.normal.x, ev.normal.y, ev.normal.z).normalize();
    sparks(p.x, p.y, p.z, cfg.sparks, _dir, 1.2);
    add.spawn({
      cell: 'star',
      x: p.x + _dir.x * 0.05,
      y: p.y + _dir.y * 0.05,
      z: p.z + _dir.z * 0.05,
      size: cfg.flash.size,
      sizeEnd: cfg.flash.size * 1.5,
      life: cfg.flash.life,
      r: cfg.flash.color[0],
      g: cfg.flash.color[1],
      b: cfg.flash.color[2],
      alpha: 1,
    });
  }

  /** 盾卫开始蓄力：脚下一圈红环（预警带与身体发红由 enemyViews 负责） */
  function onGuardWindup(ev) {
    rings.spawn(ev.x, ev.z, FX.enemy.guard.windup.ring);
  }

  /** 盾卫冲出去：脚下喷一串火花和尘土 */
  function onGuardCharge(ev) {
    const c = FX.enemy.guard.charge.start;
    sparks(ev.x, 0.15, ev.z, c.sparks, UP, 0.4);
    smoke(ev.x, 0.2, ev.z, c.dust, 0.5);
  }

  /** 盾卫撞墙：烟尘 + 碎屑 + 焦痕 + 强震屏 */
  function onGuardWallHit(ev) {
    const w = FX.enemy.guard.wallHit;
    // 撞击点在盾卫身前一个身位
    const x = ev.x + ev.dirX * 1.0;
    const z = ev.z + ev.dirZ * 1.0;
    const y = 1.0;
    // 火花朝来的方向反弹
    _dir.set(-ev.dirX, 0, -ev.dirZ);
    sparks(x, y, z, w.sparks, _dir, 0.9);
    debris(x, y, z, w.debris, w.debris.count);
    smoke(x, 0.5, z, w.smoke, 0.8);
    scorch(x, z, w.scorch);
    lights.flash(x, y + 0.5, z, w.light.color, w.light.intensity, w.light.duration, w.light.distance);
    shakeAt(x, z, w.shakeDistance, w.shakeMax);
  }

  /** 盾卫撞到玩家：一串火花，撞实了再震一下屏 */
  function onGuardPlayerHit(ev, state) {
    const c = FX.enemy.guard.playerHit;
    const p = state && state.player;
    const x = p ? p.x : ev.x;
    const z = p ? p.z : ev.z;
    _dir.set(-ev.dirX, 0, -ev.dirZ);
    sparks(x, 1.0, z, c.sparks, _dir, 0.6);
    if (!ev.blocked) shakeAt(x, z, c.shakeDistance, c.shakeMax);
  }

  /** 爆裂弹头（升级）击杀后的小爆炸 */
  function onWarheadBlast(ev) {
    const w = FX.enemy.warhead;
    const { x, y, z } = ev;
    add.spawn({
      cell: 'star',
      x,
      y,
      z,
      size: w.core.size,
      sizeEnd: w.core.sizeEnd,
      life: w.core.life,
      r: w.core.color[0],
      g: w.core.color[1],
      b: w.core.color[2],
      alpha: 1,
    });
    const fb = w.fireball;
    for (let layer = 0; layer < fb.layers; layer++) {
      const k = fb.layers > 1 ? layer / (fb.layers - 1) : 0;
      for (let i = 0; i < fb.perLayer; i++) {
        randomDir(rand, _a, UP, 0.35);
        const off = 0.15 + layer * 0.3;
        const size = fb.sizeMin + (fb.sizeMax - fb.sizeMin) * k * (0.75 + rand() * 0.5);
        add.spawn({
          cell: 'fire',
          x: x + _a.x * off,
          y: Math.max(0.2, y + _a.y * off * 0.7),
          z: z + _a.z * off,
          vx: _a.x * (1.2 + layer),
          vy: Math.abs(_a.y) * (1.0 + layer) + 0.5,
          vz: _a.z * (1.2 + layer),
          drag: 2.4,
          size,
          sizeEnd: size * fb.sizeEndFactor,
          life: fb.lifeMin + rand() * (fb.lifeMax - fb.lifeMin) + layer * 0.06,
          r: fb.colorHot[0] + (fb.color[0] - fb.colorHot[0]) * k,
          g: fb.colorHot[1] + (fb.color[1] - fb.colorHot[1]) * k,
          b: fb.colorHot[2] + (fb.color[2] - fb.colorHot[2]) * k,
          alpha: 0.85,
          rot: rand() * 6.28,
          rotSpeed: (rand() * 2 - 1) * 2,
          fadeOutPow: 1.5,
        });
      }
    }
    rings.spawn(x, z, w.ring);
    sparks(x, y, z, w.sparks, UP, 0.45);
    smoke(x, y + 0.2, z, w.smoke, 0.4);
    scorch(x, z, w.scorch);
    lights.flash(x, y + 0.4, z, w.light.color, w.light.intensity, w.light.duration, w.light.distance);
    shakeAt(x, z, w.shakeDistance, w.shakeMax);
  }

  /** 波次开始：这一波的出生点排进队列，依次亮起橙色光圈 */
  function onWaveStart(ev) {
    const cfg = FX.enemy.wavePoint;
    const points = ev.points || [];
    for (let i = 0; i < points.length; i++) {
      pendingRings.push({ x: points[i].x, z: points[i].z, delay: i * cfg.stagger });
    }
  }

  /** 盾卫冲撞中：脚下每帧补火花与尘土，叠起来就是一条拖尾 */
  function chargeTrail(state, lerp, dt) {
    const c = FX.enemy.guard.charge;
    const entities = state.entities || [];
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (e.kind !== 'guard' || e.dead || !e.ai || e.ai.state !== 'charge') continue;
      const gx = e.prevX + (e.x - e.prevX) * lerp;
      const gz = e.prevZ + (e.z - e.prevZ) * lerp;
      const fx = e.ai.aimDirX || 0;
      const fz = e.ai.aimDirZ || 0;
      // 右向量 = (-fz, fx)：两只脚一左一右
      for (let k = 0; k < c.sparks.count; k++) {
        const side = (k % 2 === 0 ? 1 : -1) * (0.35 + rand() * 0.6);
        const back = 0.5 + rand() * 0.7;
        add.spawn({
          mode: 'velocity',
          cell: ['spark05', 'spark07'][(rand() * 2) | 0],
          x: gx - fx * back - fz * side,
          y: 0.05 + rand() * 0.12,
          z: gz - fz * back + fx * side,
          vx: -fx * (2 + rand() * 4) + (rand() - 0.5) * 2.4,
          vy: 1.2 + rand() * 3.2,
          vz: -fz * (2 + rand() * 4) + (rand() - 0.5) * 2.4,
          gravity: 9,
          drag: 1.3,
          stretch: c.sparks.stretch,
          size: c.sparks.size * (0.8 + rand() * 0.6),
          life: c.sparks.lifeMin + rand() * (c.sparks.lifeMax - c.sparks.lifeMin),
          r: 1.7,
          g: 0.72,
          b: 0.18,
          alpha: 1,
          floorY: 0.01,
        });
      }
      dustAcc += dt * c.dustRate;
      while (dustAcc >= 1) {
        dustAcc -= 1;
        const side = (rand() - 0.5) * 1.6;
        alpha.spawn({
          cell: rand() < 0.5 ? 'smoke03' : 'smoke06',
          x: gx - fx * 0.9 - fz * side,
          y: 0.25,
          z: gz - fz * 0.9 + fx * side,
          vx: -fx * 1.6,
          vy: 0.7,
          vz: -fz * 1.6,
          drag: 1.5,
          size: c.dust.size * (0.8 + rand() * 0.5),
          sizeEnd: c.dust.sizeEnd * (0.8 + rand() * 0.5),
          life: c.dust.lifeMin + rand() * (c.dust.lifeMax - c.dust.lifeMin),
          r: 0.4,
          g: 0.38,
          b: 0.38,
          alpha: c.dust.alpha,
          fadeIn: 0.1,
          rot: rand() * 6.28,
          rotSpeed: (rand() * 2 - 1) * 0.9,
        });
      }
    }
  }

  /** 工蜂 / 炮手死亡（滚雷的死亡就是爆炸，由 EXPLOSION 事件负责） */
  function onDeath(ev, state) {
    const d = FX.enemy.death;
    const x = ev.x ?? ev.point.x;
    const z = ev.z ?? ev.point.z;
    const y = ev.kind === 'gunner' ? 1.1 : 0.45;
    add.spawn({
      cell: 'star',
      x,
      y,
      z,
      size: d.flash.size,
      sizeEnd: d.flash.size * 1.6,
      life: d.flash.life,
      r: d.flash.color[0],
      g: d.flash.color[1],
      b: d.flash.color[2],
      alpha: 1,
    });
    sparks(x, y, z, d.sparks, UP, 0.5);
    // 被霰弹轰死：碎块朝射击方向飞出去（方向 = 玩家 → 敌人），数量也多一些
    let push = null;
    if (ev.weaponId === 'slagShotgun' && state && state.player) {
      const dx = x - state.player.x;
      const dz = z - state.player.z;
      const len = Math.hypot(dx, dz);
      if (len > 1e-3) push = { x: dx / len, z: dz / len, speed: 8 };
    }
    debris(x, y, z, d.debris, push ? Math.round(d.debris.count * 1.8) : d.debris.count, push);
    smoke(x, y, z, d.smoke, 0.35);
    scorch(x, z, d.scorch);
    lights.flash(x, y + 0.4, z, d.light.color, d.light.intensity, d.light.duration, d.light.distance);
  }

  return {
    group,

    /**
     * 消费一批事件。
     * @param {Array<object>} events game.drainEvents() 的结果
     * @param {object} [state] 逻辑层状态快照
     */
    handleEvents(events, state) {
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        switch (ev.type) {
          case EVENT.ENEMY_SPAWN:
            onSpawn(ev);
            break;
          case EVENT.ENEMY_ATTACK:
            onClaw(ev);
            break;
          case EVENT.ENEMY_TELEGRAPH:
            onTelegraph(ev, state);
            break;
          case EVENT.ENEMY_STUN:
            // 被眩晕的炮手不会再开火：它身上那条固定时长的预警线必须马上灭掉
            cancelTelegraph(ev.entityId);
            break;
          case EVENT.ENEMY_FIRE:
            // 开火了说明这条预警线已经走完（正常路径），顺手清掉记录
            if (ev.entityId) telegraphSlots.delete(ev.entityId);
            onFire(ev);
            break;
          case EVENT.BOLT_HIT:
            onBoltHit(ev);
            break;
          case EVENT.BOLT_EXPIRE:
            onBoltExpire(ev);
            break;
          case EVENT.EXPLOSION:
            onExplosion(ev);
            break;
          case EVENT.DESTROY:
            // 滚雷的死亡演出就是爆炸本身
            if (ev.kind !== 'roller') onDeath(ev, state);
            // 死掉的炮手不该还挂着预警线
            cancelTelegraph(ev.entityId);
            break;
          case EVENT.SHIELD_BLOCK:
            onShieldBlock(ev);
            break;
          case EVENT.GUARD_WINDUP:
            onGuardWindup(ev);
            break;
          case EVENT.GUARD_CHARGE:
            onGuardCharge(ev);
            break;
          case EVENT.GUARD_WALL_HIT:
            onGuardWallHit(ev);
            break;
          case EVENT.GUARD_PLAYER_HIT:
            onGuardPlayerHit(ev, state);
            break;
          case EVENT.WARHEAD_BLAST:
            onWarheadBlast(ev);
            break;
          case EVENT.WAVE_START:
            onWaveStart(ev);
            break;
          default:
            break;
        }
      }
    },

    /**
     * @param {number} dt
     * @param {object} state 逻辑层状态快照
     * @param {number} lerp 两个逻辑步之间的插值系数
     */
    update(dt, state, lerp = 1) {
      // 波次开始时排队的出生点光圈：到点就亮
      for (let i = pendingRings.length - 1; i >= 0; i--) {
        const p = pendingRings[i];
        p.delay -= dt;
        if (p.delay <= 0) {
          rings.spawn(p.x, p.z, FX.enemy.wavePoint.ring);
          pendingRings.splice(i, 1);
        }
      }
      // 盾卫冲撞：脚下火花与尘土拖尾
      if (state) chargeTrail(state, lerp, dt);
      rings.update(dt);
      add.update(dt, camera);
      alpha.update(dt, camera);
      decal.update(dt, camera);
      lights.update(dt);
      shards.update(dt, surfaceAt);

      // ── 能量弹：实例化核心 + 拖尾 + 点光 ──
      const bolts = state.bolts || [];
      const cfg = FX.enemy.bolt;
      seenBolts.clear();
      let count = 0;
      /** 离相机最近的 3 发才给点光 */
      let lightIndex = 0;
      const sorted = bolts.length > BOLT_LIGHTS ? bolts.slice().sort(byDistanceToCamera) : bolts;
      for (let i = 0; i < sorted.length; i++) {
        const b = sorted[i];
        seenBolts.add(b.id);
        let slot = boltSlots.get(b.id);
        if (!slot) {
          slot = { age: 0, ox: 0, oy: 0, oz: 0 };
          boltSlots.set(b.id, slot);
        }
        slot.age += dt;
        const blend = Math.max(0, 1 - slot.age / cfg.blendTime);
        const px = b.prevX + (b.x - b.prevX) * lerp + slot.ox * blend;
        const py = b.prevY + (b.y - b.prevY) * lerp + slot.oy * blend;
        const pz = b.prevZ + (b.z - b.prevZ) * lerp + slot.oz * blend;

        if (count < BOLT_CAPACITY) {
          const pulse = 1 + Math.sin(slot.age * 42) * 0.12;
          _s.setScalar(cfg.core.radius * pulse);
          _q.identity();
          _m.compose(_p.set(px, py, pz), _q, _s);
          cores.setMatrixAt(count, _m);
          count += 1;
        }

        // 光晕 + 拖尾：每帧各补一个寿命极短的粒子，叠起来就是一条尾巴
        add.spawn({
          cell: 'glow',
          x: px,
          y: py,
          z: pz,
          size: cfg.halo.size,
          life: cfg.halo.life,
          r: cfg.halo.color[0],
          g: cfg.halo.color[1],
          b: cfg.halo.color[2],
          alpha: 0.85,
        });
        for (let k = 0; k < cfg.trail.count; k++) {
          add.spawn({
            mode: 'velocity',
            cell: 'spark05',
            x: px,
            y: py,
            z: pz,
            vx: -b.dx * b.speed * 0.25 + (rand() - 0.5) * 1.2,
            vy: -b.dy * b.speed * 0.25 + (rand() - 0.5) * 1.2,
            vz: -b.dz * b.speed * 0.25 + (rand() - 0.5) * 1.2,
            drag: 2,
            stretch: cfg.trail.stretch,
            size: cfg.trail.size,
            sizeEnd: cfg.trail.sizeEnd,
            life: cfg.trail.life * (0.7 + rand() * 0.6),
            r: cfg.trail.color[0],
            g: cfg.trail.color[1],
            b: cfg.trail.color[2],
            alpha: 0.9,
          });
        }

        if (lightIndex < BOLT_LIGHTS) {
          const light = boltLights[lightIndex++];
          light.position.set(px, py, pz);
          light.intensity = cfg.light.intensity;
        }
      }
      for (let i = lightIndex; i < BOLT_LIGHTS; i++) boltLights[i].intensity = 0;

      cores.count = count;
      cores.visible = count > 0;
      if (count > 0) cores.instanceMatrix.needsUpdate = true;

      // 已经不在逻辑层里的弹丸：丢掉槽位
      for (const id of boltSlots.keys()) {
        if (!seenBolts.has(id)) boltSlots.delete(id);
      }
    },

    /** 当前各对象池的占用情况（调试 / 截图报告用） */
    counts() {
      return {
        add: add.active,
        alpha: alpha.active,
        decal: decal.active,
        rings: rings.active,
        bolts: cores.count,
        shards: shards.active,
        lights: lights.slots.filter((s) => s.light.intensity > 0).length,
        boltLights: boltLights.filter((l) => l.intensity > 0).length,
      };
    },

    /** 立刻清空全部特效（重开时用） */
    clear() {
      add.clear();
      alpha.clear();
      decal.clear();
      rings.clear();
      shards.clear();
      lights.clear();
      boltSlots.clear();
      telegraphSlots.clear();
      pendingRings.length = 0;
      dustAcc = 0;
      cores.count = 0;
      cores.visible = false;
      for (const light of boltLights) light.intensity = 0;
    },

    dispose() {
      scene.remove(group);
      add.dispose();
      alpha.dispose();
      decal.dispose();
      rings.dispose();
      shards.dispose();
      coreGeometry.dispose();
      coreMaterial.dispose();
      shardGeometry.dispose();
      for (const light of boltLights) {
        scene.remove(light);
        light.dispose();
      }
    },
  };

  /** 按离相机的距离排序（近的排前面，好把点光分给最显眼的那几发） */
  function byDistanceToCamera(p, q) {
    const cx = camera.position.x;
    const cz = camera.position.z;
    const dp = (p.x - cx) * (p.x - cx) + (p.z - cz) * (p.z - cz);
    const dq = (q.x - cx) * (q.x - cx) + (q.z - cz) * (q.z - cz);
    return dp - dq;
  }
}
