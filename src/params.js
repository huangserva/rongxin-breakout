/**
 * 网址参数解析。
 *
 *   ?zone=A|B|C          玩家从对应区域开始「一局」（默认 A；B / C 直接从那一区的第 1 波 / Boss 战开始）
 *   ?seed=数字           设置随机种子
 *   ?fx=low|mid|high     强制画质档位（默认 high）
 *   ?whitebox=1          切回步骤 1 的白盒外观（留作对比镜头）
 *   ?debug=1             左上角显示 FPS / 帧时间 / draw calls / 三角形数 / 当前档位
 *   ?shot=场景名         进入一个固定的截图场景（见 src/view/shots.js）
 *   ?waves=0             关掉「一局」（波次导演与区域推进），退回沙盒；?spawn=0 是它的旧名字
 *   ?god=1               玩家无敌（调试用）
 *   ?targets=1           把 A 区的靶机放回来（默认移除）
 *   ?pillarsdown=1       C 区四根立柱的「被撞毁」残骸形态（逻辑层状态 + 表现层外观）
 *   ?redalert=1          C 区全场转红（表现层开关；Boss 第二阶段起会由逻辑状态自动打开）
 *   ?boss=1              跳过 A、B 区，直接在 C 区打 Boss「掘心者」，并自动给玩家 6 个随机升级（用种子随机）
 *   ?bossphase=2|3       Boss 直接从对应阶段的血量开始
 *   ?bossintro=0         跳过 Boss 的登场演出（给测试和截图用）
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
 *   pillarsDown: boolean, redAlert: boolean,
 *   boss: boolean, bossPhase: 1|2|3|undefined, bossIntro: boolean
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

  const rawBossPhase = (query.get('bossphase') || '').trim();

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
    /** ?boss=1：跳过 A、B 区直接打 Boss（等价于 startZone=C + 一局 + 自动 6 个升级） */
    boss: flag(query.get('boss')),
    /** ?bossphase=2|3：Boss 直接从对应阶段的血量开始；其它值忽略 */
    bossPhase: rawBossPhase === '2' ? 2 : rawBossPhase === '3' ? 3 : undefined,
    /** ?bossintro=0：跳过登场演出 */
    bossIntro: (query.get('bossintro') || '').trim() !== '0',
    shot: (query.get('shot') || '').trim(),
  };
}
