/**
 * 表现层入口：读逻辑层状态，创建并更新 three.js 物体。
 *
 * 规则全在 src/sim 里；这里只做「把状态画出来」：
 *   - 白盒关卡（src/view/levelView.js）
 *   - 机体占位模型（src/view/playerView.js）
 *   - 相机：把逻辑层算好的位置 / 视线落点 / FOV 贴到 three.js 相机上
 */

import * as THREE from 'three';
import { CONFIG } from '../sim/config.js';
import { createLevelView, COLORS } from './levelView.js';
import { createPlayerView } from './playerView.js';

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} level 关卡数据（静态）
 */
export function createView(canvas, level) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(COLORS.background);
  scene.fog = new THREE.Fog(COLORS.background, 38, 130);

  // 一个平行光 + 一个环境光
  const ambient = new THREE.AmbientLight(0xffffff, 1.15);
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  const sunOffset = new THREE.Vector3(26, 48, 22);
  sun.position.copy(sunOffset);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -46;
  sun.shadow.camera.right = 46;
  sun.shadow.camera.top = 46;
  sun.shadow.camera.bottom = -46;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 140;
  sun.shadow.bias = -0.0006;
  scene.add(ambient, sun, sun.target);

  const levelView = createLevelView(level);
  const playerView = createPlayerView();
  scene.add(levelView.group, playerView.group);

  const camera = new THREE.PerspectiveCamera(
    CONFIG.camera.baseFovDeg,
    16 / 9,
    CONFIG.camera.near,
    CONFIG.camera.far,
  );
  const lookTarget = new THREE.Vector3();

  return {
    renderer,
    scene,
    camera,

    /**
     * @param {object} state 逻辑层状态快照
     * @param {number} alpha 两个逻辑步之间的插值系数（0..1）
     */
    render(state, alpha) {
      const c = state.camera;
      const p = state.cameraPrev;

      // 相机：位置 / 视线落点 / FOV 都来自逻辑层，这里只做插值
      camera.position.set(
        lerp(p.x, c.x, alpha),
        lerp(p.y, c.y, alpha),
        lerp(p.z, c.z, alpha),
      );
      lookTarget.set(
        lerp(p.tx, c.tx, alpha),
        lerp(p.ty, c.ty, alpha),
        lerp(p.tz, c.tz, alpha),
      );
      camera.lookAt(lookTarget);

      const fov = lerp(p.fov, c.fov, alpha);
      if (Math.abs(fov - camera.fov) > 1e-4) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }

      playerView.update(state, alpha);

      // 阴影相机跟着玩家走，阴影精度才够用
      sun.position.set(
        playerView.group.position.x + sunOffset.x,
        sunOffset.y,
        playerView.group.position.z + sunOffset.z,
      );
      sun.target.position.copy(playerView.group.position);
      sun.target.updateMatrixWorld();

      renderer.render(scene, camera);
    },

    resize(width, height) {
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },

    /** 闸门状态变化时同步显示 */
    setGate(id, open) {
      levelView.setGate(id, open);
    },

    dispose() {
      levelView.dispose();
      playerView.dispose();
      renderer.dispose();
    },
  };
}
