/**
 * 步骤 5 的新特效：战术技能「脉冲雷」、被眩晕敌人的电弧、三种掉落物。
 *
 * 和 combatFx.js 一样：只读逻辑层事件与状态，不改任何规则；数值都在 fxConfig.js 的
 * FX.grenade / FX.stun / FX.pickup 里；所有东西都来自对象池（粒子系统、环形 / 球形网格池、
 * 固定数量的点光），触发再频繁也不会新建几何体、材质或贴图。
 *
 * 三类效果的驱动方式：
 *   - 脉冲雷的模型与拖尾：每帧读 state.grenade.active（位置、是否已落地）；
 *   - 落点预览：每帧读 state.grenade.preview（逻辑层用与实际飞行相同的积分算出来的弧线点）；
 *   - 爆炸 / 落地：GRENADE_LAND、GRENADE_EXPLODE 事件；
 *   - 眩晕电弧：每帧读 state.entities[i].stunLeft > 0；
 *   - 掉落物：每帧读 state.pickups（悬浮、旋转、闪烁），PICKUP_COLLECT / PICKUP_DROP 事件做拾取与掉落演出。
 */

import * as THREE from 'three';
import { CONFIG } from '../../sim/config.js';
import { EVENT } from '../../sim/events.js';
import { FX } from './fxConfig.js';
import { createParticleSystem } from './particles.js';
import { extractModel } from '../assets/extract.js';

const UP = new THREE.Vector3(0, 1, 0);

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

/** 在单位球面上随机取一个方向 */
function randomDir(rand, out) {
  const u = rand() * 2 - 1;
  const phi = rand() * Math.PI * 2;
  const s = Math.sqrt(Math.max(0, 1 - u * u));
  return out.set(s * Math.cos(phi), u, s * Math.sin(phi));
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

/** 电磁球 / 冲击环用的菲涅尔加色着色器：边缘亮、中心透，像一层带电的壳 */
const SHELL_VERT = /* glsl */ `
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;
const SHELL_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uRim;
  uniform float uBase;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
    float a = pow(f, uRim) + uBase;
    gl_FragColor = vec4(uColor * uIntensity * a, 1.0);
  }
`;

/** 光柱着色器：自下而上淡出 */
const PILLAR_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const PILLAR_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  varying vec2 vUv;
  void main() {
    float a = pow(1.0 - vUv.y, 1.6);
    gl_FragColor = vec4(uColor * uIntensity * a, 1.0);
  }
`;

function additiveMaterial({ vertexShader, fragmentShader, uniforms, side = THREE.DoubleSide }) {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    fog: false,
  });
}

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {THREE.Camera} options.camera
 * @param {object} options.atlas 特效图集
 * @param {object} options.add combatFx 的加色粒子系统（与枪口火焰、弹道共用同一个池）
 * @param {object} options.alpha combatFx 的半透明粒子系统
 * @param {object} options.lights combatFx 的瞬时点光池
 * @param {object} options.cameraKick 镜头后坐 / 震屏
 * @param {object|null} options.models loadAssets 返回的 assets.weapons（用其中的 grenade）
 * @param {object} options.materials 材质库
 */
export function createArsenalFx({ scene, camera, atlas, add, alpha, lights, cameraKick, models, materials }) {
  const rand = makeRand(0x51ab77e1);
  const group = new THREE.Group();
  group.name = 'arsenalFx';
  scene.add(group);

  const ownedGeometries = [];
  const ownedMaterials = [];
  const _cam = new THREE.Vector3();
  const _a = new THREE.Vector3();
  const _b = new THREE.Vector3();
  const _c = new THREE.Vector3();
  const _dir = new THREE.Vector3();
  const _side = new THREE.Vector3();
  const _mid = new THREE.Vector3();
  /** 弹道 / 电弧 / 虚线用的贴图块：star 贴图中心那条横带 */
  const streakRect = atlas.subRect('star', 0.4, 0.6, 0.4775, 0.5205);

  // ═════════════════════ 脉冲雷 ═════════════════════

  /** 落点预览专用的粒子系统：每帧清空再重画，不占战斗粒子的池 */
  const preview = createParticleSystem({
    capacity: FX.grenade.preview.dashPool,
    atlas,
    blending: 'add',
    renderOrder: 9,
    name: 'grenadePreview',
  });
  group.add(preview.mesh);

  // ── 脉冲雷模型（Kenney Blaster Kit 的 grenade-a.glb）+ 青色发光环 ──
  const grenadeGroup = new THREE.Group();
  grenadeGroup.name = 'pulseGrenade';
  grenadeGroup.visible = false;
  group.add(grenadeGroup);
  let grenadeModelLoaded = false;
  {
    const model = extractModel(models ? models.grenade : null);
    if (model) {
      grenadeModelLoaded = true;
      const center = model.bbox.getCenter(new THREE.Vector3());
      for (const part of model.parts) {
        part.geometry.translate(-center.x, -center.y, -center.z);
        ownedGeometries.push(part.geometry);
        const mesh = new THREE.Mesh(
          part.geometry,
          materials.adopt(part.source, { color: 0x9aa8b8, metalness: 0.8, roughness: 0.35 }),
        );
        mesh.castShadow = true;
        grenadeGroup.add(mesh);
      }
    } else {
      // 模型没加载出来：退回一颗代码几何体的小球（报告里会写明这不是下载模型）
      const geometry = new THREE.IcosahedronGeometry(0.16, 1);
      ownedGeometries.push(geometry);
      const mesh = new THREE.Mesh(
        geometry,
        materials.flat('grenade.fallback', { color: 0x232c38, metalness: 0.8, roughness: 0.4 }),
      );
      mesh.castShadow = true;
      grenadeGroup.add(mesh);
    }
    const ringGeometry = new THREE.TorusGeometry(0.15, 0.014, 8, 28);
    ringGeometry.rotateX(Math.PI / 2);
    ownedGeometries.push(ringGeometry);
    const ring = new THREE.Mesh(
      ringGeometry,
      materials.emissive(0x1fd0e0, 5, { color: 0x02090b, roughness: 0.3, metalness: 0, envMapIntensity: 0.1 }),
    );
    grenadeGroup.add(ring);
    grenadeGroup.scale.setScalar(FX.grenade.modelScale);
  }
  /** 脉冲雷飞行时的自转 */
  let grenadeSpin = 0;

  // ── 落点预览：地面圆圈（半径 = 逻辑层爆炸半径）──
  const previewRingGeometry = new THREE.RingGeometry(1 - FX.grenade.preview.ringWidth / CONFIG.grenade.blastRadius, 1, 72);
  previewRingGeometry.rotateX(-Math.PI / 2);
  ownedGeometries.push(previewRingGeometry);
  const previewRingMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  ownedMaterials.push(previewRingMaterial);
  const previewRing = new THREE.Mesh(previewRingGeometry, previewRingMaterial);
  previewRing.name = 'grenadePreviewRing';
  previewRing.visible = false;
  previewRing.renderOrder = 6;
  group.add(previewRing);
  let previewPulse = 0;

  // ── 爆炸：电磁球（对象池 1 个）+ 贴地冲击环（对象池 1 个）──
  const shellGeometry = new THREE.SphereGeometry(1, 36, 24);
  const groundRingGeometry = new THREE.RingGeometry(0.9, 1, 72);
  groundRingGeometry.rotateX(-Math.PI / 2);
  ownedGeometries.push(shellGeometry, groundRingGeometry);

  const shellUniforms = {
    uColor: { value: new THREE.Color() },
    uIntensity: { value: 1 },
    uRim: { value: 2.0 },
    uBase: { value: 0.1 },
  };
  const shellMaterial = additiveMaterial({
    vertexShader: SHELL_VERT,
    fragmentShader: SHELL_FRAG,
    uniforms: shellUniforms,
  });
  const shell = new THREE.Mesh(shellGeometry, shellMaterial);
  shell.name = 'grenadeShell';
  shell.visible = false;
  shell.renderOrder = 7;
  group.add(shell);
  const shellState = { active: false, age: 0 };

  const groundRingMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const groundRing = new THREE.Mesh(groundRingGeometry, groundRingMaterial);
  groundRing.name = 'grenadeGroundRing';
  groundRing.visible = false;
  groundRing.renderOrder = 6;
  group.add(groundRing);
  const groundRingState = { active: false, age: 0 };

  function onGrenadeLand(ev) {
    const f = FX.grenade.fuse;
    add.spawn({
      cell: 'star',
      x: ev.x,
      y: ev.y,
      z: ev.z,
      size: f.size,
      sizeEnd: f.size * 1.6,
      life: f.life,
      r: f.color[0],
      g: f.color[1],
      b: f.color[2],
      alpha: 1,
    });
  }

  function onGrenadeExplode(ev) {
    const ex = FX.grenade.explode;
    const x = ev.x;
    const y = ev.y;
    const z = ev.z;

    // 青蓝色电磁球：从 0.5 米扩到爆炸半径（5 米），边缘亮、中心透
    shellState.active = true;
    shellState.age = 0;
    shell.position.set(x, Math.max(y, 0.3), z);
    shell.scale.setScalar(ex.sphere.radiusFrom);
    shellUniforms.uColor.value.setRGB(ex.sphere.color[0], ex.sphere.color[1], ex.sphere.color[2]);
    shell.visible = true;

    // 贴地冲击环
    groundRingState.active = true;
    groundRingState.age = 0;
    groundRing.position.set(x, 0.04, z);
    groundRing.scale.setScalar(ex.ring.radiusFrom);
    groundRingMaterial.color.setRGB(ex.ring.color[0], ex.ring.color[1], ex.ring.color[2]);
    groundRingMaterial.opacity = ex.ring.alpha;
    groundRing.visible = true;

    // 白热核心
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
      size: ex.core.size * 1.6,
      sizeEnd: ex.core.size * 2.4,
      life: ex.core.life * 1.5,
      r: ex.core.color[0] * 0.6,
      g: ex.core.color[1] * 0.6,
      b: ex.core.color[2] * 0.6,
      alpha: 0.9,
    });

    // 向外窜的电弧
    for (let i = 0; i < ex.arcs.count; i++) {
      randomDir(rand, _a);
      const speed = ex.arcs.speedMin + rand() * (ex.arcs.speedMax - ex.arcs.speedMin);
      add.spawn({
        mode: 'velocity',
        cell: i % 2 === 0 ? 'spark05' : 'star',
        x,
        y,
        z,
        vx: _a.x * speed,
        vy: Math.abs(_a.y) * speed * 0.6,
        vz: _a.z * speed,
        gravity: 6,
        drag: 2.2,
        stretch: ex.arcs.stretch,
        size: ex.arcs.size,
        life: ex.arcs.lifeMin + rand() * (ex.arcs.lifeMax - ex.arcs.lifeMin),
        r: ex.arcs.color[0],
        g: ex.arcs.color[1],
        b: ex.arcs.color[2],
        alpha: 1,
        floorY: 0.01,
      });
    }

    // 一圈淡烟
    for (let i = 0; i < ex.smoke.count; i++) {
      randomDir(rand, _a);
      alpha.spawn({
        cell: rand() < 0.5 ? 'smoke03' : 'smoke06',
        x: x + _a.x * 0.6,
        y: y + 0.2 + Math.abs(_a.y) * 0.4,
        z: z + _a.z * 0.6,
        vx: _a.x * 1.6,
        vy: 0.4 + Math.abs(_a.y) * 0.8,
        vz: _a.z * 1.6,
        drag: 1.8,
        size: ex.smoke.size,
        sizeEnd: ex.smoke.sizeEnd,
        life: ex.smoke.lifeMin + rand() * (ex.smoke.lifeMax - ex.smoke.lifeMin),
        r: 0.45,
        g: 0.55,
        b: 0.62,
        alpha: ex.smoke.alpha,
        fadeIn: 0.1,
        rot: rand() * 6.28,
        rotSpeed: (rand() * 2 - 1) * 0.9,
      });
    }

    // 照亮四周的瞬时点光
    lights.flash(x, y + 0.6, z, ex.light.color, ex.light.intensity, ex.light.duration, ex.light.distance);

    // 震屏：离相机越近越强
    if (cameraKick) {
      _cam.setFromMatrixPosition(camera.matrixWorld);
      const dist = Math.hypot(_cam.x - x, _cam.z - z);
      if (dist < ex.shakeDistance) cameraKick.shake(ex.shakeMax * (1 - dist / ex.shakeDistance) + 0.15);
    }
  }

  /** 沿预览点列按弧长取点 */
  function pointAtArc(points, count, s, out) {
    let acc = 0;
    for (let i = 1; i < count; i++) {
      const p0 = points[i - 1];
      const p1 = points[i];
      const seg = Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
      if (acc + seg >= s) {
        const t = seg > 1e-6 ? (s - acc) / seg : 0;
        return out.set(p0.x + (p1.x - p0.x) * t, p0.y + (p1.y - p0.y) * t, p0.z + (p1.z - p0.z) * t);
      }
      acc += seg;
    }
    const last = points[count - 1];
    return out.set(last.x, last.y, last.z);
  }

  function updateGrenade(dt, state, alphaT) {
    const pv = state.grenade.preview;
    const cfg = FX.grenade.preview;
    _cam.setFromMatrixPosition(camera.matrixWorld);
    preview.clear();
    if (pv && pv.count >= 2) {
      // 弧线总长
      let total = 0;
      for (let i = 1; i < pv.count; i++) {
        const p0 = pv.points[i - 1];
        const p1 = pv.points[i];
        total += Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
      }
      // 虚线：每段 dash 米、间隔 gap 米
      const stride = cfg.dash + cfg.gap;
      const dashCount = Math.min(cfg.dashPool, Math.floor(total / stride) + 1);
      for (let k = 0; k < dashCount; k++) {
        const s0 = k * stride;
        const s1 = Math.min(total, s0 + cfg.dash);
        if (s1 - s0 < 0.05) break;
        pointAtArc(pv.points, pv.count, s0, _a);
        pointAtArc(pv.points, pv.count, s1, _b);
        _dir.subVectors(_b, _a);
        const len = _dir.length();
        if (len < 0.02) continue;
        _dir.multiplyScalar(1 / len);
        _mid.copy(_a).addScaledVector(_dir, len * 0.5);
        sideVector(_dir, _mid, _cam, _side);
        preview.spawn({
          mode: 'fixed',
          rect: streakRect,
          x: _mid.x,
          y: _mid.y,
          z: _mid.z,
          ax: _side.x,
          ay: _side.y,
          az: _side.z,
          bx: _dir.x * len * 0.5,
          by: _dir.y * len * 0.5,
          bz: _dir.z * len * 0.5,
          size: cfg.width,
          sizeEnd: cfg.width,
          life: 0.05,
          r: cfg.color[0],
          g: cfg.color[1],
          b: cfg.color[2],
          alpha: 0.9,
          tail: 0.6,
          head: 1,
        });
      }
      // 地面圆圈：半径 = 逻辑层爆炸半径，落在落点正下方的地面上
      previewPulse += dt * 7;
      previewRing.visible = true;
      previewRing.position.set(pv.land.x, 0.035, pv.land.z);
      previewRing.scale.setScalar(CONFIG.grenade.blastRadius);
      previewRingMaterial.color.setRGB(cfg.color[0], cfg.color[1], cfg.color[2]);
      previewRingMaterial.opacity = cfg.ringAlpha * (0.75 + 0.25 * Math.sin(previewPulse));
    } else {
      previewRing.visible = false;
    }
    preview.update(0, camera);

    // 飞行中的脉冲雷：模型 + 拖尾
    const g = state.grenade.active;
    if (g) {
      const x = g.prevX + (g.x - g.prevX) * alphaT;
      const y = g.prevY + (g.y - g.prevY) * alphaT;
      const z = g.prevZ + (g.z - g.prevZ) * alphaT;
      grenadeGroup.visible = true;
      grenadeGroup.position.set(x, y, z);
      grenadeSpin += dt * (g.landed ? 0 : 9);
      grenadeGroup.rotation.set(grenadeSpin * 0.7, grenadeSpin, 0);
      if (!g.landed) {
        const t = FX.grenade.trail;
        for (let i = 0; i < t.count; i++) {
          add.spawn({
            cell: 'glow',
            x: x + (rand() * 2 - 1) * 0.04,
            y: y + (rand() * 2 - 1) * 0.04,
            z: z + (rand() * 2 - 1) * 0.04,
            vx: (rand() * 2 - 1) * 0.3,
            vy: (rand() * 2 - 1) * 0.3,
            vz: (rand() * 2 - 1) * 0.3,
            size: t.size,
            sizeEnd: t.sizeEnd,
            life: t.life,
            r: t.color[0],
            g: t.color[1],
            b: t.color[2],
            alpha: 0.8,
          });
        }
      }
    } else {
      grenadeGroup.visible = false;
    }

    // 电磁球与贴地冲击环
    if (shellState.active) {
      const ex = FX.grenade.explode;
      shellState.age += dt;
      const t = shellState.age / ex.sphere.life;
      if (t >= 1) {
        shellState.active = false;
        shell.visible = false;
      } else {
        const ease = 1 - (1 - t) * (1 - t);
        shell.scale.setScalar(ex.sphere.radiusFrom + (ex.sphere.radiusTo - ex.sphere.radiusFrom) * ease);
        shellUniforms.uIntensity.value = ex.sphere.intensity * (1 - t) * (1 - t);
      }
    }
    if (groundRingState.active) {
      const ex = FX.grenade.explode;
      groundRingState.age += dt;
      const t = groundRingState.age / ex.ring.life;
      if (t >= 1) {
        groundRingState.active = false;
        groundRing.visible = false;
      } else {
        const ease = 1 - (1 - t) * (1 - t);
        groundRing.scale.setScalar(ex.ring.radiusFrom + (ex.ring.radiusTo - ex.ring.radiusFrom) * ease);
        groundRingMaterial.opacity = ex.ring.alpha * (1 - t) * (1 - t);
      }
    }
  }

  // ═════════════════════ 眩晕电弧 ═════════════════════
  let stunAcc = 0;

  function updateStun(dt, state) {
    const cfg = FX.stun;
    const list = state.entities || [];
    let stunned = 0;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive || !(e.stunLeft > 0)) continue;
      stunned += 1;
      _cam.setFromMatrixPosition(camera.matrixWorld);
      // 身上乱窜的电弧：贴着身体表面的一小段亮线
      stunAcc += dt * cfg.rate;
      while (stunAcc >= 1) {
        stunAcc -= 1;
        randomDir(rand, _a);
        // 落在圆柱表面上
        const flat = Math.hypot(_a.x, _a.z) || 1;
        const r = e.radius + cfg.spread * rand();
        const x = e.x + (_a.x / flat) * r;
        const z = e.z + (_a.z / flat) * r;
        const y = e.y + 0.15 + rand() * Math.max(0.2, e.height - 0.2);
        randomDir(rand, _b);
        _dir.set(-_a.z / flat, _b.y * 0.8, _a.x / flat).normalize();
        _mid.set(x, y, z);
        sideVector(_dir, _mid, _cam, _side);
        const len = cfg.length * (0.6 + rand() * 0.8);
        add.spawn({
          mode: 'fixed',
          rect: streakRect,
          x,
          y,
          z,
          ax: _side.x,
          ay: _side.y,
          az: _side.z,
          bx: _dir.x * len * 0.5,
          by: _dir.y * len * 0.5,
          bz: _dir.z * len * 0.5,
          size: cfg.width,
          sizeEnd: cfg.width * 0.5,
          life: cfg.lifeMin + rand() * (cfg.lifeMax - cfg.lifeMin),
          r: cfg.color[0],
          g: cfg.color[1],
          b: cfg.color[2],
          alpha: 1,
          tail: 0.4,
          head: 1,
        });
      }
      // 头顶的电弧标记：每帧补一个寿命极短的光斑，叠出持续的闪烁
      const m = cfg.marker;
      add.spawn({
        cell: 'star',
        x: e.x + (rand() * 2 - 1) * 0.05,
        y: e.y + e.height + m.height,
        z: e.z + (rand() * 2 - 1) * 0.05,
        size: m.size * (0.8 + rand() * 0.5),
        sizeEnd: m.size * 1.2,
        life: m.life,
        r: m.color[0],
        g: m.color[1],
        b: m.color[2],
        alpha: 0.9,
      });
    }
    if (stunned === 0) stunAcc = 0;
    return stunned;
  }

  // ═════════════════════ 掉落物 ═════════════════════

  /**
   * 三种掉落物的造型（代码几何体 + PBR 材质 + 自发光）：
   *   repair 修复包：白绿色的十字
   *   shield 护盾电池：青色的二十面体晶体
   *   charge 技能充能：黄色的菱形
   */
  const pickupLooks = {};
  {
    // 十字：臂长 0.46、臂粗 0.14。臂太短太细（第一版 0.36 / 0.12）时凹口只有十来个像素宽，
    // 泛光一糊就成了一个绿球，看不出是十字。
    const cross = new THREE.BoxGeometry(0.46, 0.14, 0.14);
    const crossBar = new THREE.BoxGeometry(0.14, 0.46, 0.14);
    const shield = new THREE.IcosahedronGeometry(0.2, 0);
    const charge = new THREE.OctahedronGeometry(0.17, 0);
    charge.scale(1, 1.55, 1);
    ownedGeometries.push(cross, crossBar, shield, charge);
    const make = (name, base, emissive, intensity) =>
      materials.flat(`pickup.${name}`, {
        color: base,
        emissive,
        emissiveIntensity: intensity,
        metalness: 0.25,
        roughness: 0.28,
      });
    // 自发光强度压在泛光阈值附近、基础色给足明暗面：再高本体就会被泛光糊成一团白，
    // 看不出是十字 / 晶体 / 菱形（第一版就是三个白球）。
    // 基础色特意压得比自发光暗一档：点光从斜上方照下来时，朝上的面亮、朝下的面暗，造型才立得住。
    pickupLooks.repair = {
      parts: [cross, crossBar],
      material: make('repair', 0x5fae72, 0x5dff8a, 0.5),
    };
    pickupLooks.shield = {
      parts: [shield],
      material: make('shield', 0x3592ac, 0x18c8e0, 0.8),
    };
    pickupLooks.charge = {
      parts: [charge],
      material: make('charge', 0xb88c22, 0xffb81f, 0.8),
    };
  }

  const pillarGeometry = new THREE.CylinderGeometry(0.05, FX.pickup.pillar.width, FX.pickup.pillar.height, 14, 1, true);
  pillarGeometry.translate(0, FX.pickup.pillar.height / 2, 0);
  ownedGeometries.push(pillarGeometry);
  const pillarMaterials = {};
  for (const kind of Object.keys(FX.pickup.colors)) {
    const c = FX.pickup.colors[kind];
    pillarMaterials[kind] = additiveMaterial({
      vertexShader: PILLAR_VERT,
      fragmentShader: PILLAR_FRAG,
      uniforms: {
        uColor: { value: new THREE.Color(c[0], c[1], c[2]) },
        uIntensity: { value: FX.pickup.pillar.alpha },
      },
    });
    ownedMaterials.push(pillarMaterials[kind]);
  }

  /** 掉落物视图对象池：每个槽位一组「造型 + 光柱」 */
  const PICKUP_SLOTS = 12;
  const pickupSlots = [];
  for (let i = 0; i < PICKUP_SLOTS; i++) {
    const node = new THREE.Group();
    node.name = `pickup${i}`;
    node.visible = false;
    const body = new THREE.Group();
    const pillar = new THREE.Mesh(pillarGeometry, pillarMaterials.repair);
    pillar.renderOrder = 6;
    pillar.castShadow = false;
    pillar.receiveShadow = false;
    node.add(body, pillar);
    group.add(node);
    pickupSlots.push({ node, body, pillar, id: null, kind: null, collecting: false, collectAge: 0, fromX: 0, fromY: 0, fromZ: 0 });
  }

  /** 掉落物点光：数量固定（2 盏），只给离玩家最近的两件 */
  const pickupLights = [];
  for (let i = 0; i < FX.pickup.light.pool; i++) {
    const light = new THREE.PointLight(0xffffff, 0, FX.pickup.light.distance, 1.8);
    light.name = `pickupLight${i}`;
    light.castShadow = false;
    scene.add(light);
    pickupLights.push(light);
  }
  let pickupSpin = 0;
  let pickupClock = 0;

  function setSlotKind(slot, kind) {
    slot.kind = kind;
    slot.body.clear();
    const look = pickupLooks[kind];
    if (!look) return;
    for (const geometry of look.parts) {
      const mesh = new THREE.Mesh(geometry, look.material);
      mesh.castShadow = true;
      slot.body.add(mesh);
    }
    slot.pillar.material = pillarMaterials[kind];
  }

  function onPickupDrop(ev) {
    const c = FX.pickup.colors[ev.kind] || FX.pickup.colors.repair;
    add.spawn({
      cell: 'star',
      x: ev.x,
      y: ev.y,
      z: ev.z,
      size: 0.25,
      sizeEnd: 0.7,
      life: 0.25,
      r: c[0],
      g: c[1],
      b: c[2],
      alpha: 1,
    });
    for (let i = 0; i < 8; i++) {
      randomDir(rand, _a);
      add.spawn({
        mode: 'velocity',
        cell: 'star',
        x: ev.x,
        y: ev.y,
        z: ev.z,
        vx: _a.x * 2.2,
        vy: Math.abs(_a.y) * 2.6,
        vz: _a.z * 2.2,
        drag: 2.5,
        stretch: 0.03,
        size: 0.018,
        life: 0.3 + rand() * 0.25,
        r: c[0],
        g: c[1],
        b: c[2],
        alpha: 1,
      });
    }
  }

  function onPickupCollect(ev) {
    // 逻辑层是「1.5 米内立即拾取」；这里把「吸过去」的那 0.2 秒补出来
    const slot = pickupSlots.find((s) => s.id === ev.pickupId);
    if (slot) {
      slot.collecting = true;
      slot.collectAge = 0;
      slot.fromX = slot.node.position.x;
      slot.fromY = slot.node.position.y;
      slot.fromZ = slot.node.position.z;
    } else {
      startCollectFlash(ev.kind, ev.x, ev.y, ev.z, ev.x, ev.y, ev.z);
    }
  }

  function startCollectFlash(kind, x, y, z, px, py, pz) {
    const c = FX.pickup.colors[kind] || FX.pickup.colors.repair;
    const col = FX.pickup.collect;
    add.spawn({
      cell: 'flare',
      x,
      y,
      z,
      size: col.flashSize,
      sizeEnd: col.flashSize * 1.7,
      life: col.flashLife,
      r: c[0],
      g: c[1],
      b: c[2],
      alpha: 1,
    });
    for (let i = 0; i < 10; i++) {
      randomDir(rand, _a);
      const speed = 1.5 + rand() * 3;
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
        stretch: 0.03,
        size: 0.018,
        life: 0.2 + rand() * 0.2,
        r: c[0],
        g: c[1],
        b: c[2],
        alpha: 1,
      });
    }
    lights.flash(px, py, pz, new THREE.Color(c[0], c[1], c[2]).getHex(), 14, 0.2, 6);
  }

  function updatePickups(dt, state) {
    const cfg = FX.pickup;
    const list = state.pickups || [];
    const px = state.player.x;
    const pz = state.player.z;
    pickupSpin += dt * cfg.spin;
    pickupClock += dt;

    // ── 逻辑层还在的掉落物：占一个槽位；没被占用的槽位释放掉 ──
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      seen.add(p.id);
      let slot = pickupSlots.find((s) => s.id === p.id);
      if (!slot) {
        slot = pickupSlots.find((s) => s.id === null);
        if (!slot) continue;
        slot.id = p.id;
        slot.collecting = false;
        setSlotKind(slot, p.kind);
      }
      const bob = Math.sin(pickupClock * 2.4 + i * 1.7) * cfg.bob;
      slot.node.visible = true;
      slot.node.position.set(p.x, p.y + bob, p.z);
      slot.node.scale.setScalar(1);
      slot.body.rotation.y = pickupSpin + i;
      slot.body.position.y = 0;
      // 存在时间快到了：闪烁（表现层补的提示）
      const blink = p.life < CONFIG.pickups.blinkTime ? Math.sin(pickupClock * cfg.blink.rate * Math.PI * 2) > -0.25 : true;
      slot.body.visible = blink;
      slot.pillar.visible = blink;
      slot.pillar.material.uniforms.uIntensity.value = cfg.pillar.alpha;
    }

    // ── 被拾取的：从原位置飞到玩家胸口，缩成一个小点，然后闪一下 ──
    for (const slot of pickupSlots) {
      if (slot.id === null) continue;
      if (seen.has(slot.id)) continue;
      if (!slot.collecting) {
        // 到时间消失了
        slot.id = null;
        slot.node.visible = false;
        continue;
      }
      slot.collectAge += dt;
      const t = Math.min(1, slot.collectAge / cfg.collect.fly);
      const ease = t * t;
      const tx = px;
      const ty = 1.1;
      const tz = pz;
      const x = slot.fromX + (tx - slot.fromX) * ease;
      const y = slot.fromY + (ty - slot.fromY) * ease;
      const z = slot.fromZ + (tz - slot.fromZ) * ease;
      slot.node.position.set(x, y, z);
      slot.node.scale.setScalar(1 - 0.65 * t);
      slot.body.visible = true;
      slot.body.rotation.y = pickupSpin * 3;
      slot.pillar.visible = false;
      // 吸附轨迹
      const c = FX.pickup.colors[slot.kind] || FX.pickup.colors.repair;
      add.spawn({
        cell: 'glow',
        x,
        y,
        z,
        size: 0.16,
        sizeEnd: 0.02,
        life: 0.18,
        r: c[0],
        g: c[1],
        b: c[2],
        alpha: 0.8,
      });
      if (t >= 1) {
        startCollectFlash(slot.kind, x, y, z, x, y, z);
        slot.id = null;
        slot.collecting = false;
        slot.node.visible = false;
      }
    }

    // ── 点光：给离玩家最近的两件（数量固定，避免着色器重编译）──
    let nearA = null;
    let nearB = null;
    let distA = Infinity;
    let distB = Infinity;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const d = Math.hypot(p.x - px, p.z - pz);
      if (d < distA) {
        nearB = nearA;
        distB = distA;
        nearA = p;
        distA = d;
      } else if (d < distB) {
        nearB = p;
        distB = d;
      }
    }
    const picks = [nearA, nearB];
    for (let i = 0; i < pickupLights.length; i++) {
      const light = pickupLights[i];
      const p = picks[i];
      if (!p) {
        light.intensity = 0;
        continue;
      }
      const c = FX.pickup.colors[p.kind] || FX.pickup.colors.repair;
      light.color.setRGB(c[0], c[1], c[2]);
      // 点光放在本体上方 1.6 米，不是贴着本体：贴着放（0.35 米）时本体受光强度约 16，
      // 十字 / 晶体 / 菱形会被照成一团白球。离远之后本体只被斜上方照亮，明暗面还在。
      light.position.set(p.x, p.y + FX.pickup.light.height, p.z);
      light.intensity = cfg.light.intensity;
    }
  }

  return {
    group,
    /** 报告用：脉冲雷模型是否加载成功（false = 退回代码几何体，不是下载模型） */
    grenadeModelLoaded,

    /**
     * 消费一批事件。
     * @param {Array<object>} events game.drainEvents() 的结果
     */
    handleEvents(events) {
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        switch (ev.type) {
          case EVENT.GRENADE_LAND:
            onGrenadeLand(ev);
            break;
          case EVENT.GRENADE_EXPLODE:
            onGrenadeExplode(ev);
            break;
          case EVENT.PICKUP_DROP:
            onPickupDrop(ev);
            break;
          case EVENT.PICKUP_COLLECT:
            onPickupCollect(ev);
            break;
          default:
            break;
        }
      }
    },

    /**
     * @param {number} dt
     * @param {object} state 逻辑层状态快照
     * @param {number} alphaT 两个逻辑步之间的插值系数
     */
    update(dt, state, alphaT = 1) {
      updateGrenade(dt, state, alphaT);
      updateStun(dt, state);
      updatePickups(dt, state);
    },

    /** 当前各对象池的占用情况（调试 / 截图报告用） */
    counts() {
      return {
        previewDashes: preview.active,
        pickups: pickupSlots.filter((s) => s.id !== null).length,
        pickupLights: pickupLights.filter((l) => l.intensity > 0).length,
        shell: shellState.active ? 1 : 0,
      };
    },

    /** 立刻清空全部特效（切场景 / 重置时用） */
    clear() {
      preview.clear();
      previewRing.visible = false;
      grenadeGroup.visible = false;
      shellState.active = false;
      shell.visible = false;
      groundRingState.active = false;
      groundRing.visible = false;
      for (const slot of pickupSlots) {
        slot.id = null;
        slot.collecting = false;
        slot.node.visible = false;
      }
      for (const light of pickupLights) light.intensity = 0;
      stunAcc = 0;
    },

    dispose() {
      scene.remove(group);
      for (const light of pickupLights) {
        scene.remove(light);
        light.dispose();
      }
      preview.dispose();
      for (const g of ownedGeometries) g.dispose();
      for (const m of ownedMaterials) m.dispose();
      shellMaterial.dispose();
      groundRingMaterial.dispose();
    },
  };
}
