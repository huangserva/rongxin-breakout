/**
 * 素材加载：贴图、HDRI、模型。
 *
 * 约定：
 *   - 全部走相对路径（vite 的 base 是 './'），构建产物可以直接丢到任意静态目录；
 *   - 颜色贴图设 sRGB，其余（法线 / 粗糙度 / 金属度 / AO / 透明度）按线性；
 *   - 全部开启重复平铺与各向异性过滤（平铺靠世界坐标 UV，不靠 repeat）；
 *   - 单个资源加载失败不抛异常，记进 failures，表现层按缺什么降级。
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import {
  TEXTURE_SETS,
  HDRI,
  FX_TEXTURES,
  MODELS,
  PLAYER_MODEL,
  WEAPON_MODELS,
  TARGET_MODELS,
  ENEMY_MODELS,
  BOSS_MODELS,
  COLOR_MAP_KINDS,
} from './manifest.js';

const BASE = import.meta.env.BASE_URL || './';

function url(path) {
  return `${BASE}assets/${path}`;
}

/**
 * @param {object} [options]
 * @param {number} [options.anisotropy] 各向异性过滤上限
 * @param {(done: number, total: number) => void} [options.onProgress]
 * @returns {Promise<{textures: object, hdri: object, models: object, fx: object, failures: Array}>}
 */
export async function loadAssets(options = {}) {
  const anisotropy = options.anisotropy ?? 8;
  const failures = [];

  const manager = new THREE.LoadingManager();
  let done = 0;
  let total = 0;
  const tick = () => {
    done += 1;
    if (options.onProgress) options.onProgress(done, total);
  };
  // [ui-audio] 以已完成的顶层加载任务计数，避免 GLTF 子资源重复计数。

  const texLoader = new THREE.TextureLoader(manager);
  const gltfLoader = new GLTFLoader(manager);
  const hdrLoader = new HDRLoader(manager);

  const textures = {};
  const hdri = {};
  const models = {};
  const fx = {};

  /** 加载一张贴图并按用途配置 */
  function loadTexture(path, kind) {
    return new Promise((resolve) => {
      texLoader.load(
        url(path),
        (tex) => {
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.anisotropy = anisotropy;
          tex.colorSpace = COLOR_MAP_KINDS.has(kind) ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.name = path;
          resolve(tex);
        },
        undefined,
        (err) => {
          failures.push({ path, kind: 'texture', error: String(err && err.message ? err.message : err) });
          resolve(null);
        },
      );
    });
  }

  /**
   * 场景模型用的都是「调色板贴图」：一张小图里排着一格一格的纯色块，每个面的 UV 塌到某一格里的一个点。
   * GLTFLoader 默认给贴图开 mipmap，远处会取到更高层级的 mip，把相邻格子的颜色混进来 ——
   * 木箱的棕色会混进旁边格子的粉紫，读出来就是紫灰色。
   * 所以这类贴图关掉 mipmap、用最近邻采样，让每个面拿到它那一格的纯色。
   * （以后如果加了带真实照片贴图的模型，要在这里把它排除掉。）
   * @param {object} gltf
   */
  function applyPaletteFilter(gltf) {
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        for (const slot of ['map', 'emissiveMap']) {
          const tex = m && m[slot];
          if (!tex || tex.userData.paletteFilter) continue;
          tex.userData.paletteFilter = true;
          tex.generateMipmaps = false;
          tex.minFilter = THREE.NearestFilter;
          tex.magFilter = THREE.NearestFilter;
          tex.needsUpdate = true;
        }
      }
    });
  }

  function loadModel(key, path, options = {}) {
    return new Promise((resolve) => {
      gltfLoader.load(
        url(path),
        (gltf) => {
          gltf.scene.name = key;
          if (options.palette) applyPaletteFilter(gltf);
          resolve(gltf);
        },
        undefined,
        (err) => {
          failures.push({ path, kind: 'model', error: String(err && err.message ? err.message : err) });
          resolve(null);
        },
      );
    });
  }

  function loadHdri(key, path) {
    return new Promise((resolve) => {
      hdrLoader.load(
        url(path),
        (tex) => {
          tex.mapping = THREE.EquirectangularReflectionMapping;
          tex.name = key;
          resolve(tex);
        },
        undefined,
        (err) => {
          failures.push({ path, kind: 'hdri', error: String(err && err.message ? err.message : err) });
          resolve(null);
        },
      );
    });
  }

  const jobs = [];

  // 贴图集
  for (const [setName, set] of Object.entries(TEXTURE_SETS)) {
    textures[setName] = {};
    for (const [slot, kind] of Object.entries(set.maps)) {
      const path = `textures/${set.slug}_${kind}.jpg`;
      total += 1;
      jobs.push(
        loadTexture(path, kind).then((tex) => {
          textures[setName][slot] = tex;
        }),
      );
    }
  }

  // HDRI
  for (const [key, path] of Object.entries(HDRI)) {
    total += 1;
    jobs.push(loadHdri(key, path).then((tex) => (hdri[key] = tex)));
  }

  // 特效贴图
  for (const [key, path] of Object.entries(FX_TEXTURES)) {
    total += 1;
    jobs.push(
      loadTexture(path, 'fx').then((tex) => {
        if (tex) {
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.colorSpace = THREE.SRGBColorSpace;
        }
        fx[key] = tex;
      }),
    );
  }

  // 场景模型（全部是调色板贴图，见 applyPaletteFilter）
  for (const [key, path] of Object.entries(MODELS)) {
    total += 1;
    jobs.push(loadModel(key, path, { palette: true }).then((gltf) => (models[key] = gltf)));
  }

  // 枪械与靶机模型（同样是调色板贴图）
  const weapons = {};
  for (const [key, path] of Object.entries(WEAPON_MODELS)) {
    total += 1;
    jobs.push(loadModel(key, path, { palette: true }).then((gltf) => (weapons[key] = gltf)));
  }
  const targets = {};
  for (const [key, path] of Object.entries(TARGET_MODELS)) {
    total += 1;
    jobs.push(loadModel(key, path, { palette: true }).then((gltf) => (targets[key] = gltf)));
  }

  // 主角模型
  let player = null;
  total += 1;
  jobs.push(loadModel('player', PLAYER_MODEL).then((gltf) => (player = gltf)));

  // 敌人模型（工蜂 / 炮手是骨骼动画；滚雷无骨骼）。炮手用调色板贴图，所以同样走 palette 过滤
  const enemies = {};
  for (const [key, path] of Object.entries(ENEMY_MODELS)) {
    total += 1;
    jobs.push(loadModel(key, path, { palette: true }).then((gltf) => (enemies[key] = gltf)));
  }

  // Boss 拼装部件（全部是调色板贴图；躯干与底盘带骨骼动画）
  const boss = {};
  for (const [key, path] of Object.entries(BOSS_MODELS)) {
    total += 1;
    jobs.push(loadModel(key, path, { palette: true }).then((gltf) => (boss[key] = gltf)));
  }

  if (options.onProgress) options.onProgress(0, total);
  await Promise.all(jobs.map((job) => job.then(tick)));

  return { textures, hdri, models, fx, weapons, targets, player, enemies, boss, failures };
}
