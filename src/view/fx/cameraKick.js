/**
 * 镜头后坐：每发开火时相机沿视线方向短促后推再回弹，外加很小的随机震动。
 *
 * 三个要求：连射时累加但有上限；停火后快速回稳；不要让画面晕。
 * 做法：
 *   - 后推量是一个带阻尼的弹簧（冲量进速度，速度带位置），一发给一次冲量，弹回 0 附近；
 *     上限 0.12 米 —— 连射 9 发/秒时稳态大约停在上限的一半，不会一直往后堆。
 *   - 震动是角度偏移（不是位置），幅度上限 0.2 度，衰减时间常数 0.05 秒，
 *     所以每发的「抖」都在下一发到来之前基本消失。
 *   - 随机数用固定种子，截图场景可复现。
 */

import * as THREE from 'three';

const MAX_BACK = 0.12;
/** 后推弹簧：刚度与阻尼（临界阻尼附近，回弹一次到位不反复晃） */
const SPRING_K = 260;
const SPRING_C = 30;
/** 每发的后推冲量（米/秒） */
const BACK_IMPULSE = 0.95;
/** 震动角度上限（弧度，0.0035 ≈ 0.2 度） */
const MAX_SHAKE = 0.0035;
/** 每发加的震动幅度（弧度） */
const SHAKE_PER_SHOT = 0.0022;
/** 震动衰减时间常数（秒） */
const SHAKE_DECAY = 0.05;

function makeRand(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const _dir = new THREE.Vector3();

export function createCameraKick() {
  const rand = makeRand(0x5eed1234);
  let back = 0;
  let backVel = 0;
  let shakeAmp = 0;
  let shakeX = 0;
  let shakeY = 0;

  return {
    /** 开火一发：给后推一个冲量，并加一点震动 */
    kick(scale = 1) {
      backVel += BACK_IMPULSE * scale;
      shakeAmp = Math.min(MAX_SHAKE, shakeAmp + SHAKE_PER_SHOT * scale);
      // 新的震动方向：幅度之内随机
      const a = rand() * Math.PI * 2;
      shakeX = Math.cos(a) * shakeAmp;
      shakeY = Math.sin(a) * shakeAmp;
    },

    /** 爆炸等更强的冲击 */
    punch(scale) {
      backVel += BACK_IMPULSE * scale;
      shakeAmp = Math.min(MAX_SHAKE * 1.6, shakeAmp + SHAKE_PER_SHOT * scale);
      const a = rand() * Math.PI * 2;
      shakeX = Math.cos(a) * shakeAmp;
      shakeY = Math.sin(a) * shakeAmp;
    },

    /** @param {number} dt */
    update(dt) {
      // 弹簧：半隐式积分，小步长更稳
      const steps = dt > 0.02 ? Math.ceil(dt / 0.01) : 1;
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        backVel += (-SPRING_K * back - SPRING_C * backVel) * h;
        back += backVel * h;
      }
      if (back > MAX_BACK) {
        back = MAX_BACK;
        if (backVel > 0) backVel = 0;
      } else if (back < -MAX_BACK * 0.5) {
        back = -MAX_BACK * 0.5;
        if (backVel < 0) backVel = 0;
      }
      if (Math.abs(back) < 1e-5 && Math.abs(backVel) < 1e-4) {
        back = 0;
        backVel = 0;
      }

      const k = Math.exp(-dt / SHAKE_DECAY);
      shakeAmp *= k;
      shakeX *= k;
      shakeY *= k;
      if (shakeAmp < 1e-5) {
        shakeAmp = 0;
        shakeX = 0;
        shakeY = 0;
      }
    },

    /**
     * 叠加到已经摆好的相机上（必须在 lookAt 之后调用）。
     * @param {THREE.PerspectiveCamera} camera
     */
    apply(camera) {
      if (back !== 0) {
        camera.getWorldDirection(_dir);
        camera.position.addScaledVector(_dir, -back);
      }
      if (shakeX !== 0 || shakeY !== 0) {
        camera.rotateX(shakeX);
        camera.rotateY(shakeY);
      }
    },

    /** 当前状态（调试 / 截图报告用） */
    state() {
      return { back, backVel, shakeAmp };
    },

    reset() {
      back = 0;
      backVel = 0;
      shakeAmp = 0;
      shakeX = 0;
      shakeY = 0;
    },
  };
}
