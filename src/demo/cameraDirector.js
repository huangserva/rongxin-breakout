import { raycast } from '../sim/collision.js';
import { EVENT } from '../sim/events.js';
import { isActiveEnemy } from '../input/aimMath.js';

const ACTIONS = new Set([EVENT.FIRE, EVENT.EXPLOSION, EVENT.ENEMY_ATTACK, EVENT.ENEMY_FIRE]);

/** 只改变画面机位。射击仍沿逻辑层原有的越肩相机计算。 */
export function createCameraDirector(mode, getColliders) {
  let elapsed = 0;
  let sinceCut = 0;
  let cut = 0;
  let atAction = false;
  let offset;
  let fov;

  return {
    handleEvents(events) {
      atAction = events.some((event) => ACTIONS.has(event.type));
    },
    apply(camera, state, alpha, dt) {
      elapsed += dt;
      sinceCut += dt;
      if (mode === 'cine' && (sinceCut >= 6 || (sinceCut >= 3.5 && atAction))) {
        cut = (cut + 1) % 3;
        sinceCut = 0;
      }

      const p = state.player;
      const focus = {
        x: p.prevX + (p.x - p.prevX) * alpha,
        y: 1.2,
        z: p.prevZ + (p.z - p.prevZ) * alpha,
      };
      const vertical = camera.aspect < 1;
      let angle = elapsed * 0.27;
      let height = 1.6;
      let radius = vertical ? 7.2 : 6.2;
      let lens = 44;
      if (mode === 'top' || (mode === 'cine' && cut === 2)) {
        height = vertical ? 14 : 12;
        radius = 5.8;
        angle = 0.55;
        lens = 48;
      } else if (mode === 'cine' && cut === 1) {
        let closest = Infinity;
        for (const enemy of state.entities) {
          if (!isActiveEnemy(enemy)) continue;
          const dx = enemy.x - focus.x;
          const dz = enemy.z - focus.z;
          const distance = Math.hypot(dx, dz);
          if (distance >= closest) continue;
          angle = Math.atan2(dz, dx);
          closest = distance;
        }
        height = 2.8;
        radius = vertical ? 9 : 8;
        lens = 40;
      }

      const desired = { x: Math.cos(angle) * radius, y: height, z: Math.sin(angle) * radius };
      if (!offset) offset = { ...desired };
      if (fov === undefined) fov = lens;
      const blend = 1 - Math.exp(-dt * 4.2);
      offset.x += (desired.x - offset.x) * blend;
      offset.y += (desired.y - offset.y) * blend;
      offset.z += (desired.z - offset.z) * blend;
      fov += (lens - fov) * blend;

      const distance = Math.hypot(offset.x, offset.y, offset.z);
      if (distance < 0.8) return;
      const dir = { x: offset.x / distance, y: offset.y / distance, z: offset.z / distance };
      const hit = raycast(focus, dir, getColliders(), 0.18, { infiniteWalls: true });
      const safeDistance = Math.min(distance, hit - 0.22);
      if (safeDistance < 1.25) return; // 空间太窄时沿用已处理避障的越肩机位。

      camera.position.set(focus.x + dir.x * safeDistance, focus.y + dir.y * safeDistance, focus.z + dir.z * safeDistance);
      camera.lookAt(focus.x, focus.y + (vertical ? 0.9 : 0.35), focus.z);
      camera.fov = fov;
      camera.updateProjectionMatrix();
    },
  };
}
