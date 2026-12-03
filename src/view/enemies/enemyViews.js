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
 *
 * 同种敌人用 SkeletonUtils.clone 复制（共享几何体与材质），实例走对象池，循环里不新建任何东西。
 */

import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { CONFIG } from '../../sim/config.js';
import { EVENT } from '../../sim/events.js';
import { ENEMY_COLORS } from './enemyModels.js';

const E = CONFIG.enemy;
/** 动画交叉淡入淡出（秒） */
const FADE = 0.12;
/** 离相机超过这个距离，动画更新频率减半（每两帧更新一次，dt 翻倍） */
const LOD_DISTANCE = 35;
/** 攻击动画至少播这么久才允许切回移动（工蜂的撕咬只有 0.12 秒，不留的话动作会被切掉） */
const ATTACK_HOLD = { drone: 0.36, gunner: 0.34, roller: 0 };

const _axis = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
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
  const pools = { drone: [], gunner: [], roller: [] };
  const root = new THREE.Group();
  root.name = 'enemies';
  scene.add(root);
  /** 本帧出现过的实体 id，用来回收已经消失的实例 */
  const seen = new Set();
  const stats = { created: 0, reused: 0, released: 0 };

  /**
   * 预热对象池：加载阶段就按同屏上限把三种敌人的实例各建够。
   *
   * 克隆一个带骨骼的模型要新建骨架、骨骼贴图和动画混合器；放到刷怪那一刻做，
   * 那一帧会掉帧。所以加载时一次建好，之后 acquire 只从池里取，循环里不再新建任何东西。
   * 数量按刷怪比例向上取整再多备 1 个：同屏上限内不管怎么抽都不会不够。
   */
  function prewarm() {
    const total = CONFIG.spawner.maxAlive;
    const weights = CONFIG.spawner.weights;
    for (const kind of Object.keys(pools)) {
      const proto = protos[kind];
      if (!proto) continue;
      const n = Math.ceil(total * (weights[kind] || 0)) + 1;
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
      if (!o.isMesh) return;
      meshes.push({ mesh: o, base: o.material });
      if (o.userData.enemyEye) eye = { mesh: o, base: o.material, hot: proto.eyeHot };
    });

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
    /** 还没被 updateInstance 摆过位置：炮口世界坐标此时不可用 */
    inst.placed = false;
    if (inst.mixer) inst.mixer.stopAllAction();
    root.add(inst.group);
    return inst;
  }

  function release(inst) {
    root.remove(inst.group);
    if (inst.mixer) inst.mixer.stopAllAction();
    pools[inst.kind].push(inst);
    stats.released += 1;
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

  /** 逻辑状态 → 该播哪个动作 */
  function chooseAnimation(inst, e) {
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
            e.kind === 'gunner' ? 1.3 : 0.9,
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
      const inUse = { drone: 0, gunner: 0, roller: 0 };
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
      for (const inst of active.values()) {
        if (inst.mixer) inst.mixer.uncacheRoot(inst.model);
      }
      for (const kind of Object.keys(pools)) {
        for (const inst of pools[kind]) if (inst.mixer) inst.mixer.uncacheRoot(inst.model);
      }
      active.clear();
      scene.remove(root, bars.mesh);
      bars.dispose();
    },
  };
}

export { ENEMY_COLORS };
