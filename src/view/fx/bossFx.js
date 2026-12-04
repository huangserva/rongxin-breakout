/**
 * C 区 Boss「掘心者」的全部特效（步骤 7）。
 *
 * 只读逻辑层给的数据（state.boss.boss 里的 telegraph / hazards / beam / charge / mode），
 * 伤害区域一律以逻辑层的预警形状为准 —— 这里画出来的几何和那些数值完全一致，不自己再算判定。
 *
 * 纪律：
 *   - 一切都是固定容量的对象池：几何体与材质在创建时一次建好，
 *     update / handleEvents 里只改 uniform、位置与计数，不 new 任何东西；
 *   - 不新增灯光：Boss 的瞬时照明全部走外面传进来的点光池（lights.flash），
 *     数量固定，着色器不用重编译；
 *   - 地面效果一律「不受光照的材质 + 抬高 + polygonOffset + 高 renderOrder」，
 *     任何灯光状态下都清晰可见，也不和地面抢深度；
 *   - 配色只有四种：预警红、熔流橙、光束 / 冲击波橙白、碎块混凝土灰；
 *   - 随机数用固定种子的本地 PRNG，截图可复现。
 */

import * as THREE from 'three';
import { CONFIG } from '../../sim/config.js';
import { EVENT } from '../../sim/events.js';
import { C_FLOOR_RINGS } from '../level/planC.js';
import { createChunkSystem } from './chunks.js';
import { createParticleSystem } from './particles.js';

const B = CONFIG.boss;
const DEG = Math.PI / 180;

/**
 * 预警 / 熔流圈离地多高。
 * 井口盖板在 0.02、围边在 0.07：预警带会从围边上穿过去，所以要比它们都高，
 * 再配合 polygonOffset，贴地不闪烁。
 */
const GROUND_Y = 0.12;
/** 预警描边宽度（米） */
const EDGE_W = 0.14;
/** 冲击波圆环 / 贴花离地多高 */
const RING_Y = 0.09;
const DECAL_Y = 0.03;

/** 配色（线性空间；大于 1 的会进泛光） */
const COLOR = {
  // 预警：半透明红填充 + 亮红描边 + 白黄芯
  warnFill: [1.0, 0.08, 0.05],
  warnEdge: [1.5, 0.4, 0.28],
  warnCore: [2.0, 1.8, 1.3],
  // 熔流：同一套样式，换成橙色
  lavaFill: [1.0, 0.34, 0.04],
  lavaEdge: [1.6, 0.72, 0.2],
  lavaCore: [2.0, 1.8, 1.2],
  // 填充的不透明度（任务要求 0.35–0.5）
  fillAlpha: 0.42,
  // 粒子
  spark: [1.7, 0.7, 0.18],
  sparkHot: [2.3, 1.6, 0.8],
  /** 钻头火花偏冷（白里带一点钢蓝） */
  sparkCold: [0.9, 1.0, 1.3],
  sparkDim: [0.9, 0.5, 0.2],
  beamGlow: [0.9, 0.36, 0.09],
  beamMid: [1.0, 0.5, 0.16],
  beamCore: [1.5, 1.1, 0.6],
  shock: [1.0, 0.7, 0.4],
  dust: [0.4, 0.38, 0.38],
  steam: [0.78, 0.78, 0.82],
};

/** 熔柱高度（米）与熔流圈火焰的每秒生成数 */
const COLUMN_HEIGHT = 3.6;

const _v = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _side = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
/** 随机方向的输出（不能和传进去的「轴」共用同一个向量） */
const _out = new THREE.Vector3();

/** 固定种子的本地 PRNG（mulberry32） */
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

/** 以 around 为轴、bias 为张角的随机方向（bias = 0 只朝 around，1 = 整个球面） */
function randomDir(rand, out, around, bias) {
  const u = rand() * 2 - 1;
  const t = rand() * Math.PI * 2;
  const s = Math.sqrt(Math.max(0, 1 - u * u));
  out.set(s * Math.cos(t), u, s * Math.sin(t));
  out.x += around.x * bias;
  out.y += around.y * bias;
  out.z += around.z * bias;
  const len = out.length();
  if (len > 1e-5) out.multiplyScalar(1 / len);
  else out.set(0, 1, 0);
  return out;
}

// ═════════════════════ 着色器 ═════════════════════

/**
 * 地面预警（扇形 / 圆 / 矩形带 / 光束线 / 召唤点圈共用）。
 * 一个躺平的 2×2 平面，局部 x、z ∈ [-1,1]；形状由 uniform 决定：
 *   uShape = 0 极坐标（圆、扇形）：uInner = 内半径 / 外半径，uArcHalf = 半张角
 *   uShape = 1 矩形（预警带、光束线）：从起点沿 +z 延伸
 * uProgress 0→1：填充从起点向外推进，填满 = 马上出手；前沿另有一条亮线。
 */
const SHAPE_VERT = /* glsl */ `
  varying vec2 vLocal;
  void main() {
    vLocal = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SHAPE_FRAG = /* glsl */ `
  uniform int uShape;
  uniform vec3 uFill;
  uniform vec3 uEdge;
  uniform vec3 uCore;
  uniform float uFillAlpha;
  uniform float uInner;
  uniform float uArcHalf;
  uniform vec2 uHalf;
  uniform float uProgress;
  uniform float uEdgeW;
  varying vec2 vLocal;

  void main() {
    float d;      // 到形状边界的有符号距离（米，形状内部为正）
    float along;  // 0..1：沿填充推进方向的位置
    float span;   // 填充方向的总长（米）
    if (uShape == 0) {
      float r = length(vLocal);
      float ang = abs(atan(vLocal.x, vLocal.y));
      float dOuter = (1.0 - r) * uHalf.x;
      float dInner = uInner > 0.0005 ? (r - uInner) * uHalf.x : 1.0e3;
      float dAng = uArcHalf < 3.1 ? (uArcHalf - ang) * max(r, 0.02) * uHalf.x : 1.0e3;
      d = min(dOuter, min(dInner, dAng));
      span = (1.0 - uInner) * uHalf.x;
      along = span > 0.001 ? (r - uInner) * uHalf.x / span : 0.0;
    } else {
      float dx = (1.0 - abs(vLocal.x)) * uHalf.x;
      float dz = (1.0 - abs(vLocal.y)) * uHalf.y;
      d = min(dx, dz);
      span = 2.0 * uHalf.y;
      along = (vLocal.y + 1.0) * 0.5;
    }
    if (d < 0.0) discard;

    // 已填满的部分更亮：一眼看得出还剩多久
    float filled = 1.0 - smoothstep(uProgress - 0.006, uProgress + 0.006, along);
    float front = 1.0 - smoothstep(0.0, 0.09, abs(along - uProgress) * span);
    // 斜纹：红色警戒灯下也不至于和地面混成一片
    float hatch = step(0.5, fract((vLocal.x * uHalf.x + vLocal.y * uHalf.y) * 0.8));
    float a = mix(uFillAlpha * 0.38, uFillAlpha, filled) * (0.84 + 0.16 * hatch);

    float edge = 1.0 - smoothstep(0.0, uEdgeW, d);
    float core = 1.0 - smoothstep(0.0, uEdgeW * 0.35, d);
    vec3 col = mix(uFill, uEdge, edge);
    col = mix(col, uCore, core * 0.9);
    col += uEdge * front * 0.55;
    float alpha = max(mix(a, 0.97, edge), front * 0.85);
    // 预乘输出
    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

/** 灼烧区：范围 = 半径（一圈的亮边就是灼烧边界），会随时间冷却出暗壳 */
const LAVA_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uFade;
  uniform float uSeed;
  varying vec2 vLocal;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float e = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, e, f.x), f.y);
  }

  void main() {
    float r = length(vLocal);
    if (r > 1.0) discard;
    vec2 p = vLocal * 3.0 + uSeed;
    float n = vnoise(p + vec2(0.0, -uTime * 0.6)) * 0.6 + vnoise(p * 2.1 + vec2(uTime * 0.35, 1.7)) * 0.4;
    float crust = smoothstep(0.38, 0.62, n);
    // 灼烧区常常就在主角脚边：一个半径 2.5 米的圈在屏幕上能有 900 像素宽。
    // hot 给到 2.6 时整片会烧成纯白（截图自查的过曝占比超过 3%），1.7 仍然是全场最亮的橙。
    vec3 hot = vec3(1.7, 0.72, 0.14);
    vec3 warm = vec3(1.1, 0.28, 0.04);
    vec3 dark = vec3(0.16, 0.05, 0.02);
    vec3 col = mix(hot, warm, crust);
    col = mix(col, dark, crust * 0.7);
    // 边界亮边：灼烧范围一眼看得出
    float rim = smoothstep(0.78, 0.96, r) * (1.0 - smoothstep(0.96, 1.0, r));
    col = mix(col, hot, rim * 0.75);
    float a = (1.0 - smoothstep(0.96, 1.0, r)) * mix(0.8, 0.95, crust) * uFade;
    gl_FragColor = vec4(col * a, a);
  }
`;

/** 震地裂纹：放射状锯齿裂纹 + 两圈断续的环向裂纹，余热慢慢冷却 */
const CRACK_FRAG = /* glsl */ `
  uniform float uFade;
  uniform float uHeat;
  uniform float uSeed;
  varying vec2 vLocal;

  float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
  }

  void main() {
    float r = length(vLocal);
    if (r > 1.0 || r < 0.1) discard;
    float ang = atan(vLocal.x, vLocal.y);
    float seg = (ang / 6.2831853 + 0.5) * 16.0;
    float id = floor(seg);
    float f = fract(seg) - 0.5;
    float jitter = (hash11(id + uSeed) - 0.5) * 0.55;
    float wob = sin(r * 19.0 + id * 2.3 + uSeed) * 0.05 + sin(r * 43.0 + id * 5.1) * 0.022;
    float w = mix(0.06, 0.014, smoothstep(0.1, 1.0, r));
    float line = 1.0 - smoothstep(w * 0.4, w, abs(f - jitter - wob));
    line *= step(0.3, hash11(id * 1.7 + uSeed + 11.0));
    float ring1 = 1.0 - smoothstep(0.012, 0.03, abs(r - 0.42 - 0.03 * sin(ang * 7.0 + uSeed)));
    float ring2 = 1.0 - smoothstep(0.010, 0.026, abs(r - 0.74 - 0.025 * sin(ang * 5.0 + uSeed * 2.0)));
    float gate1 = step(0.35, fract(sin(ang * 3.0 + uSeed) * 43.0));
    float gate2 = step(0.45, fract(sin(ang * 4.0 + uSeed * 1.7) * 31.0));
    float crack = max(line, max(ring1 * gate1, ring2 * gate2));
    crack *= smoothstep(0.1, 0.22, r) * (1.0 - smoothstep(0.86, 1.0, r));
    vec3 dark = vec3(0.03, 0.025, 0.02);
    vec3 hot = vec3(2.2, 0.85, 0.18);
    vec3 col = mix(dark, hot, uHeat * (0.3 + 0.7 * crack));
    float a = crack * uFade * 0.92;
    gl_FragColor = vec4(col * a, a);
  }
`;

/** 全屏白闪：直接铺满裁剪空间，不受相机与深度影响；中心最亮、向四周衰减 */
const FLASH_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FLASH_FRAG = /* glsl */ `
  uniform float uIntensity;
  varying vec2 vUv;
  void main() {
    // 中心亮、边缘衰减：白闪只把画面中央推到过曝，四周仍然看得清 Boss、冲击波与下沉，
    // 不会整屏一片白（截图自查里这一张允许的过曝占比是 15%）
    vec2 p = vUv * 2.0 - 1.0;
    float d = length(p * vec2(1.0, 0.8));
    float a = pow(max(0.0, 1.0 - d), 2.5);
    gl_FragColor = vec4(vec3(uIntensity * a), 1.0);
  }
`;

// ═════════════════════ 对象池 ═════════════════════

/**
 * 贴地四边形对象池：共用一份几何体，每个槽位一份材质。
 * uniforms 由 makeUniforms 逐个槽位新建 —— 槽位之间不能共用同一份 uniform 对象。
 */
function createQuadPool(group, count, name, fragmentShader, makeUniforms, renderOrder, y) {
  const geometry = new THREE.PlaneGeometry(2, 2);
  geometry.rotateX(-Math.PI / 2);
  const slots = [];
  for (let i = 0; i < count; i++) {
    const material = new THREE.ShaderMaterial({
      name: `${name}${i}`,
      uniforms: makeUniforms(),
      vertexShader: SHAPE_VERT,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      fog: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `${name}${i}`;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = renderOrder;
    mesh.position.y = y;
    group.add(mesh);
    slots.push({ mesh, material, u: material.uniforms, used: false });
  }

  return {
    slots,
    /** 每帧开始：全部标记为未使用 */
    begin() {
      for (let i = 0; i < slots.length; i++) slots[i].used = false;
    },
    /** 取一个空闲槽位（池子够大，理论上不会返回 null） */
    take() {
      for (let i = 0; i < slots.length; i++) {
        if (!slots[i].used) {
          slots[i].used = true;
          return slots[i];
        }
      }
      return null;
    },
    /** 每帧结束：本帧没用到的槽位隐藏 */
    end() {
      for (let i = 0; i < slots.length; i++) {
        if (!slots[i].used) slots[i].mesh.visible = false;
      }
    },
    hideAll() {
      for (let i = 0; i < slots.length; i++) {
        slots[i].used = false;
        slots[i].mesh.visible = false;
      }
    },
    activeCount() {
      let n = 0;
      for (let i = 0; i < slots.length; i++) if (slots[i].mesh.visible) n += 1;
      return n;
    },
    dispose() {
      for (let i = 0; i < slots.length; i++) {
        group.remove(slots[i].mesh);
        slots[i].material.dispose();
      }
      geometry.dispose();
    },
  };
}

/** 贴地扩散的冲击波圆环对象池（加色混合） */
function createRingPool(group, count) {
  const geometry = new THREE.RingGeometry(0.84, 1, 72);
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
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `bossRing${i}`;
    mesh.visible = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 6;
    group.add(mesh);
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
      slot.mesh.position.set(x, RING_Y, z);
      slot.mesh.scale.setScalar(cfg.radiusFrom);
      slot.mesh.visible = true;
    },
    update(dt) {
      for (let i = 0; i < rings.length; i++) {
        const slot = rings[i];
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
      for (let i = 0; i < rings.length; i++) {
        rings[i].active = false;
        rings[i].mesh.visible = false;
      }
    },
    activeCount() {
      let n = 0;
      for (let i = 0; i < rings.length; i++) if (rings[i].active) n += 1;
      return n;
    },
    dispose() {
      for (let i = 0; i < rings.length; i++) {
        group.remove(rings[i].mesh);
        rings[i].material.dispose();
      }
      geometry.dispose();
    },
  };
}

// ═════════════════════ Boss 特效 ═════════════════════

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {THREE.Camera} options.camera
 * @param {object} options.atlas createFxAtlas 的结果
 * @param {object} options.lights 瞬时点光池（combatFx.lights）
 * @param {object} options.cameraKick
 * @param {object} options.materials createMaterialLibrary 的结果
 * @param {object} options.level 逻辑层的关卡数据（取 zones.C 的圆心当井口）
 */
export function createBossFx({ scene, camera, atlas, lights, cameraKick, materials, level }) {
  const group = new THREE.Group();
  group.name = 'bossFx';
  scene.add(group);

  const rand = makeRand(0xb0557c0d);

  /** 井口（= C 区圆心）：Boss 从这里升起 */
  const zoneC = (level && level.zones && level.zones.C) || null;
  const wellX = zoneC ? zoneC.cx : 0;
  const wellZ = zoneC ? zoneC.cz : 0;
  const wellR = C_FLOOR_RINGS[0].r1;
  const rimR = C_FLOOR_RINGS[1].r1;

  // ── 粒子（四个系统 = 四次绘制调用，容量固定）──
  const add = createParticleSystem({ capacity: 1600, atlas, blending: 'add', renderOrder: 9, name: 'bossFxAdd' });
  const alpha = createParticleSystem({ capacity: 420, atlas, blending: 'alpha', renderOrder: 8, name: 'bossFxAlpha' });
  const decal = createParticleSystem({ capacity: 128, atlas, blending: 'alpha', polygonOffset: true, renderOrder: 5, name: 'bossFxDecal' });
  const beamSys = createParticleSystem({ capacity: 24, atlas, blending: 'add', renderOrder: 11, name: 'bossFxBeam' });
  group.add(decal.mesh, alpha.mesh, add.mesh, beamSys.mesh);

  /** 光束用的那条「整条都亮」的带状子矩形 */
  const bandRect = atlas.subRect('star', 0.4, 0.6, 0.4775, 0.5205);
  /** 熔柱 / 蒸汽用的竖向带 */
  const columnRect = atlas.subRect('star', 0.42, 0.58, 0.44, 0.56);

  // ── 混凝土碎块（撞碎柱子）──
  const chunkGeometry = new THREE.DodecahedronGeometry(0.3, 0);
  const libraryMaterial = materials && typeof materials.textured === 'function';
  const chunkMaterial = libraryMaterial
    ? materials.textured('concrete', { color: 0xc6cad0 })
    : new THREE.MeshStandardMaterial({ color: 0x9a9ea6, roughness: 0.95, metalness: 0 });
  const chunks = createChunkSystem({
    geometry: chunkGeometry,
    material: chunkMaterial,
    capacity: 96,
    name: 'bossChunks',
  });
  group.add(chunks.mesh);

  // ── 地面预警 / 熔流预警圈（同一套样式：1 个招式预警 + 2 条光束线 + 6 个召唤点 + 8 个熔流圈）──
  const shapeUniforms = () => ({
    uShape: { value: 0 },
    uFill: { value: new THREE.Vector3() },
    uEdge: { value: new THREE.Vector3() },
    uCore: { value: new THREE.Vector3() },
    uFillAlpha: { value: COLOR.fillAlpha },
    uInner: { value: 0 },
    uArcHalf: { value: Math.PI },
    uHalf: { value: new THREE.Vector2(1, 1) },
    uProgress: { value: 0 },
    uEdgeW: { value: EDGE_W },
  });
  const shapes = createQuadPool(group, 16, 'bossWarn', SHAPE_FRAG, shapeUniforms, 20, GROUND_Y);

  // ── 灼烧区（8 个）──
  const lavaUniforms = () => ({
    uTime: { value: 0 },
    uFade: { value: 1 },
    uSeed: { value: 0 },
  });
  const lavas = createQuadPool(group, 8, 'bossLava', LAVA_FRAG, lavaUniforms, 18, GROUND_Y - 0.04);

  // ── 震地裂纹（3 个，池满顶掉最老的）──
  const crackUniforms = () => ({
    uFade: { value: 0 },
    uHeat: { value: 0 },
    uSeed: { value: 0 },
  });
  const cracks = createQuadPool(group, 3, 'bossCrack', CRACK_FRAG, crackUniforms, 17, GROUND_Y - 0.05);
  /** 每个裂纹槽位自己的计时（createQuadPool 的槽位只有 mesh / material / u） */
  const crackState = cracks.slots.map(() => ({ active: false, age: 0, life: 4.5 }));
  let crackCursor = 0;

  // ── 冲击波圆环 ──
  const rings = createRingPool(group, 8);

  // ── 全屏白闪 ──
  const flashGeometry = new THREE.PlaneGeometry(2, 2);
  const flashMaterial = new THREE.ShaderMaterial({
    name: 'bossFx:flash',
    uniforms: { uIntensity: { value: 0 } },
    vertexShader: FLASH_VERT,
    fragmentShader: FLASH_FRAG,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    fog: false,
    blending: THREE.AdditiveBlending,
  });
  const flashMesh = new THREE.Mesh(flashGeometry, flashMaterial);
  flashMesh.name = 'bossFlash';
  flashMesh.frustumCulled = false;
  flashMesh.castShadow = false;
  flashMesh.receiveShadow = false;
  flashMesh.renderOrder = 999;
  flashMesh.visible = false;
  group.add(flashMesh);
  /** 白闪剩余时间（秒，真实时间）与峰值 */
  let flashLeft = 0;
  let flashPeak = 0;

  // ── 持续型发射器（登场 / 转阶段 / 击败余烬）与累加器 ──
  const intro = { left: 0, acc: 0, lightAcc: 0 };
  const shift = { left: 0, acc: 0 };
  const embers = { left: 0, acc: 0, x: 0, z: 0 };
  let burnAcc = 0;
  let beamTrailAcc = 0;
  let beamLightAcc = 0;
  let beamOn = false;
  let chargeSparkAcc = 0;
  let chargeDustAcc = 0;
  let time = 0;

  /** 插值后的机身位置（表现层自己的平滑，不改逻辑） */
  let bossX = 0;
  let bossZ = 0;
  let bossRadius = B.radius;
  let bossHeight = B.height;

  let decalCursor = 0;

  // ═════════════ 小工具 ═════════════

  function flashLight(x, y, z, color, intensity, duration, distance) {
    if (lights && typeof lights.flash === 'function') {
      lights.flash(x, y, z, color, intensity, duration, distance);
    }
  }

  function shake(amount) {
    if (cameraKick && typeof cameraKick.shake === 'function') cameraKick.shake(amount);
  }

  /** 碎块的支撑面：C 区地面是平的，只有井口盖板（0.02）与围边（0.07）高一点点 */
  function surfaceAt(x, z) {
    const r = Math.hypot(x - wellX, z - wellZ);
    if (r < wellR) return 0.02;
    if (r < rimR) return 0.07;
    return 0;
  }

  /** 地面贴花：满池时覆盖最老的那一块 */
  function spawnDecal(o) {
    decal.spawnAt(decalCursor, o);
    decalCursor = (decalCursor + 1) % decal.capacity;
  }

  /** 一把火花：沿 around 方向（bias 张角）喷出，带重力、落地会弹 */
  function sparkBurst(x, y, z, count, speedMin, speedMax, lifeMin, lifeMax, color, around, bias, size = 0.03, stretch = 0.03) {
    for (let i = 0; i < count; i++) {
      randomDir(rand, _out, around, bias);
      const speed = speedMin + rand() * (speedMax - speedMin);
      add.spawn({
        mode: 'velocity',
        cell: ['spark05', 'spark07', 'star'][(rand() * 3) | 0],
        x,
        y,
        z,
        vx: _out.x * speed,
        vy: _out.y * speed,
        vz: _out.z * speed,
        gravity: 9,
        drag: 1.3,
        stretch,
        size: size * (0.8 + rand() * 0.7),
        life: lifeMin + rand() * (lifeMax - lifeMin),
        r: color[0],
        g: color[1],
        b: color[2],
        alpha: 1,
        floorY: 0.02,
      });
    }
  }

  /** 一团往上飘的烟 / 尘 */
  function smokePuff(x, y, z, count, size, alphaValue, color = COLOR.dust, rise = 0.6, spread = 0.4) {
    for (let i = 0; i < count; i++) {
      randomDir(rand, _out, _up, 0.8);
      alpha.spawn({
        cell: rand() < 0.5 ? 'smoke03' : 'smoke06',
        x: x + _out.x * spread,
        y: y + _out.y * spread * 0.5,
        z: z + _out.z * spread,
        vx: _out.x * 1.3,
        vy: _out.y * 1.3 + rise,
        vz: _out.z * 1.3,
        drag: 1.5,
        size: size * (0.8 + rand() * 0.5),
        sizeEnd: size * 2.2 * (0.8 + rand() * 0.5),
        life: 0.9 + rand() * 0.8,
        r: color[0],
        g: color[1],
        b: color[2],
        alpha: alphaValue,
        fadeIn: 0.1,
        rot: rand() * 6.28,
        rotSpeed: (rand() * 2 - 1) * 0.9,
      });
    }
  }

  /** 贴地冲击波圆环 */
  function shockRing(x, z, radiusFrom, radiusTo, life, alphaValue = 0.85) {
    rings.spawn(x, z, {
      radiusFrom,
      radiusTo,
      life,
      color: [COLOR.shock[0] * 1.5, COLOR.shock[1] * 1.5, COLOR.shock[2] * 1.5],
      alpha: alphaValue,
    });
  }

  /** 小爆炸：白热核心 + 两层火球 + 火花 + 烟 + 点光 */
  function explodeSmall(x, y, z, scale) {
    add.spawn({
      cell: 'flare',
      x,
      y,
      z,
      size: 0.8 * scale,
      sizeEnd: 1.5 * scale,
      life: 0.12,
      r: 2.6,
      g: 2.0,
      b: 1.2,
      alpha: 1,
    });
    for (let layer = 0; layer < 2; layer++) {
      for (let i = 0; i < 4; i++) {
        const a = rand() * Math.PI * 2;
        const up = 0.2 + rand() * 0.8;
        const sp = (1.2 + layer * 1.4) * scale;
        add.spawn({
          cell: 'fire',
          x: x + Math.cos(a) * 0.2 * layer,
          y: y + up * 0.2 * layer,
          z: z + Math.sin(a) * 0.2 * layer,
          vx: Math.cos(a) * sp,
          vy: up * sp,
          vz: Math.sin(a) * sp,
          drag: 2.6,
          size: (0.45 + layer * 0.35) * scale,
          sizeEnd: (0.8 + layer * 0.5) * scale,
          life: 0.34 + rand() * 0.2 + layer * 0.06,
          r: layer === 0 ? 2.4 : 1.8,
          g: layer === 0 ? 1.5 : 0.6,
          b: layer === 0 ? 0.7 : 0.14,
          alpha: 0.85,
          rot: rand() * 6.28,
          rotSpeed: (rand() * 2 - 1) * 2.4,
          fadeOutPow: 1.5,
        });
      }
    }
    sparkBurst(x, y, z, 10, 4, 11, 0.2, 0.5, COLOR.sparkHot, _up, 0.6);
    smokePuff(x, y + 0.2, z, 3, 0.5 * scale, 0.35);
    flashLight(x, y, z, 0xff8a3c, 60 * scale, 0.2, 11);
  }

  // ═════════════ 地面预警 ═════════════

  /** 极坐标形状（圆 / 扇形 / 召唤点圈）：圆心 (x, z)，forward 是扇形的正前方 */
  function setPolar(slot, x, z, radius, inner, arcHalf, forwardX, forwardZ, progress, fill, edge, core) {
    const u = slot.u;
    u.uShape.value = 0;
    u.uFill.value.set(fill[0], fill[1], fill[2]);
    u.uEdge.value.set(edge[0], edge[1], edge[2]);
    u.uCore.value.set(core[0], core[1], core[2]);
    u.uHalf.value.set(radius, radius);
    u.uInner.value = radius > 1e-4 ? inner / radius : 0;
    u.uArcHalf.value = arcHalf;
    u.uProgress.value = progress;
    slot.mesh.position.set(x, GROUND_Y, z);
    slot.mesh.rotation.y = Math.atan2(forwardX, forwardZ);
    slot.mesh.scale.set(radius, 1, radius);
    slot.mesh.visible = true;
  }

  /** 矩形带：从 (x, z) 沿 (dirX, dirZ) 延伸 length，宽度 2×halfWidth */
  function setRect(slot, x, z, dirX, dirZ, halfWidth, length, progress, fill, edge, core) {
    const u = slot.u;
    u.uShape.value = 1;
    u.uFill.value.set(fill[0], fill[1], fill[2]);
    u.uEdge.value.set(edge[0], edge[1], edge[2]);
    u.uCore.value.set(core[0], core[1], core[2]);
    u.uHalf.value.set(halfWidth, length * 0.5);
    u.uInner.value = 0;
    u.uArcHalf.value = Math.PI;
    u.uProgress.value = progress;
    slot.mesh.position.set(x + dirX * length * 0.5, GROUND_Y, z + dirZ * length * 0.5);
    slot.mesh.rotation.y = Math.atan2(dirX, dirZ);
    slot.mesh.scale.set(halfWidth, 1, length * 0.5);
    slot.mesh.visible = true;
  }

  function drawTelegraph(t) {
    if (!t) return;
    const progress = t.progress > 0 ? (t.progress < 1 ? t.progress : 1) : 0;
    if (t.type === 'fan') {
      const slot = shapes.take();
      if (!slot) return;
      // 朝向约定与逻辑层一致：forward = (-sin yaw, -cos yaw)
      setPolar(
        slot,
        t.x,
        t.z,
        t.outer,
        t.inner,
        t.arcDeg * 0.5 * DEG,
        -Math.sin(t.yaw),
        -Math.cos(t.yaw),
        progress,
        COLOR.warnFill,
        COLOR.warnEdge,
        COLOR.warnCore,
      );
    } else if (t.type === 'lane') {
      const slot = shapes.take();
      if (!slot) return;
      setRect(
        slot,
        t.x,
        t.z,
        t.dirX,
        t.dirZ,
        t.width * 0.5,
        t.length,
        progress,
        COLOR.warnFill,
        COLOR.warnEdge,
        COLOR.warnCore,
      );
    } else if (t.type === 'circle') {
      const slot = shapes.take();
      if (!slot) return;
      setPolar(slot, t.x, t.z, t.radius, 0, Math.PI, 0, 1, progress, COLOR.warnFill, COLOR.warnEdge, COLOR.warnCore);
    } else if (t.type === 'lines') {
      // 两条相对的直线，绕 Boss；宽度 = 光束的伤害半宽
      const half = B.moves.beam.halfWidth;
      for (let i = 0; i < 2; i++) {
        const slot = shapes.take();
        if (!slot) return;
        const a = i === 0 ? t.angle : t.angle + Math.PI;
        setRect(
          slot,
          t.x,
          t.z,
          -Math.sin(a),
          -Math.cos(a),
          half,
          t.length,
          progress,
          COLOR.warnFill,
          COLOR.warnEdge,
          COLOR.warnCore,
        );
      }
    } else if (t.type === 'points') {
      const points = t.points;
      for (let i = 0; i < points.length; i++) {
        const slot = shapes.take();
        if (!slot) return;
        setPolar(
          slot,
          points[i].x,
          points[i].z,
          t.radius,
          0,
          Math.PI,
          0,
          1,
          progress,
          COLOR.warnFill,
          COLOR.warnEdge,
          COLOR.warnCore,
        );
      }
    }
  }

  /** 熔流预警圈（橙色）与灼烧区（熔岩贴花 + 火苗） */
  function drawHazards(list, dt) {
    let burns = 0;
    for (let i = 0; i < list.length; i++) if (list[i].kind !== 'warn') burns += 1;
    const flameRate = burns > 0 ? 16 / burns : 0;

    for (let i = 0; i < list.length; i++) {
      const hz = list[i];
      if (hz.kind === 'warn') {
        const slot = shapes.take();
        if (!slot) continue;
        const progress = hz.progress > 0 ? (hz.progress < 1 ? hz.progress : 1) : 0;
        setPolar(slot, hz.x, hz.z, hz.radius, 0, Math.PI, 0, 1, progress, COLOR.lavaFill, COLOR.lavaEdge, COLOR.lavaCore);
        continue;
      }

      // 灼烧区：范围 = 半径；最后 0.5 秒淡出
      const slot = lavas.take();
      if (!slot) continue;
      slot.mesh.position.set(hz.x, GROUND_Y - 0.04, hz.z);
      slot.mesh.scale.set(hz.radius, 1, hz.radius);
      slot.u.uTime.value = time;
      slot.u.uFade.value = Math.min(1, Math.max(0, hz.left / 0.5));
      slot.u.uSeed.value = (hz.id % 17) * 1.37;
      slot.mesh.visible = true;

      burnAcc += dt * flameRate;
      let guard = 0;
      while (burnAcc >= 1 && guard < 6) {
        burnAcc -= 1;
        guard += 1;
        const a = rand() * Math.PI * 2;
        const r = Math.sqrt(rand()) * hz.radius * 0.9;
        const fx = hz.x + Math.cos(a) * r;
        const fz = hz.z + Math.sin(a) * r;
        add.spawn({
          cell: 'fire',
          x: fx,
          y: 0.15,
          z: fz,
          vx: (rand() - 0.5) * 0.6,
          vy: 1.4 + rand() * 1.8,
          vz: (rand() - 0.5) * 0.6,
          drag: 1.2,
          size: 0.34 + rand() * 0.3,
          sizeEnd: 0.12,
          life: 0.45 + rand() * 0.45,
          r: 2.0,
          g: 0.85,
          b: 0.16,
          alpha: 0.8,
          rot: rand() * 6.28,
          rotSpeed: (rand() * 2 - 1) * 2,
          fadeOutPow: 1.4,
        });
        // 零星往上飘的火星
        if (rand() < 0.3) {
          add.spawn({
            mode: 'velocity',
            cell: 'spark05',
            x: fx,
            y: 0.3,
            z: fz,
            vx: (rand() - 0.5) * 1.2,
            vy: 2.2 + rand() * 2.4,
            vz: (rand() - 0.5) * 1.2,
            gravity: -0.6,
            drag: 0.8,
            stretch: 0.02,
            size: 0.022,
            life: 0.7 + rand() * 0.6,
            r: COLOR.spark[0],
            g: COLOR.spark[1],
            b: COLOR.spark[2],
            alpha: 1,
          });
        }
      }
    }
    if (burnAcc > 6) burnAcc = 0;
  }

  // ═════════════ 回旋光束 ═════════════

  function drawBeam(bm, dt) {
    const cfg = B.moves.beam;
    const y = cfg.height;
    const start = cfg.startOffset;
    const halfWidth = cfg.halfWidth;
    // 轻微的呼吸：光束不是死的一条线
    const pulse = 1 + 0.06 * Math.sin(time * 41) + 0.04 * Math.sin(time * 17.3);
    const lenA = bm.lenA;
    const lenB = bm.lenB;

    for (let i = 0; i < 2; i++) {
      const a = i === 0 ? bm.angle : bm.angle + Math.PI;
      const len = i === 0 ? lenA : lenB;
      const block = i === 0 ? bm.blockA : bm.blockB;
      const base = i * 3;
      const half = (len - start) * 0.5;
      // 光束被挡得比起点还近时没有可见段；槽位照样每帧重写（长度 0），
      // 否则上一帧的亮带会永远留在原地
      const on = half > 0.05;
      const dx = -Math.sin(a);
      const dz = -Math.cos(a);
      const cx = on ? bossX + dx * (start + len) * 0.5 : bossX;
      const cz = on ? bossZ + dz * (start + len) * 0.5 : bossZ;
      const lenHalf = on ? half : 0;
      // 宽度轴朝向相机：光束从任何角度看都是一条等宽的亮带
      _dir.set(dx, 0, dz);
      _side.set(_cam.x - cx, _cam.y - y, _cam.z - cz).cross(_dir);
      const sl = _side.length();
      if (sl > 1e-5) _side.multiplyScalar(1 / sl);
      else _side.set(1, 0, 0);

      beamSys.spawnAt(base, {
        mode: 'fixed',
        rect: bandRect,
        x: cx,
        y,
        z: cz,
        ax: _side.x,
        ay: _side.y,
        az: _side.z,
        bx: dx,
        by: 0,
        bz: dz,
        size: on ? halfWidth * 3.0 * pulse : 0,
        len: lenHalf,
        life: 1e6,
        r: COLOR.beamGlow[0],
        g: COLOR.beamGlow[1],
        b: COLOR.beamGlow[2],
        alpha: 0.5,
      });
      beamSys.spawnAt(base + 1, {
        mode: 'fixed',
        rect: bandRect,
        x: cx,
        y,
        z: cz,
        ax: _side.x,
        ay: _side.y,
        az: _side.z,
        bx: dx,
        by: 0,
        bz: dz,
        size: on ? halfWidth * 1.35 * pulse : 0,
        len: lenHalf,
        life: 1e6,
        r: COLOR.beamMid[0],
        g: COLOR.beamMid[1],
        b: COLOR.beamMid[2],
        alpha: 0.95,
      });
      beamSys.spawnAt(base + 2, {
        mode: 'fixed',
        rect: bandRect,
        x: cx,
        y,
        z: cz,
        ax: _side.x,
        ay: _side.y,
        az: _side.z,
        bx: dx,
        by: 0,
        bz: dz,
        size: on ? halfWidth * 0.55 * pulse : 0,
        len: lenHalf,
        life: 1e6,
        r: COLOR.beamCore[0],
        g: COLOR.beamCore[1],
        b: COLOR.beamCore[2],
        alpha: 1,
      });

      // 末端：被柱子 / 墙挡住的那一端加一个亮点
      const ex = on ? bossX + dx * len : bossX;
      const ez = on ? bossZ + dz * len : bossZ;
      beamSys.spawnAt(8 + i, {
        cell: 'glow',
        x: ex,
        y,
        z: ez,
        size: on && block ? 0.85 * pulse : 0,
        life: 1e6,
        r: 2.4,
        g: 1.5,
        b: 0.6,
        alpha: 1,
      });
      beamSys.spawnAt(10 + i, {
        cell: 'star',
        x: ex,
        y,
        z: ez,
        size: on ? 0.5 * pulse : 0,
        life: 1e6,
        r: 2.2,
        g: 1.7,
        b: 1.0,
        alpha: 0.9,
      });
      if (!on) continue;

      // 沿途地面的灼痕：一条暗痕（慢慢熄灭）+ 一条短命的亮痕（刚扫过）
      beamTrailAcc += dt * 8;
      while (beamTrailAcc >= 1) {
        beamTrailAcc -= 1;
        for (let k = 0; k < 2; k++) {
          const t = k === 0 ? rand() : 0.55 + 0.45 * rand();
          const dist = start + (len - start) * t;
          const px = bossX + dx * dist;
          const pz = bossZ + dz * dist;
          const ra = rand() * Math.PI * 2;
          const ca = Math.cos(ra);
          const sa = Math.sin(ra);
          spawnDecal({
            mode: 'fixed',
            cell: 'scorch',
            x: px,
            y: DECAL_Y,
            z: pz,
            ax: ca,
            ay: 0,
            az: sa,
            bx: -sa,
            by: 0,
            bz: ca,
            size: 0.85,
            len: 0.85,
            life: 1.6,
            r: 0.05,
            g: 0.035,
            b: 0.025,
            alpha: 0.6,
            fadeOutStart: 0.35,
          });
          spawnDecal({
            mode: 'fixed',
            cell: 'scorch',
            x: px,
            y: DECAL_Y + 0.01,
            z: pz,
            ax: ca,
            ay: 0,
            az: sa,
            bx: -sa,
            by: 0,
            bz: ca,
            size: 0.6,
            len: 0.6,
            life: 0.42,
            r: 1.5,
            g: 0.55,
            b: 0.1,
            alpha: 0.55,
            fadeOutStart: 0.2,
          });
        }
      }
    }
    if (beamTrailAcc > 4) beamTrailAcc = 0;

    // 起点辉光：光束从机身中段发出
    beamSys.spawnAt(6, {
      cell: 'glow',
      x: bossX,
      y,
      z: bossZ,
      size: 1.7 * pulse,
      life: 1e6,
      r: 2.2,
      g: 1.15,
      b: 0.45,
      alpha: 1,
    });
    beamSys.spawnAt(7, {
      cell: 'flare',
      x: bossX,
      y,
      z: bossZ,
      size: 1.1 * pulse,
      life: 1e6,
      r: 2.6,
      g: 2.2,
      b: 1.6,
      alpha: 0.9,
    });

    // 光束的照明：点光池里的灯是「闪一下就衰减」，所以隔一会儿补一次
    beamLightAcc -= dt;
    if (beamLightAcc <= 0) {
      beamLightAcc = 1.0;
      flashLight(bossX, y + 1.2, bossZ, 0xff8a3c, 42, 2.6, 22);
    }
    beamOn = true;
  }

  function stopBeam() {
    if (!beamOn) return;
    beamSys.clear();
    beamOn = false;
    beamTrailAcc = 0;
    beamLightAcc = 0;
  }

  // ═════════════ 钻头冲撞：身后的地面火花与烟尘 ═════════════

  function drawChargeTrail(b, dt) {
    const m = b.charge;
    if (!m || b.mode !== 'active') return;
    const dx = m.dirX;
    const dz = m.dirZ;
    // 侧向（垂直于冲撞方向）
    const sx = -dz;
    const sz = dx;

    chargeSparkAcc += dt * 70;
    let guard = 0;
    while (chargeSparkAcc >= 1 && guard < 8) {
      chargeSparkAcc -= 1;
      guard += 1;
      const side = (rand() - 0.5) * 4.4;
      const back = 1.2 + rand() * 2.2;
      add.spawn({
        mode: 'velocity',
        cell: ['spark05', 'spark07'][(rand() * 2) | 0],
        x: bossX - dx * back + sx * side,
        y: 0.06 + rand() * 0.2,
        z: bossZ - dz * back + sz * side,
        vx: -dx * (3 + rand() * 6) + sx * (rand() - 0.5) * 4,
        vy: 1 + rand() * 3.4,
        vz: -dz * (3 + rand() * 6) + sz * (rand() - 0.5) * 4,
        gravity: 11,
        drag: 1.2,
        stretch: 0.03,
        size: 0.026 + rand() * 0.02,
        life: 0.25 + rand() * 0.35,
        r: COLOR.spark[0],
        g: COLOR.spark[1],
        b: COLOR.spark[2],
        alpha: 1,
        floorY: 0.02,
      });
    }
    if (chargeSparkAcc > 8) chargeSparkAcc = 0;

    chargeDustAcc += dt * 26;
    guard = 0;
    while (chargeDustAcc >= 1 && guard < 4) {
      chargeDustAcc -= 1;
      guard += 1;
      const side = (rand() - 0.5) * 4.2;
      alpha.spawn({
        cell: rand() < 0.5 ? 'smoke03' : 'smoke06',
        x: bossX - dx * (1.6 + rand() * 1.6) + sx * side,
        y: 0.25 + rand() * 0.3,
        z: bossZ - dz * (1.6 + rand() * 1.6) + sz * side,
        vx: -dx * (1 + rand() * 2) + sx * (rand() - 0.5) * 1.2,
        vy: 0.5 + rand() * 0.9,
        vz: -dz * (1 + rand() * 2) + sz * (rand() - 0.5) * 1.2,
        drag: 1.4,
        size: 0.6 + rand() * 0.4,
        sizeEnd: 1.6 + rand() * 0.6,
        life: 0.7 + rand() * 0.5,
        r: COLOR.dust[0],
        g: COLOR.dust[1],
        b: COLOR.dust[2],
        alpha: 0.32,
        fadeIn: 0.12,
        rot: rand() * 6.28,
        rotSpeed: (rand() * 2 - 1) * 0.8,
      });
    }
    if (chargeDustAcc > 4) chargeDustAcc = 0;
  }

  // ═════════════ 持续型发射器 ═════════════

  /** 登场：井口蒸汽向上涌 + 橙光从井里照出 + 烟尘与火花 */
  function updateIntro(dt) {
    if (intro.left <= 0) return;
    intro.left -= dt;

    // 蒸汽（往上涌）
    intro.acc += dt * 24;
    let guard = 0;
    while (intro.acc >= 1 && guard < 5) {
      intro.acc -= 1;
      guard += 1;
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * wellR * 0.95;
      alpha.spawn({
        cell: rand() < 0.5 ? 'smoke' : 'smoke03',
        x: wellX + Math.cos(a) * r,
        y: 0.15 + rand() * 0.4,
        z: wellZ + Math.sin(a) * r,
        vx: Math.cos(a) * 0.5,
        vy: 2.6 + rand() * 3.2,
        vz: Math.sin(a) * 0.5,
        drag: 0.5,
        size: 0.8 + rand() * 0.6,
        sizeEnd: 2.4 + rand() * 1.2,
        life: 1.3 + rand() * 0.9,
        r: COLOR.steam[0],
        g: COLOR.steam[1],
        b: COLOR.steam[2],
        alpha: 0.26,
        fadeIn: 0.15,
        rot: rand() * 6.28,
        rotSpeed: (rand() * 2 - 1) * 0.6,
      });
    }
    if (intro.acc > 5) intro.acc = 0;

    // 橙光：加色光斑从井里往上冒（不依赖场景灯光）
    intro.acc += dt * 11;
    guard = 0;
    while (intro.acc >= 1 && guard < 3) {
      intro.acc -= 1;
      guard += 1;
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * wellR * 0.9;
      add.spawn({
        cell: 'glow',
        x: wellX + Math.cos(a) * r,
        y: 0.2 + rand() * 0.5,
        z: wellZ + Math.sin(a) * r,
        vx: 0,
        vy: 1.6 + rand() * 2.2,
        vz: 0,
        drag: 0.6,
        size: 1.1 + rand() * 0.8,
        sizeEnd: 2.2,
        life: 0.8 + rand() * 0.5,
        r: 1.5,
        g: 0.55,
        b: 0.1,
        alpha: 0.55,
        fadeIn: 0.2,
        fadeOutStart: 0.4,
      });
    }
    if (intro.acc > 3) intro.acc = 0;

    // 盖板边缘的烟尘与火花
    intro.acc += dt * 14;
    guard = 0;
    while (intro.acc >= 1 && guard < 3) {
      intro.acc -= 1;
      guard += 1;
      const a = rand() * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      if (rand() < 0.5) {
        alpha.spawn({
          cell: 'smoke06',
          x: wellX + ca * wellR,
          y: 0.2,
          z: wellZ + sa * wellR,
          vx: ca * (1.2 + rand() * 1.6),
          vy: 0.4 + rand() * 0.8,
          vz: sa * (1.2 + rand() * 1.6),
          drag: 1.4,
          size: 0.7,
          sizeEnd: 1.9,
          life: 1.0 + rand() * 0.6,
          r: COLOR.dust[0],
          g: COLOR.dust[1],
          b: COLOR.dust[2],
          alpha: 0.3,
          fadeIn: 0.12,
          rot: rand() * 6.28,
          rotSpeed: (rand() * 2 - 1) * 0.8,
        });
      } else {
        add.spawn({
          mode: 'velocity',
          cell: 'spark05',
          x: wellX + ca * wellR * (0.8 + rand() * 0.3),
          y: 0.1,
          z: wellZ + sa * wellR * (0.8 + rand() * 0.3),
          vx: ca * (1 + rand() * 4),
          vy: 4 + rand() * 6,
          vz: sa * (1 + rand() * 4),
          gravity: 12,
          drag: 0.8,
          stretch: 0.03,
          size: 0.028,
          life: 0.5 + rand() * 0.5,
          r: COLOR.spark[0],
          g: COLOR.spark[1],
          b: COLOR.spark[2],
          alpha: 1,
          floorY: 0.02,
        });
      }
    }
    if (intro.acc > 3) intro.acc = 0;

    // 井里的橙光：开场最亮，随 Boss 升起慢慢变暗；隔一会儿补一次保持住
    intro.lightAcc -= dt;
    if (intro.lightAcc <= 0) {
      intro.lightAcc = 0.9;
      flashLight(wellX, 0.9, wellZ, 0xff7a2a, 120, 2.4, 22);
    }
  }

  /** 转阶段：机体表面连环小爆炸 */
  function updateShift(dt) {
    if (shift.left <= 0) return;
    shift.left -= dt;
    shift.acc += dt * 9;
    let guard = 0;
    while (shift.acc >= 1 && guard < 3) {
      shift.acc -= 1;
      guard += 1;
      const a = rand() * Math.PI * 2;
      const r = bossRadius * (0.6 + rand() * 0.45);
      explodeSmall(bossX + Math.cos(a) * r, 0.8 + rand() * (bossHeight - 1.6), bossZ + Math.sin(a) * r, 0.8 + rand() * 0.5);
      shake(0.12);
    }
    if (shift.acc > 3) shift.acc = 0;
  }

  /** 击败之后：橙色余烬飘落 */
  function updateEmbers(dt) {
    if (embers.left <= 0) return;
    embers.left -= dt;
    embers.acc += dt * 24;
    let guard = 0;
    while (embers.acc >= 1 && guard < 5) {
      embers.acc -= 1;
      guard += 1;
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * 7;
      add.spawn({
        mode: 'velocity',
        cell: rand() < 0.5 ? 'spark05' : 'star',
        x: embers.x + Math.cos(a) * r,
        y: 3 + rand() * 6.5,
        z: embers.z + Math.sin(a) * r,
        vx: (rand() - 0.5) * 0.8,
        vy: -0.5 - rand() * 1.0,
        vz: (rand() - 0.5) * 0.8,
        gravity: 0.25,
        drag: 0.4,
        stretch: 0.012,
        size: 0.05 + rand() * 0.05,
        life: 2.4 + rand() * 1.8,
        r: COLOR.spark[0],
        g: COLOR.spark[1],
        b: COLOR.spark[2],
        alpha: 1,
        fadeIn: 0.08,
        floorY: 0.03,
      });
    }
    if (embers.acc > 5) embers.acc = 0;
  }

  // ═════════════ 事件 ═════════════

  function onIntroStart(ev) {
    // 跳过演出时只给一小段
    intro.left = ev.skip ? 0.6 : (ev.duration || B.introTime) * 0.85;
    intro.acc = 0;
    intro.lightAcc = 0;
    flashLight(wellX, 0.9, wellZ, 0xff7a2a, 150, 1.2, 24);
    // 盖板被顶开：一圈尘 + 一次震屏
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + rand() * 0.3;
      alpha.spawn({
        cell: i % 2 ? 'smoke03' : 'smoke06',
        x: wellX + Math.cos(a) * wellR,
        y: 0.25,
        z: wellZ + Math.sin(a) * wellR,
        vx: Math.cos(a) * (2 + rand() * 2),
        vy: 0.6 + rand(),
        vz: Math.sin(a) * (2 + rand() * 2),
        drag: 1.6,
        size: 0.9,
        sizeEnd: 2.4,
        life: 1.2 + rand() * 0.6,
        r: COLOR.dust[0],
        g: COLOR.dust[1],
        b: COLOR.dust[2],
        alpha: 0.34,
        fadeIn: 0.1,
        rot: rand() * 6.28,
        rotSpeed: (rand() * 2 - 1) * 0.8,
      });
    }
    shake(0.4);
  }

  function onRoar(ev) {
    const k = ev.strength > 0 ? ev.strength : 1;
    shockRing(ev.x, ev.z, 2.5, 17, 0.75, 0.85);
    shockRing(ev.x, ev.z, 1.5, 11, 0.5, 0.6);
    // 贴地向外推开的尘
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2 + rand() * 0.2;
      alpha.spawn({
        cell: i % 2 ? 'smoke03' : 'smoke06',
        x: ev.x + Math.cos(a) * 3,
        y: 0.3,
        z: ev.z + Math.sin(a) * 3,
        vx: Math.cos(a) * (5 + rand() * 3),
        vy: 0.5 + rand() * 0.8,
        vz: Math.sin(a) * (5 + rand() * 3),
        drag: 2.2,
        size: 0.9,
        sizeEnd: 2.6,
        life: 0.9 + rand() * 0.5,
        r: COLOR.dust[0],
        g: COLOR.dust[1],
        b: COLOR.dust[2],
        alpha: 0.3,
        fadeIn: 0.1,
        rot: rand() * 6.28,
        rotSpeed: (rand() * 2 - 1) * 0.8,
      });
    }
    flashLight(ev.x, 3, ev.z, 0xff8a3c, 90 * k, 0.5, 20);
    shake(0.55 * k);
  }

  function onSlam(ev) {
    const radius = ev.radius > 0 ? ev.radius : B.moves.slam.radius;
    // 冲击波正好扩到伤害半径
    shockRing(ev.x, ev.z, 1.5, radius, 0.42, 0.95);
    shockRing(ev.x, ev.z, 1.0, radius * 0.7, 0.3, 0.6);

    // 环形裂纹：几秒后淡出
    const index = crackCursor;
    crackCursor = (crackCursor + 1) % crackState.length;
    const slot = cracks.slots[index];
    const st = crackState[index];
    st.active = true;
    st.age = 0;
    st.life = 4.5;
    slot.mesh.position.set(ev.x, GROUND_Y - 0.05, ev.z);
    slot.mesh.scale.set(radius, 1, radius);
    slot.u.uSeed.value = rand() * 40;
    slot.u.uFade.value = 1;
    slot.u.uHeat.value = 1;
    slot.mesh.visible = true;

    // 砸地掀起的尘
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2 + rand() * 0.25;
      alpha.spawn({
        cell: i % 2 ? 'smoke03' : 'smoke06',
        x: ev.x + Math.cos(a) * radius * 0.5,
        y: 0.3,
        z: ev.z + Math.sin(a) * radius * 0.5,
        vx: Math.cos(a) * (4 + rand() * 3),
        vy: 0.8 + rand() * 1.2,
        vz: Math.sin(a) * (4 + rand() * 3),
        drag: 2,
        size: 1.0,
        sizeEnd: 2.8,
        life: 1.0 + rand() * 0.6,
        r: COLOR.dust[0],
        g: COLOR.dust[1],
        b: COLOR.dust[2],
        alpha: 0.34,
        fadeIn: 0.1,
        rot: rand() * 6.28,
        rotSpeed: (rand() * 2 - 1) * 0.8,
      });
    }
    sparkBurst(ev.x, 0.3, ev.z, 18, 5, 13, 0.25, 0.6, COLOR.spark, _up, 0.9);
    flashLight(ev.x, 0.9, ev.z, 0xff8a3c, 110, 0.4, 18);
    shake(0.6);
  }

  function onEruption(ev) {
    const radius = ev.radius > 0 ? ev.radius : B.moves.eruption.radius;
    const life = B.moves.eruption.columnTime;
    const y = COLUMN_HEIGHT * 0.5;
    // 熔柱：亮橙白核心 + 外层（竖直的带，朝向相机）
    _dir.set(0, 1, 0);
    _side.set(_cam.x - ev.x, 0, _cam.z - ev.z);
    const sl = _side.length();
    if (sl > 1e-5) _side.multiplyScalar(1 / sl);
    else _side.set(1, 0, 0);
    // 三层：外焰 / 中焰 / 白热核心。核心给到 1.9 会整条烧成纯白（过曝占比超过 3%），
    // 压到 1.45 仍然是全场最亮的东西，但柱身的层次和后面的 Boss 都还看得清。
    // 贴图（star 中心那条竖带）里真正发亮的只有中间两成，所以「可见宽度 ≈ 0.2 × 2w」。
    // 外焰 / 中焰按这个系数放宽到 1.4 米 / 0.7 米，柱身才像一根柱子而不是一道光；
    // 白热核心的宽度和亮度不动 —— 它是过曝的主要来源（截图自查上限 3%）。
    const layers = [
      { w: radius * 1.0, r: 1.0, g: 0.28, b: 0.05, a: 0.5 },
      { w: radius * 0.7, r: 1.0, g: 0.36, b: 0.07, a: 0.7 },
      { w: radius * 0.16, r: 1.45, g: 0.92, b: 0.42, a: 0.8 },
    ];
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      add.spawn({
        mode: 'fixed',
        rect: columnRect,
        x: ev.x,
        y,
        z: ev.z,
        ax: _side.x,
        ay: 0,
        az: _side.z,
        bx: 0,
        by: 1,
        bz: 0,
        size: l.w,
        sizeEnd: l.w * 0.35,
        len: COLUMN_HEIGHT * 0.5,
        lenEnd: COLUMN_HEIGHT * 0.62,
        life,
        r: l.r,
        g: l.g,
        b: l.b,
        alpha: l.a,
        fadeOutStart: 0.45,
      });
    }
    // 地面白热：只做「喷出来的那一下」的提亮。半径 2.5 米的圈离相机常常只有 5 米，
    // 这片光在屏幕上能有半个画面宽 —— 亮度给高了会把主角和 Boss 一起吃掉（过曝超过 3%）。
    add.spawn({
      cell: 'flare',
      x: ev.x,
      y: 0.5,
      z: ev.z,
      size: radius * 1.0,
      sizeEnd: radius * 1.45,
      life: 0.16,
      r: 1.1,
      g: 0.7,
      b: 0.3,
      alpha: 0.6,
    });
    // 上升的火焰
    for (let i = 0; i < 24; i++) {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * radius * 0.8;
      add.spawn({
        cell: 'fire',
        x: ev.x + Math.cos(a) * r,
        y: 0.2 + rand() * 0.6,
        z: ev.z + Math.sin(a) * r,
        vx: Math.cos(a) * 0.8,
        vy: 3.5 + rand() * 5,
        vz: Math.sin(a) * 0.8,
        drag: 1.6,
        size: 0.6 + rand() * 0.5,
        sizeEnd: 0.25,
        life: 0.5 + rand() * 0.45,
        r: 1.3,
        g: 0.55,
        b: 0.11,
        alpha: 0.7,
        rot: rand() * 6.28,
        rotSpeed: (rand() * 2 - 1) * 2.4,
        fadeOutPow: 1.4,
      });
    }
    // 飞溅的熔滴（带重力，落地会弹）
    for (let i = 0; i < 18; i++) {
      const a = rand() * Math.PI * 2;
      const out = 1.5 + rand() * 5;
      add.spawn({
        mode: 'velocity',
        cell: ['spark05', 'spark07', 'star'][(rand() * 3) | 0],
        x: ev.x + Math.cos(a) * radius * 0.4,
        y: 0.4,
        z: ev.z + Math.sin(a) * radius * 0.4,
        vx: Math.cos(a) * out,
        vy: 6 + rand() * 7,
        vz: Math.sin(a) * out,
        gravity: 14,
        drag: 0.6,
        stretch: 0.035,
        size: 0.04 + rand() * 0.03,
        life: 0.9 + rand() * 0.6,
        r: 2.2,
        g: 1.0,
        b: 0.25,
        alpha: 1,
        floorY: 0.02,
      });
    }
    flashLight(ev.x, 1.4, ev.z, 0xff7a2a, 55, 0.5, 15);
    shake(0.25);
  }

  function onBurn(ev) {
    // 灼烧结算：被烧到的地方再窜一下火
    const a = rand() * Math.PI * 2;
    add.spawn({
      cell: 'fire',
      x: ev.x,
      y: 0.3,
      z: ev.z,
      vx: Math.cos(a) * 0.6,
      vy: 2.2,
      vz: Math.sin(a) * 0.6,
      drag: 1.2,
      size: 0.6,
      sizeEnd: 0.2,
      life: 0.4,
      r: 2.2,
      g: 1.0,
      b: 0.2,
      alpha: 0.8,
      rot: rand() * 6.28,
    });
  }

  /** 撞碎柱子：大量混凝土碎块 + 尘云 + 强震屏 */
  function onPillarDestroyed(ev) {
    for (let i = 0; i < 26; i++) {
      const a = rand() * Math.PI * 2;
      const r = rand() * 1.1;
      const speed = 2 + rand() * 7;
      const scale = 0.6 + rand() * 1.5;
      chunks.spawn({
        x: ev.x + Math.cos(a) * r,
        y: 0.3 + rand() * 3.6,
        z: ev.z + Math.sin(a) * r,
        vx: ev.dirX * speed * (0.4 + rand()) + Math.cos(a) * 2.2,
        vy: 1.5 + rand() * 5.5,
        vz: ev.dirZ * speed * (0.4 + rand()) + Math.sin(a) * 2.2,
        rotX: rand() * 6.28,
        rotY: rand() * 6.28,
        rotZ: rand() * 6.28,
        spinX: (rand() - 0.5) * 10,
        spinY: (rand() - 0.5) * 10,
        spinZ: (rand() - 0.5) * 10,
        scale,
        radius: 0.3 * scale * 0.75,
        life: 3.2 + rand() * 2.2,
      });
    }
    // 尘云：柱脚一大团 + 沿冲撞方向被推出去的一串
    smokePuff(ev.x, 0.6, ev.z, 12, 1.2, 0.42, COLOR.dust, 0.9, 1.0);
    for (let i = 0; i < 10; i++) {
      const t = 0.5 + rand() * 3.5;
      alpha.spawn({
        cell: i % 2 ? 'smoke03' : 'smoke06',
        x: ev.x + ev.dirX * t + (rand() - 0.5) * 2,
        y: 0.4 + rand() * 1.6,
        z: ev.z + ev.dirZ * t + (rand() - 0.5) * 2,
        vx: ev.dirX * (2 + rand() * 3),
        vy: 0.6 + rand() * 1.2,
        vz: ev.dirZ * (2 + rand() * 3),
        drag: 1.6,
        size: 1.2,
        sizeEnd: 3.2,
        life: 1.3 + rand() * 0.8,
        r: COLOR.dust[0],
        g: COLOR.dust[1],
        b: COLOR.dust[2],
        alpha: 0.36,
        fadeIn: 0.1,
        rot: rand() * 6.28,
        rotSpeed: (rand() * 2 - 1) * 0.7,
      });
    }
    _v.set(ev.dirX, 0.4, ev.dirZ);
    sparkBurst(ev.x, 1.4, ev.z, 22, 5, 14, 0.25, 0.6, COLOR.sparkHot, _v, 0.9, 0.035, 0.035);
    flashLight(ev.x, 1.6, ev.z, 0xffb060, 110, 0.3, 16);
    shake(0.9);
  }

  function onPillarHit(ev) {
    _v.set(ev.dirX, 0.4, ev.dirZ);
    sparkBurst(ev.x, 1.6, ev.z, 14, 5, 13, 0.2, 0.5, COLOR.spark, _v, 1.0);
    shake(0.5);
  }

  function onWallHit(ev) {
    _v.set(-ev.dirX, 0.5, -ev.dirZ);
    sparkBurst(ev.x, 1.4, ev.z, 20, 5, 14, 0.2, 0.55, COLOR.sparkHot, _v, 0.9, 0.032, 0.034);
    smokePuff(ev.x, 0.8, ev.z, 6, 1.0, 0.34, COLOR.dust, 0.7, 0.8);
    flashLight(ev.x, 1.4, ev.z, 0xffb060, 80, 0.22, 13);
    shake(0.5);
  }

  function onChargeHit(ev) {
    _v.set(-ev.dirX, 0.6, -ev.dirZ);
    const count = ev.blocked ? 8 : 18;
    sparkBurst(ev.x, 1.1, ev.z, count, 5, 13, 0.2, 0.5, COLOR.sparkHot, _v, 0.9);
    flashLight(ev.x, 1.2, ev.z, 0xffb060, 60, 0.16, 10);
    if (!ev.blocked) shake(0.35);
  }

  function onBeamPillar(ev) {
    const y = B.moves.beam.height;
    _v.set(ev.x - bossX, 0.5, ev.z - bossZ);
    sparkBurst(ev.x, y, ev.z, 14, 4, 12, 0.2, 0.5, COLOR.sparkHot, _v, 1.2);
    add.spawn({
      cell: 'flare',
      x: ev.x,
      y,
      z: ev.z,
      size: 1.1,
      sizeEnd: 1.8,
      life: 0.14,
      r: 2.6,
      g: 2.0,
      b: 1.2,
      alpha: 1,
    });
    flashLight(ev.x, y + 0.4, ev.z, 0xffb060, 55, 0.2, 11);
  }

  /** 命中 Boss：核心更亮更多，钻头偏冷较少，无敌期间只有少量火星 */
  function onPartHit(ev, invulnerable) {
    const part = ev.part;
    const armored = invulnerable || part === 'armor';
    // 火花朝外（从机身中心指向命中点）
    _v.set(ev.x - bossX, ev.y - 1.5, ev.z - bossZ);
    const len = _v.length();
    if (len > 1e-4) _v.multiplyScalar(1 / len);
    else _v.set(0, 1, 0);

    if (armored) {
      sparkBurst(ev.x, ev.y, ev.z, 3, 3, 7, 0.12, 0.28, COLOR.sparkDim, _v, 0.8, 0.02, 0.02);
      return;
    }
    if (part === 'core') {
      sparkBurst(ev.x, ev.y, ev.z, 16, 5, 14, 0.2, 0.5, COLOR.sparkHot, _v, 0.7, 0.034, 0.034);
      add.spawn({
        cell: 'flare',
        x: ev.x,
        y: ev.y,
        z: ev.z,
        size: 0.9,
        sizeEnd: 1.5,
        life: 0.1,
        r: 2.8,
        g: 2.2,
        b: 1.2,
        alpha: 1,
      });
      flashLight(ev.x, ev.y, ev.z, 0xffc070, 34, 0.14, 9);
      return;
    }
    if (part === 'drill') {
      sparkBurst(ev.x, ev.y, ev.z, 5, 4, 10, 0.15, 0.35, COLOR.sparkCold, _v, 0.8, 0.024, 0.024);
      return;
    }
    sparkBurst(ev.x, ev.y, ev.z, 9, 4, 11, 0.18, 0.42, COLOR.spark, _v, 0.8);
  }

  function onPhaseShift(ev) {
    shift.left = ev.duration > 0 ? ev.duration : B.phaseShiftTime;
    shift.acc = 0;
    // 全场冲击波
    shockRing(ev.x, ev.z, 2, 20, 0.95, 0.9);
    shockRing(ev.x, ev.z, 1.5, 13, 0.6, 0.6);
    flashLight(ev.x, 3, ev.z, 0xff8a3c, 140, 0.6, 26);
    shake(0.35);
  }

  function onDefeatBlastBig(ev) {
    // 全屏白闪：0.3 秒（真实时间）内衰减；峰值只把画面中央推到过曝（见 FLASH_FRAG）
    flashLeft = 0.3;
    flashPeak = 1.1;
    shockRing(ev.x, ev.z, 2, 26, 1.1, 1);
    shockRing(ev.x, ev.z, 1, 17, 0.7, 0.75);
    // 大爆炸
    add.spawn({
      cell: 'flare',
      x: ev.x,
      y: 3,
      z: ev.z,
      size: 4,
      sizeEnd: 7,
      life: 0.22,
      r: 1.7,
      g: 1.35,
      b: 0.9,
      alpha: 1,
    });
    for (let layer = 0; layer < 3; layer++) {
      for (let i = 0; i < 9; i++) {
        randomDir(rand, _v, _up, 0.9);
        const sp = 2 + layer * 2.2 + rand() * 2;
        add.spawn({
          cell: 'fire',
          x: ev.x + _v.x * layer * 0.6,
          y: 3 + _v.y * layer * 0.5,
          z: ev.z + _v.z * layer * 0.6,
          vx: _v.x * sp,
          vy: Math.abs(_v.y) * sp + 1,
          vz: _v.z * sp,
          drag: 2.2,
          size: 1.1 + layer * 0.7,
          sizeEnd: 2.2 + layer * 0.9,
          life: 0.6 + rand() * 0.5 + layer * 0.1,
          r: layer === 0 ? 2.6 : 1.9,
          g: layer === 0 ? 1.8 : 0.65,
          b: layer === 0 ? 0.9 : 0.15,
          alpha: 0.85,
          rot: rand() * 6.28,
          rotSpeed: (rand() * 2 - 1) * 2.2,
          fadeOutPow: 1.5,
        });
      }
    }
    sparkBurst(ev.x, 3, ev.z, 46, 6, 20, 0.4, 1.1, COLOR.sparkHot, _up, 1.0, 0.045, 0.04);
    smokePuff(ev.x, 3.2, ev.z, 16, 1.8, 0.42, COLOR.dust, 1.2, 1.6);
    flashLight(ev.x, 3, ev.z, 0xffb060, 150, 0.9, 32);
    shake(1);
  }

  // ═════════════ 对外接口 ═════════════

  return {
    group,

    /**
     * 消费本帧事件。
     * @param {Array<object>} events
     * @param {object} state 逻辑层状态快照
     */
    handleEvents(events, state) {
      if (!events || events.length === 0) return;
      const b = state && state.boss ? state.boss.boss : null;
      if (state && state.boss) {
        bossX = state.boss.x;
        bossZ = state.boss.z;
        bossRadius = state.boss.radius > 0 ? state.boss.radius : B.radius;
        bossHeight = state.boss.height > 0 ? state.boss.height : B.height;
      }
      const invulnerable = !!(b && b.invulnerable);

      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        switch (ev.type) {
          case EVENT.BOSS_INTRO_START:
            onIntroStart(ev);
            break;
          case EVENT.BOSS_INTRO_END:
            intro.left = 0;
            break;
          case EVENT.BOSS_ROAR:
            onRoar(ev);
            break;
          case EVENT.BOSS_MOVE_START:
            // 冲撞出手：钻头处先炸一把火花
            if (ev.moveId === 'charge') {
              const fx = -Math.sin(ev.yaw);
              const fz = -Math.cos(ev.yaw);
              _v.set(fx, 0.3, fz);
              sparkBurst(ev.x + fx * 4.6, 1.2, ev.z + fz * 4.6, 16, 4, 12, 0.2, 0.45, COLOR.sparkHot, _v, 0.9);
              flashLight(ev.x + fx * 4.6, 1.4, ev.z + fz * 4.6, 0xffb060, 60, 0.2, 11);
            }
            break;
          case EVENT.BOSS_BARRAGE_ROW: {
            // 两门炮的炮口火光
            const side = B.bolt.muzzleSide;
            const fwd = B.bolt.muzzleForward;
            const fx = -Math.sin(ev.yaw);
            const fz = -Math.cos(ev.yaw);
            const sx = Math.cos(ev.yaw);
            const sz = -Math.sin(ev.yaw);
            for (let k = -1; k <= 1; k += 2) {
              const mx = ev.x + fx * fwd + sx * side * k;
              const mz = ev.z + fz * fwd + sz * side * k;
              add.spawn({
                cell: 'muzzle01',
                x: mx,
                y: B.bolt.muzzleHeight,
                z: mz,
                size: 0.7,
                sizeEnd: 1.1,
                life: 0.08,
                r: 2.4,
                g: 1.2,
                b: 0.4,
                alpha: 1,
                rot: rand() * 6.28,
              });
            }
            flashLight(ev.x + fx * fwd, B.bolt.muzzleHeight, ev.z + fz * fwd, 0xff7a2c, 40, 0.12, 12);
            break;
          }
          case EVENT.BOSS_CHARGE_HIT:
            onChargeHit(ev);
            break;
          case EVENT.BOSS_PILLAR_HIT:
            onPillarHit(ev);
            break;
          case EVENT.PILLAR_DESTROYED:
            onPillarDestroyed(ev);
            break;
          case EVENT.BOSS_WALL_HIT:
            onWallHit(ev);
            break;
          case EVENT.BOSS_STUN:
            // 撞晕：机身周围散一把火星
            sparkBurst(ev.x, 2.2, ev.z, 12, 3, 8, 0.2, 0.5, COLOR.spark, _up, 1.0);
            break;
          case EVENT.BOSS_SLAM:
            onSlam(ev);
            break;
          case EVENT.BOSS_ERUPTION:
            onEruption(ev);
            break;
          case EVENT.BOSS_BURN:
            onBurn(ev);
            break;
          case EVENT.BOSS_BEAM_START:
            beamLightAcc = 0;
            flashLight(ev.x, B.moves.beam.height + 1.2, ev.z, 0xff8a3c, 70, 1.2, 22);
            break;
          case EVENT.BOSS_BEAM_PILLAR:
            onBeamPillar(ev);
            break;
          case EVENT.BOSS_BEAM_END:
            stopBeam();
            break;
          case EVENT.BOSS_PART_HIT:
            onPartHit(ev, invulnerable);
            break;
          case EVENT.BOSS_PHASE_SHIFT:
            onPhaseShift(ev);
            break;
          case EVENT.BOSS_PHASE_SHIFT_END:
            shift.left = 0;
            break;
          case EVENT.BOSS_DEFEAT_BLAST:
            explodeSmall(ev.x, ev.y, ev.z, 1.0);
            shake(0.16);
            break;
          case EVENT.BOSS_DEFEAT_BLAST_BIG:
            onDefeatBlastBig(ev);
            break;
          case EVENT.BOSS_DEFEAT_END:
            embers.left = 5;
            embers.acc = 0;
            embers.x = ev.x;
            embers.z = ev.z;
            break;
          case EVENT.DAMAGE:
            // Boss 无敌（登场 / 转阶段 / 击败演出）时这一发不掉血，逻辑层只给 DAMAGE：溅少量火星
            if (ev.blocked === true && ev.entityId === B.id && ev.point) {
              _v.set(ev.point.x - bossX, ev.point.y - 1.5, ev.point.z - bossZ);
              const len = _v.length();
              if (len > 1e-4) _v.multiplyScalar(1 / len);
              else _v.set(0, 1, 0);
              sparkBurst(ev.point.x, ev.point.y, ev.point.z, 3, 3, 7, 0.12, 0.28, COLOR.sparkDim, _v, 0.8, 0.02, 0.02);
            }
            break;
          default:
            // BOSS_MOVE_WINDUP / BOSS_WINDUP_EXTEND / BOSS_MOVE_END / BOSS_RISE / BOSS_SUMMON /
            // BOSS_ERUPTION_WARN / BOSS_STUN_END / BOSS_DEFEAT：地面预警与持续效果都直接读 state，这里不用做事
            break;
        }
      }
    },

    /**
     * @param {number} dt 表现层帧时间（已乘慢动作倍率）
     * @param {object} state 逻辑层状态快照
     * @param {number} lerp 逻辑插值系数
     * @param {number} [realDt] 墙钟帧时间（不乘慢动作倍率）；全屏白闪按它衰减
     */
    update(dt, state, lerp, realDt) {
      // 卡顿时不要一次补太多
      const step = dt > 0.1 ? 0.1 : dt > 0 ? dt : 0;
      const wall = realDt === undefined ? step : realDt > 0.1 ? 0.1 : realDt > 0 ? realDt : 0;
      time += step;
      const e = camera.matrixWorld.elements;
      _cam.set(e[12], e[13], e[14]);

      const ent = state && state.boss ? state.boss : null;
      const b = ent ? ent.boss : null;
      if (ent) {
        const k = lerp > 0 ? (lerp < 1 ? lerp : 1) : 0;
        bossX = ent.prevX + (ent.x - ent.prevX) * k;
        bossZ = ent.prevZ + (ent.z - ent.prevZ) * k;
        bossRadius = ent.radius > 0 ? ent.radius : B.radius;
        bossHeight = ent.height > 0 ? ent.height : B.height;
      }

      shapes.begin();
      lavas.begin();
      if (b) {
        drawTelegraph(b.telegraph);
        drawHazards(b.hazards, step);
        if (b.beam) drawBeam(b.beam, step);
        else stopBeam();
        drawChargeTrail(b, step);
      } else {
        stopBeam();
      }
      shapes.end();
      lavas.end();

      updateIntro(step);
      updateShift(step);
      updateEmbers(step);
      rings.update(step);

      // 裂纹：余热冷却，最后 1.2 秒淡出
      for (let i = 0; i < crackState.length; i++) {
        const st = crackState[i];
        if (!st.active) continue;
        st.age += step;
        const t = st.age / st.life;
        const slot = cracks.slots[i];
        if (t >= 1) {
          st.active = false;
          slot.mesh.visible = false;
          continue;
        }
        slot.u.uHeat.value = Math.max(0, 1 - st.age / 1.4);
        slot.u.uFade.value = Math.min(1, (1 - t) * (st.life / 1.2));
      }

      // 全屏白闪：按墙钟时间在 0.3 秒内衰减（不跟着演出慢动作一起变慢，否则会白上近 1 秒）
      if (flashLeft > 0) {
        flashLeft -= wall;
        if (flashLeft <= 0) {
          flashLeft = 0;
          flashMaterial.uniforms.uIntensity.value = 0;
          flashMesh.visible = false;
        } else {
          const k = flashLeft / 0.3;
          flashMaterial.uniforms.uIntensity.value = flashPeak * k * k;
          flashMesh.visible = true;
        }
      }

      beamSys.update(step, camera);
      add.update(step, camera);
      alpha.update(step, camera);
      decal.update(step, camera);
      chunks.update(step, surfaceAt);
    },

    /** 调试计数（截图脚本读） */
    counts() {
      const shapesActive = shapes.activeCount();
      const lavasActive = lavas.activeCount();
      const cracksActive = cracks.activeCount();
      const ringsActive = rings.activeCount();
      const particles = add.active + alpha.active + decal.active + beamSys.active;
      return {
        /** 当前在画的东西总数 */
        active: particles + chunks.active + shapesActive + lavasActive + cracksActive + ringsActive,
        /** 所有对象池的容量之和 */
        pooled: add.capacity + alpha.capacity + decal.capacity + beamSys.capacity + chunks.capacity + shapes.slots.length + lavas.slots.length + cracks.slots.length + rings.rings.length,
        add: add.active,
        alpha: alpha.active,
        decal: decal.active,
        beam: beamSys.active,
        chunks: chunks.active,
        shapes: shapesActive,
        lava: lavasActive,
        cracks: cracksActive,
        rings: ringsActive,
        flash: flashLeft > 0 ? 1 : 0,
      };
    },

    /** 重开 / 切场景：清掉所有进行中的效果（外面的点光池归 combatFx 管，这里不动） */
    clear() {
      add.clear();
      alpha.clear();
      decal.clear();
      beamSys.clear();
      beamOn = false;
      chunks.clear();
      shapes.hideAll();
      lavas.hideAll();
      for (let i = 0; i < crackState.length; i++) {
        crackState[i].active = false;
        cracks.slots[i].mesh.visible = false;
      }
      rings.clear();
      flashLeft = 0;
      flashMaterial.uniforms.uIntensity.value = 0;
      flashMesh.visible = false;
      intro.left = 0;
      intro.acc = 0;
      intro.lightAcc = 0;
      shift.left = 0;
      shift.acc = 0;
      embers.left = 0;
      embers.acc = 0;
      burnAcc = 0;
      beamTrailAcc = 0;
      beamLightAcc = 0;
      chargeSparkAcc = 0;
      chargeDustAcc = 0;
      decalCursor = 0;
      crackCursor = 0;
    },

    dispose() {
      scene.remove(group);
      add.dispose();
      alpha.dispose();
      decal.dispose();
      beamSys.dispose();
      chunks.dispose();
      shapes.dispose();
      lavas.dispose();
      cracks.dispose();
      rings.dispose();
      flashGeometry.dispose();
      flashMaterial.dispose();
      chunkGeometry.dispose();
      // 混凝土材质来自材质库（缓存共用），只有退化的那份才是自己的
      if (!libraryMaterial) chunkMaterial.dispose();
    },
  };
}
