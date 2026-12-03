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
 */

import { EVENT } from '../sim/events.js';
import { thump, click, ping, confirm, whoosh } from './synth.js';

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
});

const LASERS = ['laserA', 'laserB', 'laserC'];
const METAL_LIGHT = ['metalLightA', 'metalLightB', 'metalLightC', 'metalLightD'];
const METAL_MEDIUM = ['metalMediumA', 'metalMediumB', 'metalMediumC'];
const FOOTSTEPS = ['footstepA', 'footstepB', 'footstepC', 'footstepD'];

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
  };

  return {
    counts,

    /**
     * @param {Array<object>} events game.drainEvents() 的结果
     */
    handleEvents(events) {
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        switch (ev.type) {
          case EVENT.FIRE: {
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
            const s = SFX.reload;
            audio.synth('reloadEnd', 0.12, (ctx, out, t) => {
              click(ctx, out, t, { frequency: 2600, duration: 0.035, peak: s.click * 1.1 });
              thump(ctx, out, t, { from: 220, to: 90, duration: 0.07, peak: 0.2 });
            });
            audio.play('metalMediumC', { volume: s.fileVolume });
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
