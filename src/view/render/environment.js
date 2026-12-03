/**
 * 环境光照与氛围：HDRI → PMREM、背景渐变、雾、曝光。
 *
 * 环境光照：
 *   每个区域用各自的 HDRI，乘上区域色调后做 PMREM（预滤波），设为 scene.environment。
 *   背景不显示 HDRI —— 用一个深色渐变天穹 + 雾。
 *   区域之间切换时，环境贴图在淡出到最低点的那一刻更换，强度再淡入，看起来就是平滑过渡。
 *
 * 雾：FogExp2，颜色与浓度随区域变化。
 */

import * as THREE from 'three';
import { ZONE_TUNING, tuningFor, tuningKey, lerpTuning } from './zoneTuning.js';

const BLEND_TIME = 0.9;

/** 把一张等距柱状 HDR 贴图乘上色调，返回新的贴图（不改动原图） */
function tintEquirect(source, tint) {
  const { data, width, height } = source.image;
  const out = new Uint16Array(data.length);
  const [tr, tg, tb] = tint;
  const from = THREE.DataUtils.fromHalfFloat;
  const to = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < data.length; i += 4) {
    out[i] = to(Math.min(65504, from(data[i]) * tr));
    out[i + 1] = to(Math.min(65504, from(data[i + 1]) * tg));
    out[i + 2] = to(Math.min(65504, from(data[i + 2]) * tb));
    out[i + 3] = data[i + 3];
  }
  const tex = new THREE.DataTexture(out, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.colorSpace = source.colorSpace;
  tex.mapping = source.mapping;
  tex.flipY = source.flipY;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * @param {object} options
 * @param {THREE.WebGLRenderer} options.renderer
 * @param {THREE.Scene} options.scene
 * @param {object} options.assets loadAssets 的结果
 */
export function createEnvironment({ renderer, scene, assets }) {
  // [mobile-prep] 保留源 HDR，WebGL 恢复时重新生成 PMREM 渲染目标。
  let envs = {};
  const failures = [];

  function rebuildMaps() {
    for (const target of Object.values(envs)) target.dispose();
    envs = {};
    failures.length = 0;
    if (!renderer.extensions.has('EXT_color_buffer_float') &&
        !renderer.extensions.has('EXT_color_buffer_half_float')) {
      failures.push('无法写入半浮点颜色缓冲，环境光使用半球光');
      return;
    }
    const pmrem = new THREE.PMREMGenerator(renderer);
    for (const [id, tuning] of Object.entries(ZONE_TUNING)) {
      const source = assets.hdri && assets.hdri[tuning.env];
      if (!source) {
        failures.push(`区域 ${id} 的 HDRI「${tuning.env}」没有加载成功`);
        continue;
      }
      const tinted = tintEquirect(source, tuning.envTint);
      envs[tuning.env] = pmrem.fromEquirectangular(tinted);
      tinted.dispose();
    }
    pmrem.dispose();
  }
  rebuildMaps();

  // 环境贴图缺失时的兜底：半球光
  const fallback = new THREE.HemisphereLight(0x9fb4c8, 0x20242b, 0.6);
  fallback.name = 'envFallback';
  fallback.visible = Object.keys(envs).length === 0;
  scene.add(fallback);

  // ── 背景渐变天穹 ──
  const skyUniforms = {
    topColor: { value: new THREE.Color(0x101820) },
    bottomColor: { value: new THREE.Color(0x05070a) },
  };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(320, 32, 16),
    new THREE.ShaderMaterial({
      name: 'skyGradient',
      uniforms: skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 topColor;
        uniform vec3 bottomColor;
        varying vec3 vDir;
        void main() {
          float t = smoothstep(-0.25, 0.85, normalize(vDir).y);
          gl_FragColor = vec4(mix(bottomColor, topColor, t), 1.0);
        }
      `,
    }),
  );
  sky.name = 'sky';
  sky.renderOrder = -1000;
  sky.frustumCulled = false;
  scene.add(sky);

  // ── 雾 ──
  const fog = new THREE.FogExp2(0x101820, 0.015);
  scene.fog = fog;

  // ── 区域插值状态 ──
  let from = { ...ZONE_TUNING.A };
  let to = ZONE_TUNING.A;
  let t = 1;
  let redAlert = false;
  const current = lerpTuning(from, to, 1, {});

  function apply(state, dip) {
    const env = envs[t < 0.5 ? from.env : to.env] || envs[to.env] || envs[from.env];
    scene.environment = env?.texture ?? null;
    scene.environmentIntensity = state.envIntensity * dip;
    fallback.visible = !env;
    fog.color.setRGB(state.fogColor[0], state.fogColor[1], state.fogColor[2]);
    fog.density = state.fogDensity;
    skyUniforms.topColor.value.setRGB(state.bgTop[0], state.bgTop[1], state.bgTop[2]);
    skyUniforms.bottomColor.value.setRGB(state.bgBottom[0], state.bgBottom[1], state.bgBottom[2]);
    renderer.toneMappingExposure = state.exposure;
  }

  return {
    failures,
    /** 当前插值后的参数（主光等模块要读） */
    current,

    /** 立刻切到某个区域（初始化 / 截图场景用） */
    setZoneNow(zone) {
      from = { ...tuningFor(zone, redAlert) };
      to = tuningFor(zone, redAlert);
      t = 1;
      lerpTuning(from, to, 1, current);
      apply(current, 1);
    },

    /** 红色警戒：玩家在 C 区时切到红色氛围（平滑过渡） */
    setRedAlert(on) {
      redAlert = on === true;
    },

    isRedAlert: () => redAlert,

    /**
     * @param {number} dt
     * @param {{id: string, kind: string}} zone
     * @param {THREE.Vector3} cameraPosition 天穹跟着相机走
     */
    update(dt, zone, cameraPosition) {
      const target = tuningFor(zone, redAlert);
      if (tuningKey(target) !== tuningKey(to)) {
        from = { ...current, id: to.id, env: to.env };
        to = target;
        t = 0;
      }
      if (t < 1) {
        t = Math.min(1, t + dt / BLEND_TIME);
        const smooth = t * t * (3 - 2 * t);
        lerpTuning(from, to, smooth, current);
      }
      // 环境贴图在过渡中点更换；强度先降后升
      const dip = t >= 1 ? 1 : 1 - 0.8 * Math.sin(Math.PI * t);
      apply(current, dip);
      sky.position.copy(cameraPosition);
    },

    // [mobile-prep]
    restoreContext: rebuildMaps,

    dispose() {
      scene.remove(sky, fallback);
      sky.geometry.dispose();
      sky.material.dispose();
      for (const target of Object.values(envs)) target.dispose();
      scene.environment = null;
      scene.fog = null;
    },
  };
}
