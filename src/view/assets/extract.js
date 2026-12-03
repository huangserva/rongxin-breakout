/**
 * 从 GLB 模型里取出「展平到模型空间的几何体 + 包围盒 + 原始材质」。
 *
 * 靶机、靶机碎片、枪械这类只在一个地方用、而且要自己控制变换的模型用这个；
 * 场景里成百上千的道具走 props.js 的合批流程。
 */

import * as THREE from 'three';
import { normalizeForMerge } from '../level/geometry.js';

/**
 * @param {object|null} gltf GLTFLoader 的结果
 * @returns {null | {parts: Array<{geometry: THREE.BufferGeometry, source: THREE.Material}>, bbox: THREE.Box3}}
 */
export function extractModel(gltf) {
  if (!gltf || !gltf.scene) return null;
  gltf.scene.updateMatrixWorld(true);
  const parts = [];
  const bbox = new THREE.Box3();
  gltf.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    const geometry = normalizeForMerge(obj.geometry.clone());
    geometry.applyMatrix4(obj.matrixWorld);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    bbox.union(geometry.boundingBox);
    parts.push({ geometry, source: obj.material });
  });
  if (parts.length === 0) return null;
  return { parts, bbox };
}
