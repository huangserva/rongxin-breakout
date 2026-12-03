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

/** 移动端入口、暂停与原生生命周期。只有主动点击才从移动端暂停恢复。 */
export function createMobileSession(platform, { canvas, input, shot, onPause, onPlay, onRestore }) {
  const usesMenu = platform.touch && !platform.demo && !shot;
  const tracksLifecycle = usesMenu || platform.demo || platform.native;
  const body = document.body;
  body.classList.toggle('mobile-game', platform.touch);
  body.classList.toggle('record-clean', platform.clean);
  body.classList.toggle('record-minimal', platform.minimalHud);
  if (platform.clean && platform.letterbox) body.classList.add('record-letterbox');

  let status = usesMenu ? 'menu' : 'playing';
  let ready = false;
  let portrait = false;
  let nativeActive = true;
  let contextLost = false;
  let dead = false;
  let failed = false;
  let overlay;
  let pauseButton;
  let restartButton;
  let title;
  let primary;
  let secondary;
  let backFromExit = 'menu';

  function canPlay() {
    return ready && status === 'playing' && !contextLost
      && !(tracksLifecycle && (document.hidden || !nativeActive))
      && !(usesMenu && portrait);
  }

  function refresh() {
    const playing = canPlay();
    input.setEnabled?.(playing && !dead);
    if (!overlay) return;
    if (pauseButton) pauseButton.hidden = !playing;
    if (failed) {
      overlay.hidden = false;
      title.textContent = '游戏加载失败';
      primary.hidden = secondary.hidden = true;
      return;
    }
    restartButton.hidden = !usesMenu || !playing || !dead;
    overlay.hidden = !contextLost && (!usesMenu && status !== 'exit' || (status === 'playing' && !portrait));
    primary.hidden = !ready || contextLost || (usesMenu && portrait && status !== 'exit');
    secondary.hidden = contextLost || status !== 'exit';
    title.textContent = contextLost ? '正在恢复画面…' : status === 'exit' ? '退出游戏？'
      : portrait ? '请横屏游玩' : status === 'paused' ? '游戏已暂停' : '熔芯突围';
    primary.textContent = status === 'exit' ? '退出' : status === 'paused' ? '继续' : '开始战斗';
    if (!ready && !portrait && !contextLost && status === 'menu') title.textContent = '正在加载熔芯突围…';
  }

  function pause() {
    if (usesMenu && status === 'playing') status = 'paused';
    onPause();
    refresh();
  }

  function goBack() {
    if (status === 'exit') {
      status = backFromExit;
    } else if (status === 'playing' && usesMenu) {
      pause();
      return;
    } else {
      backFromExit = status;
      status = 'exit';
    }
    refresh();
  }

  if (tracksLifecycle || platform.touch) {
    overlay = document.createElement('div');
    overlay.className = 'mobile-overlay';
    overlay.innerHTML = `
      <div class="mobile-panel" role="dialog" aria-labelledby="mobile-title">
        <h1 id="mobile-title"></h1>
        <button type="button" data-primary></button>
        <button type="button" data-secondary>取消</button>
      </div>`;
    body.append(overlay);
    title = overlay.querySelector('h1');
    primary = overlay.querySelector('[data-primary]');
    secondary = overlay.querySelector('[data-secondary]');
    primary.addEventListener('click', () => {
      if (status === 'exit') {
        App.exitApp().catch(console.error);
        return;
      }
      status = 'playing';
      refresh();
      if (canPlay()) onPlay();
    });
    secondary.addEventListener('click', goBack);
    restartButton = document.createElement('button');
    restartButton.type = 'button';
    restartButton.className = 'mobile-restart';
    restartButton.textContent = '重新开始';
    body.append(restartButton);

    if (usesMenu) {
      pauseButton = document.createElement('button');
      pauseButton.type = 'button';
      pauseButton.className = 'mobile-pause';
      pauseButton.textContent = '暂停';
      pauseButton.addEventListener('click', pause);
      body.append(pauseButton);
      document.addEventListener('contextmenu', (event) => event.preventDefault());
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) pause();
      else refresh();
    });
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      contextLost = true;
      pause();
    });
    canvas.addEventListener('webglcontextrestored', () => {
      requestAnimationFrame(() => {
        onRestore();
        contextLost = false;
        refresh();
      });
    });
  }

  if (platform.native) {
    App.addListener('backButton', goBack).catch(console.error);
    App.addListener('appStateChange', ({ isActive }) => {
      nativeActive = isActive;
      if (!isActive) pause();
      else refresh();
    }).catch(console.error);
  }

  let restart = false;
  restartButton?.addEventListener('click', () => { restart = true; });
  refresh();

  return {
    canPlay,
    get contextLost() { return contextLost; },
    setReady() {
      ready = true;
      refresh();
    },
    setError() {
      failed = true;
      if (overlay) refresh();
      else {
        const message = document.getElementById('hud');
        message.textContent = '游戏加载失败';
        message.style.display = 'block';
      }
    },
    setDead(value) {
      if (dead === value) return;
      dead = value;
      refresh();
    },
    setViewport(width, height) {
      const next = width < height;
      if (!usesMenu || next === portrait) return;
      portrait = next;
      if (portrait && ready && status === 'playing') pause();
      else refresh();
    },
    consumeRestart() {
      const queued = restart;
      restart = false;
      return queued;
    },
  };

}
