import { DIFFICULTIES } from '../sim/difficulty.js';

export const SETTINGS_KEY = 'rongxin.settings.v1';
export const RECORDS_KEY = 'rongxin.records.v1';
export const DEFAULTS = Object.freeze({
  difficulty: 'standard', quality: 'high', master: 0.85, music: 0.60,
  effects: 0.85, interface: 0.70, sensitivity: 1, invertY: false,
  fov: 60, shake: 1, damageNumbers: true, tutorialSeen: false,
});

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; }
  catch { return {}; }
}

function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { /* 存储不可用时，当前会话内仍可调整。 */ }
}

export function loadSettings(defaultQuality = DEFAULTS.quality) {
  const data = read(SETTINGS_KEY);
  const result = { ...DEFAULTS, quality: defaultQuality };
  for (const key of ['invertY', 'damageNumbers', 'tutorialSeen']) {
    if (typeof data[key] === 'boolean') result[key] = data[key];
  }
  const limits = { master: [0, 1], music: [0, 1], effects: [0, 1], interface: [0, 1],
    sensitivity: [0.25, 2.5], fov: [60, 90], shake: [0, 1] };
  for (const [key, [min, max]] of Object.entries(limits)) {
    if (Number.isFinite(data[key])) result[key] = Math.min(max, Math.max(min, data[key]));
  }
  if (['low', 'mid', 'high'].includes(data.quality)) result.quality = data.quality;
  if (Object.prototype.hasOwnProperty.call(DIFFICULTIES, data.difficulty)) result.difficulty = data.difficulty;
  return result;
}

export function saveSettings(settings) { write(SETTINGS_KEY, settings); }

export function loadRecords() {
  const data = read(RECORDS_KEY);
  return Object.fromEntries(Object.keys(DIFFICULTIES)
    .filter((key) => Number.isFinite(data[key]?.time) && data[key].time > 0)
    .map((key) => [key, data[key]]));
}

export function saveRecords(records) { write(RECORDS_KEY, records); }
