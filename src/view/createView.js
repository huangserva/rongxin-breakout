/**
 * 表现层入口：读逻辑层状态，创建并更新 three.js 物体。
 *
 * 规则全在 src/sim 里；这里只做「把状态画出来」：
 *   - 成品关卡（src/view/level/buildLevelView.js）或白盒关卡（?whitebox=1）
 *   - 主角「扳手」（src/view/player/robotPlayer.js；模型加载失败时退回步骤 1 的几何体机体）
 *   - 渲染管线（src/view/render/*）：渲染器、环境、灯光、体积感、后期
 *   - 相机：把逻辑层算好的位置 / 视线落点 / FOV 贴到 three.js 相机上
 *
 * 素材是异步加载的，所以这个函数是 async：调用方 await 之后才能 render。
 */

import * as THREE from 'three';
import { CONFIG } from '../sim/config.js';
import { QUALITY } from './quality.js';
import { createRenderer, resetRenderStats, readRenderStats, rendererName } from './render/renderer.js';
import { createEnvironment } from './render/environment.js';
import { createLighting } from './render/lighting.js';
import { createVolumetrics } from './render/volumetrics.js';
import { createPost } from './render/post.js';
import { createZoneGrade } from './render/zoneGrade.js'; // [ui-audio]
import { loadAssets } from './assets/loader.js';
import { createMaterialLibrary } from './materials/library.js';
import { createPropFactory } from './level/props.js';
import { buildFinishedLevel } from './level/buildLevelView.js';
import { createWhiteboxLevel, COLORS } from './level/whitebox.js';
import { createPlayerView } from './playerView.js';
import { createRobotPlayerView } from './player/robotPlayer.js';
import { createWeaponView } from './player/weaponView.js';
import { createTargetViews } from './entities/targetView.js';
import { createFxAtlas } from './fx/fxAtlas.js';
import { createCameraKick } from './fx/cameraKick.js';
import { createAfterimages } from './fx/afterimages.js';
import { createCombatFx } from './fx/combatFx.js';
import { createEnemyFx } from './fx/enemyFx.js';
import { createArsenalFx } from './fx/arsenalFx.js';
import { createRunFx } from './fx/runFx.js';
import { createBossFx } from './fx/bossFx.js';
import { createBossView } from './boss/bossView.js';
import { createGuideArrows } from './level/guideArrows.js';
import { prepareEnemyModels } from './enemies/enemyModels.js';
import { createEnemyViews } from './enemies/enemyViews.js';
import { FX } from './fx/fxConfig.js';
import { EVENT } from '../sim/events.js';
import { WEAPON_ORDER } from '../sim/weapons.js';
import { CEILING_LAMPS, B_CEILING_LAMPS, C_CEILING_LAMPS, B_SHAFTS, C_SHAFTS } from './level/plan.js';

const SHAFT_COLORS = { A: 0xd8ecff, B: 0xffb070, C: 0x7fe6f0 };
/** 红色警戒时 C 区光柱的颜色 */
const SHAFT_COLOR_RED = 0xff3a28;

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} level 关卡数据（静态）
 * @param {object} [options]
 * @param {'low'|'mid'|'high'} [options.qualityId] 画质档位，默认 high
 * @param {boolean} [options.whitebox] 切回步骤 1 的白盒外观
 */
export async function createView(canvas, level, options = {}) {
  let quality = QUALITY[options.qualityId] || QUALITY.high; // [ui-audio] 运行时切档。
  const whitebox = options.whitebox === true;

  /** 汇总给调试面板与截图报告用的信息 */
  const report = {
    quality: quality.id,
    whitebox,
    /** 素材加载失败清单 */
    assetFailures: [],
    /** 关卡构建时缺了哪些模型 */
    missingModels: [],
    warnings: [],
    /** 主角用的是不是下载来的模型 */
    playerModel: null,
    envFailures: [],
  };

  const camera = new THREE.PerspectiveCamera(
    CONFIG.camera.baseFovDeg,
    16 / 9,
    CONFIG.camera.near,
    CONFIG.camera.far,
  );
  const lookTarget = new THREE.Vector3();

  // ═════════════ 白盒对比镜头：完全沿用步骤 1 的渲染设置 ═════════════
  if (whitebox) {
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.info.autoReset = false;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(COLORS.background);
    scene.fog = new THREE.Fog(COLORS.background, 38, 130);

    const ambient = new THREE.AmbientLight(0xffffff, 1.15);
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    const sunOffset = new THREE.Vector3(26, 48, 22);
    sun.position.copy(sunOffset);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -46;
    sun.shadow.camera.right = 46;
    sun.shadow.camera.top = 46;
    sun.shadow.camera.bottom = -46;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 140;
    sun.shadow.bias = -0.0006;
    scene.add(ambient, sun, sun.target);

    const levelView = createWhiteboxLevel(level);
    const playerView = createPlayerView();
    scene.add(levelView.group, playerView.group);

    return {
      renderer,
      scene,
      camera,
      report,

      render(state, alpha, dt = 0) {
        resetRenderStats(renderer);
        applyCamera(state, alpha);
        if (!state.boss && !state.presentation) options.cameraDirector?.apply(camera, state, alpha, dt);
        playerView.update(state, alpha, dt);
        sun.position.set(
          playerView.group.position.x + sunOffset.x,
          sunOffset.y,
          playerView.group.position.z + sunOffset.z,
        );
        sun.target.position.copy(playerView.group.position);
        sun.target.updateMatrixWorld();
        renderer.render(scene, camera);
      },

      // [mobile-prep] 白盒调试也沿用移动端的像素比预算。
      resize(width, height, pixelRatioMax = Infinity, resolutionScale = 1) {
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2, pixelRatioMax) * resolutionScale);
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      },

      setGate(id, open) {
        levelView.setGate(id, open);
      },

      /** 白盒镜头没有区域动态部分与警戒状态：空实现 */
      setRedAlert() {},
      setPillarsDown() {},
      levelView: null,

      /** 白盒镜头不画战斗特效：事件直接丢掉 */
      handleEvents() {},
      setFootstepHandler() {},

      renderStats() {
        const frame = readRenderStats(renderer);
        return {
          frame: { drawCalls: frame.drawCalls, triangles: frame.triangles },
          scene: { drawCalls: frame.drawCalls, triangles: frame.triangles },
          shadow: { drawCalls: 0, triangles: 0 },
        };
      },

      rendererName: () => rendererName(renderer),
      measurePixels: () => measurePixels(renderer),
      lightCounts: () => ({ spots: 0, points: 0, total: 0, shafts: 0, dust: 0 }),

      dispose() {
        levelView.dispose();
        playerView.dispose();
        renderer.dispose();
      },
    };
  }

  // ═════════════ 成品渲染管线 ═════════════
  const renderer = createRenderer(canvas, quality);
  const scene = new THREE.Scene();

  // ── 素材 ──
  const assets = await loadAssets({ anisotropy: quality.anisotropy, onProgress: options.onProgress }); // [ui-audio]
  report.assetFailures = assets.failures.map((f) => `${f.kind}: ${f.path}（${f.error}）`);

  const materials = createMaterialLibrary(assets);
  const props = createPropFactory(assets.models, materials);

  const levelView = buildFinishedLevel({
    level,
    materials,
    props,
    anisotropy: quality.anisotropy,
    quality,
    assets,
  });
  report.missingModels = levelView.report.missingModels;
  report.warnings = levelView.report.warnings;
  report.props = levelView.report.props;
  report.coverScales = levelView.report.coverScales;

  let playerView;
  if (assets.player) {
    playerView = createRobotPlayerView({ gltf: assets.player, materials });
    report.playerModel = 'robot.glb';
    report.player = playerView.info;
  } else {
    playerView = createPlayerView();
    report.playerModel = null;
    report.warnings.push('robot.glb 加载失败，主角退回步骤 1 的几何体机体');
  }

  scene.add(levelView.group, playerView.group);

  // ── 战斗表现：持枪、靶机、特效 ──
  const cameraKick = createCameraKick();
  const atlas = createFxAtlas(assets.fx);
  report.fxAtlasMissing = atlas.missing;
  if (atlas.missing.length > 0) {
    report.warnings.push(`特效贴图缺失：${atlas.missing.join('、')}`);
  }

  const weaponView = createWeaponView({
    scene,
    models: assets.weapons,
    materials,
    playerView,
  });
  report.weapon = { ...weaponView.info };
  const missingGuns = WEAPON_ORDER.filter((id) => weaponView.info.loaded[id] !== true);
  if (missingGuns.length > 0) {
    report.warnings.push(`枪械模型没有加载成功（退回代码几何体，不是下载模型）：${missingGuns.join('、')}`);
  }

  const targetViews = createTargetViews({
    scene,
    gltf: assets.targets ? assets.targets.target : null,
    materials,
    count: (level.targets || []).length,
  });
  report.targets = { modelLoaded: targetViews.modelLoaded, count: targetViews.views.length };
  if (!targetViews.modelLoaded) {
    report.warnings.push('靶盘模型加载失败，靶机退回代码几何体（不是下载模型）');
  }

  const afterimages = assets.player
    ? createAfterimages({
        gltf: assets.player,
        source: playerView.model,
        scene,
        count: FX.dodge.ghostCount,
      })
    : null;

  const combatFx = createCombatFx({
    scene,
    camera,
    atlas,
    targetModels: assets.targets,
    materials,
    level,
    cameraKick,
    afterimages,
    anchors: weaponView.anchors,
  });

  // ── 敌人：模型准备（归一化 + 统一材质）、视图（对象池 + 骨骼动画 + 血条）、特效 ──
  const enemyModels = prepareEnemyModels({ assets, materials });
  report.warnings.push(...enemyModels.warnings);
  report.enemies = Object.fromEntries(
    Object.entries(enemyModels.protos).map(([kind, proto]) => [kind, proto.info]),
  );
  // [mobile-prep] 录制时可隐藏敌人头顶血条。
  const enemyViews = createEnemyViews({
    scene, protos: enemyModels.protos, showHealthBars: !options.hideHealthBars,
  });
  const enemyFx = createEnemyFx({
    scene,
    camera,
    atlas,
    materials,
    level,
    cameraKick,
    enemyViews,
    // 瞬时点光与战斗特效共用同一个池：多一盏灯，每个像素都要多算一次
    lights: combatFx.lights,
    gunnerMuzzle: enemyModels.protos.gunner ? enemyModels.protos.gunner.muzzleLocal : null,
  });

  const arsenalFx = createArsenalFx({
    scene,
    camera,
    atlas,
    add: combatFx.add,
    alpha: combatFx.alpha,
    lights: combatFx.lights,
    cameraKick,
    models: assets.weapons,
    materials,
  });
  if (!arsenalFx.grenadeModelLoaded) {
    report.warnings.push('脉冲雷模型没有加载成功（退回代码几何体，不是下载模型）');
  }

  /** 生存反馈（后期 uniform）：受伤泛红 / 护盾闪光 / 低血量脉动 / 死亡变灰 / 升级闪光 / 熔池热浪 */
  const survivalFx = { hurt: 0, shield: 0, lowHp: 0, desat: 0, flash: 0, heat: 0 };
  const zoneGrade = createZoneGrade();

  // ── Boss「掘心者」：拼装模型 + 动画、预警 / 光束 / 熔柱 / 冲击波等特效 ──
  const bossView = createBossView({ scene, assets, materials, atlas, cameraKick });
  const bossFx = createBossFx({
    scene,
    camera,
    atlas,
    lights: combatFx.lights,
    cameraKick,
    materials,
    level,
  });
  report.boss = {
    modelParts: {
      chassis: !!(assets.boss && assets.boss.chassis),
      mech: !!(assets.boss && assets.boss.mech),
      cannon: !!(assets.boss && assets.boss.cannon),
    },
  };
  if (!assets.boss || !assets.boss.chassis || !assets.boss.mech || !assets.boss.cannon) {
    report.warnings.push('Boss 的模型部件没有全部加载成功（缺的那部分退回代码几何体，不是下载模型）');
  }

  // ── 「一局」的演出：熔池灼烧、升级光环、闸门蒸汽、地面引导箭头 ──
  const runFx = createRunFx({ scene, camera, atlas, lights: combatFx.lights });
  const guideArrows = createGuideArrows({ scene, level });

  // ── 环境、灯光、体积感、后期 ──
  const environment = createEnvironment({ renderer, scene, assets });
  report.envFailures = environment.failures;

  let lighting = createLighting({ scene, quality }); // [ui-audio]

  const lamps = [
    ...CEILING_LAMPS.map((l) => ({ ...l, color: SHAFT_COLORS.A, zone: 'A' })),
    ...B_CEILING_LAMPS.map((l) => ({ ...l, color: SHAFT_COLORS.B, zone: 'B' })),
    ...C_CEILING_LAMPS.map((l) => ({ ...l, color: SHAFT_COLORS.C, zone: 'C' })),
    // 各区域自定义的体积光（熔池上方的暖色光雾、斜射的窗口光柱、竖井天光……）
    ...B_SHAFTS.map((s) => ({ color: SHAFT_COLORS.B, zone: 'B', ...s })),
    ...C_SHAFTS.map((s) => ({ color: SHAFT_COLORS.C, zone: 'C', ...s })),
  ];
  let volumetrics = createVolumetrics({ scene, quality, assets, lamps }); // [ui-audio]

  let post = createPost({ renderer, scene, camera, quality });

  // ── 绘制调用统计：把阴影通道与主场景分开数 ──
  const passStats = {
    shadow: { calls: 0, triangles: 0 },
    scene: { calls: 0, triangles: 0 },
  };
  const shadowMap = renderer.shadowMap;
  shadowMap.autoUpdate = false; // [ui-audio] 使用受控刷新节奏。
  const baseShadowRender = shadowMap.render.bind(shadowMap);
  shadowMap.render = (...args) => {
    const c0 = renderer.info.render.calls;
    const t0 = renderer.info.render.triangles;
    baseShadowRender(...args);
    passStats.shadow.calls += renderer.info.render.calls - c0;
    passStats.shadow.triangles += renderer.info.render.triangles - t0;
  };
  // [ui-audio] 重建后期时重新绑定独立的场景计数。
  function trackScenePass() {
    const renderPass = post.passes.renderPass;
    const baseRenderPass = renderPass.render.bind(renderPass);
    renderPass.render = (...args) => {
      const c0 = renderer.info.render.calls;
      const t0 = renderer.info.render.triangles;
      baseRenderPass(...args);
      passStats.scene.calls += renderer.info.render.calls - c0;
      passStats.scene.triangles += renderer.info.render.triangles - t0;
    };
  }
  trackScenePass();

  function applyCamera(state, alpha) {
    const c = state.camera;
    const p = state.cameraPrev;
    camera.position.set(lerp(p.x, c.x, alpha), lerp(p.y, c.y, alpha), lerp(p.z, c.z, alpha));
    lookTarget.set(lerp(p.tx, c.tx, alpha), lerp(p.ty, c.ty, alpha), lerp(p.tz, c.tz, alpha));
    camera.lookAt(lookTarget);
    const fov = lerp(p.fov, c.fov, alpha);
    if (Math.abs(fov - camera.fov) > 1e-4) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  let started = false;
  let viewportHeight = 1;
  let viewportWidth = 1; // [ui-audio]
  let shakeScale = 1;
  const openGates = new Set();
  let shadowElapsed = 1; // [ui-audio]
  let shadowDirty = true;
  const shadowFocus = new THREE.Vector3(Infinity, 0, Infinity);
  let redAlert = false;
  let pixelRatio = 1;
  let pixelRatioLimit = Infinity;
  let renderScale = 1;
  /** 最近一帧玩家所在区域（红色警戒切换时用来立刻重算氛围） */
  let currentZone = { id: 'A', kind: 'zone' };

  function setRedAlert(on) {
    const flag = on === true;
    if (redAlert === flag) return;
    redAlert = flag;
    zoneGrade.setAlert(flag);
    lighting.setRedAlert(flag);
    environment.setRedAlert(flag);
    volumetrics.setZoneColor('C', flag ? SHAFT_COLOR_RED : null);
    levelView.setRedAlert(flag);
  }

  // ── Boss 战中的逐根立柱损毁与井口盖板 ──
  /** 当前已经显示成残骸的立柱 id */
  const wreckedShown = new Set();
  let hatchShown = 0;

  function syncBossLevel(state, dt) {
    // 立柱：撞毁哪根换哪根；重开时逻辑层清空 destroyedPillars，这里逐根复原
    const destroyed = state.destroyedPillars || [];
    for (let i = 0; i < destroyed.length; i++) {
      const id = destroyed[i];
      if (!wreckedShown.has(id)) {
        wreckedShown.add(id);
        levelView.setPillarWrecked(id, true);
        shadowDirty = true;
      }
    }
    for (const id of [...wreckedShown]) {
      if (!destroyed.includes(id)) {
        wreckedShown.delete(id);
        levelView.setPillarWrecked(id, false);
        shadowDirty = true;
      }
    }

    // 井口盖板：登场上升时打开、升完合上；击败下沉时再打开
    const hatchTarget = bossView.hatchOpenFor(state);
    hatchShown += (hatchTarget - hatchShown) * Math.min(1, dt * 9);
    if (Math.abs(hatchTarget - hatchShown) < 0.002) hatchShown = hatchTarget;
    levelView.setHatchOpen(hatchShown);
  }

  return {
    renderer,
    scene,
    camera,
    report,

    /**
     * @param {object} state 逻辑层状态快照
     * @param {number} alpha 两个逻辑步之间的插值系数（0..1）
     * @param {number} dt 本帧经过的时间（秒，已乘慢动作倍率）
     * @param {number} [realDt] 本帧的墙钟时间（不乘慢动作倍率）；全屏白闪按它衰减
     */
    render(state, alpha, dt = 0, realDt = dt) {
      resetRenderStats(renderer);
      passStats.shadow.calls = 0;
      passStats.shadow.triangles = 0;
      passStats.scene.calls = 0;
      passStats.scene.triangles = 0;

      applyCamera(state, alpha);
      // [mobile-prep] 演示机位只覆盖表现相机，保留逻辑层的准星和弹道。
      if (!state.boss && !state.presentation) options.cameraDirector?.apply(camera, state, alpha, dt);
      // 镜头后坐叠在逻辑相机之上（必须在 lookAt 之后），之后立刻更新矩阵：
      // 粒子系统要读相机的右 / 上向量来面向镜头
      cameraKick.update(dt);
      if ((!options.cameraDirector || state.boss) && shakeScale > 0) cameraKick.apply(camera, shakeScale);
      camera.updateMatrixWorld();

      playerView.update(state, alpha, dt);
      weaponView.update(state, alpha, dt);
      targetViews.update(state, alpha, dt);
      enemyViews.update(state, alpha, dt, camera);
      if (afterimages) afterimages.update(dt);
      combatFx.update(dt, state);
      enemyFx.update(dt, state, alpha);
      arsenalFx.update(dt, state, alpha);
      runFx.update(dt, state);
      guideArrows.update(dt, state);
      bossView.update(dt, state, alpha, camera);
      bossFx.update(dt, state, alpha, realDt);
      syncBossLevel(state, dt);

      // ── 生存反馈：全部走后期合成链路 ──
      const P = FX.player;
      survivalFx.hurt = Math.max(0, survivalFx.hurt - dt / P.hurt.decay);
      survivalFx.shield = Math.max(0, survivalFx.shield - dt / P.shieldBreak.decay);
      survivalFx.flash = Math.max(0, survivalFx.flash - dt / 0.35);
      const pl = state.player;
      const lowTarget = !pl.dead && pl.hp < CONFIG.survival.lowHpThreshold ? P.lowHp.strength : 0;
      survivalFx.lowHp += (lowTarget - survivalFx.lowHp) * (1 - Math.exp(-6 * dt));
      const desatTarget = pl.dead ? P.death.desat : 0;
      survivalFx.desat += (desatTarget - survivalFx.desat) * (1 - Math.exp(-(4 / P.death.fade) * dt));
      // 熔池灼烧：站在里面时画面边缘的橙色热浪
      const heatTarget = pl.inLava && !pl.dead ? 1 : 0;
      survivalFx.heat += (heatTarget - survivalFx.heat) * (1 - Math.exp(-8 * dt));
      if (Math.abs(heatTarget - survivalFx.heat) < 0.003) survivalFx.heat = heatTarget;
      post.setSurvival({
        hurt: survivalFx.hurt * P.hurt.vignette,
        lowHp: survivalFx.lowHp,
        lowHpRate: P.lowHp.rate,
        shield: survivalFx.shield * P.shieldBreak.flash,
        chroma: survivalFx.hurt * P.hurt.chroma + survivalFx.shield * P.shieldBreak.chroma,
        desat: survivalFx.desat,
        flash: survivalFx.flash,
        heat: survivalFx.heat,
      });

      const focus = playerView.group.position;
      if (currentZone.id !== state.zone.id) shadowDirty = true; // [ui-audio]
      currentZone = state.zone;

      // 第一帧直接落到当前区域，不做淡入
      if (!started) {
        environment.setZoneNow(state.zone.id);
        lighting.setZoneNow(state.zone);
        started = true;
      }

      environment.update(dt, state.zone, camera.position);
      lighting.update(dt, state.zone, focus, environment.current);
      // [ui-audio] 阴影贴图最多每 1/30 秒更新一次；区域、闸门与大幅位移立即重绘。
      shadowElapsed += dt;
      if (shadowDirty || levelView.gatesMoving() || shadowElapsed >= 1 / 30 - 1e-4 || focus.distanceToSquared(shadowFocus) > 1) {
        shadowMap.needsUpdate = true;
        shadowElapsed = 0;
        shadowDirty = false;
        shadowFocus.copy(focus);
      }

      const key = environment.current.keyColor;
      volumetrics.setDustColor(key[0], key[1], key[2]);
      volumetrics.update(dt, focus, viewportHeight * pixelRatio);

      // 各区域的动态部分（熔液流动、蒸汽、火星、灯带……）
      levelView.update(dt);

      zoneGrade.update(post, state.zone.id, camera, dt, quality.id, shakeScale); // [ui-audio]
      post.render(dt);
    },

    // [mobile-prep] 分辨率独立于画质档位，可连续缩放。
    resize(width, height, pixelRatioMax = pixelRatioLimit, resolutionScale = renderScale) {
      pixelRatioLimit = pixelRatioMax;
      renderScale = resolutionScale;
      pixelRatio = Math.min(window.devicePixelRatio || 1, quality.pixelRatioMax, pixelRatioMax) * resolutionScale;
      viewportHeight = height;
      viewportWidth = width; // [ui-audio]
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      post.resize(width, height, pixelRatio);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },

    // [ui-audio] 保留场景、模型、材质和战斗对象池，只切换画质子系统。
    setQuality(id) {
      const next = QUALITY[id];
      if (!next || next === quality) return;
      lighting.dispose();
      volumetrics.dispose();
      post.dispose();
      quality = next;
      levelView.setQuality(next);
      for (const textures of Object.values(assets.textures)) {
        for (const texture of Object.values(textures)) {
          if (!texture) continue;
          texture.anisotropy = next.anisotropy;
          texture.needsUpdate = true;
        }
      }
      renderer.shadowMap.enabled = quality.shadowMapSize > 0;
      shadowDirty = true;
      lighting = createLighting({ scene, quality });
      lighting.setRedAlert(redAlert);
      lighting.setZoneNow(currentZone);
      lighting.setGateOpen(openGates.size > 0);
      volumetrics = createVolumetrics({ scene, quality, assets, lamps });
      if (redAlert) volumetrics.setZoneColor('C', SHAFT_COLOR_RED);
      post = createPost({ renderer, scene, camera, quality });
      trackScenePass();
      this.resize(viewportWidth, viewportHeight);
      report.quality = id;
    },

    setShakeScale(value) { shakeScale = value; }, // [ui-audio]
    celebrate() { cameraKick.shake(0.82); },

    // [mobile-prep] WebGL 恢复后重新生成只存在于 GPU 的环境贴图。
    restoreContext() {
      environment.restoreContext();
      shadowDirty = true;
    },

    /** 闸门状态变化时同步显示，初始化和重试时可直接到位。 */
    setGate(id, open, instant = false) {
      levelView.setGate(id, open, instant);
      if (open) openGates.add(id);
      else openGates.delete(id);
      shadowDirty = true;
      lighting.setGateOpen(openGates.size > 0);
    },

    /**
     * 红色警戒：全场转红（?redalert=1 预览；Boss 第二阶段起由逻辑状态自动切换）。
     * 灯光、环境氛围、光柱和 C 区自己的灯带 / 地面标识一起切。
     */
    setRedAlert(on) {
      setRedAlert(on);
    },

    /** C 区立柱的残骸形态（逻辑层状态切换时通知） */
    setPillarsDown(on) {
      levelView.setPillarsDown(on === true);
      wreckedShown.clear();
      shadowDirty = true; // [ui-audio]
    },

    /**
     * 消费逻辑层事件：开火 → 枪械后坐动作，其余交给特效层。
     * @param {Array<object>} events
     * @param {object} state
     */
    handleEvents(events, state) {
      zoneGrade.events(events, state); // [ui-audio]
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (ev.type === EVENT.FIRE) {
          weaponView.onFire(ev.weaponId);
        } else if (ev.type === EVENT.HURT) {
          // 强度受伤害大小影响：泛红、色差、震屏、主角受击抖动
          const k = Math.min(1, ev.amount / FX.player.hurt.reference);
          survivalFx.hurt = Math.min(1, survivalFx.hurt + 0.35 + 0.65 * k);
          cameraKick.shake(FX.player.hurt.shake * (0.4 + 0.6 * k));
          if (playerView.onHurt) playerView.onHurt(ev.amount);
        } else if (ev.type === EVENT.SHIELD_BREAK) {
          survivalFx.shield = 1;
        } else if (ev.type === EVENT.UPGRADE_PICKED) {
          // 选完升级：一次青色的全屏闪光（光环在 runFx 里）
          survivalFx.flash = 1;
        } else if (ev.type === EVENT.BOSS_DEFEATED) {
          cameraKick.shake(0.6);
        } else if (ev.type === EVENT.RESTART) {
          // 重开：清掉上一局留下的全部演出
          survivalFx.hurt = 0;
          survivalFx.shield = 0;
          survivalFx.desat = 0;
          survivalFx.flash = 0;
          survivalFx.heat = 0;
          enemyViews.clear();
          enemyFx.clear();
          combatFx.clear();
          arsenalFx.clear();
          runFx.clear();
          guideArrows.clear();
          bossView.reset();
          bossFx.clear();
          cameraKick.reset();
          if (playerView.resetHurt) playerView.resetHurt();
        }
      }
      enemyViews.handleEvents(events);
      combatFx.handleEvents(events, state);
      enemyFx.handleEvents(events, state);
      arsenalFx.handleEvents(events, state);
      runFx.handleEvents(events, state);
      bossView.handleEvents(events, state);
      bossFx.handleEvents(events, state);
    },

    /** 主角落脚时回调（音频层播脚步声用） */
    setFootstepHandler(fn) {
      if (playerView.setFootstepHandler) playerView.setFootstepHandler(fn);
    },

    /** 当前各特效对象池的占用情况（调试 / 截图报告用） */
    fxCounts() {
      return {
        ...combatFx.counts(),
        enemy: enemyFx.counts(),
        arsenal: arsenalFx.counts(),
        enemies: enemyViews.counts(),
        run: runFx.counts(),
        boss: bossFx.counts(),
        bossView: bossView.counts(),
      };
    },

    /** 持枪与靶机的实际情况（调试 / 截图报告用） */
    combatInfo() {
      return {
        weapon: { ...weaponView.info },
        targets: { modelLoaded: targetViews.modelLoaded, count: targetViews.views.length },
        afterimages: afterimages ? afterimages.count : 0,
        fxAtlasMissing: atlas.missing.slice(),
        cameraKick: cameraKick.state(),
        /** 敌人模型与动画映射的实际情况 */
        enemies: Object.fromEntries(
          Object.entries(enemyModels.protos).map(([kind, proto]) => [kind, proto.info]),
        ),
        enemyPool: enemyViews.counts(),
      };
    },

    /** 表现层当前记得的生存反馈强度（调试 / 截图报告用） */
    survivalFx() {
      return { ...survivalFx };
    },

    /** 相机位置与右向量（水平分量）：音频层算距离衰减与左右声像用 */
    listener() {
      const e = camera.matrixWorld.elements;
      return { x: e[12], z: e[14], rx: e[0], rz: e[2] };
    },

    /** 当前帧的绘制统计：整帧 / 主场景（不含阴影通道）/ 阴影通道 */
    renderStats() {
      const frame = readRenderStats(renderer);
      return {
        frame: { drawCalls: frame.drawCalls, triangles: frame.triangles },
        scene: {
          drawCalls: passStats.scene.calls - passStats.shadow.calls,
          triangles: passStats.scene.triangles - passStats.shadow.triangles,
        },
        shadow: { drawCalls: passStats.shadow.calls, triangles: passStats.shadow.triangles },
      };
    },

    rendererName: () => rendererName(renderer),
    measurePixels: () => measurePixels(renderer),

    /** 调试用：只读访问场景图（性能诊断脚本逐个隐藏对象测帧时间用，不参与正常渲染） */
    debugScene: () => scene,
    debugPasses: () => post.passes, // [ui-audio] 本机逐通道性能对照。

    lightCounts() {
      const accents = lighting.activeCounts();
      const vol = volumetrics.counts();
      return {
        ...accents,
        shafts: vol.shafts,
        dust: vol.dust,
        fxPoints: combatFx.lights.slots.length,
        pickupPoints: FX.pickup.light.pool,
      };
    },

    dispose() {
      bossFx.dispose();
      bossView.dispose();
      enemyFx.dispose();
      enemyViews.dispose();
      combatFx.dispose();
      arsenalFx.dispose();
      if (afterimages) afterimages.dispose();
      targetViews.dispose();
      weaponView.dispose();
      levelView.dispose();
      playerView.dispose();
      environment.dispose();
      lighting.dispose();
      volumetrics.dispose();
      post.dispose();
      props.dispose();
      materials.dispose();
      renderer.dispose();
    },
  };
}

/**
 * 读回当前画布的像素并统计亮度。
 * 必须在 render 之后、同一个任务里调用（画布的绘制缓冲在提交后会被清空）。
 *
 * 亮度按显示空间（sRGB 编码后的值）算 Rec.709 加权，与「肉眼看到的亮暗」一致。
 * @param {THREE.WebGLRenderer} renderer
 */
function measurePixels(renderer) {
  const gl = renderer.getContext();
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;
  const pixels = new Uint8Array(width * height * 4);
  renderer.setRenderTarget(null);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

  const total = width * height;
  let sum = 0;
  let dark = 0;
  let over = 0;
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const luma = (0.2126 * pixels[o] + 0.7152 * pixels[o + 1] + 0.0722 * pixels[o + 2]) / 255;
    sum += luma;
    if (luma < 0.04) dark += 1;
    if (luma > 0.98) over += 1;
  }
  return {
    width,
    height,
    avgLuma: total > 0 ? sum / total : 0,
    darkRatio: total > 0 ? dark / total : 0,
    overRatio: total > 0 ? over / total : 0,
  };
}
