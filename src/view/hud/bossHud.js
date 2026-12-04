/**
 * Boss 战 HUD（DOM）：顶部大血条、名字「掘心者」、阶段刻度、阶段提示、通关用时。
 *
 * 全部是「固定的节点 + 每帧改样式」，不新建任何 DOM：
 *   - 名字：登场时淡入 + 放大，停留一会儿后收到血条左上方常驻；
 *   - 大血条：屏幕顶部居中（约 58% 屏宽），红色填充 + 亮边，66% / 33% 处各有一条阶段刻度线；
 *     掉血时浅色残影滞后追赶；转阶段时整条闪一下，并在被跨过的那条刻度旁提示「第 N 阶段」；
 *     无敌（登场 / 转阶段 / 击败演出）时整条变灰并显示「无敌」；
 *   - 阶段提示：进入第二 / 第三阶段时，屏幕中央偏上短暂出现「第二阶段 · 熔流过载」等；
 *   - 通关文字：导演判定通关后，屏幕中央显示「通关！用时 X 分 X 秒」（模拟时间，向上取整到秒）。
 *
 * 所有计时都用「这一帧过了多久」推进（而不是 CSS 动画 / setInterval），所以截图场景冻结画面时
 * 名字、阶段提示与通关文字都会停在原地。
 *
 * 血量与阶段读 state.boss（逻辑层快照）；阶段提示、刻度提示与血条闪烁由 BOSS_PHASE_SHIFT 事件触发。
 */

import * as THREE from 'three';
import { CONFIG } from '../../sim/config.js';
import { EVENT } from '../../sim/events.js';

const B = CONFIG.boss;
const _v = new THREE.Vector3();

/** 名字登场动画：淡入多久 → 大字停留多久 → 收到血条左上方用多久（秒） */
const NAME_FADE = 0.35;
const NAME_HOLD = 1.5;
const NAME_DOCK = 0.5;
/** 名字大字时的放大倍数 */
const NAME_BIG = 1.9;
/** 阶段提示显示多久（秒） */
const PHASE_TIME = 2.4;
/** 残影：掉血后先停这么久再开始追（秒） */
const GHOST_HOLD = 0.35;
/** 残影每秒追赶多少血量比例 */
const GHOST_SPEED = 0.45;
/** 转阶段时血条闪一下的时长（秒） */
const FLASH_TIME = 0.6;
/** 转阶段时刻度提示的时长（秒） */
const TICK_HINT_TIME = 1.6;
/** 击败演出：血条清空并淡出的时长（秒） */
const DEATH_FADE = 0.9;
/** 通关文字：停留多久后淡出（秒） */
const VICTORY_HOLD = 12;
const VICTORY_FADE = 1.2;
/** 部位提示（传了 damageRoot 才有）：对象池大小、寿命、上浮距离（像素） */
const PART_POOL = 6;
const PART_LIFE = 0.7;
const PART_RISE = 34;

/** 阶段提示文案（key = 即将进入的阶段） */
const PHASE_TEXT = { 2: '第二阶段 · 熔流过载', 3: '第三阶段 · 核心外露' };
/** 刻度旁的小字提示 */
const PHASE_TICK_TEXT = { 2: '第二阶段', 3: '第三阶段' };

function el(tag, className, parent) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (parent) parent.appendChild(node);
  return node;
}

/**
 * @param {object} options
 * @param {HTMLElement} options.root Boss HUD 根节点（#hud-boss）
 * @param {HTMLElement} [options.damageRoot] 伤害数字根节点（#hud-damage）；传了才会在命中点上方
 *   额外冒出「弱点」/「钻头」小字（由 BOSS_PART_HIT 驱动，与 hud.js 的伤害数字不重复）
 */
export function createBossHud({ root, damageRoot }) {
  // ── 名字 + 大血条 ──
  root.textContent = '';
  const head = el('div', 'boss-head', root);
  const name = el('div', 'boss-name', head);
  name.textContent = B.name;
  const track = el('div', 'boss-track', head);
  const ghost = el('div', 'boss-ghost', track);
  const fill = el('div', 'boss-fill', track);
  /** 阶段刻度：血条从左往右填，66% / 33% 处各一条 */
  const tick2 = el('i', 'boss-tick t2', track);
  const tick3 = el('i', 'boss-tick t3', track);
  const hint = el('div', 'boss-tick-hint', track);
  const stateText = el('div', 'boss-state', head);
  stateText.textContent = '无敌';
  head.style.display = 'none';
  stateText.style.display = 'none';
  hint.style.opacity = '0';

  // ── 阶段提示（屏幕中央偏上）──
  const phase = el('div', 'boss-phase', root);
  const phaseMain = el('div', 'main', phase);
  phase.style.opacity = '0';

  // ── 通关文字（屏幕中央）──
  const victory = el('div', 'boss-victory', root);
  const victoryMain = el('div', 'main', victory);
  victory.style.opacity = '0';

  // ── 部位提示对象池（可选）──
  const partPool = [];
  if (damageRoot) {
    for (let i = 0; i < PART_POOL; i++) {
      const node = el('div', 'boss-part', damageRoot);
      node.style.display = 'none';
      partPool.push({ node, active: false, x: 0, y: 0, z: 0, age: 0 });
    }
  }
  let partCursor = 0;

  /** 名字与大血条当前是否显示 */
  let shown = false;
  /** 名字登场动画已经过了多久；-1 = 播完了（常驻在血条左上方） */
  let nameAge = -1;
  /** 红色填充与浅色残影各自的血量比例（0..1），以及写进 style 的缓存（避免每帧重复写） */
  let ratio = 0;
  let ghostRatio = 0;
  let ghostHold = 0;
  let ratioKey = '';
  let ghostKey = '';
  /** 无敌状态（null = 还没写过） */
  let invulnShown = null;
  /** 转阶段：血条闪烁剩余时间、刻度提示剩余时间 */
  let flashLeft = 0;
  let flashOn = false;
  let hintLeft = 0;
  /** 已经点亮到第几条刻度（0 / 2 / 3） */
  let ticksOn = 0;
  /** 阶段提示 */
  let phaseLeft = 0;
  let phaseAge = 0;
  let phaseShown = false;
  /** 击败演出：血条淡出剩余时间；null = 没在淡出 */
  let dyingLeft = null;
  /** 通关文字 */
  let victoryLeft = 0;
  let victoryAge = 0;
  let victoryShown = false;

  /** 冒一个部位提示（「弱点」/「钻头」） */
  function spawnPart(ev) {
    if (partPool.length === 0) return;
    const isCore = ev.part === 'core';
    if (!isCore && ev.part !== 'drill') return;
    const slot = partPool[partCursor];
    partCursor = (partCursor + 1) % partPool.length;
    slot.active = true;
    slot.age = 0;
    slot.x = ev.x;
    slot.y = ev.y + 0.2;
    slot.z = ev.z;
    slot.node.textContent = isCore ? '弱点' : '钻头';
    slot.node.className = isCore ? 'boss-part core' : 'boss-part drill';
    slot.node.style.display = '';
  }

  /** 阶段提示：淡入 0.18 秒、淡出 0.4 秒，出现时略微上浮到位（与 runHud 的中央提示同一套手感） */
  function stepPhase(dt) {
    if (!phaseShown) return;
    phaseAge += dt;
    phaseLeft = Math.max(0, phaseLeft - dt);
    const fadeIn = Math.min(1, phaseAge / 0.18);
    const fadeOut = Math.min(1, phaseLeft / 0.4);
    phase.style.opacity = (phaseLeft > 0 ? Math.min(fadeIn, fadeOut) : 0).toFixed(3);
    phase.style.transform = `translate(-50%, ${((1 - fadeIn) * 10).toFixed(1)}px)`;
    if (phaseLeft <= 0) phaseShown = false;
  }

  /** 通关文字：淡入 0.3 秒并略微放大到位，停留后淡出 */
  function stepVictory(dt) {
    if (!victoryShown) return;
    victoryAge += dt;
    victoryLeft = Math.max(0, victoryLeft - dt);
    const fadeIn = Math.min(1, victoryAge / 0.3);
    const fadeOut = Math.min(1, victoryLeft / VICTORY_FADE);
    victory.style.opacity = (victoryLeft > 0 ? Math.min(fadeIn, fadeOut) : 0).toFixed(3);
    victory.style.transform = `translate(-50%, 0) scale(${(0.92 + 0.08 * fadeIn).toFixed(3)})`;
    if (victoryLeft <= 0) victoryShown = false;
  }

  /** 部位提示：投影到屏幕、上浮淡出（与 hud.js 的伤害数字同一套写法） */
  function stepParts(dt, view) {
    if (partPool.length === 0) return;
    for (const slot of partPool) {
      if (!slot.active) continue;
      slot.age += dt;
      if (slot.age >= PART_LIFE) {
        slot.active = false;
        slot.node.style.display = 'none';
        continue;
      }
      if (!view || !view.camera) continue;
      _v.set(slot.x, slot.y, slot.z).project(view.camera);
      if (_v.z > 1 || _v.z < -1) {
        slot.node.style.opacity = '0';
        continue;
      }
      const t = slot.age / PART_LIFE;
      const sx = (_v.x * 0.5 + 0.5) * view.width;
      // 放在伤害数字上方一点，别盖住数字
      const sy = (1 - (_v.y * 0.5 + 0.5)) * view.height - PART_RISE * (1 - (1 - t) * (1 - t)) - 28;
      slot.node.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -50%)`;
      slot.node.style.opacity = String(t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4);
    }
  }

  /** 全部收起来、状态归零（重开 / 切场景时用） */
  function reset() {
    shown = false;
    head.style.display = 'none';
    head.style.opacity = '';
    head.classList.remove('invuln');
    stateText.style.display = 'none';
    invulnShown = null;
    nameAge = -1;
    ratio = 0;
    ghostRatio = 0;
    ghostHold = 0;
    ratioKey = '';
    ghostKey = '';
    flashLeft = 0;
    flashOn = false;
    track.style.filter = '';
    hintLeft = 0;
    hint.style.opacity = '0';
    ticksOn = 0;
    tick2.classList.remove('on');
    tick3.classList.remove('on');
    phaseLeft = 0;
    phaseAge = 0;
    phaseShown = false;
    phase.style.opacity = '0';
    dyingLeft = null;
    victoryLeft = 0;
    victoryAge = 0;
    victoryShown = false;
    victory.style.opacity = '0';
    for (const slot of partPool) {
      slot.active = false;
      slot.node.style.display = 'none';
    }
  }

  return {
    /**
     * 消费一批事件：阶段提示、刻度提示、血条闪烁、部位提示、重开。
     * @param {Array<object>} events game.drainEvents() 的结果
     * @param {object} [_state] 逻辑层状态快照（目前用不到：血量与阶段都在 update 里读）
     */
    handleEvents(events, _state) {
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        switch (ev.type) {
          case EVENT.BOSS_PHASE_SHIFT: {
            const to = ev.phase === 3 ? 3 : 2;
            // 血条闪一下 + 刻度旁提示 + 屏幕中央的阶段提示
            flashLeft = FLASH_TIME;
            flashOn = true;
            hintLeft = TICK_HINT_TIME;
            hint.textContent = PHASE_TICK_TEXT[to];
            hint.style.left = to === 2 ? '66%' : '33%';
            hint.style.opacity = '1';
            phaseMain.textContent = PHASE_TEXT[to];
            phase.dataset.phase = String(to);
            phaseLeft = PHASE_TIME;
            phaseAge = 0;
            phaseShown = true;
            break;
          }
          case EVENT.BOSS_PART_HIT:
            spawnPart(ev);
            break;
          case EVENT.RESTART:
            reset();
            break;
          default:
            break;
        }
      }
    },

    /**
     * @param {object} state 逻辑层状态快照
     * @param {number} dt 这一帧经过的时间（秒）
     * @param {object} [view] { camera, width, height }（只有部位提示的投影用到）
     */
    update(state, dt, view) {
      const boss = state.boss || null;
      const b = boss ? boss.boss : null;
      const mode = b ? b.mode : null;
      const maxHp = boss && boss.maxHp > 0 ? boss.maxHp : 1;
      const target = boss ? Math.max(0, Math.min(1, boss.hp / maxHp)) : 0;

      // ── 名字与大血条：只有 Boss 存在（且不在 dormant / dead）才显示 ──
      if (mode === 'dying' && dyingLeft === null) dyingLeft = DEATH_FADE;
      const visible = !!boss && mode !== 'dormant' && mode !== 'dead';
      if (visible !== shown) {
        shown = visible;
        head.style.display = visible ? '' : 'none';
        if (visible) {
          // 刚出现：填充与残影直接到位（不要从 0 追上来），名字开始登场动画
          ratio = target;
          ghostRatio = target;
          ghostHold = 0;
          nameAge = 0;
        }
      }

      if (visible) {
        // ── 血量：红色填充立刻到位，浅色残影先停一下再追 ──
        if (target < ratio) ghostHold = GHOST_HOLD;
        ratio = target;
        if (ghostRatio < ratio) {
          ghostRatio = ratio;
        } else if (ghostRatio > ratio) {
          if (ghostHold > 0) ghostHold -= dt;
          else ghostRatio = Math.max(ratio, ghostRatio - GHOST_SPEED * dt);
        }
        const nextRatioKey = (ratio * 100).toFixed(2);
        if (nextRatioKey !== ratioKey) {
          ratioKey = nextRatioKey;
          fill.style.width = `${nextRatioKey}%`;
        }
        const nextGhostKey = (ghostRatio * 100).toFixed(2);
        if (nextGhostKey !== ghostKey) {
          ghostKey = nextGhostKey;
          ghost.style.width = `${nextGhostKey}%`;
        }

        // ── 阶段刻度：已经跨过的阶段线点亮 ──
        const phaseNow = b.phase === 3 ? 3 : b.phase === 2 ? 2 : 0;
        if (phaseNow !== ticksOn) {
          ticksOn = phaseNow;
          tick2.classList.toggle('on', phaseNow >= 2);
          tick3.classList.toggle('on', phaseNow >= 3);
        }

        // ── 无敌（登场 / 转阶段 / 击败演出）：整条变灰 + 「无敌」小字 ──
        const invuln = b.invulnerable === true;
        if (invuln !== invulnShown) {
          invulnShown = invuln;
          head.classList.toggle('invuln', invuln);
          stateText.style.display = invuln ? '' : 'none';
        }

        // ── 击败演出：血条清空并淡出 ──
        if (dyingLeft !== null) {
          dyingLeft = Math.max(0, dyingLeft - dt);
          head.style.opacity = (dyingLeft / DEATH_FADE).toFixed(3);
        }
      }

      // ── 名字登场动画：淡入 + 放大 → 停留 → 收到血条左上方 ──
      if (nameAge >= 0) {
        nameAge += dt;
        const fade = Math.min(1, nameAge / NAME_FADE);
        const dock = Math.min(1, Math.max(0, (nameAge - NAME_FADE - NAME_HOLD) / NAME_DOCK));
        const ease = dock * dock * (3 - 2 * dock);
        const scale = NAME_BIG + (1 - NAME_BIG) * ease;
        name.style.opacity = fade.toFixed(3);
        name.style.left = `${(50 * (1 - ease)).toFixed(2)}%`;
        name.style.transform = `translateX(${(-50 * (1 - ease)).toFixed(2)}%) scale(${scale.toFixed(3)})`;
        if (dock >= 1) nameAge = -1;
      }

      // ── 转阶段：血条闪一下 + 刻度提示淡出 ──
      if (flashOn) {
        flashLeft = Math.max(0, flashLeft - dt);
        const k = flashLeft / FLASH_TIME;
        track.style.filter = k > 0 ? `brightness(${(1 + 1.6 * k).toFixed(2)})` : '';
        if (flashLeft <= 0) flashOn = false;
      }
      if (hintLeft > 0) {
        hintLeft = Math.max(0, hintLeft - dt);
        hint.style.opacity = Math.min(1, hintLeft / 0.4).toFixed(3);
      }

      // ── 阶段提示与通关文字（与血条是否显示无关）──
      stepPhase(dt);

      const director = state.director;
      if (director && director.victory === true && !victoryShown && victoryLeft <= 0 && victoryAge === 0) {
        // 用模拟时间，向上取整到秒；通关后逻辑时间还会继续走，所以只在刚通关的那一帧取一次
        const total = Math.ceil(state.time > 0 ? state.time : 0);
        victoryMain.textContent = `通关！用时 ${Math.floor(total / 60)} 分 ${total % 60} 秒`;
        victoryShown = true;
        victoryAge = 0;
        victoryLeft = VICTORY_HOLD;
      }
      stepVictory(dt);

      stepParts(dt, view);
    },

    /** 收起来并清空全部状态（重开 / 切场景时用） */
    reset,
  };
}
