/**
 * 持枪视图：步枪模型 + 上半身瞄准 + 右臂 IK + 后坐 / 换弹动作。
 *
 * 枪不是「挂在骨骼下面跟着动画晃」的那种做法。越肩视角下玩家要的是
 * 「枪口稳稳指着准星」，所以这里反过来做：
 *   1. 先按逻辑层的有效瞄准角（含后坐）算出枪口该在哪 —— 正好落在逻辑枪口上；
 *   2. 枪的世界矩阵每帧直接写死（holder.matrixAutoUpdate = false）；
 *   3. 躯干骨骼绕主角右轴附加一个俯仰旋转（动画照跑，上半身跟着抬头低头）；
 *   4. 右臂用两段解析 IK 把手腕送到握把上，手掌再对齐枪的方向。
 * 这样下半身保持移动动画、上半身朝向瞄准方向，枪口与准星、弹道永远一致。
 *
 * 只读逻辑层状态；动作参数都在下面的 GUN_VIEW 里。
 */

import * as THREE from 'three';
import { CONFIG } from '../../sim/config.js';
import { lerpAngle } from '../../sim/camera.js';
import { extractModel } from '../assets/extract.js';
import { PALETTE } from '../render/zoneTuning.js';

/** 表现层可调的持枪参数（不影响任何规则） */
export const GUN_VIEW = Object.freeze({
  /** 模型缩放：原始模型长 0.862 个单位 → 0.733 米 */
  scale: 0.85,
  /** 枪身材质：调色板贴图乘上这个颜色压成深色金属（不能太暗，否则和深色地面分不开） */
  bodyColor: 0xbcc8d6,
  bodyMetalness: 0.75,
  bodyRoughness: 0.38,
  /** 青色自发光条强度（高于泛光阈值 0.9） */
  stripIntensity: 4.0,
  /** 每发的后坐：枪身后退（米）与枪口上抬（弧度），连射时累加有上限 */
  kickBack: 0.032,
  kickBackMax: 0.07,
  kickPitch: 0.05,
  kickPitchMax: 0.11,
  /** 后坐衰减时间常数（秒） */
  kickDecay: 0.055,
  /** 换弹：收枪时枪口下压（弧度）与握把下沉（米） */
  reloadPitch: 0.95,
  reloadDrop: 0.11,
  reloadBack: 0.05,
  /** 冲刺时枪口下压与下沉 */
  dashPitch: 0.5,
  dashDrop: 0.08,
  /** 躯干附加俯仰的比例：1 = 完全跟随瞄准俯仰 */
  torsoPitchFactor: 0.85,
  /** 右肘朝向：向右下 */
  poleRight: 0.55,
  poleDown: 0.85,
  /** 左肘朝向：向左下（左手托着护木） */
  leftPoleRight: -0.6,
  leftPoleDown: 0.8,
  /** 手掌手指方向相对枪口方向的下压角（弧度） */
  handPitch: 0.35,
  /** 左手托护木时手指方向的右偏角（弧度） */
  leftHandYaw: 0.5,
});

/** 模型空间里的挂点（缩放之前；枪口朝 -Z） */
const MUZZLE_LOCAL = new THREE.Vector3(0, 0.032, -0.431);
const EJECT_LOCAL = new THREE.Vector3(0.078, 0.055, 0.03);
const GRIP_LOCAL = new THREE.Vector3(0, -0.07, 0.25);
/** 手腕相对握把的偏移（模型空间）：手腕在握把后上方一点 */
const WRIST_LOCAL = new THREE.Vector3(0.0, -0.035, 0.315);
/** 左手托住护木的位置（模型空间）：枪身中前部偏左下 */
const SUPPORT_LOCAL = new THREE.Vector3(-0.035, -0.06, -0.04);
/** 左手腕相对护木托点的偏移（模型空间） */
const LEFT_WRIST_LOCAL = new THREE.Vector3(-0.075, -0.05, 0.02);

const UP = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);

const _fwd = new THREE.Vector3();
const _z = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _qBase = new THREE.Quaternion();
const _qLocal = new THREE.Quaternion();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _s = new THREE.Vector3();
const _t = new THREE.Vector3();
const _e = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _poleIn = new THREE.Vector3();
const _qw = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const _qd = new THREE.Quaternion();
const _scale = new THREE.Vector3();
/** 下面这四个是跨函数存活的量，不能和临时量混用 */
const _grip = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _wrist = new THREE.Vector3();
const _leftWrist = new THREE.Vector3();
/** 上一帧给躯干叠加的世界空间增量（下一帧先撤销，动画没有这根骨骼的轨道时不会累积） */
const _torsoDelta = new THREE.Quaternion();

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * 给骨骼叠加一个「世界空间」的旋转：新的世界朝向 = delta × 原来的世界朝向。
 * 骨骼自己的轴向不用管 —— delta 是从「当前子骨骼方向」转到「目标方向」算出来的。
 */
function rotateBoneWorld(bone, delta) {
  bone.getWorldQuaternion(_qw);
  _qw.premultiply(delta);
  bone.parent.getWorldQuaternion(_qp).invert();
  bone.quaternion.copy(_qp).multiply(_qw);
  bone.updateMatrixWorld(true);
}

function worldPos(bone, out) {
  return out.setFromMatrixPosition(bone.matrixWorld);
}

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {object|null} options.gltf 步枪模型（loadAssets 返回的 weapons.rifle）
 * @param {object} options.materials 材质库
 * @param {object} options.playerView 主角视图（要暴露 bones / group / info.scale）
 */
export function createWeaponView({ scene, gltf, materials, playerView }) {
  const holder = new THREE.Group();
  holder.name = 'weaponHolder';
  holder.matrixAutoUpdate = false;
  scene.add(holder);

  const gun = new THREE.Group();
  gun.name = 'rifle';
  holder.add(gun);

  const owned = [];
  let modelLoaded = false;
  let modelLength = 0;

  const model = extractModel(gltf);
  if (model) {
    modelLoaded = true;
    modelLength = (model.bbox.max.z - model.bbox.min.z) * GUN_VIEW.scale;
    for (const part of model.parts) {
      // 任务授权的例外：枪械改成深色金属（调色板贴图保留，只压暗 + 提金属度）
      const material = materials.adopt(part.source, {
        color: GUN_VIEW.bodyColor,
        metalness: GUN_VIEW.bodyMetalness,
        roughness: GUN_VIEW.bodyRoughness,
      });
      const mesh = new THREE.Mesh(part.geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      gun.add(mesh);
    }
  } else {
    // 模型没加载出来：退回一根代码几何体的枪，保证还能玩；报告里会写明这不是下载模型
    const geometry = new THREE.BoxGeometry(0.07, 0.12, 0.86);
    geometry.translate(0, 0.03, 0);
    owned.push(geometry);
    const mesh = new THREE.Mesh(
      geometry,
      materials.flat('weapon.fallback', { color: 0x232c38, metalness: 0.8, roughness: 0.4 }),
    );
    mesh.castShadow = true;
    gun.add(mesh);
    modelLength = 0.86 * GUN_VIEW.scale;
  }

  // ── 青色自发光条：贴在枪身两侧的细长盒体（代码生成）──
  const stripMaterial = materials.emissive(PALETTE.cyan, GUN_VIEW.stripIntensity, {
    color: 0x02090b,
    roughness: 0.35,
    metalness: 0,
    envMapIntensity: 0.1,
  });
  const stripSpecs = [
    // [中心 x, 中心 y, 中心 z, 尺寸 x, 尺寸 y, 尺寸 z]
    // 枪身两侧的长条
    [0.0815, 0.05, 0.05, 0.006, 0.014, 0.4],
    [-0.0815, 0.05, 0.05, 0.006, 0.014, 0.4],
    // 顶部（照门到准星）：从后方看过去是最显眼的一条
    [0, 0.152, -0.08, 0.014, 0.008, 0.3],
    // 枪托尾端横条：越肩视角下枪几乎正对相机，尾端是唯一能看清的面
    [0, 0.085, 0.418, 0.085, 0.014, 0.008],
  ];
  for (const [cx, cy, cz, sx, sy, sz] of stripSpecs) {
    const geometry = new THREE.BoxGeometry(sx, sy, sz);
    geometry.translate(cx, cy, cz);
    owned.push(geometry);
    const mesh = new THREE.Mesh(geometry, stripMaterial);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    gun.add(mesh);
  }

  // ── 骨骼 ──
  const bones = (playerView && playerView.bones) || new Map();
  const torso = bones.get('Torso_1') || bones.get('Torso') || null;
  const upperArm = bones.get('UpperArmR') || null;
  const lowerArm = bones.get('LowerArmR') || null;
  const hand = bones.get('Palm2R') || null;
  const finger = bones.get('Middle1R') || null;
  const ikReady = !!(upperArm && lowerArm && hand);
  const leftUpper = bones.get('UpperArmL') || null;
  const leftLower = bones.get('LowerArmL') || null;
  const leftHand = bones.get('Palm2L') || null;
  const leftFinger = bones.get('Middle1L') || null;
  const leftReady = !!(leftUpper && leftLower && leftHand);

  /** 臂长（世界单位），第一次更新时量出来 */
  let lenUpper = 0;
  let lenLower = 0;
  let lenLeftUpper = 0;
  let lenLeftLower = 0;
  let measured = false;
  /** 躯干是否被本模块改过（有的话下一帧要先撤销增量） */
  let torsoDirty = false;

  /** 报告用：模型是否加载成功、枪长、IK 是否生效 */
  const info = {
    modelLoaded,
    modelLength,
    scale: GUN_VIEW.scale,
    ik: ikReady,
    leftArmIk: leftReady,
    torsoBone: torso ? torso.name : null,
    armBones: ikReady ? [upperArm.name, lowerArm.name, hand.name] : [],
    leftArmBones: leftReady ? [leftUpper.name, leftLower.name, leftHand.name] : [],
    upperArmLength: 0,
    lowerArmLength: 0,
  };

  // ── 状态 ──
  let kickBack = 0;
  let kickPitch = 0;
  let dashBlend = 0;

  /** 给特效层用的挂点（每帧更新） */
  const anchors = {
    muzzle: new THREE.Vector3(),
    eject: new THREE.Vector3(),
    forward: new THREE.Vector3(0, 0, -1),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
    muzzleValid: false,
    ejectValid: false,
  };

  /** 两段解析 IK：把 hand 骨骼送到 target，肘部朝 pole 方向弯 */
  function solveArm(upper, lower, handBone, lenA, lenB, target, poleIn) {
    worldPos(upper, _s);
    _v.subVectors(target, _s);
    let d = _v.length();
    const maxReach = (lenA + lenB) * 0.995;
    const minReach = Math.abs(lenA - lenB) + 0.02;
    if (d > maxReach) d = maxReach;
    if (d < minReach) d = minReach;
    _v.normalize();

    // 余弦定理求肩角
    const cosA = (lenA * lenA + d * d - lenB * lenB) / (2 * lenA * d);
    const a = Math.acos(Math.min(1, Math.max(-1, cosA)));
    // 肘部所在平面：pole 去掉沿肩→腕方向的分量
    _pole.copy(poleIn).addScaledVector(_v, -poleIn.dot(_v));
    if (_pole.lengthSq() < 1e-6) _pole.set(0, -1, 0);
    _pole.normalize();
    _e.copy(_s).addScaledVector(_v, lenA * Math.cos(a)).addScaledVector(_pole, lenA * Math.sin(a));
    _t.copy(_s).addScaledVector(_v, d);

    // 上臂：当前肘方向 → 目标肘方向
    worldPos(lower, _v2);
    _v2.sub(_s).normalize();
    _v3.subVectors(_e, _s).normalize();
    _qd.setFromUnitVectors(_v2, _v3);
    rotateBoneWorld(upper, _qd);

    // 前臂：当前腕方向 → 目标腕方向
    worldPos(lower, _v2);
    worldPos(handBone, _v3);
    _v3.sub(_v2).normalize();
    _v2.subVectors(_t, _e).normalize();
    _qd.setFromUnitVectors(_v3, _v2);
    rotateBoneWorld(lower, _qd);
  }

  /**
   * 给躯干叠加「绕枪右轴的俯仰」。动画里没有 Torso_1 的旋转轨道时这个增量会一直留在骨骼上，
   * 所以每帧先撤销上一帧的增量、再施加新的，等价于「在动画姿势上叠加一次」。
   */
  function applyTorsoPitch(angle) {
    if (!torso) return;
    if (torsoDirty) {
      _qd.copy(_torsoDelta).invert();
      rotateBoneWorld(torso, _qd);
    }
    _qd.setFromAxisAngle(_x, angle);
    rotateBoneWorld(torso, _qd);
    _torsoDelta.copy(_qd);
    torsoDirty = true;
  }

  return {
    holder,
    anchors,
    /** 报告用：模型是否加载成功、枪长、IK 是否生效 */
    info,

    /** 开火一发：枪身后退 + 枪口上抬（连射累加有上限） */
    onFire() {
      kickBack = Math.min(GUN_VIEW.kickBackMax, kickBack + GUN_VIEW.kickBack);
      kickPitch = Math.min(GUN_VIEW.kickPitchMax, kickPitch + GUN_VIEW.kickPitch);
    },

    /**
     * @param {object} state 逻辑层状态快照
     * @param {number} alpha 插值系数
     * @param {number} dt
     */
    update(state, alpha, dt) {
      const p = state.player;
      const w = state.weapon;
      const visible = playerView.group.visible;
      holder.visible = visible;

      // ── 后坐衰减 ──
      if (dt > 0) {
        const k = Math.exp(-dt / GUN_VIEW.kickDecay);
        kickBack *= k;
        kickPitch *= k;
        if (kickBack < 1e-4) kickBack = 0;
        if (kickPitch < 1e-4) kickPitch = 0;
      }

      // ── 换弹：收枪 → 保持 → 举枪 ──
      let reload = 0;
      if (w.reloading) {
        const t = 1 - w.reloadLeft / CONFIG.weapon.reloadTime;
        reload = smoothstep(0, 0.18, t) * (1 - smoothstep(0.72, 1, t));
      }

      // ── 冲刺：枪口压低（平滑过渡）──
      const dashTarget = state.dodge.active ? 1 : 0;
      dashBlend += (dashTarget - dashBlend) * Math.min(1, dt * 14);
      if (Math.abs(dashTarget - dashBlend) < 0.002) dashBlend = dashTarget;

      // ── 有效瞄准角（含后坐）──
      const yaw = lerpAngle(p.prevYaw, p.yaw, alpha) + p.recoilYaw;
      const pitch = p.prevPitch + (p.pitch - p.prevPitch) * alpha + p.recoilPitch;
      const cp = Math.cos(pitch);
      _fwd.set(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);

      // 枪的基：枪口朝 -Z，所以 z = -前
      _z.copy(_fwd).negate();
      _x.crossVectors(UP, _z).normalize();
      _y.crossVectors(_z, _x);
      _m.makeBasis(_x, _y, _z);
      _qBase.setFromRotationMatrix(_m);

      // ── 逻辑枪口（世界）──
      const mz = CONFIG.weapon.muzzle;
      const rx = Math.cos(yaw);
      const rz = -Math.sin(yaw);
      const px = p.prevX + (p.x - p.prevX) * alpha;
      const pz = p.prevZ + (p.z - p.prevZ) * alpha;
      _v.set(
        px + rx * mz.right + _fwd.x * mz.forward,
        mz.up + _fwd.y * mz.forward,
        pz + rz * mz.right + _fwd.z * mz.forward,
      );

      // ── 握把位置：逻辑枪口往回退「枪口→握把」的偏移 ──
      const sc = GUN_VIEW.scale;
      _v2.subVectors(GRIP_LOCAL, MUZZLE_LOCAL).multiplyScalar(sc).applyQuaternion(_qBase);
      _grip.copy(_v).add(_v2);
      // 换弹 / 冲刺时握把下沉、后退
      const drop = GUN_VIEW.reloadDrop * reload + GUN_VIEW.dashDrop * dashBlend;
      const back = GUN_VIEW.reloadBack * reload + kickBack;
      _grip.addScaledVector(UP, -drop);
      _grip.addScaledVector(_fwd, -back);

      // 局部偏转：绕枪自身的 X 轴（后坐上抬 / 换弹下压 / 冲刺下压）
      const angleX = kickPitch - GUN_VIEW.reloadPitch * reload - GUN_VIEW.dashPitch * dashBlend;
      _qLocal.setFromAxisAngle(X_AXIS, angleX);
      _q.copy(_qBase).multiply(_qLocal);

      // 枪原点 = 握把 - R × 握把局部坐标
      _v2.copy(GRIP_LOCAL).multiplyScalar(sc).applyQuaternion(_q);
      _origin.copy(_grip).sub(_v2);

      // ── 手臂 IK（先量臂长）──
      if (ikReady && visible && !measured) {
        worldPos(upperArm, _s);
        worldPos(lowerArm, _t);
        lenUpper = _s.distanceTo(_t);
        worldPos(hand, _t);
        lenLower = _t.distanceTo(worldPos(lowerArm, _e));
        if (leftReady) {
          worldPos(leftUpper, _s);
          worldPos(leftLower, _t);
          lenLeftUpper = _s.distanceTo(_t);
          worldPos(leftHand, _t);
          lenLeftLower = _t.distanceTo(worldPos(leftLower, _e));
        }
        measured = true;
        info.upperArmLength = lenUpper;
        info.lowerArmLength = lenLower;
      }

      // ── 躯干俯仰：上半身跟着抬头低头（动画照跑，只叠加）──
      if (torso && visible) {
        applyTorsoPitch(pitch * GUN_VIEW.torsoPitchFactor);
      }

      if (ikReady && visible) {
        // 手腕目标
        _wrist.copy(WRIST_LOCAL).multiplyScalar(sc).applyQuaternion(_q).add(_origin);
        // 够不着就把枪往肩膀方向拉一点，手始终贴着握把
        worldPos(upperArm, _s);
        const reach = (lenUpper + lenLower) * 0.985;
        const dist = _wrist.distanceTo(_s);
        if (dist > reach) {
          const pull = dist - reach;
          _v2.subVectors(_s, _wrist).normalize();
          _origin.addScaledVector(_v2, pull);
          _wrist.addScaledVector(_v2, pull);
        }
        // 肘部朝右下
        _poleIn.set(_x.x * GUN_VIEW.poleRight, -GUN_VIEW.poleDown, _x.z * GUN_VIEW.poleRight).normalize();
        solveArm(upperArm, lowerArm, hand, lenUpper, lenLower, _wrist, _poleIn);

        // 手掌：手指方向对齐枪口方向（略下压，像握着握把）
        if (finger) {
          worldPos(hand, _s);
          worldPos(finger, _e);
          _v2.subVectors(_e, _s).normalize();
          _v3.set(0, 0, -1).applyQuaternion(_q);
          _v3.addScaledVector(UP, -GUN_VIEW.handPitch).normalize();
          _qd.setFromUnitVectors(_v2, _v3);
          rotateBoneWorld(hand, _qd);
        }
      }

      // ── 左臂 IK：左手托住护木（双手持枪）──
      if (leftReady && visible && measured) {
        _leftWrist.copy(LEFT_WRIST_LOCAL).multiplyScalar(sc).applyQuaternion(_q).add(_origin);
        _poleIn.set(_x.x * GUN_VIEW.leftPoleRight, -GUN_VIEW.leftPoleDown, _x.z * GUN_VIEW.leftPoleRight).normalize();
        solveArm(leftUpper, leftLower, leftHand, lenLeftUpper, lenLeftLower, _leftWrist, _poleIn);

        if (leftFinger) {
          worldPos(leftHand, _s);
          worldPos(leftFinger, _e);
          _v2.subVectors(_e, _s).normalize();
          // 手指顺着枪身朝前，并向右扣向护木
          _v3.set(0, 0, -1).applyQuaternion(_q);
          _v3.addScaledVector(_x, GUN_VIEW.leftHandYaw);
          _v3.addScaledVector(UP, 0.25).normalize();
          _qd.setFromUnitVectors(_v2, _v3);
          rotateBoneWorld(leftHand, _qd);
        }
      }

      // ── 写枪的世界矩阵 ──
      _scale.set(sc, sc, sc);
      holder.matrix.compose(_origin, _q, _scale);
      holder.matrixWorldNeedsUpdate = true;

      // ── 挂点 ──
      anchors.muzzle.copy(MUZZLE_LOCAL).multiplyScalar(sc).applyQuaternion(_q).add(_origin);
      anchors.eject.copy(EJECT_LOCAL).multiplyScalar(sc).applyQuaternion(_q).add(_origin);
      anchors.forward.set(0, 0, -1).applyQuaternion(_q);
      anchors.right.set(1, 0, 0).applyQuaternion(_q);
      anchors.up.set(0, 1, 0).applyQuaternion(_q);
      anchors.muzzleValid = visible;
      anchors.ejectValid = visible;
    },

    dispose() {
      scene.remove(holder);
      for (const g of owned) g.dispose();
    },
  };
}
