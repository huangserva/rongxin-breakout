/**
 * 盾卫专用演出部件：弧形能量盾、背部橙色散热口、地面冲撞预警带。
 *
 * 三个部件都是「固定几何体 + 每帧改 uniform」：
 *   - 盾面：一个开口的圆弧柱面（半径 / 高度 / 张角全部取自 CONFIG.enemies.guard，
 *     和逻辑层的判定完全一致），着色器里叠菲涅尔边缘光、流动的六边形网格、自下而上的扫描线，
 *     被击中处按「命中点的局部坐标 + 起始时间」激起一圈向外扩散的涟漪。
 *     每个实例一份材质（涟漪各记各的），几何体全局共享。
 *   - 散热口：一块深色外壳 + 一块高亮橙色内芯 + 两条散热格栅，挂在 Body 骨骼上跟着躯干动。
 *   - 预警带：贴在地面上的一条长带，箭头沿冲撞方向流动，蓄力越久越亮。
 *
 * 不加任何常驻灯：亮度全部走 emissive / ShaderMaterial，由后期泛光提亮。
 */

import * as THREE from 'three';
import { CONFIG } from '../../sim/config.js';

const G = CONFIG.enemies.guard;
const HALF = (G.shieldHalfAngleDeg * Math.PI) / 180;

/** 盾面上同时保留的涟漪数（满了就顶掉最老的一个） */
export const MAX_RIPPLES = 4;

/** 盾面配色（线性空间倍率）：青为主体，橙出现在扫描线、边框与涟漪里 */
const CYAN = new THREE.Color(0.1, 0.78, 0.88);
const ORANGE = new THREE.Color(1.0, 0.4, 0.08);
/** 蓄力时身体发红的颜色 */
export const WINDUP_RED = new THREE.Color(1.0, 0.1, 0.03);

let shieldGeometry = null;
let stripGeometry = null;
let ventHousingGeometry = null;
let ventCoreGeometry = null;
let ventSlatGeometry = null;

function getShieldGeometry() {
  if (!shieldGeometry) {
    // CylinderGeometry 的 theta = π 朝 -Z（逻辑层 yaw = 0 的正前方），向左右各展开 shieldHalfAngleDeg
    shieldGeometry = new THREE.CylinderGeometry(
      G.shieldRadius,
      G.shieldRadius,
      G.shieldHeight,
      48,
      8,
      true,
      Math.PI - HALF,
      HALF * 2,
    );
    // 底边贴地
    shieldGeometry.translate(0, G.shieldHeight / 2, 0);
  }
  return shieldGeometry;
}

function getStripGeometry() {
  if (!stripGeometry) {
    // 平躺在地上的单位长条：x ∈ [-0.5, 0.5]（宽），z ∈ [-0.5, 0.5]（长，-Z 是冲撞方向）
    stripGeometry = new THREE.PlaneGeometry(1, 1, 1, 1);
    stripGeometry.rotateX(-Math.PI / 2);
  }
  return stripGeometry;
}

const SHIELD_VERTEX = /* glsl */ `
  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec2 vUv;
  void main() {
    vLocal = position;
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const SHIELD_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uPower;
  uniform float uFlash;
  uniform vec3 uCyan;
  uniform vec3 uOrange;
  uniform vec4 uRipples[${MAX_RIPPLES}];
  uniform float uArc;
  uniform float uHeight;
  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec2 vUv;

  // 六边形网格：返回 (格子内坐标, 到格子中心的六边形距离 0..0.5)
  vec3 hexGrid(vec2 p) {
    const vec2 s = vec2(1.0, 1.7320508);
    vec4 hC = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
    vec4 h = vec4(p - hC.xy * s, p - (hC.zw + 0.5) * s);
    vec2 q = abs(dot(h.xy, h.xy) < dot(h.zw, h.zw) ? h.xy : h.zw);
    return vec3(q, max(q.x * 0.5 + q.y * 0.8660254, q.x));
  }

  void main() {
    vec3 view = normalize(cameraPosition - vWorld);
    float ndv = abs(dot(normalize(vNormalW), view));
    // 菲涅尔：越贴着视线看越亮，盾面的轮廓被勾出来
    float fresnel = pow(1.0 - ndv, 2.0);

    // 展开成米：沿弧长 × 高度，每米 3 个六边形格子
    vec3 hex = hexGrid(vec2(vUv.x * uArc, vUv.y * uHeight) * 3.0);
    float line = smoothstep(0.41, 0.49, hex.z);

    // 自下而上流动的扫描线 + 一条沿弧面横扫的亮带
    float scan = smoothstep(0.9, 1.0, sin(vUv.y * 30.0 - uTime * 2.4) * 0.5 + 0.5);
    float sweep = smoothstep(0.92, 1.0, sin(vUv.x * 2.6 + uTime * 0.8) * 0.5 + 0.5);

    // 命中涟漪：一圈向外扩散的环（主体）+ 命中点极小的一下白闪（只在最初 0.12 秒）
    // 环要细、命中点要小：整片发白会把盾卫本体盖住，看不出「打在盾上」
    float ripple = 0.0;
    float coreFlash = 0.0;
    for (int i = 0; i < ${MAX_RIPPLES}; i++) {
      float age = uTime - uRipples[i].w;
      if (age >= 0.0 && age < 0.6) {
        float d = distance(vLocal, uRipples[i].xyz);
        float front = age * 2.8;
        float ring = exp(-pow((d - front) * 8.0, 2.0)) * (1.0 - age / 0.6);
        float core = exp(-d * 16.0) * max(0.0, 1.0 - age / 0.12);
        ripple += ring * 0.75;
        coreFlash += core;
      }
    }

    // 上下两条边与弧的两端更亮（边框）
    float rim = clamp(
      smoothstep(0.05, 0.0, vUv.y) + smoothstep(0.95, 1.0, vUv.y) + smoothstep(0.04, 0.0, vUv.x) + smoothstep(0.96, 1.0, vUv.x),
      0.0,
      1.0
    );

    float warm = clamp(scan * 0.55 + rim * 0.45 + ripple * 0.8 + (1.0 - vUv.y) * 0.4, 0.0, 1.0);
    vec3 color = mix(uCyan, uOrange, warm);
    float intensity = 0.38 + fresnel * 1.2 + line * 0.62 + scan * 0.4 + sweep * 0.26 + rim * 1.0 + ripple * 1.5 + coreFlash * 1.4 + uFlash * 0.3;
    float alpha = 0.06 + fresnel * 0.4 + line * 0.2 + scan * 0.08 + sweep * 0.06 + rim * 0.46 + ripple * 0.42 + coreFlash * 0.5 + uFlash * 0.08;
    gl_FragColor = vec4(color * intensity * uPower, clamp(alpha, 0.0, 1.0) * uPower);
  }
`;

const STRIP_VERTEX = /* glsl */ `
  varying vec2 vPos;
  void main() {
    vPos = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const STRIP_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uLength;
  uniform float uProgress;
  uniform float uAlpha;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying vec2 vPos;
  void main() {
    // along：0 = 盾卫脚下，1 = 冲撞终点；across：0 = 中线，1 = 两侧边
    float along = 0.5 - vPos.y;
    float across = abs(vPos.x) * 2.0;
    // 箭头：沿冲撞方向流动的人字纹
    float chevron = fract(along * uLength * 0.55 - uTime * 2.6 + across * 0.4);
    float band = smoothstep(0.0, 0.1, chevron) * (1.0 - smoothstep(0.42, 0.6, chevron));
    float edge = smoothstep(0.8, 0.96, across);
    // 蓄力进度：已经蓄到的那一段更亮
    float lit = step(along, uProgress);
    // 两端淡出
    float ends = smoothstep(0.0, 0.04, along) * (1.0 - smoothstep(0.9, 1.0, along));
    float alpha = (band * 0.5 + edge * 0.85 + 0.1) * (0.3 + 0.7 * lit) * ends * uAlpha;
    vec3 color = mix(uColorA, uColorB, along);
    gl_FragColor = vec4(color * (0.9 + lit * 0.9), clamp(alpha, 0.0, 1.0));
  }
`;

/**
 * 弧形能量盾（一个实例一份材质；几何体全局共享）。
 * @returns {{mesh: THREE.Mesh, uniforms: object, ripple: (local: THREE.Vector3) => void, update: (dt: number, power: number) => void, reset: () => void}}
 */
export function createGuardShield() {
  const ripples = [];
  for (let i = 0; i < MAX_RIPPLES; i++) ripples.push(new THREE.Vector4(0, 0, 0, -100));
  const uniforms = {
    uTime: { value: 0 },
    uPower: { value: 1 },
    uFlash: { value: 0 },
    uCyan: { value: CYAN.clone() },
    uOrange: { value: ORANGE.clone() },
    uRipples: { value: ripples },
    uArc: { value: G.shieldRadius * HALF * 2 },
    uHeight: { value: G.shieldHeight },
  };
  const material = new THREE.ShaderMaterial({
    name: 'guardShield',
    uniforms,
    vertexShader: SHIELD_VERTEX,
    fragmentShader: SHIELD_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const mesh = new THREE.Mesh(getShieldGeometry(), material);
  mesh.name = 'guardShield';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 7;

  let cursor = 0;
  /** 当前强度（0..1）：眩晕 / 死亡时淡出 */
  let power = 1;

  return {
    mesh,
    uniforms,
    /**
     * 在盾面上激起一圈涟漪。
     * @param {THREE.Vector3} local 命中点在「盾卫局部空间」里的坐标（米）
     */
    ripple(local) {
      ripples[cursor].set(local.x, local.y, local.z, uniforms.uTime.value);
      cursor = (cursor + 1) % MAX_RIPPLES;
      uniforms.uFlash.value = 1;
    },
    /**
     * @param {number} dt
     * @param {number} target 目标强度：1 = 正常，0 = 盾消失（眩晕 / 死亡）
     */
    update(dt, target) {
      uniforms.uTime.value += dt;
      // 0.15 秒淡出 / 0.25 秒淡入
      const rate = target > power ? 4 : 6.5;
      power += (target - power) * (1 - Math.exp(-rate * dt));
      if (Math.abs(target - power) < 0.002) power = target;
      uniforms.uPower.value = power;
      uniforms.uFlash.value = Math.max(0, uniforms.uFlash.value - dt / 0.18);
      mesh.visible = power > 0.004;
    },
    reset() {
      power = 1;
      uniforms.uPower.value = 1;
      uniforms.uFlash.value = 0;
      for (const r of ripples) r.set(0, 0, 0, -100);
      mesh.visible = true;
    },
    dispose() {
      material.dispose();
    },
  };
}

/**
 * 地面冲撞预警带：从盾卫脚下沿冲撞方向铺出去的一条长带。
 * @returns {{mesh: THREE.Mesh, set: (x: number, z: number, yaw: number, length: number, progress: number, alpha: number) => void, update: (dt: number) => void, dispose: () => void}}
 */
export function createChargeStrip() {
  const uniforms = {
    uTime: { value: 0 },
    uLength: { value: 1 },
    uProgress: { value: 0 },
    uAlpha: { value: 0 },
    uColorA: { value: new THREE.Color(1.6, 0.36, 0.06) },
    uColorB: { value: new THREE.Color(1.9, 0.12, 0.04) },
  };
  const material = new THREE.ShaderMaterial({
    name: 'guardChargeStrip',
    uniforms,
    vertexShader: STRIP_VERTEX,
    fragmentShader: STRIP_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(getStripGeometry(), material);
  mesh.name = 'guardChargeStrip';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.visible = false;
  /** 预警带宽度（米）：盾卫直径 1.8 再加一点余量 */
  const WIDTH = G.radius * 2 + 0.3;

  return {
    mesh,
    /**
     * @param {number} x @param {number} z 盾卫脚下
     * @param {number} yaw 朝向（逻辑层约定：yaw = 0 面向 -Z）
     * @param {number} length 冲撞路径长度（米）
     * @param {number} progress 蓄力进度 0..1
     * @param {number} alpha 整体不透明度 0..1
     */
    set(x, z, yaw, length, progress, alpha) {
      mesh.position.set(x, 0.03, z);
      mesh.rotation.y = yaw;
      // 几何体的 -Z 半边是「前方」，整体向前平移半条长度，让起点落在盾卫脚下
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      mesh.position.x += fx * length * 0.5;
      mesh.position.z += fz * length * 0.5;
      mesh.scale.set(WIDTH, 1, Math.max(0.01, length));
      uniforms.uLength.value = length;
      uniforms.uProgress.value = progress;
      uniforms.uAlpha.value = alpha;
      mesh.visible = alpha > 0.004;
    },
    hide() {
      mesh.visible = false;
      uniforms.uAlpha.value = 0;
    },
    update(dt) {
      uniforms.uTime.value += dt;
    },
    dispose() {
      material.dispose();
    },
  };
}

/**
 * 背部散热口：一块深色外壳 + 高亮橙色内芯 + 两条格栅。
 * 几何体按「米」建模、+Z 朝后，调用方把它摆到模板的 Body 骨骼上。
 * @param {object} materials 材质库
 * @returns {{group: THREE.Group, coreMaterial: THREE.Material}}
 */
export function createGuardVent(materials) {
  if (!ventHousingGeometry) {
    ventHousingGeometry = new THREE.BoxGeometry(0.62, 0.46, 0.12);
    ventCoreGeometry = new THREE.BoxGeometry(0.5, 0.34, 0.04);
    ventSlatGeometry = new THREE.BoxGeometry(0.56, 0.035, 0.06);
  }
  const group = new THREE.Group();
  group.name = 'guardVent';
  const housing = new THREE.Mesh(
    ventHousingGeometry,
    materials.flat('enemy.guard.ventHousing', { color: 0x0b0d10, metalness: 0.7, roughness: 0.45 }),
  );
  housing.name = 'guardVentHousing';
  housing.castShadow = false;
  housing.receiveShadow = false;
  const core = new THREE.Mesh(
    ventCoreGeometry,
    materials.emissive(0xff7a1e, 5.5, { color: 0x1a0800, roughness: 0.5, metalness: 0, envMapIntensity: 0 }),
  );
  core.name = 'guardVentCore';
  core.position.z = 0.06;
  core.castShadow = false;
  core.receiveShadow = false;
  group.add(housing, core);
  for (const y of [-0.085, 0.085]) {
    const slat = new THREE.Mesh(ventSlatGeometry, housing.material);
    slat.name = 'guardVentSlat';
    slat.position.set(0, y, 0.085);
    slat.castShadow = false;
    slat.receiveShadow = false;
    group.add(slat);
  }
  for (const o of [housing, core]) o.userData.noFlash = true;
  return { group, coreMaterial: core.material };
}
