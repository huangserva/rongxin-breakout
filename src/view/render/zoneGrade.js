import * as THREE from 'three';
import { EVENT } from '../../sim/events.js';
import { isPlayerKill } from '../fx/impact.js';

// 色乘、饱和度、对比度、暗角。亮度差由环境曝光层主导。
const GRADE = {
  A: [0.89, 1.02, 1.15, 0.96, 1.02, 0.19],
  B: [1.14, 1.015, 0.79, 1.10, 1.04, 0.20],
  C: [0.87, 1.07, 1.09, 1.065, 1.03, 0.23],
  alarm: [1.15, 0.98, 1.035, 1.08, 1.04, 0.24],
};

export function createZoneGrade() {
  const current = GRADE.A.slice();
  const screen = new THREE.Vector3();
  const point = new THREE.Vector3();
  const fx = { pulse: 0, radial: 0, heat: 0, heatX: 0.5, heatY: 0.5 };
  let initialized = false;
  let alert = false;
  let burst = 0;
  let sweep = 0;
  let wave = 0;

  return {
    setAlert(value) { alert = value; },
    events(events, state) {
      let kills = 0;
      for (const event of events) {
        if (event.type === EVENT.RESTART) burst = sweep = wave = 0;
        if (isPlayerKill(event)) {
          kills += 1;
          if (event.elite) burst = Math.max(burst, 0.82);
        }
        if (event.type === EVENT.BOSS_PHASE || event.type === EVENT.BOSS_DEFEATED) burst = 1;
        if (event.type === EVENT.HURT) sweep = Math.max(sweep, 0.28);
        if (event.type === EVENT.DODGE) sweep = Math.max(sweep, 0.4);
        if (event.type === EVENT.FIRE && event.weaponId === 'railCannon') sweep = Math.max(sweep, 0.75);
        if (event.type === EVENT.EXPLOSION || event.type === EVENT.GRENADE_EXPLODE) {
          const range = Math.hypot(event.x - state.player.x, event.z - state.player.z);
          const gain = Math.max(0, 1 - range / 26);
          if (gain > wave) {
            wave = gain;
            point.set(event.x, event.y ?? 0.5, event.z);
          }
          burst = Math.max(burst, gain * 0.55);
        }
      }
      if (kills > 0) burst = Math.max(burst, kills > 1 ? 0.72 : 0.28);
    },
    update(post, zone, camera, dt, quality, motion) {
      const id = zone === 'AB' ? 'A' : zone === 'BC' ? 'B' : zone;
      const target = id === 'C' && alert ? GRADE.alarm : GRADE[id] ?? GRADE.A;
      const blend = initialized ? 1 - Math.exp(-3.2 * dt) : 1;
      initialized = true;
      for (let i = 0; i < current.length; i++) current[i] += (target[i] - current[i]) * blend;
      post.setGrade(current);
      const high = quality === 'high';
      if (high && wave > 0) screen.copy(point).project(camera);
      fx.heatX = screen.x * 0.5 + 0.5;
      fx.heatY = screen.y * 0.5 + 0.5;
      fx.heat = high && screen.z > -1 && screen.z < 1 ? wave * motion : 0;
      fx.radial = quality !== 'low' ? sweep * motion : 0;
      fx.pulse = burst * (0.45 + 0.55 * motion);
      post.setImpact(fx);
      burst = Math.max(0, burst - dt * 3.7);
      sweep = Math.max(0, sweep - dt * 5.2);
      wave = Math.max(0, wave - dt * 2.3);
    },
  };
}
