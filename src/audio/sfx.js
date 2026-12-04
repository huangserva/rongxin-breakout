/**
 * 事件 → 声音。音频层只读逻辑层事件，不知道任何规则。
 *
 * 每一类声音都由「下载的 CC0 音效文件」和「代码合成层」两部分叠成（合成层见 synth.js），
 * 清单与音量都在下面的 SFX 里。文件与合成的对应关系：
 *
 *   开火        文件 laserSmall_000/001/002（随机一条，±5% 随机音高） + 合成低频冲击
 *   击中金属墙  文件 impactMetal_light_000/001/002/004        + 合成短促咔哒
 *   击中地面    文件 impactMetal_medium_000/003/004           + 合成短促咔哒
 *   命中目标    合成清脆提示音（每次命中都有）
 *   击毁        文件 explosionCrunch_000 + lowFrequency_explosion_001 + impactBell_heavy_004 + 合成下行确认音
 *   换弹        合成两段机械咔哒 + 文件 impactMetal（卸匣 / 上匣 / 拉栓）
 *   空仓        合成咔哒 + 文件 impactMetal_light_004
 *   闪避        合成气流扫频 + 文件 forceField_001
 *   脚步        文件 footstep_concrete_000–003（按移动动画的落脚节奏触发，±8% 随机音高）
 *
 * 步骤 4 新增（全部按与玩家的距离衰减，并按相对相机的左右方位做声像）：
 *   工蜂撕咬    合成金属刮擦 + 文件 impactMetal_light_000/001/002/004
 *   炮手蓄能    合成上行蓄能音（纯合成，没有音频文件）
 *   炮手开火    合成低频冲击 + 文件 laserSmall_001（降调到 0.62）
 *   能量弹撞墙  文件 impactMetal_light_* / impactMetal_medium_* + 合成短促咔哒
 *   滚雷引信    合成越来越急的滴滴（纯合成，没有音频文件）
 *   滚雷爆炸    文件 lowFrequency_explosion_001 + explosionCrunch_000 + 合成更沉的低频冲击
 *   敌人被击毁  文件 explosionCrunch_000 + impactMetal_medium_000/003/004
 *   玩家受伤    合成 + 文件 impactMetal_medium_000（降调到 0.85）
 *   护盾碎裂    合成 + 文件 impactGlass_light_000/001/002
 *   机体损毁    合成停机音 + 文件 lowFrequency_explosion_001
 *   重新开始    文件 forceField_000
 *
 * 步骤 5 新增（武器库 / 脉冲雷 / 掉落物）：
 *   脉冲步枪开火  文件 laserSmall_000/001/002 + 合成低频冲击（与步骤 3 相同，行为不变）
 *   熔切霰弹开火  文件 laserLarge_000–004 + lowFrequency_explosion_000 + 合成厚重低频；
 *                随后补一声上膛（文件 impactPlate_heavy_000/001）
 *   轨道炮蓄力    合成上行蓄能音 + 文件 spaceEngineLow_000
 *   轨道炮蓄满    合成明亮提示音 + 文件 forceField_002
 *   轨道炮取消    合成下滑泄能音 + 文件 forceField_003
 *   轨道炮发射    文件 laserLarge_000–004 + lowFrequency_explosion_000 + impactMetal_heavy_000 + 合成很沉的低频闷响
 *   换枪          文件 impactMetal_000–002（收枪）+ impactPlate_medium_000 + impactMetal_003/004（举枪）+ 合成咔哒
 *   霰弹换弹      合成咔哒 + 文件 impactPlate_heavy_000/001
 *   轨道炮换弹    合成咔哒 + 文件 impactMetal_000 + spaceEngineLow_000 + impactMetal_heavy_000
 *   换弹被打断    合成一声短咔哒 + 文件 impactMetal_002
 *   脉冲雷出手    文件 thrusterFire_000 + 合成气流
 *   脉冲雷落地    文件 impactMetal_004 + 合成咔哒
 *   脉冲雷起爆    文件 explosionCrunch_001/002 + forceField_004 + engineCircular_000 + 合成低频冲击与电磁嗡鸣
 *   脉冲雷就绪    文件 forceField_002 + 合成提示音
 *   脉冲雷冷却中  文件 impactMetal_003 + 合成两声低沉的滴滴
 *   敌人被眩晕    合成金属刮擦 + 文件 impactMetal_001
 *   掉落物出现    文件 forceField_004 + 合成提示音
 *   掉落物拾取    文件 forceField_004 + 合成两声上行提示音（三种掉落物音高不同）
 *   掉落物消失    文件 forceField_003 + 合成下滑提示音
 *
 * 步骤 6 新增（波次 / 区域推进 / 盾卫 / 局内升级）：
 *   能量盾格挡    文件 impactMetal_heavy_000 + impactPlate_medium_000 + 合成一声高频「叮」（按距离衰减）
 *   盾卫蓄力      文件 spaceEngineLow_000 + 合成上行蓄能音（0.9 秒，按距离衰减）
 *   盾卫冲撞      文件 thrusterFire_000 + 合成气流 + 一记低频
 *   盾卫撞墙      文件 impactMetal_heavy_000 + lowFrequency_explosion_001 + explosionCrunch_000 + 很沉的闷响
 *   盾卫撞到玩家  文件 impactMetal_heavy_000 + 合成闷响（受伤的声音仍由 HURT 事件负责）
 *   盾卫被击毁    文件 lowFrequency_explosion_001 + explosionCrunch_000 + impactMetal_heavy_000（比普通敌人重一档）
 *   爆裂弹头      文件 explosionCrunch_001/002 + 合成低频冲击（比滚雷爆炸轻）
 *   闸门开启      文件 spaceEngineLow_000 + engineCircular_000 + impactPlate_heavy + 合成低频与蒸汽嘶声
 *   闸门关闭      文件 spaceEngineLow_000 + impactMetal_heavy_000 + 合成低频（落地的闷响）
 *   一波开始      文件 forceField_000 + 合成两声警报滴滴
 *   一波清除      合成两声上行提示音
 *   升级三选一    文件 forceField_002 + 合成提示音
 *   升级确认      文件 forceField_004 + 合成确认音
 *   熔池灼烧      合成嘶声 + 一记很轻的低频（每 0.25 秒一次）
 *   进入新区域    文件 engineCircular_000 + 合成低频
 *   通关          文件 impactBell_heavy_004 + 合成一串上行提示音
 *   玩家被击退    合成气流
 *
 * 步骤 7 新增（C 区 Boss「掘心者」；全部带厚重的低频）：
 *   登场开始      文件 impactPlate_heavy + lowFrequency_explosion_000 + 合成闷响 / 井口蒸汽 / 整段登场的低频轰鸣
 *   咆哮          文件 lowFrequency_explosion_001 + impactMetal_heavy + spaceEngineLow + 合成低频吼声
 *   前摇提示音    每个招式各不相同（全部合成）：
 *                 弹幕 = 两门炮先后充能的高频上扬；冲撞 = 钻头加速的锯齿上升 + 低频轰鸣；
 *                 震地 = 沉重的抬升音；熔流喷发 = 气泡咕噜 + 上升；召唤 = 金属撞击 + 电子音；
 *                 光束 = 长充电的尖锐上扬 + 低频
 *   冲撞出手      文件 spaceEngineLow + engineCircular + 合成引擎 / 履带轰鸣
 *   撞柱          文件 explosionCrunch + lowFrequency_explosion + 合成强低频冲击（两个事件同一拍，只响一次）
 *   撞墙          文件 impactMetal_heavy + impactMetal（降调）+ 合成闷响
 *   眩晕          合成电流滋声 + 一记低频
 *   震地砸下      文件 lowFrequency_explosion + explosionCrunch + 合成很沉的闷响
 *   熔流预警 / 喷发 / 灼烧   合成咕噜 / 低频 + 蒸汽 / 轻嘶声
 *   召唤完成      文件 forceField_004 + 合成两声提示音
 *   回旋光束      常驻节点：低频嗡鸣 + 高频嘶声（beamEnd / 重开 / 阵亡时收掉）
 *   转阶段        文件 lowFrequency_explosion + explosionCrunch + 合成爆炸 + 越来越急的警报
 *   击败          连续小爆炸 / 大爆炸 / 停机下沉
 *   音乐加码      音频底座里没有背景音乐，所以第二阶段起加一层常驻的低频脉冲（第三阶段更快更响），
 *                 击败 / 重开 / 阵亡时收掉
 */

import { EVENT } from '../sim/events.js';
import { isEnemyKind } from '../sim/enemies.js';
import { thump, click, ping, confirm, whoosh, scrape, charge, blast, beep, beepSequence, hurt, shieldBreak, shutdown } from './synth.js';

/** 音频层可调数值：音量（0..1）、随机音高幅度 */
export const SFX = Object.freeze({
  fire: { fileVolume: 0.5, pitchJitter: 0.05, thump: 0.42 },
  impactWorld: { fileVolume: 0.42, pitchJitter: 0.06, click: 0.18 },
  impactGround: { fileVolume: 0.38, pitchJitter: 0.06, click: 0.16 },
  hitMark: { peak: 0.3, frequency: 1320 },
  destroy: { crunch: 0.7, low: 0.6, bell: 0.32, confirm: 0.4 },
  reload: { click: 0.32, fileVolume: 0.3 },
  dryFire: { click: 0.3, fileVolume: 0.28 },
  dodge: { whoosh: 0.32, fileVolume: 0.34, pitch: 1.15 },
  footstep: { fileVolume: 0.26, pitchJitter: 0.08 },

  // ── 步骤 4：敌人与生存 ──
  // 带 refDistance / maxDistance 的条目按与玩家的距离衰减，并按相对相机的左右方位做声像。
  /** 工蜂撕咬：金属刮擦 + 一声金属撞击 */
  enemyClaw: { scrape: 0.36, fileVolume: 0.3, refDistance: 5, maxDistance: 30 },
  /** 炮手蓄能（预警线亮起）：上行的蓄能音 */
  enemyTelegraph: { charge: 0.2, refDistance: 10, maxDistance: 46 },
  /** 炮手开火：低频冲击 + 下滑的「咻」+ 一声低沉的激光 */
  enemyFire: { blast: 0.4, fileVolume: 0.34, pitch: 0.62, refDistance: 10, maxDistance: 46 },
  /** 能量弹撞墙 / 命中 */
  boltHit: { fileVolume: 0.4, click: 0.16, refDistance: 8, maxDistance: 40 },
  /** 滚雷引信：越来越急的滴滴 */
  rollerArm: { beep: 0.26, refDistance: 6, maxDistance: 30 },
  /** 滚雷爆炸：低频爆炸声 + 碎裂声 + 一记更沉的低频冲击 */
  explosion: { low: 0.95, crunch: 0.6, thump: 0.55, refDistance: 12, maxDistance: 70 },
  /** 工蜂 / 炮手被击毁 */
  enemyDeath: { crunch: 0.5, metal: 0.4, refDistance: 8, maxDistance: 40 },
  /** 玩家受伤 */
  playerHurt: { peak: 0.42, fileVolume: 0.3 },
  /** 护盾被打破 */
  shieldBreak: { peak: 0.34, fileVolume: 0.42 },
  /** 机体损毁 */
  playerDead: { peak: 0.42, low: 0.6 },
  /** 重新开始 */
  restart: { fileVolume: 0.4 },

  // ── 步骤 5：武器库 / 脉冲雷 / 掉落物 ──
  /** 熔切霰弹开火：大功率激光 + 低频爆炸 + 合成厚重低频；随后自动补一声上膛 */
  shotgunFire: {
    fileVolume: 0.62,
    low: 0.5,
    pitch: 0.86,
    pitchJitter: 0.04,
    thump: 0.62,
    click: 0.22,
    rackDelay: 0.3,
    rackVolume: 0.4,
  },
  /** 轨道炮发射：大功率激光 + 低频爆炸 + 重金属 + 一记很沉的低频闷响 */
  railFire: {
    fileVolume: 0.58,
    low: 0.85,
    metal: 0.5,
    pitch: 0.68,
    pitchJitter: 0.03,
    thump: 0.78,
    tail: 0.3,
  },
  /** 轨道炮蓄力：低沉的引擎声 + 一路上行的蓄能音 */
  railCharge: { fileVolume: 0.3, peak: 0.24, from: 140, to: 920 },
  /** 蓄满：一声明亮的提示 */
  railChargeFull: { fileVolume: 0.34, peak: 0.26, frequency: 1760 },
  /** 蓄力被取消：下滑的泄能声 */
  railChargeCancel: { fileVolume: 0.3, peak: 0.2 },
  /** 换枪：收枪与举枪各一声 */
  weaponSwitch: { fileVolume: 0.34, click: 0.22 },
  /** 熔切霰弹换弹（1.8 秒）：比步枪重一档的机械声 */
  shotgunReload: { click: 0.34, fileVolume: 0.42 },
  /** 轨道炮换弹（2.2 秒）：能量装填 */
  railReload: { click: 0.3, fileVolume: 0.4 },
  /** 换弹被打断（换枪） */
  reloadCancel: { click: 0.24, fileVolume: 0.24 },
  /** 脉冲雷出手 */
  grenadeThrow: { fileVolume: 0.4, whoosh: 0.26 },
  /** 脉冲雷落地 */
  grenadeLand: { fileVolume: 0.36, click: 0.2, refDistance: 8, maxDistance: 40 },
  /** 脉冲雷起爆：电磁球 + 贴地冲击环 */
  grenadeExplode: {
    crunch: 0.5,
    field: 0.6,
    engine: 0.5,
    blast: 0.5,
    hum: 0.22,
    refDistance: 12,
    maxDistance: 70,
  },
  /** 脉冲雷冷却完成 */
  grenadeReady: { fileVolume: 0.26, peak: 0.2 },
  /** 冷却没好时按了 Q */
  grenadeDenied: { fileVolume: 0.26, beep: 0.16 },
  /** 敌人被眩晕：电流滋声 */
  enemyStun: { scrape: 0.24, fileVolume: 0.26 },
  /** 掉落物出现 */
  pickupDrop: { fileVolume: 0.24, peak: 0.16, refDistance: 8, maxDistance: 36 },
  /** 掉落物被拾取（三种掉落物音高不同） */
  pickupCollect: { fileVolume: 0.34, peak: 0.26 },
  /** 掉落物到时间消失 */
  pickupExpire: { fileVolume: 0.16, peak: 0.12, refDistance: 8, maxDistance: 36 },

  // ── 步骤 6：波次 / 区域推进 / 盾卫 / 局内升级 ──
  /** 能量盾格挡：重金属 + 一声清脆的高频「叮」 */
  guardBlock: { metal: 0.46, plate: 0.3, ping: 0.24, frequency: 2100, refDistance: 10, maxDistance: 50 },
  /** 盾卫蓄力（0.9 秒）：低沉的引擎声 + 一路上行的蓄能音 */
  guardWindup: { engine: 0.34, charge: 0.24, from: 110, to: 640, refDistance: 12, maxDistance: 60 },
  /** 盾卫冲出去：推进器 + 气流 + 一记低频 */
  guardCharge: { thruster: 0.5, whoosh: 0.34, thump: 0.5, refDistance: 12, maxDistance: 60 },
  /** 盾卫撞墙：重金属 + 低频爆炸 + 碎裂 + 一记很沉的闷响 */
  guardWallHit: {
    metal: 0.7,
    low: 0.66,
    crunch: 0.4,
    thump: 0.7,
    refDistance: 14,
    maxDistance: 80,
  },
  /** 盾卫撞到玩家：厚重的一记闷响 + 金属（受伤提示音仍由 HURT 事件负责） */
  guardPlayerHit: { metal: 0.5, thump: 0.62 },
  /** 盾卫被击毁：比普通敌人重一档 */
  guardDeath: { low: 0.7, crunch: 0.6, metal: 0.5, thump: 0.6, refDistance: 12, maxDistance: 70 },
  /** 爆裂弹头的小爆炸 */
  warhead: { crunch: 0.42, thump: 0.42, refDistance: 10, maxDistance: 55 },
  /** 闸门开启：低沉引擎 + 机械声 + 蒸汽嘶声 */
  gateOpen: {
    engine: 0.5,
    circular: 0.4,
    plate: 0.4,
    thump: 0.4,
    steam: 0.2,
    refDistance: 14,
    maxDistance: 70,
  },
  /** 闸门关闭：低沉引擎 + 机械声 + 落地的闷响 */
  gateClose: { engine: 0.46, metal: 0.44, thump: 0.56, refDistance: 14, maxDistance: 70 },
  /** 一波开始：两声警报似的滴滴 + 力场声 */
  waveStart: { fileVolume: 0.3, beep: 0.2 },
  /** 一波清除：两声上行提示音 */
  waveCleared: { ping: 0.26 },
  /** 升级三选一出现 */
  upgradeOffer: { fileVolume: 0.3, ping: 0.2 },
  /** 升级确认：确认音 + 力场声 */
  upgradePicked: { fileVolume: 0.42, confirm: 0.42 },
  /** 熔池灼烧（每 0.25 秒结算一次）：嘶声 + 一记很轻的低频 */
  lavaBurn: { scrape: 0.2, thump: 0.22 },
  /** 进入新区域 */
  zoneEnter: { fileVolume: 0.3, thump: 0.3 },
  /** 通关：钟声 + 一串上行提示音 */
  victory: { bell: 0.42, ping: 0.3 },
  /** 玩家被击退 */
  knockback: { whoosh: 0.28 },

  // ── 步骤 7：C 区 Boss「掘心者」 ──
  // 场地大、玩家基本都在 20 米内，所以 refDistance 给得比小怪大得多（衰减更慢），但仍然带声像。
  /** 登场开始：闸门在身后落下的重响 + 井口盖板打开的蒸汽与整段登场的低频轰鸣 */
  bossIntro: { plate: 0.6, low: 0.55, thump: 0.7, steam: 0.2, rumble: 0.34, refDistance: 22, maxDistance: 100 },
  /** 咆哮：厚重的低频吼声 */
  bossRoar: { low: 0.85, metal: 0.45, engine: 0.5, growl: 0.6, breath: 0.24, refDistance: 22, maxDistance: 100 },
  /** 扇形弹幕前摇：两门炮先后充能的高频上扬 */
  bossWindupBarrage: { charge: 0.2, chargeHigh: 0.14, thump: 0.4, refDistance: 20, maxDistance: 90 },
  /** 钻头冲撞前摇：钻头加速的锯齿上升音 + 低频轰鸣 */
  bossWindupCharge: { charge: 0.26, rumble: 0.4, refDistance: 20, maxDistance: 90 },
  /** 震地前摇：沉重的抬升音 */
  bossWindupSlam: { rumble: 0.5, thump: 0.3, refDistance: 20, maxDistance: 90 },
  /** 熔流喷发前摇：气泡 / 岩浆的咕噜 + 上升 */
  bossWindupEruption: { bubbles: 0.22, charge: 0.16, refDistance: 20, maxDistance: 90 },
  /** 召唤前摇：金属撞击 + 电子音 */
  bossWindupSummon: { metal: 0.5, plate: 0.34, beep: 0.2, thump: 0.4, refDistance: 20, maxDistance: 90 },
  /** 回旋光束前摇：长充电的尖锐上扬 + 低频 */
  bossWindupBeam: { charge: 0.2, sweep: 0.16, rumble: 0.4, refDistance: 20, maxDistance: 90 },
  /** 弹幕打出一排 */
  bossBarrageRow: { fileVolume: 0.3, thump: 0.36, refDistance: 18, maxDistance: 90 },
  /** 冲撞出手：引擎 / 履带轰鸣 */
  bossCharge: { engine: 0.6, circular: 0.46, rumble: 0.5, thump: 0.55, refDistance: 20, maxDistance: 90 },
  /** 钻头撞到玩家 */
  bossChargeHit: { metal: 0.5, thump: 0.62 },
  /** 撞柱：混凝土碎裂 + 强低频冲击 */
  bossPillar: { crunch: 0.66, low: 0.8, metal: 0.4, thump: 0.85, refDistance: 20, maxDistance: 100 },
  /** 撞墙：金属撞击 */
  bossWall: { metal: 0.7, sci: 0.4, thump: 0.6, refDistance: 20, maxDistance: 100 },
  /** 进入眩晕：电流滋声 + 一记低频 */
  bossStun: { scrape: 0.26, metal: 0.3, thump: 0.4, refDistance: 20, maxDistance: 90 },
  /** 震地砸下 */
  bossSlam: { low: 0.8, crunch: 0.5, thump: 0.85, refDistance: 20, maxDistance: 100 },
  /** 熔流预警圈出现 */
  bossEruptionWarn: { bubbles: 0.16, refDistance: 14, maxDistance: 70 },
  /** 熔柱喷出 */
  bossEruption: { low: 0.6, steam: 0.22, thump: 0.55, refDistance: 16, maxDistance: 90 },
  /** 灼烧区结算（每 0.25 秒一次）：与熔池灼烧同一档 */
  bossBurn: { scrape: 0.16, thump: 0.16 },
  /** 召唤完成 */
  bossSummon: { field: 0.4, ping: 0.2, thump: 0.4, refDistance: 20, maxDistance: 90 },
  /** 回旋光束：常驻的低频嗡鸣 + 高频嘶声（level = 整层持续音的音量） */
  bossBeam: { level: 0.2, thump: 0.5 },
  /** 光束扫到柱子 */
  bossBeamPillar: { click: 0.2, fileVolume: 0.26, refDistance: 18, maxDistance: 90 },
  /** 转阶段：爆炸 + 警报 */
  bossPhaseShift: { low: 0.9, crunch: 0.6, thump: 0.8, alarm: 0.24 },
  /** 击败开始：低频一路下滑 + 引擎熄火 */
  bossDefeat: { low: 0.8, engine: 0.5, rumble: 0.5 },
  /** 击败：一次小爆炸（每 0.22 秒一次） */
  bossDefeatBlast: { crunch: 0.5, thump: 0.5, refDistance: 22, maxDistance: 100 },
  /** 击败：大爆炸 */
  bossDefeatBig: { low: 1.0, crunch: 0.8, metal: 0.5, thump: 0.95, rumble: 0.6 },
  /** 击败演出结束：停机下沉 + 蒸汽 */
  bossDefeatEnd: { engine: 0.5, steam: 0.2, shutdown: 0.4 },
  /** Boss 战压迫感：第二阶段起的低频脉冲（level2 / level3 = 整层音量，rate = 每秒脉动几次） */
  bossPressure: { level2: 0.12, level3: 0.17, rate2: 1.5, rate3: 2.3 },
});

const LASERS = ['laserA', 'laserB', 'laserC'];
const METAL_LIGHT = ['metalLightA', 'metalLightB', 'metalLightC', 'metalLightD'];
const METAL_MEDIUM = ['metalMediumA', 'metalMediumB', 'metalMediumC'];
const GLASS = ['glassLightA', 'glassLightB', 'glassLightC'];
const FOOTSTEPS = ['footstepA', 'footstepB', 'footstepC', 'footstepD'];

// ── 步骤 5 ──
const LASER_LARGE = ['laserLargeA', 'laserLargeB', 'laserLargeC', 'laserLargeD', 'laserLargeE'];
const SCI_METAL = ['sciMetalA', 'sciMetalB', 'sciMetalC', 'sciMetalD', 'sciMetalE'];
const PLATE_HEAVY = ['plateHeavyA', 'plateHeavyB'];

/** 三种掉落物拾取时的提示音音高（修复包低、护盾电池中、技能充能高） */
const PICKUP_TONES = Object.freeze({ repair: 880, shield: 1175, charge: 1568 });

/** 每个 AudioContext 一份白噪声缓冲（1 秒）：常驻持续音的高频嘶声用（synth.js 的那份没有导出） */
const hissCache = new WeakMap();

function hissBuffer(ctx) {
  let buffer = hissCache.get(ctx);
  if (buffer) return buffer;
  const length = ctx.sampleRate;
  buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // 固定种子：同一个声音每次都一样
  let state = 0x9e3779b9;
  for (let i = 0; i < length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    data[i] = ((state >>> 0) / 4294967296) * 2 - 1;
  }
  hissCache.set(ctx, buffer);
  return buffer;
}

/**
 * 低频轰鸣：一路低频锯齿（过低通）+ 一路低八度正弦，音高从 from 滑到 to，缓慢起音。
 * Boss 的咆哮 / 抬升 / 引擎 / 下滑都用它垫底（attack 必须小于 duration）。
 */
function rumble(ctx, out, t, { from = 60, to = 40, duration = 0.8, peak = 0.4, attack = 0.08, cutoff = 240 } = {}) {
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoff, t);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(peak, t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  filter.connect(gain);
  gain.connect(out);
  for (const [type, mult, level] of [
    ['sawtooth', 1, 1],
    ['sine', 0.5, 0.9],
  ]) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from * mult, t);
    osc.frequency.exponentialRampToValueAtTime(to * mult, t + duration);
    const part = ctx.createGain();
    part.gain.value = level;
    osc.connect(part);
    part.connect(filter);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }
}

/**
 * 气泡 / 岩浆的咕噜：一串短促的上滑正弦，越往后音越高（时间与音高都是算出来的，每次都一样）。
 */
function bubbles(ctx, out, t, { duration = 0.8, peak = 0.2, count = 7, from = 150, to = 520 } = {}) {
  for (let i = 0; i < count; i++) {
    const k = count > 1 ? i / (count - 1) : 0;
    const start = t + (duration * 0.9 * i) / count;
    const base = from + (to - from) * k;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(base * 0.7, start);
    osc.frequency.exponentialRampToValueAtTime(base * 1.5, start + 0.09);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.1);
    osc.connect(gain);
    gain.connect(out);
    osc.start(start);
    osc.stop(start + 0.12);
  }
}

/** 尖锐的上扬：一路三角波从 from 滑到 to，音量一路顶到最后（光束的长充电） */
function sweep(ctx, out, t, { from = 700, to = 3400, duration = 1.0, peak = 0.16 } = {}) {
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + duration);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(peak, t + duration * 0.85);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  osc.connect(gain);
  gain.connect(out);
  osc.start(t);
  osc.stop(t + duration + 0.02);
}

function makeRand(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {object} audio createAudio 的结果
 */
export function createSfx(audio) {
  const rand = makeRand(0x51f15eed);
  const pick = (list) => list[(rand() * list.length) | 0];
  const jitter = (amount) => 1 + (rand() * 2 - 1) * amount;

  /** 各类声音被触发的次数（报告用） */
  const counts = {
    fire: 0,
    impactWorld: 0,
    impactGround: 0,
    hitMark: 0,
    destroy: 0,
    reload: 0,
    dryFire: 0,
    dodge: 0,
    footstep: 0,
    enemyClaw: 0,
    enemyTelegraph: 0,
    enemyFire: 0,
    boltHit: 0,
    rollerArm: 0,
    explosion: 0,
    enemyDeath: 0,
    playerHurt: 0,
    shieldBreak: 0,
    playerDead: 0,
    restart: 0,
    // ── 步骤 5 ──
    shotgunFire: 0,
    railFire: 0,
    railCharge: 0,
    railChargeFull: 0,
    railChargeCancel: 0,
    weaponSwitch: 0,
    reloadCancel: 0,
    grenadeThrow: 0,
    grenadeLand: 0,
    grenadeExplode: 0,
    grenadeReady: 0,
    grenadeDenied: 0,
    enemyStun: 0,
    pickupDrop: 0,
    pickupCollect: 0,
    pickupExpire: 0,
    // ── 步骤 6 ──
    guardBlock: 0,
    guardWindup: 0,
    guardCharge: 0,
    guardWallHit: 0,
    guardPlayerHit: 0,
    guardDeath: 0,
    warhead: 0,
    gateOpen: 0,
    gateClose: 0,
    waveStart: 0,
    waveCleared: 0,
    upgradeOffer: 0,
    upgradePicked: 0,
    lavaBurn: 0,
    zoneEnter: 0,
    victory: 0,
    knockback: 0,
    // ── 步骤 7：Boss ──
    bossIntro: 0,
    bossRoar: 0,
    bossWindupBarrage: 0,
    bossWindupCharge: 0,
    bossWindupSlam: 0,
    bossWindupEruption: 0,
    bossWindupSummon: 0,
    bossWindupBeam: 0,
    bossBarrageRow: 0,
    bossCharge: 0,
    bossChargeHit: 0,
    bossPillar: 0,
    bossWall: 0,
    bossStun: 0,
    bossSlam: 0,
    bossEruptionWarn: 0,
    bossEruption: 0,
    bossBurn: 0,
    bossSummon: 0,
    bossBeam: 0,
    bossBeamPillar: 0,
    bossPhaseShift: 0,
    bossDefeat: 0,
    bossDefeatBlast: 0,
    bossDefeatBig: 0,
    bossDefeatEnd: 0,
  };

  /** 听者（相机）位置与右向量：算距离衰减与左右声像用 */
  const listener = { x: 0, z: 0, rx: 1, rz: 0 };

  /**
   * 距离衰减 + 声像。
   * 增益 = refDistance / 距离（距离不超过 refDistance 时为 1），超过 maxDistance 就不发声。
   * 声像 = 声源方向在相机右向量上的投影（-1 左 … 1 右），最偏到 0.8。
   * @returns {{gain: number, pan: number}|null} 超出可闻距离时返回 null
   */
  function spatial(x, z, cfg) {
    const dx = x - listener.x;
    const dz = z - listener.z;
    const dist = Math.hypot(dx, dz);
    if (dist > cfg.maxDistance) return null;
    const gain = dist <= cfg.refDistance ? 1 : cfg.refDistance / dist;
    const pan = dist > 0.4 ? Math.max(-1, Math.min(1, (dx * listener.rx + dz * listener.rz) / dist)) * 0.8 : 0;
    return { gain, pan };
  }

  // ── 常驻持续音：回旋光束的嗡鸣与 Boss 战的压迫感 ──
  // audio.js 只有「一次性」的文件 / 合成发声，没有能中途收掉的句柄，所以这两层直接挂在主音量上
  // （仍然走压缩器），起停都由事件驱动，不在每帧里建节点，也不占 24 个发声名额。

  /**
   * @typedef {object} DroneVoice
   * @property {boolean} on 现在是否在响
   * @property {GainNode|null} gain 整层的音量节点
   * @property {Array<AudioScheduledSourceNode>} nodes 这一层里要停的音源
   * @property {boolean} want 逻辑层希望它在响（音频还没解锁时先记着）
   * @property {number} level 压迫感用到：第几阶段（2 / 3）
   */

  /** @type {DroneVoice} */
  const beamVoice = { on: false, gain: null, nodes: [], want: false, level: 0 };
  /** @type {DroneVoice} */
  const pressureVoice = { on: false, gain: null, nodes: [], want: false, level: 0 };

  /**
   * 起一层持续音。build(ctx, 输出节点, 起始时间, 要停的音源数组) 里自己搭振荡器 / 噪声并 start。
   * @returns {boolean} 是否真的起了
   */
  function startDrone(voice, level, build, bus = 'effects') {
    const ctx = audio.context;
    const out = audio.bus(bus);
    if (voice.on || !ctx || !out || !audio.ready) return false;
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), now + 0.2);
    gain.connect(out);
    const nodes = [];
    build(ctx, gain, now, nodes);
    voice.gain = gain;
    voice.nodes = nodes;
    voice.on = true;
    return true;
  }

  /** 收掉一层持续音：音量在 fade 秒内滑到 0，然后停掉全部音源 */
  function stopDrone(voice, fade = 0.3) {
    if (!voice.on) return;
    const ctx = audio.context;
    const now = ctx ? ctx.currentTime : 0;
    const gain = voice.gain;
    if (gain && ctx) {
      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + fade);
      } catch {
        // 节点已经被拆掉了：忽略
      }
    }
    for (const node of voice.nodes) {
      try {
        node.stop(now + fade + 0.05);
      } catch {
        // 已经停了：忽略
      }
    }
    voice.nodes.length = 0;
    voice.gain = null;
    voice.on = false;
  }

  /** 回旋光束：低频嗡鸣（48Hz 正弦 + 96Hz 锯齿过低通）+ 高频嘶声（白噪声过高通） */
  function buildBeam(ctx, out, t, nodes) {
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 220;
    lowpass.connect(out);
    for (const [type, frequency, level] of [
      ['sine', 48, 1],
      ['sawtooth', 96, 0.5],
    ]) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = frequency;
      const part = ctx.createGain();
      part.gain.value = level;
      osc.connect(part);
      part.connect(lowpass);
      osc.start(t);
      nodes.push(osc);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = hissBuffer(ctx);
    noise.loop = true;
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 3200;
    const hiss = ctx.createGain();
    hiss.gain.value = 0.5;
    noise.connect(highpass);
    highpass.connect(hiss);
    hiss.connect(out);
    noise.start(t);
    nodes.push(noise);
  }

  /**
   * Boss 战的压迫感：一路超低频正弦 + 一路低八度锯齿（过低通），整层音量被一个 LFO 调成「心跳」式的脉冲。
   * 第三阶段：脉动更快、低通开得更大，再叠一路失谐的锯齿。
   */
  function buildPressure(ctx, out, t, nodes, s, phase) {
    const hard = phase === 3;
    const pulse = ctx.createGain();
    pulse.gain.value = 0.55;
    pulse.connect(out);
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = hard ? s.rate3 : s.rate2;
    const depth = ctx.createGain();
    depth.gain.value = 0.45;
    lfo.connect(depth);
    depth.connect(pulse.gain);
    lfo.start(t);
    nodes.push(lfo);

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = hard ? 320 : 220;
    lowpass.connect(pulse);
    const layers = hard
      ? [
          ['sine', 41, 1],
          ['sawtooth', 82, 0.35],
          ['sawtooth', 61.5, 0.3],
        ]
      : [
          ['sine', 41, 1],
          ['sawtooth', 82, 0.35],
        ];
    for (const [type, frequency, level] of layers) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = frequency;
      const part = ctx.createGain();
      part.gain.value = level;
      osc.connect(part);
      part.connect(lowpass);
      osc.start(t);
      nodes.push(osc);
    }
  }

  function startBeam() {
    return startDrone(beamVoice, SFX.bossBeam.level, buildBeam);
  }

  function startPressure() {
    const phase = pressureVoice.level === 3 ? 3 : 2;
    const s = SFX.bossPressure;
    return startDrone(pressureVoice, phase === 3 ? s.level3 : s.level2, (ctx, out, t, nodes) =>
      buildPressure(ctx, out, t, nodes, s, phase), 'music',
    );
  }

  /** 重开 / 阵亡：所有持续音都收掉（阵亡时压迫感留一小段尾巴） */
  function stopAllDrones(fade) {
    beamVoice.want = false;
    pressureVoice.want = false;
    stopDrone(beamVoice, 0.2);
    stopDrone(pressureVoice, fade);
  }

  return {
    counts,

    /**
     * 每帧告诉音频层相机在哪、朝哪（声音按与相机的距离衰减、按左右方位做声像）。
     * @param {number} x @param {number} z 相机位置
     * @param {number} rx @param {number} rz 相机右向量（水平分量）
     */
    setListener(x, z, rx, rz) {
      listener.x = x;
      listener.z = z;
      listener.rx = rx;
      listener.rz = rz;
    },

    /**
     * @param {Array<object>} events game.drainEvents() 的结果
     */
    handleEvents(events) {
      // 持续音：音频还没解锁时收到的事件先记在 want 里，解锁后下一批事件里补上。
      // 这里只是两个布尔判断，不建任何对象。
      if (beamVoice.want && !beamVoice.on) startBeam();
      if (pressureVoice.want && !pressureVoice.on) startPressure();

      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        switch (ev.type) {
          case EVENT.FIRE: {
            if (ev.weaponId === 'slagShotgun') {
              // 熔切霰弹：厚重的低频 + 大功率激光 + 低频爆炸；随后补一声清楚的上膛
              counts.shotgunFire += 1;
              const s = SFX.shotgunFire;
              audio.play(pick(LASER_LARGE), {
                volume: s.fileVolume,
                pitch: s.pitch * jitter(s.pitchJitter),
              });
              audio.play('explosionLowA', { volume: s.low });
              audio.synth('shotgunFire', 0.3, (ctx, out, t) => {
                thump(ctx, out, t, { from: 150, to: 38, duration: 0.24, peak: s.thump });
                click(ctx, out, t, { frequency: 1800, q: 1.4, duration: 0.05, peak: s.click });
              });
              audio.play(pick(PLATE_HEAVY), {
                volume: s.rackVolume,
                delay: s.rackDelay,
                pitch: jitter(0.04),
              });
              break;
            }
            if (ev.weaponId === 'railCannon') {
              // 轨道炮发射：带重低音的一声闷响
              counts.railFire += 1;
              const s = SFX.railFire;
              audio.play(pick(LASER_LARGE), {
                volume: s.fileVolume,
                pitch: s.pitch * jitter(s.pitchJitter),
              });
              audio.play('explosionLowA', { volume: s.low });
              audio.play('metalHeavy', { volume: s.metal, delay: 0.03 });
              audio.synth('railFire', 0.7, (ctx, out, t) => {
                thump(ctx, out, t, { from: 96, to: 24, duration: 0.52, peak: s.thump });
                thump(ctx, out, t + 0.02, { from: 210, to: 60, duration: 0.16, peak: s.tail });
                click(ctx, out, t, { frequency: 2600, duration: 0.03, peak: 0.2 });
              });
              break;
            }
            // 脉冲步枪（步骤 3 的行为保持不变）
            counts.fire += 1;
            const s = SFX.fire;
            audio.play(pick(LASERS), { volume: s.fileVolume, pitch: jitter(s.pitchJitter) });
            audio.synth('fire', 0.16, (ctx, out, t) => {
              thump(ctx, out, t, { from: 170, to: 52, duration: 0.11, peak: s.thump });
              click(ctx, out, t, { frequency: 3200, duration: 0.02, peak: 0.16 });
            });
            break;
          }
          case EVENT.HIT: {
            if (ev.surface === 'entity') break; // 打中目标的提示音由 DAMAGE 事件负责
            const ground = ev.surface === 'ground';
            const s = ground ? SFX.impactGround : SFX.impactWorld;
            counts[ground ? 'impactGround' : 'impactWorld'] += 1;
            audio.play(pick(ground ? METAL_MEDIUM : METAL_LIGHT), {
              volume: s.fileVolume,
              pitch: jitter(s.pitchJitter),
            });
            audio.synth(ground ? 'impactGround' : 'impactWorld', 0.06, (ctx, out, t) => {
              click(ctx, out, t, { frequency: ground ? 1400 : 1900, duration: 0.03, peak: s.click });
            });
            break;
          }
          case EVENT.DAMAGE: {
            counts.hitMark += 1;
            const s = SFX.hitMark;
            audio.synth('hitMark', 0.1, (ctx, out, t) => {
              ping(ctx, out, t, { frequency: s.frequency, duration: 0.09, peak: s.peak });
            });
            break;
          }
          case EVENT.DESTROY: {
            if (isEnemyKind(ev.kind)) {
              // 滚雷的死亡就是爆炸本身（EXPLOSION 事件负责发声）
              if (ev.kind === 'roller') break;
              if (ev.kind === 'guard') {
                // 盾卫被击毁：比普通敌人重一档（低频爆炸 + 碎裂 + 重金属 + 一记闷响）
                const s = SFX.guardDeath;
                const at = spatial(ev.x ?? ev.point.x, ev.z ?? ev.point.z, s);
                if (!at) break;
                counts.guardDeath += 1;
                audio.play('explosionLow', { volume: s.low, ...at });
                audio.play('explosionCrunch', { volume: s.crunch, pitch: jitter(0.04) * 0.9, ...at });
                audio.play('metalHeavy', { volume: s.metal, delay: 0.04, ...at });
                audio.synth('guardDeath', 0.6, (ctx, out, t) => {
                  thump(ctx, out, t, { from: 110, to: 28, duration: 0.5, peak: s.thump });
                }, at);
                break;
              }
              const s = SFX.enemyDeath;
              const at = spatial(ev.x ?? ev.point.x, ev.z ?? ev.point.z, s);
              if (!at) break;
              counts.enemyDeath += 1;
              audio.play('explosionCrunch', { volume: s.crunch, pitch: jitter(0.06) * 1.2, ...at });
              audio.play(pick(METAL_MEDIUM), { volume: s.metal, pitch: jitter(0.08), ...at });
              break;
            }
            counts.destroy += 1;
            const s = SFX.destroy;
            audio.play('explosionCrunch', { volume: s.crunch, pitch: jitter(0.04) });
            audio.play('explosionLow', { volume: s.low, delay: 0.02 });
            audio.play('bellHeavy', { volume: s.bell, delay: 0.05 });
            audio.synth('destroy', 0.4, (ctx, out, t) => {
              confirm(ctx, out, t, { peak: s.confirm });
            });
            break;
          }
          case EVENT.RELOAD_START: {
            counts.reload += 1;
            if (ev.weaponId === 'slagShotgun') {
              // 霰弹换弹 1.8 秒：比步枪重一档的机械声
              const s = SFX.shotgunReload;
              audio.synth('reloadStart', 0.3, (ctx, out, t) => {
                click(ctx, out, t, { frequency: 900, duration: 0.05, peak: s.click });
                click(ctx, out, t + 0.18, { frequency: 620, duration: 0.06, peak: s.click * 0.85 });
              });
              audio.play('plateHeavyA', { volume: s.fileVolume, delay: 0.6, pitch: 0.92 });
              audio.play('plateHeavyB', { volume: s.fileVolume, delay: 1.25, pitch: 1.05 });
              break;
            }
            if (ev.weaponId === 'railCannon') {
              // 轨道炮换弹 2.2 秒：能量装填（卸匣 → 充能 → 锁定）
              const s = SFX.railReload;
              audio.synth('reloadStart', 0.3, (ctx, out, t) => {
                click(ctx, out, t, { frequency: 1500, duration: 0.04, peak: s.click });
                click(ctx, out, t + 0.2, { frequency: 1100, duration: 0.05, peak: s.click * 0.8 });
              });
              audio.play('sciMetalA', { volume: s.fileVolume, delay: 0.35, pitch: 0.9 });
              audio.play('spaceEngineLow', { volume: s.fileVolume * 0.7, delay: 0.6, pitch: 1.25 });
              audio.play('metalHeavy', { volume: s.fileVolume, delay: 1.75, pitch: 1.1 });
              break;
            }
            // 脉冲步枪（步骤 3 的行为保持不变）
            const s = SFX.reload;
            audio.synth('reloadStart', 0.3, (ctx, out, t) => {
              click(ctx, out, t, { frequency: 1300, duration: 0.04, peak: s.click });
              click(ctx, out, t + 0.16, { frequency: 900, duration: 0.05, peak: s.click * 0.8 });
            });
            audio.play('metalLightB', { volume: s.fileVolume, delay: 0.55, pitch: 0.9 });
            audio.play('metalMediumA', { volume: s.fileVolume, delay: 1.02, pitch: 1.1 });
            break;
          }
          case EVENT.RELOAD_END: {
            if (ev.weaponId === 'slagShotgun') {
              const s = SFX.shotgunReload;
              audio.synth('reloadEnd', 0.14, (ctx, out, t) => {
                click(ctx, out, t, { frequency: 1700, duration: 0.045, peak: s.click });
                thump(ctx, out, t, { from: 180, to: 70, duration: 0.09, peak: 0.3 });
              });
              audio.play('plateMedium', { volume: s.fileVolume });
              break;
            }
            if (ev.weaponId === 'railCannon') {
              const s = SFX.railReload;
              audio.synth('reloadEnd', 0.14, (ctx, out, t) => {
                ping(ctx, out, t, { frequency: 1480, duration: 0.1, peak: s.click * 0.8 });
                thump(ctx, out, t, { from: 240, to: 100, duration: 0.07, peak: 0.2 });
              });
              audio.play('forceFieldD', { volume: s.fileVolume * 0.8, pitch: 1.3 });
              break;
            }
            const s = SFX.reload;
            audio.synth('reloadEnd', 0.12, (ctx, out, t) => {
              click(ctx, out, t, { frequency: 2600, duration: 0.035, peak: s.click * 1.1 });
              thump(ctx, out, t, { from: 220, to: 90, duration: 0.07, peak: 0.2 });
            });
            audio.play('metalMediumC', { volume: s.fileVolume });
            break;
          }
          case EVENT.RELOAD_CANCEL: {
            // 换弹被换枪打断：一声短促的咔哒（收枪的声音由 WEAPON_SWITCH_START 负责）
            counts.reloadCancel += 1;
            const s = SFX.reloadCancel;
            audio.synth('reloadCancel', 0.06, (ctx, out, t) => {
              click(ctx, out, t, { frequency: 1200, duration: 0.04, peak: s.click });
            });
            audio.play('sciMetalC', { volume: s.fileVolume, pitch: 1.15 });
            break;
          }
          case EVENT.DRY_FIRE: {
            counts.dryFire += 1;
            const s = SFX.dryFire;
            audio.synth('dryFire', 0.05, (ctx, out, t) => {
              click(ctx, out, t, { frequency: 3000, duration: 0.02, peak: s.click });
            });
            audio.play('metalLightD', { volume: s.fileVolume, pitch: 1.2 });
            break;
          }
          case EVENT.DODGE: {
            counts.dodge += 1;
            const s = SFX.dodge;
            audio.synth('dodge', 0.34, (ctx, out, t) => {
              whoosh(ctx, out, t, { from: 420, to: 2400, duration: 0.32, peak: s.whoosh });
            });
            audio.play('forceFieldB', { volume: s.fileVolume, pitch: s.pitch });
            break;
          }

          // ── 步骤 5：武器库 ──
          case EVENT.CHARGE_START: {
            // 轨道炮蓄力：低沉的引擎声 + 一路上行的蓄能音
            counts.railCharge += 1;
            const s = SFX.railCharge;
            const duration = ev.duration ?? 0.6;
            audio.play('spaceEngineLow', { volume: s.fileVolume, pitch: 1.1 });
            audio.synth('railCharge', duration + 0.1, (ctx, out, t) => {
              charge(ctx, out, t, { duration, peak: s.peak, from: s.from, to: s.to });
            });
            break;
          }
          case EVENT.CHARGE_FULL: {
            // 蓄满：一声明亮的提示（告诉玩家「现在松手就会发射」）
            counts.railChargeFull += 1;
            const s = SFX.railChargeFull;
            audio.play('forceFieldC', { volume: s.fileVolume, pitch: 1.2 });
            audio.synth('railChargeFull', 0.16, (ctx, out, t) => {
              ping(ctx, out, t, { frequency: s.frequency, duration: 0.14, peak: s.peak });
            });
            break;
          }
          case EVENT.CHARGE_CANCEL: {
            // 蓄力被取消：下滑的泄能声
            counts.railChargeCancel += 1;
            const s = SFX.railChargeCancel;
            audio.play('forceFieldD', { volume: s.fileVolume, pitch: 0.8 });
            audio.synth('railChargeCancel', 0.26, (ctx, out, t) => {
              whoosh(ctx, out, t, { from: 1800, to: 260, duration: 0.24, peak: s.peak });
            });
            break;
          }
          case EVENT.WEAPON_SWITCH_START: {
            // 收枪：一声金属摩擦 + 合成咔哒
            counts.weaponSwitch += 1;
            const s = SFX.weaponSwitch;
            audio.play(pick(SCI_METAL), { volume: s.fileVolume, pitch: jitter(0.05) * 0.9 });
            audio.synth('weaponSwitchStart', 0.08, (ctx, out, t) => {
              click(ctx, out, t, { frequency: 1100, duration: 0.05, peak: s.click });
            });
            break;
          }
          case EVENT.WEAPON_SWITCH_END: {
            // 举枪到位：一声更脆的金属声 + 一记短促的低频
            const s = SFX.weaponSwitch;
            audio.play('plateMedium', { volume: s.fileVolume, pitch: jitter(0.04) });
            audio.play(pick(SCI_METAL), {
              volume: s.fileVolume * 0.7,
              delay: 0.02,
              pitch: jitter(0.05) * 1.15,
            });
            audio.synth('weaponSwitchEnd', 0.1, (ctx, out, t) => {
              click(ctx, out, t, { frequency: 2400, duration: 0.03, peak: s.click });
              thump(ctx, out, t, { from: 200, to: 90, duration: 0.06, peak: 0.16 });
            });
            break;
          }

          // ── 步骤 5：脉冲雷 ──
          case EVENT.GRENADE_THROW: {
            counts.grenadeThrow += 1;
            const s = SFX.grenadeThrow;
            audio.play('thrusterFire', { volume: s.fileVolume, pitch: 1.15 });
            audio.synth('grenadeThrow', 0.26, (ctx, out, t) => {
              whoosh(ctx, out, t, { from: 700, to: 2000, duration: 0.24, peak: s.whoosh });
            });
            break;
          }
          case EVENT.GRENADE_LAND: {
            const s = SFX.grenadeLand;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.grenadeLand += 1;
            audio.play('sciMetalE', { volume: s.fileVolume, pitch: jitter(0.05), ...at });
            audio.synth('grenadeLand', 0.06, (ctx, out, t) => {
              click(ctx, out, t, { frequency: 2100, duration: 0.035, peak: s.click });
            }, at);
            break;
          }
          case EVENT.GRENADE_EXPLODE: {
            // 电磁球：两声碎裂 + 力场声 + 环形引擎声 + 合成低频冲击与下行的电磁嗡鸣
            const s = SFX.grenadeExplode;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.grenadeExplode += 1;
            audio.play('crunchB', { volume: s.crunch, ...at });
            audio.play('crunchC', { volume: s.crunch * 0.8, delay: 0.03, pitch: 1.1, ...at });
            audio.play('forceFieldE', { volume: s.field, ...at });
            audio.play('engineCircular', { volume: s.engine, delay: 0.05, ...at });
            audio.synth('grenadeExplode', 0.7, (ctx, out, t) => {
              blast(ctx, out, t, { peak: s.blast, from: 700, to: 140, duration: 0.26 });
              charge(ctx, out, t + 0.04, { duration: 0.5, peak: s.hum, from: 620, to: 150 });
            }, at);
            break;
          }
          case EVENT.GRENADE_READY: {
            counts.grenadeReady += 1;
            const s = SFX.grenadeReady;
            audio.play('forceFieldC', { volume: s.fileVolume, pitch: 1.4 });
            audio.synth('grenadeReady', 0.16, (ctx, out, t) => {
              ping(ctx, out, t, { frequency: 1175, duration: 0.12, peak: s.peak });
            });
            break;
          }
          case EVENT.GRENADE_DENIED: {
            // 冷却没好：两声低沉的滴滴
            counts.grenadeDenied += 1;
            const s = SFX.grenadeDenied;
            audio.play('sciMetalD', { volume: s.fileVolume, pitch: 0.7 });
            audio.synth('grenadeDenied', 0.2, (ctx, out, t) => {
              beep(ctx, out, t, { frequency: 420, duration: 0.05, peak: s.beep });
              beep(ctx, out, t + 0.09, { frequency: 360, duration: 0.06, peak: s.beep });
            });
            break;
          }
          case EVENT.ENEMY_STUN: {
            // 敌人被眩晕：电流滋声（一次起爆可能同时眩晕好几只，限流会把它们合并成一声）
            counts.enemyStun += 1;
            const s = SFX.enemyStun;
            audio.synth('enemyStun', 0.3, (ctx, out, t) => {
              scrape(ctx, out, t, { duration: 0.28, peak: s.scrape, from: 4200, to: 1800 });
            });
            audio.play('sciMetalB', { volume: s.fileVolume, pitch: 1.4 });
            break;
          }

          // ── 步骤 5：掉落物 ──
          case EVENT.PICKUP_DROP: {
            const s = SFX.pickupDrop;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.pickupDrop += 1;
            audio.play('forceFieldE', { volume: s.fileVolume, pitch: 0.8, ...at });
            audio.synth('pickupDrop', 0.18, (ctx, out, t) => {
              ping(ctx, out, t, { frequency: 1320, duration: 0.14, peak: s.peak });
            }, at);
            break;
          }
          case EVENT.PICKUP_COLLECT: {
            // 拾取：两声上行提示音（三种掉落物音高不同）
            counts.pickupCollect += 1;
            const s = SFX.pickupCollect;
            const base = PICKUP_TONES[ev.kind] ?? 1175;
            audio.play('forceFieldE', { volume: s.fileVolume, pitch: 1.3 });
            audio.synth('pickupCollect', 0.3, (ctx, out, t) => {
              ping(ctx, out, t, { frequency: base, duration: 0.1, peak: s.peak });
              ping(ctx, out, t + 0.09, { frequency: base * 1.5, duration: 0.16, peak: s.peak });
            });
            break;
          }
          case EVENT.PICKUP_EXPIRE: {
            const s = SFX.pickupExpire;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.pickupExpire += 1;
            audio.play('forceFieldD', { volume: s.fileVolume, pitch: 0.7, ...at });
            audio.synth('pickupExpire', 0.2, (ctx, out, t) => {
              ping(ctx, out, t, { frequency: 700, duration: 0.16, peak: s.peak });
            }, at);
            break;
          }

          // ── 步骤 4：敌人 ──
          case EVENT.ENEMY_ATTACK: {
            // 工蜂撕咬：金属刮擦 + 一声金属撞击（按距离衰减并做声像）
            const s = SFX.enemyClaw;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.enemyClaw += 1;
            audio.synth('enemyClaw', 0.2, (ctx, out, t) => {
              scrape(ctx, out, t, { duration: 0.16, peak: s.scrape });
            }, at);
            audio.play(pick(METAL_LIGHT), { volume: s.fileVolume, pitch: jitter(0.08), ...at });
            break;
          }
          case EVENT.ENEMY_TELEGRAPH: {
            const s = SFX.enemyTelegraph;
            const at = spatial(ev.fromX, ev.fromZ, s);
            if (!at) break;
            counts.enemyTelegraph += 1;
            const duration = ev.duration ?? 0.5;
            audio.synth('enemyTelegraph', duration + 0.1, (ctx, out, t) => {
              charge(ctx, out, t, { duration, peak: s.charge });
            }, at);
            break;
          }
          case EVENT.ENEMY_FIRE: {
            const s = SFX.enemyFire;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.enemyFire += 1;
            audio.synth('enemyFire', 0.26, (ctx, out, t) => {
              blast(ctx, out, t, { peak: s.blast });
            }, at);
            audio.play('laserB', { volume: s.fileVolume, pitch: s.pitch, ...at });
            break;
          }
          case EVENT.BOLT_HIT: {
            const s = SFX.boltHit;
            const at = spatial(ev.point.x, ev.point.z, s);
            if (!at) break;
            counts.boltHit += 1;
            const ground = ev.surface === 'ground';
            audio.play(pick(ground ? METAL_MEDIUM : METAL_LIGHT), {
              volume: s.fileVolume,
              pitch: jitter(0.06),
              ...at,
            });
            audio.synth('boltHit', 0.06, (ctx, out, t) => {
              click(ctx, out, t, { frequency: 1700, duration: 0.03, peak: s.click });
            }, at);
            break;
          }
          case EVENT.ENEMY_ARM: {
            // 滚雷引信：越来越急的滴滴（整串排在一次调用里）
            const s = SFX.rollerArm;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.rollerArm += 1;
            const duration = ev.duration ?? 0.8;
            audio.synth('rollerArm', duration + 0.1, (ctx, out, t) => {
              beepSequence(ctx, out, t, { duration, peak: s.beep });
            }, at);
            break;
          }
          case EVENT.EXPLOSION: {
            const s = SFX.explosion;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.explosion += 1;
            audio.play('explosionLow', { volume: s.low, ...at });
            audio.play('explosionCrunch', { volume: s.crunch, pitch: jitter(0.05), ...at });
            audio.synth('explosion', 0.5, (ctx, out, t) => {
              thump(ctx, out, t, { from: 120, to: 30, duration: 0.42, peak: s.thump });
            }, at);
            break;
          }

          // ── 步骤 4：玩家生存 ──
          case EVENT.HURT: {
            const s = SFX.playerHurt;
            counts.playerHurt += 1;
            audio.synth('playerHurt', 0.24, (ctx, out, t) => {
              hurt(ctx, out, t, { peak: s.peak });
            });
            audio.play('metalMediumA', { volume: s.fileVolume, pitch: 0.85 });
            if (ev.shieldBroken) {
              const sb = SFX.shieldBreak;
              counts.shieldBreak += 1;
              audio.synth('shieldBreak', 0.4, (ctx, out, t) => {
                shieldBreak(ctx, out, t, { peak: sb.peak });
              });
              audio.play(pick(GLASS), { volume: sb.fileVolume, pitch: jitter(0.05) });
            }
            break;
          }
          case EVENT.PLAYER_DEAD: {
            const s = SFX.playerDead;
            counts.playerDead += 1;
            audio.synth('playerDead', 1.0, (ctx, out, t) => {
              shutdown(ctx, out, t, { peak: s.peak });
            });
            audio.play('explosionLow', { volume: s.low });
            // 阵亡：Boss 的持续音（光束嗡鸣 / 压迫感）收掉
            stopAllDrones(1.0);
            break;
          }
          case EVENT.RESTART: {
            counts.restart += 1;
            audio.play('forceFieldA', { volume: SFX.restart.fileVolume });
            // 重开：光束与压迫感都收掉，等 Boss 重新登场
            stopAllDrones(0.4);
            break;
          }

          // ── 步骤 6：盾卫 ──
          case EVENT.SHIELD_BLOCK: {
            // 能量盾格挡：重金属 + 一声高频「叮」（连射时同类去重会把它们并成一声）
            const s = SFX.guardBlock;
            const at = spatial(ev.point.x, ev.point.z, s);
            if (!at) break;
            counts.guardBlock += 1;
            audio.play('metalHeavy', { volume: s.metal, pitch: jitter(0.06) * 1.25, ...at });
            audio.play('plateMedium', { volume: s.plate, pitch: jitter(0.06) * 1.1, ...at });
            audio.synth('guardBlock', 0.16, (ctx, out, t) => {
              ping(ctx, out, t, { frequency: s.frequency * jitter(0.05), duration: 0.14, peak: s.ping });
            }, at);
            break;
          }
          case EVENT.GUARD_WINDUP: {
            // 蓄力：低沉引擎 + 一路上行的蓄能音（时长 = 蓄力时长）
            const s = SFX.guardWindup;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.guardWindup += 1;
            const duration = ev.duration ?? 0.9;
            audio.play('spaceEngineLow', { volume: s.engine, pitch: 0.85, ...at });
            audio.synth('guardWindup', duration + 0.1, (ctx, out, t) => {
              charge(ctx, out, t, { duration, peak: s.charge, from: s.from, to: s.to });
            }, at);
            break;
          }
          case EVENT.GUARD_CHARGE: {
            const s = SFX.guardCharge;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.guardCharge += 1;
            audio.play('thrusterFire', { volume: s.thruster, pitch: 0.8, ...at });
            audio.synth('guardCharge', 0.5, (ctx, out, t) => {
              whoosh(ctx, out, t, { from: 300, to: 1800, duration: 0.45, peak: s.whoosh });
              thump(ctx, out, t, { from: 140, to: 40, duration: 0.3, peak: s.thump });
            }, at);
            break;
          }
          case EVENT.GUARD_WALL_HIT: {
            // 撞墙：重金属 + 低频爆炸 + 碎裂 + 一记很沉的闷响
            const s = SFX.guardWallHit;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.guardWallHit += 1;
            audio.play('metalHeavy', { volume: s.metal, ...at });
            audio.play('explosionLow', { volume: s.low, delay: 0.02, ...at });
            audio.play('crunchB', { volume: s.crunch, pitch: 0.9, ...at });
            audio.synth('guardWallHit', 0.6, (ctx, out, t) => {
              thump(ctx, out, t, { from: 100, to: 26, duration: 0.5, peak: s.thump });
              click(ctx, out, t, { frequency: 1500, q: 1.2, duration: 0.08, peak: 0.24 });
            }, at);
            break;
          }
          case EVENT.GUARD_PLAYER_HIT: {
            const s = SFX.guardPlayerHit;
            counts.guardPlayerHit += 1;
            audio.play('metalHeavy', { volume: s.metal, pitch: 0.9 });
            audio.synth('guardPlayerHit', 0.4, (ctx, out, t) => {
              thump(ctx, out, t, { from: 130, to: 34, duration: 0.32, peak: s.thump });
            });
            break;
          }
          case EVENT.WARHEAD_BLAST: {
            // 爆裂弹头的小爆炸：比滚雷爆炸轻一档
            const s = SFX.warhead;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.warhead += 1;
            audio.play(pick(['crunchB', 'crunchC']), { volume: s.crunch, pitch: jitter(0.06) * 1.15, ...at });
            audio.synth('warhead', 0.3, (ctx, out, t) => {
              thump(ctx, out, t, { from: 170, to: 48, duration: 0.22, peak: s.thump });
            }, at);
            break;
          }
          case EVENT.PLAYER_KNOCKBACK: {
            const s = SFX.knockback;
            counts.knockback += 1;
            audio.synth('knockback', 0.3, (ctx, out, t) => {
              whoosh(ctx, out, t, { from: 900, to: 300, duration: 0.26, peak: s.whoosh });
            });
            break;
          }

          // ── 步骤 6：波次与区域推进 ──
          case EVENT.WAVE_START: {
            // 一波开始：两声警报似的滴滴
            const s = SFX.waveStart;
            counts.waveStart += 1;
            audio.play('forceFieldA', { volume: s.fileVolume, pitch: 0.9 });
            audio.synth('waveStart', 0.4, (ctx, out, t) => {
              beep(ctx, out, t, { frequency: 740, duration: 0.09, peak: s.beep });
              beep(ctx, out, t + 0.14, { frequency: 990, duration: 0.12, peak: s.beep });
            });
            break;
          }
          case EVENT.WAVE_CLEARED: {
            // 一波清除：两声上行提示音（最后一波更高）
            const s = SFX.waveCleared;
            counts.waveCleared += 1;
            const base = ev.last ? 880 : 660;
            audio.synth('waveCleared', 0.4, (ctx, out, t) => {
              ping(ctx, out, t, { frequency: base, duration: 0.12, peak: s.ping });
              ping(ctx, out, t + 0.11, { frequency: base * 1.5, duration: 0.2, peak: s.ping });
            });
            break;
          }
          case EVENT.GATE_OPEN: {
            // 闸门开启：低沉引擎 + 机械声 + 蒸汽嘶声（1.4 秒）
            const s = SFX.gateOpen;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.gateOpen += 1;
            audio.play('spaceEngineLow', { volume: s.engine, pitch: 0.8, ...at });
            audio.play('engineCircular', { volume: s.circular, pitch: 0.75, delay: 0.05, ...at });
            audio.play(pick(PLATE_HEAVY), { volume: s.plate, delay: 0.14, ...at });
            audio.synth('gateOpen', 1.7, (ctx, out, t) => {
              thump(ctx, out, t + 0.14, { from: 90, to: 34, duration: 0.5, peak: s.thump });
              click(ctx, out, t, { frequency: 700, q: 1.4, duration: 0.08, peak: 0.26 });
              whoosh(ctx, out, t + 0.1, { from: 3200, to: 1100, duration: 1.4, peak: s.steam });
            }, at);
            break;
          }
          case EVENT.GATE_CLOSE: {
            // 闸门关闭：低沉引擎 + 机械声 + 落地的闷响
            const s = SFX.gateClose;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.gateClose += 1;
            audio.play('spaceEngineLow', { volume: s.engine, pitch: 0.95, ...at });
            audio.play('metalHeavy', { volume: s.metal, delay: 1.1, ...at });
            audio.synth('gateClose', 1.5, (ctx, out, t) => {
              click(ctx, out, t, { frequency: 600, q: 1.4, duration: 0.08, peak: 0.24 });
              thump(ctx, out, t + 1.1, { from: 96, to: 28, duration: 0.42, peak: s.thump });
            }, at);
            break;
          }
          case EVENT.ZONE_ENTER: {
            const s = SFX.zoneEnter;
            counts.zoneEnter += 1;
            audio.play('engineCircular', { volume: s.fileVolume, pitch: 0.7 });
            audio.synth('zoneEnter', 0.6, (ctx, out, t) => {
              thump(ctx, out, t, { from: 80, to: 30, duration: 0.5, peak: s.thump });
            });
            break;
          }
          case EVENT.VICTORY: {
            // 通关：钟声 + 一串上行提示音
            const s = SFX.victory;
            counts.victory += 1;
            audio.play('bellHeavy', { volume: s.bell });
            audio.synth('victory', 1.2, (ctx, out, t) => {
              [523, 659, 784, 1047].forEach((frequency, i) => {
                ping(ctx, out, t + i * 0.13, { frequency, duration: 0.3, peak: s.ping });
              });
            });
            break;
          }
          case EVENT.LAVA_BURN: {
            // 熔池灼烧：每 0.25 秒一声嘶响 + 很轻的低频
            const s = SFX.lavaBurn;
            counts.lavaBurn += 1;
            audio.synth('lavaBurn', 0.28, (ctx, out, t) => {
              scrape(ctx, out, t, { duration: 0.24, peak: s.scrape, from: 5200, to: 2600 });
              thump(ctx, out, t, { from: 90, to: 44, duration: 0.18, peak: s.thump });
            });
            break;
          }

          // ── 步骤 6：局内升级 ──
          case EVENT.UPGRADE_OFFER: {
            const s = SFX.upgradeOffer;
            counts.upgradeOffer += 1;
            audio.play('forceFieldC', { volume: s.fileVolume, pitch: 0.9 });
            audio.synth('upgradeOffer', 0.3, (ctx, out, t) => {
              ping(ctx, out, t, { frequency: 784, duration: 0.12, peak: s.ping });
              ping(ctx, out, t + 0.1, { frequency: 1175, duration: 0.16, peak: s.ping });
            });
            break;
          }
          case EVENT.UPGRADE_PICKED: {
            // 升级确认：确认音 + 力场声
            const s = SFX.upgradePicked;
            counts.upgradePicked += 1;
            audio.play('forceFieldE', { volume: s.fileVolume, pitch: 1.2 });
            audio.synth('upgradePicked', 0.5, (ctx, out, t) => {
              confirm(ctx, out, t, { peak: s.confirm });
              ping(ctx, out, t + 0.16, { frequency: 1568, duration: 0.24, peak: 0.24 });
            });
            break;
          }
          // ── 步骤 7：C 区 Boss「掘心者」 ──
          case EVENT.BOSS_INTRO_START: {
            // 登场：闸门在身后落下的重响 + 井口盖板打开的蒸汽 + 整段登场演出的低频轰鸣
            // （导演在同一拍还会推 GATE_CLOSE，这里特意用不同的文件，避免两个闸门声叠在一起）
            const s = SFX.bossIntro;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.bossIntro += 1;
            const duration = Math.max(1, ev.duration || 3);
            audio.play(pick(PLATE_HEAVY), { volume: s.plate, pitch: 0.8, ...at });
            audio.play('explosionLowA', { volume: s.low, pitch: 0.8, ...at });
            audio.synth('bossIntro', duration + 0.8, (ctx, out, t) => {
              thump(ctx, out, t, { from: 110, to: 26, duration: 0.7, peak: s.thump });
              // 井口：蒸汽嘶声 + 一路往上顶的低频（盖板打开、Boss 升起）
              whoosh(ctx, out, t + 0.25, { from: 3600, to: 1300, duration, peak: s.steam });
              rumble(ctx, out, t + 0.3, { from: 34, to: 62, duration, peak: s.rumble, attack: duration * 0.5, cutoff: 200 });
            }, at);
            break;
          }
          case EVENT.BOSS_RISE:
            // Boss 升起的过程：逻辑层目前不推这个事件，升起的低频已经由 bossIntroStart 那一段盖住，留空
            break;
          case EVENT.BOSS_ROAR: {
            // 咆哮：厚重的低频吼声（登场 / 转阶段 / 击败前各一次）
            const s = SFX.bossRoar;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.bossRoar += 1;
            audio.play('explosionLow', { volume: s.low, pitch: 0.62, ...at });
            audio.play('metalHeavy', { volume: s.metal, pitch: 0.6, delay: 0.05, ...at });
            audio.play('spaceEngineLow', { volume: s.engine, pitch: 0.7, ...at });
            audio.synth('bossRoar', 1.9, (ctx, out, t) => {
              rumble(ctx, out, t, { from: 96, to: 40, duration: 1.7, peak: s.growl, attack: 0.06, cutoff: 320 });
              whoosh(ctx, out, t, { from: 900, to: 260, duration: 1.4, peak: s.breath });
            }, at);
            break;
          }
          case EVENT.BOSS_INTRO_END:
            // 登场演出结束、镜头还给玩家：声音已经在咆哮里收尾，留空
            break;
          case EVENT.BOSS_MOVE_WINDUP: {
            // 前摇提示音：每个招式各不相同，玩家靠它分辨接下来是哪一招
            const d = Math.max(0.3, ev.duration || 0.8);
            switch (ev.moveId) {
              case 'barrage': {
                // 扇形弹幕：两门炮先后充能的高频上扬
                const s = SFX.bossWindupBarrage;
                const at = spatial(ev.x, ev.z, s);
                if (!at) break;
                counts.bossWindupBarrage += 1;
                audio.synth('bossWindupBarrage', d + 0.2, (ctx, out, t) => {
                  charge(ctx, out, t, { duration: d, peak: s.charge, from: 420, to: 1500 });
                  charge(ctx, out, t + 0.07, { duration: d, peak: s.chargeHigh, from: 560, to: 2000 });
                  thump(ctx, out, t, { from: 120, to: 40, duration: 0.4, peak: s.thump });
                }, at);
                break;
              }
              case 'charge': {
                // 钻头冲撞：钻头加速的锯齿上升音 + 低频轰鸣
                const s = SFX.bossWindupCharge;
                const at = spatial(ev.x, ev.z, s);
                if (!at) break;
                counts.bossWindupCharge += 1;
                audio.synth('bossWindupCharge', d + 0.3, (ctx, out, t) => {
                  charge(ctx, out, t, { duration: d, peak: s.charge, from: 60, to: 300 });
                  rumble(ctx, out, t, { from: 40, to: 72, duration: d, peak: s.rumble, attack: d * 0.4, cutoff: 260 });
                }, at);
                break;
              }
              case 'slam': {
                // 震地：沉重的抬升音（低频一路往上顶）
                const s = SFX.bossWindupSlam;
                const at = spatial(ev.x, ev.z, s);
                if (!at) break;
                counts.bossWindupSlam += 1;
                audio.synth('bossWindupSlam', d + 0.2, (ctx, out, t) => {
                  rumble(ctx, out, t, { from: 34, to: 104, duration: d, peak: s.rumble, attack: d * 0.55, cutoff: 300 });
                  thump(ctx, out, t, { from: 90, to: 36, duration: 0.35, peak: s.thump });
                }, at);
                break;
              }
              case 'eruption': {
                // 熔流喷发：气泡 / 岩浆的咕噜 + 一路上升
                const s = SFX.bossWindupEruption;
                const at = spatial(ev.x, ev.z, s);
                if (!at) break;
                counts.bossWindupEruption += 1;
                audio.synth('bossWindupEruption', d + 0.3, (ctx, out, t) => {
                  bubbles(ctx, out, t, { duration: d, peak: s.bubbles, count: 8, from: 150, to: 560 });
                  charge(ctx, out, t, { duration: d, peak: s.charge, from: 80, to: 340 });
                }, at);
                break;
              }
              case 'summon': {
                // 召唤：金属撞击 + 电子音
                const s = SFX.bossWindupSummon;
                const at = spatial(ev.x, ev.z, s);
                if (!at) break;
                counts.bossWindupSummon += 1;
                audio.play('metalHeavy', { volume: s.metal, pitch: 0.9, ...at });
                audio.play(pick(SCI_METAL), { volume: s.plate, pitch: 0.7, delay: 0.12, ...at });
                audio.synth('bossWindupSummon', d + 0.2, (ctx, out, t) => {
                  beepSequence(ctx, out, t, { duration: d, startGap: 0.16, endGap: 0.07, peak: s.beep });
                  thump(ctx, out, t, { from: 100, to: 38, duration: 0.35, peak: s.thump });
                }, at);
                break;
              }
              case 'beam': {
                // 回旋光束：长充电的尖锐上扬 + 低频
                const s = SFX.bossWindupBeam;
                const at = spatial(ev.x, ev.z, s);
                if (!at) break;
                counts.bossWindupBeam += 1;
                audio.synth('bossWindupBeam', d + 0.3, (ctx, out, t) => {
                  charge(ctx, out, t, { duration: d, peak: s.charge, from: 320, to: 1800 });
                  sweep(ctx, out, t, { from: 700, to: 3400, duration: d, peak: s.sweep });
                  rumble(ctx, out, t, { from: 38, to: 66, duration: d, peak: s.rumble, attack: d * 0.5, cutoff: 220 });
                }, at);
                break;
              }
              default:
                break;
            }
            break;
          }
          case EVENT.BOSS_WINDUP_EXTEND:
            // 脉冲雷把当前前摇延长了：前摇提示音已经在响，留空
            break;
          case EVENT.BOSS_MOVE_START: {
            // 只有冲撞需要「出手」的声音（引擎 / 履带轰鸣）；其它招式的动静在它们自己的事件里
            if (ev.moveId !== 'charge') break;
            const s = SFX.bossCharge;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.bossCharge += 1;
            audio.play('spaceEngineLow', { volume: s.engine, pitch: 0.85, ...at });
            audio.play('engineCircular', { volume: s.circular, pitch: 0.7, ...at });
            audio.synth('bossCharge', 1.5, (ctx, out, t) => {
              thump(ctx, out, t, { from: 140, to: 34, duration: 0.45, peak: s.thump });
              rumble(ctx, out, t, { from: 76, to: 46, duration: 1.3, peak: s.rumble, attack: 0.12, cutoff: 300 });
            }, at);
            break;
          }
          case EVENT.BOSS_MOVE_END:
            // 招式执行完、进入收招：声音都在出手时响过了，留空
            break;
          case EVENT.BOSS_BARRAGE_ROW: {
            // 弹幕打出一排：压低的激光 + 一记低频
            const s = SFX.bossBarrageRow;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.bossBarrageRow += 1;
            audio.play(pick(LASERS), { volume: s.fileVolume, pitch: 0.55, ...at });
            audio.synth('bossBarrageRow', 0.4, (ctx, out, t) => {
              thump(ctx, out, t, { from: 150, to: 44, duration: 0.3, peak: s.thump });
            }, at);
            break;
          }
          case EVENT.BOSS_CHARGE_HIT: {
            // 钻头撞到玩家：一记很沉的闷响（受伤提示音仍由 HURT 事件负责）；闪避无敌时不响
            if (ev.blocked === true) break;
            const s = SFX.bossChargeHit;
            counts.bossChargeHit += 1;
            audio.play('metalHeavy', { volume: s.metal, pitch: 0.85 });
            audio.synth('bossChargeHit', 0.5, (ctx, out, t) => {
              thump(ctx, out, t, { from: 120, to: 30, duration: 0.42, peak: s.thump });
            });
            break;
          }
          case EVENT.BOSS_PILLAR_HIT:
          case EVENT.PILLAR_DESTROYED: {
            // 撞柱：混凝土碎裂 + 强低频冲击。
            // 这两个事件在同一拍推出来（boss.js 先撞毁柱子再报命中），同一批文件 / 合成键被 audio.js 的
            // 30 毫秒去重挡掉，所以只会响一次。
            const s = SFX.bossPillar;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            if (ev.type === EVENT.PILLAR_DESTROYED) counts.bossPillar += 1;
            audio.play(pick(['crunchB', 'crunchC']), { volume: s.crunch, pitch: 0.8, ...at });
            audio.play('explosionLow', { volume: s.low, ...at });
            audio.play(pick(METAL_MEDIUM), { volume: s.metal, pitch: 0.7, delay: 0.03, ...at });
            audio.synth('bossPillar', 0.9, (ctx, out, t) => {
              thump(ctx, out, t, { from: 130, to: 22, duration: 0.8, peak: s.thump });
              click(ctx, out, t, { frequency: 900, q: 1.1, duration: 0.12, peak: 0.3 });
            }, at);
            break;
          }
          case EVENT.BOSS_WALL_HIT: {
            // 撞墙：金属撞击
            const s = SFX.bossWall;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.bossWall += 1;
            audio.play('metalHeavy', { volume: s.metal, pitch: 0.9, ...at });
            audio.play(pick(SCI_METAL), { volume: s.sci, pitch: 0.6, delay: 0.03, ...at });
            audio.synth('bossWall', 0.6, (ctx, out, t) => {
              thump(ctx, out, t, { from: 110, to: 30, duration: 0.5, peak: s.thump });
            }, at);
            break;
          }
          case EVENT.BOSS_STUN: {
            // 进入眩晕（撞柱 3 秒 / 撞墙 1 秒）：电流滋声 + 一记低频
            const s = SFX.bossStun;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.bossStun += 1;
            audio.play(pick(METAL_LIGHT), { volume: s.metal, pitch: 0.8, ...at });
            audio.synth('bossStun', 0.5, (ctx, out, t) => {
              scrape(ctx, out, t, { duration: 0.4, peak: s.scrape, from: 2600, to: 900 });
              thump(ctx, out, t, { from: 100, to: 36, duration: 0.35, peak: s.thump });
            }, at);
            break;
          }
          case EVENT.BOSS_STUN_END:
            // 眩晕结束：留空
            break;
          case EVENT.BOSS_SLAM: {
            // 震地砸下：低频爆炸 + 碎裂 + 一记很沉的闷响
            const s = SFX.bossSlam;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.bossSlam += 1;
            audio.play('explosionLow', { volume: s.low, pitch: 0.9, ...at });
            audio.play('crunchB', { volume: s.crunch, pitch: 0.7, ...at });
            audio.synth('bossSlam', 0.9, (ctx, out, t) => {
              thump(ctx, out, t, { from: 120, to: 22, duration: 0.8, peak: s.thump });
            }, at);
            break;
          }
          case EVENT.BOSS_ERUPTION_WARN: {
            // 熔流预警圈出现：一小串咕噜（预警多久就咕噜多久）
            const s = SFX.bossEruptionWarn;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.bossEruptionWarn += 1;
            const delay = Math.max(0.4, ev.delay || 1);
            audio.synth('bossEruptionWarn', delay + 0.2, (ctx, out, t) => {
              bubbles(ctx, out, t, { duration: delay, peak: s.bubbles, count: 6, from: 140, to: 420 });
            }, at);
            break;
          }
          case EVENT.BOSS_ERUPTION: {
            // 熔柱喷出：低频 + 一股蒸汽
            const s = SFX.bossEruption;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.bossEruption += 1;
            audio.play('explosionLowA', { volume: s.low, pitch: 1.1, ...at });
            audio.synth('bossEruption', 0.8, (ctx, out, t) => {
              thump(ctx, out, t, { from: 120, to: 34, duration: 0.5, peak: s.thump });
              whoosh(ctx, out, t, { from: 2600, to: 700, duration: 0.7, peak: s.steam });
            }, at);
            break;
          }
          case EVENT.BOSS_BURN: {
            // 灼烧区每 0.25 秒结算一次：很轻的嘶声 + 低频（与熔池灼烧同一档）
            const s = SFX.bossBurn;
            counts.bossBurn += 1;
            audio.synth('bossBurn', 0.28, (ctx, out, t) => {
              scrape(ctx, out, t, { duration: 0.22, peak: s.scrape, from: 4800, to: 2400 });
              thump(ctx, out, t, { from: 84, to: 42, duration: 0.16, peak: s.thump });
            });
            break;
          }
          case EVENT.BOSS_SUMMON: {
            // 召唤完成（场上小怪太多而跳过时不响）
            if (ev.skipped === true) break;
            const s = SFX.bossSummon;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.bossSummon += 1;
            audio.play('forceFieldE', { volume: s.field, pitch: 0.7, ...at });
            audio.synth('bossSummon', 0.6, (ctx, out, t) => {
              ping(ctx, out, t, { frequency: 520, duration: 0.16, peak: s.ping });
              ping(ctx, out, t + 0.14, { frequency: 780, duration: 0.2, peak: s.ping });
              thump(ctx, out, t, { from: 100, to: 34, duration: 0.4, peak: s.thump });
            }, at);
            break;
          }
          case EVENT.BOSS_BEAM_START: {
            // 回旋光束：起一层常驻的低频嗡鸣 + 高频嘶声（beamEnd / 重开 / 阵亡时收掉）
            const s = SFX.bossBeam;
            counts.bossBeam += 1;
            beamVoice.want = true;
            startBeam();
            audio.synth('bossBeamStart', 0.5, (ctx, out, t) => {
              thump(ctx, out, t, { from: 150, to: 36, duration: 0.4, peak: s.thump });
            });
            break;
          }
          case EVENT.BOSS_BEAM_PILLAR: {
            // 光束扫到柱子：一声短促的金属嘶响（嗡鸣继续）
            const s = SFX.bossBeamPillar;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.bossBeamPillar += 1;
            audio.play(pick(METAL_LIGHT), { volume: s.fileVolume, pitch: 1.2, ...at });
            audio.synth('bossBeamPillar', 0.3, (ctx, out, t) => {
              click(ctx, out, t, { frequency: 3200, q: 2, duration: 0.12, peak: s.click });
            }, at);
            break;
          }
          case EVENT.BOSS_BEAM_END:
            // 光束结束：把持续音收掉
            beamVoice.want = false;
            stopDrone(beamVoice, 0.25);
            break;
          case EVENT.BOSS_PART_HIT:
            // 命中 Boss 的部位：命中提示音已经在 DAMAGE 事件里响过（hitMark），这里不重复
            break;
          case EVENT.BOSS_PHASE: {
            // 转阶段：爆炸 + 越来越急的警报；第二阶段起背景音乐加码（低频脉冲）
            const s = SFX.bossPhaseShift;
            counts.bossPhaseShift += 1;
            audio.play('explosionLow', { volume: s.low });
            audio.play('explosionCrunch', { volume: s.crunch, pitch: 0.8 });
            audio.synth('bossPhaseShift', 2.0, (ctx, out, t) => {
              thump(ctx, out, t, { from: 150, to: 24, duration: 0.9, peak: s.thump });
              beepSequence(ctx, out, t + 0.25, { duration: 1.5, startGap: 0.3, endGap: 0.12, peak: s.alarm });
            });
            if (ev.phase >= 2) {
              // 第三阶段：把第二阶段那一层换掉（脉动更快、更响、多一路失谐锯齿）
              pressureVoice.level = ev.phase === 3 ? 3 : 2;
              pressureVoice.want = true;
              stopDrone(pressureVoice, 0.4);
              startPressure();
            }
            break;
          }
          case EVENT.BOSS_PHASE_SHIFT_END:
            // 转阶段结束：压迫感那一层继续响，留空
            break;
          case EVENT.BOSS_DEFEATED: {
            // 击败开始：低频一路下滑 + 引擎熄火
            const s = SFX.bossDefeat;
            counts.bossDefeat += 1;
            audio.play('explosionLow', { volume: s.low, pitch: 0.7 });
            audio.play('spaceEngineLow', { volume: s.engine, pitch: 0.6 });
            audio.synth('bossDefeat', 2.2, (ctx, out, t) => {
              rumble(ctx, out, t, { from: 88, to: 24, duration: 2.0, peak: s.rumble, attack: 0.1, cutoff: 280 });
            });
            break;
          }
          case EVENT.BOSS_DEFEAT_BLAST: {
            // 连续小爆炸（每 0.22 秒一次）：碎裂 + 一记低频
            const s = SFX.bossDefeatBlast;
            const at = spatial(ev.x, ev.z, s);
            if (!at) break;
            counts.bossDefeatBlast += 1;
            audio.play(pick(['crunchB', 'crunchC']), { volume: s.crunch, pitch: jitter(0.1) * 0.9, ...at });
            audio.synth('bossDefeatBlast', 0.4, (ctx, out, t) => {
              thump(ctx, out, t, { from: 140, to: 36, duration: 0.3, peak: s.thump });
            }, at);
            break;
          }
          case EVENT.BOSS_DEFEAT_BLAST_BIG: {
            // 大爆炸：全场最沉的一记
            const s = SFX.bossDefeatBig;
            counts.bossDefeatBig += 1;
            audio.play('explosionLow', { volume: s.low });
            audio.play('explosionCrunch', { volume: s.crunch });
            audio.play('metalHeavy', { volume: s.metal, pitch: 0.7 });
            audio.synth('bossDefeatBig', 2.6, (ctx, out, t) => {
              thump(ctx, out, t, { from: 160, to: 20, duration: 1.6, peak: s.thump });
              rumble(ctx, out, t + 0.1, { from: 70, to: 26, duration: 2.2, peak: s.rumble, attack: 0.15, cutoff: 260 });
            });
            break;
          }
          case EVENT.BOSS_DEFEAT_END: {
            // 击败演出结束：停机下沉 + 蒸汽；压迫感与光束的持续音也收掉
            const s = SFX.bossDefeatEnd;
            counts.bossDefeatEnd += 1;
            audio.play('spaceEngineLow', { volume: s.engine, pitch: 0.5 });
            audio.synth('bossDefeatEnd', 1.6, (ctx, out, t) => {
              shutdown(ctx, out, t, { peak: s.shutdown });
              whoosh(ctx, out, t + 0.2, { from: 3000, to: 900, duration: 1.2, peak: s.steam });
            });
            beamVoice.want = false;
            pressureVoice.want = false;
            stopDrone(beamVoice, 0.25);
            stopDrone(pressureVoice, 1.2);
            break;
          }

          default:
            break;
        }
      }
    },

    /**
     * 脚步：主角视图检测到落脚时调用。
     * @param {'L'|'R'} side
     * @param {number} speed 当前移动速度（米/秒），越快越响一点
     */
    footstep(side, speed) {
      counts.footstep += 1;
      const s = SFX.footstep;
      const loudness = Math.min(1, Math.max(0.55, speed / 6.5));
      audio.play(pick(FOOTSTEPS), {
        volume: s.fileVolume * loudness,
        pitch: jitter(s.pitchJitter) * (side === 'L' ? 0.97 : 1.03),
      });
    },
  };
}
