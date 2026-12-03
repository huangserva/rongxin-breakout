/**
 * 表现层：左上角的调试信息（DOM）。只在 ?debug=1 时显示。
 *
 *   熔芯突围 · 调试
 *   FPS / 帧时间 / draw calls / 三角形数 / 当前画质档位 / 玩家坐标 / 当前所在区域 /
 *   生命与护盾 / 存活敌人数 / 击杀数 / 当前武器 / 脉冲雷
 */

import { WEAPONS } from '../sim/weapons.js';

const HINT_UNLOCKED = '点击画面锁定鼠标 · WASD 移动 · 左键开火 · 右键瞄准 · R 换弹 / 重开 · 空格闪避 · 1/2/3 或滚轮换枪 · Q 脉冲雷';
const HINT_LOCKED = '左键开火 · 右键瞄准 · R 换弹 / 重开 · 空格闪避 · 1/2/3 或滚轮换枪 · Q 脉冲雷 · Esc 退出锁定';

/**
 * @param {HTMLElement} root
 * @param {object} [options]
 * @param {string} [options.qualityLabel] 当前画质档位（中文）
 */
export function createDebugHud(root, options = {}) {
  root.textContent = '';
  root.style.display = 'none';

  const title = document.createElement('div');
  title.className = 'title';
  title.textContent = '熔芯突围 · 调试'; // [ui-audio]

  const rows = {};
  for (const [key, label] of [
    ['fps', 'FPS'],
    ['frameMs', '帧时间'],
    ['calls', 'draw calls'],
    ['tris', '三角形'],
    ['quality', '画质档位'],
    ['pos', '玩家坐标'],
    ['zone', '当前区域'],
    ['vitals', '生命 / 护盾'],
    ['enemies', '存活敌人'],
    ['kills', '击杀数'],
    ['weapon', '当前武器'],
    ['grenade', '脉冲雷'],
  ]) {
    const line = document.createElement('div');
    line.className = 'row';
    const name = document.createElement('span');
    name.className = 'label';
    name.textContent = label;
    const value = document.createElement('span');
    value.className = 'value';
    value.textContent = '--';
    line.append(name, value);
    rows[key] = { line, value, last: '' };
  }

  const hint = document.createElement('div');
  hint.className = 'hint';
  hint.textContent = HINT_UNLOCKED;

  root.append(
    title,
    rows.fps.line,
    rows.frameMs.line,
    rows.calls.line,
    rows.tris.line,
    rows.quality.line,
    rows.pos.line,
    rows.zone.line,
    rows.vitals.line,
    rows.enemies.line,
    rows.kills.line,
    rows.weapon.line,
    rows.grenade.line,
    hint,
  );

  function set(key, text) {
    if (rows[key].last === text) return;
    rows[key].last = text;
    rows[key].value.textContent = text;
  }

  set('quality', options.qualityLabel || '--');

  return {
    setQuality: (label) => set('quality', label), // [ui-audio]
    /** 显示 / 隐藏整个面板 */
    setVisible(visible) {
      root.style.display = visible ? '' : 'none';
    },

    /**
     * @param {object} state 逻辑层状态快照
     * @param {number} fpsValue 平滑后的帧率
     * @param {boolean} locked 指针是否已锁定
     * @param {object} [stats] { frameMs, drawCalls, triangles }
     */
    update(state, fpsValue, locked, stats = {}) {
      const p = state.player;
      set('pos', `(${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)})`);
      set(
        'zone',
        state.zone.kind === 'corridor'
          ? `${state.zone.name}`
          : `${state.zone.name}（${state.zone.id} 区）`,
      );
      set('fps', fpsValue > 0 ? fpsValue.toFixed(0) : '--');
      set('frameMs', Number.isFinite(stats.frameMs) ? `${stats.frameMs.toFixed(1)} ms` : '--');
      set('vitals', `${Math.ceil(p.hp)} / ${Math.round(p.shield)}${p.dead ? '（损毁）' : ''}`);
      set('enemies', String(state.aliveEnemies ?? 0));
      set('kills', String(state.kills ?? 0));
      const w = state.weapon;
      const def = WEAPONS[w.id];
      set('weapon', def ? `${def.name} ${w.magazine}/${def.magazineSize}` : w.id);
      const g = state.grenade;
      set('grenade', g ? (g.ready ? '就绪' : `冷却 ${g.cooldownLeft.toFixed(1)}s`) : '--');
      set('calls', Number.isFinite(stats.drawCalls) ? String(stats.drawCalls) : '--');
      set('tris', Number.isFinite(stats.triangles) ? String(stats.triangles) : '--');

      hint.classList.toggle('locked', locked);
      hint.textContent = locked ? HINT_LOCKED : HINT_UNLOCKED;
    },
  };
}
