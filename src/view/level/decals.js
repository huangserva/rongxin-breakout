/**
 * 贴花：引导线、警示斑马线、区域编号、掩体喷字。
 *
 * 全部用 Canvas 画进同一张图集，再用一个材质、一个网格画出来（一次绘制调用）。
 * 贴花本身是「喷在地面 / 箱体上的漆」，底材仍然是 PBR 贴图：
 *   - 贴花材质是 MeshStandardMaterial，参与光照与阴影；
 *   - 用 alphaTest 镂空（不透明混合，没有排序问题），边缘是硬边，像喷漆；
 *   - 画的时候随机挖掉一些小块，让漆面有磨损感（固定种子，每次结果一样）。
 */

import * as THREE from 'three';

const FONT_STACK =
  '"DIN Alternate", "Arial Narrow", "Helvetica Neue", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

/** 固定种子的随机数（贴花每次生成都一样） */
export function makeRand(seed) {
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
 * 建一张贴花图集。
 *
 * @param {object} options
 * @param {number} options.width 画布宽（像素）
 * @param {number} options.height 画布高（像素）
 * @param {number} [options.anisotropy]
 * @param {Array<{key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void}>} options.specs
 */
export function createDecalAtlas({ width, height, anisotropy = 8, specs }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);

  // 简单的货架式排布
  const pad = 4;
  let x = pad;
  let y = pad;
  let rowHeight = 0;
  /** @type {Map<string, {u0:number,v0:number,u1:number,v1:number,aspect:number}>} */
  const rects = new Map();

  for (const spec of specs) {
    if (x + spec.w + pad > width) {
      x = pad;
      y += rowHeight + pad;
      rowHeight = 0;
    }
    if (y + spec.h + pad > height) {
      console.warn('[decals] 图集放不下：', spec.key);
      continue;
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.rect(0, 0, spec.w, spec.h);
    ctx.clip();
    spec.draw(ctx, spec.w, spec.h);
    ctx.restore();
    rects.set(spec.key, {
      u0: x / width,
      u1: (x + spec.w) / width,
      // Canvas 的 y 向下，贴图 v 向上
      v0: 1 - (y + spec.h) / height,
      v1: 1 - y / height,
      aspect: spec.w / spec.h,
    });
    x += spec.w + pad;
    rowHeight = Math.max(rowHeight, spec.h);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.name = 'decalAtlas';

  const material = new THREE.MeshStandardMaterial({
    name: 'decal',
    map: texture,
    transparent: false,
    alphaTest: 0.35,
    roughness: 0.82,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  return { texture, material, rects, canvas };
}

/** 在画好的贴花上随机挖掉一些小块（磨损） */
function wear(ctx, w, h, rand, amount = 1) {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  const count = Math.round((w * h) / 900 * amount);
  for (let i = 0; i < count; i++) {
    const px = rand() * w;
    const py = rand() * h;
    const r = 0.6 + rand() * 2.4;
    ctx.globalAlpha = 0.5 + rand() * 0.5;
    ctx.beginPath();
    ctx.ellipse(px, py, r, r * (0.4 + rand() * 0.9), rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  // 几道刮痕
  for (let i = 0; i < Math.round(count / 40); i++) {
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1 + rand() * 1.5;
    ctx.beginPath();
    const px = rand() * w;
    const py = rand() * h;
    ctx.moveTo(px, py);
    ctx.lineTo(px + (rand() * 2 - 1) * w * 0.15, py + (rand() * 2 - 1) * h * 0.15);
    ctx.stroke();
  }
  ctx.restore();
}

/** 黄色引导线 */
export function drawGuideLine(ctx, w, h, rand, color = '#d6a21c') {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  // 两侧略暗，像被踩过
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, 'rgba(0,0,0,0.28)');
  g.addColorStop(0.5, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  wear(ctx, w, h, rand, 1.4);
}

/** 警示斑马线：只画黄色斜条，底色露出地面 */
export function drawZebra(ctx, w, h, rand, color = '#d6a21c') {
  ctx.fillStyle = color;
  const stripe = h * 0.55;
  for (let x = -h; x < w + h; x += stripe * 2) {
    ctx.beginPath();
    ctx.moveTo(x, h);
    ctx.lineTo(x + stripe, h);
    ctx.lineTo(x + stripe + h, 0);
    ctx.lineTo(x + h, 0);
    ctx.closePath();
    ctx.fill();
  }
  // 上下各留一条边
  ctx.clearRect(0, 0, w, h * 0.08);
  ctx.clearRect(0, h * 0.92, w, h * 0.08);
  wear(ctx, w, h, rand, 1.2);
}

/** 喷字（区域编号 / 掩体编号） */
export function drawLabel(ctx, w, h, rand, text, color = '#7f8894') {
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let size = h * 0.72;
  ctx.font = `700 ${size}px ${FONT_STACK}`;
  // 太宽就缩小字号
  const measured = ctx.measureText(text).width;
  if (measured > w * 0.92) {
    size *= (w * 0.92) / measured;
    ctx.font = `700 ${size}px ${FONT_STACK}`;
  }
  ctx.fillText(text, w / 2, h * 0.54);
  // 模板字的「断口」：竖向挖几条细缝
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  const gap = Math.max(2, size * 0.045);
  for (let i = 1; i < 5; i++) {
    ctx.fillRect((w * i) / 5 - gap / 2, 0, gap, h);
  }
  ctx.restore();
  wear(ctx, w, h, rand, 1.6);
}

/**
 * 水平贴花四边形（朝上），UV 取图集里的矩形。
 * @param {{u0:number,v0:number,u1:number,v1:number}} rect
 */
export function floorDecalGeometry(rect, cx, cz, w, d, y, rotY = 0) {
  const hw = w / 2;
  const hd = d / 2;
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  // 局部四角（-x,-z 为左下，朝上时 v 沿 -z 方向增大）
  const corners = [
    [-hw, hd],
    [hw, hd],
    [hw, -hd],
    [-hw, -hd],
  ];
  const uvs = [
    [rect.u0, rect.v0],
    [rect.u1, rect.v0],
    [rect.u1, rect.v1],
    [rect.u0, rect.v1],
  ];
  const pos = [];
  const uv = [];
  const nor = [];
  for (const i of [0, 1, 2, 0, 2, 3]) {
    const [lx, lz] = corners[i];
    pos.push(cx + lx * cos + lz * sin, y, cz - lx * sin + lz * cos);
    uv.push(uvs[i][0], uvs[i][1]);
    nor.push(0, 1, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/**
 * 竖直贴花四边形（贴在掩体侧面）。
 * @param {{u0:number,v0:number,u1:number,v1:number}} rect
 * @param {'px'|'nx'|'pz'|'nz'} face 朝外方向
 * @param {number} offset 离箱体表面多远
 */
export function wallDecalGeometry(rect, box, face, w, h, cy, offset = 0.03) {
  const pos = [];
  const uv = [];
  const nor = [];
  const uvs = [
    [rect.u0, rect.v0],
    [rect.u1, rect.v0],
    [rect.u1, rect.v1],
    [rect.u0, rect.v1],
  ];
  let corners;
  let n;
  if (face === 'pz') {
    n = [0, 0, 1];
    const z = box.max.z + offset;
    corners = [
      [box.min.x + (box.max.x - box.min.x) / 2 - w / 2, cy - h / 2, z],
      [box.min.x + (box.max.x - box.min.x) / 2 + w / 2, cy - h / 2, z],
      [box.min.x + (box.max.x - box.min.x) / 2 + w / 2, cy + h / 2, z],
      [box.min.x + (box.max.x - box.min.x) / 2 - w / 2, cy + h / 2, z],
    ];
  } else if (face === 'nz') {
    n = [0, 0, -1];
    const z = box.min.z - offset;
    corners = [
      [(box.min.x + box.max.x) / 2 + w / 2, cy - h / 2, z],
      [(box.min.x + box.max.x) / 2 - w / 2, cy - h / 2, z],
      [(box.min.x + box.max.x) / 2 - w / 2, cy + h / 2, z],
      [(box.min.x + box.max.x) / 2 + w / 2, cy + h / 2, z],
    ];
  } else if (face === 'px') {
    n = [1, 0, 0];
    const x = box.max.x + offset;
    corners = [
      [x, cy - h / 2, (box.min.z + box.max.z) / 2 + w / 2],
      [x, cy - h / 2, (box.min.z + box.max.z) / 2 - w / 2],
      [x, cy + h / 2, (box.min.z + box.max.z) / 2 - w / 2],
      [x, cy + h / 2, (box.min.z + box.max.z) / 2 + w / 2],
    ];
  } else {
    n = [-1, 0, 0];
    const x = box.min.x - offset;
    corners = [
      [x, cy - h / 2, (box.min.z + box.max.z) / 2 - w / 2],
      [x, cy - h / 2, (box.min.z + box.max.z) / 2 + w / 2],
      [x, cy + h / 2, (box.min.z + box.max.z) / 2 + w / 2],
      [x, cy + h / 2, (box.min.z + box.max.z) / 2 - w / 2],
    ];
  }
  for (const i of [0, 1, 2, 0, 2, 3]) {
    pos.push(...corners[i]);
    uv.push(uvs[i][0], uvs[i][1]);
    nor.push(...n);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}
