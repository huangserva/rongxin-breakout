import { angleDelta, wrapAngle } from '../sim/camera.js';
import { AIM_PITCH_MIN, AIM_PITCH_MAX } from '../sim/config.js';
import { aimAtPoint, aimError, canSeeEnemy, enemyCenterY, isActiveEnemy } from './aimMath.js';

const ASSIST_CONE = 6 * Math.PI / 180;
const PITCH = (pitch) => Math.max(AIM_PITCH_MIN, Math.min(AIM_PITCH_MAX, pitch));

/** 从当前可见的准星附近目标中选择吸附对象。 */
export function touchAimAssist(state, colliders, aspect) {
  let best = ASSIST_CONE;
  let target;
  for (const enemy of state.entities) {
    if (!isActiveEnemy(enemy) || enemy.boss?.invulnerable) continue;
    const error = aimError(state.camera, enemy);
    if (error < best && canSeeEnemy(state.camera, enemy, colliders)) {
      best = error;
      target = enemy;
    }
  }
  return target ? aimAtPoint(state.player, target.x, enemyCenterY(target), target.z, aspect, 6, state.bossZoom) : null;
}

/** 与 DOM 无关的触点状态。按下时确定归属，后续相互独立。 */
export function createTouchState({ yaw = 0, pitch = 0, radius = 56, sensitivity = 0.004, assist } = {}) {
  const touches = new Map();
  const owners = new Map();
  const queued = new Set();
  let aspect = 16 / 9;
  let aimYaw = wrapAngle(yaw);
  let aimPitch = PITCH(pitch);
  let moveX = 0;
  let moveZ = 0;
  let sensitivityScale = 1;
  let invertY = false;
  let fov;

  return {
    start(id, x, y, role) {
      if (touches.has(id) || owners.has(role)) return false;
      touches.set(id, { role, x, y });
      owners.set(role, id);
      if (['dodge', 'reload', 'weapon', 'fire'].includes(role)) queued.add(role);
      if (role === 'grenade') queued.delete('grenadeReleased');
      return true;
    },
    move(id, x, y) {
      const touch = touches.get(id);
      if (!touch) return;
      const dx = x - touch.x;
      const dy = y - touch.y;
      if (touch.role === 'move') {
        const scale = Math.max(radius, Math.hypot(dx, dy));
        moveX = dx / scale;
        moveZ = -dy / scale;
      } else if (touch.role === 'look' || touch.role === 'fire' || touch.role === 'grenade') {
        touch.x = x;
        touch.y = y;
        if (!(dx || dy) || (touch.role !== 'look' && owners.has('look'))) return;
        const target = assist?.(aspect);
        const gain = sensitivity * sensitivityScale * (target ? 0.6 : 1);
        // 吸附幅度跟随手指位移，并受上限限制。
        const pull = target ? Math.min(0.07, Math.hypot(dx, dy) * 0.003) : 0;
        aimYaw = wrapAngle(aimYaw - dx * gain + (target ? angleDelta(aimYaw, target.aimYaw) * pull : 0));
        aimPitch = PITCH(aimPitch - dy * gain * (invertY ? -1 : 1) + (target ? (target.aimPitch - aimPitch) * pull : 0));
      }
    },
    end(id, cancelled = false) {
      const touch = touches.get(id);
      if (!touch) return;
      touches.delete(id);
      owners.delete(touch.role);
      if (touch.role === 'move') moveX = moveZ = 0;
      if (touch.role === 'grenade') queued.add(cancelled ? 'grenadeCancelled' : 'grenadeReleased');
    },
    reset() {
      const cancelGrenade = owners.has('grenade') || queued.has('grenadeCancelled') || queued.has('grenadeReleased');
      touches.clear();
      owners.clear();
      queued.clear();
      if (cancelGrenade) queued.add('grenadeCancelled');
      moveX = moveZ = 0;
    },
    sample() {
      return {
        moveX, moveZ, aimYaw, aimPitch, aspect,
        fire: owners.has('fire'),
        firePressed: queued.delete('fire'),
        aim: owners.has('aim'),
        dodge: queued.delete('dodge'),
        reload: queued.delete('reload'),
        weaponCycle: queued.delete('weapon') ? 1 : 0,
        grenade: owners.has('grenade'),
        grenadeReleased: queued.delete('grenadeReleased'),
        grenadeCancelled: queued.delete('grenadeCancelled'),
        fov,
      };
    },
    joystick() {
      const touch = touches.get(owners.get('move'));
      return touch ? { x: touch.x, y: touch.y, dx: moveX * radius, dy: -moveZ * radius } : null;
    },
    setAspect(value) {
      if (Number.isFinite(value) && value > 0) aspect = value;
    },
    setAim(yaw, pitch = 0) {
      aimYaw = wrapAngle(yaw);
      aimPitch = PITCH(pitch);
    },
    setPreferences(settings) {
      sensitivityScale = settings.sensitivity;
      invertY = settings.invertY;
      fov = settings.fov;
    },
    isLocked: () => false,
  };
}

export function createTouchControls(options) {
  const input = createTouchState(options);
  const surface = document.createElement('div');
  surface.className = 'mobile-controls';
  surface.hidden = true;
  surface.innerHTML = `
    <div class="mobile-stick" aria-hidden="true" hidden><i></i></div>
    <div class="mobile-actions">
      <button type="button" data-action="reload">换弹</button>
      <button type="button" data-action="aim">瞄准</button>
      <button type="button" data-action="dodge">闪避</button>
      <button type="button" data-action="weapon">换枪</button>
      <button type="button" data-action="grenade">投雷</button>
      <button type="button" data-action="fire">开火</button>
    </div>
    <button type="button" class="mobile-pause">暂停</button>`;
  document.body.append(surface);

  const pause = surface.querySelector('.mobile-pause');
  pause.addEventListener('click', options.onPause);
  const stick = surface.querySelector('.mobile-stick');
  const knob = stick.firstElementChild;
  const pressed = new Map();

  function drawStick() {
    const pos = input.joystick();
    stick.hidden = !pos;
    if (pos) {
      stick.style.left = `${pos.x}px`;
      stick.style.top = `${pos.y}px`;
      knob.style.transform = `translate(${pos.dx}px, ${pos.dy}px)`;
    }
  }

  function onDown(event) {
    if (event.button !== 0 || event.target === pause) return;
    const button = event.target.closest('[data-action]');
    const role = button?.dataset.action || (event.clientX < surface.clientWidth / 2 ? 'move' : 'look');
    if (!input.start(event.pointerId, event.clientX, event.clientY, role)) return;
    event.preventDefault();
    surface.setPointerCapture(event.pointerId);
    if (button) {
      pressed.set(event.pointerId, button);
      button.classList.add('pressed');
    }
    drawStick();
  }

  function onMove(event) {
    input.move(event.pointerId, event.clientX, event.clientY);
    drawStick();
  }

  function onEnd(event) {
    input.end(event.pointerId, event.type !== 'pointerup');
    pressed.get(event.pointerId)?.classList.remove('pressed');
    pressed.delete(event.pointerId);
    drawStick();
  }

  function reset() {
    input.reset();
    for (const button of pressed.values()) button.classList.remove('pressed');
    pressed.clear();
    drawStick();
  }

  surface.addEventListener('contextmenu', (event) => event.preventDefault());
  surface.addEventListener('pointerdown', onDown);
  surface.addEventListener('pointermove', onMove);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    surface.addEventListener(type, onEnd);
  }
  window.addEventListener('blur', reset);

  return {
    ...input,
    reset,
    setEnabled(enabled) {
      if (!enabled) reset();
      surface.hidden = !enabled;
    },
    dispose() {
      window.removeEventListener('blur', reset);
      surface.remove();
    },
  };
}
