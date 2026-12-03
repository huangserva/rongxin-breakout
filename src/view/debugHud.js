/**
 * 表现层：左上角的调试信息（DOM）。
 *
 *   熔芯突围 · 步骤 1
 *   FPS / 玩家坐标 / 当前所在区域
 */

function row(label) {
  const line = document.createElement('div');
  line.className = 'row';
  const name = document.createElement('span');
  name.className = 'label';
  name.textContent = label;
  const value = document.createElement('span');
  value.className = 'value';
  value.textContent = '--';
  line.append(name, value);
  return { line, value };
}

/**
 * @param {HTMLElement} root
 */
export function createDebugHud(root) {
  root.textContent = '';

  const title = document.createElement('div');
  title.className = 'title';
  title.textContent = '熔芯突围 · 步骤 1';

  const fps = row('FPS');
  const pos = row('玩家坐标');
  const zone = row('当前区域');

  const hint = document.createElement('div');
  hint.className = 'hint';
  hint.textContent = '点击画面锁定鼠标 · WASD 移动 · Esc 退出锁定';

  root.append(title, fps.line, pos.line, zone.line, hint);

  let lastZone = '';
  let lastPos = '';

  return {
    /**
     * @param {object} state 逻辑层状态快照
     * @param {number} fpsValue 平滑后的帧率
     * @param {boolean} locked 指针是否已锁定
     */
    update(state, fpsValue, locked) {
      const p = state.player;
      const text = `(${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)})`;
      if (text !== lastPos) {
        pos.value.textContent = text;
        lastPos = text;
      }

      const zoneText =
        state.zone.kind === 'corridor'
          ? `${state.zone.name}`
          : `${state.zone.name}（${state.zone.id} 区）`;
      if (zoneText !== lastZone) {
        zone.value.textContent = zoneText;
        lastZone = zoneText;
      }

      fps.value.textContent = fpsValue > 0 ? fpsValue.toFixed(0) : '--';
      hint.classList.toggle('locked', locked);
      hint.textContent = locked
        ? '鼠标已锁定 · Esc 退出锁定'
        : '点击画面锁定鼠标 · WASD 移动 · Esc 退出锁定';
    },
  };
}
