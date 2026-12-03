import { EVENT } from '../sim/events.js';
import { isEnemyKind } from '../sim/enemies.js';

export const RATING_RULES = Object.freeze([
  { label: 'S', seconds: 360, damage: 160, accuracy: 0.6 },
  { label: 'A', seconds: 540, damage: 270, accuracy: 0.45 },
  { label: 'B', seconds: 780, damage: 420, accuracy: 0.3 },
]);

export function rateRun({ time, damage, accuracy }) {
  if (![time, damage, accuracy].every(Number.isFinite)) return null;
  return RATING_RULES.find((rule) =>
    time <= rule.seconds && damage <= rule.damage && accuracy >= rule.accuracy)?.label ?? 'C';
}

export function createRunStats() {
  let shots, hits, damage, lastKill, streak, maxStreak, epoch, killBase, upgrades, wavesCleared;
  const reset = (time = 0, kills = 0) => {
    shots = hits = damage = streak = maxStreak = wavesCleared = 0;
    lastKill = -Infinity;
    epoch = time;
    killBase = kills;
    upgrades = null;
  };
  reset();

  return {
    reset,
    setUpgrades(values) { upgrades = values.map((value) => typeof value === 'string' ? value : value.name); },
    consume(events, time) {
      for (const event of events) {
        if (event.type === EVENT.FIRE) {
          shots += 1;
          if (event.pellets?.some((pellet) => pellet.hit?.entityId) ||
              event.pierce?.hits?.length || event.hit?.entityId) hits += 1;
        } else if (event.type === EVENT.WAVE_CLEARED) {
          wavesCleared += 1;
        } else if (event.type === EVENT.HURT) {
          damage += event.applied ?? event.amount;
        } else if (event.type === EVENT.DESTROY &&
          (isEnemyKind(event.kind) || event.faction === 'enemy') && event.cause !== 'self') {
          const killAt = event.time ?? time;
          streak = killAt - lastKill <= 3 ? streak + 1 : 1;
          lastKill = killAt;
          maxStreak = Math.max(streak, maxStreak);
        }
      }
    },
    streak: (time) => time - lastKill <= 3 ? streak : 0,
    snapshot(state) {
      return {
        time: Math.max(0, state.time - epoch),
        kills: Number.isFinite(state.kills) ? state.kills - killBase : null,
        accuracy: shots > 0 ? hits / shots : null,
        damage,
        maxStreak,
        wavesCleared,
        zone: state.zone?.name,
        upgrades: upgrades?.slice() ?? null,
      };
    },
  };
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  const whole = Math.floor(seconds);
  return [Math.floor(whole / 60), whole % 60].map((value) => String(value).padStart(2, '0')).join(':');
}
