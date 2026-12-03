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

/**
 * 强震屏（爆炸、受伤）：trauma 模型 —— trauma 累加到 1 为满，
 * 角度偏移 = trauma² × MAX_TRAUMA_SHAKE，trauma 每秒线性衰减 TRAUMA_DECAY。
 * 用平方是为了让小冲击几乎不抖、大冲击才明显。
 */
const MAX_TRAUMA_SHAKE = 0.034;
/** FOV 外扩的弹簧（轨道炮发射瞬间外扩后回弹）：刚度与阻尼 */
const FOV_SPRING_K = 190;
const FOV_SPRING_C = 20;
const FOV_MAX = 6;
/** trauma 每秒衰减多少（1 → 0 大约 0.55 秒） */
const TRAUMA_DECAY = 1.8;
/** 震动的方向每这么久重新随机一次（秒）：太短会变成高频闪烁 */
const TRAUMA_RESAMPLE = 1 / 28;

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
  /** 强震屏：trauma（0..1）与当前这一下的方向 */
  let trauma = 0;
  let traumaX = 0;
  let traumaY = 0;
  let traumaTimer = 0;
  /** FOV 偏移（度）与它的速度 */
  let fov = 0;
  let fovVel = 0;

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

    /**
     * 强震屏（爆炸、玩家受伤）：amount 0..1，累加后有上限。
     * @param {number} amount
     */
    shake(amount) {
      if (!(amount > 0)) return;
      trauma = Math.min(1, trauma + amount);
      traumaTimer = 0; // 立刻换一个方向，第一帧就有反应
    },

    /**
     * FOV 瞬间外扩 `degrees` 度后回弹（轨道炮发射）。
     * 偏移叠加在逻辑层给的 FOV 上：逻辑层每帧会把 camera.fov 写回基准值，
     * 这里再把偏移加上去，所以只需要在 apply 里加一次、下一帧自然会还原。
     */
    fovPunch(degrees) {
      fovVel += degrees * 46;
    },

    /** @param {number} dt */
    update(dt) {
      // FOV 弹簧
      const fovSteps = dt > 0.02 ? Math.ceil(dt / 0.01) : 1;
      const fh = dt / fovSteps;
      for (let i = 0; i < fovSteps; i++) {
        fovVel += (-FOV_SPRING_K * fov - FOV_SPRING_C * fovVel) * fh;
        fov += fovVel * fh;
      }
      if (fov > FOV_MAX) {
        fov = FOV_MAX;
        if (fovVel > 0) fovVel = 0;
      } else if (fov < -FOV_MAX * 0.5) {
        fov = -FOV_MAX * 0.5;
        if (fovVel < 0) fovVel = 0;
      }
      if (Math.abs(fov) < 1e-4 && Math.abs(fovVel) < 1e-3) {
        fov = 0;
        fovVel = 0;
      }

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

      // 强震屏：trauma 线性衰减，方向每隔 TRAUMA_RESAMPLE 秒换一次
      if (trauma > 0) {
        trauma = Math.max(0, trauma - TRAUMA_DECAY * dt);
        traumaTimer -= dt;
        if (traumaTimer <= 0) {
          traumaTimer += TRAUMA_RESAMPLE;
          const a = rand() * Math.PI * 2;
          const amp = trauma * trauma * MAX_TRAUMA_SHAKE;
          traumaX = Math.cos(a) * amp;
          traumaY = Math.sin(a) * amp;
        } else {
          // trauma 变小时幅度跟着缩，方向不换（避免抖动方向每帧乱跳）
          const amp = trauma * trauma * MAX_TRAUMA_SHAKE;
          const len = Math.hypot(traumaX, traumaY);
          if (len > 1e-6) {
            const s = amp / len;
            traumaX *= s;
            traumaY *= s;
          }
        }
        if (trauma === 0) {
          traumaX = 0;
          traumaY = 0;
        }
      }
    },

    /**
     * 叠加到已经摆好的相机上（必须在 lookAt 之后调用）。
     * @param {THREE.PerspectiveCamera} camera
     */
    apply(camera, scale = 1) { // [ui-audio]
      if (back !== 0) {
        camera.getWorldDirection(_dir);
        camera.position.addScaledVector(_dir, -back * scale);
      }
      if (shakeX !== 0 || shakeY !== 0) {
        camera.rotateX(shakeX * scale);
        camera.rotateY(shakeY * scale);
      }
      if (fov !== 0) {
        camera.fov += fov * scale;
        camera.updateProjectionMatrix();
      }
      if (traumaX !== 0 || traumaY !== 0) {
        camera.rotateX(traumaX * scale);
        camera.rotateY(traumaY * scale);
        // 强震屏带一点前后位移，爆炸的「冲击感」才出来
        camera.getWorldDirection(_dir);
        camera.position.addScaledVector(_dir, -trauma * trauma * 0.06 * scale);
      }
    },

    /** 当前状态（调试 / 截图报告用） */
    state() {
      return { back, backVel, shakeAmp, trauma, fov };
    },

    reset() {
      back = 0;
      backVel = 0;
      shakeAmp = 0;
      shakeX = 0;
      shakeY = 0;
      trauma = 0;
      traumaX = 0;
      traumaY = 0;
      traumaTimer = 0;
      fov = 0;
      fovVel = 0;
    },
  };
}
