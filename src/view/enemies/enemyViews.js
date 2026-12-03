/**
 * 敌人视图：对象池 + 骨骼动画 + 头顶血条 + 出生 / 受击 / 死亡演出。
 *
 * 只读逻辑层状态，不改任何规则数据。逻辑层每个敌人推出来的事件（出生 / 前摇 / 出手 / 预警 /
 * 开火 / 闪烁 / 受伤 / 死亡）驱动这里的演出；模型自带的动画片段按 ENEMY_ANIMATION_MAP 映射，
 * 模型没有的动作由代码补：
 *
 *   工蜂  移动 Run（慢速时 Walk）· 攻击 Attack · 死亡 Death     ← 模型自带
 *         出生（从光圈里升起）· 受击（抖动 + 闪白）· 前摇后缩 / 前扑（躯干俯仰）← 代码补
 *   炮手  移动 Walk · 攻击 Shoot_Big · 受击 HitRecieve_1/2 · 死亡 Death ← 模型自带
 *         出生 · 预警时的后坐预备与开火后坐 · 闪白                         ← 代码补
 *   滚雷  无骨骼无动画：滚动（按实际位移转）、闪烁（两档共享材质切换）        ← 全部代码补
 *   盾卫  逼近 Walk · 蓄力 Attack 前 0.2 秒（后缩）慢放 · 冲撞 Run · 眩晕 Jump 前 0.13 秒（下蹲）定格
 *         · 死亡 Death                                                ← 模型自带
 *         出生 · 受击（抖动 + 闪白）· 蓄力发红 · 冲撞前倾 · 能量盾与冲撞预警带  ← 代码补
 *
 * 同种敌人用 SkeletonUtils.clone 复制（共享几何体与材质），实例走对象池，循环里不新建任何东西。
 * 盾卫是例外：机身材质每个实例克隆一份（蓄力时要单独发红），再加一面能量盾和一条预警带。
 */

import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { CONFIG } from '../../sim/config.js';
import { EVENT } from '../../sim/events.js';
import { ENEMY_COLORS } from './enemyModels.js';
import { createGuardShield, createChargeStrip, WINDUP_RED } from './guardFx.js';

const E = CONFIG.enemy;
const G = CONFIG.enemies.guard;
/** 动画交叉淡入淡出（秒） */
const FADE = 0.12;
/** 离相机超过这个距离，动画更新频率减半（每两帧更新一次，dt 翻倍） */
const LOD_DISTANCE = 35;
/** 攻击动画至少播这么久才允许切回移动（工蜂的撕咬只有 0.12 秒，不留的话动作会被切掉） */
const ATTACK_HOLD = { drone: 0.36, gunner: 0.34, roller: 0, guard: 0 };
/** Attack 片段里「身体后缩到最低点」的时刻（秒）：蓄力时慢慢播到这里 */
const GUARD_WINDUP_POSE = 0.2;
/** Jump 片段里「下蹲到最低点」的时刻（秒）：眩晕时定格在这里 */
const GUARD_STUN_POSE = 0.13;
/**
 * 预热数量：按同屏上限与各波次里同时出现的最大数量给。
 * 盾卫同时最多 2 只（B 区第 3 波），所以只备 2 个。
 */
const PREWARM = {
  drone: Math.ceil(CONFIG.director.maxAlive * 0.55) + 1,
  gunner: Math.ceil(CONFIG.director.maxAlive * 0.2) + 1,
  roller: Math.ceil(CONFIG.director.maxAlive * 0.3) + 1,
  guard: 2,
};

const _axis = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _v = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * 头顶血条：全部敌人的血条合成一个实例化网格（1 次绘制调用），在顶点着色器里朝向相机。
 */
function createHealthBars(capacity) {
  const base = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = base.index;
  geometry.setAttribute('position', base.attributes.position);
  geometry.setAttribute('uv', base.attributes.uv);
  const aCenter = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  const aSize = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
  const aFill = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
  for (const a of [aCenter, aSize, aFill]) a.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aCenter', aCenter);
  geometry.setAttribute('aSize', aSize);
  geometry.setAttribute('aFill', aFill);
  geometry.instanceCount = 0;

  const material = new THREE.ShaderMaterial({
    name: 'enemyHealthBar',
    uniforms: {
      uFillColor: { value: new THREE.Color(0.95, 0.24, 0.07) },
      uBackColor: { value: new THREE.Color(0.03, 0.03, 0.04) },
      uEdgeColor: { value: new THREE.Color(0.0, 0.0, 0.0) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aCenter;
      attribute vec2 aSize;
      attribute vec2 aFill;
      varying vec2 vUv;
      varying vec2 vFill;
      void main() {
        vUv = uv;
        vFill = aFill;
        // 相机的右 / 上向量（视图矩阵的前两行）—— 血条永远正对镜头
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 world = aCenter + right * (position.x * aSize.x) + up * (position.y * aSize.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uFillColor;
      uniform vec3 uBackColor;
      uniform vec3 uEdgeColor;
      varying vec2 vUv;
      varying vec2 vFill;
      void main() {
        vec3 col = vUv.x < vFill.x ? uFillColor : uBackColor;
        // 四周一圈黑边，亮背景上也读得出来
        float edge = max(max(step(vUv.x, 0.03), step(0.97, vUv.x)), max(step(vUv.y, 0.16), step(0.84, vUv.y)));
        col = mix(col, uEdgeColor, edge);
        gl_FragColor = vec4(col, vFill.y);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'enemyHealthBars';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 30;
  mesh.visible = false;

  let count = 0;
  return {
    mesh,
    capacity,
    begin() {
      count = 0;
    },
    /** 写一条血条；写满容量后直接忽略 */
    push(x, y, z, width, height, fill, alpha) {
      if (count >= capacity) return;
      const c = aCenter.array;
      c[count * 3] = x;
      c[count * 3 + 1] = y;
      c[count * 3 + 2] = z;
      const s = aSize.array;
      s[count * 2] = width;
      s[count * 2 + 1] = height;
      const f = aFill.array;
      f[count * 2] = fill;
      f[count * 2 + 1] = alpha;
      count += 1;
    },
    end() {
      geometry.instanceCount = count;
      mesh.visible = count > 0;
      if (count > 0) {
        for (const [attr, size] of [[aCenter, 3], [aSize, 2], [aFill, 2]]) {
          if (typeof attr.clearUpdateRanges === 'function') {
            attr.clearUpdateRanges();
            attr.addUpdateRange(0, count * size);
          }
          attr.needsUpdate = true;
        }
      }
    },
    get count() {
      return count;
    },
    dispose() {
      geometry.dispose();
      base.dispose();
      material.dispose();
    },
  };
}

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {Record<string, object>} options.protos prepareEnemyModels 的结果
 * @param {number} [options.maxBars] 血条容量
 */
// [mobile-prep] 纯画面录制可关闭世界空间血条。
export function createEnemyViews({ scene, protos, maxBars = 24, showHealthBars = true }) {
  const bars = createHealthBars(maxBars);
  scene.add(bars.mesh);

  /** @type {Map<string, object>} 正在用的实例（实体 id → 实例） */
  const active = new Map();
  /** @type {Record<string, object[]>} 空闲实例池 */
  const pools = { drone: [], gunner: [], roller: [], guard: [] };
  const root = new THREE.Group();
  root.name = 'enemies';
  scene.add(root);
  /** 本帧出现过的实体 id，用来回收已经消失的实例 */
  const seen = new Set();
  const stats = { created: 0, reused: 0, released: 0 };

  /**
   * 预热对象池：加载阶段就按同屏上限把四种敌人的实例各建够。
   *
   * 克隆一个带骨骼的模型要新建骨架、骨骼贴图和动画混合器；放到刷怪那一刻做，
   * 那一帧会掉帧。所以加载时一次建好，之后 acquire 只从池里取，循环里不再新建任何东西。
   */
  function prewarm() {
    for (const kind of Object.keys(pools)) {
      const proto = protos[kind];
      if (!proto) continue;
      const n = PREWARM[kind] || 1;
      for (let i = 0; i < n; i++) pools[kind].push(createInstance(proto));
    }
  }
  prewarm();

  function createInstance(proto) {
    const model = SkeletonUtils.clone(proto.template);
    const group = new THREE.Group();
    group.name = `enemy:${proto.kind}`;
    const tilt = new THREE.Group();
    tilt.name = 'enemyTilt';
    tilt.add(model);
    group.add(tilt);

    const meshes = [];
    let eye = null;
    model.traverse((o) => {
      // 散热口之类的部件不参与闪白 / 发红
      if (!o.isMesh || o.userData.noFlash) return;
      meshes.push({ mesh: o, base: o.material });
      if (o.userData.enemyEye) eye = { mesh: o, base: o.material, hot: proto.eyeHot };
    });

    /**
     * 蓄力发红用的机身材质：每个实例克隆一份（否则一只盾卫发红会把所有敌人一起染红）。
     * 眼睛本身是自发光材质，不参与。
     */
    let tints = null;
    if (proto.tintable) {
      tints = [];
      const cloned = new Map();
      for (const m of meshes) {
        if (eye && m.mesh === eye.mesh) continue;
        let c = cloned.get(m.base);
        if (!c) {
          c = m.base.clone();
          c.name = `${m.base.name}:instance`;
          cloned.set(m.base, c);
          tints.push({ material: c, emissive: c.emissive.clone(), intensity: c.emissiveIntensity });
        }
        m.base = c;
      }
    }

    let mixer = null;
    const actions = {};
    if (proto.clips.size > 0) {
      mixer = new THREE.AnimationMixer(model);
      for (const [key, clipName] of Object.entries(proto.anim)) {
        if (!clipName) continue;
        const clip = proto.clips.get(clipName);
        if (!clip) continue;
        const action = mixer.clipAction(clip);
        action.setLoop(THREE.LoopRepeat, Infinity);
        actions[key] = action;
      }
    }

    // 盾卫专属：能量盾（挂在实例根节点上，跟着朝向转）与地面冲撞预警带（挂在场景里）
    let shield = null;
    let strip = null;
    if (proto.kind === 'guard') {
      shield = createGuardShield();
      group.add(shield.mesh);
      strip = createChargeStrip();
      root.add(strip.mesh);
    }

    stats.created += 1;
    return {
      proto,
      kind: proto.kind,
      group,
      tilt,
      model,
      mixer,
      actions,
      meshes,
      eye,
      tints,
      shield,
      strip,
      /** 当前播的是哪个动作 */
      animKey: null,
      /** 正在淡出的动作 */
      fading: [],
      /** 攻击动画的最小显示时间 */
      hold: 0,
      /** 闪白剩余时间 */
      flash: 0,
      /** 受击抖动强度（1 → 0） */
      jolt: 0,
      /** 躯干俯仰：当前值与目标值（弧度，正 = 后仰） */
      lean: 0,
      leanTarget: 0,
      leanTimer: 0,
      /** 蓄力发红程度（0..1） */
      tint: 0,
      /** 预警带不透明度（0..1） */
      stripAlpha: 0,
      /** 滚雷：累积的滚动旋转 */
      spin: new THREE.Quaternion(),
      /** 滚雷：是否处于引爆闪烁 */
      armed: false,
      armTime: 0,
      armDuration: 1,
      /** 受击动画轮换（炮手有两条） */
      hitToggle: false,
      /** 材质状态是否需要重刷 */
      dirty: true,
      eyeHotOn: false,
      lodSkip: false,
      /** 上一帧的逻辑状态（用来判断「刚进入」某个状态） */
      lastState: null,
    };
  }

  function acquire(kind) {
    const proto = protos[kind];
    if (!proto) return null;
    const pool = pools[kind];
    let inst = pool.pop();
    if (inst) stats.reused += 1;
    else inst = createInstance(proto);
    // 复位
    inst.animKey = null;
    inst.lastState = null;
    inst.stunned = false;
    inst.fading.length = 0;
    inst.hold = 0;
    inst.flash = 0;
    inst.jolt = 0;
    inst.lean = 0;
    inst.leanTarget = 0;
    inst.leanTimer = 0;
    inst.spin.identity();
    inst.armed = false;
    inst.armTime = 0;
    inst.eyeHotOn = false;
    inst.dirty = true;
    inst.lodSkip = false;
    inst.tilt.rotation.set(0, 0, 0);
    inst.tilt.position.set(0, 0, 0);
    inst.tilt.scale.setScalar(1);
    inst.group.visible = true;
    if (inst.shield) inst.shield.reset();
    if (inst.strip) {
      inst.tint = 0;
      inst.stripAlpha = 0;
      applyTint(inst, 0);
      inst.strip.hide();
    }
    /** 还没被 updateInstance 摆过位置：炮口世界坐标此时不可用 */
    inst.placed = false;
    if (inst.mixer) inst.mixer.stopAllAction();
    root.add(inst.group);
    return inst;
  }

  function release(inst) {
    root.remove(inst.group);
    if (inst.strip) inst.strip.hide();
    if (inst.mixer) inst.mixer.stopAllAction();
    pools[inst.kind].push(inst);
    stats.released += 1;
  }

  /** 蓄力发红：k = 0 复原，k = 1 整只通红 */
  function applyTint(inst, k) {
    if (!inst.tints) return;
    for (let i = 0; i < inst.tints.length; i++) {
      const t = inst.tints[i];
      t.material.emissive.copy(t.emissive).lerp(WINDUP_RED, k);
      t.material.emissiveIntensity = t.intensity + k * 1.3;
    }
  }

  /** 在某个盾卫的能量盾上激起一圈涟漪（命中点是世界坐标） */
  function shieldRipple(entityId, point) {
    const inst = active.get(entityId);
    if (!inst || !inst.shield) return false;
    inst.group.updateMatrixWorld();
    _v.set(point.x, point.y, point.z);
    inst.group.worldToLocal(_v);
    inst.shield.ripple(_v);
    return true;
  }

  /** 按当前状态把材质刷一遍（闪白 / 眼睛变亮 / 复原） */
  function applyMaterials(inst) {
    const flashing = inst.flash > 0;
    for (let i = 0; i < inst.meshes.length; i++) {
      const m = inst.meshes[i];
      let mat = m.base;
      if (inst.eyeHotOn && inst.eye && m.mesh === inst.eye.mesh) mat = inst.eye.hot;
      if (flashing) mat = inst.proto.flash;
      if (m.mesh.material !== mat) m.mesh.material = mat;
    }
    inst.dirty = false;
  }

  function play(inst, key, opts = {}) {
    const action = inst.actions[key];
    if (!action) return false;
    if (inst.animKey === key && !opts.restart) {
      if (opts.timeScale !== undefined) action.timeScale = opts.timeScale;
      return true;
    }
    const prev = inst.animKey ? inst.actions[inst.animKey] : null;
    action.reset();
    action.setEffectiveWeight(1);
    if (opts.once) {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    } else {
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
    }
    if (opts.timeScale !== undefined) action.timeScale = opts.timeScale;
    action.play();
    if (prev && prev !== action) {
      prev.crossFadeTo(action, opts.fade ?? FADE, false);
      inst.fading.push(prev);
    }
    inst.animKey = key;
    return true;
  }

  /** 播某个动作并定格在指定时刻（秒）：动作暂停在那一刻，权重照常参与淡入淡出 */
  function freeze(inst, key, time) {
    if (!play(inst, key, { restart: true, fade: 0.08 })) return false;
    const action = inst.actions[key];
    action.time = time;
    action.paused = true;
    return true;
  }

  /** 盾卫：逻辑状态 → 该播哪个动作 */
  function chooseGuardAnimation(inst, e) {
    const ai = e.ai;
    const natural = inst.proto.natural;
    const entered = inst.lastState !== ai.state;
    inst.lastState = ai.state;

    // 眩晕（撞墙 / 脉冲雷）：下蹲姿势定格 + 抖动，能量盾消失（盾由 updateInstance 关掉）
    if (e.stunLeft > 0) {
      if (!inst.stunned) {
        inst.stunned = true;
        freeze(inst, 'stun', GUARD_STUN_POSE);
      }
      return;
    }
    if (inst.stunned) inst.stunned = false;

    switch (ai.state) {
      case 'windup':
        // 蓄力：Attack 的前 0.2 秒（身体后缩）按蓄力时长慢慢播完，冲撞开始时正好停在最低点
        if (entered || inst.animKey !== 'windup') {
          play(inst, 'windup', { restart: true, timeScale: GUARD_WINDUP_POSE / G.chargeWindup, fade: 0.1 });
        }
        break;
      case 'charge':
        play(inst, 'run', { timeScale: clamp(ai.speed / (natural.run || 3), 0.6, 3) });
        break;
      case 'recover':
        // 冲撞结束后的硬直：慢速待机
        play(inst, 'idle', { timeScale: 0.6 });
        break;
      default: {
        // 缓步逼近（chase）
        if (ai.speed > 0.35) {
          play(inst, 'move', { timeScale: clamp(ai.speed / (natural.move || 1.5), 0.45, 2.5) });
        } else {
          play(inst, 'idle');
        }
        break;
      }
    }
  }

  /** 逻辑状态 → 该播哪个动作 */
  function chooseAnimation(inst, e) {
    if (inst.kind === 'guard') {
      chooseGuardAnimation(inst, e);
      return;
    }
    const ai = e.ai;
    const natural = inst.proto.natural;

    // ── 被脉冲雷眩晕：播一遍受击动作后定在最后一帧（僵直），直到眩晕结束 ──
    if (e.stunLeft > 0) {
      if (!inst.stunned) {
        inst.stunned = true;
        if (inst.actions.hit) play(inst, 'hit', { once: true, restart: true, fade: 0.06 });
        else play(inst, 'idle');
        inst.hold = 0;
      }
      return;
    }
    if (inst.stunned) inst.stunned = false;

    const entered = inst.lastState !== ai.state;
    inst.lastState = ai.state;
    // 出手 / 开火后坐：只在刚进入这个状态的那一帧重播一次攻击动画
    if (entered && (ai.state === 'strike' || ai.state === 'recover')) {
      play(inst, 'attack', { restart: true, timeScale: inst.kind === 'drone' ? 2.6 : 1 });
      inst.hold = ATTACK_HOLD[inst.kind] || 0;
      return;
    }
    if (inst.hold > 0) return; // 攻击 / 受击动作还没播够
    switch (ai.state) {
      case 'chase': {
        const speed = ai.speed;
        if (speed > 0.35) {
          const slow = inst.kind === 'drone' && inst.actions.walk && speed < 2.2;
          const key = slow ? 'walk' : 'move';
          // 播放速率按实际速度换算，脚才不滑步
          const base = natural[key] || natural.move || 1.5;
          play(inst, key, { timeScale: clamp(speed / base, 0.45, 4) });
        } else {
          play(inst, 'idle');
        }
        break;
      }
      default:
        play(inst, 'idle');
        break;
    }
  }

  function updateInstance(inst, e, alpha, dt, camera) {
    const ai = e.ai;
    const spec = CONFIG.enemies[inst.kind];
    const group = inst.group;

    // ── 位置与朝向 ──
    const x = e.prevX + (e.x - e.prevX) * alpha;
    const z = e.prevZ + (e.z - e.prevZ) * alpha;
    group.position.set(x, 0, z);
    group.rotation.y = ai.yaw;
    inst.placed = true;

    // ── 出生演出：从地面升起（0.5 秒）──
    let rise = 0;
    if (ai.state === 'spawn') {
      const k = clamp(ai.t / E.spawnTime, 0, 1);
      const ease = 1 - (1 - k) * (1 - k);
      rise = (1 - ease) * spec.height * 0.9;
      inst.tilt.scale.setScalar(0.72 + 0.28 * ease);
    } else if (inst.tilt.scale.x !== 1) {
      inst.tilt.scale.setScalar(1);
    }

    // ── 死亡演出 ──
    if (e.dead) {
      if (inst.kind === 'roller') {
        // 滚雷已经炸了：模型立刻收掉，爆炸特效接手
        group.visible = false;
        return;
      }
      play(inst, 'death', { once: true, restart: true, fade: 0.08 });
      const k = clamp(e.deadTime / E.removeDelay, 0, 1);
      // 最后 0.3 秒缩下去，1 秒内移除
      const shrink = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
      inst.tilt.scale.setScalar(Math.max(0.001, shrink));
      inst.tilt.position.y = -rise - (1 - shrink) * spec.height * 0.4;
      if (inst.shield) {
        inst.shield.update(dt, 0);
        inst.strip.hide();
        inst.stripAlpha = 0;
        if (inst.tint !== 0) {
          inst.tint = 0;
          applyTint(inst, 0);
        }
      }
      if (inst.mixer) inst.mixer.update(dt);
      return;
    }

    // ── 动画 ──
    chooseAnimation(inst, e);
    if (inst.hold > 0) inst.hold -= dt;
    for (let i = inst.fading.length - 1; i >= 0; i--) {
      const action = inst.fading[i];
      if (action.getEffectiveWeight() < 0.001) {
        action.stop();
        inst.fading.splice(i, 1);
      }
    }
    if (inst.mixer) {
      // 离相机远的敌人动画更新频率减半
      const far = camera.position.distanceToSquared(group.position) > LOD_DISTANCE * LOD_DISTANCE;
      if (far) {
        inst.lodSkip = !inst.lodSkip;
        if (!inst.lodSkip) inst.mixer.update(dt * 2);
      } else {
        inst.lodSkip = false;
        inst.mixer.update(dt);
      }
    }

    // ── 代码补的动作：躯干俯仰（后缩 / 前扑 / 后坐）──
    if (inst.leanTimer > 0) {
      inst.leanTimer -= dt;
      if (inst.leanTimer <= 0) inst.leanTarget = 0;
    }
    inst.lean += (inst.leanTarget - inst.lean) * (1 - Math.exp(-20 * dt));

    // ── 受击抖动 ──
    let shakeX = 0;
    let shakeZ = 0;
    if (inst.jolt > 0) {
      inst.jolt = Math.max(0, inst.jolt - dt / 0.22);
      const amp = inst.jolt * inst.jolt;
      shakeX = Math.sin(inst.jolt * 38) * 0.16 * amp;
      shakeZ = Math.cos(inst.jolt * 31) * 0.12 * amp;
    }
    // 眩晕中的僵直抖动：幅度小、频率高，和受击抖动区分开
    if (e.stunLeft > 0) {
      inst.stunClock = (inst.stunClock || 0) + dt;
      shakeX += Math.sin(inst.stunClock * 47) * 0.035;
      shakeZ += Math.cos(inst.stunClock * 39) * 0.03;
    }

    if (inst.kind === 'roller') {
      // 滚动：按实际位移转（无滑动滚动），位移为 0 时不转
      const dist = Math.hypot(e.x - e.prevX, e.z - e.prevZ);
      if (dist > 1e-5) {
        // 滚动轴 = 上方向 × 位移方向（无滑动滚动）；tilt 在带 yaw 的 group 里，所以先转到局部空间
        _axis.set((e.z - e.prevZ) / dist, 0, -(e.x - e.prevX) / dist);
        _axis.applyAxisAngle(UP, -ai.yaw);
        _quat.setFromAxisAngle(_axis, dist / spec.radius);
        inst.spin.premultiply(_quat);
      }
      // 闪烁：引信期间在两档材质之间快速切换，越到后面越急
      if (inst.armed) {
        inst.armTime += dt;
        const k = clamp(inst.armTime / inst.armDuration, 0, 1);
        const rate = 6 + 22 * k;
        const phase = Math.sin(inst.armTime * rate * Math.PI) > 0;
        if (phase !== inst.eyeHotOn) {
          inst.eyeHotOn = phase;
          inst.dirty = true;
        }
        // 越到后面抖得越厉害
        shakeX += Math.sin(inst.armTime * 90) * 0.05 * k;
      } else if (inst.eyeHotOn) {
        inst.eyeHotOn = false;
        inst.dirty = true;
      }
      inst.tilt.quaternion.copy(inst.spin);
      inst.tilt.position.set(0, -rise, 0);
    } else {
      _euler.set(inst.lean + shakeX, 0, shakeZ);
      inst.tilt.quaternion.setFromEuler(_euler);
      inst.tilt.position.set(0, -rise, 0);
    }

    // ── 盾卫：能量盾、蓄力发红、地面冲撞预警带 ──
    if (inst.shield) {
      // 眩晕（撞墙 / 脉冲雷）时盾消失；逻辑层同一时刻不再挡子弹
      inst.shield.update(dt, e.stunLeft > 0 ? 0 : 1);

      const windup = ai.state === 'windup';
      const progress = windup ? clamp(ai.t / G.chargeWindup, 0, 1) : 0;
      // 蓄力：身体发红，越到后面越红
      const tintTarget = windup ? 0.3 + 0.7 * progress : 0;
      const tintNext = inst.tint + (tintTarget - inst.tint) * (1 - Math.exp(-16 * dt));
      if (Math.abs(tintNext - inst.tint) > 1e-4) {
        inst.tint = tintNext;
        applyTint(inst, inst.tint);
      }
      if (windup !== inst.eyeHotOn) {
        inst.eyeHotOn = windup;
        inst.dirty = true;
      }
      if (ai.state === 'charge') {
        // 冲撞：躯干前倾
        inst.leanTarget = -0.2;
        inst.leanTimer = 0.1;
      }

      // 预警带：跟着朝向与可冲撞距离走，蓄力进度决定哪一段已经点亮
      const length = ai.chargeLength || G.chargeDistance;
      if (windup) {
        inst.stripAlpha = Math.min(1, inst.stripAlpha + dt / 0.1);
        inst.strip.set(x, z, ai.yaw, length, progress, inst.stripAlpha);
      } else if (inst.stripAlpha > 0) {
        inst.stripAlpha = Math.max(0, inst.stripAlpha - dt / 0.18);
        inst.strip.set(x, z, ai.yaw, length, 1, inst.stripAlpha * 0.5);
      }
      inst.strip.update(dt);
    }

    // ── 闪白 ──
    if (inst.flash > 0) {
      inst.flash -= dt;
      if (inst.flash <= 0) {
        inst.flash = 0;
        inst.dirty = true;
      }
    }
    if (inst.dirty) applyMaterials(inst);
  }

  return {
    /**
     * 消费逻辑层事件（出生 / 前摇 / 出手 / 预警 / 开火 / 闪烁 / 受伤）。
     * @param {Array<object>} events
     */
    handleEvents(events) {
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        // 出生事件先到：立刻从对象池里取一个实例出来，同一帧后面的事件才找得到它
        if (ev.type === EVENT.ENEMY_SPAWN && ev.entityId && !active.has(ev.entityId)) {
          const created = acquire(ev.kind);
          if (created) active.set(ev.entityId, created);
        }
        const inst = ev.entityId ? active.get(ev.entityId) : null;
        switch (ev.type) {
          case EVENT.ENEMY_WINDUP:
            if (inst) {
              // 前摇：身体后缩，眼睛变亮
              inst.leanTarget = 0.3;
              inst.leanTimer = ev.duration ?? 0.3;
              inst.eyeHotOn = true;
              inst.dirty = true;
            }
            break;
          case EVENT.ENEMY_ATTACK:
            if (inst) {
              // 出手：猛地前扑，随后回正
              inst.leanTarget = -0.42;
              inst.leanTimer = 0.14;
              inst.eyeHotOn = false;
              inst.dirty = true;
            }
            break;
          case EVENT.ENEMY_TELEGRAPH:
            if (inst) {
              // 预警：略微后仰蓄力
              inst.leanTarget = 0.12;
              inst.leanTimer = ev.duration ?? 0.5;
            }
            break;
          case EVENT.ENEMY_FIRE:
            if (inst) {
              // 开火后坐：整体向后顶一下
              inst.leanTarget = 0.34;
              inst.leanTimer = 0.16;
            }
            break;
          case EVENT.ENEMY_ARM:
            if (inst) {
              inst.armed = true;
              inst.armTime = 0;
              inst.armDuration = ev.duration ?? 0.8;
            }
            break;
          case EVENT.DAMAGE:
            if (inst && inst.group.visible) {
              inst.flash = E.hitFlashTime;
              inst.jolt = 1;
              inst.dirty = true;
              // 炮手有两条受击动画，轮着播
              if (inst.actions.hit && !inst.animKey?.startsWith('death')) {
                inst.hitToggle = !inst.hitToggle;
                const key = inst.hitToggle && inst.actions.hit2 ? 'hit2' : 'hit';
                play(inst, key, { restart: true, fade: 0.06 });
                inst.hold = 0.3;
              }
            }
            break;
          case EVENT.SHIELD_BLOCK:
            // 子弹 / 轨道炮打在盾面上：盾面在命中点激起一圈涟漪
            if (inst && inst.shield && ev.point) shieldRipple(ev.entityId, ev.point);
            break;
          case EVENT.GUARD_WINDUP:
            // 蓄力：眼睛变亮、躯干再往后仰一点（发红与预警带在 updateInstance 里按进度推进）
            if (inst) {
              inst.leanTarget = 0.1;
              inst.leanTimer = ev.duration ?? G.chargeWindup;
              inst.eyeHotOn = true;
              inst.dirty = true;
            }
            break;
          case EVENT.GUARD_CHARGE:
            if (inst) {
              inst.eyeHotOn = false;
              inst.dirty = true;
            }
            break;
          case EVENT.GUARD_WALL_HIT:
            // 撞墙：整只抖一下（烟尘、碎屑与震屏在 enemyFx 里）
            if (inst) inst.jolt = 1;
            break;
          default:
            break;
        }
      }
    },

    /**
     * @param {object} state 逻辑层状态快照
     * @param {number} alpha 两个逻辑步之间的插值系数
     * @param {number} dt 本帧经过的时间（秒）
     * @param {THREE.Camera} camera
     */
    update(state, alpha, dt, camera) {
      seen.clear();
      bars.begin();
      const list = state.entities;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (e.faction !== 'enemy' || !e.ai) continue;
        seen.add(e.id);
        let inst = active.get(e.id);
        if (!inst) {
          inst = acquire(e.kind);
          if (!inst) continue;
          active.set(e.id, inst);
        }
        updateInstance(inst, e, alpha, dt, camera);

        // 头顶血条：受伤之后才显示
        if (showHealthBars && !e.dead && e.hp < e.maxHp && inst.group.visible) {
          const spec = CONFIG.enemies[e.kind];
          bars.push(
            inst.group.position.x,
            spec.height + 0.32,
            inst.group.position.z,
            e.kind === 'gunner' ? 1.3 : e.kind === 'guard' ? 1.7 : 0.9,
            0.09,
            clamp(e.hp / e.maxHp, 0, 1),
            1,
          );
        }
      }
      bars.end();

      // 回收已经不在逻辑层里的实例（被移除 / 重开清空）
      for (const [id, inst] of active) {
        if (!seen.has(id)) {
          active.delete(id);
          release(inst);
        }
      }
    },

    /** 对象池占用情况（调试 / 截图报告用） */
    counts() {
      const pool = {};
      let pooled = 0;
      for (const kind of Object.keys(pools)) {
        pool[kind] = pools[kind].length;
        pooled += pools[kind].length;
      }
      const inUse = { drone: 0, gunner: 0, roller: 0, guard: 0 };
      for (const inst of active.values()) inUse[inst.kind] += 1;
      return {
        inUse,
        pooled,
        pool,
        total: active.size + pooled,
        bars: bars.count,
        created: stats.created,
        reused: stats.reused,
        released: stats.released,
      };
    },

    /**
     * 某个炮手肩炮炮口的世界坐标（表现层画炮口闪光 / 预警线用）。
     * 只跟随机体位置与朝向，不跟随前摇 / 后坐的躯干俯仰。
     * @param {string} entityId
     * @param {THREE.Vector3} out
     * @returns {boolean} 找不到实例（或该种类没有炮口）时返回 false
     */
    muzzleWorld(entityId, out) {
      const inst = active.get(entityId);
      if (!inst || !inst.placed || !inst.proto.muzzleLocal) return false;
      inst.group.updateMatrixWorld();
      out.copy(inst.proto.muzzleLocal).applyMatrix4(inst.group.matrixWorld);
      return true;
    },

    /**
     * 在某个盾卫的能量盾上激起一圈涟漪（世界坐标的命中点）。
     * @param {string} entityId
     * @param {{x:number, y:number, z:number}} point
     * @returns {boolean} 找不到实例时返回 false
     */
    shieldRipple,

    /**
     * 某个盾卫在世界坐标里的关键点（散热口 / 背部 / 头顶），截图与特效用。
     * @param {string} entityId
     * @param {'vent'|'back'|'top'} which
     * @param {THREE.Vector3} out
     * @returns {boolean}
     */
    guardPoint(entityId, which, out) {
      const inst = active.get(entityId);
      if (!inst || inst.kind !== 'guard') return false;
      inst.group.updateMatrixWorld();
      if (which === 'vent') {
        let found = false;
        inst.model.traverse((o) => {
          if (!found && o.name === 'guardVentCore') {
            out.setFromMatrixPosition(o.matrixWorld);
            found = true;
          }
        });
        return found;
      }
      if (which === 'top') return out.set(0, G.height, 0).applyMatrix4(inst.group.matrixWorld), true;
      return out.set(0, G.height * 0.5, G.radius).applyMatrix4(inst.group.matrixWorld), true;
    },

    /** 立刻回收全部实例（重开时用） */
    clear() {
      for (const [id, inst] of active) {
        active.delete(id);
        release(inst);
      }
      bars.begin();
      bars.end();
    },

    dispose() {
      const all = [...active.values()];
      for (const kind of Object.keys(pools)) all.push(...pools[kind]);
      for (const inst of all) {
        if (inst.mixer) inst.mixer.uncacheRoot(inst.model);
        if (inst.shield) inst.shield.dispose();
        if (inst.strip) inst.strip.dispose();
        if (inst.tints) for (const t of inst.tints) t.material.dispose();
      }
      active.clear();
      scene.remove(root, bars.mesh);
      bars.dispose();
    },
  };
}

export { ENEMY_COLORS };
