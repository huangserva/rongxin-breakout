/**
 * 战斗特效总装：把逻辑层事件翻译成粒子、光、碎块。
 *
 * 这里只读事件与状态，不改任何规则数据；每一种特效的参数都在 fxConfig.js。
 * 所有东西都来自对象池：三个粒子系统（加色 / 半透明 / 贴花）、一个点光池、
 * 四个碎块系统（弹壳、橙色碎屑、两种靶机碎片）。开火再频繁，也不会新建任何
 * 几何体、材质、贴图或 DOM 节点。
 */

import * as THREE from 'three';
import { CONFIG } from '../../sim/config.js';
import { EVENT } from '../../sim/events.js';
import { isEnemyKind } from '../../sim/enemies.js';
import { WEAPONS } from '../../sim/weapons.js';
import { FX } from './fxConfig.js';
import { createParticleSystem } from './particles.js';
import { createLightPool } from './lightPool.js';
import { createChunkSystem } from './chunks.js';
import { extractModel } from '../assets/extract.js';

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

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _n = new THREE.Vector3();
const _side = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _view = new THREE.Vector3();
const _fireA = new THREE.Vector3();
const _fireB = new THREE.Vector3();

/** 在单位球面上随机取一个方向（可指定「以 n 为中心」的半球倾向） */
function randomDir(rand, out, around, bias = 0) {
  const u = rand() * 2 - 1;
  const phi = rand() * Math.PI * 2;
  const s = Math.sqrt(Math.max(0, 1 - u * u));
  out.set(s * Math.cos(phi), u, s * Math.sin(phi));
  if (around && bias !== 0) out.addScaledVector(around, bias).normalize();
  return out;
}

/** 垂直于 dir、且尽量面向相机的侧向量 */
function sideVector(dir, center, cameraPos, out) {
  out.subVectors(cameraPos, center);
  out.cross(dir);
  const len = out.length();
  if (len > 1e-5) out.multiplyScalar(1 / len);
  else out.set(1, 0, 0);
  return out;
}

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {THREE.Camera} options.camera
 * @param {object} options.atlas 特效图集
 * @param {object} options.targetModels 靶机碎片模型（loadAssets 返回的 targets）
 * @param {object} options.materials 材质库
 * @param {object} options.level 关卡静态数据（弹壳落地高度用）
 * @param {object} options.cameraKick 镜头后坐
 * @param {object|null} options.afterimages 残影（主角模型加载失败时为 null）
 * @param {object} options.anchors 持枪视图每帧更新的挂点（枪口、抛壳口、枪的三根轴）
 */
export function createCombatFx({
  scene,
  camera,
  atlas,
  targetModels,
  materials,
  level,
  cameraKick,
  afterimages,
  anchors,
}) {
  const rand = makeRand(0x3f2a91c7);
  const group = new THREE.Group();
  group.name = 'combatFx';
  scene.add(group);

  // ── 粒子系统 ──
  const add = createParticleSystem({ capacity: 640, atlas, blending: 'add', renderOrder: 9, name: 'fxAdd' });
  const alpha = createParticleSystem({ capacity: 160, atlas, blending: 'alpha', renderOrder: 8, name: 'fxAlpha' });
  // 弹痕贴花：一颗弹痕占两个槽位（外圈灼痕 + 中心崩口），所以容量是弹痕上限的两倍
  const decal = createParticleSystem({
    capacity: FX.impact.decal.capacity * 2,
    atlas,
    blending: 'alpha',
    polygonOffset: true,
    renderOrder: 3,
    name: 'fxDecal',
  });
  group.add(decal.mesh, alpha.mesh, add.mesh);

  /**
   * 弹道用的贴图块：star 贴图中心那条横带（实测亮区是格子中心半径约 51 像素的圆）。
   * 横向取圆的整宽，保留两侧的柔光衰减；纵向只取中间 22 像素，
   * 这样贴图沿弹道方向几乎不变暗，「头亮尾淡」完全由 head / tail 渐变决定。
   */
  const tracerRect = atlas.subRect('star', 0.4, 0.6, 0.4775, 0.5205);
  /** 弹痕中心崩口用的贴图块：scorch 贴图只取中心那一小块（外圈的放射光芒不要） */
  const chipRect = atlas.subRect('scorch', 0.34, 0.66, 0.34, 0.66);

  // ── 点光池 ──
  // 3 盏：枪口闪光、命中光斑、爆炸照明（敌人特效也共用这一池）。
  // 池里都在忙时顶掉当前最暗的那盏。盏数是固定的 —— 灯的数量一变，全部材质都要重编译；
  // 而每多一盏点光，画面里每个像素都要多算一次 BRDF（1080p 下实测约 0.7 毫秒一盏）。
  const lights = createLightPool({ scene, count: 3 });

  // ── 碎块系统 ──
  const casingGeometry = new THREE.CylinderGeometry(0.0075, 0.0075, 0.038, 8);
  const casingMaterial = materials.flat('fx.casing', { color: 0xc79a45, metalness: 0.9, roughness: 0.32 });
  const casings = createChunkSystem({
    geometry: casingGeometry,
    material: casingMaterial,
    capacity: FX.casing.capacity,
    name: 'fxCasings',
  });

  const debrisGeometry = new THREE.BoxGeometry(0.045, 0.02, 0.03);
  const debrisMaterial = materials.flat('fx.debris', {
    color: 0xd9541e,
    emissive: 0xff5a1a,
    emissiveIntensity: 0.9,
    metalness: 0.3,
    roughness: 0.55,
  });
  const debris = createChunkSystem({
    geometry: debrisGeometry,
    material: debrisMaterial,
    capacity: 48,
    name: 'fxDebris',
  });

  const fragmentSystems = [];
  for (const [key, capacity] of [
    ['fragmentA', 10],
    ['fragmentB', 10],
  ]) {
    const model = extractModel(targetModels && targetModels[key]);
    if (!model) continue;
    const part = model.parts[0];
    const material = materials.adopt(part.source, { metalness: 0.35, roughness: 0.55 });
    const system = createChunkSystem({
      geometry: part.geometry,
      material,
      capacity,
      name: `fxFragments:${key}`,
    });
    // 碎片模型自带原点偏移：按包围盒中心摆正，旋转起来才绕着自己转
    const center = model.bbox.getCenter(new THREE.Vector3());
    part.geometry.translate(-center.x, -center.y, -center.z);
    part.geometry.computeBoundingSphere();
    fragmentSystems.push({ system, radius: model.bbox.getSize(new THREE.Vector3()).length() * 0.3 });
  }
  group.add(casings.mesh, debris.mesh);
  for (const f of fragmentSystems) group.add(f.system.mesh);

  /** 弹痕贴花的循环游标：满了就覆盖最老的 */
  let decalCursor = 0;
  /** 残影生成计时 */
  let ghostTimer = 0;
  /** 最近一发的弹道方向：紧随其后的 HIT 事件用它算火花的反射方向 */
  const lastShotDir = { x: 0, y: 0, z: -1 };

  // ── 支撑面高度：弹壳、碎屑落在掩体顶面或地面上 ──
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

  // ═══════════════ 各种事件 → 特效 ═══════════════

  function onFire(ev) {
    // 每把枪的枪口参数：霰弹 / 轨道炮各有一份（火焰大一倍、颜色不同），步枪沿用原来的
    const weaponId = ev.weaponId || 'pulseRifle';
    const m =
      weaponId === 'slagShotgun' ? FX.shotgun.muzzle : weaponId === 'railCannon' ? FX.rail.muzzle : FX.muzzle;
    lastShotDir.x = ev.dir.x;
    lastShotDir.y = ev.dir.y;
    lastShotDir.z = ev.dir.z;
    const gunF = anchors.forward;
    const gunR = anchors.right;
    const gunU = anchors.up;
    const start = anchors.muzzleValid ? anchors.muzzle : _a.set(ev.muzzle.x, ev.muzzle.y, ev.muzzle.z);
    _cam.setFromMatrixPosition(camera.matrixWorld);

    // 1. 枪口火焰：一张面向相机、沿「屏幕上枪口方向」喷出的加色火焰（0.05 秒）
    //
    // 面片的两根轴不能直接取「侧向量 × 枪口方向」：越肩视角下枪口几乎正对相机
    // （视线与枪口方向夹角只有 7° 左右），沿枪口方向的那根轴会被透视压到只剩一成，
    // 0.6 米长的火焰在屏幕上就是一个 30 像素的圆点，读不出火焰形状。
    // 所以长度轴取「枪口方向在屏幕上的投影方向」（归一化后长度不再打折），
    // 宽度轴取垂直于它的横向 —— 火焰贴图在屏幕上永远是完整的一张，尖端指向准星。
    const k = 1 + (rand() * 2 - 1) * m.jitter;
    _view.subVectors(start, _cam).normalize();
    _fireB.copy(gunF).addScaledVector(_view, -gunF.dot(_view));
    if (_fireB.lengthSq() < 1e-6) _fireB.copy(UP);
    _fireB.normalize();
    _fireA.crossVectors(_view, _fireB).normalize();
    const flip = rand() < 0.5 ? -1 : 1;
    const fireLen = m.length * k;
    add.spawn({
      mode: 'fixed',
      cell: ['muzzle01', 'muzzle04', 'muzzle05'][(rand() * 3) | 0],
      // 火焰中心沿长度轴前移：贴图底部（喷口）对准枪口，尖端朝前
      x: start.x + _fireB.x * fireLen * 0.55,
      y: start.y + _fireB.y * fireLen * 0.55,
      z: start.z + _fireB.z * fireLen * 0.55,
      ax: _fireA.x * flip,
      ay: _fireA.y * flip,
      az: _fireA.z * flip,
      bx: _fireB.x * fireLen,
      by: _fireB.y * fireLen,
      bz: _fireB.z * fireLen,
      size: m.width * k,
      sizeEnd: m.width * k * 1.3,
      life: m.life,
      r: m.color[0],
      g: m.color[1],
      b: m.color[2],
      alpha: 1,
      tail: 0.15,
      head: 1,
    });
    // 中心亮斑
    add.spawn({
      cell: 'star',
      x: start.x + gunF.x * 0.04,
      y: start.y + gunF.y * 0.04,
      z: start.z + gunF.z * 0.04,
      size: m.core.size * k,
      sizeEnd: m.core.size * k * 1.4,
      life: m.life,
      r: m.core.color[0],
      g: m.core.color[1],
      b: m.core.color[2],
      alpha: 1,
    });

    // 2. 瞬时点光：照亮主角和附近的地面墙面（0.06 秒）
    // 放在枪口**正上方**半米，而不是枪口前方：越肩视角下枪口前方就是镜头要看的方向，
    // 放在前面会把枪口金属件近距离烤成一个纯白团，把火焰精灵整个盖掉。
    lights.flash(
      start.x,
      start.y + m.light.lift,
      start.z,
      m.light.color,
      m.light.intensity,
      m.light.duration,
      m.light.distance,
    );

    // 3. 少量向前喷出的火星
    // 起点放在枪口前方一点、亮度压低：开火那一帧火星还挤在枪口，
    // 亮度给高了会和火焰、中心亮斑叠成一片纯白，把火焰贴图的形状整个吞掉。
    for (let i = 0; i < m.sparks.count; i++) {
      randomDir(rand, _dir, gunF, 1 / m.sparks.spread);
      const speed = m.sparks.speedMin + rand() * (m.sparks.speedMax - m.sparks.speedMin);
      add.spawn({
        mode: 'velocity',
        cell: 'star',
        x: start.x + gunF.x * m.sparks.forward,
        y: start.y + gunF.y * m.sparks.forward,
        z: start.z + gunF.z * m.sparks.forward,
        vx: _dir.x * speed,
        vy: _dir.y * speed,
        vz: _dir.z * speed,
        gravity: 4,
        drag: 3,
        stretch: m.sparks.stretch,
        size: m.sparks.size,
        life: m.sparks.lifeMin + rand() * (m.sparks.lifeMax - m.sparks.lifeMin),
        r: m.sparks.color[0],
        g: m.sparks.color[1],
        b: m.sparks.color[2],
        alpha: 1,
      });
    }

    // 4. 弹道：步枪一发一条青色拖尾；霰弹 8 颗弹丸各一条短促的橙白色线；轨道炮是一条粗光束
    if (weaponId === 'railCannon') {
      spawnRailBeam(ev, start);
    } else {
      const t = weaponId === 'slagShotgun' ? FX.shotgun.tracer : FX.tracer;
      const pellets = ev.pellets && ev.pellets.length > 0 ? ev.pellets : [ev];
      const range = WEAPONS[weaponId] ? WEAPONS[weaponId].range : CONFIG.weapon.range;
      for (let i = 0; i < pellets.length; i++) {
        const pellet = pellets[i];
        const hit = pellet.hit;
        if (hit) _b.set(hit.point.x, hit.point.y, hit.point.z);
        else _b.set(ev.muzzle.x + pellet.dir.x * range, ev.muzzle.y + pellet.dir.y * range, ev.muzzle.z + pellet.dir.z * range);
        _dir.subVectors(_b, start);
        const length = _dir.length();
        if (length <= 0.05) continue;
        _dir.multiplyScalar(1 / length);
        _mid.copy(start).addScaledVector(_dir, length * 0.5);
        sideVector(_dir, _mid, _cam, _side);
        add.spawn({
          mode: 'fixed',
          // 取 star 贴图中心那条横带：宽度方向保留柔光衰减，长度方向亮度交给 head / tail 渐变
          rect: tracerRect,
          x: _mid.x,
          y: _mid.y,
          z: _mid.z,
          ax: _side.x,
          ay: _side.y,
          az: _side.z,
          bx: _dir.x * length * 0.5,
          by: _dir.y * length * 0.5,
          bz: _dir.z * length * 0.5,
          size: t.width,
          sizeEnd: t.width * t.widthEnd,
          life: t.life,
          r: t.color[0],
          g: t.color[1],
          b: t.color[2],
          alpha: 1,
          tail: t.tail,
          head: 1,
          fadeOutPow: 1.4,
        });
      }
    }

    // 5. 抛壳：从枪身右侧抛出，落地弹一下后 2 秒消失（霰弹壳更大；轨道炮是能量武器，不抛壳）
    if (anchors.ejectValid && weaponId !== 'railCannon') {
      const c = FX.casing;
      const e = anchors.eject;
      const sr = c.speedRight[0] + rand() * (c.speedRight[1] - c.speedRight[0]);
      const su = c.speedUp[0] + rand() * (c.speedUp[1] - c.speedUp[0]);
      const sb = c.speedBack[0] + rand() * (c.speedBack[1] - c.speedBack[0]);
      casings.spawn({
        x: e.x,
        y: e.y,
        z: e.z,
        vx: gunR.x * sr + gunU.x * su - gunF.x * sb,
        vy: gunR.y * sr + gunU.y * su - gunF.y * sb,
        vz: gunR.z * sr + gunU.z * su - gunF.z * sb,
        rotX: rand() * 6.28,
        rotY: rand() * 6.28,
        rotZ: rand() * 6.28,
        spinX: (rand() * 2 - 1) * 22,
        spinY: (rand() * 2 - 1) * 22,
        spinZ: (rand() * 2 - 1) * 22,
        scale: weaponId === 'slagShotgun' ? FX.shotgun.casingScale : 1,
        radius: 0.008,
        life: c.life + 0.5,
      });
    }

    // 6. 镜头后坐：霰弹明显大于步枪；轨道炮除了后推还有强震屏与 FOV 外扩后回弹
    if (cameraKick) {
      if (weaponId === 'slagShotgun') {
        cameraKick.kick(FX.shotgun.kick);
        cameraKick.shake(FX.shotgun.shake);
      } else if (weaponId === 'railCannon') {
        cameraKick.kick(FX.rail.kick);
        cameraKick.shake(FX.rail.shake);
        cameraKick.fovPunch(FX.rail.fov);
      } else {
        cameraKick.kick(1);
      }
    }
  }

  // ── 轨道炮：冲击环对象池（垂直于光束方向的一个扩张圆环）──
  const railRingGeometry = new THREE.RingGeometry(0.8, 1, 48);
  const railRings = [];
  for (let i = 0; i < FX.rail.beam.pool; i++) {
    const material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const mesh = new THREE.Mesh(railRingGeometry, material);
    mesh.name = `railRing${i}`;
    mesh.visible = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 7;
    group.add(mesh);
    railRings.push({ mesh, material, active: false, age: 0 });
  }
  let railRingCursor = 0;
  /** 蓄力光粒的生成余量 */
  let chargeAcc = 0;
  const _zAxis = new THREE.Vector3(0, 0, 1);
  const _ringPos = new THREE.Vector3();
  const _ringDir = new THREE.Vector3();

  function spawnRailRing(origin, dir) {
    const cfg = FX.rail.ring;
    const slot = railRings[railRingCursor];
    railRingCursor = (railRingCursor + 1) % railRings.length;
    slot.active = true;
    slot.age = 0;
    slot.mesh.position.copy(origin);
    // RingGeometry 的法线是 +Z：转到光束方向上，圆环就垂直于光束
    slot.mesh.quaternion.setFromUnitVectors(_zAxis, dir);
    slot.mesh.scale.setScalar(cfg.radiusFrom);
    slot.material.color.setRGB(cfg.color[0], cfg.color[1], cfg.color[2]);
    slot.material.opacity = 1;
    slot.mesh.visible = true;
  }

  function updateRailRings(dt) {
    const cfg = FX.rail.ring;
    for (const slot of railRings) {
      if (!slot.active) continue;
      slot.age += dt;
      const t = slot.age / cfg.life;
      if (t >= 1) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }
      const ease = 1 - (1 - t) * (1 - t);
      slot.mesh.scale.setScalar(cfg.radiusFrom + (cfg.radiusTo - cfg.radiusFrom) * ease);
      slot.material.opacity = (1 - t) * (1 - t);
    }
  }

  /**
   * 轨道炮发射：一条粗亮的青白光柱（核心白、外缘青，0.4 秒淡出）+ 冲击环 + 沿途残留的电弧与烟
   * + 命中墙面发红的灼痕 + 沿途每个被贯穿目标上的火花。
   */
  function spawnRailBeam(ev, start) {
    if (!ev.pierce) return;
    const cfg = FX.rail.beam;
    const end = ev.pierce.end;
    _dir.set(end.x - start.x, end.y - start.y, end.z - start.z);
    const total = _dir.length();
    if (total < cfg.startPad + cfg.endPad + 0.2) return;
    _dir.multiplyScalar(1 / total);
    const from = cfg.startPad;
    const span = total - cfg.endPad - from;
    _mid.copy(start).addScaledVector(_dir, from + span * 0.5);
    sideVector(_dir, _mid, _cam, _side);

    // 光束本体：面向相机的两条光带（外缘青、核心白）。越肩视角下光束几乎正对相机，
    // 圆柱体侧面在这种角度下会被压成一条线，所以用「侧向量 × 方向」的光带而不是圆柱。
    const layer = (halfWidth, color, alpha) =>
      add.spawn({
        mode: 'fixed',
        rect: tracerRect,
        x: _mid.x,
        y: _mid.y,
        z: _mid.z,
        ax: _side.x,
        ay: _side.y,
        az: _side.z,
        bx: _dir.x * span * 0.5,
        by: _dir.y * span * 0.5,
        bz: _dir.z * span * 0.5,
        size: halfWidth,
        sizeEnd: halfWidth * 0.4,
        life: cfg.life,
        r: color[0],
        g: color[1],
        b: color[2],
        alpha,
        tail: 0.8,
        head: 1,
        fadeOutPow: 1.6,
      });
    layer(cfg.glowRadius, cfg.glowColor, 1);
    layer(cfg.coreRadius, cfg.coreColor, 1);

    // 枪口处的白闪
    add.spawn({
      cell: 'flare',
      x: start.x + _dir.x * 0.1,
      y: start.y + _dir.y * 0.1,
      z: start.z + _dir.z * 0.1,
      size: 1.1,
      sizeEnd: 1.8,
      life: 0.14,
      r: 0.9,
      g: 1.5,
      b: 1.8,
      alpha: 1,
      fadeOutPow: 1.5,
    });

    // 冲击环：垂直于光束、套在枪口前方
    _ringPos.copy(start).addScaledVector(_dir, 0.45);
    _ringDir.copy(_dir);
    spawnRailRing(_ringPos, _ringDir);

    // 沿途残留的电弧与烟
    const tr = FX.rail.trail;
    const count = Math.min(40, Math.floor(span / tr.spacing));
    for (let i = 0; i < count; i++) {
      const d = from + (i + rand()) * tr.spacing;
      if (d > total - 0.3) break;
      const x = start.x + _dir.x * d;
      const y = start.y + _dir.y * d;
      const z = start.z + _dir.z * d;
      for (let k = 0; k < tr.arcCount; k++) {
        randomDir(rand, _a, null, 0);
        const speed = 0.5 + rand() * 1.6;
        add.spawn({
          mode: 'velocity',
          cell: 'star',
          x,
          y,
          z,
          vx: _a.x * speed,
          vy: _a.y * speed,
          vz: _a.z * speed,
          drag: 3,
          stretch: 0.06,
          size: 0.02,
          life: tr.lifeMin + rand() * (tr.lifeMax - tr.lifeMin),
          r: 0.7,
          g: 1.5,
          b: 2.0,
          alpha: 1,
          fadeOutPow: 1.5,
        });
      }
      if (i % 2 === 0) {
        alpha.spawn({
          cell: 'smoke03',
          x,
          y,
          z,
          vx: (rand() * 2 - 1) * 0.25,
          vy: 0.25 + rand() * 0.4,
          vz: (rand() * 2 - 1) * 0.25,
          drag: 1.4,
          size: 0.16,
          sizeEnd: 0.55,
          life: 0.7 + rand() * 0.5,
          r: 0.55,
          g: 0.62,
          b: 0.68,
          alpha: 0.2,
          fadeIn: 0.15,
          rot: rand() * 6.28,
          rotSpeed: (rand() * 2 - 1) * 1.2,
        });
      }
    }

    // 沿途被贯穿的目标：每个目标身上一簇青白色火花
    const hits = ev.pierce.hits || [];
    for (let i = 0; i < hits.length; i++) {
      const p = hits[i].point;
      add.spawn({
        cell: 'star',
        x: p.x,
        y: p.y,
        z: p.z,
        size: 0.55,
        sizeEnd: 0.9,
        life: 0.16,
        r: 0.9,
        g: 1.6,
        b: 1.9,
        alpha: 1,
      });
      for (let k = 0; k < 10; k++) {
        randomDir(rand, _a, null, 0);
        const speed = 3 + rand() * 7;
        add.spawn({
          mode: 'velocity',
          cell: 'spark05',
          x: p.x,
          y: p.y,
          z: p.z,
          vx: _a.x * speed,
          vy: _a.y * speed,
          vz: _a.z * speed,
          gravity: 9,
          drag: 1.6,
          stretch: 0.024,
          size: 0.02,
          life: 0.25 + rand() * 0.35,
          r: 0.8,
          g: 1.6,
          b: 2.0,
          alpha: 1,
          floorY: 0.01,
        });
      }
    }

    // 命中墙面 / 地面：白热核心 → 发红余烬 → 黑色焦痕
    if (ev.hit) {
      const p = ev.hit.point;
      const n = _n.set(ev.hit.normal.x, ev.hit.normal.y, ev.hit.normal.z).normalize();
      const sc = FX.rail.scorch;
      add.spawn({
        cell: 'star',
        x: p.x + n.x * 0.04,
        y: p.y + n.y * 0.04,
        z: p.z + n.z * 0.04,
        size: sc.hot.size,
        sizeEnd: sc.hot.size * 1.5,
        life: sc.hot.life,
        r: sc.hot.color[0],
        g: sc.hot.color[1],
        b: sc.hot.color[2],
        alpha: 1,
        fadeOutPow: 1.6,
      });
      add.spawn({
        cell: 'glow',
        x: p.x + n.x * 0.03,
        y: p.y + n.y * 0.03,
        z: p.z + n.z * 0.03,
        size: sc.ember.size,
        sizeEnd: sc.ember.size * 0.75,
        life: sc.ember.life,
        r: sc.ember.color[0],
        g: sc.ember.color[1],
        b: sc.ember.color[2],
        alpha: 0.9,
        fadeOutPow: 1.3,
      });
      lights.flash(p.x + n.x * 0.5, p.y + n.y * 0.5, p.z + n.z * 0.5, 0xff8a50, 34, 0.3, 9);

      // 焦痕贴花：沿法线对齐贴在表面上
      if (Math.abs(n.y) > 0.9) _a.set(1, 0, 0);
      else _a.copy(UP);
      _b.crossVectors(n, _a).normalize();
      _c.crossVectors(n, _b).normalize();
      const rot = rand() * Math.PI * 2;
      const cr = Math.cos(rot);
      const sr = Math.sin(rot);
      const ax = _b.x * cr + _c.x * sr;
      const ay = _b.y * cr + _c.y * sr;
      const az = _b.z * cr + _c.z * sr;
      const bx = _c.x * cr - _b.x * sr;
      const by = _c.y * cr - _b.y * sr;
      const bz = _c.z * cr - _b.z * sr;
      const offset = FX.impact.decal.offset;
      decal.spawnAt(decalCursor * 2, {
        mode: 'fixed',
        cell: 'smoke',
        life: sc.burn.life,
        fadeOutStart: 0.86,
        size: 1,
        sizeEnd: 1,
        x: p.x + n.x * offset,
        y: p.y + n.y * offset,
        z: p.z + n.z * offset,
        ax: ax * sc.size,
        ay: ay * sc.size,
        az: az * sc.size,
        bx: bx * sc.size,
        by: by * sc.size,
        bz: bz * sc.size,
        r: sc.burn.color[0],
        g: sc.burn.color[1],
        b: sc.burn.color[2],
        alpha: sc.burn.alpha,
      });
      decal.spawnAt(decalCursor * 2 + 1, {
        mode: 'fixed',
        rect: chipRect,
        life: sc.burn.life,
        fadeOutStart: 0.86,
        size: 1,
        sizeEnd: 1,
        x: p.x + n.x * (offset + 0.002),
        y: p.y + n.y * (offset + 0.002),
        z: p.z + n.z * (offset + 0.002),
        ax: ax * sc.size * 0.45,
        ay: ay * sc.size * 0.45,
        az: az * sc.size * 0.45,
        bx: bx * sc.size * 0.45,
        by: by * sc.size * 0.45,
        bz: bz * sc.size * 0.45,
        r: 0.09,
        g: 0.1,
        b: 0.12,
        alpha: 0.85,
      });
      decalCursor = (decalCursor + 1) % FX.impact.decal.capacity;

      // 沿法线溅出的橙色火花
      for (let k = 0; k < 16; k++) {
        randomDir(rand, _a, n, 1.4);
        const speed = 3 + rand() * 8;
        add.spawn({
          mode: 'velocity',
          cell: ['spark05', 'star'][(rand() * 2) | 0],
          x: p.x + n.x * 0.03,
          y: p.y + n.y * 0.03,
          z: p.z + n.z * 0.03,
          vx: _a.x * speed,
          vy: _a.y * speed,
          vz: _a.z * speed,
          gravity: 9,
          drag: 1.6,
          stretch: 0.024,
          size: 0.022,
          life: 0.25 + rand() * 0.45,
          r: 2.0,
          g: 1.2,
          b: 0.5,
          alpha: 1,
          floorY: 0.01,
        });
      }
    }
  }

  function onHitWorld(ev) {
    const im = FX.impact;
    const p = ev.point;
    const n = _n.set(ev.normal.x, ev.normal.y, ev.normal.z).normalize();
    _cam.setFromMatrixPosition(camera.matrixWorld);

    // 火花：沿法线反射方向喷射，带重力
    _c.set(lastShotDir.x, lastShotDir.y, lastShotDir.z);
    // 反射方向：入射方向关于法线对称
    _c.normalize();
    _dir.copy(_c).addScaledVector(n, -2 * _c.dot(n));
    if (_dir.dot(n) < 0.05) _dir.addScaledVector(n, 0.4).normalize();
    // 再把法线分量压到 4 成，让火花贴着墙面铺开成一片：
    // 完全沿反射方向弹回来时正好冲着相机，屏幕上看只是命中点上的一个小点。
    _dir.addScaledVector(n, -_dir.dot(n) * 0.6).normalize();
    for (let i = 0; i < im.sparks.count; i++) {
      randomDir(rand, _a, _dir, 1.2);
      const speed = im.sparks.speedMin + rand() * (im.sparks.speedMax - im.sparks.speedMin);
      add.spawn({
        mode: 'velocity',
        cell: ['spark05', 'star'][(rand() * 2) | 0],
        x: p.x + n.x * 0.02,
        y: p.y + n.y * 0.02,
        z: p.z + n.z * 0.02,
        vx: _a.x * speed,
        vy: _a.y * speed,
        vz: _a.z * speed,
        gravity: 9,
        drag: 1.6,
        stretch: im.sparks.stretch,
        size: im.sparks.size * (0.8 + rand() * 0.6),
        life: im.sparks.lifeMin + rand() * (im.sparks.lifeMax - im.sparks.lifeMin),
        r: 2.0,
        g: 1.35,
        b: 0.55,
        alpha: 1,
        floorY: 0.01,
      });
    }

    // 一小团烟：从命中点上方冒出并往上飘。
    // 烟是半透明粒子，渲染顺序在弹痕贴花之后 —— 如果直接从命中点冒出来，
    // 整团灰雾会正好罩在弹痕上，把黑环糊成一片灰，贴花等于看不见。
    for (let i = 0; i < im.smoke.count; i++) {
      randomDir(rand, _a, n, 1.2);
      alpha.spawn({
        cell: rand() < 0.5 ? 'smoke03' : 'smoke06',
        x: p.x + n.x * im.smoke.offset,
        y: p.y + n.y * im.smoke.offset + im.smoke.rise,
        z: p.z + n.z * im.smoke.offset,
        vx: _a.x * 0.5,
        vy: _a.y * 0.5 + im.smoke.riseSpeed,
        vz: _a.z * 0.5,
        drag: 2.2,
        size: im.smoke.size,
        sizeEnd: im.smoke.sizeEnd,
        life: im.smoke.lifeMin + rand() * (im.smoke.lifeMax - im.smoke.lifeMin),
        r: 0.5,
        g: 0.53,
        b: 0.57,
        alpha: im.smoke.alpha,
        fadeIn: im.smoke.fadeIn,
        rot: rand() * 6.28,
        rotSpeed: (rand() * 2 - 1) * 1.2,
      });
    }

    // 瞬时小光斑
    add.spawn({
      cell: 'star',
      x: p.x + n.x * 0.03,
      y: p.y + n.y * 0.03,
      z: p.z + n.z * 0.03,
      size: im.flash.size,
      sizeEnd: im.flash.size * 1.5,
      life: im.flash.life,
      r: im.flash.color[0],
      g: im.flash.color[1],
      b: im.flash.color[2],
      alpha: 1,
    });

    // 弹痕贴花：沿法线对齐贴在表面上，10 秒后淡出。
    // 两层：外圈深色灼痕 + 中心亮色崩口（数值见 fxConfig.js 的 impact.decal）。
    const d = im.decal;
    const size = d.sizeMin + rand() * (d.sizeMax - d.sizeMin);
    // 贴花平面内的两根轴：先取一条与法线不平行的参考方向
    if (Math.abs(n.y) > 0.9) _a.set(1, 0, 0);
    else _a.copy(UP);
    _b.crossVectors(n, _a).normalize();
    _c.crossVectors(n, _b).normalize();
    const rot = rand() * Math.PI * 2;
    const cr = Math.cos(rot);
    const sr = Math.sin(rot);
    const ax = _b.x * cr + _c.x * sr;
    const ay = _b.y * cr + _c.y * sr;
    const az = _b.z * cr + _c.z * sr;
    const bx = _c.x * cr - _b.x * sr;
    const by = _c.y * cr - _b.y * sr;
    const bz = _c.z * cr - _b.z * sr;
    const common = {
      mode: 'fixed',
      life: d.life,
      fadeOutStart: d.fadeStart,
      size: 1,
      sizeEnd: 1,
    };
    // 外圈灼痕用 smoke 贴图（柔和云团，铺满大半个格子）——
    // 早先用 flare_01（glow 格）时，它的亮区只占格子中心三成，实际可见的暗区比崩口还小，
    // 整圈黑环被崩口盖掉，贴花等于没画。
    decal.spawnAt(decalCursor * 2, {
      ...common,
      cell: 'smoke',
      x: p.x + n.x * d.offset,
      y: p.y + n.y * d.offset,
      z: p.z + n.z * d.offset,
      ax: ax * size,
      ay: ay * size,
      az: az * size,
      bx: bx * size,
      by: by * size,
      bz: bz * size,
      r: d.burn.color[0],
      g: d.burn.color[1],
      b: d.burn.color[2],
      alpha: d.burn.alpha,
    });
    const chip = size * d.chip.scale;
    decal.spawnAt(decalCursor * 2 + 1, {
      ...common,
      rect: chipRect,
      x: p.x + n.x * (d.offset + 0.002),
      y: p.y + n.y * (d.offset + 0.002),
      z: p.z + n.z * (d.offset + 0.002),
      ax: ax * chip,
      ay: ay * chip,
      az: az * chip,
      bx: bx * chip,
      by: by * chip,
      bz: bz * chip,
      r: d.chip.color[0],
      g: d.chip.color[1],
      b: d.chip.color[2],
      alpha: d.chip.alpha,
    });
    decalCursor = (decalCursor + 1) % d.capacity;

    // 余温：贴花中心一小点橙光，0.7 秒内熄灭
    add.spawn({
      cell: 'star',
      x: p.x + n.x * 0.012,
      y: p.y + n.y * 0.012,
      z: p.z + n.z * 0.012,
      size: im.ember.size,
      sizeEnd: im.ember.size * 0.5,
      life: im.ember.life,
      r: im.ember.color[0],
      g: im.ember.color[1],
      b: im.ember.color[2],
      alpha: 1,
      fadeOutPow: 2,
    });
  }

  function onHitEntity(ev) {
    // 被盾卫的能量盾挡下：蓝白火花与盾面涟漪由 enemyFx 的 SHIELD_BLOCK 负责，这里不重复画
    if (ev.blocked) return;
    const th = FX.targetHit;
    const p = ev.point;
    const n = _n.set(ev.normal.x, ev.normal.y, ev.normal.z).normalize();

    // 橙色碎屑火花
    for (let i = 0; i < th.sparks.count; i++) {
      randomDir(rand, _a, n, 1.3);
      const speed = th.sparks.speedMin + rand() * (th.sparks.speedMax - th.sparks.speedMin);
      add.spawn({
        mode: 'velocity',
        cell: ['spark05', 'star'][(rand() * 2) | 0],
        x: p.x + n.x * 0.02,
        y: p.y + n.y * 0.02,
        z: p.z + n.z * 0.02,
        vx: _a.x * speed,
        vy: _a.y * speed,
        vz: _a.z * speed,
        gravity: 9,
        drag: 1.4,
        stretch: th.sparks.stretch,
        size: th.sparks.size * (0.8 + rand() * 0.6),
        life: th.sparks.lifeMin + rand() * (th.sparks.lifeMax - th.sparks.lifeMin),
        r: 1.6,
        g: 0.62,
        b: 0.14,
        alpha: 1,
        floorY: 0.01,
      });
    }

    // 橙色碎屑块
    for (let i = 0; i < th.debris.count; i++) {
      randomDir(rand, _a, n, 1.1);
      const speed = th.debris.speedMin + rand() * (th.debris.speedMax - th.debris.speedMin);
      debris.spawn({
        x: p.x + n.x * 0.03,
        y: p.y + n.y * 0.03,
        z: p.z + n.z * 0.03,
        vx: _a.x * speed,
        vy: _a.y * speed + 1.2,
        vz: _a.z * speed,
        spinX: (rand() * 2 - 1) * 18,
        spinY: (rand() * 2 - 1) * 18,
        spinZ: (rand() * 2 - 1) * 18,
        scale: 0.6 + rand() * 0.7,
        radius: 0.012,
        life: th.debris.life,
      });
    }

    // 橙色光斑
    add.spawn({
      cell: 'star',
      x: p.x + n.x * 0.03,
      y: p.y + n.y * 0.03,
      z: p.z + n.z * 0.03,
      size: th.flash.size,
      sizeEnd: th.flash.size * 1.5,
      life: th.flash.life,
      r: th.flash.color[0],
      g: th.flash.color[1],
      b: th.flash.color[2],
      alpha: 1,
    });
  }

  function onDestroy(ev) {
    const x = ev.x ?? ev.point.x;
    const z = ev.z ?? ev.point.z;
    const y = 1.1;
    const ex = FX.explosion;
    _cam.setFromMatrixPosition(camera.matrixWorld);

    // 闪光
    add.spawn({
      cell: 'fire',
      x,
      y,
      z,
      size: ex.flash.size,
      sizeEnd: ex.flash.sizeEnd,
      life: ex.flash.life,
      r: ex.flash.color[0],
      g: ex.flash.color[1],
      b: ex.flash.color[2],
      alpha: 1,
      rot: rand() * 6.28,
      rotSpeed: (rand() * 2 - 1) * 2,
      fadeOutPow: 1.5,
    });
    add.spawn({
      cell: 'star',
      x,
      y,
      z,
      size: ex.core.size,
      sizeEnd: ex.core.size * 1.6,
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
      size: ex.core.size * 1.5,
      sizeEnd: ex.core.size * 2.2,
      life: ex.core.life * 1.4,
      r: ex.core.color[0],
      g: ex.core.color[1],
      b: ex.core.color[2],
      alpha: 0.9,
    });

    // 火花
    for (let i = 0; i < ex.sparks.count; i++) {
      randomDir(rand, _a, UP, 0.5);
      const speed = ex.sparks.speedMin + rand() * (ex.sparks.speedMax - ex.sparks.speedMin);
      add.spawn({
        mode: 'velocity',
        cell: ['spark05', 'star'][(rand() * 2) | 0],
        x,
        y,
        z,
        vx: _a.x * speed,
        vy: _a.y * speed,
        vz: _a.z * speed,
        gravity: 9,
        drag: 1.2,
        stretch: ex.sparks.stretch,
        size: ex.sparks.size * (0.8 + rand() * 0.7),
        life: ex.sparks.lifeMin + rand() * (ex.sparks.lifeMax - ex.sparks.lifeMin),
        r: 1.6,
        g: 0.8,
        b: 0.24,
        alpha: 1,
        floorY: 0.01,
      });
    }

    // 烟
    for (let i = 0; i < ex.smoke.count; i++) {
      randomDir(rand, _a, UP, 0.8);
      alpha.spawn({
        cell: rand() < 0.5 ? 'smoke03' : 'smoke06',
        x: x + _a.x * 0.25,
        y: y + _a.y * 0.25,
        z: z + _a.z * 0.25,
        vx: _a.x * 1.2,
        vy: _a.y * 1.2 + 0.6,
        vz: _a.z * 1.2,
        drag: 1.6,
        size: ex.smoke.size,
        sizeEnd: ex.smoke.sizeEnd,
        life: ex.smoke.lifeMin + rand() * (ex.smoke.lifeMax - ex.smoke.lifeMin),
        r: 0.42,
        g: 0.4,
        b: 0.4,
        alpha: ex.smoke.alpha,
        fadeIn: 0.08,
        rot: rand() * 6.28,
        rotSpeed: (rand() * 2 - 1) * 0.9,
      });
    }

    // 瞬时照明
    lights.flash(x, y + 0.2, z, ex.light.color, ex.light.intensity, ex.light.duration, ex.light.distance);

    // 碎片：两种靶机碎片模型混着往外飞
    const fr = ex.fragments;
    fragmentSystems.forEach((entry, index) => {
      const count = index === 0 ? fr.countA : fr.countB;
      for (let i = 0; i < count; i++) {
        randomDir(rand, _a, UP, 0.55);
        const speed = fr.speedMin + rand() * (fr.speedMax - fr.speedMin);
        entry.system.spawn({
          x: x + _a.x * 0.15,
          y: y + _a.y * 0.15,
          z: z + _a.z * 0.15,
          vx: _a.x * speed,
          vy: _a.y * speed + 1.5,
          vz: _a.z * speed,
          rotX: rand() * 6.28,
          rotY: rand() * 6.28,
          rotZ: rand() * 6.28,
          spinX: (rand() * 2 - 1) * 14,
          spinY: (rand() * 2 - 1) * 14,
          spinZ: (rand() * 2 - 1) * 14,
          scale: 1.6 + rand() * 0.9,
          radius: entry.radius,
          life: fr.lifeMin + rand() * (fr.lifeMax - fr.lifeMin),
        });
      }
    });

    // 离得近才震镜头
    if (cameraKick) {
      const dist = Math.hypot(_cam.x - x, _cam.z - z);
      if (dist < ex.shakeDistance) cameraKick.punch(0.8 * (1 - dist / ex.shakeDistance) + 0.15);
    }
  }

  function onDodge(ev, state) {
    const d = FX.dodge;
    const px = state.player.x;
    const pz = state.player.z;
    ghostTimer = 0;

    // 起步时脚下的一圈尘土
    for (let i = 0; i < d.dust.count; i++) {
      const ang = (i / d.dust.count) * Math.PI * 2 + rand() * 0.5;
      const speed = d.dust.speedMin + rand() * (d.dust.speedMax - d.dust.speedMin);
      alpha.spawn({
        cell: rand() < 0.5 ? 'smoke03' : 'smoke',
        x: px + Math.cos(ang) * 0.25,
        y: 0.08 + rand() * 0.1,
        z: pz + Math.sin(ang) * 0.25,
        vx: Math.cos(ang) * speed - ev.dirX * 1.2,
        vy: 0.3 + rand() * 0.5,
        vz: Math.sin(ang) * speed - ev.dirZ * 1.2,
        drag: 3.2,
        size: d.dust.size,
        sizeEnd: d.dust.sizeEnd,
        life: d.dust.lifeMin + rand() * (d.dust.lifeMax - d.dust.lifeMin),
        r: 0.5,
        g: 0.55,
        b: 0.6,
        alpha: d.dust.alpha,
        fadeIn: 0.1,
        rot: rand() * 6.28,
        rotSpeed: (rand() * 2 - 1) * 1.5,
      });
    }

    // 气流：几道被甩在身后的青色光丝
    for (let i = 0; i < d.streak.count; i++) {
      const side = rand() * 2 - 1;
      const up = 0.3 + rand() * 1.3;
      const speed = d.streak.speedMin + rand() * (d.streak.speedMax - d.streak.speedMin);
      add.spawn({
        mode: 'velocity',
        cell: 'star',
        x: px - ev.dirZ * side * 0.35,
        y: up,
        z: pz + ev.dirX * side * 0.35,
        vx: -ev.dirX * speed,
        vy: 0,
        vz: -ev.dirZ * speed,
        drag: 2,
        stretch: d.streak.stretch,
        size: d.streak.size,
        life: d.streak.life * (0.7 + rand() * 0.6),
        r: 0.35,
        g: 1.3,
        b: 1.5,
        alpha: 0.9,
      });
    }
  }

  return {
    group,
    lights,
    add,
    alpha,
    decal,
    casings,
    debris,

    /**
     * 消费一批事件。
     * @param {Array<object>} events game.drainEvents() 的结果
     * @param {object} state 逻辑层状态快照
     */
    handleEvents(events, state) {
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        switch (ev.type) {
          case EVENT.FIRE:
            onFire(ev);
            break;
          case EVENT.HIT:
            if (ev.surface === 'entity') onHitEntity(ev);
            else onHitWorld(ev);
            break;
          case EVENT.DESTROY:
            // 敌人的死亡演出由 enemyFx / enemyViews 负责（按种类各不相同），这里只管靶机
            if (!isEnemyKind(ev.kind)) onDestroy(ev);
            break;
          case EVENT.DODGE:
            onDodge(ev, state);
            break;
          default:
            break;
        }
      }
    },

    /**
     * @param {number} dt
     * @param {object} state
     */
    update(dt, state) {
      // 冲刺期间按固定间隔生成残影
      if (afterimages && state.dodge.active) {
        ghostTimer -= dt;
        if (ghostTimer <= 0) {
          afterimages.spawn();
          ghostTimer += FX.dodge.ghostInterval;
        }
      }

      // ── 轨道炮蓄力：光粒从四周向枪口汇聚（蓄满后更密）──
      const weapon = state.weapon;
      if (anchors.muzzleValid && weapon && weapon.charging && anchors.charge > 0) {
        const ch = FX.rail.charge;
        chargeAcc += dt * (weapon.chargeFull ? ch.fullRate : ch.rate);
        while (chargeAcc >= 1) {
          chargeAcc -= 1;
          randomDir(rand, _a, null, 0);
          const r = ch.radiusMin + rand() * (ch.radiusMax - ch.radiusMin);
          const speed = r / ch.life;
          add.spawn({
            mode: 'velocity',
            cell: 'star',
            x: anchors.muzzle.x + _a.x * r,
            y: anchors.muzzle.y + _a.y * r,
            z: anchors.muzzle.z + _a.z * r,
            vx: -_a.x * speed,
            vy: -_a.y * speed,
            vz: -_a.z * speed,
            stretch: ch.stretch,
            size: ch.size,
            life: ch.life,
            r: ch.color[0],
            g: ch.color[1],
            b: ch.color[2],
            alpha: 1,
            fadeOutPow: 0.6,
          });
        }
      } else {
        chargeAcc = 0;
      }

      updateRailRings(dt);
      add.update(dt, camera);
      alpha.update(dt, camera);
      decal.update(dt, camera);
      lights.update(dt);
      casings.update(dt, surfaceAt);
      debris.update(dt, surfaceAt);
      for (const f of fragmentSystems) f.system.update(dt, surfaceAt);
    },

    /** 当前各对象池的占用情况（调试 / 截图报告用） */
    counts() {
      return {
        add: add.active,
        alpha: alpha.active,
        decal: decal.active,
        casings: casings.active,
        debris: debris.active,
        fragments: fragmentSystems.reduce((s, f) => s + f.system.active, 0),
        lights: lights.slots.filter((s) => s.light.intensity > 0).length,
        railRings: railRings.filter((r) => r.active).length,
      };
    },

    /** 立刻清空全部特效（切场景 / 重置时用） */
    clear() {
      add.clear();
      alpha.clear();
      decal.clear();
      casings.clear();
      debris.clear();
      for (const f of fragmentSystems) f.system.clear();
      lights.clear();
      for (const slot of railRings) {
        slot.active = false;
        slot.mesh.visible = false;
      }
      chargeAcc = 0;
      ghostTimer = 0;
    },

    dispose() {
      scene.remove(group);
      add.dispose();
      alpha.dispose();
      decal.dispose();
      casings.dispose();
      debris.dispose();
      for (const f of fragmentSystems) f.system.dispose();
      casingGeometry.dispose();
      debrisGeometry.dispose();
      railRingGeometry.dispose();
      for (const slot of railRings) slot.material.dispose();
      lights.dispose();
    },
  };
}
