/**
 * C 区「核心井」正式场景。
 *
 * 碰撞仍然只来自逻辑层的关卡数据；这里只负责「外观贴合碰撞体」：
 *   - 环形墙用一段圆弧面（内表面）生成，分成 22 段墙板，段与段之间是壁柱 + 竖向青色灯带；
 *   - 地面是同心环：井口盖板 → 围边 → 钢板 → 格栅（格栅下面有带灯的坑）→ 钢板 → 格栅 → 钢板；
 *   - 4 根承重柱按碰撞体生成（外观半径 1.14–1.34，碰撞半径 1.2），带线缆、灯环与四条竖向灯带；
 *   - 吊顶中央是向上延伸的竖井：井壁、逐层变暗的环形结构、井顶的天光口；
 *   - 立柱的「被撞毁」形态按 level.pillarWrecks 的同一份数据生成（断柱 + 两块碎块），
 *     与完好的立柱按根分成两组独立的物体：group.userData.setPillarWrecked(id, on) 切换单根，
 *     setPillarsDown(on) 一次切换全部；
 *   - 中央井口的盖板单独成一组：group.userData.setHatchOpen(0..1) 让它沉进竖井坑（Boss 登场 / 击败下沉）。
 *
 * 配色：暗青、强对比。红色警戒（group.userData.setRedAlert）把自己建的自发光材质、
 * 竖井着色器、光柱里的浮尘与电火花一起换成红色，on === false 时恢复。
 *
 * 性能：静态几何全部走 StaticBatcher 按材质合并；动态部分只有着色器 uniform、
 * 一个固定容量的浮尘点云和一个固定容量的电火花对象池（不每帧 new）。
 */

import * as THREE from 'three';
import { QUALITY } from '../quality.js'; // [ui-audio]
import { arcWallGeometry, boxGeometry, cylinderGeometry, discGeometry, StaticBatcher } from './geometry.js';
import { makeRand } from './decals.js';
import {
  ZONE_C,
  CEILING_Y,
  C_WALL_ARC_HALF_ANGLE,
  C_WALL_BAYS,
  C_WALL,
  C_SHAFT,
  C_FLOOR_RINGS,
  C_WELL,
  C_FLOOR_MARKS,
  C_CEILING_LAMPS,
  C_CEILING_PANELS,
  C_WALL_PROPS,
  C_PROP_TWEAK,
} from './plan.js';

const { cx, cz, r: R } = ZONE_C;
/** 环形墙的视觉半径（比碰撞半径略大 5 厘米，相机看不到墙外） */
const WALL_R = R + 0.05;
/** 圆弧墙的角度范围：两端藏在通道口的门垛里 */
const A0 = C_WALL_ARC_HALF_ANGLE;
const A1 = Math.PI * 2 - A0;
/** 每一段墙板占的角度 */
const BAY = (A1 - A0) / C_WALL_BAYS;
const bayCenter = (i) => A0 + BAY * (i + 0.5);
const pilasterAngle = (i) => A0 + BAY * i;
/** 竖井井口（环梁底面）的高度 */
const SHAFT_Y0 = CEILING_Y - C_SHAFT.collarDepth;
/** C 区地面比通道地面高 5 毫米：通道口的地面是两块重叠的共面几何体，不错开就会闪烁 */
const FLOOR_Y = 0.005;

/** 正常色 / 警戒色 */
const CYAN = 0x1fd0e0;
const ALERT = 0xff2a1a;
/** 红色警戒时大面积表面（墙 / 地 / 吊顶）加的那层暗红自发光 */
const ALERT_WASH = 0xff4028;

// ───────────────────────── 局部几何辅助 ─────────────────────────

function toBufferGeometry(buf) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(buf.nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uv, 2));
  return g;
}

function pushVertex(buf, p, n, u, v) {
  buf.pos.push(p[0], p[1], p[2]);
  buf.nor.push(n[0], n[1], n[2]);
  buf.uv.push(u, v);
}

/**
 * 水平圆环（同心环地面 / 吊顶 / 格栅），UV 取世界坐标 / tile。
 * r0 = 0 时退化成圆盘。a0 / a1 可以只取一段弧。
 */
function ringGeometry(centerX, centerZ, r0, r1, y, tile, segments = 96, faceDown = false, a0 = 0, a1 = Math.PI * 2) {
  const buf = { pos: [], nor: [], uv: [] };
  const t = 1 / tile;
  const ny = faceDown ? -1 : 1;
  const n = [0, ny, 0];
  // 朝上时贴图 v 沿 -Z 增大（和 geometry.js 的 floorGeometry 一致），朝下时沿 +Z
  const vSign = faceDown ? 1 : -1;
  for (let i = 0; i < segments; i++) {
    const ang0 = a0 + ((a1 - a0) * i) / segments;
    const ang1 = a0 + ((a1 - a0) * (i + 1)) / segments;
    const s0 = Math.sin(ang0);
    const c0 = Math.cos(ang0);
    const s1 = Math.sin(ang1);
    const c1 = Math.cos(ang1);
    const i0 = [centerX + s0 * r0, y, centerZ + c0 * r0];
    const i1 = [centerX + s1 * r0, y, centerZ + c1 * r0];
    const o0 = [centerX + s0 * r1, y, centerZ + c0 * r1];
    const o1 = [centerX + s1 * r1, y, centerZ + c1 * r1];
    // 朝上：内 → 外 → 下一段外（逆时针，从上方看）；朝下反过来
    const tris = faceDown
      ? [i0, o1, o0, i0, i1, o1]
      : [i0, o0, o1, i0, o1, i1];
    for (const p of tris) pushVertex(buf, p, n, p[0] * t, vSign * p[2] * t);
  }
  return toBufferGeometry(buf);
}

/**
 * 竖直圆筒面：inward = true 是内表面（法线朝圆心），false 是外表面。
 * UV =（弧长 / tile 的整数倍，高度 / tile）。
 */
function tubeGeometry(centerX, centerZ, radius, y0, y1, tile, segments = 96, inward = true, a0 = 0, a1 = Math.PI * 2) {
  const buf = { pos: [], nor: [], uv: [] };
  const t = 1 / tile;
  const repeats = Math.max(1, Math.round(((a1 - a0) * radius) / tile));
  for (let i = 0; i < segments; i++) {
    const f0 = i / segments;
    const f1 = (i + 1) / segments;
    const ang0 = a0 + (a1 - a0) * f0;
    const ang1 = a0 + (a1 - a0) * f1;
    const s0 = Math.sin(ang0);
    const c0 = Math.cos(ang0);
    const s1 = Math.sin(ang1);
    const c1 = Math.cos(ang1);
    const p0 = [centerX + s0 * radius, y0, centerZ + c0 * radius];
    const p1 = [centerX + s1 * radius, y0, centerZ + c1 * radius];
    const p2 = [centerX + s1 * radius, y1, centerZ + c1 * radius];
    const p3 = [centerX + s0 * radius, y1, centerZ + c0 * radius];
    const n0 = inward ? [-s0, 0, -c0] : [s0, 0, c0];
    const n1 = inward ? [-s1, 0, -c1] : [s1, 0, c1];
    const u0 = f0 * repeats;
    const u1 = f1 * repeats;
    if (inward) {
      // 从圆心往外看：角度大的一侧在左手边
      pushVertex(buf, p1, n1, u1, y0 * t);
      pushVertex(buf, p0, n0, u0, y0 * t);
      pushVertex(buf, p3, n0, u0, y1 * t);
      pushVertex(buf, p1, n1, u1, y0 * t);
      pushVertex(buf, p3, n0, u0, y1 * t);
      pushVertex(buf, p2, n1, u1, y1 * t);
    } else {
      pushVertex(buf, p0, n0, u0, y0 * t);
      pushVertex(buf, p1, n1, u1, y0 * t);
      pushVertex(buf, p2, n1, u1, y1 * t);
      pushVertex(buf, p0, n0, u0, y0 * t);
      pushVertex(buf, p2, n1, u1, y1 * t);
      pushVertex(buf, p3, n0, u0, y1 * t);
    }
  }
  return toBufferGeometry(buf);
}

/**
 * 沿径向摆一个盒子：切向宽 w、径向厚 d，中心在（angle, radius）。
 * 盒子先在原点建好，再乘「平移到圆周 + 绕 Y 转到径向」的矩阵（local +Z = 径向朝外）。
 */
function addRadial(batcher, material, angle, radius, w, d, y0, y1, tile = 1.5, skip, cast = false, originX = cx, originZ = cz) {
  const geometry = boxGeometry(
    { minX: -w / 2, maxX: w / 2, minY: y0, maxY: y1, minZ: -d / 2, maxZ: d / 2 },
    tile,
    { skip },
  );
  const matrix = new THREE.Matrix4()
    .makeTranslation(originX + Math.sin(angle) * radius, 0, originZ + Math.cos(angle) * radius)
    .multiply(new THREE.Matrix4().makeRotationY(angle));
  batcher.add(material, geometry, matrix, cast);
}

// ───────────────────────── 着色器 ─────────────────────────

const SHAFT_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec3 vNormalW;
  varying vec2 vUv;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

/**
 * 竖井着色器：不受场景灯光影响，自己算「越往上越暗」。
 * 直接输出线性 HDR 颜色（场景渲染到 HalfFloat 目标，后期统一做色调映射），不加雾。
 */
const SHAFT_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uTint;
  uniform vec3 uGlow;
  uniform vec3 uGlowAlert;
  uniform vec3 uSky;
  uniform vec3 uSkyDir;
  uniform vec2 uCenter;
  uniform float uY0;
  uniform float uY1;
  uniform float uRingStep;
  uniform float uRingInner;
  uniform float uPulse;
  uniform float uAlert;
  varying vec3 vWorldPos;
  varying vec3 vNormalW;
  varying vec2 vUv;

  void main() {
    // 0 = 井口，1 = 井顶：逐层变暗
    float h = clamp((vWorldPos.y - uY0) / (uY1 - uY0), 0.0, 1.0);
    float fall = pow(1.0 - h, 1.8);
    vec3 tex = texture2D(uMap, vUv).rgb;
    vec3 n = normalize(vNormalW);
    // 天光从上方斜射：朝光的面亮一点，朝上的面（环形结构的顶面）更亮
    float side = 0.5 + 0.5 * dot(n, uSkyDir);
    float up = max(n.y, 0.0);
    vec3 albedo = uTint * (0.35 + 0.9 * tex);
    vec3 col = albedo * (0.05 + 0.62 * fall) * (0.45 + 0.55 * side + 0.5 * up);
    // 每圈环形结构内沿的一圈指示灯：越往上越暗
    float rad = length(vWorldPos.xz - uCenter);
    float band = fract((vWorldPos.y - uY0) / uRingStep);
    float ring = step(rad, uRingInner + 0.06) * step(band, 0.045);
    col += mix(uGlow, uGlowAlert, uAlert) * ring * (0.2 + 0.8 * fall) * uPulse;
    // 井顶被天光照亮的一小段
    col += uSky * smoothstep(0.84, 1.0, h) * 0.45;
    // 红色警戒：保留明暗结构，只把色相换成红
    col = mix(col, col * vec3(1.7, 0.3, 0.24), uAlert);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uSky;
  uniform vec2 uCenter;
  uniform float uRadius;
  uniform float uAlert;
  varying vec3 vWorldPos;
  void main() {
    float r = length(vWorldPos.xz - uCenter) / uRadius;
    float g = 1.0 - smoothstep(0.0, 1.0, r);
    vec3 sky = mix(uSky, vec3(1.0, 0.2, 0.14), uAlert);
    gl_FragColor = vec4(sky * (0.3 + 2.0 * g * g), 1.0);
  }
`;

const DUST_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  uniform float uTime;
  uniform float uPixelScale;
  varying float vAlpha;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float dist = -mv.z;
    float size = aSize * uPixelScale / max(dist, 0.1);
    vAlpha = smoothstep(1.2, 3.0, size);
    gl_PointSize = clamp(size, 1.5, 22.0);
    float twinkle = 0.65 + 0.35 * sin(uTime * 1.1 + aPhase);
    float nearFade = smoothstep(0.8, 3.0, dist);
    vAlpha *= twinkle * nearFade;
  }
`;

const DUST_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uColor;
  uniform float uIntensity;
  varying float vAlpha;
  void main() {
    // 只取光斑贴图正中最亮的那一小团（外圈有一道暗环，整张用会像肥皂泡）
    vec2 uv = (gl_PointCoord - 0.5) * 3.0 + 0.5;
    float m = texture2D(uMap, uv).r;
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float falloff = 1.0 - smoothstep(0.3, 1.0, r);
    float a = m * falloff * falloff * vAlpha * uIntensity;
    if (a < 0.002) discard;
    gl_FragColor = vec4(uColor * a, 1.0);
  }
`;

const SPARK_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  uniform float uPixelScale;
  varying float vAlpha;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float dist = -mv.z;
    gl_PointSize = clamp(aSize * uPixelScale / max(dist, 0.1), 1.0, 26.0);
    vAlpha = aAlpha;
  }
`;

const SPARK_FRAG = /* glsl */ `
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

// ───────────────────────── 场景构建 ─────────────────────────

/**
 * @param {object} options
 * @param {object} options.level 关卡数据
 * @param {object} options.materials 材质库
 * @param {object} options.props 道具工厂
 * @param {object} options.decals 贴花图集（C 区不用贴花，地面标识都是代码几何体 + 自发光）
 * @param {object} options.report 统计信息
 * @param {object} options.quality 画质档位
 * @param {object} options.assets loadAssets 的结果
 * @returns {THREE.Group}
 */
export function buildZoneC({ level, materials, props, report, quality, assets }) {
  const batch = new StaticBatcher();
  // 立柱按根分开合批：Boss 撞毁哪一根，就只把那一根换成残骸形态
  /** @type {Map<string, StaticBatcher>} 完好的立柱：wreckId → 合批器 */
  const pillarBatches = new Map();
  /** @type {Map<string, StaticBatcher>} 残骸：wreckId → 合批器 */
  const wreckBatches = new Map();
  const hatchBatch = new StaticBatcher();
  const shaftBatch = new StaticBatcher();

  /** 自己建的材质（红色警戒要改色，不能用材质库的共享实例），dispose 时统一释放 */
  const ownMaterials = [];
  /** 需要在红色警戒时换色的自发光材质 */
  const alertEntries = [];
  const glow = (name, color, intensity, alertColor = ALERT, alertIntensity = intensity) => {
    const material = new THREE.MeshStandardMaterial({
      name: `zoneC:${name}`,
      color: 0x050608,
      emissive: color,
      emissiveIntensity: intensity,
      roughness: 0.6,
      metalness: 0,
    });
    ownMaterials.push(material);
    alertEntries.push({
      material,
      normal: new THREE.Color(color),
      alert: new THREE.Color(alertColor),
      base: intensity,
      alertIntensity,
    });
    return material;
  };

  const stripGlow = glow('strip', CYAN, 3.4);
  const pillarGlow = glow('pillar', CYAN, 2.1);
  const floorGlow = glow('floor', 0x24d8e8, 1.3, ALERT, 2.2);
  const pitGlow = glow('pit', 0x18b4cc, 1.9, ALERT, 4.6);
  const lampGlow = glow('lamp', 0xa8f0f8, 3.4, 0xff5a3c);
  /** 腰线上的应急灯带：平时熄灭，红色警戒时亮起 */
  const railAlert = glow('railAlert', ALERT, 0, ALERT, 2.6);

  // ── PBR 材质（全部来自材质库，按 C 区的暗青色调压暗）──
  // 红色警戒要给这些材质加一层暗红自发光。材质库按参数缓存，别的区万一用了同一组参数，
  // 改的就是共享实例 —— 所以 C 区自己留一份副本，dispose 时统一释放。
  const own = (material) => {
    const copy = material.clone();
    copy.onBeforeCompile = material.onBeforeCompile; // [ui-audio] 克隆警戒材质保留灯光裁剪。
    ownMaterials.push(copy);
    return copy;
  };
  const plateMat = own(materials.textured('diamondPlate', { color: 0x71878e, metalness: 0.55 }));
  const grateMat = own(materials.textured('grate', { color: 0x869ba2, alphaTest: 0.5 }));
  const rimMat = own(materials.textured('brushedMetal', { color: 0x465a62 }));
  const hatchMat = own(materials.textured('paintedMetal', { color: 0x2e3f47, metalness: 0.5 }));
  const pitMat = own(materials.flat('zoneC-pit', { color: 0x060b0d, metalness: 0.2, roughness: 0.9 }));
  const panelA = own(materials.textured('wallPanels', { color: 0x6f8991 }));
  const panelB = own(materials.textured('wallPanels', { color: 0x556b72 }));
  const trimMat = own(materials.textured('brushedMetal', { color: 0x2b3a41 }));
  const ceilingMat = own(materials.textured('concrete', { color: 0x212c30 }));
  const trussMat = own(materials.flat('zoneC-truss', { color: 0x11181b, metalness: 0.65, roughness: 0.55 }));
  const pillarMat = own(materials.textured('brushedMetal', { color: 0x3b4e56 }));
  const pillarTrimMat = own(materials.textured('brushedMetal', { color: 0x243137 }));
  const cableMat = materials.flat('zoneC-cable', { color: 0x0d1316, metalness: 0.45, roughness: 0.6 });
  const wreckMat = own(materials.textured('brushedMetal', { color: 0x5a6f77 }));
  /** 断口 / 碎块顶面：比柱身亮一档，撞断的茬口才看得出来 */
  const wreckBreakMat = own(materials.flat('zoneC-wreckBreak', { color: 0x8499a1, metalness: 0.45, roughness: 0.55 }));
  const wreckCoreMat = own(materials.flat('zoneC-wreckCore', { color: 0x2a363b, metalness: 0.3, roughness: 0.85 }));
  /**
   * 残骸现场的琥珀色事故警示灯带。碎块朝外侧倒（远离井口中心），从通道口看过去落在立柱身后的暗处，
   * 只有金属茬口的话暗青环境里几乎分辨不出来 —— 一圈琥珀色灯带让「哪里被撞毁了」一眼可见。
   * 琥珀是青色的互补色，红色警戒时也保持琥珀色，与转红的墙面形成层次。
   * 不参与 wash（wash 会把自发光清零）。
   */
  const wreckBeaconMat = materials.emissive(0xffa02e, 2.4);

  /**
   * 红色警戒时给大面积表面加一层暗红自发光（「全场转红」）：墙面、地面、吊顶、立柱，
   * 以及壁柱 / 桁架 / 格栅这些平时很暗的构件（不点亮它们的话，红色警戒时它们会变成纯黑剪影）。
   * 平时强度为 0。数值是线性空间的暗红（约 0.05–0.19），明暗结构仍然靠灯光保留：
   * 大面（墙 / 地 / 顶）亮一档，构件暗一档，两者的对比还在。
   *
   * 不用 emissiveMap：大面积表面（尤其地面是掠射角）每多一次各向异性采样，
   * 整屏要多花 1–2 毫秒；红色警戒只在 Boss 第二阶段出现，这点贴图细节不值得。
   */
  const washEntries = [];
  const wash = (material, intensity) => {
    // 贴图集自带的自发光贴图（喷漆金属）在这里用不上：这一层是均匀的，去掉省一次采样
    if (material.emissiveMap) {
      material.emissiveMap = null;
      material.needsUpdate = true;
    }
    material.emissive = new THREE.Color(0x000000);
    material.emissiveIntensity = 0;
    washEntries.push({ material, intensity });
    return material;
  };
  wash(panelA, 0.19);
  wash(panelB, 0.19);
  wash(plateMat, 0.17);
  wash(hatchMat, 0.14);
  wash(ceilingMat, 0.16);
  wash(pillarMat, 0.18);
  wash(pillarTrimMat, 0.1);
  wash(trimMat, 0.09);
  wash(rimMat, 0.12);
  wash(grateMat, 0.08);
  wash(trussMat, 0.06);
  wash(pitMat, 0.05);
  wash(wreckMat, 0.13);
  wash(wreckBreakMat, 0.1);
  wash(wreckCoreMat, 0.06);

  // ═════════ 地面：同心环 ═════════
  for (const ring of C_FLOOR_RINGS) {
    if (ring.kind === 'hatch') {
      // 井口盖板单独合批：Boss 登场 / 击败时要能打开（见 setHatchOpen）
      hatchBatch.add(hatchMat, discGeometry(cx, cz, ring.r1, FLOOR_Y + C_WELL.coverY, 2, 64), null, false);
    } else if (ring.kind === 'rim') {
      const y = FLOOR_Y + C_WELL.rimY;
      batch.add(rimMat, ringGeometry(cx, cz, ring.r0, ring.r1, y, 1.5, 96), null, false);
      batch.add(rimMat, tubeGeometry(cx, cz, ring.r0, FLOOR_Y, y, 1.5, 96, true), null, false);
      batch.add(rimMat, tubeGeometry(cx, cz, ring.r1, FLOOR_Y, y, 1.5, 96, false), null, false);
    } else if (ring.kind === 'plate') {
      batch.add(plateMat, ringGeometry(cx, cz, ring.r0, ring.r1, FLOOR_Y, 2, 96), null, false);
    } else {
      // 格栅：alphaTest 镂空，透过它能看到下面的坑
      batch.add(grateMat, ringGeometry(cx, cz, ring.r0, ring.r1, FLOOR_Y, 2, 96), null, false);
      const bottom = FLOOR_Y - C_WELL.pitDepth;
      batch.add(pitMat, ringGeometry(cx, cz, ring.r0, ring.r1, bottom, 2, 48), null, false);
      batch.add(pitMat, tubeGeometry(cx, cz, ring.r0, bottom, FLOOR_Y, 2, 48, false), null, false);
      batch.add(pitMat, tubeGeometry(cx, cz, ring.r1, bottom, FLOOR_Y, 2, 48, true), null, false);
      // 坑底的灯带：光从格栅缝里透上来
      const mid = (ring.r0 + ring.r1) / 2;
      batch.add(pitGlow, ringGeometry(cx, cz, mid - 0.16, mid + 0.16, bottom + 0.03, 1, 48), null, false);
    }
  }

  // ═════════ 中央井口：盖板 + 加强筋 + 轮毂 + 井口标识环 ═════════
  const coverY = FLOOR_Y + C_WELL.coverY;
  for (let k = 0; k < C_WELL.ribs; k++) {
    const a = ((k + 0.5) / C_WELL.ribs) * Math.PI * 2;
    const r1 = C_FLOOR_RINGS[0].r1 - 0.12;
    addRadial(hatchBatch, rimMat, a, (C_WELL.hubR + r1) / 2, 0.24, r1 - C_WELL.hubR, coverY, coverY + 0.045, 1.5, ['ny'], false);
  }
  hatchBatch.add(rimMat, cylinderGeometry({ x: cx, z: cz, r: C_WELL.hubR, y0: coverY, y1: coverY + 0.09 }, 1.5, 24), null, false);
  hatchBatch.add(floorGlow, ringGeometry(cx, cz, C_WELL.markR0, C_WELL.markR1, coverY + 0.012, 1, 96), null, false);

  // ═════════ 井口下面的竖井坑（盖板打开才看得见）═════════
  // 盖板沉下去之后露出来的坑：井壁 + 井底 + 井底两圈熔岩灯带。Boss 升起 / 下沉时身体占满大半个坑。
  const wellR = C_FLOOR_RINGS[0].r1;
  const wellBottom = FLOOR_Y - C_WELL.shaftDepth;
  batch.add(pitMat, tubeGeometry(cx, cz, wellR, wellBottom, FLOOR_Y, 2, 64, true), null, false);
  batch.add(pitMat, discGeometry(cx, cz, wellR, wellBottom, 2, 64), null, false);
  batch.add(pitGlow, ringGeometry(cx, cz, 1.0, 1.9, wellBottom + 0.04, 1, 48), null, false);
  batch.add(pitGlow, ringGeometry(cx, cz, 2.9, 3.5, wellBottom + 0.04, 1, 64), null, false);

  // ═════════ 地面引导线（自发光，格栅环上不画）═════════
  const isGrate = (radius) => C_FLOOR_RINGS.some((g) => g.kind === 'grate' && radius > g.r0 - 1e-6 && radius < g.r1 + 1e-6);
  /** 沿 Z 的一条线：按半径切成几段，跳过格栅环 */
  const lineSegments = (x, zFrom, zTo) => {
    const cuts = [zFrom];
    for (const g of C_FLOOR_RINGS) {
      if (g.kind !== 'grate') continue;
      for (const radius of [g.r0, g.r1]) {
        if (radius <= Math.abs(x)) continue;
        const z = cz + Math.sqrt(radius * radius - x * x);
        if (z > Math.min(zFrom, zTo) && z < Math.max(zFrom, zTo)) cuts.push(z);
      }
    }
    cuts.push(zTo);
    cuts.sort((p, q) => p - q);
    const out = [];
    for (let i = 0; i < cuts.length - 1; i++) {
      const mid = (cuts[i] + cuts[i + 1]) / 2;
      if (cuts[i + 1] - cuts[i] < 0.05) continue;
      if (isGrate(Math.hypot(x, mid - cz))) continue;
      out.push([cuts[i], cuts[i + 1]]);
    }
    return out;
  };
  for (const mark of C_FLOOR_MARKS) {
    const y = FLOOR_Y + 0.012;
    if (mark.kind === 'ring') {
      batch.add(floorGlow, ringGeometry(cx, cz, mark.r0, mark.r1, y, 1, 96), null, false);
    } else if (mark.kind === 'line') {
      for (const [z0, z1] of lineSegments(mark.x, mark.z0, mark.z1)) {
        batch.add(
          floorGlow,
          boxGeometry({ minX: mark.x - mark.w / 2, maxX: mark.x + mark.w / 2, minY: FLOOR_Y, maxY: y, minZ: z0, maxZ: z1 }, 1, { skip: ['ny'] }),
          null,
          false,
        );
      }
    } else {
      addRadial(batch, floorGlow, mark.a, (mark.r0 + mark.r1) / 2, mark.w, mark.r1 - mark.r0, FLOOR_Y, y, 1, ['ny'], false);
    }
  }

  // ═════════ 环形墙：22 段墙板 + 壁柱 + 竖向灯带 ═════════
  for (let i = 0; i < C_WALL_BAYS; i++) {
    const a0 = A0 + BAY * i;
    batch.add(
      i % 2 === 0 ? panelA : panelB,
      arcWallGeometry(cx, cz, WALL_R, a0, a0 + BAY, 0, CEILING_Y, 2, 6),
      null,
      true,
    );
  }
  for (let i = 1; i < C_WALL_BAYS; i++) {
    const a = pilasterAngle(i);
    addRadial(batch, trimMat, a, WALL_R - C_WALL.pilasterDepth / 2, C_WALL.pilasterWidth, C_WALL.pilasterDepth, 0, CEILING_Y, 1.5, ['ny', 'py'], true);
    addRadial(
      batch,
      stripGlow,
      a,
      WALL_R - C_WALL.pilasterDepth - C_WALL.stripDepth / 2,
      C_WALL.stripWidth,
      C_WALL.stripDepth,
      C_WALL.stripY0,
      C_WALL.stripY1,
      1,
      ['ny', 'py'],
      false,
    );
  }
  // 踢脚线
  const skirtR = WALL_R - C_WALL.skirtingDepth;
  batch.add(trimMat, tubeGeometry(cx, cz, skirtR, 0, C_WALL.skirtingHeight, 1.5, 120, true, A0, A1), null, false);
  batch.add(trimMat, ringGeometry(cx, cz, skirtR, WALL_R, C_WALL.skirtingHeight, 1.5, 120, false, A0, A1), null, false);
  // 腰线
  const railR = WALL_R - C_WALL.railDepth;
  batch.add(trimMat, tubeGeometry(cx, cz, railR, C_WALL.railY, C_WALL.railY + C_WALL.railHeight, 1.5, 120, true, A0, A1), null, false);
  batch.add(trimMat, ringGeometry(cx, cz, railR, WALL_R, C_WALL.railY, 1.5, 120, true, A0, A1), null, false);
  batch.add(trimMat, ringGeometry(cx, cz, railR, WALL_R, C_WALL.railY + C_WALL.railHeight, 1.5, 120, false, A0, A1), null, false);
  // 腰线上的应急灯带：平时是熄灭的黑槽，红色警戒时亮起
  batch.add(
    railAlert,
    tubeGeometry(cx, cz, railR - 0.015, C_WALL.railY + 0.035, C_WALL.railY + C_WALL.railHeight - 0.035, 1.5, 120, true, A0, A1),
    null,
    false,
  );

  // 通道口两侧的门垛：把圆弧墙的端头和通道侧墙接上（朝通道的那一面与通道侧墙共面，不生成）
  for (const sign of [-1, 1]) {
    const minX = sign > 0 ? 3.0 : -4.35;
    const maxX = sign > 0 ? 4.35 : -3.0;
    batch.add(
      trimMat,
      boxGeometry({ minX, maxX, minY: 0, maxY: CEILING_Y, minZ: cz + R - 1.0, maxZ: cz + R + 0.3 }, 1.5, {
        skip: ['ny', 'py', sign > 0 ? 'nx' : 'px', 'pz'],
      }),
      null,
      true,
    );
    // 门垛朝井内的一面也装一条灯带
    batch.add(
      stripGlow,
      boxGeometry(
        { minX: sign * 3.62 - C_WALL.stripWidth / 2, maxX: sign * 3.62 + C_WALL.stripWidth / 2, minY: C_WALL.stripY0, maxY: C_WALL.stripY1, minZ: cz + R - 1.06, maxZ: cz + R - 1.0 },
        1,
        { skip: ['ny', 'py', 'pz'] },
      ),
      null,
      false,
    );
  }

  // ═════════ 贴墙道具（凸出墙面 ≤ 0.42 米）═════════
  const bakeOnWall = (key, angle, y, scale, protrude, anchor) => {
    const bbox = props.bboxOf(key);
    if (!bbox) return null;
    const size = new THREE.Vector3();
    bbox.getSize(size);
    // 模型正面（+Z）朝向圆心：按包围盒深度把它摆到「最多凸出 protrude」的位置
    const radius = WALL_R - protrude + (size.z * scale) / 2;
    const matrix = props.anchorMatrix(key, cx + Math.sin(angle) * radius, y, cz + Math.cos(angle) * radius, angle + Math.PI, scale, anchor);
    return props.bake(batch, key, { matrix, tweak: C_PROP_TWEAK });
  };
  for (const spec of C_WALL_PROPS) {
    if (!props.has(spec.model)) {
      report.missingModels.push(`C 区贴墙道具 ${spec.model}`);
      continue;
    }
    const angle = spec.pilaster !== undefined ? pilasterAngle(spec.pilaster) : bayCenter(spec.bay);
    const box = bakeOnWall(spec.model, angle, spec.y, spec.scale, spec.protrude, spec.anchor);
    if (box) {
      const where = spec.pilaster !== undefined ? `C 区环形墙壁柱 ${spec.pilaster}` : `C 区环形墙第 ${spec.bay} 段`;
      report.props.push({ model: spec.model, where, note: spec.note });
    }
  }

  // ═════════ 吊顶环 + 井口环梁 + 放射桁架 ═════════
  const collarInner = C_SHAFT.r;
  const collarOuter = C_SHAFT.r + C_SHAFT.collarWidth;
  batch.add(ceilingMat, ringGeometry(cx, cz, collarOuter, R + 0.3, CEILING_Y, 3, 96, true), null, false);
  batch.add(trimMat, ringGeometry(cx, cz, collarInner, collarOuter, SHAFT_Y0, 1.5, 96, true), null, false);
  batch.add(trimMat, tubeGeometry(cx, cz, collarOuter, SHAFT_Y0, CEILING_Y, 1.5, 96, false), null, false);
  const trussCount = 12;
  for (let k = 0; k < trussCount; k++) {
    const a = (k / trussCount) * Math.PI * 2;
    addRadial(batch, trussMat, a, (collarOuter + R) / 2, 0.3, R - collarOuter, CEILING_Y - 0.55, CEILING_Y - 0.2, 1.5, ['py'], false);
  }

  // ═════════ 吊顶下的结构板（挂在吊顶下沿）═════════
  if (props.has(C_CEILING_PANELS.model)) {
    for (let k = 0; k < C_CEILING_PANELS.count; k++) {
      const a = ((k + 0.5) / C_CEILING_PANELS.count) * Math.PI * 2;
      const matrix = props.anchorMatrix(
        C_CEILING_PANELS.model,
        cx + Math.sin(a) * C_CEILING_PANELS.radius,
        CEILING_Y,
        cz + Math.cos(a) * C_CEILING_PANELS.radius,
        a,
        C_CEILING_PANELS.scale,
        'top',
      );
      const box = props.bake(batch, C_CEILING_PANELS.model, { matrix, tweak: C_PROP_TWEAK });
      if (box) report.props.push({ model: C_CEILING_PANELS.model, where: 'C 区吊顶外环', note: '结构板' });
    }
  } else {
    report.missingModels.push(`C 区吊顶结构板 ${C_CEILING_PANELS.model}`);
  }

  // ═════════ 吊顶灯：灯具模型 + 高亮自发光灯体 ═════════
  for (const lamp of C_CEILING_LAMPS) {
    if (props.has('lightCeiling')) {
      const matrix = props.anchorMatrix('lightCeiling', lamp.x, lamp.y, lamp.z, 0, 1.6, 'top');
      props.bake(batch, 'lightCeiling', { matrix });
      report.props.push({ model: 'lightCeiling', where: 'C 区吊顶', note: '暗青顶灯' });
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

  // ═════════ 竖井：井壁 + 逐层变暗的环形结构 + 井顶天光口 ═════════
  const wallTex = assets && assets.textures && assets.textures.wallPanels ? assets.textures.wallPanels.map : null;
  const shaftUniforms = {
    uMap: { value: wallTex },
    uTint: { value: new THREE.Color(0x2f4a52) },
    uGlow: { value: new THREE.Color(CYAN).multiplyScalar(1.5) },
    uGlowAlert: { value: new THREE.Color(ALERT).multiplyScalar(1.5) },
    uSky: { value: new THREE.Color(0xbdeeff) },
    uSkyDir: { value: new THREE.Vector3(0.25, 0.55, 0.8).normalize() },
    uCenter: { value: new THREE.Vector2(cx, cz) },
    uY0: { value: SHAFT_Y0 },
    uY1: { value: C_SHAFT.top },
    uRingStep: { value: C_SHAFT.ringStep },
    uRingInner: { value: C_SHAFT.r - C_SHAFT.ringDepth },
    uPulse: { value: 1 },
    uAlert: { value: 0 },
  };
  const shaftMaterial = new THREE.ShaderMaterial({
    name: 'zoneC:shaft',
    uniforms: shaftUniforms,
    vertexShader: SHAFT_VERT,
    fragmentShader: SHAFT_FRAG,
    fog: false,
  });
  const skyUniforms = {
    uSky: { value: new THREE.Color(0xbdeeff) },
    uCenter: { value: new THREE.Vector2(cx, cz) },
    uRadius: { value: C_SHAFT.r },
    uAlert: { value: 0 },
  };
  const skyMaterial = new THREE.ShaderMaterial({
    name: 'zoneC:shaftSky',
    uniforms: skyUniforms,
    vertexShader: SHAFT_VERT,
    fragmentShader: SKY_FRAG,
    fog: false,
  });
  ownMaterials.push(shaftMaterial, skyMaterial);

  const shaftWallR = C_SHAFT.r;
  const ringInner = C_SHAFT.r - C_SHAFT.ringDepth;
  shaftBatch.add(shaftMaterial, tubeGeometry(cx, cz, shaftWallR, SHAFT_Y0, C_SHAFT.top, 4, 48, true), null, false);
  for (let y = SHAFT_Y0 + C_SHAFT.ringStep; y + C_SHAFT.ringHeight < C_SHAFT.top - 1; y += C_SHAFT.ringStep) {
    shaftBatch.add(shaftMaterial, tubeGeometry(cx, cz, ringInner, y, y + C_SHAFT.ringHeight, 4, 48, true), null, false);
    shaftBatch.add(shaftMaterial, ringGeometry(cx, cz, ringInner, shaftWallR, y, 4, 48, true), null, false);
    shaftBatch.add(shaftMaterial, ringGeometry(cx, cz, ringInner, shaftWallR, y + C_SHAFT.ringHeight, 4, 48, false), null, false);
  }
  for (let k = 0; k < C_SHAFT.ribs; k++) {
    const a = ((k + 0.5) / C_SHAFT.ribs) * Math.PI * 2;
    addRadial(shaftBatch, shaftMaterial, a, shaftWallR - 0.11, 0.34, 0.22, SHAFT_Y0, C_SHAFT.top, 4, ['ny', 'py'], false);
  }
  shaftBatch.add(skyMaterial, discGeometry(cx, cz, C_SHAFT.r, C_SHAFT.top, 1, 48, true), null, false);

  // ═════════ 四根承重柱（完好形态）═════════
  const pillars = level.colliders.filter((c) => c.zone === 'C' && c.type === 'cyl');
  const batchFor = (map, id) => {
    let b = map.get(id);
    if (!b) {
      b = new StaticBatcher();
      map.set(id, b);
    }
    return b;
  };
  for (const c of pillars) {
    const { x, z, r } = c;
    const pillarBatch = batchFor(pillarBatches, c.wreckId || c.id);
    const bodyR = r - 0.04;
    const baseTop = 0.45;
    const capBottom = CEILING_Y - 0.45;
    pillarBatch.add(pillarMat, cylinderGeometry({ x, z, r: bodyR, y0: baseTop, y1: capBottom }, 1.5, 32), null, true);
    pillarBatch.add(pillarTrimMat, cylinderGeometry({ x, z, r: r + 0.14, y0: 0, y1: baseTop }, 1.5, 32), null, true);
    pillarBatch.add(pillarTrimMat, cylinderGeometry({ x, z, r: r + 0.14, y0: capBottom, y1: CEILING_Y }, 1.5, 32), null, true);
    pillarBatch.add(pillarTrimMat, ringGeometry(x, z, bodyR, r + 0.14, capBottom, 1.5, 32, true), null, false);
    // 中箍 + 一圈灯环（cylinderGeometry 只有顶盖，中箍底面自己补一圈环）
    pillarBatch.add(pillarTrimMat, cylinderGeometry({ x, z, r: r + 0.08, y0: 2.45, y1: 2.85 }, 1.5, 32), null, true);
    pillarBatch.add(pillarTrimMat, ringGeometry(x, z, bodyR, r + 0.08, 2.45, 1.5, 32, true), null, false);
    pillarBatch.add(pillarGlow, cylinderGeometry({ x, z, r: r + 0.1, y0: 2.58, y1: 2.72 }, 1, 32, { cap: false }), null, false);
    // 线缆：四根竖管贴在柱身的四个斜角上
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      pillarBatch.add(
        cableMat,
        cylinderGeometry({ x: x + Math.sin(a) * (r + 0.01), z: z + Math.cos(a) * (r + 0.01), r: 0.075, y0: baseTop, y1: capBottom }, 1, 8, { cap: false }),
        null,
        false,
      );
    }
    // 四条竖向灯带：灯槽 + 灯体
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2;
      addRadial(pillarBatch, pillarTrimMat, a, bodyR + 0.02, 0.3, 0.08, 1.1, CEILING_Y - 0.9, 1.5, ['ny', 'py'], false, x, z);
      addRadial(pillarBatch, pillarGlow, a, bodyR + 0.07, 0.12, 0.04, 1.25, CEILING_Y - 1.05, 1, ['ny', 'py'], false, x, z);
    }
  }

  // ═════════ 立柱残骸（按 level.pillarWrecks 的同一份数据生成）═════════
  const rand = makeRand(977);
  const stumpTops = [];
  for (const wreck of level.pillarWrecks || []) {
    const wreckBatch = batchFor(wreckBatches, wreck.id);
    const s = wreck.stump;
    const breakY = s.y1 - 0.2;
    stumpTops.push({ x: s.x, z: s.z, y: breakY, id: wreck.id });
    wreckBatch.add(wreckMat, cylinderGeometry({ x: s.x, z: s.z, r: s.r - 0.05, y0: 0.45, y1: breakY }, 1.5, 28), null, true);
    // 柱脚的底座还在（和完好的立柱同一套）
    wreckBatch.add(pillarTrimMat, cylinderGeometry({ x: s.x, z: s.z, r: s.r + 0.14, y0: 0, y1: 0.45 }, 1.5, 32), null, true);
    // 断口：外圈一圈高低不平的碎块
    const pieces = 9;
    for (let k = 0; k < pieces; k++) {
      const a = (k / pieces) * Math.PI * 2 + rand() * 0.3;
      const h = 0.05 + rand() * 0.24;
      const radius = s.r - 0.3 + rand() * 0.12;
      addRadial(wreckBatch, wreckBreakMat, a, radius, 0.6 + rand() * 0.25, 0.42, breakY - 0.02, breakY + h, 1.5, ['ny'], true, s.x, s.z);
    }
    // 断口中心的芯
    wreckBatch.add(wreckCoreMat, cylinderGeometry({ x: s.x, z: s.z, r: s.r - 0.5, y0: breakY - 0.25, y1: breakY - 0.1 }, 1.5, 20), null, false);
    // 还没断电的灯带：残骸上留两截短灯带（立柱被撞断后灯还亮着，才看得出是同一根柱子）
    for (let k = 0; k < 4; k++) {
      if (k % 2 === 1) continue;
      const a = (k / 4) * Math.PI * 2;
      const top = breakY - 0.06 - rand() * 0.25;
      addRadial(wreckBatch, pillarTrimMat, a, s.r - 0.03, 0.3, 0.08, 0.12, top + 0.06, 1.5, ['ny'], false, s.x, s.z);
      addRadial(wreckBatch, pillarGlow, a, s.r + 0.02, 0.12, 0.04, 0.16, top, 1, ['ny'], false, s.x, s.z);
    }
    // 外露的钢筋
    for (let k = 0; k < 4; k++) {
      const a = rand() * Math.PI * 2;
      const radius = 0.3 + rand() * 0.5;
      const rod = cylinderGeometry({ x: 0, z: 0, r: 0.035, y0: 0, y1: 0.45 + rand() * 0.25 }, 1, 6, { cap: false });
      const matrix = new THREE.Matrix4()
        .makeTranslation(s.x + Math.sin(a) * radius, breakY - 0.05, s.z + Math.cos(a) * radius)
        .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((rand() - 0.5) * 0.8, 0, (rand() - 0.5) * 0.8)));
      wreckBatch.add(cableMat, rod, matrix, false);
    }
    // 断柱柱脚的琥珀色警示环（贴在柱脚底座外圈）
    wreckBatch.add(
      wreckBeaconMat,
      cylinderGeometry({ x: s.x, z: s.z, r: s.r + 0.155, y0: 0.3, y1: 0.36 }, 1.5, 32, { cap: false }),
      null,
      false,
    );
    // 两块碎块：主体贴合碰撞盒，顶上压几块斜放的碎渣
    wreck.debris.forEach((d, index) => {
      const inset = 0.04;
      const top = d.y1 - 0.2;
      wreckBatch.add(
        wreckMat,
        boxGeometry({ minX: d.minX + inset, maxX: d.maxX - inset, minY: 0, maxY: top, minZ: d.minZ + inset, maxZ: d.maxZ - inset }, 1.5),
        null,
        true,
      );
      // 四个侧面顶部各一条琥珀色警示灯带（凸出侧面 2 厘米，从任何角度都看得见）
      const bandY0 = top - 0.11;
      const bandY1 = top - 0.05;
      const e = 0.02;
      wreckBatch.add(wreckBeaconMat, boxGeometry({ minX: d.minX - e, maxX: d.maxX + e, minY: bandY0, maxY: bandY1, minZ: d.minZ - e, maxZ: d.minZ + inset }, 1.5), null, false);
      wreckBatch.add(wreckBeaconMat, boxGeometry({ minX: d.minX - e, maxX: d.maxX + e, minY: bandY0, maxY: bandY1, minZ: d.maxZ - inset, maxZ: d.maxZ + e }, 1.5), null, false);
      wreckBatch.add(wreckBeaconMat, boxGeometry({ minX: d.minX - e, maxX: d.minX + inset, minY: bandY0, maxY: bandY1, minZ: d.minZ, maxZ: d.maxZ }, 1.5), null, false);
      wreckBatch.add(wreckBeaconMat, boxGeometry({ minX: d.maxX - inset, maxX: d.maxX + e, minY: bandY0, maxY: bandY1, minZ: d.minZ, maxZ: d.maxZ }, 1.5), null, false);
      for (let k = 0; k < 3; k++) {
        const size = 0.24 + rand() * 0.3;
        const px = d.minX + 0.25 + rand() * (d.maxX - d.minX - 0.5);
        const pz = d.minZ + 0.25 + rand() * (d.maxZ - d.minZ - 0.5);
        const geometry = boxGeometry({ minX: -size, maxX: size, minY: 0, maxY: 0.1 + rand() * 0.1, minZ: -size * 0.7, maxZ: size * 0.7 }, 1.5);
        const matrix = new THREE.Matrix4()
          .makeTranslation(px, top - 0.03, pz)
          .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((rand() - 0.5) * 0.4, rand() * Math.PI, (rand() - 0.5) * 0.4)));
        wreckBatch.add(wreckBreakMat, geometry, matrix, true);
      }
      // 大块上压一截断掉的柱箍
      if (index === 0) {
        const collar = cylinderGeometry({ x: 0, z: 0, r: 0.44, y0: -0.3, y1: 0.3 }, 1.5, 20);
        const matrix = new THREE.Matrix4()
          .makeTranslation((d.minX + d.maxX) / 2, top - 0.04, (d.minZ + d.maxZ) / 2)
          .multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2));
        wreckBatch.add(pillarTrimMat, collar, matrix, true);
      }
    });
  }

  // ═════════ 组装 ═════════
  const group = new THREE.Group();
  group.name = 'zoneC';
  const main = batch.build({ name: 'zoneC' });
  const intact = new THREE.Group();
  intact.name = 'zoneC-pillars';
  const wrecked = new THREE.Group();
  wrecked.name = 'zoneC-wrecks';
  /** @type {Map<string, {intact: THREE.Object3D|null, wrecked: THREE.Object3D|null}>} */
  const pillarMeshes = new Map();
  for (const [id, b] of pillarBatches) {
    const mesh = b.build({ name: `zoneC-pillar:${id}` });
    intact.add(mesh);
    pillarMeshes.set(id, { intact: mesh, wrecked: null });
  }
  for (const [id, b] of wreckBatches) {
    const mesh = b.build({ name: `zoneC-wreck:${id}` });
    mesh.visible = false;
    wrecked.add(mesh);
    const entry = pillarMeshes.get(id) || { intact: null, wrecked: null };
    entry.wrecked = mesh;
    pillarMeshes.set(id, entry);
  }
  const hatch = hatchBatch.build({ name: 'zoneC-hatch' });
  const shaft = shaftBatch.build({ name: 'zoneC-shaft' });
  group.add(main, intact, wrecked, hatch, shaft);

  // ── 竖井光柱里的浮尘（固定容量的点云，不新建不销毁）──
  const dustCap = Math.round(QUALITY.high.dustCount * 0.45); // [ui-audio]
  let dust = null;
  if (dustCap > 0 && assets && assets.fx && assets.fx.glow) {
    const dustRand = makeRand(20261204);
    const positions = new Float32Array(dustCap * 3);
    const sizes = new Float32Array(dustCap);
    const phases = new Float32Array(dustCap);
    const velocities = new Float32Array(dustCap * 3);
    const DUST_R = 4.4;
    const DUST_TOP = 15;
    for (let i = 0; i < dustCap; i++) {
      const a = dustRand() * Math.PI * 2;
      const radius = Math.sqrt(dustRand()) * DUST_R;
      positions[i * 3] = cx + Math.sin(a) * radius;
      positions[i * 3 + 1] = 0.4 + dustRand() * (DUST_TOP - 0.4);
      positions[i * 3 + 2] = cz + Math.cos(a) * radius;
      sizes[i] = 0.03 + dustRand() * 0.05;
      phases[i] = dustRand() * Math.PI * 2;
      velocities[i * 3] = (dustRand() * 2 - 1) * 0.06;
      velocities[i * 3 + 1] = -0.03 - dustRand() * 0.07;
      velocities[i * 3 + 2] = (dustRand() * 2 - 1) * 0.06;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, 8, cz), 20);
    const uniforms = {
      uMap: { value: assets.fx.glow },
      uColor: { value: new THREE.Color(0xcfeeff) },
      uIntensity: { value: 1.15 },
      uTime: { value: 0 },
      uPixelScale: { value: 1080 },
    };
    const material = new THREE.ShaderMaterial({
      name: 'zoneC:dust',
      uniforms,
      vertexShader: DUST_VERT,
      fragmentShader: DUST_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      fog: false,
    });
    const points = new THREE.Points(geometry, material);
    points.name = 'zoneC:dust';
    points.frustumCulled = false;
    points.renderOrder = 6;
    points.onBeforeRender = (renderer) => {
      uniforms.uPixelScale.value = pixelScaleFrom(renderer);
    };
    ownMaterials.push(material);
    group.add(points);
    dust = { points, positions, velocities, uniforms, geometry, material, count: dustCap, radius: DUST_R, top: DUST_TOP };
  }

  // ── 残骸上的电火花（固定容量的对象池：只有残骸形态才发射）──
  const sparkCap = 48; // [ui-audio]
  let sparks = null;
  if (sparkCap > 0 && stumpTops.length > 0 && assets && assets.fx && (assets.fx.spark01 || assets.fx.glow)) {
    const positions = new Float32Array(sparkCap * 3);
    const sizes = new Float32Array(sparkCap);
    const alphas = new Float32Array(sparkCap);
    const velocities = new Float32Array(sparkCap * 3);
    const life = new Float32Array(sparkCap);
    const maxLife = new Float32Array(sparkCap);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, 1, cz), 30);
    const uniforms = {
      uMap: { value: assets.fx.spark01 || assets.fx.glow },
      uColor: { value: new THREE.Color(0x9fefff).multiplyScalar(2.6) },
      uPixelScale: { value: 1080 },
    };
    const material = new THREE.ShaderMaterial({
      name: 'zoneC:sparks',
      uniforms,
      vertexShader: SPARK_VERT,
      fragmentShader: SPARK_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      fog: false,
    });
    const points = new THREE.Points(geometry, material);
    points.name = 'zoneC:sparks';
    points.frustumCulled = false;
    points.renderOrder = 7;
    points.onBeforeRender = (renderer) => {
      uniforms.uPixelScale.value = pixelScaleFrom(renderer);
    };
    ownMaterials.push(material);
    group.add(points);
    sparks = { points, positions, sizes, alphas, velocities, life, maxLife, uniforms, geometry, material, count: sparkCap, emit: 0 };
  }
  const sparkRand = makeRand(4242);

  // ── 状态 ──
  let time = 0;
  let redAlert = false;
  /** 已经是残骸形态的立柱 id */
  const wreckedIds = new Set();
  /** 井口盖板的打开程度：0 = 盖着，1 = 完全沉进竖井坑 */
  let hatchOpen = 0;
  const HATCH_TRAVEL = C_WELL.shaftDepth - 0.25;

  function setRedAlert(on) {
    redAlert = on === true;
    for (const entry of alertEntries) {
      entry.material.emissive.copy(redAlert ? entry.alert : entry.normal);
      entry.material.emissiveIntensity = redAlert ? entry.alertIntensity : entry.base;
    }
    for (const entry of washEntries) {
      entry.material.emissive.set(redAlert ? ALERT_WASH : 0x000000);
      entry.material.emissiveIntensity = redAlert ? entry.intensity : 0;
    }
    shaftUniforms.uAlert.value = redAlert ? 1 : 0;
    skyUniforms.uAlert.value = redAlert ? 1 : 0;
    if (dust) dust.uniforms.uColor.value.set(redAlert ? 0xffb0a0 : 0xcfeeff);
    if (sparks) sparks.uniforms.uColor.value.set(redAlert ? 0xff8a70 : 0x9fefff).multiplyScalar(2.6);
  }

  /** 某一根立柱换成残骸形态（或复原） */
  function setPillarWrecked(id, on) {
    const entry = pillarMeshes.get(id);
    if (!entry) return;
    const wreckedNow = on === true;
    if (entry.intact) entry.intact.visible = !wreckedNow;
    if (entry.wrecked) entry.wrecked.visible = wreckedNow;
    if (wreckedNow) wreckedIds.add(id);
    else wreckedIds.delete(id);
  }

  function setPillarsDown(on) {
    for (const id of pillarMeshes.keys()) setPillarWrecked(id, on);
    if (on !== true && sparks) {
      sparks.life.fill(0);
      sparks.alphas.fill(0);
      sparks.geometry.attributes.aAlpha.needsUpdate = true;
    }
  }

  /** 井口盖板：0 = 盖着，1 = 沉进竖井坑（登场时打开、Boss 升起后合上、击败下沉时再打开） */
  function setHatchOpen(k) {
    hatchOpen = Math.min(1, Math.max(0, k));
    hatch.position.y = -HATCH_TRAVEL * hatchOpen;
  }

  function update(dt) {
    time += dt;
    // 灯带呼吸：正常时缓慢起伏，红色警戒时快速脉动
    const strip = alertEntries[0];
    const breathe = redAlert
      ? 0.74 + 0.26 * Math.abs(Math.sin(time * 2.4))
      : 0.9 + 0.1 * Math.sin(time * 1.3);
    strip.material.emissiveIntensity = (redAlert ? strip.alertIntensity : strip.base) * breathe;
    shaftUniforms.uPulse.value = redAlert
      ? 0.7 + 0.3 * Math.abs(Math.sin(time * 2.4))
      : 0.88 + 0.12 * Math.sin(time * 0.9);

    // 竖井光柱里的浮尘：缓慢飘落，飘出范围就从另一侧回来
    if (dust?.points.visible) { // [ui-audio]
      dust.uniforms.uTime.value = time;
      const { positions, velocities, count, radius, top } = dust;
      for (let i = 0; i < count; i++) {
        const ix = i * 3;
        positions[ix] += velocities[ix] * dt;
        positions[ix + 1] += velocities[ix + 1] * dt;
        positions[ix + 2] += velocities[ix + 2] * dt;
        if (positions[ix + 1] < 0.3) positions[ix + 1] = top;
        const dx = positions[ix] - cx;
        const dz = positions[ix + 2] - cz;
        if (dx * dx + dz * dz > radius * radius) {
          positions[ix] = cx - dx * 0.85;
          positions[ix + 2] = cz - dz * 0.85;
        }
      }
      dust.geometry.attributes.position.needsUpdate = true;
    }

    // 残骸上的电火花（只从已经被撞毁的立柱上冒）
    if (sparks?.points.visible) { // [ui-audio]
      const { positions, sizes, alphas, velocities, life, maxLife, count } = sparks;
      if (wreckedIds.size > 0) {
        const activeTops = stumpTops.filter((top) => wreckedIds.has(top.id));
        sparks.emit += dt * 26 * Math.min(1, activeTops.length / 2);
        while (sparks.emit >= 1 && activeTops.length > 0) {
          sparks.emit -= 1;
          // 找第一个空闲的粒子（对象池：固定容量，循环复用）
          let slot = -1;
          for (let i = 0; i < count; i++) {
            if (life[i] <= 0) {
              slot = i;
              break;
            }
          }
          if (slot < 0) break;
          const top = activeTops[Math.floor(sparkRand() * activeTops.length)];
          const a = sparkRand() * Math.PI * 2;
          const r = sparkRand() * 0.9;
          positions[slot * 3] = top.x + Math.sin(a) * r;
          positions[slot * 3 + 1] = top.y + 0.05;
          positions[slot * 3 + 2] = top.z + Math.cos(a) * r;
          velocities[slot * 3] = (sparkRand() * 2 - 1) * 1.6;
          velocities[slot * 3 + 1] = 1.2 + sparkRand() * 2.2;
          velocities[slot * 3 + 2] = (sparkRand() * 2 - 1) * 1.6;
          maxLife[slot] = 0.4 + sparkRand() * 0.5;
          life[slot] = maxLife[slot];
          sizes[slot] = 0.16 + sparkRand() * 0.2;
        }
      }
      for (let i = 0; i < count; i++) {
        if (life[i] <= 0) continue;
        life[i] -= dt;
        const ix = i * 3;
        velocities[ix + 1] -= 9 * dt;
        positions[ix] += velocities[ix] * dt;
        positions[ix + 1] += velocities[ix + 1] * dt;
        positions[ix + 2] += velocities[ix + 2] * dt;
        if (positions[ix + 1] < 0.03) {
          positions[ix + 1] = 0.03;
          velocities[ix + 1] *= -0.35;
        }
        alphas[i] = life[i] > 0 ? Math.min(1, (life[i] / maxLife[i]) * 1.6) : 0;
      }
      sparks.geometry.attributes.position.needsUpdate = true;
      sparks.geometry.attributes.aSize.needsUpdate = true;
      sparks.geometry.attributes.aAlpha.needsUpdate = true;
    }
  }

  // [ui-audio] 轨道与预警灯保持独立，低档仅关闭非必要粒子。
  function setQuality(next) {
    if (dust) {
      dust.count = Math.round((next?.dustCount ?? QUALITY.high.dustCount) * 0.45);
      dust.points.visible = dust.count > 0;
      dust.geometry.setDrawRange(0, dust.count);
    }
    if (sparks) sparks.points.visible = next?.id !== 'low';
  }

  setQuality(quality);
  group.userData.setQuality = setQuality;
  group.userData.update = update;
  group.userData.setRedAlert = setRedAlert;
  group.userData.setPillarsDown = setPillarsDown;
  group.userData.setPillarWrecked = setPillarWrecked;
  group.userData.setHatchOpen = setHatchOpen;
  group.userData.dispose = () => {
    for (const material of ownMaterials) material.dispose();
    ownMaterials.length = 0;
  };

  return group;
}
