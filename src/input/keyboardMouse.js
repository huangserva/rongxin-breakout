/**
 * 输入层：把键盘鼠标整理成一个普通对象交给逻辑层。
 *
 * 逻辑层不知道输入来自键盘还是手柄还是脚本：它只认
 *   { moveX, moveZ, aimYaw, aimPitch, fire, firePressed, aim, dodge, reload,
 *     weaponSlot, weaponCycle, grenade, grenadeReleased, aspect }
 *
 * 「按下 / 松开」这类一次性的动作（firePressed、grenadeReleased）在这里锁存：
 * 事件回调里置位，逻辑层采样一次就清掉 —— 这样即使一帧里补跑了好几个逻辑步，
 * 「按下」也只会被其中一个逻辑步看到，不会被重复触发。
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
  // [ui-audio] 设置立即生效，保留原有输入 API。
  let sensitivity = options.sensitivity ?? CONFIG.aim.mouseSensitivity;
  let invertY = false;
  let fov;

  const keys = new Set();
  let mouseLeft = false;
  let mouseRight = false;
  /** 一次性动作（闪避、换弹、换枪、开火「按下」、Q「松开」）：按下时置位，被采样一次后清掉 */
  let dodgeQueued = false;
  let reloadQueued = false;
  let firePressedQueued = false;
  let grenadeReleasedQueued = false;
  /** 数字键 1 / 2 / 3：按下的那一次交给逻辑层（0 = 没有） */
  let weaponSlotQueued = 0;
  /** 滚轮：+1 下一把 / -1 上一把（0 = 没有） */
  let weaponCycleQueued = 0;
  /** 步骤 4：R 键在机体损毁时是「重新开始」；由主循环取走（只在死亡状态下才真的重开） */
  let restartQueued = false;

  let aimYaw = options.yaw ?? 0;
  let aimPitch = options.pitch ?? 0;
  let aspect = 16 / 9;
  let locked = false;

  const held = (list) => list.some((code) => keys.has(code));

  function onKeyDown(event) {
    if (options.managedLock && !locked) return; // [ui-audio]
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
    if (event.code === 'Digit1' || event.code === 'Numpad1') weaponSlotQueued = 1;
    else if (event.code === 'Digit2' || event.code === 'Numpad2') weaponSlotQueued = 2;
    else if (event.code === 'Digit3' || event.code === 'Numpad3') weaponSlotQueued = 3;
    if (event.code === 'KeyQ') grenadeReleasedQueued = false;
  }

  function onKeyUp(event) {
    if (options.managedLock && !locked) return; // [ui-audio]
    keys.delete(event.code);
    if (event.code === 'KeyQ' && !event.repeat) grenadeReleasedQueued = true;
  }

  function onMouseDown(event) {
    if (options.managedLock && !locked) return; // [ui-audio]
    // 指针没锁定时只认画布上的点击：升级卡片的点击不该被当成开火
    if (!locked && event.target !== canvas) return;
    if (event.button === 0) {
      mouseLeft = true;
      firePressedQueued = true;
    }
    if (event.button === 2) mouseRight = true;
  }

  function onMouseUp(event) {
    if (event.button === 0) mouseLeft = false;
    if (event.button === 2) mouseRight = false;
  }

  /** 滚轮换枪：向下滚 = 下一把，向上滚 = 上一把 */
  function onWheel(event) {
    if (!locked) return;
    event.preventDefault();
    if (event.deltaY > 0) weaponCycleQueued = 1;
    else if (event.deltaY < 0) weaponCycleQueued = -1;
  }

  function onMouseMove(event) {
    // 只有指针锁定时才转动视角：鼠标左右转偏航，上下转俯仰
    if (!locked) return;
    aimYaw = wrapAngle(aimYaw - event.movementX * sensitivity);
    aimPitch = clamp(aimPitch - event.movementY * sensitivity * (invertY ? -1 : 1), AIM_PITCH_MIN, AIM_PITCH_MAX);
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
      firePressedQueued = false;
      grenadeReleasedQueued = false;
      weaponSlotQueued = 0;
      weaponCycleQueued = 0;
      restartQueued = false;
    }
  }

  function onBlur() {
    keys.clear();
    mouseLeft = false;
    mouseRight = false;
    firePressedQueued = false;
    grenadeReleasedQueued = false;
    weaponSlotQueued = 0;
    weaponCycleQueued = 0;
  }

  function onContextMenu(event) {
    event.preventDefault();
  }

  function requestLock() {
    if (locked) return;
    const result = canvas.requestPointerLock?.();
    if (options.managedLock) return result; // [ui-audio] 交给流程层显示失败状态。
    // 新版浏览器返回 Promise，失败（用户刚按过 Esc）时吞掉异常
    if (result && typeof result.catch === 'function') result.catch(() => {});
  }

  /** 释放指针锁定（升级界面要显示鼠标；解锁时所有按键与一次性动作都会清掉） */
  function releaseLock() {
    if (document.pointerLockElement === canvas) document.exitPointerLock?.();
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  window.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('contextmenu', onContextMenu);
  document.addEventListener('pointerlockchange', onPointerLockChange);
  if (!options.managedLock) canvas.addEventListener('click', requestLock); // [ui-audio]

  return {
    /** 采样一份当前输入（每个逻辑步调用一次） */
    sample() {
      const dodge = dodgeQueued;
      dodgeQueued = false;
      const reload = reloadQueued;
      reloadQueued = false;
      const firePressed = firePressedQueued;
      firePressedQueued = false;
      const grenadeReleased = grenadeReleasedQueued;
      grenadeReleasedQueued = false;
      const weaponSlot = weaponSlotQueued;
      weaponSlotQueued = 0;
      const weaponCycle = weaponCycleQueued;
      weaponCycleQueued = 0;
      return {
        moveX: (held(MOVE_KEYS.right) ? 1 : 0) - (held(MOVE_KEYS.left) ? 1 : 0),
        moveZ: (held(MOVE_KEYS.forward) ? 1 : 0) - (held(MOVE_KEYS.back) ? 1 : 0),
        aimYaw,
        aimPitch,
        fire: mouseLeft,
        firePressed,
        aim: mouseRight,
        dodge,
        reload,
        weaponSlot,
        weaponCycle,
        /** 按住 Q：逻辑层据此显示落点预览，松开时投出 */
        grenade: keys.has('KeyQ'),
        grenadeReleased,
        aspect,
        fov, // [ui-audio]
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

    // [ui-audio]
    setPreferences(settings) {
      sensitivity = CONFIG.aim.mouseSensitivity * settings.sensitivity;
      invertY = settings.invertY;
      fov = settings.fov;
    },

    isLocked: () => locked,
    requestLock,
    releaseLock,

    dispose() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      canvas.removeEventListener('click', requestLock);
    },
  };
}
