/**
 * Boss「掘心者」的拼装模型。
 *
 * 造型是「模型拼装」的原创设计：下载的 CC0 模型部件做主体，代码生成的专属部件补上。
 *
 * 模型部件（Quaternius，poly.pizza，CC0；许可登记见 public/assets/licenses/quaternius-polypizza.txt）：
 *   - 底盘 + 履带：Tank（models/enemies/reserve/tank.glb）—— 非等比缩放成宽矮的履带底盘，履带用骨骼动画滚动
 *   - 躯干 + 肩甲：Mech（models/boss/mech.glb）—— 隐藏头与四肢，只留躯干 / 胸块 / 肩甲，放大后作为上半身
 *   - 两侧炮管：Turret Cannon（models/enemies/reserve/turret-cannon.glb）×2 —— 放在机身两侧，炮口高度与逻辑层一致
 *   - 管线 / 排气管 / 护栏：pipes-a、pipe、chimney_detailed、metal-support、vent（场景模型表里的同一个文件）
 *
 * 代码生成部件（几何体是代码写的，但都挂 PBR 贴图：金属用 brushedMetal 的法线 / 粗糙度 / 金属度，
 * 警示漆用 paintedMetal 的法线 / 粗糙度 + 代码画的黄黑斜条颜色贴图）：
 *   - 正面带螺旋槽的锥形钻头 + 钻头卡箍
 *   - 背部散热核心（外壳、散热鳍片、发光核心）
 *   - 胸口四块可炸飞的装甲板 + 板后的外露核心
 *   - 顶部传感器头、闪烁的警示灯、车头 / 车尾 / 两侧的黄黑警示漆条
 *
 * 坐标约定：整个模型建在「+Z 朝前、Y 朝上、原点在脚底中心」的局部空间里（body 组），
 * 外层 group 负责按逻辑层 yaw 旋转（逻辑层的朝向是 -Z，所以 body 组自转了 180°，与敌人 / 主角的写法一致）。
 * 逻辑层给出的部位几何（CONFIG.boss.backCore / chestCore / drill / bolt.muzzle*）是这些部件摆放的唯一依据，
 * 表现层不自己另定一套位置。
 */

import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { CONFIG } from '../../sim/config.js';

const B = CONFIG.boss;

const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _nm = new THREE.Matrix3();

// ───────────────────────── 几何工具 ─────────────────────────

/**
 * 把骨骼网格在绑定姿势下烘焙成静态几何体（模型空间）。
 * 只保留主导骨骼名通过过滤的三角形 —— 用它把躯干从完整的机甲里「拆」出来。
 *
 * @param {THREE.SkinnedMesh} mesh
 * @param {(boneName: string) => boolean} keep
 * @returns {THREE.BufferGeometry}
 */
function bakeSkinned(mesh, keep) {
  const skel = mesh.skeleton;
  const mats = skel.bones.map((bone, i) => new THREE.Matrix4().multiplyMatrices(bone.matrixWorld, skel.boneInverses[i]));
  const g = mesh.geometry;
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const uv = g.attributes.uv;
  const si = g.attributes.skinIndex;
  const sw = g.attributes.skinWeight;
  const idx = g.index;
  const count = idx ? idx.count : pos.count;
  const outPos = [];
  const outNor = [];
  const outUv = [];
  for (let i = 0; i < count; i++) {
    const vi = idx ? idx.getX(i) : i;
    let best = 0;
    let bw = -1;
    for (let c = 0; c < 4; c++) {
      const w = sw.getComponent(vi, c);
      if (w > bw) {
        bw = w;
        best = si.getComponent(vi, c);
      }
    }
    if (!keep(skel.bones[best].name)) continue;
    _m.copy(mats[best]);
    _v.fromBufferAttribute(pos, vi).applyMatrix4(_m);
    outPos.push(_v.x, _v.y, _v.z);
    if (nor) {
      _nm.setFromMatrix4(_m);
      _n.fromBufferAttribute(nor, vi).applyMatrix3(_nm).normalize();
      outNor.push(_n.x, _n.y, _n.z);
    }
    if (uv) outUv.push(uv.getX(vi), uv.getY(vi));
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  if (outNor.length) out.setAttribute('normal', new THREE.Float32BufferAttribute(outNor, 3));
  if (outUv.length) out.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2));
  if (!outNor.length) out.computeVertexNormals();
  return out;
}

/**
 * 给几何体补一套「第二套 UV」（uv1）：按法线主轴做盒投影，坐标是「变换到目标空间之后」的真实米数。
 * 下载模型的 UV 是调色板坐标，铺不了 PBR 细节贴图；代码生成的盒体也没有按尺寸展开的 UV。
 * 细节法线 / 粗糙度 / 金属度 / 警示漆颜色都用 channel = 1 采样这一套。
 *
 * @param {THREE.BufferGeometry} geometry
 * @param {THREE.Matrix4} [matrix] 顶点到目标空间的变换（不改动几何体本身）
 * @param {number} tile 每多少米重复一次
 */
function addDetailUV1(geometry, matrix, tile) {
  const pos = geometry.attributes.position;
  const nor = geometry.attributes.normal;
  const count = pos.count;
  const uv1 = new Float32Array(count * 2);
  const t = 1 / tile;
  for (let i = 0; i < count; i++) {
    _v.fromBufferAttribute(pos, i);
    _n.fromBufferAttribute(nor, i);
    if (matrix) {
      _v.applyMatrix4(matrix);
      _nm.setFromMatrix4(matrix);
      _n.applyMatrix3(_nm).normalize();
    }
    const nx = Math.abs(_n.x);
    const ny = Math.abs(_n.y);
    const nz = Math.abs(_n.z);
    let u;
    let v;
    if (ny >= nx && ny >= nz) {
      u = _v.x * t;
      v = _v.z * t;
    } else if (nx >= nz) {
      u = _v.z * t;
      v = _v.y * t;
    } else {
      u = _v.x * t;
      v = _v.y * t;
    }
    uv1[i * 2] = u;
    uv1[i * 2 + 1] = v;
  }
  geometry.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1, 2));
}

/**
 * 给骨骼网格补 uv1：顶点先按绑定姿势的骨骼矩阵还原到模型空间，再做盒投影。
 * （骨骼网格的 geometry 顶点是绑定姿势下的局部坐标，而且这类模型常带 100 倍的节点缩放，
 *   直接拿 geometry 的坐标去铺贴图会糊成一片。）
 *
 * @param {THREE.SkinnedMesh} mesh
 * @param {THREE.Matrix4} [extra] 模型空间 → 目标空间的变换
 * @param {number} tile
 */
function addDetailUV1Skinned(mesh, extra, tile) {
  const skel = mesh.skeleton;
  const mats = skel.bones.map((bone, i) => new THREE.Matrix4().multiplyMatrices(bone.matrixWorld, skel.boneInverses[i]));
  const g = mesh.geometry;
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const si = g.attributes.skinIndex;
  const sw = g.attributes.skinWeight;
  const count = pos.count;
  const uv1 = new Float32Array(count * 2);
  const t = 1 / tile;
  for (let i = 0; i < count; i++) {
    let best = 0;
    let bw = -1;
    for (let c = 0; c < 4; c++) {
      const w = sw.getComponent(i, c);
      if (w > bw) {
        bw = w;
        best = si.getComponent(i, c);
      }
    }
    _m.copy(mats[best]);
    _v.fromBufferAttribute(pos, i).applyMatrix4(_m);
    _nm.setFromMatrix4(_m);
    _n.fromBufferAttribute(nor, i).applyMatrix3(_nm).normalize();
    if (extra) {
      _v.applyMatrix4(extra);
      _nm.setFromMatrix4(extra);
      _n.applyMatrix3(_nm).normalize();
    }
    const nx = Math.abs(_n.x);
    const ny = Math.abs(_n.y);
    const nz = Math.abs(_n.z);
    let u;
    let v;
    if (ny >= nx && ny >= nz) {
      u = _v.x * t;
      v = _v.z * t;
    } else if (nx >= nz) {
      u = _v.z * t;
      v = _v.y * t;
    } else {
      u = _v.x * t;
      v = _v.y * t;
    }
    uv1[i * 2] = u;
    uv1[i * 2 + 1] = v;
  }
  g.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1, 2));
}

/** 固定种子的随机数（截图可复现） */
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
 * 黄黑警示漆的颜色贴图：45° 斜条 + 固定种子的掉漆 / 划痕 / 油污。
 * 斜条一个周期 = 画布宽 / 4，斜率 1，所以左右上下都能无缝平铺。
 * @returns {THREE.CanvasTexture}
 */
function makeHazardTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#d9a514';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#17181c';
  const w = size / 4;
  for (let i = -4; i < 8; i++) {
    ctx.beginPath();
    ctx.moveTo(i * w, 0);
    ctx.lineTo(i * w + w / 2, 0);
    ctx.lineTo(i * w + w / 2 + size, size);
    ctx.lineTo(i * w + size, size);
    ctx.closePath();
    ctx.fill();
  }
  const rand = makeRand(0xb055);
  // 掉漆：露出底下的暗钢
  for (let i = 0; i < 260; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 1 + rand() * 5;
    ctx.fillStyle = `rgba(${70 + rand() * 30},${74 + rand() * 30},${80 + rand() * 30},${0.35 + rand() * 0.5})`;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * (0.4 + rand() * 0.8), rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  // 划痕
  ctx.lineWidth = 1;
  for (let i = 0; i < 70; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 6 + rand() * 30;
    const a = rand() * Math.PI;
    ctx.strokeStyle = `rgba(20,20,22,${0.25 + rand() * 0.35})`;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    ctx.stroke();
  }
  // 油污
  for (let i = 0; i < 24; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 10 + rand() * 26;
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(18,16,14,${0.18 + rand() * 0.2})`);
    grad.addColorStop(1, 'rgba(18,16,14,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.name = 'boss:hazardPaint';
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 带螺旋槽的锥形钻头。轴向 +Z，底座在 z = 0，钻尖在 z = length。
 * 三条螺旋刃 + 十二条细排屑槽，刃的螺距沿轴向收紧，看起来像被拉长的麻花钻。
 * UV 是柱面展开（u 绕一圈 6 格，v 沿轴 3.5 格），给 channel 0 的金属细节贴图用。
 *
 * @param {number} radiusBase 底座半径
 * @param {number} length 长度
 */
/**
 * 钻头：带螺旋刃的锥体。
 *
 * 轮廓上是一根一路收尖的锥；表面有 4 条螺旋刃（刃脊凸起、刃间是凹槽）。
 * 几何体带一份顶点色：刃亮、槽暗 —— 螺旋纹路靠它在任何光照下都读得出来，
 * 冲撞前摇发红时发光层也只点亮刃脊（见 buildBossModel 的 drillGlow）。
 *
 * @param {number} radiusBase 根部半径（米）
 * @param {number} length 长度（米）
 */
function makeDrillGeometry(radiusBase, length) {
  const radial = 96;
  const rings = 72;
  const BLADES = 4;
  /** 沿长度方向螺旋几圈 */
  const TURNS = 2.6;
  const positions = [];
  const uvs = [];
  const colors = [];
  const indices = [];
  for (let j = 0; j <= rings; j++) {
    const t = j / rings;
    const z = t * length;
    // 轮廓：根部略收（卡箍咬合处），之后一路收尖 —— 侧面看是一根真正的锥
    const profile = Math.pow(1 - t, 1.02) * (0.95 + 0.05 * Math.cos(t * Math.PI));
    for (let i = 0; i <= radial; i++) {
      const a = (i / radial) * Math.PI * 2;
      const wave = Math.sin(BLADES * a - t * TURNS * Math.PI * 2);
      // 刃脊做尖：把正弦的波峰抬起来、波谷压平，刃与槽的边界更硬
      const blade = wave > 0 ? Math.pow(wave, 0.7) : -Math.pow(-wave, 1.4);
      const r = radiusBase * profile * (1 + 0.2 * blade) + 0.012;
      positions.push(Math.cos(a) * r, Math.sin(a) * r, z);
      uvs.push((i / radial) * 8, t * 4);
      // 顶点色：刃亮（1）、槽暗（0.28）
      const shade = blade > 0 ? 0.55 + 0.45 * blade : 0.55 + 0.27 * blade;
      colors.push(shade, shade, shade);
    }
  }
  const row = radial + 1;
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < radial; i++) {
      const a = j * row + i;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  // 接缝处（i = 0 与 i = radial 是同一圈上的同一个点）法线取平均，避免一道亮线
  const nor = g.attributes.normal;
  for (let j = 0; j <= rings; j++) {
    const a = j * row;
    const b = a + radial;
    _n.fromBufferAttribute(nor, a).add(_v.fromBufferAttribute(nor, b)).normalize();
    nor.setXYZ(a, _n.x, _n.y, _n.z);
    nor.setXYZ(b, _n.x, _n.y, _n.z);
  }
  g.computeBoundingSphere();
  return g;
}

// ───────────────────────── 材质 ─────────────────────────

/**
 * 一份带 PBR 细节贴图的金属 / 漆面材质。
 * @param {object} assets 素材加载结果
 * @param {object} materials 材质库
 * @param {object} o
 * @param {string} o.set TEXTURE_SETS 的键
 * @param {number} o.color 底色
 * @param {THREE.Texture} [o.map] 额外的颜色贴图（channel 1）
 * @param {boolean} [o.channel0] 细节贴图走 channel 0（自带 UV 的几何体，比如钻头）
 */
function detailMaterial(assets, materials, { set, color, map = null, channel0 = false, roughness = 1, metalness = 1, emissive = 0x000000, emissiveIntensity = 1 }) {
  const maps = (assets.textures && assets.textures[set]) || {};
  const channel = channel0 ? 0 : 1;
  const params = {
    color,
    roughness,
    metalness,
    emissive,
    emissiveIntensity,
    normalMap: materials.channelTexture(maps.normalMap, channel),
    roughnessMap: materials.channelTexture(maps.roughnessMap, channel),
  };
  const metalMap = materials.channelTexture(maps.metalnessMap, channel);
  if (metalMap) params.metalnessMap = metalMap;
  if (map) {
    map.channel = channel;
    params.map = map;
  }
  return new THREE.MeshStandardMaterial(params);
}

/** 记下材质的原始自发光，之后「受击闪白」在它上面叠加 */
function flashable(material) {
  material.userData.baseEmissive = material.emissive.clone();
  material.userData.baseIntensity = material.emissiveIntensity;
  return material;
}

/** 叠加闪白：v = 0 恢复原样，v = 1 全白（亮度 > 1，会进泛光） */
function applyFlash(material, v) {
  const base = material.userData.baseEmissive;
  if (!base) return;
  if (v <= 0) {
    material.emissive.copy(base);
    material.emissiveIntensity = material.userData.baseIntensity;
    return;
  }
  material.emissive.copy(base).multiplyScalar(material.userData.baseIntensity).addScalar(v * 2.4);
  material.emissiveIntensity = 1;
}

// ───────────────────────── 拼装 ─────────────────────────

/**
 * @param {object} options
 * @param {object} options.assets 素材加载结果（assets.boss / assets.models / assets.textures）
 * @param {object} options.materials 材质库
 * @returns {object} 模型句柄（见文件末尾的返回对象）
 */
export function buildBossModel({ assets, materials }) {
  const ownMaterials = [];
  const ownGeometries = [];
  const ownTextures = [];
  const hazardTex = makeHazardTexture();
  ownTextures.push(hazardTex);

  const track = (material) => {
    ownMaterials.push(material);
    return material;
  };
  const trackGeo = (geometry) => {
    ownGeometries.push(geometry);
    return geometry;
  };

  const root = new THREE.Group();
  root.name = 'boss';
  const body = new THREE.Group();
  body.name = 'boss:body';
  body.rotation.y = Math.PI; // 逻辑层朝向是 -Z：里面按 +Z 朝前建，这里整体转 180°
  root.add(body);
  root.updateMatrixWorld(true);

  /** 受击闪白用的材质分组：core / drill / body */
  const flash = { core: [], drill: [], body: [] };
  const reg = (group, material) => {
    flashable(material);
    flash[group].push(material);
    return material;
  };

  // ── 共享材质 ──
  const steel = track(reg('body', detailMaterial(assets, materials, { set: 'brushedMetal', color: 0x6d7480 })));
  const darkSteel = track(reg('body', detailMaterial(assets, materials, { set: 'brushedMetal', color: 0x3a3f48 })));
  const gunmetal = track(reg('body', detailMaterial(assets, materials, { set: 'wallPanels', color: 0x30343b })));
  const hazard = track(reg('body', detailMaterial(assets, materials, { set: 'paintedMetal', color: 0xffffff, map: hazardTex })));
  const wornYellow = track(reg('body', detailMaterial(assets, materials, { set: 'paintedMetal', color: 0xd9a514 })));

  /** 一个盒子：按真实尺寸展开 uv1，挂上给定材质 */
  const addBox = (parent, w, h, d, x, y, z, material, { tile = 1.2, castShadow = true } = {}) => {
    const g = trackGeo(new THREE.BoxGeometry(w, h, d));
    g.translate(x, y, z);
    addDetailUV1(g, null, tile);
    const mesh = new THREE.Mesh(g, material);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  // ═════════ 底盘 + 履带（Tank 模型）═════════
  const chassis = new THREE.Group();
  chassis.name = 'boss:chassis';
  // 模型的炮管朝 -X：绕 Y 转 90° 后 -X → +Z（前方）。非等比缩放成宽矮的履带底盘：
  // 长 14.4 → 5.8（z 从 -3.2 到 2.5），宽 9.9 → 6.4，高 4.4 → 2.6。
  chassis.rotation.y = Math.PI / 2;
  chassis.scale.set(0.4, 0.59, 0.65);
  chassis.position.set(0, 0, -0.3);
  body.add(chassis);
  chassis.updateMatrix();

  const tankSrc = assets.boss && assets.boss.chassis;
  let trackMixer = null;
  let trackAction = null;
  if (tankSrc && tankSrc.scene) {
    const tank = cloneSkinned(tankSrc.scene);
    tank.name = 'boss:chassisModel';
    tank.updateMatrixWorld(true); // 骨骼矩阵还在模型空间里（还没挂到底盘组下面）
    const tankMats = new Map();
    const pickTank = (source) => {
      const name = (source && source.name) || '';
      if (tankMats.has(name)) return tankMats.get(name);
      let m;
      if (name === 'Main_Light') m = track(reg('body', new THREE.MeshStandardMaterial({ color: 0x120805, emissive: 0xff5a1c, emissiveIntensity: 2.6, roughness: 0.5, metalness: 0 })));
      else if (name === 'Main_Details') m = wornYellow;
      else if (name === 'Main_Dark') m = darkSteel;
      else if (name === 'Wheels') m = gunmetal;
      else m = steel;
      tankMats.set(name, m);
      return m;
    };
    tank.traverse((o) => {
      if (o.name === 'Tank_Gun' || o.name === 'Tank_Turret') {
        o.visible = false; // 炮塔与长炮管不用：Boss 的炮是自己拼的两门炮管
        return;
      }
      if (!o.isMesh) return;
      o.material = pickTank(o.material);
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
      // 履带是骨骼动画驱动的，细节贴图对它们没意义（会跟着履带板一起滑动），只给车体补
      if (o.name !== 'TrackMesh.R' && o.name !== 'TrackMesh.L') {
        if (!o.geometry.attributes.uv1) {
          if (o.isSkinnedMesh) addDetailUV1Skinned(o, chassis.matrix, 1.5);
          else addDetailUV1(o.geometry, chassis.matrix, 1.5);
        }
      }
    });
    chassis.add(tank);
    tank.updateMatrixWorld(true);
    const clip = tankSrc.animations.find((a) => /Forward/i.test(a.name));
    if (clip) {
      trackMixer = new THREE.AnimationMixer(tank);
      trackAction = trackMixer.clipAction(clip);
      trackAction.play();
      trackAction.timeScale = 0;
    }
  } else {
    // 素材缺失时的降级：一只暗钢盒子，绝不假装成模型
    addBox(chassis, 14, 4, 9, 0, 2.2, 0, darkSteel);
  }

  // ═════════ 躯干 + 肩甲（Mech 模型）═════════
  const torso = new THREE.Group();
  torso.name = 'boss:torso';
  // 躯干模型 x ±1.35 / y 0.87–2.46 / z -0.75–0.54：放大后宽 3.5、高 2.7、深 3.1，
  // 底面压在底盘顶板上（y 2.3），正面到 z = 2.4（胸口装甲板与外露核心就挂在这一面）。
  torso.position.set(0, 0.82, 1.1);
  torso.scale.set(1.3, 1.7, 2.4);
  body.add(torso);
  torso.updateMatrix();
  const mechSrc = assets.boss && assets.boss.mech;
  if (mechSrc && mechSrc.scene) {
    mechSrc.scene.updateMatrixWorld(true);
    let torsoGeo = null;
    let torsoSource = null;
    mechSrc.scene.traverse((o) => {
      if (!o.isSkinnedMesh || torsoGeo) return;
      torsoGeo = bakeSkinned(o, (bone) => bone === 'Torso' || bone === 'Chest' || bone === 'Body');
      torsoSource = o.material;
    });
    if (torsoGeo) {
      trackGeo(torsoGeo);
      torsoGeo.applyMatrix4(torso.matrix);
      addDetailUV1(torsoGeo, null, 1.4);
      const material = track(reg('body', materials.adopt(torsoSource, { color: 0xd8d0bd, metalness: 1, roughness: 1 }, 'paintedMetal', 1).clone()));
      const mesh = new THREE.Mesh(torsoGeo, material);
      mesh.name = 'boss:torsoMesh';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      body.add(mesh);
    }
  } else {
    addBox(torso, 2.4, 1.5, 1.2, 0, 1.6, -0.1, steel);
  }

  // ═════════ 两侧炮管（Turret Cannon 模型 ×2）═════════
  const cannonSrc = assets.boss && assets.boss.cannon;
  const cannons = [];
  for (const side of [-1, 1]) {
    const group = new THREE.Group();
    group.name = side < 0 ? 'boss:cannonL' : 'boss:cannonR';
    // 炮口高度 / 侧向 / 前向都对着 CONFIG.boss.bolt：炮管中心在模型 y ≈ 0.45、炮口在 z ≈ 0.53
    const scale = 1.3;
    group.position.set(side * B.bolt.muzzleSide, B.bolt.muzzleHeight - 0.45 * scale, B.bolt.muzzleForward - 0.53 * scale);
    group.scale.setScalar(scale);
    body.add(group);
    let top = null;
    if (cannonSrc && cannonSrc.scene) {
      const model = cannonSrc.scene.clone(true);
      group.add(model);
      group.updateMatrixWorld(true);
      model.traverse((o) => {
        if (!o.isMesh) return;
        if (!o.geometry.attributes.uv1) addDetailUV1(o.geometry, o.matrixWorld, 1.5);
        const name = (o.material && o.material.name) || '';
        o.material = name === 'Orange' ? wornYellow : name === 'Black' ? gunmetal : name === 'Grey' ? darkSteel : steel;
        o.castShadow = true;
        o.receiveShadow = true;
        if (o.name === 'Turret_Cannon_Top') top = o;
      });
    } else {
      addBox(group, 1.0, 0.5, 1.0, 0, 0.3, 0, darkSteel);
    }
    // 炮口发光环：前摇时充能发亮，开火瞬间闪一下
    const muzzleMat = track(new THREE.MeshStandardMaterial({ color: 0x140a06, emissive: 0xff7a2a, emissiveIntensity: 0.6, roughness: 0.4, metalness: 0 }));
    const muzzle = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.16, 0.05, 8, 20)), muzzleMat);
    muzzle.position.set(0, 0.45, 0.56);
    group.add(muzzle);
    // 炮座：垫在底盘顶板上
    addBox(body, 1.5, 0.34, 1.5, side * B.bolt.muzzleSide, 2.72, group.position.z, darkSteel);
    cannons.push({ group, top, muzzle, muzzleMat, recoil: 0, recoilVel: 0, muzzleGlow: 0, charge: 0, topZ: top ? top.position.z : 0 });
  }

  // ═════════ 钻头（代码生成）═════════
  const drill = new THREE.Group();
  drill.name = 'boss:drill';
  drill.position.set(0, B.drill.up, B.drill.forwardBase);
  body.add(drill);
  const drillSpin = new THREE.Group();
  drillSpin.name = 'boss:drillSpin';
  drill.add(drillSpin);
  const drillMat = track(reg('drill', detailMaterial(assets, materials, { set: 'brushedMetal', color: 0x8a909c, channel0: true })));
  drillMat.vertexColors = true;
  const drillGeo = trackGeo(makeDrillGeometry(1.3, B.drill.forwardTip - B.drill.forwardBase));
  const drillMesh = new THREE.Mesh(drillGeo, drillMat);
  drillMesh.castShadow = true;
  drillMesh.receiveShadow = true;
  drillSpin.add(drillMesh);
  // 发红层：同一份几何体再画一遍，加色混合、只点亮刃脊（顶点色里槽是暗的）。
  // 这样冲撞前摇时钻头是「四道烧红的螺旋刃」，而不是整只变成一团橙红色的球。
  const drillGlowMat = track(new THREE.MeshBasicMaterial({
    color: 0xff4a12,
    vertexColors: true,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    opacity: 0,
  }));
  const drillGlow = new THREE.Mesh(drillGeo, drillGlowMat);
  drillGlow.scale.setScalar(1.012);
  drillGlow.visible = false;
  drillSpin.add(drillGlow);
  // 钻头卡箍：不跟着转的一圈黄黑警示漆 + 一圈暗钢
  const collar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.5, 1.62, 0.5, 40, 1, true)), hazard);
  collar.rotation.x = Math.PI / 2;
  collar.position.z = 0.02;
  collar.castShadow = true;
  drill.add(collar);
  addDetailUV1(collar.geometry, _m.makeRotationX(Math.PI / 2).setPosition(0, B.drill.up, B.drill.forwardBase + 0.02), 1.2);
  const collarBack = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.62, 1.62, 0.14, 40, 1, false)), darkSteel);
  collarBack.rotation.x = Math.PI / 2;
  collarBack.position.z = -0.3;
  drill.add(collarBack);
  addDetailUV1(collarBack.geometry, _m.makeRotationX(Math.PI / 2).setPosition(0, B.drill.up, B.drill.forwardBase - 0.3), 1.5);

  // ═════════ 背部散热核心（代码生成）═════════
  const backCore = new THREE.Group();
  backCore.name = 'boss:backCore';
  backCore.position.set(0, B.backCore.up, B.backCore.forward);
  body.add(backCore);
  const housingGeo = trackGeo(new THREE.CylinderGeometry(1.25, 1.38, 1.15, 32, 1, true));
  housingGeo.rotateX(Math.PI / 2);
  housingGeo.translate(0, 0, 0.5);
  addDetailUV1(housingGeo, _m.makeTranslation(0, B.backCore.up, B.backCore.forward), 1.5);
  const housing = new THREE.Mesh(housingGeo, steel);
  housing.material = steel;
  housing.castShadow = true;
  backCore.add(housing);
  const housingInnerGeo = trackGeo(new THREE.CylinderGeometry(1.2, 1.2, 1.1, 32, 1, true));
  housingInnerGeo.rotateX(Math.PI / 2);
  housingInnerGeo.translate(0, 0, 0.5);
  const housingInner = new THREE.Mesh(housingInnerGeo, track(new THREE.MeshStandardMaterial({ color: 0x1a1512, roughness: 0.9, metalness: 0.2, side: THREE.BackSide })));
  backCore.add(housingInner);
  const rimGeo = trackGeo(new THREE.TorusGeometry(1.3, 0.17, 10, 36));
  addDetailUV1(rimGeo, _m.makeTranslation(0, B.backCore.up, B.backCore.forward), 1.2);
  const rim = new THREE.Mesh(rimGeo, hazard);
  rim.position.z = -0.08;
  rim.castShadow = true;
  backCore.add(rim);
  // 散热鳍片：围着外壳一圈
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    const finGeo = trackGeo(new THREE.BoxGeometry(0.09, 0.5, 1.0));
    finGeo.translate(0, 1.55, 0.5);
    addDetailUV1(finGeo, _m.makeRotationZ(a).setPosition(0, B.backCore.up, B.backCore.forward), 1.5);
    const fin = new THREE.Mesh(finGeo, darkSteel);
    fin.rotation.z = a;
    fin.castShadow = false; // 12 片小鳍片：投影看不出来，省掉阴影 pass 的绘制调用
    backCore.add(fin);
  }
  // 发光核心：呼吸式发光，冒热气
  const backCoreMat = track(reg('core', new THREE.MeshStandardMaterial({ color: 0x1a0d06, emissive: 0xff6a1e, emissiveIntensity: 2.4, roughness: 0.35, metalness: 0 })));
  const backCoreMesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.98, 32, 20)), backCoreMat);
  backCoreMesh.position.z = 0.28;
  backCore.add(backCoreMesh);
  // 核心座：把核心接到底盘顶板上
  addBox(body, 1.9, 1.0, 1.5, 0, B.backCore.up - 0.95, B.backCore.forward + 0.6, darkSteel);

  // ═════════ 胸口装甲板 + 外露核心（代码生成）═════════
  const chest = new THREE.Group();
  chest.name = 'boss:chest';
  chest.position.set(0, B.chestCore.up, B.chestCore.forward);
  body.add(chest);
  const plateMat = track(reg('body', detailMaterial(assets, materials, { set: 'paintedMetal', color: 0xffffff, map: hazardTex })));
  const chestPlates = [];
  const plateW = 1.3;
  const plateH = 0.95;
  for (const sy of [-1, 1]) {
    for (const sx of [-1, 1]) {
      const g = trackGeo(new THREE.BoxGeometry(plateW, plateH, 0.18));
      addDetailUV1(g, null, 1.1);
      const plate = new THREE.Mesh(g, plateMat);
      // 初始位置：四块板拼成一面胸甲，微微外倾
      plate.userData.home = new THREE.Vector3(sx * plateW * 0.51, sy * plateH * 0.51, 0.06);
      plate.position.copy(plate.userData.home);
      plate.rotation.set(sy * -0.05, sx * 0.1, 0);
      plate.castShadow = true;
      chest.add(plate);
      chestPlates.push(plate);
    }
  }
  // 胸甲后面的核心：第三阶段装甲炸飞后才露出来
  const chestCoreMat = track(reg('core', new THREE.MeshStandardMaterial({ color: 0x1a0d06, emissive: 0xff8a3a, emissiveIntensity: 2.4, roughness: 0.3, metalness: 0 })));
  const chestCore = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.9, 32, 20)), chestCoreMat);
  chestCore.position.set(0, 0, -0.3);
  chestCore.visible = false;
  chest.add(chestCore);
  const cavityGeo = trackGeo(new THREE.TorusGeometry(1.02, 0.13, 10, 32));
  addDetailUV1(cavityGeo, _m.makeTranslation(0, B.chestCore.up, B.chestCore.forward - 0.2), 1.5);
  const cavity = new THREE.Mesh(cavityGeo, darkSteel);
  cavity.position.set(0, 0, -0.22);
  chest.add(cavity);

  // ═════════ 传感器头 + 警示灯（代码生成）═════════
  const head = new THREE.Group();
  head.name = 'boss:head';
  head.position.set(0, 5.27, 0.9);
  body.add(head);
  addBox(head, 1.5, 0.55, 1.3, 0, 0, 0, steel);
  addBox(head, 1.7, 0.12, 1.5, 0, -0.3, 0, hazard);
  const eyeMat = track(new THREE.MeshStandardMaterial({ color: 0x140806, emissive: 0xff3a1a, emissiveIntensity: 2.4, roughness: 0.4, metalness: 0 }));
  addBox(head, 1.1, 0.14, 0.06, 0, 0.04, 0.66, eyeMat, { castShadow: false });
  for (const sx of [-1, 1]) {
    const antenna = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.035, 0.05, 0.62, 8)), darkSteel);
    antenna.position.set(sx * 0.55, 0.58, -0.4);
    head.add(antenna);
  }
  const warnLights = [];
  const warnDefs = [
    { x: -1.95, y: 4.55, z: 1.2, color: 0xffb020, phase: 0 },
    { x: 1.95, y: 4.55, z: 1.2, color: 0xffb020, phase: 0.5 },
    { x: -2.2, y: 2.75, z: -2.9, color: 0xff3020, phase: 0.25 },
    { x: 2.2, y: 2.75, z: -2.9, color: 0xff3020, phase: 0.75 },
    { x: -1.55, y: 2.75, z: 2.3, color: 0xffb020, phase: 0.6 },
    { x: 1.55, y: 2.75, z: 2.3, color: 0xffb020, phase: 0.1 },
  ];
  for (const def of warnDefs) {
    const mat = track(new THREE.MeshStandardMaterial({ color: 0x120a06, emissive: def.color, emissiveIntensity: 0.4, roughness: 0.4, metalness: 0 }));
    const mesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.15, 14, 10)), mat);
    mesh.position.set(def.x, def.y, def.z);
    body.add(mesh);
    warnLights.push({ mesh, mat, phase: def.phase });
  }

  // ═════════ 管线 / 排气管 / 护栏（场景模型）═════════
  const propPart = (key, { x, y, z, sx = 1, sy = 1, sz = 1, ry = 0, material = null }) => {
    const src = assets.models && assets.models[key];
    if (!src || !src.scene) return null;
    const model = src.scene.clone(true);
    const holder = new THREE.Group();
    holder.position.set(x, y, z);
    holder.rotation.y = ry;
    holder.scale.set(sx, sy, sz);
    holder.add(model);
    body.add(holder);
    holder.updateMatrixWorld(true);
    model.traverse((o) => {
      if (!o.isMesh) return;
      if (!o.geometry.attributes.uv1) addDetailUV1(o.geometry, o.matrixWorld, 1.5);
      const name = (o.material && o.material.name) || '';
      o.material = material || (name === 'Accent' || name === 'Orange' || name === 'Green' ? wornYellow : name === 'Black' ? gunmetal : steel);
      // 管线 / 排气管 / 护栏 / 通风口都是贴身的小零件：投影看不出来，不进阴影 pass
      o.castShadow = false;
      o.receiveShadow = true;
    });
    return holder;
  };
  const exhausts = [];
  for (const side of [-1, 1]) {
    // 排气管：模型原点在 (2.0, 0, 1.5)，先挪回中心再摆
    const stack = propPart('chimney', { x: side * 2.05, y: 2.55, z: -2.35, sx: 1.5, sy: 1.5, sz: 1.5, material: darkSteel });
    if (stack) {
      stack.children[0].position.set(-2.0, 0, -1.5);
      exhausts.push(new THREE.Vector3(side * 2.05, 2.55 + 3.0, -2.35));
    }
    propPart('pipesA', { x: side * 2.75, y: 2.58, z: -1.95, sx: 1, sy: 1, sz: 0.5 });
    propPart('pipe', { x: side * 1.35, y: 2.55, z: -1.45, sx: 0.7, sy: 0.7, sz: 0.7 });
    propPart('metalSupport', { x: side * 3.22, y: 2.5, z: -0.35, sx: 1, sy: 1, sz: 0.9, material: gunmetal });
    propPart('vent', { x: side * 1.7, y: 1.15, z: 2.53, sx: 2.2, sy: 2.2, sz: 2.2, material: gunmetal });
  }

  // ═════════ 黄黑警示漆条（代码生成）═════════
  addBox(body, 5.6, 0.46, 0.08, 0, 0.52, 2.56, hazard, { tile: 1.1, castShadow: false });
  addBox(body, 5.6, 0.46, 0.08, 0, 0.9, -3.26, hazard, { tile: 1.1, castShadow: false });
  for (const side of [-1, 1]) {
    addBox(body, 0.08, 0.4, 5.2, side * 3.27, 1.95, -0.4, hazard, { tile: 1.1, castShadow: false });
  }

  // ── 动画接口 ──
  let drillHeat = 0;

  /**
   * 每帧推进模型自身的动画（不读逻辑状态，状态由调用方喂进来）。
   * @param {number} dt 表现层帧时间（已乘慢动作倍率）
   * @param {object} o
   * @param {number} o.drillSpin 钻头角速度（弧度/秒）
   * @param {number} o.drillHeat 钻头发红程度 0..1
   * @param {number} o.trackSpeed 履带滚动速度（米/秒，带符号）
   * @param {number} o.corePulse 核心呼吸 0..1
   * @param {number} o.warn 警示灯闪烁相位（秒）
   * @param {number} o.flashCore @param {number} o.flashDrill @param {number} o.flashBody 受击闪白 0..1
   */
  function update(dt, o) {
    drillSpin.rotation.z += o.drillSpin * dt;
    drillHeat = o.drillHeat;
    // 钻头发红：只点亮螺旋刃脊，强度 > 1 会进泛光
    drillGlow.visible = drillHeat > 0.02;
    drillGlowMat.opacity = drillHeat * drillHeat * 2.6;
    if (trackMixer && trackAction) {
      // 模型里履带板沿一圈移动 14.8 米（模型单位）用 0.79 秒，换算到缩放后的米数
      trackAction.timeScale = (o.trackSpeed / (14.8 * 0.4)) * 0.79;
      trackMixer.update(dt);
    }
    // 核心呼吸：亮度在 1.9–2.9 之间起伏（再高就会糊成一团白光，看不出球体）
    backCoreMat.userData.baseIntensity = 1.9 + o.corePulse * 1.0;
    chestCoreMat.userData.baseIntensity = 2.0 + o.corePulse * 0.9;
    // 警示灯：各自相位，方波闪烁（亮的时候明显高于 1）
    for (const light of warnLights) {
      const on = (o.warn * 1.6 + light.phase) % 1 < 0.42;
      light.mat.emissiveIntensity = on ? 3.4 : 0.35;
    }
    eyeMat.emissiveIntensity = 2.0 + o.corePulse * 1.2;
    applyFlash(backCoreMat, o.flashCore);
    applyFlash(chestCoreMat, o.flashCore);
    applyFlash(drillMat, o.flashDrill);
    for (const m of flash.body) applyFlash(m, o.flashBody);
    // 炮管后坐：弹簧回位
    for (const c of cannons) {
      const k = 220;
      const c2 = 26;
      c.recoilVel += (-k * c.recoil - c2 * c.recoilVel) * dt;
      c.recoil += c.recoilVel * dt;
      if (c.top) c.top.position.z = c.topZ - Math.max(0, c.recoil);
      c.muzzleMat.emissiveIntensity = 0.6 + Math.min(1.5, (c.charge || 0) + c.muzzleGlow) * 5;
      c.muzzleGlow = Math.max(0, c.muzzleGlow - dt * 4);
    }
  }

  /** 开火一发：炮管后坐 + 炮口闪光 */
  function fireCannon(index, strength = 1) {
    const c = cannons[index];
    if (!c) return;
    c.recoilVel += 3.4 * strength;
    c.muzzleGlow = 1;
  }

  /** 炮口世界坐标（给弹幕的炮口闪光用） */
  function muzzleWorld(index, target) {
    const c = cannons[index];
    if (!c) return target.set(0, 0, 0);
    return c.muzzle.getWorldPosition(target);
  }

  function dispose() {
    for (const m of ownMaterials) m.dispose();
    for (const g of ownGeometries) g.dispose();
    for (const t of ownTextures) t.dispose();
    if (trackMixer) trackMixer.stopAllAction();
    ownMaterials.length = 0;
    ownGeometries.length = 0;
    ownTextures.length = 0;
  }

  return {
    root,
    body,
    drill: drillSpin,
    cannons,
    backCore,
    backCoreMesh,
    chestCore,
    chestPlates,
    warnLights,
    exhausts,
    eyeMat,
    /** 部位 → 材质分组（受击闪白 / 调试用） */
    flash,
    update,
    fireCannon,
    muzzleWorld,
    /** 钻头当前的发红程度（特效按它决定要不要加火星） */
    get drillHeat() {
      return drillHeat;
    },
    dispose,
  };
}
