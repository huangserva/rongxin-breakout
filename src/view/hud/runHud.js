/**
 * 「一局」的 HUD（DOM）：顶部波次条、屏幕中央提示、屏幕边缘方位箭头、三选一升级卡片、
 * 通关提示、熔池灼烧边缘。
 *
 * 全部是「固定的节点 + 每帧改样式」，不新建任何 DOM：
 *   - 波次条：装卸坞 · 第 2/3 波 · 剩余 7（整备 / 闸门已开启 / 通关时换成对应文字）；
 *   - 中央提示：一个节点，事件驱动（「第 X 波已清除」「第 X+1 波」「闸门已开启，前往熔炼厅」「通关…」），
 *     淡入 0.18 秒、淡出 0.4 秒；
 *   - 方位箭头：4 个节点的对象池，某一波只剩最后 3 个敌人时，把屏幕外的敌人标在屏幕边缘；
 *   - 升级卡片：三张固定卡片（名称 / 一句说明 / 当前层数），0.2 秒滑入，背景变暗并模糊；
 *   - 灼烧：画面边缘一圈橙色热浪 + 「熔池灼烧」字样。
 *
 * 所有计时都用「这一帧过了多久」推进（而不是 CSS 动画），所以截图场景冻结画面时
 * 提示、箭头和卡片的滑入都会停在原地，不会自己消失或自己播完。
 */

import * as THREE from 'three';
import { EVENT } from '../../sim/events.js';

const _v = new THREE.Vector3();
const _c = new THREE.Vector3();

/** 卡片滑入时长（秒） */
const SLIDE_TIME = 0.2;
/** 相邻两张卡片之间的错开时间（秒） */
const SLIDE_STAGGER = 0.04;
/** 方位箭头离屏幕边缘的距离比例（0.9 = 留 10% 的边） */
const ARROW_MARGIN_X = 0.9;
const ARROW_MARGIN_Y = 0.86;

function el(tag, className, parent) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (parent) parent.appendChild(node);
  return node;
}

/**
 * @param {object} options
 * @param {HTMLElement} options.wave 顶部波次条根节点
 * @param {HTMLElement} options.banner 屏幕中央提示根节点
 * @param {HTMLElement} options.arrows 屏幕边缘方位箭头根节点
 * @param {HTMLElement} options.upgrade 升级界面根节点
 * @param {HTMLElement} options.burn 熔池灼烧根节点
 * @param {(index: number) => void} [options.onPick] 玩家点了第 index 张卡片（0 起）
 */
export function createRunHud({ wave, banner, arrows, upgrade, burn, onPick }) {
  // ── 顶部波次条 ──
  wave.textContent = '';
  const waveText = el('div', 'text', wave);
  let waveKey = '';
  let waveVisible = false;

  // ── 中央提示 ──
  banner.textContent = '';
  const bannerMain = el('div', 'main', banner);
  const bannerSub = el('div', 'sub', banner);
  /** 剩余显示时间（秒）；Infinity = 常驻（通关） */
  let bannerLeft = 0;
  let bannerAge = 0;
  let bannerKind = '';
  let bannerShown = false;

  /**
   * @param {string} main 主文字
   * @param {string} sub 副文字
   * @param {number} duration 显示时长（秒），Infinity = 常驻
   * @param {string} kind 样式类别：wave / clear / gate / zone / victory
   */
  function showBanner(main, sub, duration, kind) {
    bannerMain.textContent = main;
    bannerSub.textContent = sub;
    bannerSub.style.display = sub ? '' : 'none';
    bannerKind = kind;
    banner.dataset.kind = kind;
    bannerLeft = duration;
    bannerAge = 0;
    bannerShown = true;
  }

  // ── 方位箭头对象池 ──
  arrows.textContent = '';
  const arrowPool = [];
  for (let i = 0; i < 4; i++) {
    const node = el('div', 'arrow', arrows);
    el('i', '', node);
    node.style.opacity = '0';
    arrowPool.push({ node, shown: false });
  }

  // ── 升级界面 ──
  upgrade.textContent = '';
  const backdrop = el('div', 'backdrop', upgrade);
  const title = el('div', 'title', backdrop);
  title.textContent = '整备 · 选择一项升级';
  const row = el('div', 'cards', backdrop);
  const cards = [];
  for (let i = 0; i < 3; i++) {
    // 外层是青色「描边」（切角由 clip-path 切出来），内层是深色底板，差出 1 像素的青色边线
    const card = el('button', 'card', row);
    card.type = 'button';
    const inner = el('div', 'inner', card);
    const key = el('span', 'key', inner);
    key.textContent = String(i + 1);
    const name = el('div', 'name', inner);
    const desc = el('div', 'desc', inner);
    const level = el('div', 'level', inner);
    const pips = el('div', 'pips', inner);
    const pipNodes = [];
    for (let k = 0; k < 3; k++) pipNodes.push(el('i', '', pips));
    cards.push({ card, name, desc, level, pipNodes, id: null, levelKey: '' });
    card.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (onPick) onPick(i);
    });
  }
  const hint = el('div', 'hint', backdrop);
  hint.textContent = '点击卡片，或按 1 / 2 / 3';
  let offerKey = '';
  let upgradeShown = false;
  /** 滑入动画已经过了多久（秒） */
  let slideAge = 0;

  // ── 熔池灼烧 ──
  burn.textContent = '';
  const burnLabel = el('div', 'label', burn);
  burnLabel.textContent = '熔池灼烧';
  let burnLevel = 0;
  let burnClock = 0;

  return {
    /**
     * 消费一批事件：中央提示。
     * @param {Array<object>} events
     * @param {object} [state] 逻辑层状态快照（用来判断当前是不是 Boss 战）
     */
    handleEvents(events, state) {
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        switch (ev.type) {
          case EVENT.WAVE_START:
            showBanner(`第 ${ev.wave} 波`, `${ev.zoneName} · ${ev.count} 个敌人`, 1.8, 'wave');
            break;
          case EVENT.WAVE_CLEARED:
            showBanner(`第 ${ev.wave} 波已清除`, ev.last ? '区域已肃清' : '下一波即将到来', 2.6, 'clear');
            break;
          case EVENT.GATE_OPEN:
            showBanner('闸门已开启', `前往${ev.nextZoneName || '下一区'}`, 3.6, 'gate');
            break;
          case EVENT.ZONE_ENTER:
            // Boss 战：进入 C 区时中央提示让给 Boss 的名字（bossHud 负责），不再叠一条区域名
            if (state && state.boss) break;
            showBanner(ev.zoneName, '', 1.6, 'zone');
            break;
          case EVENT.VICTORY:
            // 通关文字由 Boss HUD 负责（「通关！用时 X 分 X 秒」），这里不再重复弹一条
            bannerLeft = 0;
            bannerShown = false;
            banner.style.opacity = '0';
            break;
          case EVENT.RESTART:
            bannerLeft = 0;
            bannerShown = false;
            banner.style.opacity = '0';
            break;
          default:
            break;
        }
      }
    },

    /**
     * @param {object} state 逻辑层状态快照
     * @param {number} dt 这一帧经过的时间（秒）
     * @param {object} view { camera, width, height }
     */
    update(state, dt, view) {
      const d = state.director;

      // ── 波次条 ──
      let text = '';
      if (d && d.enabled) {
        if (d.victory) text = `${d.zoneName} · 已通关`;
        else if (d.phase === 'wave') text = `${d.zoneName} · 第 ${d.wave}/${d.waves} 波 · 剩余 ${d.remaining}`;
        else if (d.phase === 'intermission') text = `${d.zoneName} · 第 ${d.wave}/${d.waves} 波已清除`;
        else if (d.phase === 'upgrade') text = `${d.zoneName} · 整备`;
        else if (d.phase === 'travel') text = `${d.zoneName} · 闸门已开启`;
        else if (d.phase === 'countdown') text = `${d.zoneName} · 第 ${Math.max(1, d.wave)}/${d.waves} 波 · 即将开始`;
        else if (d.phase === 'boss') text = `${d.zoneName} · 掘心者`;
        else text = d.zoneName;
      }
      if (text !== waveKey) {
        waveKey = text;
        waveText.textContent = text;
      }
      const show = text !== '';
      if (show !== waveVisible) {
        waveVisible = show;
        wave.classList.toggle('show', show);
      }

      // ── 中央提示：淡入 0.18 秒、淡出 0.4 秒 ──
      if (bannerShown) {
        bannerAge += dt;
        if (Number.isFinite(bannerLeft)) {
          bannerLeft = Math.max(0, bannerLeft - dt);
          if (bannerLeft <= 0) bannerShown = false;
        }
        const fadeIn = Math.min(1, bannerAge / 0.18);
        const fadeOut = Number.isFinite(bannerLeft) ? Math.min(1, bannerLeft / 0.4) : 1;
        const alpha = bannerShown ? Math.min(fadeIn, fadeOut) : 0;
        banner.style.opacity = alpha.toFixed(3);
        // 出现时略微上浮到位
        const lift = (1 - fadeIn) * 10;
        banner.style.transform = `translate(-50%, ${lift.toFixed(1)}px)`;
        if (!bannerShown) banner.style.opacity = '0';
      }

      // ── 方位箭头：某一波只剩最后几只时，把屏幕外的敌人标在屏幕边缘 ──
      let used = 0;
      if (d && d.showArrows && view && view.camera) {
        const list = state.entities;
        for (let i = 0; i < list.length && used < arrowPool.length; i++) {
          const e = list[i];
          if (e.faction !== 'enemy' || !e.alive || e.dead) continue;
          // 先看它在相机空间里是不是在镜头前方
          _c.set(e.x, e.height * 0.6, e.z).applyMatrix4(view.camera.matrixWorldInverse);
          const behind = _c.z > 0;
          _v.set(e.x, e.height * 0.6, e.z).project(view.camera);
          let nx = _v.x;
          let ny = _v.y;
          if (behind) {
            // 身后的目标：投影是镜像的，翻回来，方向才是对的
            nx = -nx;
            ny = -ny;
          }
          const off = behind || Math.abs(nx) > ARROW_MARGIN_X || Math.abs(ny) > ARROW_MARGIN_Y;
          if (!off) continue;
          const k = Math.max(Math.abs(nx) / ARROW_MARGIN_X, Math.abs(ny) / ARROW_MARGIN_Y, 1e-6);
          nx /= k;
          ny /= k;
          const slot = arrowPool[used++];
          const sx = (nx * 0.5 + 0.5) * view.width;
          const sy = (1 - (ny * 0.5 + 0.5)) * view.height;
          // 箭头尖朝外：0 = 正上方，顺时针为正
          const angle = Math.atan2(nx, ny);
          slot.node.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -50%) rotate(${angle.toFixed(3)}rad)`;
          slot.node.style.opacity = '1';
          slot.shown = true;
        }
      }
      for (let i = used; i < arrowPool.length; i++) {
        const slot = arrowPool[i];
        if (slot.shown) {
          slot.shown = false;
          slot.node.style.opacity = '0';
        }
      }

      // ── 升级卡片 ──
      const offering = !!(d && d.enabled && d.phase === 'upgrade' && Array.isArray(d.offer) && d.offer.length > 0);
      if (offering) {
        const offer = d.offer;
        const key = offer.map((o) => `${o.id}:${o.level}`).join('|');
        if (key !== offerKey) {
          offerKey = key;
          for (let i = 0; i < cards.length; i++) {
            const c = cards[i];
            const o = offer[i];
            if (!o) {
              c.card.style.display = 'none';
              c.id = null;
              continue;
            }
            c.card.style.display = '';
            c.id = o.id;
            c.name.textContent = o.name;
            c.desc.textContent = o.desc;
            const levelKey = `${o.level}/${o.maxLevel}`;
            if (levelKey !== c.levelKey) {
              c.levelKey = levelKey;
              c.level.textContent = o.level >= o.maxLevel ? `已满级（${o.maxLevel} 层）` : `第 ${o.level + 1} 层 · 上限 ${o.maxLevel} 层`;
              for (let k = 0; k < c.pipNodes.length; k++) {
                c.pipNodes[k].style.display = k < o.maxLevel ? '' : 'none';
                c.pipNodes[k].className = k < o.level ? 'on' : k === o.level ? 'next' : '';
              }
            }
          }
        }
      }
      if (offering !== upgradeShown) {
        upgradeShown = offering;
        upgrade.classList.toggle('show', offering);
        slideAge = 0;
        if (!offering) offerKey = '';
      }
      if (upgradeShown) {
        slideAge += dt;
        for (let i = 0; i < cards.length; i++) {
          const t = Math.min(1, Math.max(0, (slideAge - i * SLIDE_STAGGER) / SLIDE_TIME));
          const ease = 1 - (1 - t) * (1 - t);
          const c = cards[i];
          c.card.style.opacity = ease.toFixed(3);
          c.card.style.transform = `translateY(${((1 - ease) * 36).toFixed(1)}px)`;
        }
        backdrop.style.opacity = Math.min(1, slideAge / SLIDE_TIME).toFixed(3);
      }

      // ── 熔池灼烧 ──
      const inLava = state.player && state.player.inLava === true;
      burnLevel += ((inLava ? 1 : 0) - burnLevel) * (1 - Math.exp(-10 * dt));
      if (Math.abs(burnLevel - (inLava ? 1 : 0)) < 0.002) burnLevel = inLava ? 1 : 0;
      if (burnLevel > 0) {
        burnClock += dt;
        const pulse = 0.72 + 0.28 * Math.sin(burnClock * 11);
        burn.style.opacity = (burnLevel * pulse).toFixed(3);
      } else if (burn.style.opacity !== '0') {
        burn.style.opacity = '0';
      }
    },

    /** 清空提示、箭头与卡片（切场景时用） */
    clear() {
      bannerLeft = 0;
      bannerShown = false;
      banner.style.opacity = '0';
      for (const slot of arrowPool) {
        slot.shown = false;
        slot.node.style.opacity = '0';
      }
      if (upgradeShown) {
        upgradeShown = false;
        upgrade.classList.remove('show');
        offerKey = '';
      }
      burnLevel = 0;
      burn.style.opacity = '0';
    },
  };
}
