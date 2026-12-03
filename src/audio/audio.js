/**
 * 音频底座：AudioContext、主音量、动态压缩器、音效缓存与限流。
 *
 *   播放链：音源 → 音量节点 → 分轨总线 → 主音量 → 动态压缩器 → 输出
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
// [ui-audio]
import { BUS_LEVELS, createMixer } from './mixer.js';

/** 同类音效的最小触发间隔（秒） */
const DEDUPE_SECONDS = 0.03;
/** 同时发声上限 */
const MAX_VOICES = 24;

export function createAudio() {
  /** @type {AudioContext|null} */
  let ctx = null;
  // [ui-audio] 保存尚未解锁时的设置。
  let mixer = null;
  const volumes = { ...BUS_LEVELS };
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
    const context = ctx; // [ui-audio] 忽略已释放上下文的异步结果。
    fetch(AUDIO_BASE + path)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((data) => context.decodeAudioData(data))
      .then((buffer) => {
        if (context !== ctx) return;
        buffers.set(name, buffer);
        stats.decoded += 1;
      })
      .catch((err) => {
        if (context !== ctx) return;
        stats.failed.push(`${path}（${err && err.message ? err.message : err}）`);
      })
      .finally(() => { if (context === ctx) pending.delete(name); });
  }

  // [ui-audio] 复用声音名额，同时释放空间混音链路。
  function prune(now) {
    let count = 0;
    for (const voice of voices) {
      if (voice.end > now) voices[count++] = voice;
      else voice.release?.();
    }
    voices.length = count;
  }

  function outputChain(gain, pan, bus) {
    let node = mixer.inputs[bus] ?? mixer.inputs.effects;
    const links = [];
    if (Number.isFinite(pan) && Math.abs(pan) > 1e-3 && ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      panner.connect(node);
      links.push(panner);
      node = panner;
    }
    if (Number.isFinite(gain) && Math.abs(gain - 1) > 1e-3) {
      const attenuator = ctx.createGain();
      attenuator.gain.value = Math.max(0, Math.min(2, gain));
      attenuator.connect(node);
      links.push(attenuator);
      node = attenuator;
    }
    return { node, release: () => links.forEach((link) => link.disconnect()) };
  }

  /**
   * 登记一次发声（文件与合成层共用）：做同类去重与上限检查。
   * @param {string} key 同类音效的键
   * @param {number} duration 这一声会持续多久（秒）
   * @returns {boolean} 允许播放时为 true
   */
  function admit(key, duration, bus) { // [ui-audio]
    if (!ctx) return false;
    const now = ctx.currentTime;
    prune(now);
    const last = lastPlayed.get(key);
    if (last !== undefined && now - last < DEDUPE_SECONDS) {
      stats.deduped += 1;
      return false;
    }
    if (voices.length >= (bus === 'effects' ? MAX_VOICES - 3 : MAX_VOICES)) {
      stats.droppedByLimit += 1;
      return false;
    }
    lastPlayed.set(key, now);
    const voice = { end: now + duration + 0.02, release: null };
    voices.push(voice);
    stats.played += 1;
    return voice;
  }

  return {
    /** 第一次用户点击后调用：创建并恢复 AudioContext，然后开始加载全部音效 */
    unlock() {
      if (!ctx) {
        const Ctor = window.AudioContext || window.webkitAudioContext;
        if (!Ctor) return false;
        ctx = new Ctor();
        mixer = createMixer(ctx, volumes); // [ui-audio]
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
      return mixer?.master ?? null;
    },

    // [ui-audio] 保留旧调用入口，同时支持预设三条分轨。
    setMasterVolume(value) { this.setVolumes({ master: value }); },

    setVolumes(values) {
      for (const name of Object.keys(volumes)) {
        if (Number.isFinite(values[name])) volumes[name] = Math.min(1, Math.max(0, values[name]));
      }
      mixer?.setVolumes(volumes);
    },

    bus(name) { return mixer?.inputs[name]; },
    duck(explosion) { mixer?.duck(explosion); },
    update() { if (ctx) prune(ctx.currentTime); },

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
      // [ui-audio] 延迟播放也占用名额，直到文件播放结束。
      const bus = o.bus ?? 'effects';
      const voice = admit(name, delay + buffer.duration / Math.max(0.2, pitch), bus);
      if (!voice) return false;

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = pitch;
      const gain = ctx.createGain();
      gain.gain.value = o.volume ?? 1;
      source.connect(gain);
      const output = outputChain(o.gain, o.pan, bus);
      voice.release = output.release;
      gain.connect(output.node);
      source.onended = () => { source.disconnect(); gain.disconnect(); };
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
      const bus = o.bus ?? 'effects'; // [ui-audio]
      const voice = admit(`synth:${bus}:${key}`, duration, bus);
      if (!voice) return false;
      const output = outputChain(o.gain, o.pan, bus);
      voice.release = output.release;
      fn(ctx, output.node, ctx.currentTime);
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
        volumes: { ...volumes }, // [ui-audio]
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
      for (const voice of voices) voice.release?.(); // [ui-audio]
      voices = [];
      mixer = null;
    },
  };
}
