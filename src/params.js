/**
 * 网址参数解析。
 *
 *   ?zone=A|B|C   玩家从对应区域的出生点开始（默认 A）
 *   ?seed=数字    设置随机种子
 *
 * 这里只做解析与兜底，不碰游戏逻辑。
 */

const ZONES = ['A', 'B', 'C'];

/**
 * @param {string} search 形如 "?zone=B&seed=42" 的字符串
 * @returns {{zone: 'A'|'B'|'C', seed: number|undefined, invalidZone: boolean, invalidSeed: boolean}}
 */
export function parseParams(search = '') {
  const query = new URLSearchParams(search);

  const rawZone = (query.get('zone') || '').trim().toUpperCase();
  const zone = ZONES.includes(rawZone) ? rawZone : 'A';
  const invalidZone = rawZone !== '' && !ZONES.includes(rawZone);

  const rawSeed = (query.get('seed') || '').trim();
  let seed;
  let invalidSeed = false;
  if (rawSeed !== '') {
    const value = Number(rawSeed);
    if (Number.isFinite(value)) {
      seed = value;
    } else {
      invalidSeed = true;
    }
  }

  return { zone, seed, invalidZone, invalidSeed };
}
