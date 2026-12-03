/**
 * 战斗 HUD（DOM）：准星、命中标记、弹匣与换弹进度、闪避冷却条、伤害数字。
 *
 * 全部是「固定的节点 + 每帧改样式」，不新建任何 DOM：
 *   - 准星四条短线：把当前扩散角换算成屏幕像素，改一个 CSS 变量 --gap；
 *   - 命中标记：一个节点，0.12 秒内显示；击毁时换成橙色并放大一点；
 *   - 伤害数字：16 个节点的对象池，命中时取一个出来，投影到屏幕上浮淡出；
 *   - 弹匣 / 换弹 / 闪避冷却：右下角与左下角各一块。
 *
 * 所有计时都用「这一帧过了多久」推进（而不是 CSS 动画），所以截图场景冻结画面时
 * 命中标记和伤害数字会停在原地，不会自己消失。
 */

import * as THREE from 'three';
import { CONFIG } from '../../sim/config.js';
import { EVENT } from '../../sim/events.js';
import { FX } from '../fx/fxConfig.js';

const _v = new THREE.Vector3();

function el(tag, className, parent) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (parent) parent.appendChild(node);
  return node;
}

/**
 * @param {object} options
 * @param {HTMLElement} options.crosshair 准星根节点（#crosshair）
 * @param {HTMLElement} options.weapon 弹匣面板根节点
 * @param {HTMLElement} options.dodge 闪避冷却条根节点
 * @param {HTMLElement} options.damage 伤害数字根节点
 */
export function createHud({ crosshair, weapon, dodge, damage }) {
  // ── 准星 ──
  crosshair.textContent = '';
  const lines = ['t', 'r', 'b', 'l'].map((dir) => el('i', `ch ch-${dir}`, crosshair));
  const marker = el('div', 'hitmarker', crosshair);
  for (let i = 0; i < 4; i++) el('i', '', marker);
  let gapShown = -1;
  let markerLeft = 0;
  let markerKill = false;

  // ── 弹匣 ──
  weapon.textContent = '';
  const weaponName = el('div', 'name', weapon);
  weaponName.textContent = CONFIG.weapon.name;
  const ammoRow = el('div', 'ammo', weapon);
  const ammoCur = el('span', 'cur', ammoRow);
  const ammoSep = el('span', 'sep', ammoRow);
  ammoSep.textContent = '/';
  const ammoMax = el('span', 'max', ammoRow);
  ammoMax.textContent = String(CONFIG.weapon.magazineSize);
  const reloadRow = el('div', 'reload', weapon);
  const reloadBar = el('div', 'bar', reloadRow);
  const reloadLabel = el('span', 'label', reloadRow);
  reloadLabel.textContent = '换弹中';
  let ammoShown = -1;
  let reloadShown = -1;

  // ── 闪避冷却条 ──
  dodge.textContent = '';
  const dodgeLabel = el('span', 'label', dodge);
  dodgeLabel.textContent = '闪避';
  const dodgeTrack = el('div', 'track', dodge);
  const dodgeBar = el('div', 'bar', dodgeTrack);
  let dodgeShown = -1;
  let dodgeReady = null;

  // ── 伤害数字对象池 ──
  damage.textContent = '';
  const pool = [];
  for (let i = 0; i < FX.damageNumber.pool; i++) {
    const node = el('div', 'dmg', damage);
    node.style.display = 'none';
    pool.push({ node, active: false, x: 0, y: 0, z: 0, age: 0, text: '' });
  }
  let poolCursor = 0;

  function spawnDamage(point, amount) {
    let slot = null;
    for (let k = 0; k < pool.length; k++) {
      const candidate = pool[(poolCursor + k) % pool.length];
      if (!candidate.active) {
        slot = candidate;
        poolCursor = (poolCursor + k + 1) % pool.length;
        break;
      }
    }
    if (!slot) {
      slot = pool[poolCursor];
      poolCursor = (poolCursor + 1) % pool.length;
    }
    slot.active = true;
    slot.age = 0;
    slot.x = point.x;
    slot.y = point.y + 0.12;
    slot.z = point.z;
    slot.text = String(Math.round(amount));
    slot.node.textContent = slot.text;
    slot.node.style.display = '';
  }

  return {
    /**
     * 消费一批事件：命中标记与伤害数字。
     * @param {Array<object>} events
     */
    handleEvents(events) {
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (ev.type === EVENT.DAMAGE) {
          markerLeft = FX.hitMarker.life;
          markerKill = ev.killed === true;
          marker.classList.toggle('kill', markerKill);
          spawnDamage(ev.point, ev.amount);
        }
      }
    },

    /**
     * @param {object} state 逻辑层状态快照
     * @param {number} dt 这一帧经过的时间（秒）
     * @param {object} view { camera, width, height }
     */
    update(state, dt, view) {
      const w = state.weapon;

      // ── 准星：扩散角 → 屏幕像素 ──
      const spread = (w.spreadDeg * Math.PI) / 180;
      const fov = (state.camera.fov * Math.PI) / 180;
      const pxPerRad = view.height / 2 / Math.tan(fov / 2);
      const gap = Math.round(Math.max(3, Math.tan(spread) * pxPerRad) * 2) / 2;
      if (gap !== gapShown) {
        gapShown = gap;
        crosshair.style.setProperty('--gap', `${gap}px`);
      }
      // 换弹时准星变淡
      const dim = w.reloading ? '0.35' : '1';
      if (crosshair.dataset.dim !== dim) {
        crosshair.dataset.dim = dim;
        for (const line of lines) line.style.opacity = dim;
      }

      // ── 命中标记 ──
      if (markerLeft > 0) {
        markerLeft = Math.max(0, markerLeft - dt);
        const shown = markerLeft > 0 ? '1' : '0';
        if (marker.style.opacity !== shown) marker.style.opacity = shown;
      }

      // ── 弹匣 ──
      if (w.magazine !== ammoShown) {
        ammoShown = w.magazine;
        ammoCur.textContent = String(ammoShown);
        ammoCur.classList.toggle('low', ammoShown <= CONFIG.weapon.magazineSize * 0.25);
      }
      const reloadProgress = w.reloading ? 1 - w.reloadLeft / CONFIG.weapon.reloadTime : -1;
      const reloadKey = Math.round(reloadProgress * 100);
      if (reloadKey !== reloadShown) {
        reloadShown = reloadKey;
        reloadRow.style.visibility = reloadKey >= 0 ? 'visible' : 'hidden';
        reloadBar.style.transform = `scaleX(${Math.max(0, reloadKey) / 100})`;
      }

      // ── 闪避冷却 ──
      const d = state.dodge;
      const dodgeProgress = 1 - Math.min(1, d.cooldownLeft / CONFIG.dodge.cooldown);
      const dodgeKey = Math.round(dodgeProgress * 100);
      if (dodgeKey !== dodgeShown) {
        dodgeShown = dodgeKey;
        dodgeBar.style.transform = `scaleX(${dodgeKey / 100})`;
      }
      const ready = d.cooldownLeft <= 0;
      if (ready !== dodgeReady) {
        dodgeReady = ready;
        dodge.classList.toggle('ready', ready);
      }

      // ── 伤害数字：投影到屏幕，上浮淡出 ──
      const cfg = FX.damageNumber;
      for (const slot of pool) {
        if (!slot.active) continue;
        slot.age += dt;
        if (slot.age >= cfg.life) {
          slot.active = false;
          slot.node.style.display = 'none';
          continue;
        }
        _v.set(slot.x, slot.y, slot.z).project(view.camera);
        if (_v.z > 1 || _v.z < -1) {
          slot.node.style.opacity = '0';
          continue;
        }
        const t = slot.age / cfg.life;
        const sx = (_v.x * 0.5 + 0.5) * view.width;
        const sy = (1 - (_v.y * 0.5 + 0.5)) * view.height - cfg.rise * (1 - (1 - t) * (1 - t));
        slot.node.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -50%)`;
        slot.node.style.opacity = String(t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4);
      }
    },

    /** 清空命中标记与伤害数字（切场景时用） */
    clear() {
      markerLeft = 0;
      marker.style.opacity = '0';
      for (const slot of pool) {
        slot.active = false;
        slot.node.style.display = 'none';
      }
    },
  };
}
