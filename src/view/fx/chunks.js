/**
 * 刚体碎块系统：抛壳、橙色碎屑、靶机碎片。
 *
 * 一个系统 = 一个 InstancedMesh（1 次绘制调用），固定容量，槽位只复用。
 * 物理是简化版：重力 + 匀速自旋，落到「所在位置的支撑面」上弹一下，然后停住，等寿命到了消失。
 * 没有互相碰撞，也不和玩家碰撞 —— 弹壳和碎片只是「看着像那么回事」。
 *
 * 支撑面高度由外面传进来的 surfaceAt(x, z, y) 决定：它返回该点下方、低于 y 的最高平面。
 */

import * as THREE from 'three';

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _dq = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _axis = new THREE.Vector3();

/**
 * @param {object} options
 * @param {THREE.BufferGeometry} options.geometry
 * @param {THREE.Material} options.material
 * @param {number} options.capacity
 * @param {boolean} [options.castShadow]
 * @param {string} [options.name]
 */
export function createChunkSystem({ geometry, material, capacity, castShadow = false, name = 'chunks' }) {
  const n = Math.max(1, capacity | 0);
  const mesh = new THREE.InstancedMesh(geometry, material, n);
  mesh.name = name;
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  const pos = new Float32Array(n * 3);
  const vel = new Float32Array(n * 3);
  const quat = new Float32Array(n * 4);
  const spin = new Float32Array(n * 3);
  const scale = new Float32Array(n);
  /** 碎块半径：落地时球心停在支撑面上方这么多 */
  const radius = new Float32Array(n);
  const age = new Float32Array(n);
  const life = new Float32Array(n);
  /** 0 = 在飞，1 = 已经弹过一次，2 = 停住 */
  const phase = new Uint8Array(n);
  const alive = new Uint8Array(n);
  /** 刚生成、还没被 update 过的碎块：生成它的那一帧不积分 */
  const fresh = new Uint8Array(n);
  let cursor = 0;
  let active = 0;

  return {
    mesh,
    capacity: n,

    /**
     * @param {object} o
     * @param {number} o.x @param {number} o.y @param {number} o.z 初始位置
     * @param {number} [o.vx] @param {number} [o.vy] @param {number} [o.vz] 初速度
     * @param {number} [o.spinX] @param {number} [o.spinY] @param {number} [o.spinZ] 自旋角速度（弧度/秒）
     * @param {number} [o.scale] @param {number} [o.radius] @param {number} [o.life]
     */
    spawn(o) {
      let i = -1;
      for (let k = 0; k < n; k++) {
        const j = (cursor + k) % n;
        if (!alive[j]) {
          i = j;
          break;
        }
      }
      if (i < 0) {
        // 池满：顶掉最老的那一块（游标指向的槽位）
        i = cursor;
      }
      cursor = (i + 1) % n;
      alive[i] = 1;
      pos[i * 3] = o.x;
      pos[i * 3 + 1] = o.y;
      pos[i * 3 + 2] = o.z;
      vel[i * 3] = o.vx ?? 0;
      vel[i * 3 + 1] = o.vy ?? 0;
      vel[i * 3 + 2] = o.vz ?? 0;
      _q.setFromEuler(new THREE.Euler(o.rotX ?? 0, o.rotY ?? 0, o.rotZ ?? 0));
      quat[i * 4] = _q.x;
      quat[i * 4 + 1] = _q.y;
      quat[i * 4 + 2] = _q.z;
      quat[i * 4 + 3] = _q.w;
      spin[i * 3] = o.spinX ?? 0;
      spin[i * 3 + 1] = o.spinY ?? 0;
      spin[i * 3 + 2] = o.spinZ ?? 0;
      scale[i] = o.scale ?? 1;
      radius[i] = o.radius ?? 0.01;
      age[i] = 0;
      life[i] = o.life ?? 2;
      phase[i] = 0;
      fresh[i] = 1;
      return i;
    },

    clear() {
      alive.fill(0);
      fresh.fill(0);
      mesh.count = 0;
      active = 0;
    },

    get active() {
      return active;
    },

    /**
     * @param {number} dt
     * @param {(x: number, z: number, y: number) => number} surfaceAt 支撑面高度
     */
    update(dt, surfaceAt) {
      let w = 0;
      for (let i = 0; i < n; i++) {
        if (!alive[i]) continue;
        // 刚抛出的那一帧不积分（理由同 particles.js：新碎块不该在生成它的这一帧就走一整帧）。
        // 用独立标记而不是 age === 0：否则这一帧写回 0，下一帧又被当成刚生成，弹壳会悬在半空。
        const isFresh = fresh[i] === 1;
        fresh[i] = 0;
        const a = isFresh ? 0 : age[i] + dt;
        if (a >= life[i]) {
          alive[i] = 0;
          continue;
        }
        age[i] = a;
        const i3 = i * 3;
        const i4 = i * 4;

        if (phase[i] !== 2 && !isFresh) {
          vel[i3 + 1] -= 9.8 * dt;
          pos[i3] += vel[i3] * dt;
          pos[i3 + 1] += vel[i3 + 1] * dt;
          pos[i3 + 2] += vel[i3 + 2] * dt;

          const wx = spin[i3];
          const wy = spin[i3 + 1];
          const wz = spin[i3 + 2];
          const wl = Math.hypot(wx, wy, wz);
          if (wl > 1e-4) {
            _axis.set(wx / wl, wy / wl, wz / wl);
            _dq.setFromAxisAngle(_axis, wl * dt);
            _q.set(quat[i4], quat[i4 + 1], quat[i4 + 2], quat[i4 + 3]);
            _q.premultiply(_dq);
            quat[i4] = _q.x;
            quat[i4 + 1] = _q.y;
            quat[i4 + 2] = _q.z;
            quat[i4 + 3] = _q.w;
          }

          const floor = surfaceAt(pos[i3], pos[i3 + 2], pos[i3 + 1]) + radius[i];
          if (pos[i3 + 1] <= floor && vel[i3 + 1] < 0) {
            pos[i3 + 1] = floor;
            if (phase[i] === 0 && vel[i3 + 1] < -0.6) {
              // 弹一下
              vel[i3 + 1] = -vel[i3 + 1] * 0.38;
              vel[i3] *= 0.55;
              vel[i3 + 2] *= 0.55;
              spin[i3] *= 0.5;
              spin[i3 + 1] *= 0.5;
              spin[i3 + 2] *= 0.5;
              phase[i] = 1;
            } else {
              vel[i3] = 0;
              vel[i3 + 1] = 0;
              vel[i3 + 2] = 0;
              phase[i] = 2;
            }
          }
        }

        _p.set(pos[i3], pos[i3 + 1], pos[i3 + 2]);
        _q.set(quat[i4], quat[i4 + 1], quat[i4 + 2], quat[i4 + 3]);
        // 最后 0.25 秒缩到 0，消失得不突兀
        const left = life[i] - a;
        const s = scale[i] * (left < 0.25 ? left / 0.25 : 1);
        _s.set(s, s, s);
        _m.compose(_p, _q, _s);
        mesh.setMatrixAt(w, _m);
        w += 1;
      }
      active = w;
      mesh.count = w;
      if (w > 0) mesh.instanceMatrix.needsUpdate = true;
    },

    dispose() {
      mesh.dispose();
    },
  };
}
