/**
 * 后期处理链：
 *
 *   RenderPass（线性 HDR，HalfFloat 渲染目标）
 *     → UnrealBloomPass（阈值 0.9，只让自发光和高亮泛光）
 *     → GradePass（轻微暗角 + 极轻的胶片颗粒，自定义 ShaderPass）
 *     → OutputPass（色调映射 ACESFilmic + sRGB 输出，全链只在这里做一次）
 *     → FXAAPass（抗锯齿，在显示空间里做）
 *
 * 抗锯齿只选一种：FXAA。渲染目标不开 MSAA —— HalfFloat 上的 4× MSAA 在 1080p 下要多花
 * 几十兆显存和一整遍 resolve，实测会把帧时间推过 18 毫秒的线。
 *
 * 色调映射与色彩空间转换只在 OutputPass 发生一次：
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

const GradeShader = {
  name: 'GradeShader',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
    /** 暗角强度：0 = 没有，1 = 四周压到全黑 */
    uVignette: { value: 0.32 },
    /** 胶片颗粒强度（乘性，所以暗部不会被噪点抬亮） */
    uGrain: { value: 0.05 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec2 uResolution;
    uniform float uVignette;
    uniform float uGrain;
    varying vec2 vUv;

    float hash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec4 color = texture2D(tDiffuse, vUv);

      // 暗角：离画面中心越远越暗
      vec2 q = (vUv - 0.5) * vec2(uResolution.x / uResolution.y, 1.0);
      float d = length(q) / length(vec2(uResolution.x / uResolution.y, 1.0) * 0.5);
      float vig = 1.0 - uVignette * smoothstep(0.45, 1.05, d);
      color.rgb *= vig;

      // 胶片颗粒：乘性，强度极轻
      float n = hash(vUv * uResolution + fract(uTime) * 311.7) - 0.5;
      color.rgb *= 1.0 + n * uGrain;

      gl_FragColor = color;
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

  const target = new THREE.WebGLRenderTarget(
    Math.max(1, Math.floor(size.x * pixelRatio)),
    Math.max(1, Math.floor(size.y * pixelRatio)),
    {
      type: THREE.HalfFloatType,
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
  if (quality.bloom) {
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
    grade = new ShaderPass(GradeShader);
    grade.name = 'grade';
    composer.addPass(grade);
  }

  const output = new OutputPass();
  output.name = 'output';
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
      if (grade) grade.uniforms.uTime.value = time;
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

    /** 白盒对比镜头：关掉泛光与暗角，只保留输出 */
    setPlain(plain) {
      if (bloom) bloom.enabled = !plain;
      if (grade) grade.enabled = !plain;
    },

    dispose() {
      composer.dispose();
      target.dispose();
      for (const pass of [bloom, grade, output, fxaa]) if (pass) pass.dispose();
    },
  };
}
