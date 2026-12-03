/**
 * 瞬时点光池：枪口闪光、命中光斑、爆炸照明。
 *
 * 关键约束：灯的数量必须固定。three.js 把「场景里有几盏点光」编译进每个材质的着色器，
 * 数量一变全部材质都要重新编译（几十毫秒的卡顿）。所以这里的灯从创建起就一直在场景里，
 * 平时强度为 0，用的时候只是把强度拉起来、再按时间衰减回 0。
 *
 * 不投影：瞬时光只负责「照亮主角和附近地面墙面」，阴影留给主光。
 */

import * as THREE from 'three';

export function createLightPool({ scene, count = 3 }) {
  const slots = [];
  for (let i = 0; i < count; i++) {
    const light = new THREE.PointLight(0xffffff, 0, 10, 2);
    light.name = `fxLight${i}`;
    light.castShadow = false;
    scene.add(light);
    slots.push({ light, peak: 0, duration: 0.06, age: 0, fresh: false });
  }

  return {
    slots,

    /**
     * 闪一下。池里的灯都在忙时顶掉当前最暗的那盏。
     * @param {number} x
     * @param {number} y
     * @param {number} z
     * @param {number} color
     * @param {number} intensity 峰值强度（坎德拉）
     * @param {number} duration 持续时间（秒）
     * @param {number} distance 照射距离（米）
     */
    flash(x, y, z, color, intensity, duration, distance) {
      let target = slots[0];
      for (const slot of slots) {
        const current = slot.age >= slot.duration ? 0 : slot.light.intensity;
        const best = target.age >= target.duration ? 0 : target.light.intensity;
        if (current < best) target = slot;
      }
      target.light.position.set(x, y, z);
      target.light.color.setHex(color);
      target.light.distance = distance;
      target.light.intensity = intensity;
      target.peak = intensity;
      target.duration = duration;
      target.age = 0;
      // 闪的这一帧保持满亮度：事件在推进逻辑之后才分发，同一帧的 update 不应该立刻衰减
      target.fresh = true;
    },

    /** @param {number} dt */
    update(dt) {
      for (const slot of slots) {
        if (slot.age >= slot.duration) {
          if (slot.light.intensity !== 0) slot.light.intensity = 0;
          continue;
        }
        if (slot.fresh) {
          slot.fresh = false;
          continue;
        }
        slot.age += dt;
        const k = Math.max(0, 1 - slot.age / slot.duration);
        slot.light.intensity = slot.peak * k * k;
      }
    },

    /** 全部熄灭（切场景 / 截图冻结前用） */
    clear() {
      for (const slot of slots) {
        slot.age = slot.duration;
        slot.fresh = false;
        slot.light.intensity = 0;
      }
    },

    dispose() {
      for (const slot of slots) {
        scene.remove(slot.light);
        slot.light.dispose();
      }
    },
  };
}
