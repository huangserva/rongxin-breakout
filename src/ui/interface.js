import credits from '../../CREDITS.md?raw';
import { DIFFICULTIES, difficultyFor } from '../sim/difficulty.js';
import { formatTime } from './runStats.js';
import './interface.css';

const mark = '<svg viewBox="0 0 36 36" fill="none" aria-hidden="true"><path d="M6 11 18 4l12 7v14l-12 7-12-7zM6 11l12 7 12-7M18 18v14m-7-12 3 2v6m11-8-3 2v6" stroke="currentColor" stroke-width="1.6"/></svg>';
const button = (action, label, style = '') =>
  `<button type="button" data-action="${action}" class="${style}">${label}</button>`;
const primary = (action, label) => button(action, label, 'rx-primary');
const controlList = [
  ['W A S D / 方向键', '移动'], ['鼠标', '转动视角'], ['鼠标左键 / 右键', '开火 / 精确瞄准'],
  ['空格 / 左 Shift', '闪避'], ['R', '更换弹匣'], ['1 / 2 / 3 / 滚轮', '切换武器'],
  ['按住 Q，松开投出', '脉冲雷'], ['Esc', '暂停'],
];
const touchControlList = [
  ['左侧摇杆', '移动'], ['右侧拖动', '转动视角'], ['开火 / 瞄准', '射击 / 精确瞄准'],
  ['闪避', '冲刺'], ['换弹', '更换弹匣'], ['换枪', '切换武器'],
  ['按住投雷，松开投出', '脉冲雷'], ['暂停', '打开暂停界面'],
];
const descriptions = {
  patrol: '敌人生命 85%，伤害 70%',
  standard: '敌人生命与伤害均为 100%',
  meltdown: '敌人生命 120%，伤害 135%，同屏敌人上限 +4，Boss 招式间隔 80%',
};
const fieldGroups = [
  ['声音', [
    ['master', '主音量', 0, 1, 0.01], ['music', '音乐音量', 0, 1, 0.01],
    ['effects', '音效音量', 0, 1, 0.01], ['interface', '界面音量', 0, 1, 0.01],
  ]],
  ['画面与操控', [
    ['quality', '画质', [['high', '高'], ['mid', '中'], ['low', '低']]],
    ['fov', '视野', 60, 90, 1], ['shake', '镜头震动', 0, 1, 0.01],
    ['sensitivity', '视角灵敏度', 0.25, 2.5, 0.05],
    ['invertY', '反转垂直视角'], ['damageNumbers', '显示伤害数字'],
  ]],
];
const zones = {
  A: ['装卸坞', '进入熔炼站'],
  B: ['熔炼厅', '穿越熔炉作业区'],
  C: ['核心井', '抵达反应堆深井'],
};

function escapeHtml(value) {
  return String(value ?? '—').replace(/[&<>"']/g, (char) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function settingValue(key, value) {
  return key === 'fov' ? `${value}°` : `${Math.round(value * 100)}%`;
}

function settingField([key, label, min, max, step], settings) {
  const value = settings[key];
  let control;
  if (Array.isArray(min)) {
    control = `<select data-setting="${key}">${min.map(([id, name]) =>
      `<option value="${id}" ${value === id ? 'selected' : ''}>${name}</option>`).join('')}</select>`;
  } else if (min === undefined) {
    control = `<input type="checkbox" data-setting="${key}" ${value ? 'checked' : ''}>`;
  } else {
    control = `<input type="range" min="${min}" max="${max}" step="${step}" value="${value}" data-setting="${key}">
      <output>${settingValue(key, value)}</output>`;
  }
  return `<label class="rx-field"><span>${label}</span>${control}</label>`;
}

export function createInterface({ settings, records, action, onSetting, sound, touch, onUpgrade, autoplay }) {
  const layer = document.createElement('div');
  layer.id = 'rx-ui';
  layer.className = 'rx-screen';
  const hud = document.createElement('div');
  hud.className = 'rx-overlay';
  hud.innerHTML = `<div class="rx-objective"><span></span><small></small></div>
    <div class="rx-boss" hidden>
      <div><strong></strong><small></small></div>
      <progress min="0" max="1" aria-label="掘心者生命"></progress>
    </div>
    <div class="rx-region" hidden><small></small><strong></strong><span></span></div>
    <div class="rx-notice" hidden></div><div class="rx-combo" hidden></div>
    <div class="rx-threat" hidden aria-hidden="true">›</div><div class="rx-threat" hidden aria-hidden="true">›</div>`;
  document.body.append(hud, layer);
  const objective = hud.querySelector('.rx-objective span');
  const objectiveInfo = hud.querySelector('.rx-objective small');
  const bossBar = hud.querySelector('.rx-boss');
  const bossName = bossBar.querySelector('strong');
  const bossPhase = bossBar.querySelector('small');
  const bossHealth = bossBar.querySelector('progress');
  const region = hud.querySelector('.rx-region');
  const notice = hud.querySelector('.rx-notice');
  const combo = hud.querySelector('.rx-combo');
  const arrows = [...hud.querySelectorAll('.rx-threat')];
  const combat = ['crosshair', 'hud-damage', 'hud-weapon', 'hud-vitals', 'hud-dodge', 'hud-arcs']
    .map((id) => document.getElementById(id));

  let mode = 'loading';
  let subpage = '';
  let result = {};
  let upgradeOptions = [];
  let status = '';
  let cardTime = 0;
  let noticeTime = 0;
  let clean = false;
  const notices = [];

  const text = (element, value) => {
    if (element.textContent !== value) element.textContent = value;
  };

  function loading() {
    return `<main class="rx-load">${mark}<h1>熔芯突围</h1>
      <progress max="1" value="0" aria-label="素材加载进度"></progress><p role="status">正在加载熔炼站素材</p></main>`;
  }

  function shell(title, content, wide = false) {
    return `<main class="rx-panel ${wide ? 'rx-wide' : ''}" aria-labelledby="rx-title">
      <div class="rx-brand">${mark}<span>赤环七号熔炼站</span></div>
      <h1 id="rx-title">${title}</h1>${content}</main>`;
  }

  function menu() {
    const record = records[settings.difficulty];
    return `<main class="rx-menu" aria-labelledby="rx-title">
      <div class="rx-brand">${mark}<span>赤环七号熔炼站</span></div>
      <h1 id="rx-title">熔芯突围</h1>
      <p class="rx-brief">赤环七号熔炼站失控。<br>打进核心井，停下掘心者。</p>
      <div class="rx-launch">${primary('start', '开始行动')}</div>
      <fieldset class="rx-difficulties"><legend>行动难度</legend>
        ${Object.entries(DIFFICULTIES).map(([id, difficulty]) =>
          `<label><input type="radio" name="rx-difficulty" value="${id}" ${id === settings.difficulty ? 'checked' : ''}>
            <span>${difficulty.label}</span></label>`).join('')}
      </fieldset>
      <p class="rx-difficulty-info">${descriptions[settings.difficulty]}</p>
      <nav class="rx-links" aria-label="主菜单">
        ${button('controls', '操作说明')}${button('settings', '设置')}${button('credits', '制作名单')}
      </nav>
      <div class="rx-record"><span>本机最佳纪录</span><strong>${record ? `${formatTime(record.time)} · ${escapeHtml(record.rating)}` : '—'}</strong></div>
      <p class="rx-status" role="status" ${status ? '' : 'hidden'}>${escapeHtml(status)}</p>
    </main>`;
  }

  function resultPage(won) {
    const metrics = [
      ['时长', formatTime(result.time)],
      ['击杀', result.kills],
      ['清除波次', result.wavesCleared],
      ['命中率', Number.isFinite(result.accuracy) ? `${Math.round(result.accuracy * 100)}%` : null],
      ['累计受伤', Number.isFinite(result.damage) ? Math.round(result.damage) : null],
      ['最高连杀', result.maxStreak],
      ['难度', difficultyFor(result.difficulty ?? settings.difficulty).label],
    ];
    const upgrades = Array.isArray(result.upgrades) ?
      (result.upgrades.length ? result.upgrades.map(escapeHtml).join('、') : '无') : '—';
    return shell(won ? '任务完成' : '机体损毁', `
      <p class="rx-subtitle">${escapeHtml(result.zone)}${result.wave != null ? ` · 第 ${escapeHtml(result.wave)} 波` : ''}</p>
      ${won ? `<div class="rx-rating"><b>${escapeHtml(result.rating)}</b><span>${result.record ? '新纪录' : '行动评级'}</span></div>` : ''}
      <dl class="rx-metrics">${metrics.map(([label, value]) =>
        `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>
      <p class="rx-upgrades"><span>获得升级</span> ${upgrades}</p>
      <div class="rx-actions">${won ? primary('again', '再来一局') : primary('retry', '从本区重试')}
        ${button('menu', '返回主菜单')}</div>
      <p class="rx-status" role="status" ${status ? '' : 'hidden'}>${escapeHtml(status)}</p>`, true);
  }

  function upgradePage() {
    return shell('行动整备', `
      <p class="rx-subtitle">选择一项升级</p>
      <div class="rx-upgrade-grid">${upgradeOptions.map(({ name, desc, level, maxLevel }, index) => `
        <button type="button" class="rx-upgrade-card" data-upgrade="${index}" ${touch ? '' : `aria-keyshortcuts="${index + 1}"`}>
          <span class="rx-upgrade-level">第 ${level + 1} 层 / ${maxLevel} 层</span>
          <strong>${escapeHtml(name)}</strong><span class="rx-upgrade-desc">${escapeHtml(desc)}</span>
          <span class="rx-upgrade-pips" aria-hidden="true">${Array.from({ length: maxLevel }, (_, i) =>
            `<i class="${i < level ? 'acquired' : i === level ? 'offered' : ''}"></i>`).join('')}</span>
          ${touch ? '' : `<kbd>${index + 1}</kbd>`}
        </button>`).join('')}</div>`, true);
  }

  function page() {
    if (subpage === 'settings') return shell('设置', `<div class="rx-settings">
      ${fieldGroups.map(([name, fields]) => `<fieldset><legend>${name}</legend>
        ${fields.map((field) => settingField(field, settings)).join('')}</fieldset>`).join('')}
      </div><div class="rx-actions">${button('back', '返回')}${button('controls', '查看操作说明')}
      ${button('reset-tutorial', '重置操作引导')}</div><p class="rx-status" role="status" hidden></p>`, true);
    if (subpage === 'controls') return shell('操作说明',
      `<dl class="rx-controls">${(touch ? touchControlList : controlList).map(([key, label]) =>
        `<div><dt>${label}</dt><dd>${key}</dd></div>`).join('')}</dl><div class="rx-actions">${button('back', '返回')}</div>`);
    if (subpage === 'credits') {
      const sources = [...credits.matchAll(/^## \d+\. (.+)$/gm)].map((match) => match[1]);
      return shell('制作名单', `<p class="rx-subtitle">模型、贴图与音效素材采用 CC0 1.0。</p>
        <ul class="rx-credits">${sources.map((source) => `<li>${escapeHtml(source)}</li>`).join('')}</ul>
        <p class="rx-subtitle">动态音乐与界面提示音由游戏实时合成。</p>
        <div class="rx-actions">${button('back', '返回')}</div>`);
    }
    if (subpage === 'confirm') return shell('返回主菜单', `<p class="rx-subtitle">当前行动的进度将丢失。</p>
      <div class="rx-actions">${button('back', '继续留在此处')}${primary('menu', '确认返回')}</div>`);
    if (mode === 'loading') return loading();
    if (mode === 'menu') return menu();
    if (mode === 'paused') return shell('行动暂停', `<div class="rx-stack">
      ${primary('resume', '继续行动')}${button('retry', '重新开始本区')}${button('settings', '设置')}
      ${button('controls', '操作说明')}${button('confirm', '返回主菜单')}
      </div><p class="rx-status" role="status" ${status ? '' : 'hidden'}>${escapeHtml(status)}</p>`);
    if (mode === 'upgrade') return upgradePage();
    if (mode === 'death' || mode === 'victory') return resultPage(mode === 'victory');
    return '';
  }

  function render() {
    layer.dataset.mode = mode;
    document.body.dataset.rxMode = mode;
    layer.hidden = mode === 'playing' || (autoplay && (mode === 'upgrade' || (clean && mode === 'victory')));
    const hideHud = clean || mode !== 'playing';
    hud.hidden = hideHud;
    combat.forEach((element) => { element.hidden = hideHud; });
    document.getElementById('hud-damage').hidden = hideHud || !settings.damageNumbers;
    layer.innerHTML = layer.hidden ? '' : page();
    const first = layer.querySelector('.rx-primary, button');
    first?.focus({ preventScroll: true, focusVisible: false });
  }

  let returnToSettings = false;
  function open(target) {
    returnToSettings = target === 'controls' && subpage === 'settings';
    subpage = target;
    render();
  }

  layer.addEventListener('click', (event) => {
    const card = event.target.closest('button[data-upgrade]');
    if (card) {
      sound('click');
      onUpgrade(Number(card.dataset.upgrade));
      return;
    }
    const clicked = event.target.closest('button[data-action]');
    if (!clicked) return;
    const id = clicked.dataset.action;
    sound('click');
    if (['settings', 'controls', 'credits', 'confirm'].includes(id)) open(id);
    else if (id === 'back') {
      subpage = returnToSettings ? 'settings' : '';
      returnToSettings = false;
      render();
    } else action(id);
  });
  layer.addEventListener('pointerover', (event) => {
    const hovered = event.target.closest('button, .rx-difficulties label');
    if (hovered && !hovered.contains(event.relatedTarget)) sound('hover');
  });
  layer.addEventListener('input', (event) => {
    const target = event.target;
    if (target.name === 'rx-difficulty') {
      onSetting('difficulty', target.value);
      text(layer.querySelector('.rx-difficulty-info'), descriptions[settings.difficulty]);
      const record = records[settings.difficulty];
      text(layer.querySelector('.rx-record strong'), record ? `${formatTime(record.time)} · ${record.rating ?? '—'}` : '—');
      sound('click');
      return;
    }
    const key = target.dataset.setting;
    if (!key) return;
    const value = target.type === 'range' ? Number(target.value) : target.type === 'checkbox' ? target.checked : target.value;
    onSetting(key, value);
    const output = target.parentElement.querySelector('output');
    if (output) text(output, settingValue(key, value));
  });

  render();
  return {
    setMode(value, stats, options) {
      mode = value;
      result = stats ?? {};
      upgradeOptions = options ?? [];
      subpage = status = '';
      returnToSettings = false;
      render();
    },
    get subpage() { return subpage; },
    back() {
      subpage = returnToSettings ? 'settings' : '';
      returnToSettings = false;
      render();
    },
    setClean(value) { clean = value; render(); },
    announce(message) {
      status = message;
      const line = layer.querySelector('[role=status]');
      if (line) { line.hidden = !message; text(line, message); }
    },
    progress(done, total) {
      const track = layer.querySelector('progress');
      if (!track) return;
      track.max = Math.max(1, total);
      track.value = done;
      text(layer.querySelector('[role=status]'), `正在加载熔炼站素材 · ${done} / ${total}`);
    },
    showRegion(zone) {
      const data = zones[zone];
      if (!data) return;
      region.children[0].textContent = `${zone} 区`;
      region.children[1].textContent = data[0];
      region.children[2].textContent = data[1];
      region.hidden = false;
      cardTime = 2.45;
    },
    queueNotice(message) {
      if (message && notices.length < 5 && !notices.includes(message)) notices.push(message);
    },
    clearNotices() {
      notices.length = 0;
      noticeTime = cardTime = 0;
      notice.hidden = region.hidden = true;
    },
    update(state, dt, streak, tutorial, wave, boss) {
      if (hud.hidden) return;
      bossBar.hidden = !boss;
      objective.parentElement.hidden = Boolean(boss);
      if (boss) {
        text(bossName, boss.name);
        text(bossPhase, `第 ${boss.phase} 阶段${state.boss?.boss.invulnerable ? ' · 无敌' : ''}`);
        bossHealth.value = boss.hp;
      }
      text(objective, `${state.zone.name}${wave?.current != null ? ` · 第 ${wave.current}${wave.total ? ` / ${wave.total}` : ''} 波` : ''}`);
      const objectiveText = {
        countdown: '波次即将开始', intermission: '等待下一波', travel: '穿过已开启的闸门', boss: '掘心者正在崩解',
      };
      text(objectiveInfo, state.player.inLava ? '熔池灼烧' :
        objectiveText[wave?.phase] ?? `敌人 ${wave?.remaining ?? state.aliveEnemies}`);
      combo.hidden = streak < 2;
      if (streak >= 2) text(combo, `连杀 ×${streak}`);
      let arrowIndex = 0;
      if (state.director.enabled ? state.director.showArrows : state.aliveEnemies > 0 && state.aliveEnemies <= arrows.length) {
        const { x, z, yaw } = state.player;
        for (const enemy of state.entities) {
          if (!enemy.alive || enemy.faction !== 'enemy' || arrowIndex >= arrows.length) continue;
          const dx = enemy.x - x;
          const dz = enemy.z - z;
          const right = dx * Math.cos(yaw) - dz * Math.sin(yaw);
          const forward = -dx * Math.sin(yaw) - dz * Math.cos(yaw);
          if (Math.abs(Math.atan2(right, forward)) < 0.65) continue;
          const arrow = arrows[arrowIndex++];
          arrow.dataset.side = right < 0 ? 'left' : 'right';
          arrow.hidden = false;
        }
      }
      for (; arrowIndex < arrows.length; arrowIndex++) arrows[arrowIndex].hidden = true;
      if (cardTime > 0) {
        cardTime -= dt;
        if (cardTime <= 0) region.hidden = true;
      }
      if (noticeTime > 0) noticeTime -= dt;
      if (noticeTime <= 0 && notices.length && !tutorial && cardTime <= 0) {
        notice.dataset.message = notices.shift();
        noticeTime = 2.1;
      }
      const line = cardTime > 0 ? '' : tutorial || (noticeTime > 0 ? notice.dataset.message : '');
      notice.hidden = !line;
      if (line) text(notice, line);
    },
  };
}
