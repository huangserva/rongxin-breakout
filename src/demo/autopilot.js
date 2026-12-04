import { botInput, createBot } from '../sim/bot.js';
import { angleDelta, wrapAngle } from '../sim/camera.js';
import { circleHitsAny } from '../sim/collision.js';
import { CONFIG, AIM_PITCH_MIN, AIM_PITCH_MAX } from '../sim/config.js';
import { createFlowField } from '../sim/flowfield.js';
import { predictGrenade } from '../sim/grenade.js';
import { WEAPON_ORDER, WEAPONS } from '../sim/weapons.js';
import { aimAtPoint, aimError, canSeeEnemy, enemyCenterY, isActiveEnemy, moveToward } from '../input/aimMath.js';

const STYLES = {
  demo: { turnRate: 2.8, error: 0.022, dodgeDelay: 0.16, fireCone: 0.09 },
  perfect: { turnRate: 5.2, error: 0.006, dodgeDelay: 0.05, fireCone: 0.06 },
  clumsy: { turnRate: 1.2, error: 0.07, dodgeDelay: 0.48, fireCone: 0.12 },
};

const NEXT_ZONE = { A: 'B', B: 'C' };

function preferredWeapon(target, distance) {
  if (distance <= 7 || (target?.kind === 'roller' && distance <= 10)) return 'slagShotgun';
  if (distance >= 17 || (target?.kind === 'gunner' && distance >= 11)) return 'railCannon';
  return 'pulseRifle';
}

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

function chooseMovement(player, dx, dz, distance, enemies, colliders, hazards, dodge, zone) {
  const angles = [0, 0.65, -0.65, 1.3, -1.3, 2.2, -2.2, Math.PI];
  const base = Math.atan2(dz, dx);
  // 战斗走位留在本区，推进交给通过闸门的路线。
  const minZ = Math.min(player.z, (zone.minZ ?? zone.cz - zone.r) + 1.5);
  const maxZ = Math.max(player.z, (zone.maxZ ?? zone.cz + zone.r) - 1.5);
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
        pz < minZ || pz > maxZ ||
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
  let progressionBot;
  // 区域与通道的交界沿实墙判定净宽，避免分别收缩两个区域而断路。
  let route = createFlowField(game.level, { boundaryMargin: 0 });
  const direction = {};
  const preview = { points: [], land: {} };
  let routeColliders;
  let region;
  let destination;
  let enteredAt;

  function enterRegion(id, state) {
    region = id;
    destination = undefined;
    enteredAt = state.time;
  }

  function travel(state, colliders) {
    if (!region) enterRegion(state.zone.kind === 'zone' ? state.zone.id : state.startZone, state);
    if (destination) {
      const arrival = game.level.spawns[destination].player;
      if (Math.hypot(arrival.x - state.player.x, arrival.z - state.player.z) < 1.5) {
        enterRegion(destination, state);
      }
    }
    const next = NEXT_ZONE[region];
    const elapsed = state.time - enteredAt;
    if (!destination && next && elapsed >= 12) {
      const gate = game.level.gates.find((item) => item.corridor === region + next);
      if (gate && state.gates[gate.id]) destination = next;
    }
    if (!destination) return null;
    if (colliders !== routeColliders) {
      route.rebuild(colliders);
      routeColliders = colliders;
    }
    const arrival = game.level.spawns[destination].player;
    route.update(arrival.x, arrival.z, state.time);
    const move = route.sample(state.player.x, state.player.z, direction);
    return move.reachable ? move : null;
  }

  function resetRoute(nextGame = game) {
    if (nextGame.level !== game.level) {
      route = createFlowField(nextGame.level, { boundaryMargin: 0 });
      routeColliders = undefined;
    }
    game = nextGame;
    region = undefined;
    progressionBot = createBot({ seed: game.getState().seed, pickUpgrades: false, reposition: true });
  }
  resetRoute();

  return {
    setAspect(value) {
      if (Number.isFinite(value) && value > 0) aspect = value;
    },
    setAim() {},
    isLocked: () => false,
    resetRoute,
    chooseUpgrade(options) { return progressionBot.rng.int(0, options.length - 1); },
    sample(dt = 1 / 60) {
      const state = game.getState();
      const { player, camera, entities, weapon, arsenal, grenade, dodge, time } = state;
      const idle = { aimYaw: player.yaw, aimPitch: player.pitch, aspect };
      if (player.dead) return idle;

      const enemies = entities.filter(isActiveEnemy);
      if (state.director.enabled && (
        style !== STYLES.clumsy || state.director.phase === 'travel' || state.director.phase === 'boss' ||
        enemies.some((enemy) => enemy.kind === 'guard')
      )) {
        return botInput(progressionBot, game, dt, aspect);
      }
      if (state.director.enabled && state.zone.kind === 'zone' && state.zone.id !== region) enterRegion(state.zone.id, state);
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
      const transit = state.director.enabled ? null : travel(state, colliders);
      const desiredWeapon = visible ? preferredWeapon(target, closestVisible) : weapon.id;
      const selectedWeapon = arsenal.slots.find((slot) => slot.id === desiredWeapon);
      const switchWeapon = desiredWeapon !== weapon.id && !arsenal.switching && !weapon.charging
        && selectedWeapon.magazine > 0 && !selectedWeapon.reloading;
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
        const comfort = desiredWeapon === 'slagShotgun' ? 5 : 10;
        const approach = visible ? clamp((distance - comfort) / 5, 1.45) : 1;
        dx = (approach * forwardX - strafe * forwardZ) / distance;
        dz = (approach * forwardZ + strafe * forwardX) / distance;
      }

      const threatened = enemies.some((enemy) => (
        enemy.ai?.t >= style.dodgeDelay && dangerAt(player.x, player.z, enemy) > 0.2
      ));
      const surrounded = enemies.filter((enemy) => Math.hypot(enemy.x - player.x, enemy.z - player.z) < 3.4).length >= 3;
      const shouldDodge = !transit && !dodge.active && dodge.cooldownLeft <= 0 && (threatened || surrounded);
      const move = transit || chooseMovement(player, dx, dz, shouldDodge ? 3.9 : 1.35, enemies, colliders, game.level.hazards || [], shouldDodge, game.level.zones[region]);
      const reload = !switchWeapon && !weapon.reloading && !weapon.charging &&
        (weapon.magazine === 0 || (weapon.id === 'pulseRifle' && weapon.magazine <= 8 && !visible));
      const aligned = visible && aimError(camera, target) < style.fireCone;
      const canFire = aligned && !reload && !switchWeapon && !arsenal.switching && !weapon.reloading;
      const mode = WEAPONS[weapon.id].fireMode;
      let fire = canFire;
      if (mode === 'semi') fire = canFire && weapon.cooldown <= dt;
      if (mode === 'charge') {
        // 蓄力后维持扳机，准星对齐且蓄满才松开。
        fire = weapon.charging
          ? !weapon.chargeFull || (visible && !aligned)
          : canFire && weapon.cooldown <= dt;
      }

      let throwGrenade = false;
      if (grenade.ready && aligned && closestVisible <= 18) {
        const group = enemies.filter((enemy) => Math.hypot(enemy.x - target.x, enemy.z - target.z) < 5);
        if (group.length >= 2 || target.kind === 'gunner' || target.kind === 'roller') {
          predictGrenade(player, camera, colliders, entities, preview);
          throwGrenade = preview.landed && group.some((enemy) =>
            Math.hypot(enemy.x - preview.land.x, enemy.z - preview.land.z) < CONFIG.grenade.blastRadius - 0.5);
        }
      }
      return {
        ...moveToward(move.x, move.z, yaw),
        aimYaw: yaw,
        aimPitch: pitch,
        aim: !transit && visible && !threatened && closestVisible >= 6,
        fire,
        firePressed: mode === 'semi' && fire,
        reload,
        weaponSlot: switchWeapon ? WEAPON_ORDER.indexOf(desiredWeapon) + 1 : 0,
        grenadeReleased: throwGrenade,
        dodge: shouldDodge && Boolean(move.x || move.z),
        aspect,
      };
    },
  };
}
