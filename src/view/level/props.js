/**
 * 道具工厂：把下载来的 GLB 模型变成可以「烘焙进合批」的部件。
 *
 * 做法：
 *   1. 加载后把每个模型的网格展平到模型空间（应用节点变换），只留 position / normal / uv；
 *   2. 模型自带的材质通过材质库「收编」成共享材质 —— 颜色 / 金属度 / 粗糙度相同的合并成一份，
 *      这样几十个道具最后只会产生十几种材质；
 *   3. 摆放时把变换直接烘焙进几何体，再交给 StaticBatcher 按材质合并，绘制调用才少。
 *
 * 摆放约定：
 *   - 模型自身坐标不统一（有的原点在脚底，有的在中心，有的还带偏移），
 *     所以统一按「包围盒」定位：默认以包围盒底面中心为锚点；
 *   - 贴墙的道具按「凸出墙面多少米」定位，超过上限就往墙里缩，保证玩家贴墙走时不会穿模。
 */

import * as THREE from 'three';
import { normalizeForMerge, applyWorldUV1 } from './geometry.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const _box = new THREE.Box3();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * 材质改色表：按模型自带材质的名字，把它们统一到本项目的配色纪律上。
 *
 *   环境 = 冷色钢蓝与深灰；友方 / 交互物 = 青色自发光；危险 / 敌方 = 橙红自发光。
 *
 * 下载来的模型里很多「强调色」是橙色（会被读成危险色），这里统一改成钢蓝；
 * 屏幕、灯体这类该发光的部分改成自发光。带调色板贴图的材质（Atlas* / colormap）不改颜色，
 * 只调金属度与粗糙度，让它们更有金属反光。
 *
 * 这些改动全部记在 CREDITS.md 的「做了哪些修改」里。
 */
const MATERIAL_REMAP = {
  // Quaternius 系列
  Main: { color: 0x3b4958, metalness: 0.7, roughness: 0.48 },
  Grey: { color: 0x2d3846, metalness: 0.7, roughness: 0.5 },
  LightGrey: { color: 0x586879, metalness: 0.65, roughness: 0.45 },
  DarkGrey: { color: 0x1c242e, metalness: 0.7, roughness: 0.55 },
  Black: { color: 0x0b0e13, metalness: 0.5, roughness: 0.6 },
  Accent: { color: 0x2f5d7c, metalness: 0.65, roughness: 0.45 },
  DarkAccent: { color: 0x1e3c52, metalness: 0.65, roughness: 0.5 },
  Orange: { color: 0x2f5d7c, metalness: 0.65, roughness: 0.45 },
  Red: { color: 0x5c2b28, metalness: 0.6, roughness: 0.5 },
  Blue: { color: 0x2a4c6b, metalness: 0.65, roughness: 0.5 },
  White: { color: 0x9aa7b5, metalness: 0.5, roughness: 0.5 },
  LightMetal: { color: 0x39424d, metalness: 0.8, roughness: 0.4 },
  Light: { color: 0x101418, emissive: 0xdcecff, emissiveIntensity: 3.4, metalness: 0, roughness: 0.4 },
  Screen: { color: 0x04090c, emissive: 0x1fd0e0, emissiveIntensity: 2.2, metalness: 0, roughness: 0.3 },
  Wood: { color: 0x4a4034, metalness: 0.1, roughness: 0.8 },
  DarkWood: { color: 0x2e2820, metalness: 0.1, roughness: 0.85 },
  Wood_Light: { color: 0x5b5040, metalness: 0.1, roughness: 0.78 },
  Grey2: { color: 0x3d4a59, metalness: 0.7, roughness: 0.46 },
  Green: { color: 0x2f5d7c, metalness: 0.65, roughness: 0.45 },
  Glass: { color: 0x0d1a22, metalness: 0.9, roughness: 0.18 },
  Texture_Signs: { color: 0x2a3440, metalness: 0.4, roughness: 0.6 },
  Wall_Dark: { color: 0x1c242e, metalness: 0.7, roughness: 0.55 },
  Wall_Medium: { color: 0x3b4958, metalness: 0.7, roughness: 0.48 },
  Wall_Highlights: { color: 0x586879, metalness: 0.65, roughness: 0.45 },
  // Kenney Space Kit 系列
  metal: { color: 0x4a5868, metalness: 0.75, roughness: 0.45 },
  metalDark: { color: 0x222c38, metalness: 0.75, roughness: 0.5 },
  metalRed: { color: 0x2f5d7c, metalness: 0.7, roughness: 0.45 },
  dark: { color: 0x121820, metalness: 0.6, roughness: 0.55 },
  _defaultMat: { color: 0x3b4958, metalness: 0.7, roughness: 0.5 },
  // Kenney Space Station Kit（带 colormap 贴图）
  colormap: { metalness: 0.6, roughness: 0.5 },
};

/** 带调色板贴图的材质：颜色交给贴图，只调金属度 / 粗糙度 */
const ATLAS_TWEAK = { metalness: 0.6, roughness: 0.55 };

/**
 * 带调色板贴图（Atlas*）的模型默认按金属处理（集装箱、油桶、钢梁）。
 * 木箱和托盘也是调色板贴图，但木头不该有金属度、也不该像漆面那样反光：
 * 冷色环境光一照，深棕底色上叠一层蓝色高光，读出来就是紫灰色。
 */
const MODEL_TWEAK = {
  crateB: { metalness: 0, roughness: 0.85 },
  pallet: { metalness: 0, roughness: 0.85 },
};

function tweakFor(source) {
  if (!source) return undefined;
  const named = MATERIAL_REMAP[source.name];
  if (named) return named;
  if (source.map) return ATLAS_TWEAK;
  return { metalness: 0.6, roughness: 0.6 };
}

/**
 * @param {object} models loadAssets 返回的 models（键 → gltf）
 * @param {object} materials 材质库
 */
export function createPropFactory(models, materials) {
  /** @type {Map<string, {parts: Array<{geometry: THREE.BufferGeometry, material: THREE.Material, source: THREE.Material}>, bbox: THREE.Box3}>} */
  const cache = new Map();

  for (const [key, gltf] of Object.entries(models || {})) {
    if (!gltf || !gltf.scene) continue;
    gltf.scene.updateMatrixWorld(true);
    const parts = [];
    const bbox = new THREE.Box3();
    gltf.scene.traverse((obj) => {
      if (!obj.isMesh) return;
      const geometry = normalizeForMerge(obj.geometry.clone());
      geometry.applyMatrix4(obj.matrixWorld);
      geometry.computeBoundingBox();
      bbox.union(geometry.boundingBox);
      parts.push({ geometry, material: null, source: obj.material });
    });
    if (parts.length > 0) cache.set(key, { parts, bbox });
  }

  /** 模型的包围盒尺寸 */
  function bboxOf(key) {
    const entry = cache.get(key);
    return entry ? entry.bbox : null;
  }

  function has(key) {
    return cache.has(key);
  }

  /**
   * 把一个模型烘焙进合批器。
   *
   * @param {object} batcher StaticBatcher
   * @param {string} key 模型键
   * @param {object} options
   * @param {THREE.Matrix4} options.matrix 模型空间 → 世界空间（已含缩放与旋转）
   * @param {object} [options.tweak] 传给材质库 adopt 的统一调整
   * @param {string} [options.detail] 细节贴图集名（给掩体这类大件加世界坐标法线 / 粗糙度）
   * @param {number} [options.detailTile] 细节贴图的平铺尺寸（米）
   * @returns {THREE.Box3|null} 摆放后的世界包围盒
   */
  function bake(batcher, key, options) {
    const entry = cache.get(key);
    if (!entry) return null;
    const out = new THREE.Box3();
    const tweak = options.tweak || MODEL_TWEAK[key] || null;
    for (const part of entry.parts) {
      const geometry = part.geometry.clone();
      geometry.applyMatrix4(options.matrix);
      if (options.detail) {
        const detailed = applyWorldUV1(geometry, options.detailTile || 2);
        if (detailed !== geometry) geometry.dispose();
        const material = materials.adopt(part.source, tweak || tweakFor(part.source), options.detail, 1);
        batcher.add(material, detailed);
        detailed.computeBoundingBox();
        out.union(detailed.boundingBox);
      } else {
        const material = materials.adopt(part.source, tweak || tweakFor(part.source));
        batcher.add(material, geometry);
        geometry.computeBoundingBox();
        out.union(geometry.boundingBox);
      }
    }
    return out;
  }

  /**
   * 以包围盒为锚点摆放：默认底面中心；'center' 是几何中心；'top' 是顶面中心（吊灯用）。
   * @returns {THREE.Matrix4}
   */
  function anchorMatrix(key, x, y, z, rotY = 0, scale = 1, anchor = 'bottom') {
    const bbox = bboxOf(key);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    bbox.getSize(size);
    bbox.getCenter(center);
    const ax = center.x;
    const az = center.z;
    const ay = anchor === 'center' ? center.y : anchor === 'top' ? bbox.max.y : bbox.min.y;
    _q.setFromAxisAngle(UP, rotY);
    _s.set(scale, scale, scale);
    // 先把锚点移到原点，再缩放旋转，最后平移到目标位置
    const toOrigin = new THREE.Matrix4().makeTranslation(-ax, -ay, -az);
    const trs = new THREE.Matrix4().compose(_p.set(x, y, z), _q, _s);
    return trs.multiply(toOrigin);
  }

  /**
   * 贴墙摆放：模型正面（+Z）朝向房间内，凸出墙面不超过 protrude 米。
   *
   * @param {object} batcher
   * @param {string} key
   * @param {object} options
   * @param {'n'|'s'|'w'|'e'} options.wall 贴哪面墙
   * @param {{minX:number,maxX:number,minZ:number,maxZ:number}} options.room 房间净空范围
   * @param {number} options.along 沿墙方向的位置（n/s 墙给 x，w/e 墙给 z）
   * @param {number} options.y 高度（anchor = 'bottom' 时是底面高度，'center' 时是中心高度）
   * @param {number} [options.scale]
   * @param {number} [options.protrude] 允许凸出墙面的最大深度（米）
   * @param {'bottom'|'center'} [options.anchor]
   * @param {number} [options.rotY] 覆盖默认朝向（管线这类长件要顺着墙放）
   * @param {object} [options.tweak]
   * @returns {THREE.Box3|null}
   */
  function bakeAgainstWall(batcher, key, options) {
    const bbox = bboxOf(key);
    if (!bbox) return null;
    const { wall, room, along, y } = options;
    const scale = options.scale ?? 1;
    const protrude = options.protrude ?? 0.45;
    const rotY = options.rotY ?? { n: 0, s: Math.PI, w: Math.PI / 2, e: -Math.PI / 2 }[wall];

    // 先按锚点摆到 (along, y) 处，再按实际包围盒修正
    const x = wall === 'n' || wall === 's' ? along : 0;
    const z = wall === 'w' || wall === 'e' ? along : 0;
    const matrix = anchorMatrix(key, x, y, z, rotY, scale, options.anchor || 'bottom');

    // 变换后的包围盒
    const placed = new THREE.Box3();
    for (let i = 0; i < 8; i++) {
      _v.set(i & 1 ? bbox.max.x : bbox.min.x, i & 2 ? bbox.max.y : bbox.min.y, i & 4 ? bbox.max.z : bbox.min.z);
      _v.applyMatrix4(matrix);
      placed.expandByPoint(_v);
    }

    // 沿墙法线方向修正：让包围盒最多凸出 protrude
    let dx = 0;
    let dz = 0;
    if (wall === 'n') dz = room.minZ + protrude - placed.max.z;
    else if (wall === 's') dz = room.maxZ - protrude - placed.min.z;
    else if (wall === 'w') dx = room.minX + protrude - placed.max.x;
    else if (wall === 'e') dx = room.maxX - protrude - placed.min.x;
    // 沿墙方向居中
    if (wall === 'n' || wall === 's') dx = along - (placed.min.x + placed.max.x) / 2;
    else dz = along - (placed.min.z + placed.max.z) / 2;

    matrix.premultiply(_m.makeTranslation(dx, 0, dz));
    return bake(batcher, key, { matrix, tweak: options.tweak });
  }

  /**
   * 让模型铺满一个轴对齐盒子（掩体）。
   *
   * @param {object} batcher
   * @param {string} key
   * @param {{minX:number,maxX:number,minY:number,maxY:number,minZ:number,maxZ:number}} target
   * @param {object} [options]
   * @param {number} [options.rotY] 0 或 π/2（长边对齐）
   * @param {string} [options.detail] 细节贴图集
   * @param {number} [options.detailTile]
   * @param {object} [options.tweak]
   * @returns {{box: THREE.Box3, scale: number[], ratio: number}|null}
   */
  function bakeFillBox(batcher, key, target, options = {}) {
    const bbox = bboxOf(key);
    if (!bbox) return null;
    const rotY = options.rotY || 0;
    const size = new THREE.Vector3();
    bbox.getSize(size);
    // 旋转 90° 时，模型的 x / z 尺寸互换
    const swapped = Math.abs(Math.sin(rotY)) > 0.7;
    const modelW = swapped ? size.z : size.x;
    const modelD = swapped ? size.x : size.z;
    const modelH = size.y;

    const targetW = target.maxX - target.minX;
    const targetH = target.maxY - target.minY;
    const targetD = target.maxZ - target.minZ;

    const sx = targetW / modelW;
    const sy = targetH / modelH;
    const sz = targetD / modelD;
    const max = Math.max(sx, sy, sz);
    const min = Math.min(sx, sy, sz);
    const ratio = max / min;

    const center = new THREE.Vector3();
    bbox.getCenter(center);
    _q.setFromAxisAngle(UP, rotY);
    _s.set(sx, sy, sz);
    _p.set((target.minX + target.maxX) / 2, target.minY, (target.minZ + target.maxZ) / 2);
    // 缩放旋转后，锚点（包围盒底面中心）落在目标盒底面中心
    const toOrigin = new THREE.Matrix4().makeTranslation(-center.x, -bbox.min.y, -center.z);
    const matrix = new THREE.Matrix4().compose(_p, _q, _s).multiply(toOrigin);

    const box = bake(batcher, key, {
      matrix,
      tweak: options.tweak,
      detail: options.detail,
      detailTile: options.detailTile,
    });
    return { box, scale: [sx, sy, sz], ratio };
  }

  return {
    has,
    bboxOf,
    bake,
    bakeAgainstWall,
    bakeFillBox,
    anchorMatrix,
    keys: () => [...cache.keys()],
    dispose() {
      for (const entry of cache.values()) {
        for (const part of entry.parts) part.geometry.dispose();
      }
      cache.clear();
    },
  };
}
