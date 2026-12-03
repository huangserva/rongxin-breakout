/**
 * 输入层：把键盘鼠标整理成一个普通对象交给逻辑层。
 *
 * 逻辑层不知道输入来自键盘还是手柄还是脚本：它只认
 *   { moveX, moveZ, aimYaw, aimPitch, fire, aim, dodge, reload, aspect }
 *
 * 这一层是唯一碰 window / document 事件的地方。
 */

import { CONFIG, AIM_PITCH_MIN, AIM_PITCH_MAX } from '../sim/config.js';

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function wrapAngle(a) {
  const twoPi = Math.PI * 2;
  let r = a % twoPi;
  if (r > Math.PI) r -= twoPi;
  else if (r <= -Math.PI) r += twoPi;
  return r;
}

const MOVE_KEYS = {
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
};

/**
 * @param {HTMLCanvasElement} canvas 点击它进入指针锁定
 * @param {{yaw?: number, pitch?: number, sensitivity?: number}} [options]
 */
export function createInput(canvas, options = {}) {
  const sensitivity = options.sensitivity ?? CONFIG.aim.mouseSensitivity;

  const keys = new Set();
  let mouseLeft = false;
  let mouseRight = false;
  /** 一次性动作（闪避、换弹）：按下时置位，被采样一次后清掉 */
  let dodgeQueued = false;
  let reloadQueued = false;
  /** 步骤 4：R 键在机体损毁时是「重新开始」；由主循环取走（只在死亡状态下才真的重开） */
  let restartQueued = false;

  let aimYaw = options.yaw ?? 0;
  let aimPitch = options.pitch ?? 0;
  let aspect = 16 / 9;
  let locked = false;

  const held = (list) => list.some((code) => keys.has(code));

  function onKeyDown(event) {
    // 阻止空格 / 方向键滚动页面、Tab 抢焦点
    if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)) {
      event.preventDefault();
    }
    if (event.repeat) return;
    keys.add(event.code);
    if (event.code === 'Space' || event.code === 'ShiftLeft') dodgeQueued = true;
    if (event.code === 'KeyR') {
      reloadQueued = true;
      restartQueued = true;
    }
  }

  function onKeyUp(event) {
    keys.delete(event.code);
  }

  function onMouseDown(event) {
    if (event.button === 0) mouseLeft = true;
    if (event.button === 2) mouseRight = true;
  }

  function onMouseUp(event) {
    if (event.button === 0) mouseLeft = false;
    if (event.button === 2) mouseRight = false;
  }

  function onMouseMove(event) {
    // 只有指针锁定时才转动视角：鼠标左右转偏航，上下转俯仰
    if (!locked) return;
    aimYaw = wrapAngle(aimYaw - event.movementX * sensitivity);
    aimPitch = clamp(aimPitch - event.movementY * sensitivity, AIM_PITCH_MIN, AIM_PITCH_MAX);
  }

  function onPointerLockChange() {
    locked = document.pointerLockElement === canvas;
    if (!locked) {
      // 按 Esc 退出锁定：松开所有按键，避免角色自己一直跑
      keys.clear();
      mouseLeft = false;
      mouseRight = false;
      dodgeQueued = false;
      reloadQueued = false;
      restartQueued = false;
    }
  }

  function onBlur() {
    keys.clear();
    mouseLeft = false;
    mouseRight = false;
  }

  function onContextMenu(event) {
    event.preventDefault();
  }

  function requestLock() {
    if (locked) return;
    const result = canvas.requestPointerLock?.();
    // 新版浏览器返回 Promise，失败（用户刚按过 Esc）时吞掉异常
    if (result && typeof result.catch === 'function') result.catch(() => {});
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  window.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('contextmenu', onContextMenu);
  document.addEventListener('pointerlockchange', onPointerLockChange);
  canvas.addEventListener('click', requestLock);

  return {
    /** 采样一份当前输入（每个逻辑步调用一次） */
    sample() {
      const dodge = dodgeQueued;
      dodgeQueued = false;
      const reload = reloadQueued;
      reloadQueued = false;
      return {
        moveX: (held(MOVE_KEYS.right) ? 1 : 0) - (held(MOVE_KEYS.left) ? 1 : 0),
        moveZ: (held(MOVE_KEYS.forward) ? 1 : 0) - (held(MOVE_KEYS.back) ? 1 : 0),
        aimYaw,
        aimPitch,
        fire: mouseLeft,
        aim: mouseRight,
        dodge,
        reload,
        aspect,
      };
    },

    /** 画面宽高比：竖窗口（< 1）时逻辑层会让相机拉远并加大 FOV */
    setAspect(value) {
      if (Number.isFinite(value) && value > 0) aspect = value;
    },

    /** 取走「R 键按下」这件事（取一次就清掉） */
    consumeRestart() {
      const queued = restartQueued;
      restartQueued = false;
      return queued;
    },

    /** 直接设定瞄准角（重置出生点、调试用） */
    setAim(yaw, pitch = 0) {
      aimYaw = wrapAngle(yaw);
      aimPitch = clamp(pitch, AIM_PITCH_MIN, AIM_PITCH_MAX);
    },

    isLocked: () => locked,
    requestLock,

    dispose() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      canvas.removeEventListener('click', requestLock);
    },
  };
}
