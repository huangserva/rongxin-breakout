/**
 * 后期处理链：
 *
 *   RenderPass（线性 HDR，HalfFloat 渲染目标）
 *     → UnrealBloomPass（阈值 0.9，只让自发光和高亮泛光）
 *     → GradePass（区域调色、ACESFilmic、sRGB，一次全屏绘制）
 *     → FXAAPass（抗锯齿，在显示空间里做）
 *
 * 抗锯齿只选一种：FXAA。渲染目标不开 MSAA —— HalfFloat 上的 4× MSAA 在 1080p 下要多花
 * 几十兆显存和一整遍 resolve，实测会把帧时间推过 18 毫秒的线。
 *
 * 色调映射与色彩空间转换在 GradePass 内发生一次：
 *   three 只在「渲染到屏幕」时才会把 renderer.toneMapping / outputColorSpace 加进材质着色器，
 *   而 RenderPass 渲染到的是离屏目标，所以场景本身不带色调映射。
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { OutputShader } from 'three/addons/shaders/OutputShader.js'; // [ui-audio]

const GradeShader = {
  name: 'GradeShader',
  uniforms: {
    tDiffuse: { value: null },
    toneMappingExposure: { value: 1 }, // [ui-audio]
    uTime: { value: 0 },
    // [ui-audio] 区域调色与战斗反馈共用原有全屏通道。
    uTemperature: { value: new THREE.Vector3(1, 1, 1) },
    uSatContrast: { value: new THREE.Vector2(1, 1) },
    uImpact: { value: new THREE.Vector3(0, 0, 0) },
    uHeatScreen: { value: new THREE.Vector2(0.5, 0.5) },
    uResolution: { value: new THREE.Vector2(1, 1) },
    /** 暗角强度：0 = 没有，1 = 四周压到全黑 */
    uVignette: { value: 0.32 },
    /** 胶片颗粒强度（乘性，所以暗部不会被噪点抬亮） */
    uGrain: { value: 0.05 },
    /** 受伤泛红（0..1）：边缘更重，强度受伤害大小影响 */
    uHurt: { value: 0 },
    /** 生命低于阈值时屏幕边缘的暗红脉动（0..1） */
    uLowHp: { value: 0 },
    /** 低血量脉动的频率（次 / 秒） */
    uLowHpRate: { value: 1.5 },
    /** 护盾被打破时的青色碎裂闪光（0..1） */
    uShield: { value: 0 },
    /** 色差强度：红 / 蓝通道按到画面中心的距离反向偏移 */
    uChroma: { value: 0 },
    /** 死亡后画面变灰（0..1） */
    uDesat: { value: 0 },
    /** 升级确认时的青色全屏闪光（0..1） */
    uFlash: { value: 0 },
    /** 熔池灼烧：画面边缘的橙色热浪（0..1） */
    uHeat: { value: 0 },
  },
  vertexShader: OutputShader.vertexShader, // [ui-audio]
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tDiffuse;
    #include <tonemapping_pars_fragment>
    #include <colorspace_pars_fragment>
    uniform float uTime;
    // [ui-audio]
    uniform vec3 uTemperature;
    uniform vec2 uSatContrast;
    uniform vec3 uImpact;
    uniform vec2 uHeatScreen;
    uniform vec2 uResolution;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uHurt;
    uniform float uLowHp;
    uniform float uLowHpRate;
    uniform float uShield;
    uniform float uChroma;
    uniform float uDesat;
    uniform float uFlash;
    uniform float uHeat;
    varying vec2 vUv;

    float hash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      // [ui-audio] 只有爆炸附近才改变采样坐标。没有冲击时沿用单采样。
      vec2 uv = vUv;
      if (uImpact.z > 0.004) {
        vec2 delta = vUv - uHeatScreen;
        float radius = length(delta * vec2(uResolution.x / uResolution.y, 1.0));
        float local = 1.0 - smoothstep(0.04, 0.29, radius);
        uv += delta * (sin(radius * 104.0 - uTime * 42.0) * 0.14 * local * uImpact.z);
      }
      vec4 color = texture2D(tDiffuse, uv);

      vec2 q = (vUv - 0.5) * vec2(uResolution.x / uResolution.y, 1.0);
      float d = length(q) / length(vec2(uResolution.x / uResolution.y, 1.0) * 0.5);

      // [ui-audio] 短暂的径向拖影保留准星中心清晰。
      if (uImpact.y > 0.004) {
        vec2 ray = (vUv - 0.5) * (0.06 * uImpact.y * d);
        color.rgb = mix(color.rgb, texture2D(tDiffuse, uv - ray).rgb, 0.45);
      }

      // 色差：红 / 蓝通道反向偏移，越靠边越明显
      if (uChroma > 0.0001) {
        vec2 off = (vUv - 0.5) * uChroma * (0.35 + d);
        color.r = texture2D(tDiffuse, vUv + off).r;
        color.b = texture2D(tDiffuse, vUv - off).b;
      }

      // [ui-audio] 线性 HDR 调色；输出仍只做一次色调映射。
      color.rgb *= uTemperature;
      float luminance = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));
      color.rgb = max(vec3(0.0), mix(vec3(luminance), color.rgb, uSatContrast.x));
      color.rgb *= 1.0 + (uSatContrast.y - 1.0) * (luminance / (luminance + 0.2) - 0.5);

      // 暗角：离画面中心越远越暗
      float vig = 1.0 - uVignette * smoothstep(0.45, 1.05, d);
      color.rgb *= vig;

      // 边缘遮罩：受伤泛红 / 低血量脉动 / 护盾闪光都集中在屏幕四周
      float edge = smoothstep(0.3, 1.0, d);

      // 受伤泛红
      if (uHurt > 0.001) {
        vec3 red = color.rgb * vec3(1.3, 0.5, 0.45) + vec3(0.14, 0.0, 0.0);
        color.rgb = mix(color.rgb, red, uHurt * (0.3 + 0.7 * edge));
      }

      // 生命过低：屏幕边缘持续暗红脉动
      if (uLowHp > 0.001) {
        float pulse = 0.5 + 0.5 * sin(uTime * 6.2831853 * uLowHpRate);
        vec3 dark = color.rgb * vec3(0.95, 0.32, 0.28) + vec3(0.09, 0.0, 0.0);
        color.rgb = mix(color.rgb, dark, uLowHp * edge * (0.45 + 0.55 * pulse));
      }

      // 护盾被打破：一次青色闪光
      if (uShield > 0.001) {
        color.rgb += vec3(0.08, 0.85, 1.0) * uShield * (0.2 + 0.8 * edge);
      }

      // [ui-audio] 小幅琥珀色边缘反馈；连续击杀加强，但不遮挡准星。
      color.rgb += vec3(0.23, 0.078, 0.023) * uImpact.x * edge * edge;
      // 升级确认：一次青色的全屏闪光（整屏均匀，不只是边缘）
      if (uFlash > 0.001) {
        color.rgb += vec3(0.1, 0.85, 1.0) * uFlash * 0.5;
      }

      // 熔池灼烧：画面边缘的橙色热浪（向上翻滚的波纹）
      if (uHeat > 0.001) {
        float wave = 0.5 + 0.5 * sin(vUv.y * 34.0 + uTime * 8.0 + sin(vUv.x * 15.0 + uTime * 4.5) * 1.6);
        float rim = smoothstep(0.42, 1.0, d);
        color.rgb += vec3(1.0, 0.34, 0.05) * uHeat * rim * (0.3 + 0.7 * wave);
      }

      // 死亡：变灰
      if (uDesat > 0.001) {
        float luma = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));
        color.rgb = mix(color.rgb, vec3(luma) * vec3(0.92, 0.94, 0.97), uDesat);
      }

      // 胶片颗粒：乘性，强度极轻
      float n = hash(vUv * uResolution + fract(uTime) * 311.7) - 0.5;
      color.rgb *= 1.0 + n * uGrain;

      gl_FragColor = sRGBTransferOETF(vec4(ACESFilmicToneMapping(color.rgb), color.a)); // [ui-audio]
    }
  `,
};

/**
 * @param {object} options
 * @param {THREE.WebGLRenderer} options.renderer
 * @param {THREE.Scene} options.scene
 * @param {THREE.Camera} options.camera
 * @param {object} options.quality
 */
export function createPost({ renderer, scene, camera, quality }) {
  const size = renderer.getSize(new THREE.Vector2());
  const pixelRatio = renderer.getPixelRatio();
  // [mobile-prep] 部分移动 GPU 只能写入 8 位颜色缓冲。
  const floatColor = renderer.extensions.has('EXT_color_buffer_float') ||
    renderer.extensions.has('EXT_color_buffer_half_float');

  const target = new THREE.WebGLRenderTarget(
    Math.max(1, Math.floor(size.x * pixelRatio)),
    Math.max(1, Math.floor(size.y * pixelRatio)),
    {
      type: floatColor ? THREE.HalfFloatType : THREE.UnsignedByteType,
      samples: quality.msaaSamples || 0,
      depthBuffer: true,
    },
  );
  target.texture.name = 'post.scene';

  const composer = new EffectComposer(renderer, target);
  composer.setPixelRatio(pixelRatio);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  let bloom = null;
  if (quality.bloom && floatColor) {
    bloom = new UnrealBloomPass(
      new THREE.Vector2(size.x, size.y),
      quality.bloom.strength,
      quality.bloom.radius,
      quality.bloom.threshold,
    );
    bloom.name = 'bloom';
    // 「中」档泛光半分辨率：UnrealBloomPass 内部本来就在半分辨率上做，
    // 这里再按 resolutionScale 缩一次
    const baseSetSize = bloom.setSize.bind(bloom);
    const scale = quality.bloom.resolutionScale || 1;
    bloom.setSize = (w, h) => baseSetSize(Math.max(2, w * scale), Math.max(2, h * scale));
    composer.addPass(bloom);
  }

  let grade = null;
  if (quality.grade) {
    // [ui-audio] 与正式渲染器共用 three.js 的 ACES / sRGB 函数，省掉一轮整屏读写。
    grade = new ShaderPass(new THREE.RawShaderMaterial({
      ...GradeShader, uniforms: THREE.UniformsUtils.clone(GradeShader.uniforms),
      depthWrite: false, depthTest: false,
    }));
    grade.name = 'grade';
    composer.addPass(grade);
  }

  const output = new OutputPass();
  output.name = 'output';
  output.enabled = !grade; // [ui-audio] 只有跳过调色时才单独做输出转换。
  composer.addPass(output);

  let fxaa = null;
  if (quality.fxaa) {
    fxaa = new FXAAPass();
    fxaa.name = 'fxaa';
    composer.addPass(fxaa);
  }

  let time = 0;

  return {
    composer,
    passes: { renderPass, bloom, grade, output, fxaa },

    /** @param {number} dt */
    render(dt) {
      time += dt;
      if (grade) {
        grade.uniforms.uTime.value = time;
        grade.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
      }
      composer.render(dt);
    },

    /**
     * 窗口尺寸变化。
     * @param {number} width 画布的 CSS 宽度
     * @param {number} height 画布的 CSS 高度
     * @param {number} ratio 像素比
     */
    resize(width, height, ratio) {
      composer.setPixelRatio(ratio);
      composer.setSize(width, height);
      if (grade) grade.uniforms.uResolution.value.set(width * ratio, height * ratio);
    },

    /**
     * 步骤 4 的生存反馈（都在 GradePass 里做，走已有的合成链路）。
     * @param {object} v
     * @param {number} [v.hurt] 受伤泛红 0..1
     * @param {number} [v.lowHp] 低血量边缘脉动 0..1
     * @param {number} [v.shield] 护盾碎裂闪光 0..1
     * @param {number} [v.chroma] 色差强度
     * @param {number} [v.desat] 变灰 0..1
     */
    setSurvival(v) {
      if (!grade) return;
      const u = grade.uniforms;
      if (v.hurt !== undefined) u.uHurt.value = v.hurt;
      if (v.lowHp !== undefined) u.uLowHp.value = v.lowHp;
      if (v.shield !== undefined) u.uShield.value = v.shield;
      if (v.chroma !== undefined) u.uChroma.value = v.chroma;
      if (v.desat !== undefined) u.uDesat.value = v.desat;
      if (v.lowHpRate !== undefined) u.uLowHpRate.value = v.lowHpRate;
      if (v.flash !== undefined) u.uFlash.value = v.flash;
      if (v.heat !== undefined) u.uHeat.value = v.heat;
    },

    // [ui-audio]
    setGrade([r, g, b, saturation, contrast, vignette]) {
      if (!grade) return;
      const u = grade.uniforms;
      u.uTemperature.value.set(r, g, b);
      u.uSatContrast.value.set(saturation, contrast);
      u.uVignette.value = vignette;
    },

    setImpact({ pulse, radial, heat, heatX, heatY }) {
      if (!grade) return;
      const u = grade.uniforms;
      u.uImpact.value.set(pulse, radial, heat);
      u.uHeatScreen.value.set(heatX, heatY);
    },

    /** 白盒对比镜头：关掉泛光与暗角，只保留输出 */
    setPlain(plain) {
      if (bloom) bloom.enabled = !plain;
      if (grade) grade.enabled = !plain;
      output.enabled = plain || !grade; // [ui-audio]
    },

    dispose() {
      composer.dispose();
      target.dispose();
      for (const pass of [bloom, grade, output, fxaa]) if (pass) pass.dispose();
    },
  };
}
