import { CONFIG } from '../sim/config.js';
import { EVENT } from '../sim/events.js';
import { createScore, playCue } from './score.js';
import { click, ping, thump } from './synth.js';

export function createLiveMix(audio) {
  let score;
  let lastShield;
  let shieldCharging = false;
  let lastBeat = -Infinity;
  let lastZone;
  let lastMode;
  let gates;

  function sound(name) { playCue(audio, name); }

  return {
    sound,
    events(events) {
      let priority = false;
      let explosion = false;
      for (const event of events) {
        if (event.type === EVENT.BOSS_PHASE || event.type === EVENT.BOSS_DEFEATED ||
            event.type === EVENT.EXPLOSION || event.type === EVENT.GRENADE_EXPLODE ||
            (event.type === EVENT.DESTROY && event.elite)) explosion = true;
        if (event.type === EVENT.FIRE || event.type === EVENT.DAMAGE) priority = true;
        if (event.type === EVENT.ENEMY_SPAWN && audio.ready) {
          audio.synth('enemySpawn', 0.14, (ctx, out, t) => {
            const frequencies = { drone: 350, gunner: 240, roller: 660 };
            ping(ctx, out, t, { frequency: frequencies[event.kind] ?? 285, peak: 0.055, duration: 0.12 });
          });
        }
      }
      if (audio.ready && (priority || explosion)) audio.duck(explosion);
    },
    update(state, session) {
      if (!audio.ready) return;
      if (!score) score = createScore(audio.context, { music: audio.bus('music'), effects: audio.bus('effects') });
      audio.update();
      const mode = session.flow.state;
      score.update({ mode, zone: mode === 'menu' ? 'A' : state.zone.id,
        alive: state.aliveEnemies, wave: session.wave, phase: session.boss?.phase ?? (state.boss?.boss.mode === 'dying' ? state.boss.boss.phase : undefined) });
      if (mode === 'playing') {
        if (!state.director?.enabled && lastMode === 'playing' && lastZone !== state.zone.id && state.zone.kind === 'zone') {
          sound('zone');
        }
        for (const id of Object.keys(state.gates)) {
          if (!state.director?.enabled && gates && gates[id] !== state.gates[id]) sound('gate');
        }
        const shield = state.player.shield;
        if (shield > (lastShield ?? shield) && state.player.sinceHurt >= CONFIG.survival.shieldRegenDelay && !shieldCharging) {
          audio.synth('shieldRestore', 0.19, (ctx, out, t) => {
            ping(ctx, out, t, { frequency: 823, duration: 0.15, peak: 0.055 });
          });
        }
        shieldCharging = shield > (lastShield ?? shield);
        lastShield = shield;
        const now = audio.context.currentTime;
        if (state.player.hp < CONFIG.survival.lowHpThreshold && now - lastBeat > 0.92) {
          lastBeat = now;
          audio.synth('lowHealth', 0.32, (ctx, out, t) => {
            thump(ctx, out, t, { from: 70, to: 37, duration: 0.13, peak: 0.17 });
            thump(ctx, out, t + 0.15, { from: 56, to: 36, duration: 0.14, peak: 0.10 });
            click(ctx, out, t + 0.15, { frequency: 310, duration: 0.15, peak: 0.022 });
          });
        }
      }
      lastMode = mode;
      lastZone = state.zone.id;
      gates = state.gates;
    },
    stats() { return score?.stats() ?? { mode: '', bars: 0 }; },
  };
}
