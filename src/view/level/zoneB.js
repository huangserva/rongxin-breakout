/**
 * B 区「熔炼厅」正式场景。
 *
 * 碰撞仍然只来自逻辑层的关卡数据；这里只负责「外观贴合碰撞体」：
 *   - 墙、8 根圆柱（熔炉立式罐体）、6 段矮墙（机组 / 管束）、6 段熔池围栏的外观直接由碰撞盒生成；
 *   - 围栏的立柱 / 警示顶杆 / 中杆 / 底杆 / 格栅嵌板全部画在 0.2 米厚的碰撞盒里；
 *   - 陈设只放在贴墙（凸出不超过 0.45 米）、离地 5 米以上的墙面管线、吊顶上，玩家走不到的地方。
 *
 * 材质：地面混凝土、墙面金属面板、罐体 / 熔炉外壳拉丝金属与喷漆金属，全部 PBR，UV 取世界坐标。
 * 配色：整体暖橙（熔液、炉门、观火缝），暗部偏冷（吊顶、桁架、吊轨、起重梁用冷色深灰蓝）。
 *
 * 动态部分（group.userData.update）：
 *   - 熔池：自定义着色器，两层滚动熔岩贴图 + 噪声扰动，贴图自身亮度当「暗壳 / 亮液」遮罩；
 *   - 热浪：池面上方 4 片交叉的上升噪声片（加色混合）；
 *   - 火星：从池面飘升的橙色火星（固定容量的对象池）；
 *   - 蒸汽：4 个蒸汽口间歇喷出的蒸汽（固定容量的对象池）。
 * 低档位：熔池退回静态自发光材质，热浪隐藏，火星与蒸汽按档位降低发射率。 // [ui-audio]
 *
 * 性能：静态几何全部进 StaticBatcher 按材质合并；动态部分只有几个 uniform 和两个固定容量的点云。
 */

import * as THREE from 'three';
import { boxGeometry, cylinderGeometry, floorGeometry, StaticBatcher } from './geometry.js';
import { floorDecalGeometry, makeRand } from './decals.js';
import {
  ZONE_B,
  POOL,
  WALL_HEIGHT,
  CEILING_Y,
  B_CEILING_LAMPS,
  B_POOL_LOOK,
  B_RAIL,
  B_TANK,
  B_FURNACE_SHELLS,
  B_WALL_PIPES,
  B_WINDOWS,
  B_STEAM_VENTS,
  B_WALL_PROPS,
  B_OVERHEAD,
  B_SPARK_CAP,
  B_STEAM_CAP,
} from './plan.js';

const Z = ZONE_B;

const WALL_NAME = { n: '北', s: '南', w: '西', e: '东' };

/** 道具摆放后的世界包围盒（写进报告，方便核对「凸出墙面不超过 0.45 米」） */
function boxOf(box) {
  const r = (v) => Number(v.toFixed(2));
  return [r(box.min.x), r(box.min.y), r(box.min.z), r(box.max.x), r(box.max.y), r(box.max.z)];
}

/** 画质档位：'low' | 'mid' | 'high'（缺省按高档处理） */
function tierOf(quality) {
  const raw = quality && (quality.id || quality.name || quality.tier);
  return raw === 'low' || raw === 'mid' || raw === 'high' ? raw : 'high';
}

// ───────────────────────── 局部几何辅助 ─────────────────────────

function toBufferGeometry(buf) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(buf.nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uv, 2));
  return g;
}

/**
 * 水平圆环（罐体箍环的上下沿、肩台、料斗口沿），UV 取世界坐标 / tile。
 * r0 = 0 时退化成圆盘。
 */
function ringGeometry(cx, cz, r0, r1, y, tile, segments = 28, faceDown = false) {
  const buf = { pos: [], nor: [], uv: [] };
  const t = 1 / tile;
  const ny = faceDown ? -1 : 1;
  const n = [0, ny, 0];
  const vSign = faceDown ? 1 : -1;
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const i0 = [cx + Math.sin(a0) * r0, y, cz + Math.cos(a0) * r0];
    const i1 = [cx + Math.sin(a1) * r0, y, cz + Math.cos(a1) * r0];
    const o0 = [cx + Math.sin(a0) * r1, y, cz + Math.cos(a0) * r1];
    const o1 = [cx + Math.sin(a1) * r1, y, cz + Math.cos(a1) * r1];
    const tris = faceDown ? [i0, o1, o0, i0, i1, o1] : [i0, o0, o1, i0, o1, i1];
    for (const p of tris) {
      buf.pos.push(p[0], p[1], p[2]);
      buf.nor.push(n[0], n[1], n[2]);
      buf.uv.push(p[0] * t, vSign * p[2] * t);
    }
  }
  return toBufferGeometry(buf);
}

/** 沿 Z 方向的水平圆管：中心在 (x, y)，从 z0 到 z1 */
function pipeAlongZ(x, y, z0, z1, r, tile, segments = 16) {
  const geometry = cylinderGeometry({ x: 0, z: 0, r, y0: 0, y1: z1 - z0 }, tile, segments, { cap: false });
  const matrix = new THREE.Matrix4()
    .makeTranslation(x, y, z0)
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  geometry.applyMatrix4(matrix);
  return geometry;
}

/** 沿 X 方向的水平圆管：中心在 (y, z)，从 x0 到 x1 */
function pipeAlongX(x0, x1, y, z, r, tile, segments = 16) {
  const geometry = cylinderGeometry({ x: 0, z: 0, r, y0: 0, y1: x1 - x0 }, tile, segments, { cap: false });
  const matrix = new THREE.Matrix4()
    .makeTranslation(x0, y, z)
    .multiply(new THREE.Matrix4().makeRotationZ(-Math.PI / 2));
  geometry.applyMatrix4(matrix);
  return geometry;
}

// ───────────────────────── 着色器 ─────────────────────────

const LAVA_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

/**
 * 熔液：两层不同速度滚动的熔岩贴图 + 两层噪声扰动 UV。
 * 熔岩贴图自身的亮度当「暗壳 / 亮液」遮罩：暗的地方是冷却的壳，亮的地方是还在流动的熔液。
 * 直接输出线性 HDR 颜色（场景渲染到 HalfFloat 目标，后期统一做色调映射），不加雾。
 */
const LAVA_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform sampler2D uNoise;
  uniform float uTime;
  uniform float uIntensity;
  uniform vec3 uHot;
  uniform vec3 uCrust;
  varying vec3 vWorldPos;

  void main() {
    vec2 p = vWorldPos.xz;
    // 噪声：让暗壳与亮液的边界缓慢蠕动
    float n1 = texture2D(uNoise, p * 0.05 + vec2(uTime * 0.011, uTime * 0.007)).r;
    vec2 warp = (vec2(n1, n1 * 0.5 + 0.25) - 0.5) * 0.22;
    // 两层滚动的熔岩贴图
    vec3 a = texture2D(uMap, p * 0.2 + vec2(uTime * 0.016, uTime * 0.005) + warp).rgb;
    vec3 b = texture2D(uMap, p * 0.31 + vec2(-uTime * 0.012, uTime * 0.019) - warp * 0.7 + 0.41).rgb;
    vec3 lava = mix(a, b, 0.5);
    // 熔岩贴图自身的亮度当「暗壳 / 亮液」遮罩：只有贴图最暗的地方才是冷却的壳
    float lum = dot(lava, vec3(0.3, 0.59, 0.11));
    float liquid = smoothstep(0.0, 0.16, lum + (n1 - 0.5) * 0.1);
    vec3 crust = uCrust * (0.3 + 2.0 * lum);
    vec3 hot = (lava * 2.2 + uHot * 0.5) * uIntensity;
    gl_FragColor = vec4(mix(crust, hot, liquid), 1.0);
  }
`;

const HAZE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** 热浪：两层向上滚动的柔和噪声（MirroredRepeat 平铺），底部贴着熔池最亮，越往上越淡 */
const HAZE_FRAG = /* glsl */ `
  uniform sampler2D uNoise;
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uIntensity;
  varying vec2 vUv;

  void main() {
    float n1 = texture2D(uNoise, vUv * vec2(1.4, 1.1) + vec2(uTime * 0.012, -uTime * 0.16)).r;
    float n2 = texture2D(uNoise, vUv * vec2(2.3, 1.9) + vec2(-uTime * 0.02, -uTime * 0.27)).r;
    float n = n1 * n2;
    float v = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.35, 1.0, vUv.y));
    float h = smoothstep(0.0, 0.22, vUv.x) * (1.0 - smoothstep(0.78, 1.0, vUv.x));
    gl_FragColor = vec4(uColor * (n * v * h * uIntensity), 1.0);
  }
`;

const POINT_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  uniform float uPixelScale;
  uniform float uMaxSize;
  varying float vAlpha;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float dist = -mv.z;
    gl_PointSize = clamp(aSize * uPixelScale / max(dist, 0.1), 1.0, uMaxSize);
    // 贴到镜头上时淡出
    vAlpha = aAlpha * smoothstep(0.4, 1.6, dist);
  }
`;

const POINT_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    float m = texture2D(uMap, gl_PointCoord).r;
    float a = m * vAlpha;
    if (a < 0.003) discard;
    gl_FragColor = vec4(uColor * a, 1.0);
  }
`;

const _viewport = new THREE.Vector4();
/** 点精灵按视口高度换算大小：渲染前从渲染器读当前视口（像素比、后处理目标都算在内） */
function pixelScaleFrom(renderer) {
  renderer.getCurrentViewport(_viewport);
  return Math.max(1, _viewport.w);
}

/**
 * 固定容量的粒子对象池（点云）。粒子不新建不销毁：发射时找一个空闲槽位，寿命到了就回收。
 */
function createParticlePool({ capacity, map, color, maxSize, name, renderOrder }) {
  const positions = new Float32Array(capacity * 3);
  const sizes = new Float32Array(capacity);
  const alphas = new Float32Array(capacity);
  const velocities = new Float32Array(capacity * 3);
  const life = new Float32Array(capacity);
  const maxLife = new Float32Array(capacity);
  const size0 = new Float32Array(capacity);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3, -48), 60);
  const uniforms = {
    uMap: { value: map },
    uColor: { value: color },
    uPixelScale: { value: 1080 },
    uMaxSize: { value: maxSize },
  };
  const material = new THREE.ShaderMaterial({
    name,
    uniforms,
    vertexShader: POINT_VERT,
    fragmentShader: POINT_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    fog: false,
  });
  const points = new THREE.Points(geometry, material);
  points.name = name;
  points.frustumCulled = false;
  points.renderOrder = renderOrder;
  points.onBeforeRender = (renderer) => {
    uniforms.uPixelScale.value = pixelScaleFrom(renderer);
  };
  return {
    points,
    material,
    geometry,
    uniforms,
    positions,
    sizes,
    alphas,
    velocities,
    life,
    maxLife,
    size0,
    capacity,
    emit: 0,
  };
}

/** 从对象池里取第一个空闲的槽位；池满了返回 -1（这一帧就不发射） */
function takeSlot(pool) {
  const { life, capacity } = pool;
  for (let i = 0; i < capacity; i++) {
    if (life[i] <= 0) return i;
  }
  return -1;
}

// ───────────────────────── 场景构建 ─────────────────────────

/**
 * @param {object} options
 * @param {object} options.level 关卡数据
 * @param {object} options.materials 材质库
 * @param {object} options.props 道具工厂
 * @param {object} options.decals 贴花图集
 * @param {object} options.report 统计信息
 * @param {object} [options.quality] 画质档位
 * @param {object} [options.assets] loadAssets 的结果（熔池 / 热浪 / 粒子要直接用贴图）
 * @returns {THREE.Group}
 */
export function buildZoneB({ level, materials, props, decals, report, quality, assets }) {
  const batch = new StaticBatcher();

  /** 自己建的材质 / 贴图，dispose 时统一释放 */
  const ownMaterials = [];
  const ownTextures = [];

  // ── PBR 材质（全部来自材质库）──
  const floorMat = materials.textured('concrete', { color: 0x6f655c });
  const wallMat = materials.textured('wallPanels', { color: 0x9d8b78 });
  const ceilingMat = materials.textured('concrete', { color: 0x252c35 });
  const trussMat = materials.flat('truss', { color: 0x1b232d, metalness: 0.65, roughness: 0.55 });
  const steelMat = materials.textured('brushedMetal', { color: 0x4a3f38 });
  const tankMat = materials.textured('brushedMetal', { color: 0x6a5548 });
  const shellMat = materials.textured('paintedMetal', { color: 0x5d4a3e });
  const unitMat = materials.textured('paintedMetal', { color: 0x7a6452 });
  const grilleMat = materials.textured('grate', { color: 0x6b625c, alphaTest: 0.5 });
  const darkSteel = materials.flat('zoneB-darkSteel', { color: 0x1d232b, metalness: 0.7, roughness: 0.5 });
  const railSteel = materials.flat('zoneB-railSteel', { color: 0x2b3138, metalness: 0.7, roughness: 0.45 });
  const warnYellow = materials.flat('zoneB-warnYellow', { color: 0xd9a21a, metalness: 0.3, roughness: 0.55 });
  const warnBlack = materials.flat('zoneB-warnBlack', { color: 0x131416, metalness: 0.35, roughness: 0.6 });
  const furnaceGlow = materials.emissive(0xff5a12, 3.0);
  const windowGlow = materials.emissive(0xffd2a0, 1.8);
  const lampGlow = materials.emissive(0xffc890, 4.0);
  const ladleGlow = materials.emissive(0xff7a1a, 3.2);

  // ═════════ 地面 / 墙 / 吊顶 ═════════
  batch.add(floorMat, floorGeometry(Z.minX, Z.maxX, Z.minZ, Z.maxZ, 0, 3), null, false);

  for (const c of level.colliders) {
    if (c.zone !== 'B' || c.kind !== 'wall') continue;
    const skip = ['ny', 'py'];
    // 房间外侧的面永远看不到，不生成
    if (c.minX < Z.minX - 0.01) skip.push('nx');
    if (c.maxX > Z.maxX + 0.01) skip.push('px');
    if (c.minZ < Z.minZ - 0.01) skip.push('nz');
    if (c.maxZ > Z.maxZ + 0.01) skip.push('pz');
    batch.add(wallMat, boxGeometry({ ...c, minY: c.y0, maxY: WALL_HEIGHT }, 2, { skip }), null, true);
  }

  // 踢脚线（南 / 北墙让开中间的通道口）
  const skirtH = 0.32;
  const skirtD = 0.06;
  const skirtRuns = [
    [Z.minX, -3, Z.minZ, Z.minZ + skirtD],
    [3, Z.maxX, Z.minZ, Z.minZ + skirtD],
    [Z.minX, -3, Z.maxZ - skirtD, Z.maxZ],
    [3, Z.maxX, Z.maxZ - skirtD, Z.maxZ],
    [Z.minX, Z.minX + skirtD, Z.minZ, Z.maxZ],
    [Z.maxX - skirtD, Z.maxX, Z.minZ, Z.maxZ],
  ];
  for (const [minX, maxX, minZ, maxZ] of skirtRuns) {
    batch.add(steelMat, boxGeometry({ minX, maxX, minY: 0, maxY: skirtH, minZ, maxZ }, 1.5, { skip: ['ny'] }), null, false);
  }

  // 吊顶 + 桁架：冷色深灰蓝，和下面的暖橙形成对比
  batch.add(ceilingMat, floorGeometry(Z.minX, Z.maxX, Z.minZ, Z.maxZ, CEILING_Y, 3, true), null, false);
  for (const z of [-36, -48, -60]) {
    batch.add(
      trussMat,
      boxGeometry({ minX: Z.minX, maxX: Z.maxX, minY: CEILING_Y - 0.7, maxY: CEILING_Y - 0.3, minZ: z - 0.2, maxZ: z + 0.2 }, 1.5),
      null,
      false,
    );
  }
  for (const x of [-11, 0, 11]) {
    batch.add(
      trussMat,
      boxGeometry({ minX: x - 0.2, maxX: x + 0.2, minY: CEILING_Y - 0.95, maxY: CEILING_Y - 0.7, minZ: Z.minZ, maxZ: Z.maxZ }, 1.5),
      null,
      false,
    );
  }

  // ═════════ 8 根圆柱 → 熔炉立式罐体 ═════════
  const T = B_TANK;
  for (const c of level.colliders) {
    if (c.zone !== 'B' || c.type !== 'cyl') continue;
    const { x, z } = c;
    // 裙座
    batch.add(steelMat, cylinderGeometry({ x, z, r: T.skirtR, y0: 0, y1: T.skirtH }, 1.5, 28), null, true);
    // 罐身
    batch.add(tankMat, cylinderGeometry({ x, z, r: T.bodyR, y0: T.skirtH, y1: T.topY }, 1.5, 28, { cap: false }), null, true);
    // 三道箍环：外圈 + 上下沿
    for (const hy of T.hoops) {
      batch.add(steelMat, cylinderGeometry({ x, z, r: T.hoopR, y0: hy, y1: hy + T.hoopH }, 1.5, 28, { cap: false }), null, true);
      batch.add(steelMat, ringGeometry(x, z, T.bodyR, T.hoopR, hy + T.hoopH, 1.5, 28, false), null, false);
      batch.add(steelMat, ringGeometry(x, z, T.bodyR, T.hoopR, hy, 1.5, 28, true), null, false);
    }
    // 观火缝：罐身下部一圈发光
    batch.add(furnaceGlow, cylinderGeometry({ x, z, r: T.bodyR + 0.015, y0: T.glowY0, y1: T.glowY1 }, 1, 28, { cap: false }), null, false);
    // 顶部肩台 + 烟道接进吊顶
    batch.add(steelMat, ringGeometry(x, z, T.flueR, T.bodyR, T.topY, 1.5, 28, false), null, false);
    batch.add(tankMat, cylinderGeometry({ x, z, r: T.flueR, y0: T.topY, y1: CEILING_Y }, 1.5, 20, { cap: false }), null, true);
    batch.add(steelMat, cylinderGeometry({ x, z, r: T.flueR + 0.12, y0: CEILING_Y - 0.3, y1: CEILING_Y }, 1.5, 20, { cap: false }), null, false);
    // 朝熔池一侧的竖管
    const a = Math.atan2(-x, (POOL.minZ + POOL.maxZ) / 2 - z);
    batch.add(
      steelMat,
      cylinderGeometry({ x: x + Math.sin(a) * (T.bodyR + 0.09), z: z + Math.cos(a) * (T.bodyR + 0.09), r: 0.09, y0: T.skirtH, y1: T.topY - 0.4 }, 1, 8, { cap: false }),
      null,
      false,
    );
  }

  // ═════════ 6 段矮墙 → 机组（沿 X）/ 管束（沿 Z） ═════════
  for (const c of level.colliders) {
    if (c.zone !== 'B' || c.kind !== 'lowwall') continue;
    const cx = (c.minX + c.maxX) / 2;
    const cz = (c.minZ + c.maxZ) / 2;
    if (c.maxX - c.minX >= c.maxZ - c.minZ) {
      // 机组：底座 + 顶板 + 三根竖管 + 朝南的状态灯条
      batch.add(unitMat, boxGeometry({ ...c, minY: 0, maxY: 0.8 }, 2), null, true);
      batch.add(
        steelMat,
        boxGeometry({ minX: c.minX + 0.04, maxX: c.maxX - 0.04, minY: 0.8, maxY: 0.94, minZ: c.minZ + 0.04, maxZ: c.maxZ - 0.04 }, 1.5, { skip: ['ny'] }),
        null,
        true,
      );
      for (const dx of [-1.2, 0, 1.2]) {
        batch.add(tankMat, cylinderGeometry({ x: cx + dx, z: cz, r: 0.13, y0: 0.94, y1: 1.12 }, 1, 12), null, true);
      }
      batch.add(
        furnaceGlow,
        boxGeometry({ minX: cx - 0.7, maxX: cx + 0.7, minY: 0.42, maxY: 0.56, minZ: c.maxZ, maxZ: c.maxZ + 0.02 }, 1, { skip: ['nz'] }),
        null,
        false,
      );
    } else {
      // 管束：底座 + 两层并行管 + 三道支架
      batch.add(unitMat, boxGeometry({ ...c, minY: 0, maxY: 0.3 }, 2), null, true);
      for (const [dx, y] of [[-0.15, 0.5], [0.15, 0.5], [0, 0.8]]) {
        batch.add(tankMat, pipeAlongZ(cx + dx, y, c.minZ + 0.08, c.maxZ - 0.08, 0.13, 1, 12), null, true);
      }
      for (const f of [0.02, 0.5, 0.98]) {
        const z = c.minZ + (c.maxZ - c.minZ) * f;
        batch.add(
          steelMat,
          boxGeometry({ minX: c.minX + 0.03, maxX: c.maxX - 0.03, minY: 0.3, maxY: 0.98, minZ: z - 0.04, maxZ: z + 0.04 }, 1.5, { skip: ['ny'] }),
          null,
          true,
        );
      }
    }
  }

  // ═════════ 6 段熔池围栏：全部画在 0.2 米厚的碰撞盒里 ═════════
  for (const c of level.colliders) {
    if (c.zone !== 'B' || c.kind !== 'rail') continue;
    const alongX = c.maxX - c.minX >= c.maxZ - c.minZ;
    const a0 = alongX ? c.minX : c.minZ;
    const a1 = alongX ? c.maxX : c.maxZ;
    const len = a1 - a0;
    const cross0 = alongX ? c.minZ : c.minX;
    const cross1 = alongX ? c.maxZ : c.maxX;
    const mid = (cross0 + cross1) / 2;
    /** 沿栏杆方向 [s0, s1]、厚度方向 [t0, t1]、高度 [y0, y1] 的盒子 */
    const railBox = (s0, s1, t0, t1, y0, y1, skip) => {
      const b = alongX
        ? { minX: s0, maxX: s1, minZ: t0, maxZ: t1 }
        : { minX: t0, maxX: t1, minZ: s0, maxZ: s1 };
      return boxGeometry({ ...b, minY: y0, maxY: y1 }, 1, { skip });
    };
    // 立柱
    const p = B_RAIL.post / 2;
    const posts = Math.max(2, Math.round(len / B_RAIL.postSpacing) + 1);
    for (let i = 0; i < posts; i++) {
      const a = a0 + p + ((len - 2 * p) * i) / (posts - 1);
      batch.add(railSteel, railBox(a - p, a + p, mid - p, mid + p, 0, 1.1, ['ny']), null, true);
    }
    // 顶杆：黄黑相间的警示条纹
    const stripes = Math.max(2, Math.round(len / B_RAIL.stripe));
    const seg = len / stripes;
    for (let i = 0; i < stripes; i++) {
      const s0 = a0 + i * seg;
      batch.add(i % 2 === 0 ? warnYellow : warnBlack, railBox(s0, s0 + seg, cross0, cross1, B_RAIL.topY0, 1.1, ['ny']), null, true);
    }
    // 中杆 / 底杆
    const hb = B_RAIL.bar / 2;
    batch.add(railSteel, railBox(a0, a1, mid - hb, mid + hb, B_RAIL.midY0, B_RAIL.midY1, []), null, false);
    batch.add(railSteel, railBox(a0, a1, mid - hb, mid + hb, B_RAIL.bottomY0, B_RAIL.bottomY1, []), null, false);
    // 下半截格栅嵌板（alphaTest 镂空）
    const g = B_RAIL.grille / 2;
    batch.add(grilleMat, railBox(a0, a1, mid - g, mid + g, B_RAIL.bottomY1, B_RAIL.midY0, []), null, false);
  }

  // ═════════ 中央熔池：池沿矮边 + 警示斑马线 ═════════
  const { curb, curbHeight, lavaY, railOuter, zebraWidth } = B_POOL_LOOK;
  const curbRuns = [
    [POOL.minX, POOL.maxX, POOL.minZ, POOL.minZ + curb],
    [POOL.minX, POOL.maxX, POOL.maxZ - curb, POOL.maxZ],
    [POOL.minX, POOL.minX + curb, POOL.minZ + curb, POOL.maxZ - curb],
    [POOL.maxX - curb, POOL.maxX, POOL.minZ + curb, POOL.maxZ - curb],
  ];
  for (const [minX, maxX, minZ, maxZ] of curbRuns) {
    batch.add(steelMat, boxGeometry({ minX, maxX, minY: 0, maxY: curbHeight, minZ, maxZ }, 1.5, { skip: ['ny'] }), null, false);
  }
  const lavaGeometry = floorGeometry(POOL.minX + curb, POOL.maxX - curb, POOL.minZ + curb, POOL.maxZ - curb, lavaY, 4);

  const zebra = decals.rects.get('zebra');
  if (zebra) {
    const cx = (POOL.minX + POOL.maxX) / 2;
    const cz = (POOL.minZ + POOL.maxZ) / 2;
    const off = railOuter + zebraWidth / 2;
    const w = POOL.maxX - POOL.minX + 2 * (railOuter + zebraWidth);
    const d = POOL.maxZ - POOL.minZ + 2 * (railOuter + zebraWidth);
    batch.add(decals.material, floorDecalGeometry(zebra, cx, POOL.minZ - off, w, zebraWidth, 0.008, 0), null, false);
    batch.add(decals.material, floorDecalGeometry(zebra, cx, POOL.maxZ + off, w, zebraWidth, 0.008, 0), null, false);
    batch.add(decals.material, floorDecalGeometry(zebra, POOL.minX - off, cz, d, zebraWidth, 0.008, Math.PI / 2), null, false);
    batch.add(decals.material, floorDecalGeometry(zebra, POOL.maxX + off, cz, d, zebraWidth, 0.008, Math.PI / 2), null, false);
  }

  // ═════════ 墙面：熔炉外壳 / 粗管道 / 高窗 ═════════
  for (const shell of B_FURNACE_SHELLS) {
    const { wall, along, width, height, depth, ribDepth } = shell;
    const faceX = wall === 'w' ? Z.minX : Z.maxX;
    const inward = wall === 'w' ? 1 : -1;
    const hidden = wall === 'w' ? 'nx' : 'px';
    const minZ = along - width / 2;
    const maxZ = along + width / 2;
    /** 从墙面往房间里量 [d0, d1] 米的盒子 */
    const shellBox = (d0, d1, y0, y1, z0, z1, tile, skip, material, cast) => {
      const x0 = Math.min(faceX + inward * d0, faceX + inward * d1);
      const x1 = Math.max(faceX + inward * d0, faceX + inward * d1);
      batch.add(material, boxGeometry({ minX: x0, maxX: x1, minY: y0, maxY: y1, minZ: z0, maxZ: z1 }, tile, { skip: [hidden, ...skip] }), null, cast);
    };
    shellBox(0, depth, 0, height, minZ, maxZ, 2, ['ny'], shellMat, true);
    // 加强筋
    for (const y of [1.2, 2.6, 4.0]) {
      shellBox(0, ribDepth, y, y + 0.18, minZ - 0.05, maxZ + 0.05, 1.5, [], steelMat, false);
    }
    // 炉门：门框 + 发光的观火缝
    shellBox(0, depth + 0.03, 0.35, 1.1, along - 1.1, along + 1.1, 1.5, ['ny'], steelMat, false);
    shellBox(0, depth + 0.05, 0.55, 0.9, along - 0.85, along + 0.85, 1, [], furnaceGlow, false);
    // 顶部烟道：接到墙上的水平粗管
    batch.add(tankMat, cylinderGeometry({ x: faceX + inward * 0.3, z: along, r: 0.3, y0: height, y1: 5.2 }, 1.5, 16, { cap: false }), null, false);
  }

  for (const pipe of B_WALL_PIPES) {
    const { wall, y, r, offset } = pipe;
    if (wall === 'w' || wall === 'e') {
      const x = wall === 'w' ? Z.minX + offset : Z.maxX - offset;
      batch.add(tankMat, pipeAlongZ(x, y, Z.minZ + 0.3, Z.maxZ - 0.3, r, 1.5, 16), null, false);
    } else {
      const z = wall === 'n' ? Z.minZ + offset : Z.maxZ - offset;
      batch.add(tankMat, pipeAlongX(Z.minX + 0.3, -3.4, y, z, r, 1.5, 16), null, false);
      batch.add(tankMat, pipeAlongX(3.4, Z.maxX - 0.3, y, z, r, 1.5, 16), null, false);
    }
  }

  for (const w of B_WINDOWS) {
    const half = w.width / 2;
    batch.add(
      darkSteel,
      boxGeometry({ minX: w.along - half - 0.12, maxX: w.along + half + 0.12, minY: w.y0 - 0.12, maxY: w.y1 + 0.12, minZ: Z.minZ, maxZ: Z.minZ + 0.06 }, 1.5, { skip: ['nz'] }),
      null,
      false,
    );
    batch.add(
      windowGlow,
      boxGeometry({ minX: w.along - half, maxX: w.along + half, minY: w.y0, maxY: w.y1, minZ: Z.minZ, maxZ: Z.minZ + 0.08 }, 1, { skip: ['nz'] }),
      null,
      false,
    );
    // 窗棂
    for (const dx of [-half / 3, half / 3]) {
      batch.add(
        darkSteel,
        boxGeometry({ minX: w.along + dx - 0.05, maxX: w.along + dx + 0.05, minY: w.y0, maxY: w.y1, minZ: Z.minZ, maxZ: Z.minZ + 0.11 }, 1.5, { skip: ['nz'] }),
        null,
        false,
      );
    }
  }

  // ═════════ 贴墙陈设（凸出墙面 ≤ 0.45 米） ═════════
  for (const spec of B_WALL_PROPS) {
    if (!props.has(spec.model)) {
      report.missingModels.push(`B 区贴墙道具 ${spec.model}`);
      continue;
    }
    const box = props.bakeAgainstWall(batch, spec.model, {
      wall: spec.wall,
      room: Z,
      along: spec.along,
      y: spec.y,
      scale: spec.scale,
      protrude: spec.protrude,
      anchor: spec.anchor || (spec.y > 0.5 && spec.model !== 'shelfTall' ? 'center' : 'bottom'),
      rotY: spec.rotY,
    });
    if (box) report.props.push({ model: spec.model, where: `B 区贴${WALL_NAME[spec.wall]}墙`, note: spec.note, box: boxOf(box) });
  }

  // ═════════ 吊顶下的暗部轮廓：吊轨 + 桥式起重梁 + 小车 + 浇包 + 料斗 ═════════
  const O = B_OVERHEAD;
  const railBbox = props.has(O.rails.model) ? props.bboxOf(O.rails.model) : null;
  if (railBbox) {
    const modelLength = railBbox.max.z - railBbox.min.z;
    const span = O.rails.z1 - O.rails.z0;
    // 段数按模型实际长度算（3–6 段），每段缩放到刚好铺满：模型很长时不会铺出几十个实例
    const count = Math.min(6, Math.max(3, Math.round(span / (modelLength * 1.5))));
    const scale = Math.min(1.6, span / (count * modelLength));
    const step = span / count;
    for (const x of O.rails.x) {
      for (let i = 0; i < count; i++) {
        const matrix = props.anchorMatrix(O.rails.model, x, O.rails.y, O.rails.z0 + step * (i + 0.5), 0, scale, 'center');
        const box = props.bake(batch, O.rails.model, { matrix, tweak: { color: 0x3b4a5c, metalness: 0.7, roughness: 0.5 } });
        if (box) report.props.push({ model: O.rails.model, where: `B 区吊顶吊轨 x=${x}`, note: '吊轨', box: boxOf(box) });
      }
      // 吊杆：把吊轨挂到吊顶上
      for (let i = 0; i <= 5; i++) {
        const z = O.rails.z0 + (span * i) / 5;
        batch.add(
          trussMat,
          boxGeometry({ minX: x - 0.07, maxX: x + 0.07, minY: O.rails.y, maxY: CEILING_Y, minZ: z - 0.07, maxZ: z + 0.07 }, 1.5, { skip: ['py'] }),
          null,
          false,
        );
      }
    }
  } else {
    report.missingModels.push(`B 区吊轨 ${O.rails.model}`);
  }

  // 桥式起重梁
  batch.add(
    trussMat,
    boxGeometry({ minX: -O.bridge.x, maxX: O.bridge.x, minY: O.bridge.y0, maxY: O.bridge.y1, minZ: O.bridge.z - O.bridge.half, maxZ: O.bridge.z + O.bridge.half }, 1.5),
    null,
    false,
  );
  // 小车
  batch.add(
    darkSteel,
    boxGeometry({ minX: O.trolley.x0, maxX: O.trolley.x1, minY: O.trolley.y0, maxY: O.trolley.y1, minZ: O.trolley.z - O.trolley.half, maxZ: O.trolley.z + O.trolley.half }, 1.5),
    null,
    false,
  );

  // 浇包：罐体 + 口沿 + 里面的熔液 + 吊梁 + 两根钢缆
  const L = O.ladle;
  batch.add(darkSteel, cylinderGeometry({ x: L.x, z: L.z, r: L.r, y0: L.y0, y1: L.y1 }, 1.5, 20, { cap: false }), null, false);
  batch.add(darkSteel, ringGeometry(L.x, L.z, L.r - 0.1, L.r + 0.03, L.y1, 1.5, 20, false), null, false);
  batch.add(darkSteel, cylinderGeometry({ x: L.x, z: L.z, r: L.r, y0: L.y0 - 0.06, y1: L.y0 }, 1.5, 20), null, false);
  batch.add(ladleGlow, ringGeometry(L.x, L.z, 0, L.r - 0.1, L.y1 - 0.12, 1, 20, false), null, false);
  const bailY = L.y1 + 0.2;
  for (const side of [-1, 1]) {
    batch.add(
      trussMat,
      boxGeometry({ minX: L.x + side * (L.r + 0.05) - 0.04, maxX: L.x + side * (L.r + 0.05) + 0.04, minY: L.y0 + 0.15, maxY: bailY, minZ: L.z - 0.05, maxZ: L.z + 0.05 }, 1.5),
      null,
      false,
    );
  }
  batch.add(trussMat, boxGeometry({ minX: L.x - L.r - 0.09, maxX: L.x + L.r + 0.09, minY: bailY, maxY: bailY + 0.08, minZ: L.z - 0.06, maxZ: L.z + 0.06 }, 1.5), null, false);
  for (const dx of [-0.45, 0.45]) {
    batch.add(
      trussMat,
      boxGeometry({ minX: L.x + dx - 0.025, maxX: L.x + dx + 0.025, minY: bailY + 0.08, maxY: O.trolley.y0, minZ: L.z - 0.025, maxZ: L.z + 0.025 }, 1.5, { skip: ['py'] }),
      null,
      false,
    );
  }

  // 料斗：上宽下窄的漏斗 + 出料口 + 四根吊杆
  const H = O.hopper;
  const funnel = new THREE.CylinderGeometry(H.rTop, H.rBottom, H.y1 - H.y0, 20, 1, true);
  funnel.applyMatrix4(new THREE.Matrix4().makeTranslation(H.x, (H.y0 + H.y1) / 2, H.z));
  batch.add(darkSteel, funnel, null, false);
  batch.add(darkSteel, ringGeometry(H.x, H.z, H.rTop, H.rTop + 0.1, H.y1, 1.5, 20, false), null, false);
  batch.add(darkSteel, cylinderGeometry({ x: H.x, z: H.z, r: H.spoutR, y0: H.spoutY0, y1: H.y0 }, 1.5, 16, { cap: false }), null, false);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      batch.add(
        trussMat,
        boxGeometry({ minX: H.x + sx * 0.7 - 0.03, maxX: H.x + sx * 0.7 + 0.03, minY: H.y1, maxY: O.bridge.y0, minZ: H.z + sz * 0.3 - 0.03, maxZ: H.z + sz * 0.3 + 0.03 }, 1.5, { skip: ['py'] }),
        null,
        false,
      );
    }
  }

  // ═════════ 吊顶灯：灯具模型 + 高亮自发光灯体 ═════════
  for (const lamp of B_CEILING_LAMPS) {
    if (props.has('lightCeiling')) {
      const matrix = props.anchorMatrix('lightCeiling', lamp.x, lamp.y, lamp.z, 0, 1.6, 'top');
      props.bake(batch, 'lightCeiling', { matrix });
      report.props.push({ model: 'lightCeiling', where: 'B 区吊顶', note: '暖色顶灯' });
    }
    const size = 0.34;
    batch.add(
      lampGlow,
      boxGeometry(
        { minX: lamp.x - size, maxX: lamp.x + size, minY: lamp.y - 1.42, maxY: lamp.y - 1.34, minZ: lamp.z - size, maxZ: lamp.z + size },
        1,
        { skip: ['py'] },
      ),
      null,
      false,
    );
  }

  // ═════════ 动态部分 ═════════
  const group = batch.build({ name: 'zoneB' });
  group.name = 'zoneB';

  // 自检：合批后的每个网格都不该有 NaN 顶点（有的话包围球会算成 NaN，渲染器会报 console.error）
  group.traverse((obj) => {
    const attr = obj.geometry && obj.geometry.attributes.position;
    if (!attr) return;
    const arr = attr.array;
    for (let i = 0; i < arr.length; i++) {
      if (!Number.isFinite(arr[i])) {
        report.warnings.push(`B 区网格 ${obj.name} 的顶点里有 NaN（${attr.count} 个顶点）`);
        break;
      }
    }
  });

  const lavaMap = assets && assets.textures && assets.textures.lava ? assets.textures.lava.map : null;
  const smokeSource = assets && assets.fx ? assets.fx.smoke : null;
  /** 热浪 / 熔池着色器用的噪声：克隆一份改成 MirroredRepeat 平铺（共享同一份图像数据） */
  let noise = null;
  if (smokeSource) {
    noise = smokeSource.clone();
    noise.wrapS = THREE.MirroredRepeatWrapping;
    noise.wrapT = THREE.MirroredRepeatWrapping;
    noise.needsUpdate = true;
    ownTextures.push(noise);
  }

  /** @type {object|null} */
  let lavaUniforms = null;
  /** @type {object|null} */
  let hazeUniforms = null;
  // [ui-audio] 两种熔池共用几何体，切画质时只切可见性。
  const fallback = new THREE.Mesh(lavaGeometry, materials.textured('lava', { emissiveIntensity: 2.0 }));
  fallback.name = 'zoneB-lava';
  fallback.matrixAutoUpdate = false;
  group.add(fallback);
  let lavaMesh;
  const haze = [];
  if (lavaMap && noise) {
    lavaUniforms = {
      uMap: { value: lavaMap },
      uNoise: { value: noise },
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
      uHot: { value: new THREE.Color(0xff6a1a) },
      uCrust: { value: new THREE.Color(0x2a120a) },
    };
    const lavaMaterial = new THREE.ShaderMaterial({
      name: 'zoneB:lava',
      uniforms: lavaUniforms,
      vertexShader: LAVA_VERT,
      fragmentShader: LAVA_FRAG,
      fog: false,
    });
    ownMaterials.push(lavaMaterial);
    lavaMesh = new THREE.Mesh(lavaGeometry, lavaMaterial);
    lavaMesh.name = 'zoneB:lava';
    lavaMesh.matrixAutoUpdate = false;
    group.add(lavaMesh);

    // 热浪：池面上方 4 片交叉的上升噪声片
    hazeUniforms = {
      uNoise: { value: noise },
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0xff7a2a) },
      uIntensity: { value: B_POOL_LOOK.hazeIntensity },
    };
    const hazeMaterial = new THREE.ShaderMaterial({
      name: 'zoneB:heatHaze',
      uniforms: hazeUniforms,
      vertexShader: HAZE_VERT,
      fragmentShader: HAZE_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      fog: false,
    });
    ownMaterials.push(hazeMaterial);
    const hazeHeight = B_POOL_LOOK.hazeHeight;
    const hazeGeometry = new THREE.PlaneGeometry(B_POOL_LOOK.hazeWidth, hazeHeight);
    for (let k = 0; k < 4; k++) {
      const mesh = new THREE.Mesh(hazeGeometry, hazeMaterial);
      mesh.name = `zoneB:heatHaze${k}`;
      mesh.position.set((POOL.minX + POOL.maxX) / 2, lavaY + 0.06 + hazeHeight / 2, (POOL.minZ + POOL.maxZ) / 2);
      mesh.rotation.y = (k * Math.PI) / 4;
      mesh.renderOrder = 4;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      group.add(mesh);
      haze.push(mesh);
    }
  }

  // ── 火星：从池面飘升（固定容量的对象池）──
  const rand = makeRand(20261205);
  const sparkMap = assets && assets.fx ? assets.fx.star || assets.fx.glow : null;
  const sparkCap = B_SPARK_CAP.high; // [ui-audio]
  let sparks = null;
  if (sparkCap > 0 && sparkMap) {
    sparks = createParticlePool({
      capacity: sparkCap,
      map: sparkMap,
      color: new THREE.Color(0xff8a2a).multiplyScalar(2.2),
      maxSize: 18,
      name: 'zoneB:sparks',
      renderOrder: 7,
    });
    sparks.rate = sparkCap / 2.4;
    ownMaterials.push(sparks.material);
    group.add(sparks.points);
  }

  // ── 蒸汽：4 个蒸汽口间歇喷出（固定容量的对象池）──
  const steamMap = assets && assets.fx ? assets.fx.smoke03 || assets.fx.smoke : null;
  const steamCap = B_STEAM_CAP.high; // [ui-audio]
  let steam = null;
  /** 每个蒸汽口的发射器：位置、朝房间内的方向、周期 / 相位 / 喷发时长、发射累计 */
  const emitters = B_STEAM_VENTS.map((spec) => {
    const west = spec.wall === 'w';
    return {
      x: west ? Z.minX + 0.4 : Z.maxX - 0.4,
      y: spec.y,
      z: spec.along,
      dirX: west ? 1 : -1,
      period: spec.period,
      phase: spec.phase,
      burst: spec.burst,
      emit: 0,
      rate: steamCap > 0 ? (steamCap / (B_STEAM_VENTS.length * spec.burst)) * 1.5 : 0,
    };
  });
  if (steamCap > 0 && steamMap) {
    steam = createParticlePool({
      capacity: steamCap,
      map: steamMap,
      color: new THREE.Color(0xc8b4a4).multiplyScalar(0.42),
      maxSize: 56,
      name: 'zoneB:steam',
      renderOrder: 6,
    });
    ownMaterials.push(steam.material);
    group.add(steam.points);
  }

  let time = 0;

  function updateSparks(dt) {
    const pool = sparks;
    pool.emit += dt * pool.rate;
    while (pool.emit >= 1) {
      pool.emit -= 1;
      const slot = takeSlot(pool);
      if (slot < 0) break;
      const ix = slot * 3;
      pool.positions[ix] = POOL.minX + curb + 0.1 + rand() * (POOL.maxX - POOL.minX - 2 * curb - 0.2);
      pool.positions[ix + 1] = lavaY + 0.05;
      pool.positions[ix + 2] = POOL.minZ + curb + 0.1 + rand() * (POOL.maxZ - POOL.minZ - 2 * curb - 0.2);
      pool.velocities[ix] = (rand() * 2 - 1) * 0.35;
      pool.velocities[ix + 1] = 0.5 + rand() * 1.2;
      pool.velocities[ix + 2] = (rand() * 2 - 1) * 0.35;
      pool.maxLife[slot] = 1.6 + rand() * 2.2;
      pool.life[slot] = pool.maxLife[slot];
      pool.size0[slot] = 0.05 + rand() * 0.09;
      pool.sizes[slot] = pool.size0[slot];
      pool.alphas[slot] = 0;
    }
    for (let i = 0; i < pool.capacity; i++) {
      if (pool.life[i] <= 0) continue;
      pool.life[i] -= dt;
      const ix = i * 3;
      const age = pool.maxLife[i] - pool.life[i];
      // 上升 + 轻微的横向摆动
      pool.positions[ix] += (pool.velocities[ix] + Math.sin(age * 3.1 + i) * 0.18) * dt;
      pool.positions[ix + 1] += pool.velocities[ix + 1] * dt;
      pool.positions[ix + 2] += (pool.velocities[ix + 2] + Math.cos(age * 2.7 + i * 1.7) * 0.18) * dt;
      const remain = pool.life[i] > 0 ? pool.life[i] / pool.maxLife[i] : 0;
      pool.alphas[i] = remain <= 0 ? 0 : Math.min(1, age * 4) * Math.min(1, remain * 2.2);
      pool.sizes[i] = pool.size0[i] * (1 - 0.4 * remain);
    }
    pool.geometry.attributes.position.needsUpdate = true;
    pool.geometry.attributes.aSize.needsUpdate = true;
    pool.geometry.attributes.aAlpha.needsUpdate = true;
  }

  function updateSteam(dt) {
    const pool = steam;
    for (const vent of emitters) {
      if ((time + vent.phase) % vent.period > vent.burst) continue;
      vent.emit += dt * vent.rate;
      while (vent.emit >= 1) {
        vent.emit -= 1;
        const slot = takeSlot(pool);
        if (slot < 0) break;
        const ix = slot * 3;
        pool.positions[ix] = vent.x;
        pool.positions[ix + 1] = vent.y + (rand() * 2 - 1) * 0.2;
        pool.positions[ix + 2] = vent.z + (rand() * 2 - 1) * 0.3;
        pool.velocities[ix] = vent.dirX * (1.3 + rand() * 1.3);
        pool.velocities[ix + 1] = 0.3 + rand() * 0.55;
        pool.velocities[ix + 2] = (rand() * 2 - 1) * 0.4;
        pool.maxLife[slot] = 1.3 + rand() * 1.1;
        pool.life[slot] = pool.maxLife[slot];
        pool.size0[slot] = 0.35 + rand() * 0.25;
        pool.sizes[slot] = pool.size0[slot];
        pool.alphas[slot] = 0;
      }
    }
    for (let i = 0; i < pool.capacity; i++) {
      if (pool.life[i] <= 0) continue;
      pool.life[i] -= dt;
      const ix = i * 3;
      const age = pool.maxLife[i] - pool.life[i];
      pool.positions[ix] += pool.velocities[ix] * dt;
      pool.positions[ix + 1] += pool.velocities[ix + 1] * dt;
      pool.positions[ix + 2] += pool.velocities[ix + 2] * dt;
      // 喷出后减速、膨胀、淡出
      const drag = Math.exp(-1.4 * dt);
      pool.velocities[ix] *= drag;
      pool.velocities[ix + 2] *= drag;
      const remain = pool.life[i] > 0 ? pool.life[i] / pool.maxLife[i] : 0;
      pool.alphas[i] = remain <= 0 ? 0 : Math.min(1, age * 5) * remain;
      pool.sizes[i] = pool.size0[i] * (1 + age * 1.3);
    }
    pool.geometry.attributes.position.needsUpdate = true;
    pool.geometry.attributes.aSize.needsUpdate = true;
    pool.geometry.attributes.aAlpha.needsUpdate = true;
  }

  function update(dt) {
    time += dt;
    if (lavaUniforms) lavaUniforms.uTime.value = time;
    if (hazeUniforms) hazeUniforms.uTime.value = time;
    if (sparks?.points.visible) updateSparks(dt);
    if (steam?.points.visible) updateSteam(dt);
  }

  // [ui-audio] 可见性与发射率同帧切换。
  function setQuality(next) {
    const tier = tierOf(next);
    fallback.visible = !lavaMesh || tier === 'low';
    if (lavaMesh) lavaMesh.visible = !fallback.visible;
    for (const mesh of haze) mesh.visible = tier === 'high';
    if (sparks) {
      sparks.points.visible = B_SPARK_CAP[tier] > 0;
      sparks.rate = B_SPARK_CAP[tier] / 2.4;
    }
    if (steam) {
      steam.points.visible = B_STEAM_CAP[tier] > 0;
      for (const emitter of emitters) emitter.rate = B_STEAM_CAP[tier] / (emitters.length * emitter.burst) * 1.5;
    }
  }

  setQuality(quality);
  group.userData.setQuality = setQuality;
  group.userData.update = update;
  group.userData.dispose = () => {
    for (const material of ownMaterials) material.dispose();
    for (const texture of ownTextures) texture.dispose();
    ownMaterials.length = 0;
    ownTextures.length = 0;
  };

  return group;
}
