/**
 * 音效清单：键名 → public/assets/ 下的相对路径。
 *
 * 全部来自 Kenney 的两个 CC0 音效包（Sci-Fi Sounds / Impact Sounds），逐项登记在 CREDITS.md。
 * 键名是 src/audio/sfx.js 里引用它们时用的名字。
 */

export const AUDIO_SOUNDS = {
  // ── Kenney Sci-Fi Sounds ──
  laserA: 'audio/sci-fi-sounds/laserSmall_000.ogg',
  laserB: 'audio/sci-fi-sounds/laserSmall_001.ogg',
  laserC: 'audio/sci-fi-sounds/laserSmall_002.ogg',
  explosionCrunch: 'audio/sci-fi-sounds/explosionCrunch_000.ogg',
  explosionLow: 'audio/sci-fi-sounds/lowFrequency_explosion_001.ogg',
  forceFieldA: 'audio/sci-fi-sounds/forceField_000.ogg',
  forceFieldB: 'audio/sci-fi-sounds/forceField_001.ogg',
  // ── 步骤 5：霰弹 / 轨道炮 / 脉冲雷 / 掉落物 ──
  laserLargeA: 'audio/sci-fi-sounds/laserLarge_000.ogg',
  laserLargeB: 'audio/sci-fi-sounds/laserLarge_001.ogg',
  laserLargeC: 'audio/sci-fi-sounds/laserLarge_002.ogg',
  laserLargeD: 'audio/sci-fi-sounds/laserLarge_003.ogg',
  laserLargeE: 'audio/sci-fi-sounds/laserLarge_004.ogg',
  /** 低频爆炸（另一条）：霰弹开火与轨道炮发射的低频冲击 */
  explosionLowA: 'audio/sci-fi-sounds/lowFrequency_explosion_000.ogg',
  forceFieldC: 'audio/sci-fi-sounds/forceField_002.ogg',
  forceFieldD: 'audio/sci-fi-sounds/forceField_003.ogg',
  forceFieldE: 'audio/sci-fi-sounds/forceField_004.ogg',
  crunchB: 'audio/sci-fi-sounds/explosionCrunch_001.ogg',
  crunchC: 'audio/sci-fi-sounds/explosionCrunch_002.ogg',
  sciMetalA: 'audio/sci-fi-sounds/impactMetal_000.ogg',
  sciMetalB: 'audio/sci-fi-sounds/impactMetal_001.ogg',
  sciMetalC: 'audio/sci-fi-sounds/impactMetal_002.ogg',
  sciMetalD: 'audio/sci-fi-sounds/impactMetal_003.ogg',
  sciMetalE: 'audio/sci-fi-sounds/impactMetal_004.ogg',
  thrusterFire: 'audio/sci-fi-sounds/thrusterFire_000.ogg',
  spaceEngineLow: 'audio/sci-fi-sounds/spaceEngineLow_000.ogg',
  engineCircular: 'audio/sci-fi-sounds/engineCircular_000.ogg',
  // ── Kenney Impact Sounds ──
  metalLightA: 'audio/impact-sounds/impactMetal_light_000.ogg',
  metalLightB: 'audio/impact-sounds/impactMetal_light_001.ogg',
  metalLightC: 'audio/impact-sounds/impactMetal_light_002.ogg',
  metalLightD: 'audio/impact-sounds/impactMetal_light_004.ogg',
  metalMediumA: 'audio/impact-sounds/impactMetal_medium_000.ogg',
  metalMediumB: 'audio/impact-sounds/impactMetal_medium_003.ogg',
  metalMediumC: 'audio/impact-sounds/impactMetal_medium_004.ogg',
  glassLightA: 'audio/impact-sounds/impactGlass_light_000.ogg',
  glassLightB: 'audio/impact-sounds/impactGlass_light_001.ogg',
  glassLightC: 'audio/impact-sounds/impactGlass_light_002.ogg',
  bellHeavy: 'audio/impact-sounds/impactBell_heavy_004.ogg',
  footstepA: 'audio/impact-sounds/footstep_concrete_000.ogg',
  footstepB: 'audio/impact-sounds/footstep_concrete_001.ogg',
  footstepC: 'audio/impact-sounds/footstep_concrete_002.ogg',
  footstepD: 'audio/impact-sounds/footstep_concrete_003.ogg',
  // ── 步骤 5：上膛 / 装填 / 换枪 ──
  plateHeavyA: 'audio/impact-sounds/impactPlate_heavy_000.ogg',
  plateHeavyB: 'audio/impact-sounds/impactPlate_heavy_001.ogg',
  metalHeavy: 'audio/impact-sounds/impactMetal_heavy_000.ogg',
  plateMedium: 'audio/impact-sounds/impactPlate_medium_000.ogg',
};

/** 资源根路径（与 src/view/assets/loader.js 一致：vite 的 base 是 './'） */
export const AUDIO_BASE = `${import.meta.env.BASE_URL || './'}assets/`;
