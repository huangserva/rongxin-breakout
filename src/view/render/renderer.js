/**
 * 渲染器：WebGLRenderer 的全部设置集中在这里。
 *
 *   - 输出色彩空间 sRGB；色调映射 ACESFilmic，曝光值可调；
 *   - 阴影类型：PCFShadowMap。
 *     注意：three r187 已经移除了 PCFSoftShadowMap（r186 起废弃，运行时只会警告并回退），
 *     r187 的 PCFShadowMap 走硬件比较采样 + shadow.radius，本身就是软化过滤。
 *   - 画布不开 MSAA：抗锯齿在后期链的渲染目标上做（见 post.js）。
 */

import * as THREE from 'three';

export function createRenderer(canvas, quality) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    stencil: false,
    powerPreference: 'high-performance',
  });

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;

  renderer.shadowMap.enabled = quality.shadowMapSize > 0;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  // 后期链一帧里会渲染好几次，手动清零才能统计到「整帧」的绘制调用与三角形数
  renderer.info.autoReset = false;

  renderer.setClearColor(0x05070a, 1);

  return renderer;
}

/**
 * 当前帧的渲染统计（绘制调用 / 三角形数）。
 * 配合 renderer.info.autoReset = false 使用：每帧开始时调用 resetRenderStats()。
 */
export function resetRenderStats(renderer) {
  renderer.info.reset();
}

export function readRenderStats(renderer) {
  return {
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
  };
}

/** WebGL 渲染器字符串（截图报告里用来判断是不是软件渲染） */
export function rendererName(renderer) {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) return String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
    return String(gl.getParameter(gl.RENDERER));
  } catch {
    return 'unknown';
  }
}
