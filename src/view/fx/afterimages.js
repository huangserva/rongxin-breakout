/**
 * 闪避残影：主角当前姿态的半透明青色发光副本。
 *
 * 做法：把主角模型克隆 4 份（SkeletonUtils.clone，自带一套骨骼，共享同一份几何体），
 * 每个副本的所有节点都关掉自动矩阵更新，生成残影那一刻把源模型每个节点的世界矩阵原样抄过来。
 * 这样副本的骨架停在「生成那一刻的姿势」上，之后主角怎么动它都不跟。
 *
 * 副本不跑动画混合器，也不需要每帧重算骨骼 —— 只是每帧改一个透明度。
 * 材质是加色混合的青色 MeshBasicMaterial：越叠越亮，但不会盖住后面的东西。
 */

import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

/** 每个残影从生成到完全消失的时间（秒） */
const FADE_TIME = 0.3;
/**
 * 生成时的初始不透明度。
 * 残影是加色混合的，4 个副本叠在相机与主角之间时会越叠越亮：
 * 0.6 时主角本体被整片青色光团盖住（截图实测过曝 1.0%），降到 0.34 才既能看清残影、
 * 又能看清冲刺中的主角本体。
 */
const START_OPACITY = 0.34;

/** 固定种子的随机数（截图场景里残影位置可复现） */
function makeRand(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {object} options
 * @param {object} options.gltf 主角模型（loadAssets 返回的 gltf）
 * @param {THREE.Object3D} options.source 主角模型根节点（gltf.scene）：生成残影时从它抄世界矩阵
 * @param {THREE.Scene} options.scene
 * @param {number} [options.count] 残影数量（对象池大小）
 * @param {number} [options.color]
 */
export function createAfterimages({ gltf, source, scene, count = 4, color = 0x1fd0e0 }) {
  /** 源模型的全部节点，按遍历顺序（克隆体结构完全一致，所以可以按下标一一对应） */
  const sourceNodes = [];
  source.traverse((o) => sourceNodes.push(o));

  const ghosts = [];
  for (let i = 0; i < count; i++) {
    const root = cloneSkinned(gltf.scene);
    root.name = `afterimage${i}`;
    const material = new THREE.MeshBasicMaterial({
      name: `afterimage${i}:material`,
      color,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const nodes = [];
    root.traverse((o) => {
      nodes.push(o);
      o.matrixAutoUpdate = false;
      o.matrixWorldAutoUpdate = false;
      if (o.isMesh) {
        o.material = material;
        o.castShadow = false;
        o.receiveShadow = false;
        o.frustumCulled = false;
        o.renderOrder = 7;
      }
    });
    root.visible = false;
    scene.add(root);
    ghosts.push({ root, nodes, material, age: FADE_TIME, active: false });
  }

  let cursor = 0;

  return {
    /** 池里的残影数量 */
    count,

    /** 以主角此刻的姿势生成一个残影（池满时顶掉最老的） */
    spawn() {
      const ghost = ghosts[cursor];
      cursor = (cursor + 1) % ghosts.length;
      const n = Math.min(ghost.nodes.length, sourceNodes.length);
      for (let i = 0; i < n; i++) {
        ghost.nodes[i].matrixWorld.copy(sourceNodes[i].matrixWorld);
      }
      ghost.age = 0;
      ghost.active = true;
      ghost.material.opacity = START_OPACITY;
      ghost.root.visible = true;
    },

    /** @param {number} dt */
    update(dt) {
      for (const ghost of ghosts) {
        if (!ghost.active) continue;
        ghost.age += dt;
        if (ghost.age >= FADE_TIME) {
          ghost.active = false;
          ghost.root.visible = false;
          continue;
        }
        const k = 1 - ghost.age / FADE_TIME;
        ghost.material.opacity = START_OPACITY * k * k;
      }
    },

    clear() {
      for (const ghost of ghosts) {
        ghost.active = false;
        ghost.root.visible = false;
      }
    },

    dispose() {
      for (const ghost of ghosts) {
        scene.remove(ghost.root);
        ghost.material.dispose();
      }
    },
  };
}
