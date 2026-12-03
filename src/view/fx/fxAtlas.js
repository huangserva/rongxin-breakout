/**
 * 特效图集：把 Kenney Particle Pack 的十几张特效贴图拼进同一张 2048² 的画布。
 *
 * 为什么拼图集：所有粒子特效（火光、火星、火花、弹道、烟、光斑）共用同一套实例化四边形，
 * 贴图不同就意味着多一个绘制调用。拼成一张图之后，全部加色粒子只占 1 次绘制调用，
 * 全部半透明粒子（烟、尘）再占 1 次，弹痕贴花 1 次。
 *
 * 格子顺序固定（按名字排序的 4 × 4），所以同一个格子永远对应同一张贴图。
 * 图集不开 mipmap：粒子贴图四周本来就是透明的，关掉 mipmap 既省显存，
 * 也避免相邻格子在缩小采样时互相渗色。
 */

import * as THREE from 'three';

/** 图集布局：4 列 × 4 行，每格 512 像素 */
export const ATLAS_COLUMNS = 4;
export const ATLAS_ROWS = 4;
const CELL = 512;

/**
 * 格子表：键名与 manifest.js 的 FX_TEXTURES 一致（顺序即格子序号）。
 * @type {Record<string, number>}
 */
export const FX_CELL = Object.freeze({
  fire: 0,
  flare: 1,
  glow: 2,
  muzzle01: 3,
  muzzle04: 4,
  muzzle05: 5,
  scorch: 6,
  smoke: 7,
  smoke03: 8,
  smoke06: 9,
  spark01: 10,
  spark05: 11,
  spark07: 12,
  star: 13,
  trace01: 14,
  trace02: 15,
});

/** 某张贴图加载失败时依次顶替的备用贴图 */
const FALLBACK = {
  muzzle01: ['muzzle04', 'muzzle05', 'star'],
  muzzle04: ['muzzle05', 'muzzle01', 'star'],
  muzzle05: ['muzzle01', 'muzzle04', 'star'],
  spark01: ['spark05', 'spark07', 'star'],
  spark05: ['spark01', 'spark07', 'star'],
  spark07: ['spark01', 'spark05', 'star'],
  trace01: ['trace02', 'star'],
  trace02: ['trace01', 'star'],
  smoke03: ['smoke06', 'smoke', 'star'],
  smoke06: ['smoke03', 'smoke', 'star'],
  scorch: ['glow'],
  flare: ['star'],
  fire: ['smoke03', 'star'],
  star: ['glow'],
  glow: ['star'],
  smoke: ['smoke03', 'star'],
};

/**
 * @param {Record<string, THREE.Texture|null>} fx loadAssets 返回的 fx 贴图
 * @returns {{texture: THREE.Texture, columns: number, rows: number, rectOf: (name: string) => {u:number,v:number,w:number,h:number}, missing: string[], canvas: HTMLCanvasElement}}
 */
export function createFxAtlas(fx = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_COLUMNS * CELL;
  canvas.height = ATLAS_ROWS * CELL;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const missing = [];
  for (const [name, index] of Object.entries(FX_CELL)) {
    let tex = fx[name] || null;
    if (!tex || !tex.image) {
      missing.push(name);
      for (const alt of FALLBACK[name] || []) {
        const candidate = fx[alt];
        if (candidate && candidate.image) {
          tex = candidate;
          break;
        }
      }
    }
    if (!tex || !tex.image) continue;
    const col = index % ATLAS_COLUMNS;
    const row = Math.floor(index / ATLAS_COLUMNS);
    ctx.drawImage(tex.image, col * CELL, row * CELL, CELL, CELL);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.name = 'fxAtlas';
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;

  // 采样时往格子内部收 2 像素，线性过滤不会采到相邻格子
  const inset = 2 / canvas.width;
  const w = 1 / ATLAS_COLUMNS;
  const h = 1 / ATLAS_ROWS;

  /**
   * 每个格子的「有效亮度系数」。
   *
   * Kenney 的粒子贴图是「灰度图形 + alpha」：RGB 和 alpha 携带的是同一份形状信息。
   * 着色器里再把两者相乘（rgb × a）就等于平方衰减 —— 实测下来亮区只剩 0.25–0.76，
   * 标称 1.0 的颜色在屏幕上其实只有 0.4 左右，弹道那种细线直接就看不见了。
   *
   * 所以这里量出每个格子的有效系数，粒子系统生成粒子时把颜色除以它 ——
   * fxConfig.js 里写的颜色值从此就是屏幕上的实际亮度，调色不用再心算贴图损耗。
   */
  function measureGain(col, row, x0, x1, y0, y1) {
    const px = Math.round((col + x0) * CELL);
    const py = Math.round((row + 1 - y1) * CELL);
    const pw = Math.max(1, Math.round((x1 - x0) * CELL));
    const ph = Math.max(1, Math.round((y1 - y0) * CELL));
    const data = ctx.getImageData(px, py, pw, ph).data;
    let sum = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a > 128) {
        sum += (data[i] / 255) ** 2.2 * (a / 255);
        count += 1;
      }
    }
    return count > 0 ? Math.max(0.15, sum / count) : 1;
  }

  /** 整格的有效亮度系数（名字 → 系数） */
  const gains = {};
  for (const [name, index] of Object.entries(FX_CELL)) {
    gains[name] = measureGain(index % ATLAS_COLUMNS, Math.floor(index / ATLAS_COLUMNS), 0, 1, 0, 1);
  }

  return {
    texture,
    canvas,
    columns: ATLAS_COLUMNS,
    rows: ATLAS_ROWS,
    missing,
    /** 某个格子的有效亮度系数（粒子系统用它把标称颜色换算成实际亮度） */
    gainOf(name) {
      return gains[name] ?? gains.star ?? 1;
    },
    /** 某个名字对应的 UV 矩形（左下角 + 宽高） */
    rectOf(name) {
      const index = FX_CELL[name] ?? FX_CELL.star;
      const col = index % ATLAS_COLUMNS;
      const row = Math.floor(index / ATLAS_COLUMNS);
      return {
        u: col * w + inset,
        // Canvas 的 y 向下，贴图 v 向上
        v: 1 - (row + 1) * h + inset,
        w: w - inset * 2,
        h: h - inset * 2,
        gain: gains[name] ?? gains.star ?? 1,
      };
    },
    /**
     * 某个格子内部的一块子矩形。坐标是格子内的归一化位置，y 向上（0 = 格子底边）。
     *
     * 用途：贴图里的图形往往只占格子中间一小块。弹道要的是「整条线都亮、两端由
     * head / tail 渐变控制」，所以只取 star 贴图中心那条横带 —— 宽度方向保留柔光衰减，
     * 长度方向几乎均匀。
     *
     * @param {string} name 格子名
     * @param {number} x0 格子内横向起点（0..1）
     * @param {number} x1 格子内横向终点（0..1）
     * @param {number} y0 格子内纵向起点（0..1，向上）
     * @param {number} y1 格子内纵向终点（0..1，向上）
     */
    subRect(name, x0, x1, y0, y1) {
      const index = FX_CELL[name] ?? FX_CELL.star;
      const col = index % ATLAS_COLUMNS;
      const row = Math.floor(index / ATLAS_COLUMNS);
      return {
        u: (col + x0) * w + inset,
        v: 1 - (row + 1 - y0) * h + inset,
        w: (x1 - x0) * w - inset * 2,
        h: (y1 - y0) * h - inset * 2,
        gain: measureGain(col, row, x0, x1, y0, y1),
      };
    },
  };
}
