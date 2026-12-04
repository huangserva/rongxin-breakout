/**
 * Boss「掘心者」的表现层。
 *
 * 只读逻辑层给的状态与事件，把拼装模型摆到位并驱动它的动态细节：
 *   - 位置 / 朝向（按插值系数在上一拍与这一拍之间插值）、从井口升起 / 沉回井口
 *   - 钻头持续旋转；冲撞前摇加速并发红，执行中保持最高转速
 *   - 履带滚动（骨骼动画的速度跟着前进速度走），移动时履带后方溅火花并带轻微震屏
 *   - 两侧炮管：弹幕前摇充能发亮，每排开火后坐并闪炮口
 *   - 背部散热核心呼吸式发光并冒热气；警示灯闪烁
 *   - 受击部位闪白（核心 / 钻头 / 机身分开）
 *   - 第三阶段胸口装甲板炸飞（带重力和自旋），外露核心
 *   - 血量越低，冒烟和电火花的部位越多
 *
 * 表现层不反向影响逻辑：这里不改任何实体状态，也不自己判定伤害。
 */

import * as THREE from 'three';
import { buildBossModel } from './bossModel.js';
import { createParticleSystem } from '../fx/particles.js';
import { CONFIG } from '../../sim/config.js';
import { EVENT } from '../../sim/events.js';

const B = CONFIG.boss;

/** 完全沉在地下时身体下沉多少米（身高 6 米 + 余量） */
const SINK_DEPTH = 7.4;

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

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {object} options.assets 素材加载结果
 * @param {object} options.materials 材质库
 * @param {object} options.atlas 特效图集
 * @param {object} options.cameraKick 震屏
 */
export function createBossView({ scene, assets, materials, atlas, cameraKick }) {
  const model = buildBossModel({ assets, materials });
  const group = model.root;
  group.visible = false;
  scene.add(group);

  const smoke = createParticleSystem({ capacity: 220, atlas, blending: 'alpha', renderOrder: 7, name: 'bossSmoke' });
  const sparks = createParticleSystem({ capacity: 160, atlas, blending: 'add', renderOrder: 10, name: 'bossSparks' });
  scene.add(smoke.mesh, sparks.mesh);

  const rand = makeRand(0xb0557);
  const _v = new THREE.Vector3();
  const _w = new THREE.Vector3();

  let time = 0;
  let spin = 4;
  let heat = 0;
  let flashCore = 0;
  let flashDrill = 0;
  let flashBody = 0;
  /** 机身俯仰（正 = 低头）与抬升（震地前摇） */
  let tilt = 0;
  let lift = 0;
  let cannonSide = 0;
  let platesBlown = false;
  let platesTime = 0;
  let moveShakeAcc = 0;
  let smokeAcc = 0;
  let sparkAcc = 0;
  let steamAcc = 0;
  let trackAcc = 0;

  const plates = model.chestPlates.map((mesh) => ({
    mesh,
    home: mesh.position.clone(),
    homeRot: mesh.rotation.clone(),
    vel: new THREE.Vector3(),
    spin: new THREE.Vector3(),
  }));

  /** 冒烟 / 冒电火花的部位（机体局部坐标，+Z 朝前） */
  const SMOKE_SPOTS = [
    [1.7, 4.5, 1.0],
    [-1.7, 4.3, 0.5],
    [0.2, 5.5, 0.2],
    [-2.3, 2.9, -2.2],
  ];
  /** 履带后方（溅火花的位置） */
  const TRACK_SPOTS = [
    [-2.6, 0.12, -3.1],
    [2.6, 0.12, -3.1],
  ];

  function reset() {
    spin = 4;
    heat = 0;
    flashCore = 0;
    flashDrill = 0;
    flashBody = 0;
    tilt = 0;
    lift = 0;
    platesBlown = false;
    platesTime = 0;
    for (const p of plates) {
      p.mesh.visible = true;
      p.mesh.position.copy(p.home);
      p.mesh.rotation.copy(p.homeRot);
      p.vel.set(0, 0, 0);
      p.spin.set(0, 0, 0);
    }
    model.chestCore.visible = false;
    smoke.clear();
    sparks.clear();
    group.visible = false;
  }

  /** 第三阶段：胸口四块装甲板炸飞，核心外露 */
  function blowPlates() {
    if (platesBlown) return;
    platesBlown = true;
    platesTime = 0;
    for (const p of plates) {
      _v.copy(p.home);
      _v.z = 0;
      if (_v.lengthSq() < 1e-6) _v.set(0, 1, 0);
      _v.normalize();
      p.vel.set(_v.x * (4 + rand() * 3), 4.5 + rand() * 4 + _v.y * 2, 9 + rand() * 5);
      p.spin.set((rand() - 0.5) * 14, (rand() - 0.5) * 14, (rand() - 0.5) * 14);
    }
    model.chestCore.visible = true;
  }

  function handleEvents(events) {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.type) {
        case EVENT.BOSS_PART_HIT:
          if (ev.part === 'core') flashCore = 1;
          else if (ev.part === 'drill') flashDrill = 1;
          else flashBody = 1;
          break;
        case EVENT.BOSS_BARRAGE_ROW: {
          // 一排 7 颗：两门炮各打一半，左右交替后坐
          model.fireCannon(cannonSide, 1);
          model.fireCannon(1 - cannonSide, 0.8);
          cannonSide = 1 - cannonSide;
          for (let k = 0; k < 2; k++) {
            model.muzzleWorld(k, _v);
            sparks.spawn({
              cell: 'glow',
              x: _v.x,
              y: _v.y,
              z: _v.z,
              life: 0.1,
              size: 1.5,
              sizeEnd: 0.7,
              r: 3.2,
              g: 1.7,
              b: 0.7,
              alpha: 1,
              fadeOutPow: 1.4,
            });
          }
          break;
        }
        case EVENT.BOSS_PHASE_SHIFT:
          if (ev.phase === 3) blowPlates();
          break;
        case EVENT.BOSS_SLAM:
          // 抬起的身体砸回地面
          lift = 0;
          tilt = 0.07;
          break;
        case EVENT.BOSS_ROAR:
          tilt = -0.12;
          break;
        case EVENT.BOSS_STUN:
          tilt = 0.14;
          break;
        case EVENT.RESTART:
          reset();
          break;
        default:
          break;
      }
    }
  }

  /**
   * @param {number} dt 表现层帧时间（已乘慢动作倍率）
   * @param {object} state 逻辑层状态快照
   * @param {number} alpha 逻辑插值系数
   * @param {THREE.Camera} camera
   */
  function update(dt, state, alpha, camera) {
    time += dt;
    const e = state.boss;
    if (!e || !e.boss || e.boss.mode === 'dormant' || e.boss.mode === 'dead') {
      group.visible = false;
      smoke.update(dt, camera);
      sparks.update(dt, camera);
      return;
    }
    const b = e.boss;
    group.visible = true;

    // ── 第三阶段：胸口装甲板炸飞、核心外露 ──
    // 正常流程由 BOSS_PHASE_SHIFT 事件触发；?bossphase=3 直接从第三阶段开局时没有那个事件，
    // 这里按状态补上（开局就已经炸开了，装甲板直接消失，不播飞出去的动画）。
    if (b.phase >= 3 && !platesBlown) {
      blowPlates();
      if (b.mode !== 'shift') {
        for (const p of plates) p.mesh.visible = false;
        platesTime = 4;
      }
    }

    // ── 位置与姿态 ──
    const rise = lerp(b.prevRise ?? b.rise, b.rise, alpha);
    const sink = b.sink || 0;
    const y = -SINK_DEPTH * (1 - rise) - SINK_DEPTH * sink;

    // ── 各状态下的目标动画值 ──
    let spinTarget = 4;
    let heatTarget = 0;
    let tiltTarget = 0;
    let liftTarget = 0;
    let cannonCharge = 0;
    const windupProgress = b.windupTotal > 0 ? clamp01(1 - b.windupLeft / b.windupTotal) : 0;
    if (b.mode === 'intro') {
      spinTarget = 10;
    } else if (b.mode === 'windup') {
      if (b.moveId === 'charge') {
        spinTarget = 12 + 26 * windupProgress;
        heatTarget = 0.25 + 0.75 * windupProgress;
        tiltTarget = 0.06 * windupProgress;
      } else if (b.moveId === 'slam') {
        liftTarget = 0.75 * windupProgress;
        tiltTarget = -0.08 * windupProgress;
      } else if (b.moveId === 'barrage') {
        cannonCharge = windupProgress;
        spinTarget = 6;
      } else if (b.moveId === 'beam') {
        spinTarget = 9;
      } else if (b.moveId === 'summon') {
        spinTarget = 7;
      }
    } else if (b.mode === 'active') {
      if (b.moveId === 'charge') {
        spinTarget = 42;
        heatTarget = 1;
        tiltTarget = 0.1;
      } else if (b.moveId === 'slam') {
        tiltTarget = 0.05;
      } else if (b.moveId === 'barrage') {
        cannonCharge = 0.5;
        spinTarget = 6;
      }
    } else if (b.mode === 'stunned') {
      spinTarget = 1.5;
      tiltTarget = 0.12;
    } else if (b.mode === 'shift') {
      // 咆哮：先后仰再前倾
      tiltTarget = -0.15 * Math.sin(Math.PI * clamp01(b.modeTime / Math.max(0.01, B.phaseShiftTime)));
      spinTarget = 16;
    } else if (b.mode === 'dying') {
      spinTarget = 0;
      tiltTarget = 0.1;
    } else if (b.mode === 'recover') {
      tiltTarget = b.moveId === 'charge' ? 0.05 : 0;
    }

    const spinRate = spinTarget > spin ? 6 : 2.2;
    spin += (spinTarget - spin) * Math.min(1, dt * spinRate);
    heat += (heatTarget - heat) * Math.min(1, dt * (heatTarget > heat ? 7 : 1.6));
    tilt += (tiltTarget - tilt) * Math.min(1, dt * 9);
    lift += (liftTarget - lift) * Math.min(1, dt * (liftTarget > lift ? 7 : 30));
    for (const c of model.cannons) c.charge = cannonCharge;

    // 击败演出：机体剧烈抖动
    let jx = 0;
    let jz = 0;
    if (b.mode === 'dying') {
      jx = (rand() - 0.5) * 0.12;
      jz = (rand() - 0.5) * 0.12;
    }

    group.position.set(lerp(e.prevX, e.x, alpha) + jx, y + lift, lerp(e.prevZ, e.z, alpha) + jz);
    group.rotation.y = lerpAngle(b.prevYaw, b.yaw, alpha);
    // body 已经绕 Y 转了 180°：绕 X 的正角度是抬头，所以取负
    model.body.rotation.x = -tilt;

    // ── 受击闪白衰减 ──
    flashCore = Math.max(0, flashCore - dt * 7);
    flashDrill = Math.max(0, flashDrill - dt * 7);
    flashBody = Math.max(0, flashBody - dt * 7);

    const corePulse = 0.5 + 0.5 * Math.sin(time * 2.4);
    model.update(dt, {
      drillSpin: spin,
      drillHeat: heat,
      trackSpeed: Math.max(-6, Math.min(6, b.speed || 0)),
      corePulse,
      warn: time,
      flashCore,
      flashDrill,
      flashBody,
    });

    // ── 胸口装甲板炸飞后的运动 ──
    if (platesBlown && platesTime < 4) {
      platesTime += dt;
      for (const p of plates) {
        if (!p.mesh.visible) continue;
        p.vel.y -= 19 * dt;
        p.mesh.position.addScaledVector(p.vel, dt);
        p.mesh.rotation.x += p.spin.x * dt;
        p.mesh.rotation.y += p.spin.y * dt;
        p.mesh.rotation.z += p.spin.z * dt;
        if (p.mesh.position.y < -B.chestCore.up - 0.2 || platesTime > 3.5) p.mesh.visible = false;
      }
    }

    group.updateMatrixWorld(true);

    // ── 移动：履带后方火花 + 轻微震屏 ──
    const speed = Math.abs(b.speed || 0);
    if (speed > 0.5 && (b.mode === 'idle' || b.mode === 'active')) {
      trackAcc += dt * (6 + speed * 2.2);
      while (trackAcc >= 1) {
        trackAcc -= 1;
        const spot = TRACK_SPOTS[rand() < 0.5 ? 0 : 1];
        model.body.localToWorld(_v.set(spot[0] + (rand() - 0.5) * 0.5, spot[1], spot[2] + rand() * 0.4));
        model.body.localToWorld(_w.set(spot[0], spot[1], spot[2] - 1));
        _w.sub(_v).normalize();
        sparks.spawn({
          mode: 'velocity',
          cell: 'spark05',
          x: _v.x,
          y: _v.y,
          z: _v.z,
          vx: _w.x * (2 + rand() * 3) + (rand() - 0.5) * 2,
          vy: 1.5 + rand() * 3,
          vz: _w.z * (2 + rand() * 3) + (rand() - 0.5) * 2,
          gravity: 14,
          drag: 0.6,
          stretch: 0.03,
          size: 0.026,
          life: 0.3 + rand() * 0.35,
          r: 2.4,
          g: 1.3,
          b: 0.5,
          floorY: 0.03,
        });
      }
      moveShakeAcc += dt;
      if (moveShakeAcc >= 0.34) {
        moveShakeAcc = 0;
        cameraKick.shake(0.07 + 0.1 * Math.min(1, speed / 3));
      }
    } else {
      moveShakeAcc = 0.2;
    }

    // ── 背部核心与排气管冒热气 ──
    steamAcc += dt * 9;
    while (steamAcc >= 1) {
      steamAcc -= 1;
      if (rand() < 0.6) {
        model.backCore.localToWorld(_v.set((rand() - 0.5) * 1.2, (rand() - 0.5) * 1.2, -0.15));
        model.body.localToWorld(_w.set(0, B.backCore.up + 0.4, B.backCore.forward - 2));
        _w.sub(_v).normalize();
      } else if (model.exhausts.length > 0) {
        const ex = model.exhausts[Math.floor(rand() * model.exhausts.length)];
        model.body.localToWorld(_v.copy(ex));
        _w.set(0, 1, 0);
      } else {
        continue;
      }
      smoke.spawn({
        cell: 'smoke03',
        x: _v.x,
        y: _v.y,
        z: _v.z,
        vx: _w.x * 0.9 + (rand() - 0.5) * 0.3,
        vy: 1.1 + rand() * 0.8,
        vz: _w.z * 0.9 + (rand() - 0.5) * 0.3,
        drag: 0.9,
        size: 0.45,
        sizeEnd: 1.5,
        life: 1.0 + rand() * 0.7,
        r: 0.75,
        g: 0.55,
        b: 0.42,
        alpha: 0.16,
        fadeIn: 0.2,
        rot: rand() * 6.28,
        rotSpeed: (rand() - 0.5) * 0.9,
      });
    }

    // ── 血量越低：冒烟与电火花的部位越多 ──
    const hpRatio = e.maxHp > 0 ? e.hp / e.maxHp : 1;
    const smokeSpots = hpRatio < B.phase3At ? 4 : hpRatio < B.phase2At ? 2 : 0;
    if (smokeSpots > 0 && b.mode !== 'intro') {
      smokeAcc += dt * (4 + smokeSpots * 2.5);
      while (smokeAcc >= 1) {
        smokeAcc -= 1;
        const spot = SMOKE_SPOTS[Math.floor(rand() * smokeSpots)];
        model.body.localToWorld(_v.set(spot[0] + (rand() - 0.5) * 0.6, spot[1], spot[2] + (rand() - 0.5) * 0.6));
        smoke.spawn({
          cell: 'smoke',
          x: _v.x,
          y: _v.y,
          z: _v.z,
          vx: (rand() - 0.5) * 0.6,
          vy: 1.4 + rand() * 1.2,
          vz: (rand() - 0.5) * 0.6,
          drag: 0.5,
          size: 0.7,
          sizeEnd: 2.6,
          life: 1.6 + rand() * 1.0,
          r: 0.1,
          g: 0.1,
          b: 0.11,
          alpha: 0.42,
          fadeIn: 0.15,
          rot: rand() * 6.28,
          rotSpeed: (rand() - 0.5) * 0.8,
        });
      }
      sparkAcc += dt * (2 + smokeSpots * 2.5);
      while (sparkAcc >= 1) {
        sparkAcc -= 1;
        const spot = SMOKE_SPOTS[Math.floor(rand() * smokeSpots)];
        model.body.localToWorld(_v.set(spot[0] + (rand() - 0.5) * 0.8, spot[1] + (rand() - 0.5) * 0.4, spot[2] + (rand() - 0.5) * 0.8));
        for (let k = 0; k < 3; k++) {
          sparks.spawn({
            mode: 'velocity',
            cell: 'spark01',
            x: _v.x,
            y: _v.y,
            z: _v.z,
            vx: (rand() - 0.5) * 9,
            vy: 1 + rand() * 5,
            vz: (rand() - 0.5) * 9,
            gravity: 13,
            drag: 0.5,
            stretch: 0.03,
            size: 0.03,
            life: 0.22 + rand() * 0.3,
            r: 1.4,
            g: 1.9,
            b: 2.6,
            floorY: 0.03,
          });
        }
        sparks.spawn({
          cell: 'glow',
          x: _v.x,
          y: _v.y,
          z: _v.z,
          life: 0.08,
          size: 0.9,
          sizeEnd: 0.4,
          r: 1.0,
          g: 1.6,
          b: 2.4,
          alpha: 1,
        });
      }
    }

    smoke.update(dt, camera);
    sparks.update(dt, camera);
  }

  function counts() {
    return { smoke: smoke.active, sparks: sparks.active };
  }

  function dispose() {
    scene.remove(group, smoke.mesh, sparks.mesh);
    model.dispose();
    smoke.mesh.geometry.dispose();
    smoke.mesh.material.dispose();
    sparks.mesh.geometry.dispose();
    sparks.mesh.material.dispose();
  }

  return {
    group,
    model,
    handleEvents,
    update,
    reset,
    counts,
    dispose,
    /** 井口盖板的打开程度：登场上升时打开、升完合上；击败下沉时再打开 */
    hatchOpenFor(state) {
      const e = state.boss;
      if (!e || !e.boss) return 0;
      const b = e.boss;
      if (b.mode === 'intro') return b.rise < 1 ? 1 : 0;
      if (b.mode === 'dying') return b.sink > 0 ? 1 : 0;
      if (b.mode === 'dead') return 0;
      return 0;
    },
  };
}
