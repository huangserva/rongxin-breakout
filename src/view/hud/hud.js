/**
 * 战斗 HUD（DOM）：准星、命中标记、伤害数字、闪避冷却条、护盾 / 生命条、受伤方向弧形指示、机体损毁提示，
 * 以及步骤 5 新增的武器栏（右下角三把枪的名称与弹匣、当前武器高亮）、脉冲雷冷却圆环、轨道炮蓄力进度环。
 *
 * 全部是「固定的节点 + 每帧改样式」，不新建任何 DOM：
 *   - 准星四条短线：把当前扩散角换算成屏幕像素，改一个 CSS 变量 --gap；
 *   - 命中标记：一个节点，0.12 秒内显示；击毁时换成橙色并放大一点，
 *     弱点扫描暴击时换成黄色，被能量盾挡下时换成灰色；
 *   - 伤害数字：16 个节点的对象池，命中时取一个出来，投影到屏幕上浮淡出；
 *     暴击的伤害数字黄色放大，被盾挡下时显示灰色的「格挡」；
 *     Boss 的命中按部位区分：弱点黄色放大（眩晕加成时更大）、钻头偏灰并带「×0.5」、无敌时灰色「格挡」；
 *   - 武器栏：右下角三行（序号 / 名称 / 弹匣），当前武器高亮、换弹进度条；
 *   - 脉冲雷冷却圆环：武器栏左侧的一个圆环（conic-gradient 画进度）；
 *   - 轨道炮蓄力进度环：套在准星外圈，蓄力时才显示；
 *   - 闪避冷却条：左下角一块；
 *   - 护盾条（青）/ 生命条（白）：左下角两块，带数值；
 *   - 受伤方向弧：4 个节点的对象池，0.6 秒淡出；
 *   - 机体损毁提示：一个节点，死亡时显示。
 *
 * 所有计时都用「这一帧过了多久」推进（而不是 CSS 动画），所以截图场景冻结画面时
 * 命中标记和伤害数字会停在原地，不会自己消失。
 */

import * as THREE from 'three';
import { CONFIG } from '../../sim/config.js';
import { EVENT } from '../../sim/events.js';
import { FX } from '../fx/fxConfig.js';
import { WEAPONS } from '../../sim/weapons.js';

const _v = new THREE.Vector3();

/**
 * Boss 各部位的基础伤害倍率（不含眩晕加成）：用来判断这一发有没有吃到眩晕加成。
 * 实际倍率在事件里（ev.multiplier）；这里只是拿来比大小。
 */
const BOSS_PART_MUL = Object.freeze({
  core: CONFIG.boss.coreDamageMul,
  drill: CONFIG.boss.drillDamageMul,
  body: 1,
  armor: 1,
});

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
 * @param {HTMLElement} [options.vitals] 护盾 / 生命条根节点
 * @param {HTMLElement} [options.arcs] 受伤方向弧根节点
 * @param {HTMLElement} [options.dead] 机体损毁提示根节点
 * @param {boolean} [options.touch] 使用触控提示
 */
export function createHud({ crosshair, weapon, dodge, damage, vitals, arcs, dead, touch }) {
  // ── 准星 ──
  crosshair.textContent = '';
  const lines = ['t', 'r', 'b', 'l'].map((dir) => el('i', `ch ch-${dir}`, crosshair));
  const marker = el('div', 'hitmarker', crosshair);
  for (let i = 0; i < 4; i++) el('i', '', marker);
  let gapShown = -1;
  let markerLeft = 0;

  // ── 准星外圈的轨道炮蓄力进度环 ──
  const chargeRing = el('div', 'charge-ring', crosshair);
  let chargeShown = -1;
  let chargeVisible = false;

  // ── 武器栏：脉冲雷冷却圆环 + 三把枪（序号 / 名称 / 弹匣）──
  weapon.textContent = '';
  const skill = el('div', 'skill', weapon);
  const skillRing = el('div', 'ring', skill);
  const skillKey = el('span', 'key', skill);
  skillKey.textContent = touch ? '雷' : 'Q';
  const skillLabel = el('span', 'label', skill);
  skillLabel.textContent = '脉冲雷';
  let skillShown = -1;
  let skillReady = null;

  const arsenal = el('div', 'arsenal', weapon);
  const slotRows = [];
  for (let i = 0; i < 3; i++) {
    const row = el('div', 'slot', arsenal);
    const key = el('span', 'key', row);
    key.textContent = String(i + 1);
    const name = el('span', 'wname', row);
    const mag = el('span', 'mag', row);
    slotRows.push({ row, name, mag, key: '' });
  }
  const reloadRow = el('div', 'reload', arsenal);
  const reloadBar = el('div', 'bar', reloadRow);
  const reloadLabel = el('span', 'label', reloadRow);
  reloadLabel.textContent = '换弹中';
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

  // ── 护盾条（青）与生命条（白）──
  let shieldRow = null;
  let shieldBar = null;
  let shieldValue = null;
  let hpRow = null;
  let hpBar = null;
  let hpValue = null;
  let shieldShown = -1;
  let hpShown = -1;
  let shieldBroken = null;
  let hpLow = null;
  let shieldTrail; // [ui-audio]
  let hpTrail;
  if (vitals) {
    vitals.textContent = '';
    const makeRow = (kind, label) => {
      const row = el('div', `row ${kind}`, vitals);
      const name = el('span', 'label', row);
      name.textContent = label;
      const track = el('div', 'track', row);
      const trail = el('div', 'bar after-damage', track); // [ui-audio]
      const bar = el('div', 'bar', track);
      const value = el('span', 'value', row);
      value.textContent = '--';
      return { row, bar, value, trail };
    };
    const s = makeRow('shield', '护盾');
    shieldRow = s.row;
    shieldBar = s.bar;
    shieldTrail = s.trail; // [ui-audio]
    shieldValue = s.value;
    const h = makeRow('hp', '生命');
    hpRow = h.row;
    hpBar = h.bar;
    hpTrail = h.trail; // [ui-audio]
    hpValue = h.value;
  }

  // ── 受伤方向弧对象池 ──
  const arcPool = [];
  if (arcs) {
    arcs.textContent = '';
    for (let i = 0; i < FX.player.arc.pool; i++) {
      const node = el('div', 'arc', arcs);
      arcPool.push({ node, left: 0, angle: 0, strength: 1 });
    }
  }
  let arcCursor = 0;

  // ── 机体损毁提示 ──
  let deadShown = false;

  function spawnArc(fromX, fromZ, strength) {
    if (arcPool.length === 0) return;
    const slot = arcPool[arcCursor];
    arcCursor = (arcCursor + 1) % arcPool.length;
    slot.left = FX.player.arc.life;
    slot.strength = strength;
    slot.fromX = fromX;
    slot.fromZ = fromZ;
  }

  /**
   * 冒一个伤害数字。
   * @param {{x:number, y:number, z:number}} point 世界坐标
   * @param {number} amount 伤害值
   * @param {string} [kind] 样式类别（可叠加）：normal / crit（黄色放大）/ blocked（灰色「格挡」）/
   *   'crit core'（Boss 弱点）/ 'crit core stun'（弱点 + 眩晕加成，再大一点）/ drill（Boss 钻头，偏灰）
   * @param {string} [suffix] 数字后面的后缀（Boss 钻头的「×0.5」）
   */
  function spawnDamage(point, amount, kind = 'normal', suffix = '') {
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
    slot.text = kind === 'blocked' ? '格挡' : `${Math.round(amount)}${suffix}`;
    slot.node.textContent = slot.text;
    slot.node.className = kind === 'normal' ? 'dmg' : `dmg ${kind}`;
    // 「格挡」出现在命中点上方，避开准星与命中标记
    slot.node.style.marginTop = kind === 'blocked' ? '-30px' : '0';
    slot.node.style.display = '';
  }

  /** 命中标记：普通（白）/ 击毁（橙）/ 暴击（黄）/ 格挡（灰） */
  function showMarker(kind) {
    markerLeft = FX.hitMarker.life;
    marker.classList.toggle('kill', kind === 'kill');
    marker.classList.toggle('crit', kind === 'crit');
    marker.classList.toggle('blocked', kind === 'blocked');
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
          if (ev.part) {
            // Boss 的命中：伤害结算在 boss.js（部位倍率 / 无敌 / 阶段线），这里只负责把结果画出来
            if (ev.blocked === true) {
              // 无敌（登场 / 转阶段 / 击败演出）：这一发没掉血 → 灰色命中标记 + 灰色「格挡」
              showMarker('blocked');
              spawnDamage(ev.point, 0, 'blocked');
            } else if (ev.part === 'core' || ev.multiplier >= 2) {
              // 弱点：黄色放大的数字 + 黄色命中标记；吃到眩晕加成（倍率超过部位基础倍率）时再大一点
              const base = BOSS_PART_MUL[ev.part] || 1;
              showMarker('crit');
              spawnDamage(ev.point, ev.amount, ev.multiplier > base + 1e-6 ? 'crit core stun' : 'crit core');
            } else if (ev.part === 'drill') {
              // 钻头：倍率只有一半 → 普通命中标记 + 偏灰的数字 + 「×0.5」后缀
              const mul = typeof ev.multiplier === 'number' ? ev.multiplier : CONFIG.boss.drillDamageMul;
              showMarker('hit');
              spawnDamage(ev.point, ev.amount, 'drill', ` ×${Math.round(mul * 100) / 100}`);
            } else {
              // 机身：和打其它敌人一样
              showMarker(ev.killed === true ? 'kill' : 'hit');
              spawnDamage(ev.point, ev.amount, 'normal');
            }
          } else {
            showMarker(ev.killed === true ? 'kill' : ev.crit === true ? 'crit' : 'hit');
            spawnDamage(ev.point, ev.amount, ev.crit === true ? 'crit' : 'normal');
          }
        } else if (ev.type === EVENT.SHIELD_BLOCK) {
          // 打在能量盾上：灰色命中标记 + 灰色的「格挡」
          showMarker('blocked');
          spawnDamage(ev.point, 0, 'blocked');
        } else if (ev.type === EVENT.HURT) {
          // 方向弧：伤害越大越亮
          spawnArc(ev.fromX, ev.fromZ, Math.min(1, 0.55 + ev.amount / 40));
        } else if (ev.type === EVENT.RESTART) {
          for (const slot of arcPool) {
            slot.left = 0;
            slot.node.style.opacity = '0';
          }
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
      if (crosshair.dataset.weapon !== w.id) crosshair.dataset.weapon = w.id; // [ui-audio]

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

      // ── 武器栏：三把枪的名称与弹匣，当前武器高亮 ──
      const ars = state.arsenal;
      if (ars && ars.slots) {
        for (let i = 0; i < slotRows.length; i++) {
          const slot = ars.slots[i];
          const row = slotRows[i];
          if (!slot) continue;
          const current = slot.id === ars.current;
          const target = ars.switching && slot.id === ars.switchTo;
          const key = `${slot.id}|${slot.magazine}|${slot.magazineSize}|${current}|${target}`;
          if (key === row.key) continue;
          row.key = key;
          row.name.textContent = slot.name;
          row.mag.textContent = `${slot.magazine}/${slot.magazineSize}`;
          row.row.classList.toggle('current', current);
          row.row.classList.toggle('target', target && !current);
          row.row.classList.toggle('low', slot.magazine <= slot.magazineSize * 0.25);
        }
      }
      const reloadTime = WEAPONS[w.id] ? WEAPONS[w.id].reloadTime : CONFIG.weapon.reloadTime;
      const reloadProgress = w.reloading ? 1 - w.reloadLeft / reloadTime : -1;
      const reloadKey = Math.round(reloadProgress * 100);
      if (reloadKey !== reloadShown) {
        reloadShown = reloadKey;
        reloadRow.style.visibility = reloadKey >= 0 ? 'visible' : 'hidden';
        reloadBar.style.transform = `scaleX(${Math.max(0, reloadKey) / 100})`;
        reloadRow.style.setProperty('--reload', `${Math.max(0, reloadKey)}%`); // [ui-audio]
      }

      // ── 轨道炮蓄力进度环：套在准星外圈，蓄满时变亮 ──
      const def = WEAPONS[w.id];
      const charging = !!(def && def.charge && w.charging);
      const chargePct = charging ? Math.round(Math.min(1, w.charge / def.charge.time) * 100) : -1;
      if (charging !== chargeVisible) {
        chargeVisible = charging;
        chargeRing.classList.toggle('show', charging);
      }
      if (chargePct !== chargeShown) {
        chargeShown = chargePct;
        chargeRing.style.setProperty('--p', String(Math.max(0, chargePct)));
        chargeRing.classList.toggle('full', w.chargeFull === true);
      }

      // ── 脉冲雷冷却圆环 ──
      const gr = state.grenade;
      if (gr) {
        const ready = gr.ready === true;
        const pct = Math.round((1 - Math.min(1, gr.cooldownLeft / gr.cooldown)) * 100);
        const key = ready ? 100 : pct;
        if (key !== skillShown) {
          skillShown = key;
          skillRing.style.setProperty('--p', String(pct));
        }
        if (ready !== skillReady) {
          skillReady = ready;
          skill.classList.toggle('ready', ready);
        }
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

      // ── 护盾 / 生命 ──
      const p = state.player;
      if (shieldBar) {
        const shieldKey = Math.round(p.shield);
        if (shieldKey !== shieldShown) {
          shieldShown = shieldKey;
          shieldValue.textContent = String(shieldKey);
          shieldTrail.style.transform = shieldBar.style.transform = `scaleX(${Math.max(0, Math.min(1, p.shield / p.maxShield)).toFixed(3)})`;
        }
        const broken = p.shield <= 0;
        if (broken !== shieldBroken) {
          shieldBroken = broken;
          shieldRow.classList.toggle('broken', broken);
        }
        const hpKey = Math.ceil(p.hp);
        if (hpKey !== hpShown) {
          hpShown = hpKey;
          hpValue.textContent = String(hpKey);
          hpTrail.style.transform = hpBar.style.transform = `scaleX(${Math.max(0, Math.min(1, p.hp / p.maxHp)).toFixed(3)})`;
        }
        const low = p.hp < CONFIG.survival.lowHpThreshold;
        if (low !== hpLow) {
          hpLow = low;
          hpRow.classList.toggle('low', low);
        }
      }

      // ── 受伤方向弧：0.6 秒淡出，角度每帧按当前朝向重算（玩家转身时弧跟着转）──
      if (arcPool.length > 0) {
        const fx = -Math.sin(p.yaw);
        const fz = -Math.cos(p.yaw);
        const rx = Math.cos(p.yaw);
        const rz = -Math.sin(p.yaw);
        for (const slot of arcPool) {
          if (slot.left <= 0) continue;
          slot.left = Math.max(0, slot.left - dt);
          const dx = slot.fromX - p.x;
          const dz = slot.fromZ - p.z;
          const forward = dx * fx + dz * fz;
          const right = dx * rx + dz * rz;
          // 0 = 正前方（屏幕上方），顺时针为正（CSS 的 rotate 也是顺时针为正）
          const angle = Math.atan2(right, forward);
          const k = slot.left / FX.player.arc.life;
          slot.node.style.transform = `rotate(${angle.toFixed(3)}rad)`;
          slot.node.style.opacity = (k * slot.strength).toFixed(3);
        }
      }

      // ── 机体损毁提示 ──
      if (dead) {
        const show = p.dead === true;
        if (show !== deadShown) {
          deadShown = show;
          dead.classList.toggle('show', show);
        }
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
      for (const slot of arcPool) {
        slot.left = 0;
        slot.node.style.opacity = '0';
      }
    },
  };
}
