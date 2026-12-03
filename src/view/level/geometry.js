/**
 * 几何工具：把碰撞数据变成带「世界坐标 UV」的静态几何体，并按材质合批。
 *
 * 为什么自己生成 UV：
 *   - 贴图要按世界尺寸平铺（例如每 2 米重复一次），不能被拉长；
 *   - 盒子 / 墙体的面朝向是已知的，直接用世界坐标当 UV 即可，不需要三平面着色器；
 *   - 同一材质的所有面合批成一个网格，绘制调用才少。
 *
 * 所有函数都返回非索引的 BufferGeometry，属性固定为 position / normal / uv，
 * 这样才能互相合并。
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** 往数组里塞一个四边形（两个三角形，逆时针） */
function pushQuad(out, p0, p1, p2, p3, n, uv0, uv1, uv2, uv3) {
  // 三角形 1：p0 p1 p2
  out.pos.push(...p0, ...p1, ...p2);
  out.nor.push(...n, ...n, ...n);
  out.uv.push(...uv0, ...uv1, ...uv2);
  // 三角形 2：p0 p2 p3
  out.pos.push(...p0, ...p2, ...p3);
  out.nor.push(...n, ...n, ...n);
  out.uv.push(...uv0, ...uv2, ...uv3);
}

function toGeometry(buf) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(buf.nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uv, 2));
  return g;
}

/**
 * 轴对齐盒子，UV 取世界坐标 / tile。
 *
 * @param {{minX:number,maxX:number,minY:number,maxY:number,minZ:number,maxZ:number}} b
 * @param {number} tile 每多少米重复一次贴图
 * @param {object} [options]
 * @param {string[]} [options.skip] 不生成的面：'px' 'nx' 'py' 'ny' 'pz' 'nz'
 * @param {number} [options.uvOffset] UV 偏移（让相邻盒子的贴图错开）
 */
export function boxGeometry(b, tile, options = {}) {
  const skip = new Set(options.skip || ['ny']);
  const o = options.uvOffset || 0;
  const { minX, maxX, minY, maxY, minZ, maxZ } = b;
  const buf = { pos: [], nor: [], uv: [] };
  const t = 1 / tile;

  if (!skip.has('px')) {
    pushQuad(
      buf,
      [maxX, minY, maxZ], [maxX, minY, minZ], [maxX, maxY, minZ], [maxX, maxY, maxZ],
      [1, 0, 0],
      [-maxZ * t + o, minY * t], [-minZ * t + o, minY * t], [-minZ * t + o, maxY * t], [-maxZ * t + o, maxY * t],
    );
  }
  if (!skip.has('nx')) {
    pushQuad(
      buf,
      [minX, minY, minZ], [minX, minY, maxZ], [minX, maxY, maxZ], [minX, maxY, minZ],
      [-1, 0, 0],
      [minZ * t + o, minY * t], [maxZ * t + o, minY * t], [maxZ * t + o, maxY * t], [minZ * t + o, maxY * t],
    );
  }
  if (!skip.has('py')) {
    pushQuad(
      buf,
      [minX, maxY, maxZ], [maxX, maxY, maxZ], [maxX, maxY, minZ], [minX, maxY, minZ],
      [0, 1, 0],
      [minX * t + o, -maxZ * t], [maxX * t + o, -maxZ * t], [maxX * t + o, -minZ * t], [minX * t + o, -minZ * t],
    );
  }
  if (!skip.has('ny')) {
    pushQuad(
      buf,
      [minX, minY, minZ], [maxX, minY, minZ], [maxX, minY, maxZ], [minX, minY, maxZ],
      [0, -1, 0],
      [minX * t + o, minZ * t], [maxX * t + o, minZ * t], [maxX * t + o, maxZ * t], [minX * t + o, maxZ * t],
    );
  }
  if (!skip.has('pz')) {
    pushQuad(
      buf,
      [minX, minY, maxZ], [maxX, minY, maxZ], [maxX, maxY, maxZ], [minX, maxY, maxZ],
      [0, 0, 1],
      [minX * t + o, minY * t], [maxX * t + o, minY * t], [maxX * t + o, maxY * t], [minX * t + o, maxY * t],
    );
  }
  if (!skip.has('nz')) {
    pushQuad(
      buf,
      [maxX, minY, minZ], [minX, minY, minZ], [minX, maxY, minZ], [maxX, maxY, minZ],
      [0, 0, -1],
      [-maxX * t + o, minY * t], [-minX * t + o, minY * t], [-minX * t + o, maxY * t], [-maxX * t + o, maxY * t],
    );
  }
  return toGeometry(buf);
}

/**
 * 竖直圆柱，侧面 UV =（弧长 / tile，高度 / tile）。
 * @param {{x:number,z:number,r:number,y0:number,y1:number}} c
 */
export function cylinderGeometry(c, tile, segments = 32, options = {}) {
  const buf = { pos: [], nor: [], uv: [] };
  const t = 1 / tile;
  const circumference = Math.PI * 2 * c.r;
  // 贴图在圆周上取整数次重复，接缝才对得上
  const repeats = Math.max(1, Math.round(circumference / tile));
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const s0 = Math.sin(a0);
    const c0 = Math.cos(a0);
    const s1 = Math.sin(a1);
    const c1 = Math.cos(a1);
    const p0 = [c.x + s0 * c.r, c.y0, c.z + c0 * c.r];
    const p1 = [c.x + s1 * c.r, c.y0, c.z + c1 * c.r];
    const p2 = [c.x + s1 * c.r, c.y1, c.z + c1 * c.r];
    const p3 = [c.x + s0 * c.r, c.y1, c.z + c0 * c.r];
    const u0 = (i / segments) * repeats;
    const u1 = ((i + 1) / segments) * repeats;
    // 每个顶点用自己的法线（平滑着色）；绕序朝外
    buf.pos.push(...p0, ...p1, ...p2);
    buf.nor.push(s0, 0, c0, s1, 0, c1, s1, 0, c1);
    buf.uv.push(u0, c.y0 * t, u1, c.y0 * t, u1, c.y1 * t);
    buf.pos.push(...p0, ...p2, ...p3);
    buf.nor.push(s0, 0, c0, s1, 0, c1, s0, 0, c0);
    buf.uv.push(u0, c.y0 * t, u1, c.y1 * t, u0, c.y1 * t);
  }
  // 顶盖
  if (options.cap !== false) {
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const s0 = Math.sin(a0);
      const c0 = Math.cos(a0);
      const s1 = Math.sin(a1);
      const c1 = Math.cos(a1);
      const center = [c.x, c.y1, c.z];
      const p0 = [c.x + s0 * c.r, c.y1, c.z + c0 * c.r];
      const p1 = [c.x + s1 * c.r, c.y1, c.z + c1 * c.r];
      buf.pos.push(...center, ...p0, ...p1);
      buf.nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      buf.uv.push(c.x * t, c.z * t, p0[0] * t, p0[2] * t, p1[0] * t, p1[2] * t);
    }
  }
  return toGeometry(buf);
}

/**
 * 水平矩形（地面 / 顶面），UV 取世界坐标 / tile。
 * @param {number} minX @param {number} maxX @param {number} minZ @param {number} maxZ
 * @param {number} y
 * @param {number} tile
 * @param {boolean} [faceDown] true 时朝下（吊顶）
 */
export function floorGeometry(minX, maxX, minZ, maxZ, y, tile, faceDown = false) {
  const buf = { pos: [], nor: [], uv: [] };
  const t = 1 / tile;
  if (faceDown) {
    pushQuad(
      buf,
      [minX, y, minZ], [maxX, y, minZ], [maxX, y, maxZ], [minX, y, maxZ],
      [0, -1, 0],
      [minX * t, minZ * t], [maxX * t, minZ * t], [maxX * t, maxZ * t], [minX * t, maxZ * t],
    );
  } else {
    pushQuad(
      buf,
      [minX, y, maxZ], [maxX, y, maxZ], [maxX, y, minZ], [minX, y, minZ],
      [0, 1, 0],
      [minX * t, -maxZ * t], [maxX * t, -maxZ * t], [maxX * t, -minZ * t], [minX * t, -minZ * t],
    );
  }
  return toGeometry(buf);
}

/**
 * 水平圆盘（圆形区域的地面 / 吊顶），UV 取世界坐标 / tile。
 * @param {boolean} [faceDown] true 时朝下（吊顶）
 */
export function discGeometry(cx, cz, r, y, tile, segments = 96, faceDown = false) {
  const buf = { pos: [], nor: [], uv: [] };
  const t = 1 / tile;
  const ny = faceDown ? -1 : 1;
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const p0 = [cx + Math.sin(a0) * r, y, cz + Math.cos(a0) * r];
    const p1 = [cx + Math.sin(a1) * r, y, cz + Math.cos(a1) * r];
    // 圆心 → p0 → p1 的绕序朝上；朝下时反过来
    if (faceDown) {
      buf.pos.push(cx, y, cz, ...p1, ...p0);
      buf.uv.push(cx * t, cz * t, p1[0] * t, p1[2] * t, p0[0] * t, p0[2] * t);
    } else {
      buf.pos.push(cx, y, cz, ...p0, ...p1);
      buf.uv.push(cx * t, -cz * t, p0[0] * t, -p0[2] * t, p1[0] * t, -p1[2] * t);
    }
    buf.nor.push(0, ny, 0, 0, ny, 0, 0, ny, 0);
  }
  return toGeometry(buf);
}

/**
 * 静态合批器：按材质键收集几何体，最后每种材质合并成一个网格。
 *
 * 用法：
 *   const batch = new StaticBatcher();
 *   batch.add(material, geometry);           // 几何体已经是世界坐标
 *   batch.addAt(material, geometry, matrix); // 先乘矩阵再放进去
 *   const group = batch.build({ castShadow, receiveShadow });
 */
export class StaticBatcher {
  constructor() {
    /** @type {Map<string, {material: THREE.Material, cast: boolean, list: THREE.BufferGeometry[]}>} */
    this.buckets = new Map();
  }

  /**
   * @param {THREE.Material} material
   * @param {THREE.BufferGeometry} geometry 会被直接引用（请传独立的几何体）
   * @param {THREE.Matrix4} [matrix]
   * @param {boolean} [cast] 这个几何体是否投射阴影（地面 / 吊顶不投，掩体 / 墙 / 道具投）
   */
  add(material, geometry, matrix, cast = false) {
    if (matrix) geometry.applyMatrix4(matrix);
    const key = `${material.uuid}:${cast ? 1 : 0}`;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { material, cast, list: [] };
      this.buckets.set(key, bucket);
    }
    bucket.list.push(geometry);
    return this;
  }

  /**
   * @param {object} [options]
   * @param {boolean} [options.castShadow]
   * @param {boolean} [options.receiveShadow]
   * @param {string} [options.name]
   * @returns {THREE.Group}
   */
  build(options = {}) {
    const group = new THREE.Group();
    group.name = options.name || 'static';
    for (const { material, cast, list } of this.buckets.values()) {
      if (list.length === 0) continue;
      // 合并前统一属性集合，避免 mergeGeometries 报错
      const normalized = list.map(normalizeForMerge);
      const merged = normalized.length === 1 ? normalized[0] : mergeGeometries(normalized, false);
      if (!merged) {
        console.warn('[StaticBatcher] 合并失败，跳过：', material.name);
        continue;
      }
      for (const g of list) g.dispose();
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = `${group.name}:${material.name || 'material'}`;
      mesh.castShadow = cast;
      mesh.receiveShadow = options.receiveShadow !== false;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
    this.buckets.clear();
    return group;
  }
}

/** 只保留 position / normal / uv（+ uv1），并转成非索引 */
export function normalizeForMerge(geometry) {
  let g = geometry;
  if (g.index) {
    const nonIndexed = g.toNonIndexed();
    g.dispose();
    g = nonIndexed;
  }
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'uv1') {
      g.deleteAttribute(name);
    }
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  g.morphAttributes = {};
  g.clearGroups();
  return g;
}

/**
 * 按世界坐标给任意几何体补一套「第二套 UV」（uv1）。
 *
 * 用途：下载来的模型自带 UV 是调色板 / 贴图坐标，不能直接铺 PBR 细节贴图；
 * 这里按面法线的主轴把世界坐标写进 uv1，细节法线 / 粗糙度贴图用 channel = 1。
 *
 * @param {THREE.BufferGeometry} geometry 必须已经变换到世界坐标
 * @param {number} tile
 */
export function applyWorldUV1(geometry, tile) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = g.attributes.position;
  const count = pos.count;
  const uv1 = new Float32Array(count * 2);
  const t = 1 / tile;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    n.subVectors(b, a).cross(c.clone().sub(a));
    const ax = Math.abs(n.x);
    const ay = Math.abs(n.y);
    const az = Math.abs(n.z);
    for (let k = 0; k < 3; k++) {
      const p = k === 0 ? a : k === 1 ? b : c;
      let u;
      let v;
      if (ay >= ax && ay >= az) {
        u = p.x * t;
        v = p.z * t;
      } else if (ax >= az) {
        u = p.z * t;
        v = p.y * t;
      } else {
        u = p.x * t;
        v = p.y * t;
      }
      uv1[(i + k) * 2] = u;
      uv1[(i + k) * 2 + 1] = v;
    }
  }
  g.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1, 2));
  return g;
}

/**
 * 圆弧墙的内表面（C 区环形墙）。角度从正 +Z 方向起算，向 +X 增大。
 * 法线指向圆心，只生成内侧面。
 *
 * @param {number} cx @param {number} cz @param {number} r
 * @param {number} a0 起始角（弧度） @param {number} a1 结束角
 * @param {number} y0 @param {number} y1
 * @param {number} tile
 */
export function arcWallGeometry(cx, cz, r, a0, a1, y0, y1, tile, segments = 96) {
  const buf = { pos: [], nor: [], uv: [] };
  const t = 1 / tile;
  const repeats = Math.max(1, Math.round(((a1 - a0) * r) / tile));
  for (let i = 0; i < segments; i++) {
    const f0 = i / segments;
    const f1 = (i + 1) / segments;
    const s0 = Math.sin(a0 + (a1 - a0) * f0);
    const c0 = Math.cos(a0 + (a1 - a0) * f0);
    const s1 = Math.sin(a0 + (a1 - a0) * f1);
    const c1 = Math.cos(a0 + (a1 - a0) * f1);
    const p0 = [cx + s0 * r, y0, cz + c0 * r];
    const p1 = [cx + s1 * r, y0, cz + c1 * r];
    const p2 = [cx + s1 * r, y1, cz + c1 * r];
    const p3 = [cx + s0 * r, y1, cz + c0 * r];
    const u0 = f0 * repeats;
    const u1 = f1 * repeats;
    // 从圆心往外看：角度大的一侧在左手边，所以逆时针顺序是 p1 → p0 → p3 → p2
    buf.pos.push(...p1, ...p0, ...p3);
    buf.nor.push(-s1, 0, -c1, -s0, 0, -c0, -s0, 0, -c0);
    buf.uv.push(u1, y0 * t, u0, y0 * t, u0, y1 * t);
    buf.pos.push(...p1, ...p3, ...p2);
    buf.nor.push(-s1, 0, -c1, -s0, 0, -c0, -s1, 0, -c1);
    buf.uv.push(u1, y0 * t, u0, y1 * t, u1, y1 * t);
  }
  return toGeometry(buf);
}
