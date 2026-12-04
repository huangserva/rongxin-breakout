import { aimDirection, cameraHeight, portraitProfile } from '../sim/camera.js';
import { CONFIG } from '../sim/config.js';
import { hasLineOfSight } from '../sim/ray.js';

/** 把世界方向换算为相对瞄准方向的输入。 */
export function moveToward(dx, dz, yaw = 0) {
  const len = Math.hypot(dx, dz) || 1;
  const x = dx / len;
  const z = dz / len;
  return {
    moveX: Math.cos(yaw) * x - Math.sin(yaw) * z,
    moveZ: -Math.sin(yaw) * x - Math.cos(yaw) * z,
  };
}

/** 迭代补偿越肩相机的水平偏移、俯仰和瞄准拉近。 */
export function aimAtPoint(player, tx, ty, tz, aspect = 16 / 9, iterations = 12, distanceScale = 1) {
  const cam = CONFIG.camera;
  const ads = CONFIG.weapon.ads;
  const k = player.aimBlend;
  const back = (cam.back + (ads.back - cam.back) * k) * portraitProfile(aspect).distanceScale * distanceScale;
  const right = (cam.right + (ads.right - cam.right) * k) * distanceScale;
  const up = cameraHeight(k, distanceScale);
  const length = cam.lookAhead + back;
  const norm = Math.hypot(length, right);
  const dir = {};
  let yaw = Math.atan2(player.x - tx, player.z - tz);
  let pitch = Math.atan2(ty - up, Math.hypot(tx - player.x, tz - player.z));

  for (let i = 0; i < iterations; i++) {
    aimDirection(yaw, pitch, dir);
    const dx = tx - player.x + dir.x * back - Math.cos(yaw) * right;
    const dy = ty - up + dir.y * back;
    const dz = tz - player.z + dir.z * back + Math.sin(yaw) * right;
    const distance = Math.hypot(dx, dy, dz);
    if (distance < 1e-9) break;

    const sinPitch = Math.max(-1, Math.min(1, (dy * norm) / (distance * length)));
    const forward = Math.sqrt(1 - sinPitch * sinPitch) * length;
    yaw = Math.atan2(-dx * forward + right * dz, -dz * forward - right * dx);
    pitch = Math.asin(sinPitch);
  }
  return { aimYaw: yaw, aimPitch: pitch };
}

export const enemyCenterY = (enemy) => enemy.y + enemy.height * 0.5;
export const isActiveEnemy = (enemy) => enemy.alive && enemy.faction === 'enemy';

export function canSeeEnemy(camera, enemy, colliders) {
  return hasLineOfSight(camera.x, camera.y, camera.z, enemy.x, enemyCenterY(enemy), enemy.z, colliders);
}

/** 准星射线与目标中心的夹角，单位是弧度。 */
export function aimError(camera, enemy) {
  const fx = camera.tx - camera.x;
  const fy = camera.ty - camera.y;
  const fz = camera.tz - camera.z;
  const dx = enemy.x - camera.x;
  const dy = enemyCenterY(enemy) - camera.y;
  const dz = enemy.z - camera.z;
  const dot = (fx * dx + fy * dy + fz * dz) / (Math.hypot(fx, fy, fz) * Math.hypot(dx, dy, dz));
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}
