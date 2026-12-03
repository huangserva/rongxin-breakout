import { EVENT } from '../sim/events.js';

const lessons = [
  { label: '用 W A S D 移动机体', test: () => false },
  { label: '按鼠标左键开火，右键可精确瞄准', test: (event) => event.type === EVENT.FIRE },
  { label: '按空格键闪避', test: (event) => event.type === EVENT.DODGE },
  { label: '按 2、3 或滚动鼠标滚轮切换武器', test: (event) => event.type === EVENT.WEAPON_SWITCH_START },
  { label: '按住 Q 预瞄，松开投出脉冲雷', test: (event) => event.type === EVENT.GRENADE_THROW },
];

const touchLabels = [
  '拖动左半屏的摇杆移动机体', '点按「开火」攻击，右半屏可拖动瞄准', '点按「闪避」',
  '点按「换枪」切换武器', '按住「投雷」预瞄，松开投出脉冲雷',
];

export function createTutorial(touch = false) {
  let startedAt = 0;
  let lessonAt = 0;
  let distance = 0;
  let index = lessons.length;

  return {
    start(time, enabled) {
      startedAt = lessonAt = time;
      distance = 0;
      index = enabled ? 0 : lessons.length;
    },
    update(state, events, dt) {
      const lesson = lessons[index];
      if (!lesson) return false;
      if (state.time - startedAt >= 20) index = lessons.length;
      else {
        distance += state.player.speed * dt;
        if ((index === 0 && distance > 0.15) || events.some(lesson.test) || state.time - lessonAt >= 8) {
          index += 1;
          lessonAt = state.time;
        }
      }
      return index === lessons.length;
    },
    get active() { return index < lessons.length; },
    get label() { return (touch ? touchLabels[index] : lessons[index]?.label) ?? ''; },
  };
}
