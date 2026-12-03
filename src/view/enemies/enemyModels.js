/**
 * 敌人模型准备：把下载来的 glb 归一化（朝向、缩放、脚底对齐），并统一重调材质。
 *
 * 四个模型都是 Quaternius 在 poly.pizza 上标注 CC0 的单个模型（来源与许可见
 * public/assets/licenses/quaternius-polypizza.txt）：
 *   drone  Robot Enemy        低矮爬行机，15 根骨骼，7 条动画
 *   gunner Mech               双足机甲（双肩炮），13 根骨骼，17 条动画
 *   roller Spiky Ball         带刺球体，无骨骼无动画
 *   guard  Robot Enemy Large  精英「盾卫」：高腿双足 + 一对前伸的钳臂，2 套蒙皮 30 根骨骼，8 条动画
 *
 * 统一处理：
 *   1. 朝向：四个模型的正面都朝 +Z，而逻辑层 yaw = 0 表示面向 -Z，所以外面套一层转 π 的容器；
 *   2. 缩放：按模型真实高度缩放到 CONFIG.enemies.<kind>.height，脚底对齐 y = 0；
 *      盾卫额外做了两件事（见下面「盾卫」一节）：水平方向按包围盒中心对齐原点、
 *      并把水平缩放压到能量盾弧面以内；
 *   3. 材质：全部换成「暗色金属 + 橙红自发光」，与青色的主角明确区分。
 *      工蜂 / 盾卫 / 滚雷的原模型按材质分好了组，直接按材质名换；
 *      炮手只有一张 32×32 调色板贴图（所有面共用一个材质），所以重画调色板 + 加一张自发光贴图，
 *      让「眼睛」那一格自发光、其余保持暗色金属。
 *
 * 这一层只做「准备一个可克隆的模板」，不做动画与对象池（那是 enemyViews.js 的事）。
 */

import * as THREE from 'three';
import { CONFIG } from '../../sim/config.js';
import { createGuardVent } from './guardFx.js';

/** 敌人统一配色：暗色金属主体 + 橙红自发光（与青色的主角区分） */
export const ENEMY_COLORS = {
  black: 0x0d0f12,
  dark: 0x1b1f25,
  main: 0x2b3038,
  trim: 0x4a515b,
  /** 非发光的暗橙点缀（炮手的胸甲 / 脚） */
  accent: 0x6e2f10,
  /** 橙红自发光：眼睛 / 核心 */
  glow: 0xff5a1e,
  /** 预警 / 引爆时更亮的一档 */
  glowHot: 0xff8a3c,
};

/**
 * 动作映射表：逻辑状态 → 模型自带的动画片段名（模型内原名，带骨架前缀）。
 * null 表示模型没有这一段，由代码补（见 enemyViews.js 的说明）。
 */
export const ENEMY_ANIMATION_MAP = {
  drone: {
    move: 'CharacterArmature|Run',
    walk: 'CharacterArmature|Walk',
    idle: 'CharacterArmature|Idle',
    attack: 'CharacterArmature|Attack',
    death: 'CharacterArmature|Death',
    hit: null,
    spawn: null,
  },
  gunner: {
    move: 'RobotArmature|Walk',
    run: 'RobotArmature|Run',
    idle: 'RobotArmature|Idle',
    attack: 'RobotArmature|Shoot_Big',
    hit: 'RobotArmature|HitRecieve_1',
    hit2: 'RobotArmature|HitRecieve_2',
    death: 'RobotArmature|Death',
    spawn: null,
  },
  roller: {},
  /**
   * 盾卫（Robot Enemy Large，8 条动画）。模型自带的片段：
   *   Walk 1.33s 行走 · Run 0.67s 奔跑 · Idle 1.50s 待机 · Death 0.63s 仰面翻倒
   *   Attack / Attack.001 1.33s（两条数值相同）：前 0.2 秒身体后缩蓄力，0.33 秒前扑，之后回正
   *   Jump 0.50s 原地起跳（前 0.13 秒是下蹲）· Shoot 0.25s 开火后坐
   */
  guard: {
    /** 缓步逼近 */
    move: 'CharacterArmature|Walk',
    /** 冲撞 */
    run: 'CharacterArmature|Run',
    idle: 'CharacterArmature|Idle',
    /** 蓄力：把 Attack 的前 0.2 秒（后缩）按蓄力时长慢慢播完（见 enemyViews.js） */
    windup: 'CharacterArmature|Attack',
    /** 眩晕：Jump 的前 0.13 秒（下蹲）定格 */
    stun: 'CharacterArmature|Jump',
    death: 'CharacterArmature|Death',
    /** 受击：模型没有专门的受击动作，由代码补（抖动 + 闪白） */
    hit: null,
    spawn: null,
  },
};

/** 受击闪白用的共享材质（0.06 秒整只换白） */
function flashMaterial(materials) {
  return materials.flat('enemy.flash', {
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 1.5,
    roughness: 0.5,
    metalness: 0,
  });
}

/**
 * 量一段移动动画的「自然速度」（米 / 秒）：脚不打滑时身体该走多快。
 *
 * 做法：把整段动画采样一遍，量脚骨骼在模型空间里沿前进方向的位移范围 D（支撑期里脚相对身体
 * 向后移动的距离），一个完整周期里身体前进 2 × D，于是 自然速度 = 2 × D × 缩放 / 周期时长。
 * 播放速率 = 实际速度 / 自然速度，脚才不滑步。
 *
 * @param {THREE.Object3D} model 还没套进缩放容器的原始模型
 * @param {THREE.AnimationClip} clip
 * @param {string[]} footNames 脚骨骼名
 * @param {number} scale 模型缩放系数
 * @returns {number} 米 / 秒；量不出来时返回 0
 */
function measureNaturalSpeed(model, clip, footNames, scale) {
  const bones = [];
  model.traverse((o) => {
    if (o.isBone && footNames.includes(o.name)) bones.push(o);
  });
  if (bones.length === 0 || !clip || !(clip.duration > 0)) return 0;

  const mixer = new THREE.AnimationMixer(model);
  const action = mixer.clipAction(clip);
  action.play();
  const inv = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const ranges = bones.map(() => ({ min: Infinity, max: -Infinity }));
  const steps = 32;
  for (let i = 0; i <= steps; i++) {
    mixer.setTime((clip.duration * i) / steps);
    model.updateMatrixWorld(true);
    inv.copy(model.matrixWorld).invert();
    for (let k = 0; k < bones.length; k++) {
      v.setFromMatrixPosition(bones[k].matrixWorld).applyMatrix4(inv);
      // 原始模型正面朝 +Z
      const f = v.z;
      if (f < ranges[k].min) ranges[k].min = f;
      if (f > ranges[k].max) ranges[k].max = f;
    }
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(model);
  model.updateMatrixWorld(true);

  const range = ranges.reduce((s, r) => s + (r.max - r.min), 0) / ranges.length;
  const speed = (2 * range * scale) / clip.duration;
  return Number.isFinite(speed) && speed > 0.05 && speed < 40 ? speed : 0;
}

/**
 * 重画一张调色板贴图：按「原色 → 新色」逐像素替换，同时产出一张自发光贴图。
 * 贴图很小（32×32），所以是直接读像素再写回去，不依赖原贴图的布局。
 *
 * @param {THREE.Texture} source 原调色板贴图
 * @param {Record<number, number>} recolor 原色（0xRRGGBB）→ 新色
 * @param {Record<number, number>} emissive 原色 → 自发光色（没列出的格子自发光为黑）
 * @returns {{map: THREE.Texture, emissiveMap: THREE.Texture}|null}
 */
function retunePalette(source, recolor, emissive) {
  const img = source && source.image;
  if (!img || !img.width || !img.height) return null;
  const w = img.width;
  const h = img.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const colorData = ctx.getImageData(0, 0, w, h);
  const glowData = ctx.createImageData(w, h);
  const c = colorData.data;
  const g = glowData.data;
  for (let i = 0; i < c.length; i += 4) {
    const key = (c[i] << 16) | (c[i + 1] << 8) | c[i + 2];
    const next = recolor[key];
    if (next !== undefined) {
      c[i] = (next >> 16) & 0xff;
      c[i + 1] = (next >> 8) & 0xff;
      c[i + 2] = next & 0xff;
    }
    const glow = emissive[key];
    if (glow !== undefined) {
      g[i] = (glow >> 16) & 0xff;
      g[i + 1] = (glow >> 8) & 0xff;
      g[i + 2] = glow & 0xff;
      g[i + 3] = 255;
    }
  }
  ctx.putImageData(colorData, 0, 0);
  const glowCanvas = document.createElement('canvas');
  glowCanvas.width = w;
  glowCanvas.height = h;
  glowCanvas.getContext('2d').putImageData(glowData, 0, 0);

  const make = (cv, name) => {
    const tex = new THREE.CanvasTexture(cv);
    tex.name = name;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    // glTF 贴图是 flipY = false，UV 的 v = 0 对应图片最上面一行；保持一致才能格子对格子
    tex.flipY = false;
    tex.needsUpdate = true;
    return tex;
  };
  return { map: make(canvas, 'gunnerPalette'), emissiveMap: make(glowCanvas, 'gunnerGlow') };
}

/**
 * 把模型套进「转 π + 缩放 + 脚底对齐」的容器里。
 * @param {THREE.Object3D} model
 * @param {number} targetHeight
 * @param {object} [options]
 * @param {number} [options.maxRadius] 水平方向最远角点离中心的距离上限（米）。给了就把水平缩放
 *        单独压到这个半径以内（竖直方向不变），用于盾卫：它的宽高比约 1.6:1，按高度缩到 3 米会宽到
 *        4.8 米、前钳伸出盾面，所以水平方向要另外收一圈。
 * @param {boolean} [options.center] 是否把包围盒的水平中心对到原点（盾卫的能量盾以实体位置为圆心）
 */
function normalize(model, targetHeight, options = {}) {
  const { maxRadius = Infinity, center = false } = options;
  model.updateMatrixWorld(true);
  const bbox = new THREE.Box3().setFromObject(model, true);
  const modelHeight = bbox.max.y - bbox.min.y;
  const scale = targetHeight / modelHeight;
  const cx = (bbox.min.x + bbox.max.x) / 2;
  const cz = (bbox.min.z + bbox.max.z) / 2;
  let scaleXZ = scale;
  if (Number.isFinite(maxRadius)) {
    const reach = Math.hypot(Math.max(bbox.max.x - cx, cx - bbox.min.x), Math.max(bbox.max.z - cz, cz - bbox.min.z));
    if (reach > 1e-6) scaleXZ = Math.min(scale, maxRadius / reach);
  }
  const rig = new THREE.Group();
  rig.name = 'enemyRig';
  rig.rotation.y = Math.PI;
  rig.scale.set(scaleXZ, scale, scaleXZ);
  // 转 π 之后模型坐标 (x, z) 变成 (-x, -z)：水平对齐时把包围盒中心挪到原点
  rig.position.set(center ? cx * scaleXZ : 0, -bbox.min.y * scale, center ? cz * scaleXZ : 0);
  rig.add(model);
  const template = new THREE.Group();
  template.name = 'enemyTemplate';
  template.add(rig);
  return { template, scale, scaleXZ, modelHeight, bbox };
}

/**
 * 把一个按「米」建模的部件摆到模板里某根骨骼上，使它在模板空间里的位置正好是 worldPos
 * （朝向保持模板空间的轴向）。骨骼处在缩放 100 倍的骨架里，直接加子节点会被放大 100 倍，
 * 所以这里把缩放一起解出来。
 * @param {THREE.Object3D} template
 * @param {string} boneName
 * @param {THREE.Object3D} object
 * @param {THREE.Vector3} worldPos 模板空间里的目标位置
 * @returns {boolean} 找不到骨骼时返回 false（部件不会被挂上去）
 */
function attachAtTemplatePosition(template, boneName, object, worldPos) {
  template.updateMatrixWorld(true);
  let bone = null;
  template.traverse((o) => {
    if (!bone && o.isBone && o.name === boneName) bone = o;
  });
  if (!bone) return false;
  const desired = new THREE.Matrix4().makeTranslation(worldPos.x, worldPos.y, worldPos.z);
  const local = new THREE.Matrix4().copy(bone.matrixWorld).invert().multiply(desired);
  local.decompose(object.position, object.quaternion, object.scale);
  bone.add(object);
  return true;
}

/**
 * @param {object} options
 * @param {object} options.assets loadAssets 的结果（assets.enemies）
 * @param {object} options.materials 材质库
 * @returns {{protos: Record<string, object>, warnings: string[]}}
 */
export function prepareEnemyModels({ assets, materials }) {
  const warnings = [];
  const protos = {};
  const flash = flashMaterial(materials);

  // ── 工蜂 ──
  if (assets.enemies && assets.enemies.drone) {
    const gltf = assets.enemies.drone;
    const spec = CONFIG.enemies.drone;
    const { template, scale, modelHeight, bbox } = normalize(gltf.scene, spec.height);
    const mats = {
      Main: materials.flat('enemy.drone.main', { color: ENEMY_COLORS.main, metalness: 0.72, roughness: 0.42 }),
      Main2: materials.flat('enemy.drone.dark', { color: ENEMY_COLORS.dark, metalness: 0.68, roughness: 0.46 }),
      Edge: materials.flat('enemy.drone.trim', { color: ENEMY_COLORS.trim, metalness: 0.75, roughness: 0.36 }),
      Dark: materials.flat('enemy.drone.black', { color: ENEMY_COLORS.black, metalness: 0.6, roughness: 0.5 }),
      Eye: materials.emissive(ENEMY_COLORS.glow, 3.2, {
        color: 0x120500,
        roughness: 0.4,
        metalness: 0,
        envMapIntensity: 0.1,
      }),
    };
    /** 前摇时眼睛更亮的一档（同样全敌人共享） */
    const eyeHot = materials.emissive(ENEMY_COLORS.glowHot, 7.5, {
      color: 0x1a0800,
      roughness: 0.4,
      metalness: 0,
      envMapIntensity: 0,
    });
    let eyeTris = 0;
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
      const name = o.material && o.material.name;
      // 克隆后靠 userData 找回「眼睛」这块网格（材质名换掉之后就对不上了）
      if (name === 'Eye') {
        o.userData.enemyEye = true;
        eyeTris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
      }
      if (mats[name]) o.material = mats[name];
    });
    const clips = new Map(gltf.animations.map((c) => [c.name, c]));
    const natural = {
      move: measureNaturalSpeed(gltf.scene, clips.get(ENEMY_ANIMATION_MAP.drone.move), ['Foot.L', 'Foot.R'], scale),
      walk: measureNaturalSpeed(gltf.scene, clips.get(ENEMY_ANIMATION_MAP.drone.walk), ['Foot.L', 'Foot.R'], scale),
    };
    protos.drone = {
      kind: 'drone',
      template,
      clips,
      anim: ENEMY_ANIMATION_MAP.drone,
      natural,
      scale,
      modelHeight,
      /** 实例上「眼睛」那一块网格的材质名（换亮一档时用） */
      eyeMaterialName: 'Eye',
      eyeHot,
      flash,
      info: {
        file: 'drone-robot-enemy.glb',
        bones: countBones(gltf.scene),
        clips: gltf.animations.map((c) => `${c.name}(${c.duration.toFixed(2)}s)`),
        mapped: mappedReport(ENEMY_ANIMATION_MAP.drone, clips),
        naturalSpeed: natural,
        scale: Number(scale.toFixed(4)),
        modelHeight: Number(modelHeight.toFixed(3)),
        eyeTriangles: eyeTris,
        width: Number((bbox.max.x - bbox.min.x).toFixed(3)),
        depth: Number((bbox.max.z - bbox.min.z).toFixed(3)),
      },
    };
  } else {
    warnings.push('工蜂模型 drone-robot-enemy.glb 加载失败');
  }

  // ── 炮手 ──
  if (assets.enemies && assets.enemies.gunner) {
    const gltf = assets.enemies.gunner;
    const spec = CONFIG.enemies.gunner;
    const { template, scale, modelHeight, bbox } = normalize(gltf.scene, spec.height);
    const source = [];
    gltf.scene.traverse((o) => {
      if (o.isMesh) source.push(o.material);
    });
    const atlas = source[0] && source[0].map ? source[0].map : null;
    // 原调色板里用到的 7 个颜色（实测自 gunner-mech.glb 的 32×32 贴图第 10 行）
    const recolor = {
      0x426332: ENEMY_COLORS.main, // 主体（原来是军绿）
      0x3d3d3d: ENEMY_COLORS.dark,
      0x727272: ENEMY_COLORS.trim, // 炮管
      0xbd6c26: ENEMY_COLORS.accent, // 胸甲 / 脚：暗橙点缀，不发光
      0x585858: 0x343a43,
      0x1e1f22: ENEMY_COLORS.black, // 头部
      0xcdcdcd: ENEMY_COLORS.glow, // 眼睛
    };
    const emissive = {
      0xcdcdcd: ENEMY_COLORS.glow, // 只有眼睛发光
      0xbd6c26: 0x3a1404, // 点缀只留一点点余光
    };
    const retuned = atlas ? retunePalette(atlas, recolor, emissive) : null;
    let body;
    if (retuned) {
      body = materials.flat('enemy.gunner.body', {
        map: retuned.map,
        emissiveMap: retuned.emissiveMap,
        emissive: 0xffffff,
        emissiveIntensity: 3.2,
        metalness: 0.7,
        roughness: 0.44,
      });
    } else {
      warnings.push('炮手调色板贴图读不出来，材质退回纯色暗金属（眼睛不会发光）');
      body = materials.flat('enemy.gunner.body', {
        color: ENEMY_COLORS.main,
        metalness: 0.7,
        roughness: 0.44,
      });
    }
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
      o.material = body;
    });
    const clips = new Map(gltf.animations.map((c) => [c.name, c]));
    const natural = {
      move: measureNaturalSpeed(gltf.scene, clips.get(ENEMY_ANIMATION_MAP.gunner.move), ['Foot.L', 'Foot.R'], scale),
      run: measureNaturalSpeed(gltf.scene, clips.get(ENEMY_ANIMATION_MAP.gunner.run), ['Foot.L', 'Foot.R'], scale),
    };
    /**
     * 炮口在模型空间里的位置（原始模型坐标，正面 +Z）。
     * 实测：肩部双联炮管的炮口在 x = ±1.16、y = 2.2 / 2.6、z ≈ 0.95（见 .tmp/gunner-cells.mjs 与浏览器探针）。
     * 表现层用它把炮口闪光与预警线画在炮管上，逻辑层的弹丸仍然从敌人正前方出发。
     */
    const muzzleModel = { x: 1.16, y: 2.4, z: 0.95 };
    protos.gunner = {
      kind: 'gunner',
      template,
      clips,
      anim: ENEMY_ANIMATION_MAP.gunner,
      natural,
      scale,
      modelHeight,
      eyeMaterialName: null,
      eyeHot: null,
      flash,
      /** 炮口在「敌人局部空间」（正面 -Z、脚底 y=0、已缩放）里的位置 */
      muzzleLocal: new THREE.Vector3(
        -muzzleModel.x * scale,
        (muzzleModel.y - bbox.min.y) * scale,
        -muzzleModel.z * scale,
      ),
      info: {
        file: 'gunner-mech.glb',
        bones: countBones(gltf.scene),
        clips: gltf.animations.map((c) => `${c.name}(${c.duration.toFixed(2)}s)`),
        mapped: mappedReport(ENEMY_ANIMATION_MAP.gunner, clips),
        naturalSpeed: natural,
        scale: Number(scale.toFixed(4)),
        modelHeight: Number(modelHeight.toFixed(3)),
        paletteRetuned: Boolean(retuned),
        width: Number((bbox.max.x - bbox.min.x).toFixed(3)),
        depth: Number((bbox.max.z - bbox.min.z).toFixed(3)),
      },
    };
  } else {
    warnings.push('炮手模型 gunner-mech.glb 加载失败');
  }

  // ── 滚雷 ──
  if (assets.enemies && assets.enemies.roller) {
    const gltf = assets.enemies.roller;
    const spec = CONFIG.enemies.roller;
    // 球体：缩放到直径 = 2 × 半径，球心抬到半径高度
    const model = gltf.scene;
    model.updateMatrixWorld(true);
    const bbox = new THREE.Box3().setFromObject(model, true);
    const modelDiameter = bbox.max.y - bbox.min.y;
    const scale = (spec.radius * 2) / modelDiameter;
    const rig = new THREE.Group();
    rig.name = 'enemyRig';
    rig.scale.setScalar(scale);
    rig.position.y = spec.radius - (bbox.min.y + bbox.max.y) * 0.5 * scale;
    rig.add(model);
    const template = new THREE.Group();
    template.name = 'enemyTemplate';
    template.add(rig);

    const mats = {
      Black: materials.emissive(ENEMY_COLORS.glow, 1.7, {
        color: 0x140700,
        roughness: 0.45,
        metalness: 0.1,
        envMapIntensity: 0.2,
      }),
      DarkMetal: materials.flat('enemy.roller.dark', { color: ENEMY_COLORS.dark, metalness: 0.75, roughness: 0.4 }),
      Metal: materials.flat('enemy.roller.trim', { color: ENEMY_COLORS.trim, metalness: 0.8, roughness: 0.32 }),
    };
    /** 引爆闪烁时更亮的一档 */
    const coreHot = materials.emissive(ENEMY_COLORS.glowHot, 6.5, {
      color: 0x1a0800,
      roughness: 0.4,
      metalness: 0,
      envMapIntensity: 0,
    });
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
      const name = o.material && o.material.name;
      // 球体本体就是「核心」：闪烁时整只换更亮的一档材质
      if (name === 'Black') o.userData.enemyEye = true;
      if (mats[name]) o.material = mats[name];
    });
    protos.roller = {
      kind: 'roller',
      template,
      clips: new Map(),
      anim: ENEMY_ANIMATION_MAP.roller,
      natural: {},
      scale,
      modelHeight: modelDiameter,
      eyeMaterialName: 'Black',
      eyeHot: coreHot,
      flash,
      info: {
        file: 'roller-spiky-ball.glb',
        bones: 0,
        clips: [],
        mapped: {},
        scale: Number(scale.toFixed(4)),
        modelDiameter: Number(modelDiameter.toFixed(3)),
      },
    };
  } else {
    warnings.push('滚雷模型 roller-spiky-ball.glb 加载失败');
  }

  // ── 盾卫 ──
  if (assets.enemies && assets.enemies.guard) {
    const gltf = assets.enemies.guard;
    const spec = CONFIG.enemies.guard;
    /**
     * 水平方向收到能量盾弧面以内（留 0.1 米余量），竖直方向按高度 3 米缩放。
     * 原始模型宽 1.43 / 高 0.89（宽高比 1.6:1）：等比缩到 3 米高会宽 4.8 米、前钳伸出盾面 0.9 米，
     * 所以水平缩放单独压到 1.78 左右 —— 腿会被拉得更陡，体型读成一台高腿的重型机甲。
     */
    const { template, scale, scaleXZ, modelHeight, bbox } = normalize(gltf.scene, spec.height, {
      maxRadius: spec.shieldRadius - 0.1,
      center: true,
    });
    const mats = {
      Main: materials.flat('enemy.guard.main', { color: ENEMY_COLORS.main, metalness: 0.74, roughness: 0.4 }),
      Main2: materials.flat('enemy.guard.dark', { color: ENEMY_COLORS.dark, metalness: 0.7, roughness: 0.44 }),
      Edge: materials.flat('enemy.guard.trim', { color: ENEMY_COLORS.trim, metalness: 0.78, roughness: 0.34 }),
      Dark: materials.flat('enemy.guard.black', { color: ENEMY_COLORS.black, metalness: 0.62, roughness: 0.5 }),
      Eye: materials.emissive(ENEMY_COLORS.glow, 3.4, {
        color: 0x120500,
        roughness: 0.4,
        metalness: 0,
        envMapIntensity: 0.1,
      }),
    };
    /** 蓄力时眼睛更亮的一档 */
    const eyeHot = materials.emissive(ENEMY_COLORS.glowHot, 8.5, {
      color: 0x1a0800,
      roughness: 0.4,
      metalness: 0,
      envMapIntensity: 0,
    });
    let eyeTris = 0;
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
      const name = o.material && o.material.name;
      if (name === 'Eye') {
        o.userData.enemyEye = true;
        eyeTris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
      }
      if (mats[name]) o.material = mats[name];
    });

    // 背部散热口（弱点提示）：挂在 Body 骨骼上，跟着躯干一起动
    const vent = createGuardVent(materials);
    // 模型空间里的位置（正面 +Z）。.tmp/guard-vent-probe.mjs 量过：机体的椭球躯干中心在
    // (y ≈ 0.54, z ≈ -0.16)、半轴 (y 0.31, z 0.22)，所以后背板在 z ≈ -0.38；
    // 散热口的外壳厚 0.12 米，中心放在 z = -0.395：外半截凸出背板约 0.1 米，内半截埋进去
    const VENT_MODEL = { x: 0, y: 0.52, z: -0.395 };
    const cx = (bbox.min.x + bbox.max.x) / 2;
    const cz = (bbox.min.z + bbox.max.z) / 2;
    const ventPos = new THREE.Vector3(
      scaleXZ * (cx - VENT_MODEL.x),
      (VENT_MODEL.y - bbox.min.y) * scale,
      scaleXZ * (cz - VENT_MODEL.z),
    );
    const ventAttached = attachAtTemplatePosition(template, 'Body', vent.group, ventPos);
    if (!ventAttached) warnings.push('盾卫模型里找不到 Body 骨骼，背部散热口没有挂上');

    const clips = new Map(gltf.animations.map((c) => [c.name, c]));
    const natural = {
      move: measureNaturalSpeed(gltf.scene, clips.get(ENEMY_ANIMATION_MAP.guard.move), ['Foot.L', 'Foot.R'], scaleXZ),
      run: measureNaturalSpeed(gltf.scene, clips.get(ENEMY_ANIMATION_MAP.guard.run), ['Foot.L', 'Foot.R'], scaleXZ),
    };
    protos.guard = {
      kind: 'guard',
      template,
      clips,
      anim: ENEMY_ANIMATION_MAP.guard,
      natural,
      scale,
      scaleXZ,
      modelHeight,
      eyeMaterialName: 'Eye',
      eyeHot,
      flash,
      /** 蓄力时身体发红：实例会克隆一份自己的机身材质来改自发光 */
      tintable: true,
      info: {
        file: 'robot-enemy-large.glb',
        bones: countBones(gltf.scene),
        clips: gltf.animations.map((c) => `${c.name}(${c.duration.toFixed(2)}s)`),
        mapped: mappedReport(ENEMY_ANIMATION_MAP.guard, clips),
        naturalSpeed: natural,
        scale: Number(scale.toFixed(4)),
        scaleXZ: Number(scaleXZ.toFixed(4)),
        modelHeight: Number(modelHeight.toFixed(3)),
        eyeTriangles: eyeTris,
        width: Number(((bbox.max.x - bbox.min.x) * scaleXZ).toFixed(3)),
        depth: Number(((bbox.max.z - bbox.min.z) * scaleXZ).toFixed(3)),
        ventAttached,
      },
    };
  } else {
    warnings.push('盾卫模型 robot-enemy-large.glb 加载失败');
  }

  return { protos, warnings };
}

function countBones(root) {
  let n = 0;
  root.traverse((o) => {
    if (o.isBone) n += 1;
  });
  return n;
}

function mappedReport(map, clips) {
  const out = {};
  for (const [key, name] of Object.entries(map)) out[key] = name && clips.has(name) ? name : null;
  return out;
}
