/**
 * 音频底座：AudioContext、主音量、动态压缩器、音效缓存与限流。
 *
 *   播放链：音源 → 音量节点 → 主音量（GainNode）→ 动态压缩器 → 输出
 *
 * 三条硬规则：
 *   1. AudioContext 只在第一次用户点击之后创建并恢复（浏览器的自动播放策略要求）；
 *   2. 同类音效 30 毫秒内只触发一次（连射、多个火花同时响时防止叠成噪音）；
 *   3. 同时发声数上限 24，超过就丢弃新的。
 *
 * 缓存：.ogg 文件解码成 AudioBuffer 后按名字缓存，第二次播放不再解码。
 * 没解码完 / 加载失败的声音直接跳过，不影响其它声音。
 */

import { AUDIO_SOUNDS, AUDIO_BASE } from './sounds.js';

/** 同类音效的最小触发间隔（秒） */
const DEDUPE_SECONDS = 0.03;
/** 同时发声上限 */
const MAX_VOICES = 24;

export function createAudio() {
  /** @type {AudioContext|null} */
  let ctx = null;
  /** @type {GainNode|null} */
  let master = null;
  /** @type {DynamicsCompressorNode|null} */
  let compressor = null;
  /** 名字 → AudioBuffer */
  const buffers = new Map();
  /** 正在加载的名字 */
  const pending = new Set();
  /** 名字 → 上次触发的时间（ctx.currentTime） */
  const lastPlayed = new Map();
  /** 正在发声的清单：{ end, stop } */
  let voices = [];

  const stats = {
    unlocked: false,
    decoded: 0,
    failed: [],
    played: 0,
    deduped: 0,
    droppedByLimit: 0,
    skippedNotReady: 0,
  };

  function load(name) {
    if (buffers.has(name) || pending.has(name)) return;
    const path = AUDIO_SOUNDS[name];
    if (!path) {
      stats.failed.push(`${name}（清单里没有）`);
      return;
    }
    pending.add(name);
    fetch(AUDIO_BASE + path)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((data) => ctx.decodeAudioData(data))
      .then((buffer) => {
        buffers.set(name, buffer);
        stats.decoded += 1;
      })
      .catch((err) => {
        stats.failed.push(`${path}（${err && err.message ? err.message : err}）`);
      })
      .finally(() => pending.delete(name));
  }

  function prune(now) {
    if (voices.length === 0) return;
    voices = voices.filter((v) => v.end > now);
  }

  /**
   * 搭一条「音量 → 声像 → 主音量」的输出链。
   * 不需要声像 / 额外增益时直接返回主音量节点（不额外建节点）。
   * @param {number} [gain] 额外增益（距离衰减）
   * @param {number} [pan] 声像 -1（左）.. 1（右）
   * @returns {AudioNode}
   */
  function outputChain(gain, pan) {
    const needGain = Number.isFinite(gain) && Math.abs(gain - 1) > 1e-3;
    const needPan = Number.isFinite(pan) && Math.abs(pan) > 1e-3 && typeof ctx.createStereoPanner === 'function';
    if (!needGain && !needPan) return master;
    let node = master;
    if (needPan) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      panner.connect(node);
      node = panner;
    }
    if (needGain) {
      const g = ctx.createGain();
      g.gain.value = Math.max(0, Math.min(2, gain));
      g.connect(node);
      node = g;
    }
    return node;
  }

  /**
   * 登记一次发声（文件与合成层共用）：做同类去重与上限检查。
   * @param {string} key 同类音效的键
   * @param {number} duration 这一声会持续多久（秒）
   * @returns {boolean} 允许播放时为 true
   */
  function admit(key, duration) {
    if (!ctx) return false;
    const now = ctx.currentTime;
    prune(now);
    const last = lastPlayed.get(key);
    if (last !== undefined && now - last < DEDUPE_SECONDS) {
      stats.deduped += 1;
      return false;
    }
    if (voices.length >= MAX_VOICES) {
      stats.droppedByLimit += 1;
      return false;
    }
    lastPlayed.set(key, now);
    voices.push({ end: now + duration + 0.02 });
    stats.played += 1;
    return true;
  }

  return {
    /** 第一次用户点击后调用：创建并恢复 AudioContext，然后开始加载全部音效 */
    unlock() {
      if (!ctx) {
        const Ctor = window.AudioContext || window.webkitAudioContext;
        if (!Ctor) return false;
        ctx = new Ctor();
        master = ctx.createGain();
        master.gain.value = 0.85;
        compressor = ctx.createDynamicsCompressor();
        // 阈值压低、比率偏高：连射时十几发叠在一起也不会爆音
        compressor.threshold.value = -16;
        compressor.knee.value = 12;
        compressor.ratio.value = 6;
        compressor.attack.value = 0.003;
        compressor.release.value = 0.18;
        master.connect(compressor);
        compressor.connect(ctx.destination);
        for (const name of Object.keys(AUDIO_SOUNDS)) load(name);
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      stats.unlocked = true;
      return true;
    },

    /** 是否已经可以发声 */
    get ready() {
      return !!ctx && ctx.state === 'running';
    },

    get context() {
      return ctx;
    },

    get output() {
      return master;
    },

    /** 主音量 0..1 */
    setMasterVolume(v) {
      if (master) master.gain.value = Math.min(1, Math.max(0, v));
    },

    /**
     * 播放一个缓存里的音效文件。
     * @param {string} name AUDIO_SOUNDS 里的键
     * @param {object} [o]
     * @param {number} [o.volume]
     * @param {number} [o.pitch] 播放速率（1 = 原速）
     * @param {number} [o.delay] 延后多少秒
     * @param {number} [o.pan] 声像 -1（左）.. 1（右）；缺省居中
     * @param {number} [o.gain] 额外增益（距离衰减用）；缺省 1
     * @returns {boolean} 是否真的发声
     */
    play(name, o = {}) {
      if (!ctx || ctx.state !== 'running') return false;
      const buffer = buffers.get(name);
      if (!buffer) {
        load(name);
        stats.skippedNotReady += 1;
        return false;
      }
      const pitch = o.pitch ?? 1;
      const delay = o.delay ?? 0;
      if (!admit(name, buffer.duration / Math.max(0.2, pitch))) return false;

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = pitch;
      const gain = ctx.createGain();
      gain.gain.value = o.volume ?? 1;
      source.connect(gain);
      gain.connect(outputChain(o.gain, o.pan));
      source.start(ctx.currentTime + delay);
      return true;
    },

    /**
     * 播放一段合成音：fn(ctx, 输出节点, 起始时间) 里自己搭振荡器 / 噪声。
     * 合成层与文件音效走同一套去重与上限检查。
     * @param {string} key 同类键
     * @param {number} duration 持续时间（秒）
     * @param {(ctx: AudioContext, out: AudioNode, t: number) => void} fn
     * @param {object} [o]
     * @param {number} [o.pan] 声像 -1（左）.. 1（右）
     * @param {number} [o.gain] 额外增益（距离衰减用）
     */
    synth(key, duration, fn, o = {}) {
      if (!ctx || ctx.state !== 'running') return false;
      if (!admit(`synth:${key}`, duration)) return false;
      fn(ctx, outputChain(o.gain, o.pan), ctx.currentTime);
      return true;
    },

    /** 某个音效是否已经解码好 */
    has(name) {
      return buffers.has(name);
    },

    /** 调试 / 报告用的统计 */
    stats() {
      prune(ctx ? ctx.currentTime : 0);
      return {
        ...stats,
        failed: stats.failed.slice(),
        state: ctx ? ctx.state : 'none',
        voices: voices.length,
        pending: pending.size,
      };
    },

    dispose() {
      if (ctx) {
        ctx.close().catch(() => {});
        ctx = null;
      }
      buffers.clear();
      pending.clear();
      lastPlayed.clear();
      voices = [];
    },
  };
}
