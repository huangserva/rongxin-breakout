/**
 * 材质库：全部用 MeshStandardMaterial，相同参数全局复用一份。
 *
 * 三类材质：
 *   textured(setName, overrides)  贴图集材质（地面、墙、掩体盒体……），UV 来自世界坐标；
 *   flat(key, params)             纯色 PBR（道具、钢结构、装饰件）；
 *   emissive(color, intensity)    自发光（灯具本体、状态灯、熔池），强度明显高于 1 供泛光使用。
 *
 * 颜色贴图在加载时已设 sRGB，其余按线性；这里只负责把贴图挂到材质上。
 */

import * as THREE from 'three';
import { TEXTURE_SETS } from '../assets/manifest.js';
import { skipUnlitFragments } from '../render/localLights.js'; // [ui-audio]

export function createMaterialLibrary(assets) {
  /** @type {Map<string, THREE.Material>} */
  const cache = new Map();
  /** @type {THREE.Texture[]} */
  const channelClones = [];

  function track(key, material) {
    material.name = key;
    material.onBeforeCompile = skipUnlitFragments; // [ui-audio]
    cache.set(key, material);
    return material;
  }

  /**
   * 取一份贴图集的贴图；channel 指定用哪套 UV（0 = uv，1 = uv1）。
   * 同一张图的不同 channel 各存一份 Texture 对象，但共享同一份图像数据（GPU 只上传一次）。
   */
  function channelTexture(texture, channel) {
    if (!texture) return null;
    if (channel === 0) return texture;
    const key = `chan:${texture.uuid}:${channel}`;
    let clone = cache.get(key);
    if (!clone) {
      clone = texture.clone();
      clone.channel = channel;
      clone.name = `${texture.name}#uv${channel}`;
      channelClones.push(clone);
      cache.set(key, clone);
    }
    return clone;
  }

  /**
   * 贴图集材质。
   * @param {string} setName TEXTURE_SETS 里的键
   * @param {object} [overrides] 覆盖 color / metalness / roughness / emissiveIntensity 等
   * @param {number} [channel] 贴图用哪套 UV
   */
  function textured(setName, overrides = {}, channel = 0) {
    const key = `tex:${setName}:${channel}:${JSON.stringify(overrides)}`;
    const hit = cache.get(key);
    if (hit) return hit;

    const set = TEXTURE_SETS[setName];
    const maps = (assets.textures && assets.textures[setName]) || {};
    const params = {
      color: 0xffffff,
      metalness: set.metalness,
      roughness: set.roughness,
      ...overrides,
    };
    for (const slot of Object.keys(set.maps)) {
      const tex = channelTexture(maps[slot], channel);
      if (tex) params[slot] = tex;
    }
    if (set.emissiveFromColor && maps.map) {
      params.emissiveMap = channelTexture(maps.map, channel);
      params.emissive = new THREE.Color(params.emissive ?? 0xffffff);
      params.emissiveIntensity = overrides.emissiveIntensity ?? 1;
    }
    // 透明度贴图（钢格栅）：用 alphaTest 镂空，不做半透明混合
    if (params.alphaMap) {
      params.alphaTest = overrides.alphaTest ?? 0.5;
      params.side = THREE.DoubleSide;
    }
    const material = new THREE.MeshStandardMaterial(params);
    return track(key, material);
  }

  /**
   * 纯色 PBR 材质。
   * @param {string} key 语义键（相同键必然是同一份材质）
   */
  function flat(key, params) {
    const fullKey = `flat:${key}`;
    const hit = cache.get(fullKey);
    if (hit) return hit;
    return track(fullKey, new THREE.MeshStandardMaterial(params));
  }

  /**
   * 自发光材质。强度默认 3（明显高于 1，泛光阈值 0.9 之上）。
   * @param {number} color
   * @param {number} [intensity]
   * @param {object} [params]
   */
  function emissive(color, intensity = 3, params = {}) {
    const key = `em:${color}:${intensity}:${JSON.stringify(params)}`;
    const hit = cache.get(key);
    if (hit) return hit;
    return track(
      key,
      new THREE.MeshStandardMaterial({
        color: 0x050608,
        emissive: color,
        emissiveIntensity: intensity,
        roughness: 0.6,
        metalness: 0,
        ...params,
      }),
    );
  }

  /**
   * 把下载模型自带的材质「收编」成库里的共享材质：
   * 颜色、金属度、粗糙度、自发光、贴图相同的，一律共用一份，这样道具才能按材质合批。
   *
   * @param {THREE.MeshStandardMaterial} source GLTFLoader 给的材质
   * @param {object} [tweak] 统一调整（例如把金属度压到合理范围）
   * @param {string} [detailSet] 细节贴图集名：给模型加一套世界坐标的法线 / 粗糙度细节
   * @param {number} [detailChannel] 细节贴图用哪套 UV（默认 1 = uv1）
   * @returns {THREE.MeshStandardMaterial}
   */
  function adopt(source, tweak, detailSet, detailChannel = 1) {
    if (!source) return flat('missing', { color: 0xff00ff });
    const base = {
      color: source.color ? source.color.getHex() : 0xffffff,
      metalness: source.metalness ?? 0,
      roughness: source.roughness ?? 1,
      emissive: source.emissive ? source.emissive.getHex() : 0x000000,
      emissiveIntensity: source.emissiveIntensity ?? 1,
      map: source.map || null,
      side: source.side,
    };
    const merged = { ...base, ...(tweak || {}) };
    // 贴图不同的材质不能合并，键里带上贴图标识
    let key = `adopt:${merged.color}:${merged.metalness}:${merged.roughness}:${merged.emissive}:${merged.emissiveIntensity}:${merged.map ? merged.map.uuid : '-'}:${merged.side}`;
    if (detailSet) {
      const set = TEXTURE_SETS[detailSet];
      const maps = (assets.textures && assets.textures[detailSet]) || {};
      const detail = {};
      for (const slot of ['normalMap', 'roughnessMap', 'metalnessMap']) {
        const tex = channelTexture(maps[slot], detailChannel);
        if (tex) detail[slot] = tex;
      }
      // 细节贴图自带金属度 / 粗糙度：这里把乘数设成 1，让贴图自己说话
      merged.metalness = 1;
      merged.roughness = 1;
      Object.assign(merged, detail);
      key += `:detail=${detailSet}@${detailChannel}`;
    }
    const hit = cache.get(key);
    if (hit) return hit;
    return track(key, new THREE.MeshStandardMaterial(merged));
  }

  /**
   * 统计当前库里有多少材质（调试用）。
   */
  function size() {
    let n = 0;
    for (const key of cache.keys()) if (!key.startsWith('chan:')) n += 1;
    return n;
  }

  function dispose() {
    for (const [key, value] of cache) {
      if (key.startsWith('chan:')) continue;
      value.dispose();
    }
    for (const t of channelClones) t.dispose();
    cache.clear();
  }

  return { textured, flat, emissive, adopt, channelTexture, size, dispose, cache };
}
