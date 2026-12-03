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
            break;
          }
          case EVENT.RESTART: {
            counts.restart += 1;
            audio.play('forceFieldA', { volume: SFX.restart.fileVolume });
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
