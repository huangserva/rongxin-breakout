/**
 * 合成层：用振荡器和噪声现算出来的声音，叠在下载的 CC0 音效文件上面。
 *
 * 下载的音效负责「质感」，合成层负责「厚度」和「必须每次都有的确认音」：
 *   - 开火：加一层低频冲击（thump），让每发都短促有力；
 *   - 命中提示：一声清脆的正弦短音（文件包里没有合适的）；
 *   - 击毁确认：低频下滑 + 一声更重的钟声感；
 *   - 换弹 / 空仓：两段机械咔哒；
 *   - 闪避：带通噪声扫频，像气流。
 *
 * 每个函数只搭节点、不管限流；限流（同类 30ms、同时 24 个）在 audio.js 里统一做。
 */

/** 每个 AudioContext 一份白噪声缓冲（1 秒） */
const noiseCache = new WeakMap();

function noiseBuffer(ctx) {
  let buffer = noiseCache.get(ctx);
  if (buffer) return buffer;
  const length = ctx.sampleRate;
  buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // 固定种子：同一个声音每次都一样
  let state = 0x2545f491;
  for (let i = 0; i < length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    data[i] = ((state >>> 0) / 4294967296) * 2 - 1;
  }
  noiseCache.set(ctx, buffer);
  return buffer;
}

/** 指数衰减的音量包络 */
function envelope(ctx, t, attack, duration, peak) {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(peak, t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  return gain;
}

// [ui-audio] 节点在音符结束时断开，分轨长期播放时不会积累连接。
function releaseOnEnd(source, ...nodes) {
  source.onended = () => {
    source.disconnect();
    nodes.forEach((node) => node.disconnect());
  };
}

/**
 * 低频冲击：正弦从 from 滑到 to，瞬间起音。
 * @param {AudioContext} ctx @param {AudioNode} out @param {number} t
 */
export function thump(ctx, out, t, { from = 150, to = 48, duration = 0.13, peak = 0.5 } = {}) {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + duration);
  const gain = envelope(ctx, t, 0.004, duration, peak);
  osc.connect(gain);
  gain.connect(out);
  releaseOnEnd(osc, gain);
  osc.start(t);
  osc.stop(t + duration + 0.02);
}

/**
 * 机械咔哒：带通噪声的极短脉冲。
 */
export function click(ctx, out, t, { frequency = 2400, q = 2.5, duration = 0.035, peak = 0.35 } = {}) {
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = frequency;
  filter.Q.value = q;
  const gain = envelope(ctx, t, 0.002, duration, peak);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(out);
  releaseOnEnd(source, filter, gain);
  source.start(t, (t * 0.37) % 0.5);
  source.stop(t + duration + 0.02);
}

/**
 * 清脆的命中提示音：正弦 + 一个高八度的泛音，很快衰减。
 */
export function ping(ctx, out, t, { frequency = 1320, duration = 0.09, peak = 0.3 } = {}) {
  for (const [mult, level] of [
    [1, 1],
    [2, 0.4],
  ]) {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(frequency * mult, t);
    const gain = envelope(ctx, t, 0.002, duration * (mult === 1 ? 1 : 0.6), peak * level);
    osc.connect(gain);
    gain.connect(out);
    releaseOnEnd(osc, gain);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }
}

/**
 * 击毁确认音：两声下行的重音，比命中提示音更沉。
 */
export function confirm(ctx, out, t, { peak = 0.4 } = {}) {
  const notes = [660, 495];
  notes.forEach((frequency, i) => {
    const start = t + i * 0.07;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(frequency, start);
    const gain = envelope(ctx, start, 0.003, 0.16, peak);
    osc.connect(gain);
    gain.connect(out);
    releaseOnEnd(osc, gain);
    osc.start(start);
    osc.stop(start + 0.2);
  });
  thump(ctx, out, t, { from: 110, to: 36, duration: 0.3, peak: peak * 1.1 });
}

/**
 * 气流：带通噪声的扫频（闪避、冲刺）。
 */
export function whoosh(ctx, out, t, { from = 500, to = 2600, duration = 0.3, peak = 0.3 } = {}) {
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer(ctx);
  source.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 1.2;
  filter.frequency.setValueAtTime(from, t);
  filter.frequency.exponentialRampToValueAtTime(to, t + duration);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(peak, t + duration * 0.3);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(out);
  releaseOnEnd(source, filter, gain);
  source.start(t);
  source.stop(t + duration + 0.02);
}

// ═════════════ 步骤 4：敌人与生存 ═════════════

/**
 * 金属刮擦：两路高 Q 带通噪声从高往低扫，像爪子在金属上刮过去。
 */
export function scrape(ctx, out, t, { duration = 0.16, peak = 0.34, from = 3400, to = 1500 } = {}) {
  for (const [mult, level, q] of [
    [1, 1, 7],
    [1.62, 0.55, 9],
  ]) {
    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer(ctx);
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from * mult, t);
    filter.frequency.exponentialRampToValueAtTime(to * mult, t + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak * level, t + duration * 0.15);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    releaseOnEnd(source, filter, gain);
    source.start(t, (t * 0.61) % 0.5);
    source.stop(t + duration + 0.02);
  }
}

/**
 * 蓄能：上行的锯齿波 + 一路高八度正弦，音高一路爬升（炮手预警线亮起）。
 */
export function charge(ctx, out, t, { duration = 0.5, peak = 0.22, from = 190, to = 760 } = {}) {
  for (const [type, mult, level] of [
    ['sawtooth', 1, 1],
    ['sine', 2, 0.5],
  ]) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from * mult, t);
    osc.frequency.exponentialRampToValueAtTime(to * mult, t + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak * level, t + duration * 0.7);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration + 0.03);
    osc.connect(gain);
    gain.connect(out);
    releaseOnEnd(osc, gain);
    osc.start(t);
    osc.stop(t + duration + 0.06);
  }
}

/**
 * 能量弹发射：低频冲击 + 一段下滑的方波「咻」。
 */
export function blast(ctx, out, t, { peak = 0.4, from = 900, to = 180, duration = 0.2 } = {}) {
  thump(ctx, out, t, { from: 190, to: 46, duration: 0.16, peak });
  const osc = ctx.createOscillator();
  osc.type = 'square';
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + duration);
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 2200;
  const gain = envelope(ctx, t, 0.003, duration, peak * 0.4);
  osc.connect(filter);
  filter.connect(gain);
  gain.connect(out);
  releaseOnEnd(osc, filter, gain);
  osc.start(t);
  osc.stop(t + duration + 0.02);
}

/**
 * 一声短促的滴滴：方波 + 高通，音高随 urgency 升高（滚雷引信）。
 */
export function beep(ctx, out, t, { frequency = 1500, duration = 0.045, peak = 0.26 } = {}) {
  const osc = ctx.createOscillator();
  osc.type = 'square';
  osc.frequency.setValueAtTime(frequency, t);
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = 700;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(peak, t + 0.004);
  gain.gain.setValueAtTime(peak, t + duration * 0.7);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  osc.connect(filter);
  filter.connect(gain);
  gain.connect(out);
  releaseOnEnd(osc, filter, gain);
  osc.start(t);
  osc.stop(t + duration + 0.02);
}

/**
 * 一串越来越急的滴滴：间隔从 startGap 线性缩到 endGap，音高一路升高。
 * 整串在一次调用里排好时间（只占一个发声名额）。
 */
export function beepSequence(ctx, out, t, { duration = 0.8, startGap = 0.2, endGap = 0.05, peak = 0.26 } = {}) {
  let at = 0;
  let index = 0;
  while (at < duration) {
    const k = at / duration;
    beep(ctx, out, t + at, { frequency: 1250 + 900 * k, peak: peak * (0.7 + 0.3 * k) });
    at += startGap + (endGap - startGap) * k;
    index += 1;
    if (index > 40) break;
  }
}

/**
 * 玩家受伤：一声闷响 + 短促的噪声。
 */
export function hurt(ctx, out, t, { peak = 0.42 } = {}) {
  thump(ctx, out, t, { from: 130, to: 40, duration: 0.2, peak });
  click(ctx, out, t, { frequency: 1100, q: 1.2, duration: 0.09, peak: peak * 0.5 });
}

/**
 * 护盾碎裂：高频下滑的三角波 + 一小团高频噪声。
 */
export function shieldBreak(ctx, out, t, { peak = 0.34 } = {}) {
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(2600, t);
  osc.frequency.exponentialRampToValueAtTime(420, t + 0.32);
  const gain = envelope(ctx, t, 0.003, 0.34, peak);
  osc.connect(gain);
  gain.connect(out);
  releaseOnEnd(osc, gain);
  osc.start(t);
  osc.stop(t + 0.36);
  click(ctx, out, t, { frequency: 5200, q: 1.5, duration: 0.16, peak: peak * 0.7 });
}

/**
 * 机体损毁：一路下滑的低频正弦 + 收尾的噪声。
 */
export function shutdown(ctx, out, t, { peak = 0.4 } = {}) {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(320, t);
  osc.frequency.exponentialRampToValueAtTime(42, t + 0.9);
  const gain = envelope(ctx, t, 0.01, 0.95, peak);
  osc.connect(gain);
  gain.connect(out);
  releaseOnEnd(osc, gain);
  osc.start(t);
  osc.stop(t + 1.0);
  click(ctx, out, t + 0.05, { frequency: 800, q: 1.0, duration: 0.3, peak: peak * 0.35 });
}
