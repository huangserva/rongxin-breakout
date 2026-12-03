/**
 * 网址参数解析。
 *
 *   ?zone=A|B|C          玩家从对应区域开始「一局」（默认 A；B / C 直接从那一区的第 1 波 / 占位靶开始）
 *   ?seed=数字           设置随机种子
 *   ?fx=low|mid|high     强制画质档位（默认 high）
 *   ?whitebox=1          切回步骤 1 的白盒外观（留作对比镜头）
 *   ?debug=1             左上角显示 FPS / 帧时间 / draw calls / 三角形数 / 当前档位
 *   ?shot=场景名         进入一个固定的截图场景（见 src/view/shots.js）
 *   ?waves=0             关掉「一局」（波次导演与区域推进），退回沙盒；?spawn=0 是它的旧名字
 *   ?god=1               玩家无敌（调试用）
 *   ?targets=1           把 A 区的靶机放回来（默认移除）
 *   ?pillarsdown=1       C 区四根立柱的「被撞毁」残骸形态（逻辑层状态 + 表现层外观）
 *   ?redalert=1          C 区全场转红（表现层开关，以后 Boss 第二阶段使用）
 *
 * 这里只做解析与兜底，不碰游戏逻辑。
 */

import { resolveQuality } from './view/quality.js';

const ZONES = ['A', 'B', 'C'];

/** "1" / "true" / "yes" / "on" 视为真；空串与 "0" 视为假 */
function flag(value) {
  const raw = (value || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

/**
 * @param {string} search 形如 "?zone=B&seed=42" 的字符串
 * @returns {{
 *   zone: 'A'|'B'|'C', seed: number|undefined, invalidZone: boolean, invalidSeed: boolean,
 *   quality: {id: 'low'|'mid'|'high', forced: boolean, invalid: boolean},
 *   whitebox: boolean, debug: boolean, shot: string,
 *   waves: boolean, god: boolean, targets: boolean,
 *   pillarsDown: boolean, redAlert: boolean
 * }}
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

  return {
    zone,
    seed,
    invalidZone,
    invalidSeed,
    quality: resolveQuality(query.get('fx')),
    whitebox: flag(query.get('whitebox')),
    debug: flag(query.get('debug')),
    /** 「一局」（波次导演 + 区域推进）：默认开；?waves=0 或旧名字 ?spawn=0 关掉 */
    waves: (query.get('waves') ?? query.get('spawn') ?? '').trim() !== '0',
    god: flag(query.get('god')),
    targets: flag(query.get('targets')),
    pillarsDown: flag(query.get('pillarsdown')),
    redAlert: flag(query.get('redalert')),
    shot: (query.get('shot') || '').trim(),
  };
}
