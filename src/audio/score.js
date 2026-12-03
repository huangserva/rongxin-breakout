import { click, thump, whoosh } from './synth.js';

const LOOKAHEAD = 0.12;
const TICKS_PER_BAR = 16;
const MODES = {
  menu: [0.65, 0, 0, 0],
  lull: [0.58, 0.12, 0, 0],
  combat: [0.5, 0.57, 0.46, 0.14],
  siege: [0.43, 0.73, 0.63, 0.55],
  boss1: [0.38, 0.76, 0.62, 0.28],
  boss2: [0.4, 0.85, 0.76, 0.57],
  boss3: [0.51, 0.96, 0.85, 0.8],
  end: [0, 0, 0, 0],
};
const ROOTS = { A: [38, 41, 36, 33], B: [38, 39, 34, 36], C: [33, 34, 31, 36] };
const AMBIENCE = {
  A: { frequency: 47, filter: 180, next: 370, peak: 0.023 },
  B: { frequency: 42, filter: 135, next: 810, peak: 0.033 },
  C: { frequency: 34, filter: 310, next: 125, peak: 0.025 },
};
const toHz = (note) => 440 * 2 ** ((note - 69) / 12);

function note(ctx, out, time, frequency, length, peak, type = 'sine', swell = 0.013) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = frequency;
  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(peak, time + swell);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + length);
  osc.connect(gain);
  gain.connect(out);
  osc.onended = () => { osc.disconnect(); gain.disconnect(); };
  osc.start(time);
  osc.stop(time + length + 0.01);
}

export function scoreMode({ mode, alive, wave, phase }) {
  if (mode === 'menu' || mode === 'loading') return 'menu';
  if (mode === 'death' || mode === 'victory') return 'end';
  if (mode === 'paused' || mode === 'upgrade') return 'lull';
  if (Number.isFinite(phase) && phase > 0) return `boss${Math.max(1, Math.min(3, Math.floor(phase)))}`;
  if (alive === 0 || wave?.intermission) return 'lull';
  return alive >= 6 || (wave?.current ?? 0) >= 3 ? 'siege' : 'combat';
}

export function createScore(ctx, { music, effects }) {
  const layers = MODES.menu.map(() => {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(music);
    return gain;
  });
  const [pad, bass, drums, arp] = layers;
  const ambience = ctx.createGain();
  ambience.gain.value = 0;
  ambience.connect(effects);
  let step = 0;
  let bars = 0;
  let next = ctx.currentTime + 0.045;
  let lastCheck = -Infinity;
  let mode = '';
  let zone = 'A';

  function schedule(time, index, root, boss, stepLength) {
    if (mode !== 'end' && index === 0) {
      for (const [interval, power] of [[12, 0.06], [19, 0.039], [24, 0.031]]) {
        note(ctx, pad, time, toHz(root + interval), stepLength * 16 + 0.32, power, 'triangle', 0.32);
      }
      if (mode !== 'menu') {
        const bed = AMBIENCE[zone];
        note(ctx, ambience, time, bed.frequency, stepLength * 15, 0.06, 'triangle', 0.30);
        whoosh(ctx, ambience, time + 0.04, { from: bed.filter, to: bed.next, duration: stepLength * 14, peak: bed.peak });
      }
    }
    if (MODES[mode][1] > 0 && (boss ? index % 2 === 0 : [0, 3, 6, 8, 12, 14].includes(index))) {
      note(ctx, bass, time, toHz(root - (index === 14 ? 5 : 0)), stepLength * 1.8, 0.16, 'triangle');
    }
    if (MODES[mode][2] > 0) {
      if ((boss ? [0, 3, 6, 8, 11, 14] : [0, 8, 14]).includes(index)) {
        thump(ctx, drums, time, { from: 135, to: 39, duration: 0.12, peak: 0.22 });
      }
      if (index === 4 || index === 12) click(ctx, drums, time, { frequency: 1040, q: 0.8, duration: 0.082, peak: 0.11 });
      if (index % 2 === 1) click(ctx, drums, time, { frequency: 6500, duration: 0.028, peak: 0.06 });
    }
    if (MODES[mode][3] > 0 && (boss || index % 2 === 0)) {
      const sequence = boss ? [24, 19, 27, 31, 24, 25, 19, 15] : [24, 31, 27, 19, 31, 27, 24, 15];
      note(ctx, arp, time, toHz(root + sequence[index % 8]), stepLength * 1.65, 0.074, 'triangle');
    }
  }

  return {
    update(state) {
      const now = ctx.currentTime;
      if (ctx.state !== 'running' || now - lastCheck < 0.025) return;
      lastCheck = now;
      if (next < now - LOOKAHEAD) {
        next = now + 0.04;
        step = 0;
      }
      while (next < now + LOOKAHEAD) {
        if (step === 0) {
          mode = scoreMode(state);
          if (Object.prototype.hasOwnProperty.call(ROOTS, state.zone)) zone = state.zone;
          for (const [index, layer] of layers.entries()) {
            layer.gain.setTargetAtTime(MODES[mode][index], next, 0.13);
          }
          ambience.gain.setTargetAtTime(mode === 'menu' || mode === 'end' ? 0 : 0.65, next, 0.35);
          bars += 1;
        }
        const boss = mode.startsWith('boss');
        const stepLength = 60 / (boss ? 142 : 112) / 4;
        const progression = ROOTS[zone];
        const root = progression[(bars - 1) % progression.length] - (boss ? 2 : 0);
        schedule(next, step, root, boss, stepLength);
        next += stepLength;
        step = (step + 1) % TICKS_PER_BAR;
      }
    },
    stats: () => ({ mode, zone, bars }),
    dispose() {
      for (const layer of layers) layer.disconnect();
      ambience.disconnect();
    },
  };
}

export function playCue(audio, name) {
  const cue = {
    hover: [0, 64, 0.052, 0.026],
    click: [0, 76, 0.093, 0.059],
    zone: [0, 50, 0.15, 0.050],
    gate: [0, 45, 0.29, 0.050],
    victory: [1, 57, 0.39, 0.12],
    death: [1, 46, 0.42, 0.11],
  }[name];
  if (!cue) return;
  const [music, root, length, peak] = cue;
  const tones = name === 'victory' ? [0, 7, 12, 19] : name === 'death' ? [0, -3, -7] : [0];
  audio.synth(`cue:${name}`, length + tones.length * 0.12, (ctx, out, time) => {
    tones.forEach((interval, index) => note(ctx, out, time + index * 0.12, toHz(root + interval), length, peak, 'triangle'));
  }, { bus: music ? 'music' : 'interface' });
}
