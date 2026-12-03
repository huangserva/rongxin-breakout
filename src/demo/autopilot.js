import { angleDelta, wrapAngle } from '../sim/camera.js';
import { circleHitsAny } from '../sim/collision.js';
import { CONFIG, AIM_PITCH_MIN, AIM_PITCH_MAX } from '../sim/config.js';
import { aimAtPoint, aimError, canSeeEnemy, enemyCenterY, isActiveEnemy, moveToward } from '../input/aimMath.js';

const STYLES = {
  demo: { turnRate: 2.8, error: 0.022, dodgeDelay: 0.16, fireCone: 0.09 },
  perfect: { turnRate: 5.2, error: 0.006, dodgeDelay: 0.05, fireCone: 0.06 },
  clumsy: { turnRate: 1.2, error: 0.07, dodgeDelay: 0.48, fireCone: 0.12 },
};

function clamp(value, limit) {
  return Math.max(-limit, Math.min(limit, value));
}

function lineDistance(x, z, enemy) {
  const { aimEndX, aimEndZ } = enemy.ai;
  const dx = aimEndX - enemy.x;
  const dz = aimEndZ - enemy.z;
  const length = dx * dx + dz * dz;
  const t = length > 0 ? Math.max(0, Math.min(1, ((x - enemy.x) * dx + (z - enemy.z) * dz) / length)) : 0;
  return Math.hypot(x - enemy.x - t * dx, z - enemy.z - t * dz);
}

function dangerAt(x, z, enemy) {
  const state = enemy.ai?.state;
  if (state === 'telegraph') return Math.max(0, 1.5 - lineDistance(x, z, enemy));
  const distance = Math.hypot(x - enemy.x, z - enemy.z);
  if (state === 'arm' || state === 'chain') {
    return Math.max(0, CONFIG.enemies.roller.blastRadius + 0.7 - distance);
  }
  if (state === 'windup' || state === 'strike') return Math.max(0, 3.4 - distance);
  return 0;
}

function chooseMovement(player, dx, dz, distance, enemies, colliders, hazards, dodge) {
  const angles = [0, 0.65, -0.65, 1.3, -1.3, 2.2, -2.2, Math.PI];
  const base = Math.atan2(dz, dx);
  let score = -Infinity;
  let best = { x: 0, z: 0 };
  for (const angle of angles) {
    const x = Math.cos(base + angle);
    const z = Math.sin(base + angle);
    let clear = true;
    for (let step = 0.45; step <= distance; step += 0.4) {
      const px = player.x + x * step;
      const pz = player.z + z * step;
      if (
        circleHitsAny(px, pz, CONFIG.player.radius, CONFIG.player.height, colliders) ||
        hazards.some((h) => px > h.minX - 0.5 && px < h.maxX + 0.5 && pz > h.minZ - 0.5 && pz < h.maxZ + 0.5)
      ) {
        clear = false;
        break;
      }
    }
    if (!clear) continue;
    const px = player.x + x * distance;
    const pz = player.z + z * distance;
    let candidate = Math.cos(angle) * (dodge ? 1 : 2);
    for (const enemy of enemies) {
      const proximity = Math.max(0, 4 - Math.hypot(px - enemy.x, pz - enemy.z));
      candidate -= dangerAt(px, pz, enemy) * 4 + proximity * (dodge ? 2 : 0.4);
    }
    if (candidate <= score) continue;
    score = candidate;
    best = { x, z };
  }
  return best;
}

/** 只读当前快照，每个固定步返回一份与键鼠相同的输入。 */
export function createAutopilot(game, difficulty = 'demo') {
  const style = Object.prototype.hasOwnProperty.call(STYLES, difficulty) ? STYLES[difficulty] : STYLES.demo;
  let aspect = 16 / 9;

  return {
    setAspect(value) {
      if (Number.isFinite(value) && value > 0) aspect = value;
    },
    setAim() {},
    isLocked: () => false,
    consumeRestart: () => false,
    sample(dt = 1 / 60) {
      const { player, camera, entities, weapon, dodge, time } = game.getState();
      const idle = { aimYaw: player.yaw, aimPitch: player.pitch, aspect };
      if (player.dead) return idle;

      const enemies = entities.filter(isActiveEnemy);
      const colliders = game.getColliders();
      let nearest;
      let nearestVisible;
      let closest = Infinity;
      let closestVisible = Infinity;
      for (const enemy of enemies) {
        const dist = Math.hypot(enemy.x - player.x, enemy.z - player.z);
        if (dist < closest) {
          nearest = enemy;
          closest = dist;
        }
        if (dist < closestVisible && canSeeEnemy(camera, enemy, colliders)) {
          nearestVisible = enemy;
          closestVisible = dist;
        }
      }

      const target = nearestVisible || nearest;
      const visible = target !== undefined && target === nearestVisible;
      let yaw = player.yaw;
      let pitch = player.pitch;
      let dx = Math.cos(time * 0.44);
      let dz = Math.sin(time * 0.44);
      if (target) {
        const aim = aimAtPoint(player, target.x, enemyCenterY(target), target.z, aspect, 6);
        const sway = style.error * Math.sin(time * 4.2);
        yaw = wrapAngle(yaw + clamp(angleDelta(yaw, aim.aimYaw + sway), style.turnRate * dt));
        pitch += clamp(aim.aimPitch - pitch + sway * 0.5, style.turnRate * dt);
        pitch = Math.max(AIM_PITCH_MIN, Math.min(AIM_PITCH_MAX, pitch));

        const forwardX = target.x - player.x;
        const forwardZ = target.z - player.z;
        const distance = Math.hypot(forwardX, forwardZ) || 1;
        const strafe = Math.sin(time * 0.65) >= 0 ? 1 : -1;
        const approach = visible ? clamp((distance - 10) / 5, 1.45) : 1;
        dx = (approach * forwardX - strafe * forwardZ) / distance;
        dz = (approach * forwardZ + strafe * forwardX) / distance;
      }

      const threatened = enemies.some((enemy) => (
        enemy.ai?.t >= style.dodgeDelay && dangerAt(player.x, player.z, enemy) > 0.2
      ));
      const surrounded = enemies.filter((enemy) => Math.hypot(enemy.x - player.x, enemy.z - player.z) < 3.4).length >= 3;
      const shouldDodge = !dodge.active && dodge.cooldownLeft <= 0 && (threatened || surrounded);
      const move = chooseMovement(player, dx, dz, shouldDodge ? 3.9 : 1.35, enemies, colliders, game.level.hazards || [], shouldDodge);
      const reload = !weapon.reloading && (weapon.magazine === 0 || (weapon.magazine <= 8 && !visible));
      return {
        ...moveToward(move.x, move.z, yaw),
        aimYaw: yaw,
        aimPitch: pitch,
        aim: visible && !threatened && closestVisible >= 6,
        fire: visible && !reload && !weapon.reloading && aimError(camera, target) < style.fireCone,
        reload,
        dodge: shouldDodge && Boolean(move.x || move.z),
        aspect,
      };
    },
  };
}
