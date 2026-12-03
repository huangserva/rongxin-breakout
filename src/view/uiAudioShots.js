// 以标准难度的同屏上限，使用现有工蜂与炮手驱动 1080p 负载。
function loadShot(zone, x, z, redAlert = false) {
  return {
    zone, x, z, redAlert, yaw: 0, pitch: -0.06, god: true, fire: true,
    spawn: false, fx: 'high',
    enemies: Array.from({ length: 14 }, (_, index) => ({
      kind: index % 2 ? 'gunner' : 'drone',
      x: x + (index % 7 - 3) * 2.5,
      z: z - 5.5 - Math.floor(index / 7) * 4 - (index % 2),
      ready: true,
    })),
  };
}

export const UI_AUDIO_SHOTS = {
  'ui-audio-load-a': loadShot('A', 0, 13),
  'ui-audio-load-b': loadShot('B', 0, -32),
  'ui-audio-load-c': loadShot('C', 0, -82, true),
};
