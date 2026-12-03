/**
 * 体积感：顶灯光柱 + 空气里的浮尘。
 *
 * 光柱：
 *   每盏顶灯下方一个开口的锥形网格，加色混合，着色器里做三件事：
 *     - 按视线与锥面法线的夹角柔化边缘（正对镜头的部分更亮，像有体积）；
 *     - 沿高度渐变（靠近灯具亮，落地处淡出）；
 *     - 叠两层缓慢滚动的柔和噪声（Kenney Particle Pack 的烟尘贴图）。
 *   镜头靠近时自动淡出，避免糊在镜头前。
 *   每个区域一种颜色：同一区域的灯共用一份材质，不同区域各一份（同一个几何体）。
 *
 * 浮尘：
 *   固定容量的对象池（容量由画质档位决定）。粒子在玩家周围的一个盒子里缓慢漂浮，
 *   飘出盒子就从另一侧重新进入 —— 位置永远跟着玩家走，但粒子本身不新建也不销毁。
 */

import * as THREE from 'three';
import { SHAFT } from '../level/plan.js';

const SHAFT_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec2 vUv;
  varying vec3 vNormalW;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vUv = uv;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SHAFT_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uTime;
  uniform float uFadeNear;
  uniform sampler2D uNoise;
  varying vec3 vWorldPos;
  varying vec2 vUv;
  varying vec3 vNormalW;

  void main() {
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    // 边缘柔化：正对镜头的面更亮
    float facing = abs(dot(normalize(vNormalW), viewDir));
    float edge = smoothstep(0.0, 0.8, facing);
    // 高度渐变：vUv.y = 1 在顶端（灯具处），0 在落地处
    float top = smoothstep(0.0, 0.22, vUv.y);
    float vert = top * (0.28 + 0.72 * vUv.y);
    // 两层缓慢滚动的柔和噪声
    float n1 = texture2D(uNoise, vUv * vec2(2.0, 1.0) + vec2(uTime * 0.021, -uTime * 0.034)).r;
    float n2 = texture2D(uNoise, vUv * vec2(3.0, 1.6) + vec2(-uTime * 0.016, uTime * 0.012)).r;
    float noise = mix(n1, n2, 0.5);
    // 镜头靠近时淡出
    float dist = distance(cameraPosition, vWorldPos);
    float nearFade = smoothstep(uFadeNear * 0.35, uFadeNear, dist);
    float a = edge * vert * (0.45 + 0.9 * noise) * nearFade * uIntensity;
    gl_FragColor = vec4(uColor * a, 1.0);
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
    // 太小就淡掉，避免亚像素闪烁
    vAlpha = smoothstep(1.2, 3.0, size);
    gl_PointSize = clamp(size, 1.5, 18.0);
    // 轻微闪烁 + 靠近镜头淡出、远处淡出
    float twinkle = 0.7 + 0.3 * sin(uTime * 1.3 + aPhase);
    float nearFade = smoothstep(0.6, 2.4, dist);
    float farFade = 1.0 - smoothstep(14.0, 22.0, dist);
    vAlpha *= twinkle * nearFade * farFade;
  }
`;

const DUST_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uColor;
  uniform float uIntensity;
  varying float vAlpha;
  void main() {
    // 只取光斑贴图正中最亮的那一小团：light_01 外圈有一道暗环，整张用会像肥皂泡
    vec2 uv = (gl_PointCoord - 0.5) * 3.0 + 0.5;
    float m = texture2D(uMap, uv).r;
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float falloff = 1.0 - smoothstep(0.3, 1.0, r);
    float a = m * falloff * falloff * vAlpha * uIntensity;
    if (a < 0.002) discard;
    gl_FragColor = vec4(uColor * a, 1.0);
  }
`;

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {object} options.quality
 * @param {object} options.assets
 * @param {Array<{x:number,y:number,z:number,color:number}>} options.lamps 光柱位置与颜色
 */
export function createVolumetrics({ scene, quality, assets, lamps }) {
  const group = new THREE.Group();
  group.name = 'volumetrics';
  scene.add(group);

  const noise = assets && assets.fx && assets.fx.smoke ? assets.fx.smoke : null;

  // ── 光柱：每个颜色一份材质 ──
  /** @type {Array<{material: THREE.ShaderMaterial, uniforms: object}>} */
  const shaftMaterials = [];
  /** @type {Map<number, THREE.ShaderMaterial>} */
  const byColor = new Map();
  let shaftGeometry = null;
  let shaftCount = 0;
  if (quality.lightShafts && noise && lamps.length > 0) {
    shaftGeometry = new THREE.CylinderGeometry(
      SHAFT.topRadius,
      SHAFT.bottomRadius,
      SHAFT.height,
      40,
      1,
      true,
    );
    const materialFor = (color) => {
      let material = byColor.get(color);
      if (material) return material;
      const uniforms = {
        uColor: { value: new THREE.Color(color) },
        uIntensity: { value: 0.24 },
        uTime: { value: 0 },
        uFadeNear: { value: 4.0 },
        uNoise: { value: noise },
      };
      material = new THREE.ShaderMaterial({
        name: `lightShaft:${color.toString(16)}`,
        uniforms,
        vertexShader: SHAFT_VERT,
        fragmentShader: SHAFT_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        fog: false,
      });
      byColor.set(color, material);
      shaftMaterials.push({ material, uniforms });
      return material;
    };
    for (const lamp of lamps) {
      const mesh = new THREE.Mesh(shaftGeometry, materialFor(lamp.color));
      mesh.name = `shaft:${lamp.x},${lamp.z}`;
      // 锥顶在灯具底部，落地处淡出
      mesh.position.set(lamp.x, lamp.y - SHAFT.drop - SHAFT.height / 2, lamp.z);
      mesh.renderOrder = 5;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      group.add(mesh);
      shaftCount += 1;
    }
  }

  // ── 浮尘 ──
  const dustCount = quality.dustCount || 0;
  const BOX = { hx: 13, hy: 3.2, hz: 13 };
  let dust = null;
  if (dustCount > 0 && assets && assets.fx && assets.fx.glow) {
    const positions = new Float32Array(dustCount * 3);
    const sizes = new Float32Array(dustCount);
    const phases = new Float32Array(dustCount);
    const velocities = new Float32Array(dustCount * 3);
    // 固定种子：同一个截图场景每次粒子位置都一样
    let seed = 20261203;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let i = 0; i < dustCount; i++) {
      positions[i * 3] = (rand() * 2 - 1) * BOX.hx;
      positions[i * 3 + 1] = 0.3 + rand() * BOX.hy * 2;
      positions[i * 3 + 2] = (rand() * 2 - 1) * BOX.hz;
      sizes[i] = 0.018 + rand() * 0.04;
      phases[i] = rand() * Math.PI * 2;
      velocities[i * 3] = (rand() * 2 - 1) * 0.09;
      velocities[i * 3 + 1] = (rand() * 2 - 1) * 0.035;
      velocities[i * 3 + 2] = (rand() * 2 - 1) * 0.09;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    const uniforms = {
      uMap: { value: assets.fx.glow },
      uColor: { value: new THREE.Color(0xbfd8e8) },
      uIntensity: { value: 0.75 },
      uTime: { value: 0 },
      uPixelScale: { value: 600 },
    };
    const material = new THREE.ShaderMaterial({
      name: 'dust',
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
    points.name = 'dust';
    points.frustumCulled = false;
    points.renderOrder = 6;
    group.add(points);
    dust = { points, positions, velocities, uniforms, geometry, material, count: dustCount };
  }

  let time = 0;

  return {
    group,

    /**
     * @param {number} dt
     * @param {THREE.Vector3} focus 玩家位置（浮尘盒子跟着它走）
     * @param {number} pixelScale 视口高度 × 像素比（点精灵按它换算大小）
     */
    update(dt, focus, pixelScale) {
      time += dt;
      for (const entry of shaftMaterials) entry.uniforms.uTime.value = time;
      if (!dust) return;
      dust.uniforms.uTime.value = time;
      dust.uniforms.uPixelScale.value = pixelScale;

      const { positions, velocities, count } = dust;
      for (let i = 0; i < count; i++) {
        const ix = i * 3;
        positions[ix] += velocities[ix] * dt;
        positions[ix + 1] += velocities[ix + 1] * dt;
        positions[ix + 2] += velocities[ix + 2] * dt;
        // 飘出盒子就从另一侧回来（对象池：粒子不新建，只回收）
        const dx = positions[ix] - focus.x;
        const dz = positions[ix + 2] - focus.z;
        if (dx > BOX.hx) positions[ix] -= BOX.hx * 2;
        else if (dx < -BOX.hx) positions[ix] += BOX.hx * 2;
        if (dz > BOX.hz) positions[ix + 2] -= BOX.hz * 2;
        else if (dz < -BOX.hz) positions[ix + 2] += BOX.hz * 2;
        if (positions[ix + 1] > 0.3 + BOX.hy * 2) positions[ix + 1] = 0.3;
        else if (positions[ix + 1] < 0.3) positions[ix + 1] = 0.3 + BOX.hy * 2;
      }
      dust.geometry.attributes.position.needsUpdate = true;
    },

    /** 浮尘颜色跟着区域主光走 */
    setDustColor(r, g, b) {
      if (dust) dust.uniforms.uColor.value.setRGB(r, g, b);
    },

    counts() {
      return { shafts: shaftCount, dust: dust ? dust.count : 0 };
    },

    dispose() {
      scene.remove(group);
      for (const entry of shaftMaterials) entry.material.dispose();
      if (shaftGeometry) shaftGeometry.dispose();
      if (dust) {
        dust.geometry.dispose();
        dust.material.dispose();
      }
    },
  };
}
