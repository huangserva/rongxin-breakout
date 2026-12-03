export const BUS_LEVELS = Object.freeze({ master: 0.85, music: 0.6, effects: 0.85, interface: 0.7 });

// 分轨推子与闪避包络独立。滑块改动不会中断爆炸后的恢复包络。
export function createMixer(ctx, volumes = BUS_LEVELS) {
  const master = ctx.createGain();
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -16;
  compressor.knee.value = 12;
  compressor.ratio.value = 6;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.18;
  master.connect(compressor);
  compressor.connect(ctx.destination);

  const tracks = { master };
  const inputs = {};
  const ducking = {};
  for (const name of ['music', 'effects', 'interface']) {
    tracks[name] = ctx.createGain();
    inputs[name] = ctx.createGain();
    inputs[name].connect(tracks[name]);
    if (name === 'interface') tracks[name].connect(master);
    else {
      const down = ctx.createGain();
      tracks[name].connect(down);
      down.connect(master);
      ducking[name] = down.gain;
    }
  }

  const values = { ...BUS_LEVELS };
  for (const [name, gain] of Object.entries(tracks)) {
    if (Number.isFinite(volumes[name])) values[name] = Math.min(1, Math.max(0, volumes[name]));
    gain.gain.value = values[name];
  }

  function setVolumes(next) {
    for (const [name, gain] of Object.entries(tracks)) {
      if (!Number.isFinite(next[name])) continue;
      const value = Math.min(1, Math.max(0, next[name]));
      if (value === values[name]) continue;
      values[name] = value;
      gain.gain.setTargetAtTime(value, ctx.currentTime, 0.015);
    }
  }

  let explosionUntil = -Infinity;
  let lastCombatDuck = -Infinity;
  function duck(explosion = false) {
    const now = ctx.currentTime;
    if (!explosion && (now < explosionUntil || now - lastCombatDuck < 0.07)) return;
    lastCombatDuck = now;
    if (explosion) explosionUntil = now + 0.23;
    const soften = (param, target, hold, release) => {
      const start = now + 0.008;
      param.cancelAndHoldAtTime(now);
      param.linearRampToValueAtTime(target, start);
      param.setTargetAtTime(1, start + hold, release);
    };
    soften(ducking.music, explosion ? 0.43 : 0.74, explosion ? 0.14 : 0.045, 0.13);
    if (explosion) soften(ducking.effects, 0.79, 0.10, 0.10);
  }

  return { inputs, master, setVolumes, duck, values: () => ({ ...values }) };
}
