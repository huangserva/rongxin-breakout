import { EVENT } from '../sim/events.js';
import { UPGRADES } from '../sim/upgrades.js';
import { createFlow } from './flow.js';
import { createCinematic } from './cinematic.js';
import { createTutorial } from './tutorial.js';
import { createRunStats, rateRun } from './runStats.js';
import { createInterface } from './interface.js';
import { loadRecords, saveRecords, saveSettings } from './settings.js';

const supplies = { repair: '已拾取维修组件', shield: '已拾取护盾组件', charge: '已拾取充能组件' };

export function createSession({ canvas, input, settings, getGame, newRun, onSettings, resetFrame, sound, direct, scripted, touch, autoplay }) {
  const stats = createRunStats();
  const tutorial = createTutorial(touch);
  const cinematic = createCinematic();
  const records = autoplay ? {} : loadRecords();
  let pending = null;
  let result;
  let lastZone;
  let wave;
  let boss;
  let upgradeOptions;
  let everLocked = false;
  const flow = createFlow((next) => {
    resetFrame(next);
    ui.setMode(next, result, upgradeOptions);
    if (next !== 'playing' && document.pointerLockElement === canvas) document.exitPointerLock();
  });

  function onSetting(key, value) {
    settings[key] = value;
    saveSettings(settings);
    onSettings(key, value);
  }

  function setUpgrades(values) { stats.setUpgrades(values); }

  function syncUpgrades(state) {
    const levels = state.upgrades.levels;
    setUpgrades(UPGRADES.filter(({ id }) => levels[id] > 0).map(({ id, name }) =>
      levels[id] > 1 ? `${name} ×${levels[id]}` : name));
  }

  function begin(action) {
    if (action === 'resume') {
      flow.move('playing');
      return;
    }
    if (action === 'retry') {
      getGame().restart();
      const state = getGame().getState();
      stats.reset(state.time, state.kills);
      syncUpgrades(state);
      lastZone = state.zone.id;
      ui.clearNotices();
      ui.showRegion(lastZone);
      input.setAim(state.player.yaw, 0);
    } else {
      const shouldTrain = !direct && !settings.tutorialSeen;
      newRun(settings.difficulty, shouldTrain);
      const state = getGame().getState();
      stats.reset(state.time, state.kills);
      syncUpgrades(state);
      tutorial.start(state.time, shouldTrain);
      lastZone = state.zone.id;
      input.setAim(state.player.yaw, 0);
      ui.clearNotices();
      ui.showRegion(lastZone);
    }
    wave = boss = upgradeOptions = result = undefined;
    flow.move('playing');
  }

  function lockFailed(action) {
    if (pending !== action) return;
    pending = null;
    ui.announce('无法锁定鼠标，请再次点击。');
  }

  function requestPlay(action) {
    if (pending) return;
    if (scripted || touch || autoplay || document.pointerLockElement === canvas) {
      begin(action);
      return;
    }
    pending = action;
    ui.announce('');
    try {
      if (typeof canvas.requestPointerLock !== 'function') lockFailed(action);
      else input.requestLock()?.catch(() => lockFailed(action));
    } catch {
      lockFailed(action);
    }
  }

  const ui = createInterface({
    settings, records, sound, touch, autoplay,
    onSetting,
    onUpgrade: chooseUpgrade,
    action(action) {
      if (action === 'menu') {
        pending = null;
        flow.move('menu');
      } else if (action === 'reset-tutorial') {
        onSetting('tutorialSeen', false);
        ui.announce('下次开始新行动时显示操作引导。');
      } else requestPlay(action);
    },
  });

  function pause() {
    pending = null;
    return !scripted && !autoplay && flow.state === 'playing' && flow.move('paused');
  }

  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === canvas) {
      everLocked = true;
      const action = pending;
      pending = null;
      if (action) begin(action);
      else if (flow.state !== 'playing') document.exitPointerLock();
    } else if (everLocked) pause();
  });
  document.addEventListener('pointerlockerror', () => { if (pending) lockFailed(pending); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  window.addEventListener('blur', pause);
  window.addEventListener('keydown', (event) => {
    if (flow.state === 'upgrade' && !event.repeat && /^Digit[1-3]$/.test(event.code)) {
      event.preventDefault();
      chooseUpgrade(Number(event.code.slice(-1)) - 1);
    } else if (event.code === 'Escape' && ui.subpage && !event.repeat) {
      event.preventDefault();
      ui.back();
    } else if (event.code === 'Escape' && !input.isLocked()) pause();
    if (event.code === 'KeyR' && !event.repeat && flow.state === 'death') requestPlay('retry');
  });
  canvas.addEventListener('click', () => {
    if (flow.state === 'playing' && !scripted && !touch && !autoplay && !input.isLocked()) requestPlay('resume');
  });

  function runStats(state) {
    return {
      ...stats.snapshot(state), difficulty: settings.difficulty,
      zone: state.director.enabled ? state.director.zoneName : state.zone.name,
      wave: wave?.current,
    };
  }

  function onRunEnd(outcome, overrides = {}) {
    if (flow.state !== 'playing' || !['death', 'victory'].includes(outcome)) return false;
    result = { ...runStats(getGame().getState()), ...overrides };
    boss = undefined;
    if (outcome === 'victory') {
      result.rating = result.rating ?? rateRun(result);
      const old = records[result.difficulty];
      if (!scripted && !direct && result.time > 0 && (!old || result.time < old.time)) {
        records[result.difficulty] = { time: result.time, rating: result.rating };
        saveRecords(records);
        result.record = true;
      }
    }
    flow.move(outcome);
    sound(outcome);
    return true;
  }

  function showUpgradeChoice(options) {
    if (flow.state !== 'playing') return false;
    upgradeOptions = options;
    return flow.move('upgrade');
  }

  function finishUpgradeChoice() {
    if (flow.state !== 'upgrade') return false;
    upgradeOptions = undefined;
    // 键鼠和触控都通过继续按钮恢复，键鼠借此重新取得指针锁定。
    return flow.move(autoplay ? 'playing' : 'paused');
  }

  function chooseUpgrade(index) {
    if (flow.state !== 'upgrade' || !getGame().chooseUpgrade(index)) return false;
    syncUpgrades(getGame().getState());
    return finishUpgradeChoice();
  }

  return {
    flow,
    ui,
    ready() {
      syncUpgrades(getGame().getState());
      flow.move(direct || scripted ? 'playing' : 'menu');
    },
    pause,
    retry() { requestPlay('retry'); },
    step(dt, packet) { return flow.step(getGame(), dt, packet); },
    presentation(state, dt, aspect, menuState) {
      const mode = flow.state;
      if (mode === 'menu') return cinematic(menuState, mode, dt, aspect);
      return cinematic(state, mode === 'death' || mode === 'victory' ? mode : '', dt, aspect);
    },
    get boss() { return boss; },
    get wave() { return wave; },
    get upgradeOptions() { return upgradeOptions; },
    get training() { return tutorial.active; },
    runStats,
    onRunEnd,
    setWave(value) { wave = value; },
    setBossBar(name, hp, phase) { boss = name ? { name, hp, phase } : undefined; },
    setUpgrades,
    showUpgradeChoice,
    finishUpgradeChoice,
    chooseUpgrade,
    update(state, events, dt) {
      if (flow.state !== 'playing') return;
      stats.consume(events, state.time);
      const wasTraining = tutorial.active;
      if (wasTraining && tutorial.update(state, events, dt)) {
        getGame().finishTraining?.();
        onSetting('tutorialSeen', true);
        ui.queueNotice('操作引导完成');
      }
      if (state.zone.kind === 'zone' && state.zone.id !== lastZone) {
        if (!scripted && (!direct || lastZone)) ui.showRegion(state.zone.id);
        lastZone = state.zone.id;
      }
      if (!scripted) {
        for (const event of events) {
          if (event.type === EVENT.PICKUP_COLLECT) ui.queueNotice(supplies[event.kind]);
        }
      }
      ui.update(state, dt, stats.streak(state.time), tutorial.label, wave, boss);
    },
  };
}
