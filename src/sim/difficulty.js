export const DIFFICULTIES = Object.freeze({
  patrol: Object.freeze({ label: '巡检', damage: 0.7, health: 0.85, extraEnemies: 0, bossInterval: 1 }),
  standard: Object.freeze({ label: '标准', damage: 1, health: 1, extraEnemies: 0, bossInterval: 1 }),
  meltdown: Object.freeze({ label: '熔毁', damage: 1.35, health: 1.2, extraEnemies: 4, bossInterval: 0.8 }),
});

export function difficultyFor(id) {
  return Object.prototype.hasOwnProperty.call(DIFFICULTIES, id) ? DIFFICULTIES[id] : DIFFICULTIES.standard;
}
