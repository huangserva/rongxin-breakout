import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMixer } from '../src/audio/mixer.js';
import { createHitstop, applyHitstop } from '../src/view/fx/impact.js';
import { createScore, scoreMode } from '../src/audio/score.js';

function param(value = 1) {
  return {
    value,
    calls: [],
    setTargetAtTime(...args) { this.calls.push(['target', ...args]); },
    cancelAndHoldAtTime(...args) { this.calls.push(['hold', ...args]); },
    linearRampToValueAtTime(...args) { this.calls.push(['ramp', ...args]); },
    exponentialRampToValueAtTime(...args) { this.calls.push(['exponential', ...args]); },
    setValueAtTime(...args) { this.calls.push(['set', ...args]); },
  };
}

function node() {
  return { to: [], connect(other) { this.to.push(other); }, disconnect() { this.to.length = 0; } };
}

function context() {
  const queue = [];
  const makeSource = () => ({
    ...node(), frequency: param(), start(time) { queue.push(time); }, stop() {},
  });
  return {
    queue, destination: node(), currentTime: 0, state: 'running',
    createGain: () => ({ ...node(), gain: param() }),
    createOscillator: makeSource, createBufferSource: makeSource,
    createBiquadFilter: () => ({ ...node(), frequency: param(), Q: param() }),
    createBuffer: () => ({ getChannelData: () => new Float32Array(16) }),
    createDynamicsCompressor: () => ({
      ...node(), threshold: param(), knee: param(), ratio: param(),
      attack: param(), release: param(),
    }),
  };
}

test('三条分轨各自接入主输出，推子与短时闪避独立', () => {
  const ctx = context();
  const mixer = createMixer(ctx, { music: 0, effects: 1, interface: 0.3 });
  const music = mixer.inputs.music.to[0];
  const effects = mixer.inputs.effects.to[0];
  const ui = mixer.inputs.interface.to[0];
  assert.equal(music.gain.value, 0);
  assert.equal(effects.gain.value, 1);
  assert.equal(ui.gain.value, 0.3);
  assert.equal(music.to[0].to[0], mixer.master);
  assert.equal(effects.to[0].to[0], mixer.master);
  assert.equal(ui.to[0], mixer.master);
  assert.equal(mixer.master.to[0].to[0], ctx.destination);

  ctx.currentTime = 2;
  mixer.setVolumes({ music: 0.5, effects: -1, interface: 2, master: NaN });
  assert.deepEqual(mixer.values(), { master: 0.85, music: 0.5, effects: 0, interface: 1 });
  assert.deepEqual(music.gain.calls[0], ['target', 0.5, 2, 0.015]);
  mixer.duck(true);
  assert.deepEqual(music.to[0].gain.calls[1], ['ramp', 0.43, 2.008]);
  assert.deepEqual(effects.to[0].gain.calls[1], ['ramp', 0.79, 2.008]);
  assert.equal(music.gain.calls.length, 1);
  ctx.currentTime += 0.012;
  mixer.duck(false);
  assert.equal(music.to[0].gain.calls.length, 3);
});

test('配乐在小节线上切换到战斗和 Boss 阶段，调度时间严格递增', () => {
  const ctx = context();
  const score = createScore(ctx, { music: node(), effects: node() });
  const frame = (mode, alive, time, phase) => {
    ctx.currentTime = time;
    score.update({ mode, alive, zone: 'C', phase });
  };
  frame('menu', 0, 0);
  assert.equal(score.stats().mode, 'menu');
  for (let time = 0.03; time < 2; time += 0.03) frame('playing', 8, time, 2);
  assert.equal(score.stats().mode, 'menu');
  for (let time = 2; time < 3; time += 0.03) frame('playing', 8, time, 2);
  assert.equal(score.stats().mode, 'boss2');
  assert.equal(scoreMode({ mode: 'playing', alive: 9, wave: { intermission: true } }), 'lull');
  // 和弦与环境层允许同一拍多音，下一拍也不会排到已经过去的时间。
  assert.ok(ctx.queue.at(-1) > ctx.queue[0]);
  assert.equal(score.stats().bars, 2);
  score.dispose();
});

test('命中停顿按真实时间衰减，帧尾的常速片段照常推进', () => {
  const stop = createHitstop();
  applyHitstop([{ type: 'destroy', kind: 'roller', cause: 'self' }], stop);
  assert.equal(stop.advance(0.02), 0.02);
  applyHitstop([{ type: 'destroy', kind: 'drone', cause: 'shot' }], stop);
  assert.ok(Math.abs(stop.advance(0.07) - 0.0325) < 1e-8);
  stop.trigger(10);
  assert.ok(Math.abs(stop.advance(0.2) - 0.065) < 1e-8);
  assert.equal(stop.advance(0.02), 0.02);
});
