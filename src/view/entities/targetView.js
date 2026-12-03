/**
 * 靶机视图：橙红色发光立式靶标 + 头顶血条 + 受击闪白 / 抖动 / 重生。
 *
 * 外观组成：
 *   - 靶盘：Kenney Blaster Kit 的 target-large（自带橙红配色与白色靶环），
 *     绕 Y 转 90° 让靶面朝前，放大到直径 0.9 米；颜色贴图同时当自发光贴图，让靶面微微发亮；
 *   - 靶盘外沿一圈橙红自发光环（代码几何体）；
 *   - 立柱与底座：代码几何体 + ambientCG Metal032 拉丝金属材质。
 * 逻辑层只提供位置、生命、死亡状态；闪白时长、抖动幅度在 fxConfig.js。
 *
 * 血条：所有靶机共用一个实例化网格（1 次绘制调用），在顶点着色器里做「始终朝向相机」。
 */

import * as THREE from 'three';
import { CONFIG, FIXED_DT } from '../../sim/config.js';
import { FX } from '../fx/fxConfig.js';
import { extractModel } from '../assets/extract.js';
import { PALETTE } from '../render/zoneTuning.js';
import { makeRand } from '../level/decals.js';

/** 靶盘直径（米）：与逻辑层靶机半径 0.45 对应 */
const BOARD_DIAMETER = 0.9;
/** 靶盘中心高度（米） */
const BOARD_CENTER_Y = 1.28;
/** 血条尺寸与离头顶的高度 */
const BAR_WIDTH = 0.72;
const BAR_HEIGHT = 0.075;
const BAR_GAP = 0.32;

const BAR_VERT = /* glsl */ `
  attribute vec3 aCenter;
  attribute vec2 aSize;
  attribute vec2 aFillAlpha;
  varying vec2 vUv;
  varying vec2 vFillAlpha;
  void main() {
    // 视图矩阵的前两行就是相机的右向量与上向量：血条永远正对镜头
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 p = aCenter + right * position.x * aSize.x + up * position.y * aSize.y;
    vUv = uv;
    vFillAlpha = aFillAlpha;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const BAR_FRAG = /* glsl */ `
  uniform vec3 uFill;
  uniform vec3 uBack;
  uniform vec3 uEdge;
  varying vec2 vUv;
  varying vec2 vFillAlpha;
  void main() {
    float a = vFillAlpha.y;
    if (a < 0.01) discard;
    // 边框：四周各留 8%
    vec2 d = min(vUv, 1.0 - vUv);
    float edge = step(min(d.x * 9.0, d.y), 0.1);
    vec3 col = vUv.x < vFillAlpha.x ? uFill : uBack;
    col = mix(col, uEdge, edge);
    gl_FragColor = vec4(col, a);
  }
`;

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {object|null} options.gltf 靶盘模型（loadAssets 返回的 targets.target）
 * @param {object} options.materials 材质库
 * @param {number} options.count 靶机数量
 */
export function createTargetViews({ scene, gltf, materials, count }) {
  const group = new THREE.Group();
  group.name = 'targets';
  scene.add(group);
  const rand = makeRand(0x7a26e1);

  const owned = [];
  let boardGeometry = null;
  let boardBase = null;
  let modelLoaded = false;

  const model = extractModel(gltf);
  if (model) {
    const part = model.parts[0];
    boardGeometry = part.geometry;
    // 原始模型：靶面法线沿 X、直径 0.34。转 90° 让靶面朝 +Z，再放大到 0.9 米并抬到立柱顶上
    const size = model.bbox.getSize(new THREE.Vector3());
    const k = BOARD_DIAMETER / Math.max(size.y, size.z);
    boardGeometry.rotateY(-Math.PI / 2);
    boardGeometry.scale(k, k, k);
    const center = boardGeometry.boundingBox.getCenter(new THREE.Vector3());
    boardGeometry.translate(-center.x, BOARD_CENTER_Y - center.y, -center.z);
    boardGeometry.computeBoundingBox();
    boardGeometry.computeBoundingSphere();
    // 颜色贴图同时当自发光贴图：靶面自己微微发亮，橙红色在暗处也读得出来
    boardBase = materials.adopt(part.source, { metalness: 0.3, roughness: 0.55 });
    modelLoaded = true;
  } else {
    // 模型没加载出来：用代码几何体顶一个靶盘，报告里会写明这不是下载模型
    boardGeometry = new THREE.CylinderGeometry(BOARD_DIAMETER / 2, BOARD_DIAMETER / 2, 0.08, 40);
    boardGeometry.rotateX(Math.PI / 2);
    boardGeometry.translate(0, BOARD_CENTER_Y, 0);
    boardBase = materials.flat('target.fallback', { color: 0xe2553a, metalness: 0.3, roughness: 0.55 });
  }
  owned.push(boardGeometry);

  const ringGeometry = new THREE.TorusGeometry(BOARD_DIAMETER / 2 + 0.02, 0.016, 8, 48);
  ringGeometry.translate(0, BOARD_CENTER_Y, 0);
  const postGeometry = new THREE.CylinderGeometry(0.045, 0.06, BOARD_CENTER_Y - BOARD_DIAMETER / 2 + 0.12, 16);
  postGeometry.translate(0, (BOARD_CENTER_Y - BOARD_DIAMETER / 2 + 0.12) / 2, 0);
  const baseGeometry = new THREE.CylinderGeometry(0.28, 0.34, 0.07, 28);
  baseGeometry.translate(0, 0.035, 0);
  owned.push(ringGeometry, postGeometry, baseGeometry);

  const ringMaterial = materials.emissive(PALETTE.orange, 2.6, {
    color: 0x120604,
    roughness: 0.4,
    metalness: 0,
    envMapIntensity: 0.1,
  });
  const standMaterial = materials.textured('brushedMetal', { color: 0x56687c });

  const views = [];
  /** 本帧的靶机实体（复用同一个数组，不每帧分配） */
  const targetEntities = [];
  for (let i = 0; i < count; i++) {
    const node = new THREE.Group();
    node.name = `target${i}`;
    // 每个靶机一份靶盘材质：闪白要单独改自发光，不能共用
    const boardMaterial = boardBase.clone();
    boardMaterial.name = `target.board${i}`;
    boardMaterial.emissiveMap = boardBase.map || null;
    boardMaterial.emissive = new THREE.Color(PALETTE.orange);
    boardMaterial.emissiveIntensity = 0.32;
    const board = new THREE.Mesh(boardGeometry, boardMaterial);
    board.castShadow = true;
    board.receiveShadow = true;
    const ring = new THREE.Mesh(ringGeometry, ringMaterial);
    const post = new THREE.Mesh(postGeometry, standMaterial);
    post.castShadow = true;
    post.receiveShadow = true;
    const base = new THREE.Mesh(baseGeometry, standMaterial);
    base.castShadow = true;
    base.receiveShadow = true;
    node.add(board, ring, post, base);
    group.add(node);
    views.push({
      node,
      boardMaterial,
      id: null,
      hitCount: 0,
      shakeLeft: 0,
      hidden: false,
      spawnLeft: 0,
      offsetX: 0,
      offsetZ: 0,
    });
  }

  // ── 血条：一个实例化网格画完所有靶机的血条 ──
  const quad = new THREE.PlaneGeometry(2, 2);
  const barGeometry = new THREE.InstancedBufferGeometry();
  barGeometry.index = quad.index;
  barGeometry.setAttribute('position', quad.attributes.position);
  barGeometry.setAttribute('uv', quad.attributes.uv);
  const attrCenter = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
  const attrSize = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2);
  const attrFill = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2);
  for (const a of [attrCenter, attrSize, attrFill]) a.setUsage(THREE.DynamicDrawUsage);
  barGeometry.setAttribute('aCenter', attrCenter);
  barGeometry.setAttribute('aSize', attrSize);
  barGeometry.setAttribute('aFillAlpha', attrFill);
  barGeometry.instanceCount = 0;
  barGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  for (let i = 0; i < count; i++) {
    attrSize.setXY(i, BAR_WIDTH / 2, BAR_HEIGHT / 2);
  }
  const barMaterial = new THREE.ShaderMaterial({
    name: 'targetHealthBar',
    uniforms: {
      uFill: { value: new THREE.Color(0xff6a2a) },
      uBack: { value: new THREE.Color(0x10161d) },
      uEdge: { value: new THREE.Color(0x05080c) },
    },
    vertexShader: BAR_VERT,
    fragmentShader: BAR_FRAG,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  const bars = new THREE.Mesh(barGeometry, barMaterial);
  bars.name = 'targetHealthBars';
  bars.frustumCulled = false;
  bars.renderOrder = 6;
  group.add(bars);
  owned.push(barGeometry, barMaterial);

  const flashTicks = Math.max(1, Math.round(FX.targetHit.flashWhite / FIXED_DT));
  const white = new THREE.Color(0xffffff);
  const orange = new THREE.Color(PALETTE.orange);
  const BASE_EMISSIVE = 0.32;

  return {
    group,
    views,
    modelLoaded,

    /**
     * @param {object} state 逻辑层状态快照
     * @param {number} alpha 插值系数
     * @param {number} dt
     */
    update(state, alpha, dt) {
      // 只取靶机：步骤 4 起 state.entities 里还有敌人，不能按下标直接配对
      const all = state.entities || [];
      targetEntities.length = 0;
      for (let i = 0; i < all.length; i++) {
        if (all[i].faction !== 'enemy') targetEntities.push(all[i]);
      }
      const p = state.player;
      const px = p.prevX + (p.x - p.prevX) * alpha;
      const pz = p.prevZ + (p.z - p.prevZ) * alpha;

      for (let i = 0; i < views.length; i++) {
        const view = views[i];
        const e = targetEntities[i];
        if (!e) {
          view.node.visible = false;
          attrFill.setY(i, 0);
          continue;
        }
        view.id = e.id;
        const x = e.prevX + (e.x - e.prevX) * alpha;
        const z = e.prevZ + (e.z - e.prevZ) * alpha;

        // 击毁 → 隐藏本体（碎片由 combatFx 处理）；重生 → 弹出来
        const shouldHide = e.dead || e.removed;
        if (shouldHide && !view.hidden) {
          view.hidden = true;
          view.node.visible = false;
        } else if (!shouldHide && view.hidden) {
          view.hidden = false;
          view.node.visible = true;
          view.spawnLeft = 0.28;
          view.shakeLeft = 0;
        }

        // 受击：命中次数变了就开始抖；最近几帧内闪白
        if (e.hitCount !== view.hitCount) {
          if (e.hitCount > view.hitCount) view.shakeLeft = FX.targetHit.shakeTime;
          view.hitCount = e.hitCount;
        }
        const sinceHit = e.lastHitTick >= 0 ? state.tick - e.lastHitTick : 1e9;
        const flash = !view.hidden && sinceHit >= 0 && sinceHit < flashTicks;
        if (flash) {
          view.boardMaterial.emissive.copy(white);
          view.boardMaterial.emissiveIntensity = 3.2;
        } else if (view.boardMaterial.emissiveIntensity !== BASE_EMISSIVE) {
          view.boardMaterial.emissive.copy(orange);
          view.boardMaterial.emissiveIntensity = BASE_EMISSIVE;
        }

        // 抖动：位置上的小幅随机偏移，指数衰减
        if (view.shakeLeft > 0) {
          view.shakeLeft = Math.max(0, view.shakeLeft - dt);
          const k = view.shakeLeft / FX.targetHit.shakeTime;
          const amount = FX.targetHit.shakeAmount * k * k;
          view.offsetX = (rand() * 2 - 1) * amount;
          view.offsetZ = (rand() * 2 - 1) * amount;
        } else {
          view.offsetX = 0;
          view.offsetZ = 0;
        }

        // 重生：0.28 秒内从 0.6 倍弹到 1 倍
        let scale = 1;
        if (view.spawnLeft > 0) {
          view.spawnLeft = Math.max(0, view.spawnLeft - dt);
          const t = 1 - view.spawnLeft / 0.28;
          scale = 0.6 + 0.4 * (1 - (1 - t) * (1 - t));
        }
        view.node.scale.setScalar(scale);
        view.node.position.set(x + view.offsetX, 0, z + view.offsetZ);
        // 靶面朝向玩家
        view.node.rotation.y = Math.atan2(px - x, pz - z);

        // 血条
        attrCenter.setXYZ(i, x, e.height + BAR_GAP, z);
        attrFill.setXY(i, Math.max(0, Math.min(1, e.hp / e.maxHp)), view.hidden ? 0 : 1);
      }

      barGeometry.instanceCount = views.length;
      attrCenter.needsUpdate = true;
      attrSize.needsUpdate = true;
      attrFill.needsUpdate = true;
    },

    dispose() {
      scene.remove(group);
      for (const view of views) view.boardMaterial.dispose();
      for (const g of owned) g.dispose();
      quad.dispose();
    },
  };
}
