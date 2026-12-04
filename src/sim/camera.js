/**
 * 第三人称越肩相机（逻辑层）。
 *
 * 相机是规则的一部分：它决定准星指向哪里，所以位置在逻辑层用纯数学算出来，
 * 表现层只负责把这个结果贴到 three.js 相机上。
 *
 *   期望位置 = 角色脚底 + 向上 up − 瞄准方向 × back + 右向量 × right
 *   视线落点 = 角色脚底 + 向上 up + 瞄准方向 × lookAhead
 *
 * 防穿墙：从角色身体中心向期望位置打一条「膨胀射线」，
 * 命中墙体就把相机沿连线拉近到墙前；墙体按无限高处理，相机不会越过墙顶看到墙外。
 */

import { CONFIG } from './config.js';
import { raycast } from './collision.js';

/**
 * 瞄准方向（单位向量）。yaw = 0、pitch = 0 时指向 -Z（关卡推进方向）；
 * yaw 增大向左转，pitch 为正抬头。
 */
export function aimDirection(yaw, pitch, out = { x: 0, y: 0, z: 0 }) {
  const cp = Math.cos(pitch);
  out.x = -Math.sin(yaw) * cp;
  out.y = Math.sin(pitch);
  out.z = -Math.cos(yaw) * cp;
  return out;
}

const _dir = { x: 0, y: 0, z: 0 };
const _rayDir = { x: 0, y: 0, z: 0 };
const _origin = { x: 0, y: 0, z: 0 };

/**
 * @param {number} aspect 画面宽高比；小于 1（竖窗口）时自动拉远并加大 FOV
 * @returns {{fov: number, distanceScale: number}} 该宽高比下的 FOV（度）与距离倍数
 */
export function portraitProfile(aspect) {
  const cam = CONFIG.camera;
  const t =
    aspect >= 1
      ? 0
      : Math.min(1, (1 - aspect) / (1 - cam.portraitAspectRef));
  return {
    fov: cam.baseFovDeg + (cam.portraitFovDeg - cam.baseFovDeg) * t,
    distanceScale: 1 + (cam.portraitDistanceScale - 1) * t,
  };
}

/** 沿主角到机位的视线收回相机，保持离墙与地面有余量。 */
function unobstructedDistance(ox, oy, oz, dx, dy, dz, length, colliders, minHeight) {
  const cam = CONFIG.camera;
  _origin.x = ox;
  _origin.y = oy;
  _origin.z = oz;
  _rayDir.x = dx / length;
  _rayDir.y = dy / length;
  _rayDir.z = dz / length;

  const hit = raycast(_origin, _rayDir, colliders, cam.radius, { infiniteWalls: true });
  let distance = hit < length ? Math.max(0, hit - cam.wallMargin) : length;
  if (dy < 0 && oy + dy * distance / length < minHeight) {
    distance = Math.min(distance, (minHeight - oy) * length / dy);
  }
  return distance;
}

/** 越肩高度，包含 Boss 战为地面预警留出的额外空间。 */
export function cameraHeight(aimBlend, distanceScale) {
  const { camera, weapon } = CONFIG;
  return (camera.up + (weapon.ads.up - camera.up) * aimBlend) * distanceScale +
    CONFIG.boss.cameraHeightBoost * (distanceScale - 1) / (CONFIG.boss.cameraDistanceScale - 1);
}

/**
 * 解算相机位置与视线落点。
 *
 * @param {number} px 玩家 x
 * @param {number} pz 玩家 z
 * @param {number} yaw 瞄准偏航角
 * @param {number} pitch 瞄准俯仰角
 * @param {number} aspect 画面宽高比
 * @param {Array} colliders 当前生效的碰撞体
 * @param {object} out 结果写入这里：{x,y,z,tx,ty,tz,fov,distance}
 * @param {number} [aimBlend] 精确瞄准的过渡量 0..1（0 = 普通越肩，1 = 完全拉近）
 * @param {number} [baseFov] 玩家设定的基础视野
 * @param {number} [distanceScale] Boss 战相机的距离倍率
 */
export function computeCamera(px, pz, yaw, pitch, aspect, colliders, out, aimBlend = 0, baseFov = CONFIG.camera.baseFovDeg, distanceScale = 1) {
  const cam = CONFIG.camera;
  const ads = CONFIG.weapon.ads;
  const profile = portraitProfile(aspect);
  const dir = aimDirection(yaw, pitch, _dir);
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);

  const k = aimBlend < 0 ? 0 : aimBlend > 1 ? 1 : aimBlend;
  const scale = profile.distanceScale * distanceScale;
  const back = (cam.back + (ads.back - cam.back) * k) * scale;
  const right = (cam.right + (ads.right - cam.right) * k) * distanceScale;
  const up = cameraHeight(k, distanceScale);

  // 期望相机位置（没有遮挡时）
  const wantX = px - dir.x * back + rightX * right;
  const bossFraming = (distanceScale - 1) / (CONFIG.boss.cameraDistanceScale - 1);
  const heightFloor = cam.minHeight + (2.6 - cam.minHeight) * bossFraming;
  const wantY = bossFraming > 0 ? Math.max(heightFloor, up - dir.y * back) : up - dir.y * back;
  const wantZ = pz - dir.z * back + rightZ * right;

  // 视线落点：瞄准方向上角色前方的点
  out.tx = px + dir.x * cam.lookAhead;
  out.ty = up + dir.y * cam.lookAhead;
  out.tz = pz + dir.z * cam.lookAhead;

  const oy = cam.rayStartHeight;
  let dx = wantX - px;
  let dy = wantY - oy;
  let dz = wantZ - pz;
  let length = Math.hypot(dx, dy, dz);
  let distance = length > 1e-6
    ? unobstructedDistance(px, oy, pz, dx, dy, dz, length, colliders, cam.minHeight)
    : 0;

  if (bossFraming > 0 && distance < 3) {
    // 贴墙时先试另一侧肩位，再试上方机位，避免相机缩进机体。
    for (const shoulder of [-right, 0]) {
      const rear = shoulder ? back : back * 0.24;
      const x = -dir.x * rear + rightX * shoulder;
      const y = Math.max(heightFloor, up - dir.y * rear + (shoulder ? 0 : 1.8)) - oy;
      const z = -dir.z * rear + rightZ * shoulder;
      const candidateLength = Math.hypot(x, y, z);
      const candidate = unobstructedDistance(px, oy, pz, x, y, z, candidateLength, colliders, cam.minHeight);
      if (candidate <= distance + 0.25) continue;
      dx = x;
      dy = y;
      dz = z;
      length = candidateLength;
      distance = candidate;
      if (distance >= 3) break;
    }
  }

  const frac = length > 1e-6 ? distance / length : 0;
  out.x = px + dx * frac;
  out.y = oy + dy * frac;
  out.z = pz + dz * frac;
  const fov = (profile.fov + baseFov - cam.baseFovDeg) * (1 + (ads.fovFactor - 1) * k);
  out.fov = fov + 5 * bossFraming;
  out.distance = distance;
  return out;
}

/** 把角度折回 (-π, π] */
export function wrapAngle(a) {
  const twoPi = Math.PI * 2;
  let r = a % twoPi;
  if (r > Math.PI) r -= twoPi;
  else if (r <= -Math.PI) r += twoPi;
  return r;
}

/** 从 from 转到 to 的最短角度差，范围 (-π, π] */
export function angleDelta(from, to) {
  return wrapAngle(to - from);
}

/** 角度插值（走最短弧） */
export function lerpAngle(from, to, t) {
  return from + angleDelta(from, to) * t;
}
