import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import './mobile.css';

export function readPlatform(search, browser = window) {
  const query = new URLSearchParams(search);
  const native = Capacitor.isNativePlatform();
  const forceTouch = query.get('touch');
  const detectedTouch = native || (
    browser.navigator.maxTouchPoints > 0 &&
    browser.matchMedia('(any-pointer: coarse)').matches
  );
  const touch = forceTouch === '1' || (forceTouch !== '0' && detectedTouch);
  const lowMemory = (browser.navigator.deviceMemory || Infinity) <= 4;
  const lowCoreCount = (browser.navigator.hardwareConcurrency || Infinity) <= 4;
  const demo = query.get('demo') === '1';
  const time = Number(query.get('timescale'));
  const camera = query.get('cam');
  const sensitivity = Number(query.get('touchsens'));
  return {
    native,
    touch,
    demo,
    clean: query.get('clean') === '1',
    minimalHud: query.get('hud') === 'min',
    letterbox: query.get('letterbox') === '1',
    sound: !demo || query.get('sound') === '1',
    touchAssist: query.get('assist') !== '0',
    touchSensitivity: sensitivity > 0 ? 0.004 * Math.max(0.3, Math.min(3, sensitivity)) : undefined,
    camera: demo && ['cine', 'orbit', 'top'].includes(camera) ? camera : null,
    bot: query.get('bot'),
    timeScale: demo && time > 0 ? Math.max(0.1, Math.min(2, time)) : 1,
    quality: touch ? (lowMemory || lowCoreCount ? 'low' : 'mid') : 'high',
    pixelRatioMax: touch ? 1 : Infinity,
  };
}

/** 以实际帧时长判断，波动时保留当前分辨率，避免反复重建渲染目标。 */
export function createResolutionScaler(enabled) {
  let scale = 10;
  let slow = 0;
  let fast = 0;
  return {
    get factor() {
      return scale / 10;
    },
    sample(dt) {
      if (!enabled || dt <= 0) return false;
      slow = dt > 1 / 40 ? slow + dt : 0;
      fast = dt < 1 / 49 ? fast + dt : 0;
      if (slow >= 1.5 && scale > 6) {
        scale -= 1;
      } else if (fast >= 4 && scale < 10) {
        scale += 1;
      } else {
        return false;
      }
      this.reset();
      return true;
    },
    reset() {
      slow = fast = 0;
    },
  };
}

/** 保留主界面状态机，平台层只处理设备状态和原生退出。 */
export function bindMobileLifecycle(platform, { canvas, onPause, onForeground, onBack, onRestore }) {
  const body = document.body;
  body.classList.toggle('mobile-game', platform.touch);
  body.classList.toggle('record-clean', platform.clean);
  body.classList.toggle('record-minimal', platform.minimalHud);
  body.classList.toggle('record-letterbox', platform.clean && platform.letterbox);

  let portrait = false;
  let nativeActive = true;
  let contextLost = false;
  const overlay = document.createElement('div');
  overlay.className = 'mobile-overlay';
  overlay.hidden = true;
  overlay.innerHTML = '<div class="mobile-panel" role="status"><h1></h1></div>';
  const title = overlay.querySelector('h1');
  body.append(overlay);

  function refresh() {
    title.textContent = contextLost ? '正在恢复画面…' : '请横屏游玩';
    overlay.hidden = !contextLost && !portrait;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) onPause();
    else onForeground();
  });
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    contextLost = true;
    onPause();
    refresh();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    requestAnimationFrame(() => {
      onRestore();
      contextLost = false;
      refresh();
      onForeground();
    });
  });

  let exit;
  if (platform.native) {
    exit = document.createElement('dialog');
    exit.className = 'mobile-exit';
    exit.innerHTML = '<form method="dialog"><h1>退出游戏？</h1><button value="cancel">取消</button> <button value="exit">退出</button></form>';
    body.append(exit);
    exit.addEventListener('close', () => {
      if (exit.returnValue === 'exit') App.exitApp().catch(console.error);
    });
    App.addListener('backButton', () => {
      if (exit.open) exit.close('cancel');
      else if (!onBack()) {
        exit.returnValue = 'cancel';
        exit.showModal();
      }
    }).catch(console.error);
    App.addListener('appStateChange', ({ isActive }) => {
      nativeActive = isActive;
      if (!isActive) onPause();
      else onForeground();
    }).catch(console.error);
  }

  return {
    get foreground() { return nativeActive && !document.hidden; },
    get contextLost() { return contextLost; },
    get blocked() { return contextLost || portrait || !this.foreground || Boolean(exit?.open); },
    setViewport(width, height) {
      const next = platform.touch && !platform.demo && width < height;
      if (next === portrait) return;
      portrait = next;
      if (portrait) onPause();
      refresh();
    },
  };
}
