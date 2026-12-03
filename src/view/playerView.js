/**
 * 表现层：玩家机体「扳手」的占位模型。
 *
 * 全部用基础几何体拼出来，能一眼看出正面朝向：
 *   - 青色护目镜和胸甲在正面（-Z 侧），背包在背面；
 *   - 右臂前端伸出一根青色枪管。
 * 只读逻辑层状态，不改任何规则数据。
 */

import * as THREE from 'three';
import { CONFIG } from '../sim/config.js';
import { lerpAngle } from '../sim/camera.js';

const COLORS = {
  body: 0xd9dde4,
  dark: 0x4b525d,
  accent: 0x1fd0e0,
};

const DEG = Math.PI / 180;

/** 相机被墙拉到这么近时，把机体隐藏掉，免得模型糊满画面 */
const HIDE_DISTANCE = 0.85;

function box(w, h, d, material, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

/** 一条以关节为轴的肢体：pivot 在关节处，网格挂在它下面 */
function limb(w, h, d, material, x, y, z) {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);
  pivot.add(box(w, h, d, material, 0, -h / 2, 0));
  return pivot;
}

export function createPlayerView() {
  const group = new THREE.Group();
  group.name = 'player';

  const bodyMat = new THREE.MeshLambertMaterial({ color: COLORS.body });
  const darkMat = new THREE.MeshLambertMaterial({ color: COLORS.dark });
  const accentMat = new THREE.MeshLambertMaterial({
    color: COLORS.accent,
    emissive: 0x0b5a63,
    emissiveIntensity: 0.9,
  });

  // 腿：关节在髋部
  const legL = limb(0.24, 0.78, 0.28, darkMat, -0.17, 0.78, 0);
  const legR = limb(0.24, 0.78, 0.28, darkMat, 0.17, 0.78, 0);
  // 脚掌（青色点缀）
  legL.add(box(0.26, 0.1, 0.36, accentMat, 0, -0.74, -0.04));
  legR.add(box(0.26, 0.1, 0.36, accentMat, 0, -0.74, -0.04));

  // 骨盆与躯干
  const pelvis = box(0.56, 0.16, 0.34, darkMat, 0, 0.86, 0);
  const torso = box(0.66, 0.56, 0.42, bodyMat, 0, 1.22, 0);
  const chest = box(0.32, 0.1, 0.04, accentMat, 0, 1.3, -0.22); // 正面标识
  const shoulders = box(0.88, 0.12, 0.46, accentMat, 0, 1.52, 0);
  const pack = box(0.4, 0.42, 0.16, darkMat, 0, 1.25, 0.28); // 背面

  // 头与护目镜
  const head = box(0.32, 0.26, 0.32, bodyMat, 0, 1.68, 0);
  const visor = box(0.28, 0.08, 0.04, accentMat, 0, 1.69, -0.17);

  // 左臂
  const armL = limb(0.18, 0.52, 0.22, bodyMat, -0.42, 1.5, 0);

  // 右臂 + 枪：枪身探出身体右侧，从背后也能看到枪管指向哪里
  const armR = limb(0.18, 0.52, 0.22, bodyMat, 0.42, 1.5, 0);
  const gun = new THREE.Group();
  gun.position.set(0.52, 1.2, -0.15);
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.065, 0.065, 1.15, 14),
    accentMat,
  );
  barrel.rotation.x = Math.PI / 2; // 圆柱默认竖直，转成沿 Z 轴
  barrel.position.z = -0.45;
  barrel.castShadow = true;
  const stock = box(0.16, 0.2, 0.4, darkMat, 0, 0, 0.12);
  const muzzle = box(0.1, 0.1, 0.1, darkMat, 0, 0, -1.05);
  gun.add(barrel, stock, muzzle);

  group.add(
    legL,
    legR,
    pelvis,
    torso,
    chest,
    shoulders,
    pack,
    head,
    visor,
    armL,
    armR,
    gun,
  );

  const { legSwingPerMeter, legSwingMaxDeg } = CONFIG.visuals;
  const maxSwing = legSwingMaxDeg * DEG;

  return {
    group,
    /**
     * @param {object} state 逻辑层状态快照
     * @param {number} alpha 两个逻辑步之间的插值系数
     */
    update(state, alpha) {
      const p = state.player;
      const x = p.prevX + (p.x - p.prevX) * alpha;
      const z = p.prevZ + (p.z - p.prevZ) * alpha;
      group.position.set(x, 0, z);
      // 身体朝向跟随瞄准方向
      group.rotation.y = lerpAngle(p.prevYaw, p.yaw, alpha);

      // 腿部摆动：相位由走过的距离驱动，速度决定摆幅
      const phase = p.distance * legSwingPerMeter;
      const amount = Math.min(1, p.speed / CONFIG.player.maxSpeed) * maxSwing;
      const swing = Math.sin(phase) * amount;
      legL.rotation.x = swing;
      legR.rotation.x = -swing;
      armL.rotation.x = -swing * 0.6;

      group.visible = state.camera.distance > HIDE_DISTANCE;
    },
    dispose() {
      group.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
      });
      bodyMat.dispose();
      darkMat.dispose();
      accentMat.dispose();
    },
  };
}
