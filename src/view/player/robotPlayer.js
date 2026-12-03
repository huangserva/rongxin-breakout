/**
 * 表现层：主角「扳手」—— 用 robot.glb（three.js 仓库的 RobotExpressive，CC0）改造而来。
 *
 * 改造内容（都不是原样使用）：
 *   1. 材质全部换掉：原模型的橙 / 灰 / 黑换成深钢蓝系的 PBR 材质（金属度 0.6–0.78，粗糙度 0.38–0.5，
 *      有反光但不镜面）；
 *   2. 眼睛：Head_4 这一个网格里其实有 4 个连通岛 —— 2 只眼睛 + 2 片眼睑。
 *      这里把眼睛那两只球单独拆成一个材质组，改成青色自发光；眼睑保持深色；
 *   3. 关节：肩、肘、膝各加一圈青色自发光环（挂在对应骨骼上，跟着动画走）；
 *   4. 背部：代码拼装的推进背包（拉丝金属 PBR 贴图），底部两个青色发光喷口。
 *
 * 朝向：模型正面朝 +Z，而逻辑层 yaw = 0 表示面向 -Z，所以外面套一层固定旋转 π 的容器。
 * 缩放：模型整体高 4.791 个单位，缩放到 1.8 米（CONFIG.player.height），脚底对齐 y = 0。
 *
 * 只读逻辑层状态，不改任何规则数据。
 */

import * as THREE from 'three';
import { CONFIG } from '../../sim/config.js';
import { lerpAngle } from '../../sim/camera.js';
import { boxGeometry } from '../level/geometry.js';
import { PALETTE } from '../render/zoneTuning.js';
import { FX } from '../fx/fxConfig.js';

/** 相机被墙拉到这么近时，把机体隐藏掉，免得模型糊满画面 */
const HIDE_DISTANCE = 0.85;

/** 冲刺时机体前倾的最大角度（弧度） */
const DASH_LEAN = FX.dodge.lean;

/** 动画交叉淡入淡出时间（秒） */
const FADE_TIME = 0.15;

/**
 * 动画映射表：逻辑状态 → gltf.animations 里的片段名。
 * 后半段现在用不到，先登记好，后面步骤直接取用。
 */
export const ANIMATION_MAP = {
  idle: 'Idle',
  run: 'Running',
  walk: 'Walking',
  // ── 以下留给后续步骤 ──
  death: 'Death',
  jump: 'Jump',
  walkJump: 'WalkJump',
  punch: 'Punch',
  thumbsUp: 'ThumbsUp',
  wave: 'Wave',
  yes: 'Yes',
  no: 'No',
  dance: 'Dance',
  sitting: 'Sitting',
  standing: 'Standing',
};

/**
 * 移动动画的「自然速度」（米 / 秒，模型已缩放到 1.8 米）。
 * 实测方法：取支撑期里脚相对身体的水平速度（模型单位 5.5–6.9 / 3.1–4.0），
 * 乘以缩放系数 1.8 / 4.461 ≈ 0.4035。播放速率 = 实际速度 / 自然速度，脚才不滑。
 */
export const NATURAL_SPEED = {
  Running: 2.47,
  Walking: 1.45,
};

/** 走 / 跑切换的滞回阈值（米 / 秒），避免在临界速度上反复横跳 */
const RUN_ENTER = 2.2;
const RUN_EXIT = 1.7;
/** 低于这个速度算静止 */
const MOVE_EPSILON = 0.35;

/** 眼睛连通岛的顶点数下限：实测眼睛 258 个顶点、眼睑 24 个 */
const EYE_ISLAND_MIN_VERTS = 100;

/** 关节发光环：挂在哪根骨骼上、轴向取哪两根骨骼的连线、半径与管径（模型单位） */
const JOINT_RINGS = [
  { bone: 'ShoulderL', from: 'ShoulderL', to: 'UpperArmL', axis: [1, 0, 0], radius: 0.2, tube: 0.03 },
  { bone: 'ShoulderR', from: 'ShoulderR', to: 'UpperArmR', axis: [-1, 0, 0], radius: 0.2, tube: 0.03 },
  { bone: 'LowerArmL', from: 'LowerArmL', to: 'Palm2L', radius: 0.175, tube: 0.028 },
  { bone: 'LowerArmR', from: 'LowerArmR', to: 'Palm2R', radius: 0.175, tube: 0.028 },
  { bone: 'LowerLegL', from: 'LowerLegL', to: 'FootL', radius: 0.15, tube: 0.03 },
  { bone: 'LowerLegR', from: 'LowerLegR', to: 'FootR', radius: 0.15, tube: 0.03 },
];

/**
 * 把 Head_4 拆成两个材质组：眼睛（青色自发光）与眼睑（深色）。
 * 做法：按位置焊接顶点 → 并查集求连通岛 → 顶点数多的岛判为眼睛 → 重排索引并加 geometry.groups。
 * 顶点的位置与 morph target 都不动，所以动画里的眨眼（morphTargetInfluences 轨道）照常生效。
 *
 * @param {THREE.Mesh} mesh
 * @param {THREE.Material} eyeMaterial
 * @param {THREE.Material} lidMaterial
 * @returns {{eyeTriangles: number, lidTriangles: number, islands: number}}
 */
function splitEyes(mesh, eyeMaterial, lidMaterial) {
  const geometry = mesh.geometry;
  const index = geometry.index;
  const position = geometry.attributes.position;
  const result = { eyeTriangles: 0, lidTriangles: 0, islands: 0 };
  if (!index || !position) return result;

  // 1. 按位置焊接（模型是平直着色，同一个位置的顶点被拆成好几份）
  const weld = new Map();
  const rep = new Int32Array(position.count);
  for (let i = 0; i < position.count; i++) {
    const key = `${Math.round(position.getX(i) * 1e5)}_${Math.round(position.getY(i) * 1e5)}_${Math.round(position.getZ(i) * 1e5)}`;
    let id = weld.get(key);
    if (id === undefined) {
      id = weld.size;
      weld.set(key, id);
    }
    rep[i] = id;
  }

  // 2. 并查集：共用顶点的三角形归为同一岛
  const parent = new Int32Array(weld.size);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const src = index.array;
  for (let t = 0; t < src.length; t += 3) {
    const a = find(rep[src[t]]);
    const b = find(rep[src[t + 1]]);
    const c = find(rep[src[t + 2]]);
    if (a !== b) parent[b] = a;
    if (a !== c) parent[c] = a;
  }

  // 3. 每个岛的顶点数
  const sizes = new Map();
  for (let i = 0; i < position.count; i++) {
    const root = find(rep[i]);
    sizes.set(root, (sizes.get(root) || 0) + 1);
  }
  result.islands = sizes.size;

  // 4. 重排索引：眼睛的三角形在前，眼睑在后
  const eye = [];
  const lid = [];
  for (let t = 0; t < src.length; t += 3) {
    const root = find(rep[src[t]]);
    const target = (sizes.get(root) || 0) >= EYE_ISLAND_MIN_VERTS ? eye : lid;
    target.push(src[t], src[t + 1], src[t + 2]);
  }
  result.eyeTriangles = eye.length / 3;
  result.lidTriangles = lid.length / 3;

  const out = new src.constructor(src.length);
  out.set(eye, 0);
  out.set(lid, eye.length);
  geometry.setIndex(new THREE.BufferAttribute(out, 1));
  geometry.clearGroups();
  geometry.addGroup(0, eye.length, 0);
  geometry.addGroup(eye.length, lid.length, 1);
  mesh.material = [eyeMaterial, lidMaterial];
  return result;
}

/**
 * @param {object} options
 * @param {object} options.gltf GLTFLoader 解析 robot.glb 的结果
 * @param {object} options.materials 材质库
 */
export function createRobotPlayerView({ gltf, materials }) {
  const group = new THREE.Group();
  group.name = 'player';

  const model = gltf.scene;
  model.updateMatrixWorld(true);

  // ── 尺寸与缩放 ──
  // precise = true：按真实顶点算包围盒（不含 morph target 的极值，也不含骨骼外的多余范围）
  const bbox = new THREE.Box3().setFromObject(model, true);
  const modelHeight = bbox.max.y - bbox.min.y;
  const scale = CONFIG.player.height / modelHeight;

  /** 模型空间 → 世界空间：正面转 π（朝 -Z）、缩放到 1.8 米、脚底对齐 y = 0 */
  const rig = new THREE.Group();
  rig.name = 'playerRig';
  rig.rotation.y = Math.PI;
  rig.scale.setScalar(scale);
  rig.position.y = -bbox.min.y * scale;
  /** 冲刺前倾挂在这一层：它不参与缩放，也不带固定朝向 */
  const tilt = new THREE.Group();
  tilt.name = 'playerTilt';
  rig.add(model);
  tilt.add(rig);
  group.add(tilt);

  // ── 骨骼（必须在模型还挂在原始位置时取绑定姿势的模型空间矩阵）──
  // 注意：bone.matrixWorld 此刻是「模型空间」下的绑定矩阵。之后模型会被套进缩放过的容器，
  // 所以不能再调用 getWorldPosition()（它会顺着父节点重算，得到的是缩放后的世界坐标）。
  const bones = new Map();
  model.traverse((o) => {
    if (o.isBone) bones.set(o.name, o);
  });
  /** 绑定姿势下，每根骨骼「模型空间 → 世界空间」的逆矩阵：挂件用它抵消骨骼自身的变换 */
  const bindInverse = new Map();
  /** 绑定姿势下，每根骨骼在模型空间里的位置 */
  const bindPosition = new Map();
  for (const [name, bone] of bones) {
    bindInverse.set(name, bone.matrixWorld.clone().invert());
    bindPosition.set(name, new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld));
  }
  const bonePos = (name) => bindPosition.get(name) || null;

  /**
   * 把一个「按模型空间摆放」的物体挂到骨骼上：
   * 绑定姿势下它的模型空间变换等于它自己的局部变换，之后跟着骨骼一起动。
   */
  function attachToBone(boneName, object) {
    const bone = bones.get(boneName);
    const inverse = bindInverse.get(boneName);
    if (!bone || !inverse) return false;
    const holder = new THREE.Group();
    holder.name = `attach:${boneName}`;
    holder.matrixAutoUpdate = false;
    holder.matrix.copy(inverse);
    holder.matrixWorldNeedsUpdate = true;
    holder.add(object);
    bone.add(holder);
    return true;
  }

  // ── 材质 ──
  const bodyMain = materials.flat('robot.main', { color: 0x22364d, metalness: 0.78, roughness: 0.38 });
  const bodyGrey = materials.flat('robot.grey', { color: 0x44566b, metalness: 0.72, roughness: 0.42 });
  const bodyDark = materials.flat('robot.dark', { color: 0x0f151c, metalness: 0.6, roughness: 0.5 });
  // 眼睛是两只大球：底色压成纯黑、不吃环境反射（envMapIntensity = 0），否则环境光和顶灯高光
  // 会把青色冲成两团白。剩下的亮度全部来自自发光；ACES 色调映射会把高亮的青色往白里拉，
  // 所以强度只给到 1.0 —— 读出来是青色而不是车灯。
  const eyeGlow = materials.emissive(0x18c4d8, 1.0, {
    color: 0x000000,
    roughness: 0.7,
    metalness: 0,
    envMapIntensity: 0,
  });
  const jointGlow = materials.emissive(PALETTE.cyan, 1.9, {
    color: 0x02090b,
    roughness: 0.4,
    envMapIntensity: 0.15,
  });
  const nozzleGlow = materials.emissive(PALETTE.cyan, 3.0, { color: 0x02090b, roughness: 0.3 });
  const packMetal = materials.textured('brushedMetal', { color: 0x5d7086 });
  const packDark = materials.flat('robot.packDark', { color: 0x1b242f, metalness: 0.7, roughness: 0.45 });

  // ── 换材质 ──
  const owned = [];
  const eyeInfo = { eyeTriangles: 0, lidTriangles: 0, islands: 0 };
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    o.frustumCulled = false; // 骨骼动画会改顶点位置，包围球不可靠
    const sourceName = o.material && o.material.name;
    if (o.name === 'Head_4') {
      const info = splitEyes(o, eyeGlow, bodyDark);
      eyeInfo.eyeTriangles = info.eyeTriangles;
      eyeInfo.lidTriangles = info.lidTriangles;
      eyeInfo.islands = info.islands;
      return;
    }
    if (sourceName === 'Main') o.material = bodyMain;
    else if (sourceName === 'Grey') o.material = bodyGrey;
    else o.material = bodyDark;
  });

  // ── 关节发光环 ──
  const ringGeometry = new Map();
  let ringCount = 0;
  for (const spec of JOINT_RINGS) {
    const p = bonePos(spec.from);
    const q = bonePos(spec.to);
    if (!p || !q) continue;
    const axis = spec.axis
      ? new THREE.Vector3(spec.axis[0], spec.axis[1], spec.axis[2]).normalize()
      : q.clone().sub(p).normalize();
    const key = `${spec.radius}:${spec.tube}`;
    let geometry = ringGeometry.get(key);
    if (!geometry) {
      geometry = new THREE.TorusGeometry(spec.radius, spec.tube, 10, 32);
      ringGeometry.set(key, geometry);
      owned.push(geometry);
    }
    const ring = new THREE.Mesh(geometry, jointGlow);
    ring.name = `jointRing:${spec.bone}`;
    ring.position.copy(p);
    // 圆环默认躺在 XY 平面（轴沿 Z），转到肢体方向上
    ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis);
    ring.castShadow = false;
    ring.receiveShadow = false;
    if (attachToBone(spec.bone, ring)) ringCount += 1;
  }

  // ── 推进背包（代码拼装 + 拉丝金属 PBR 贴图）──
  const pack = new THREE.Group();
  pack.name = 'thrusterPack';
  const packParts = [];
  const addBox = (material, b, tile = 1.5) => {
    const g = boxGeometry(b, tile, { skip: [] });
    packParts.push(g);
    const mesh = new THREE.Mesh(g, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    pack.add(mesh);
  };
  // 主体
  addBox(packMetal, { minX: -0.5, maxX: 0.5, minY: 1.42, maxY: 2.58, minZ: -1.14, maxZ: -0.66 });
  // 顶部进气口
  addBox(packDark, { minX: -0.34, maxX: 0.34, minY: 2.58, maxY: 2.72, minZ: -1.06, maxZ: -0.76 });
  // 背面中央脊
  addBox(bodyGrey, { minX: -0.11, maxX: 0.11, minY: 1.5, maxY: 2.5, minZ: -1.2, maxZ: -1.14 });
  // 两侧散热条
  addBox(packDark, { minX: -0.5, maxX: -0.42, minY: 1.7, maxY: 2.3, minZ: -1.18, maxZ: -1.14 });
  addBox(packDark, { minX: 0.42, maxX: 0.5, minY: 1.7, maxY: 2.3, minZ: -1.18, maxZ: -1.14 });
  // 两个喷口：深色外壳 + 青色发光喷口
  const nozzleHousing = new THREE.CylinderGeometry(0.17, 0.14, 0.3, 20, 1, false);
  const nozzleCore = new THREE.CylinderGeometry(0.115, 0.1, 0.08, 20, 1, false);
  packParts.push(nozzleHousing, nozzleCore);
  for (const sx of [-1, 1]) {
    const housing = new THREE.Mesh(nozzleHousing, packDark);
    housing.position.set(sx * 0.27, 1.3, -0.92);
    housing.castShadow = true;
    housing.receiveShadow = true;
    const core = new THREE.Mesh(nozzleCore, nozzleGlow);
    core.position.set(sx * 0.27, 1.13, -0.92);
    pack.add(housing, core);
  }
  attachToBone('Torso_1', pack);

  // ── 动画 ──
  const mixer = new THREE.AnimationMixer(model);
  /** @type {Record<string, THREE.AnimationAction>} */
  const actions = {};
  for (const [key, clipName] of Object.entries(ANIMATION_MAP)) {
    const clip = gltf.animations.find((c) => c.name === clipName);
    if (!clip) continue;
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopRepeat, Infinity);
    actions[key] = action;
  }
  /** 实际拿到的动画片段名（打印 / 调试用） */
  const availableClips = gltf.animations.map((c) => c.name);

  let currentKey = null;
  /** 正在淡出、淡出结束后要停掉的动作 */
  const fadingOut = [];

  /**
   * 切到某个动作。
   * @param {string} key ANIMATION_MAP 里的键
   * @param {object} [opts]
   * @param {boolean} [opts.once] 只播一遍并停在最后一帧（死亡动画）
   * @param {boolean} [opts.restart] 已经在播这个动作时也从头重播
   */
  function play(key, opts = {}) {
    if (key === currentKey && !opts.restart) return;
    const next = actions[key];
    if (!next) return;
    const prev = currentKey ? actions[currentKey] : null;
    next.reset();
    next.setEffectiveWeight(1);
    if (opts.once) {
      next.setLoop(THREE.LoopOnce, 1);
      next.clampWhenFinished = true;
    } else {
      next.setLoop(THREE.LoopRepeat, Infinity);
      next.clampWhenFinished = false;
    }
    next.play();
    if (prev && prev !== next) {
      prev.crossFadeTo(next, FADE_TIME, false);
      fadingOut.push(prev);
    }
    currentKey = key;
  }

  let moveMode = 'walk';
  play('idle');

  // ── 脚步声：脚骨骼高度从下降转为上升的那一刻就是落脚 ──
  /** 外部（音频层）挂上来的回调：落脚时调用，参数是 'L' / 'R' */
  let onFootstep = null;
  const footY = { L: null, R: null };
  const footDy = { L: 0, R: 0 };

  const _leanAxis = new THREE.Vector3();
  const _leanQuat = new THREE.Quaternion();
  const _groupQuat = new THREE.Quaternion();

  // ── 受击抖动（模型没有受击动画，用代码补：机体朝后仰一下再回正）──
  const FLINCH_TIME = FX.player.hurt.flinchTime;
  const FLINCH_ANGLE = FX.player.hurt.flinch;
  const _flinchEuler = new THREE.Euler();
  const _flinchQuat = new THREE.Quaternion();
  let flinchLeft = 0;
  let flinchSide = 1;

  return {
    group,
    rig,
    tilt,
    model,
    /** 骨骼表（名字 → THREE.Bone）：持枪视图用它做手臂 IK */
    bones,
    /** 调试 / 报告用的信息 */
    info: {
      scale,
      modelHeight,
      clips: availableClips,
      mapped: Object.fromEntries(Object.entries(ANIMATION_MAP).map(([k, v]) => [k, actions[k] ? v : null])),
      eyeInfo,
      ringCount,
      hasPack: true,
    },
    naturalSpeed: NATURAL_SPEED,

    /** 设置落脚回调（音频层用） */
    setFootstepHandler(fn) {
      onFootstep = fn;
    },

    /**
     * 主角受伤：播一段代码补的受击抖动（后仰 + 轻微侧倾）。
     * @param {number} amount 这次扣了多少（伤害越大抖得越狠）
     */
    onHurt(amount = 10) {
      const k = Math.min(1.6, Math.max(0.6, amount / 20));
      flinchLeft = FLINCH_TIME * k;
      flinchSide = -flinchSide;
    },

    /** 立刻复位受击抖动（重开时用） */
    resetHurt() {
      flinchLeft = 0;
    },

    /**
     * @param {object} state 逻辑层状态快照
     * @param {number} alpha 两个逻辑步之间的插值系数
     * @param {number} dt 本帧经过的时间（秒）
     */
    update(state, alpha, dt) {
      const p = state.player;
      group.position.set(
        p.prevX + (p.x - p.prevX) * alpha,
        0,
        p.prevZ + (p.z - p.prevZ) * alpha,
      );
      // 躯干朝向始终跟随瞄准方向（后退、横移也是身体朝着准星）
      group.rotation.y = lerpAngle(p.prevYaw, p.yaw, alpha);

      // ── 动画选择 ──
      const speed = p.speed;
      const dodge = state.dodge;
      if (p.dead) {
        // 机体损毁：播一遍 Death 动画并停在最后一帧（倒下）
        play('death', { once: true });
        const action = actions.death;
        if (action) action.timeScale = 1.1;
      } else if (state.presentation === 'victory') {
        play('thumbsUp', { once: true }); // [ui-audio]
      } else if (dodge && dodge.active) {
        // 冲刺：腿按跑步动画快速倒腾，速度由冲刺自己接管
        play('run');
        const action = actions.run;
        if (action) action.timeScale = 2.4;
      } else if (speed > MOVE_EPSILON) {
        if (moveMode === 'run') {
          if (speed < RUN_EXIT) moveMode = 'walk';
        } else if (speed > RUN_ENTER) {
          moveMode = 'run';
        }
        play(moveMode);
        const clipName = ANIMATION_MAP[moveMode];
        const natural = NATURAL_SPEED[clipName] || 1;
        // 播放速率按实际速度换算，脚才不滑步
        const action = actions[moveMode];
        if (action) action.timeScale = Math.min(3.2, Math.max(0.5, speed / natural));
      } else {
        play('idle');
      }

      // 淡出结束的动作停掉，别一直占着权重
      for (let i = fadingOut.length - 1; i >= 0; i--) {
        const action = fadingOut[i];
        if (action.getEffectiveWeight() < 0.001) {
          action.stop();
          fadingOut.splice(i, 1);
        }
      }

      mixer.update(dt);

      // ── 冲刺前倾：机体朝冲刺方向压下去，起步快、回正也快 ──
      let lean = 0;
      if (dodge && dodge.active) {
        const t = 1 - dodge.timeLeft / CONFIG.dodge.duration;
        const up = Math.min(1, t / 0.2);
        const down = Math.min(1, Math.max(0, (1 - t) / 0.25));
        lean = up * up * (3 - 2 * up) * down * down * (3 - 2 * down);
        // 绕「上 × 冲刺方向」转，上半身就朝冲刺方向倒
        _leanAxis.set(dodge.dirZ, 0, -dodge.dirX).normalize();
        _leanQuat.setFromAxisAngle(_leanAxis, DASH_LEAN * lean);
        // 换到 group 的局部空间（group 自己绕 Y 转了 yaw）
        _groupQuat.setFromAxisAngle(_leanAxis.set(0, 1, 0), group.rotation.y).invert();
        tilt.quaternion.copy(_groupQuat).multiply(_leanQuat).multiply(_groupQuat.invert());
        tilt.position.y = -0.1 * lean;
      } else if (tilt.quaternion.w !== 1 || tilt.position.y !== 0) {
        tilt.quaternion.identity();
        tilt.position.y = 0;
      }

      // ── 受击抖动：叠在前倾之上，机体朝后仰一下再回正 ──
      if (flinchLeft > 0) {
        flinchLeft = Math.max(0, flinchLeft - dt);
        const k = flinchLeft / FLINCH_TIME;
        const amp = FLINCH_ANGLE * k * k;
        _flinchEuler.set(-amp, 0, amp * 0.45 * flinchSide);
        tilt.quaternion.multiply(_flinchQuat.setFromEuler(_flinchEuler));
      }

      group.visible = state.camera.distance > HIDE_DISTANCE;
      group.updateMatrixWorld(true);

      // ── 脚步：脚骨骼的世界高度出现局部最小值 = 落脚 ──
      if (onFootstep && (speed > 0.8 || (dodge && dodge.active))) {
        for (const side of ['L', 'R']) {
          const bone = bones.get(`Foot${side}`);
          if (!bone) continue;
          const y = bone.matrixWorld.elements[13];
          const prev = footY[side];
          if (prev !== null) {
            const dy = y - prev;
            if (footDy[side] < -0.004 && dy > 0.002) onFootstep(side);
            footDy[side] = dy;
          }
          footY[side] = y;
        }
      } else {
        footY.L = null;
        footY.R = null;
      }
    },

    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(model);
      for (const g of packParts) g.dispose();
      for (const g of ringGeometry.values()) g.dispose();
      for (const clip of gltf.animations) {
        // 片段本身由 GLTFLoader 持有，这里只解除缓存
        mixer.uncacheClip(clip);
      }
    },
  };
}
