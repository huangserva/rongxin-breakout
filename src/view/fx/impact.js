import { EVENT } from '../../sim/events.js';
import { isEnemyKind } from '../../sim/enemies.js';

export function isPlayerKill(event) {
  return event.type === EVENT.DESTROY &&
    (isEnemyKind(event.kind) || event.faction === 'enemy' || event.elite === true) &&
    event.cause !== 'self';
}

export function createHitstop() {
  let remaining = 0;
  let rate = 1;
  return {
    trigger(seconds, scale = 0.25) {
      remaining = Math.min(0.18, Math.max(remaining, seconds));
      rate = Math.min(rate, scale);
    },
    advance(dt) {
      const slow = Math.min(dt, remaining);
      remaining -= slow;
      const elapsed = dt - slow * (1 - rate);
      if (remaining === 0) rate = 1;
      return elapsed;
    },
    reset() { remaining = 0; rate = 1; },
  };
}

export function applyHitstop(events, hitstop) {
  let kills = 0;
  let elite = false;
  let dramatic = false;
  let rail = false;
  for (const event of events) {
    if (isPlayerKill(event)) {
      kills += 1;
      elite ||= event.elite === true;
    } else if (event.type === EVENT.FIRE && event.weaponId === 'railCannon') {
      rail ||= (event.pierce?.hits?.filter((hit) => hit.killed).length ?? 0) > 1;
    } else if (event.type === EVENT.BOSS_PHASE || event.type === EVENT.BOSS_DEFEATED) {
      dramatic = true;
    }
  }
  if (dramatic) hitstop.trigger(0.18, 0.2);
  else if (rail) hitstop.trigger(0.15, 0.25);
  else if (elite || kills > 1) hitstop.trigger(0.10, 0.25);
  else if (kills === 1) hitstop.trigger(0.05, 0.25);
}
