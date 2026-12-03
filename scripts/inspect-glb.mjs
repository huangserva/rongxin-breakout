/**
 * 打印 glb / gltf 模型的结构信息：是否带骨骼、动画片段名与时长、包围盒尺寸、三角面数、材质数。
 *
 * 用法：
 *   node scripts/inspect-glb.mjs <文件或目录>...
 *   node scripts/inspect-glb.mjs --json <文件或目录>...      # 输出 JSON（给脚本读）
 *   node scripts/inspect-glb.mjs --animated <文件或目录>...  # 只列带动画的
 *
 * 不依赖 three.js：直接读 glb 的 JSON 块（.gltf 则直接读 JSON 文件）。
 * 动画时长取自各通道 sampler 输入 accessor 的 max（秒）。
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname, basename } from 'node:path';

const COMPONENT_SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

function parseGlb(path) {
  const buf = readFileSync(path);
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) throw new Error('不是 glb（文件头不是 "glTF"）');
  const jsonLen = buf.readUInt32LE(12);
  return JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
}

// ── 最小矩阵工具（列主序 4x4）──
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  }
  return o;
}
function fromTRS(t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1]) {
  const [x, y, z, w] = q;
  const [sx, sy, sz] = s;
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    t[0], t[1], t[2], 1,
  ];
}
function apply(m, p) {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

/** 整个模型在自身根空间里的包围盒 */
function worldBBox(json) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const nodes = json.nodes || [];
  const roots = json.scenes?.[json.scene || 0]?.nodes || nodes.map((_, i) => i);
  const visited = new Set();
  const stack = roots.map((i) => [i, fromTRS()]);
  while (stack.length) {
    const [idx, parentM] = stack.pop();
    if (visited.has(idx)) continue;
    visited.add(idx);
    const n = nodes[idx];
    const local = n.matrix ? n.matrix : fromTRS(n.translation, n.rotation, n.scale);
    const m = mul(parentM, local);
    if (n.mesh !== undefined) {
      for (const prim of json.meshes[n.mesh].primitives) {
        const acc = json.accessors[prim.attributes.POSITION];
        if (!acc || !acc.min || !acc.max) continue;
        for (let i = 0; i < 8; i++) {
          const p = apply(m, [
            i & 1 ? acc.max[0] : acc.min[0],
            i & 2 ? acc.max[1] : acc.min[1],
            i & 4 ? acc.max[2] : acc.min[2],
          ]);
          for (let k = 0; k < 3; k++) {
            if (p[k] < min[k]) min[k] = p[k];
            if (p[k] > max[k]) max[k] = p[k];
          }
        }
      }
    }
    for (const c of n.children || []) stack.push([c, m]);
  }
  return { min, max };
}

function round(v, digits = 3) {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
}

function info(path) {
  const json = extname(path).toLowerCase() === '.glb' ? parseGlb(path) : JSON.parse(readFileSync(path, 'utf8'));
  const bb = worldBBox(json);
  const size = bb.max.map((v, i) => round(v - bb.min[i]));
  let triangles = 0;
  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives) {
      const count = prim.indices !== undefined ? json.accessors[prim.indices].count : json.accessors[prim.attributes.POSITION].count;
      triangles += count / 3;
    }
  }
  const animations = (json.animations || []).map((anim) => {
    let duration = 0;
    for (const sampler of anim.samplers || []) {
      const acc = json.accessors[sampler.input];
      if (acc && typeof acc.max?.[0] === 'number') duration = Math.max(duration, acc.max[0]);
    }
    return { name: anim.name || '(未命名)', duration: round(duration, 2), channels: (anim.channels || []).length };
  });
  const bones = (json.skins || []).reduce((sum, skin) => sum + (skin.joints || []).length, 0);
  return {
    file: path,
    name: basename(path),
    skinned: (json.skins || []).length > 0,
    skins: (json.skins || []).length,
    bones,
    animations,
    size,
    min: bb.min.map((v) => round(v)),
    max: bb.max.map((v) => round(v)),
    triangles: Math.round(triangles),
    materials: (json.materials || []).length,
    images: (json.images || []).length,
    meshes: (json.meshes || []).length,
  };
}

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const onlyAnimated = args.includes('--animated');
const targets = [];
for (const arg of args) {
  if (arg.startsWith('--')) continue;
  const st = statSync(arg);
  if (st.isDirectory()) {
    for (const f of readdirSync(arg)) {
      if (/\.(glb|gltf)$/i.test(f)) targets.push(join(arg, f));
    }
  } else targets.push(arg);
}

const results = [];
for (const p of targets) {
  try {
    const i = info(p);
    if (onlyAnimated && i.animations.length === 0) continue;
    results.push(i);
  } catch (err) {
    results.push({ file: p, name: basename(p), error: err.message });
  }
}

if (asJson) {
  console.log(JSON.stringify(results, null, 2));
} else {
  for (const i of results) {
    if (i.error) {
      console.log(`${i.name}\t错误：${i.error}`);
      continue;
    }
    const anims = i.animations.length
      ? i.animations.map((a) => `${a.name}(${a.duration}s)`).join(', ')
      : '无';
    console.log(
      `${i.name}\t${i.skinned ? `骨骼 ${i.bones} 根` : '无骨骼'}\t尺寸 ${i.size.join(' × ')}\t三角面 ${i.triangles}\t材质 ${i.materials}\t动画 ${i.animations.length} 条：${anims}`,
    );
  }
  const withAnim = results.filter((i) => i.animations && i.animations.length > 0).length;
  console.log(`\n共 ${results.length} 个模型，其中 ${withAnim} 个带动画。`);
}
