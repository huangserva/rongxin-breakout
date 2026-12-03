/**
 * 「一局」的演出特效：熔池灼烧（脚下火焰 + 火星）、升级光环、闸门蒸汽。
 *
 * 全部走粒子系统与一个贴地圆环网格，不加任何常驻灯：
 *   - 熔池灼烧：玩家站在熔池里时脚下持续冒火焰与火星，每 0.25 秒结算一次伤害时再炸一小团；
 *   - 升级光环：选完升级后主角脚下一圈青色光环向外扩开，同时一圈光点向上升；
 *   - 闸门蒸汽：闸门开 / 合时门洞两侧与门缝喷出蒸汽，持续 1.4 秒。
 *
 * 只读事件与状态，不改任何规则数据。
 */

import * as THREE from 'three';
import { EVENT } from '../../sim/events.js';
import { FX } from './fxConfig.js';
import { createParticleSystem } from './particles.js';

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3();

/** 固定种子的随机数：同一个截图场景每次粒子都一样 */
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
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {THREE.Camera} options.camera
 * @param {object} options.atlas 特效图集
 * @param {object} [options.lights] 瞬时点光池（与战斗特效共用；没有就不闪灯）
 */
export function createRunFx({ scene, camera, atlas, lights = null }) {
  const rand = makeRand(0x51ab1e);
  const group = new THREE.Group();
  group.name = 'runFx';
  scene.add(group);

  const add = createParticleSystem({ capacity: 360, atlas, blending: 'add', renderOrder: 9, name: 'runFxAdd' });
  const alpha = createParticleSystem({ capacity: 220, atlas, blending: 'alpha', renderOrder: 8, name: 'runFxAlpha' });
  group.add(alpha.mesh, add.mesh);

  // ── 升级光环：一个贴地的加色圆环（只有升级时亮一次）──
  const auraGeometry = new THREE.RingGeometry(0.8, 1, 64);
  auraGeometry.rotateX(-Math.PI / 2);
  const auraMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const aura = new THREE.Mesh(auraGeometry, auraMaterial);
  aura.name = 'upgradeAura';
  aura.visible = false;
  aura.castShadow = false;
  aura.receiveShadow = false;
  aura.renderOrder = 6;
  scene.add(aura);
  let auraAge = -1;
  let auraX = 0;
  let auraZ = 0;

  /** 正在喷蒸汽的闸门：{ x, z, left } */
  const steamers = [];
  /** 熔池火焰的生成累加器 */
  let lavaAcc = 0;

  /** 脚下一团火焰 */
  function flame(x, z, scale = 1) {
    const ang = rand() * Math.PI * 2;
    const r = rand() * 0.5 * scale;
    const c = FX.run.lava;
    add.spawn({
      cell: 'fire',
      x: x + Math.cos(ang) * r,
      y: 0.12 + rand() * 0.2,
      z: z + Math.sin(ang) * r,
      vx: (rand() - 0.5) * 0.6,
      vy: c.flame.riseMin + rand() * (c.flame.riseMax - c.flame.riseMin),
      vz: (rand() - 0.5) * 0.6,
      drag: 1.2,
      size: c.flame.size * (0.7 + rand() * 0.6) * scale,
      sizeEnd: c.flame.sizeEnd * (0.7 + rand() * 0.6) * scale,
      life: c.flame.lifeMin + rand() * (c.flame.lifeMax - c.flame.lifeMin),
      r: c.flame.color[0],
      g: c.flame.color[1],
      b: c.flame.color[2],
      alpha: 0.85,
      rot: rand() * 6.28,
      rotSpeed: (rand() * 2 - 1) * 2,
      fadeOutPow: 1.4,
    });
  }

  /** 向上窜的火星 */
  function ember(x, z, spread = 0.5) {
    const c = FX.run.lava;
    const ang = rand() * Math.PI * 2;
    const r = rand() * spread;
    add.spawn({
      mode: 'velocity',
      cell: ['spark05', 'spark07'][(rand() * 2) | 0],
      x: x + Math.cos(ang) * r,
      y: 0.1,
      z: z + Math.sin(ang) * r,
      vx: (rand() - 0.5) * 2.2,
      vy: c.ember.riseMin + rand() * (c.ember.riseMax - c.ember.riseMin),
      vz: (rand() - 0.5) * 2.2,
      gravity: 4,
      drag: 0.8,
      stretch: c.ember.stretch,
      size: c.ember.size * (0.8 + rand() * 0.6),
      life: c.ember.lifeMin + rand() * (c.ember.lifeMax - c.ember.lifeMin),
      r: 1.8,
      g: 0.75,
      b: 0.2,
      alpha: 1,
      floorY: 0.01,
    });
  }

  /** 升级光环：脚下一圈青色光环 + 一圈上升的光点 */
  function onUpgradePicked(state) {
    const p = state && state.player;
    auraX = p ? p.x : 0;
    auraZ = p ? p.z : 0;
    auraAge = 0;
    aura.visible = true;
    const c = FX.run.aura;
    const n = c.motes;
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2 + rand() * 0.2;
      const r = c.radiusFrom + rand() * 0.25;
      const speed = c.riseMin + rand() * (c.riseMax - c.riseMin);
      add.spawn({
        mode: 'velocity',
        cell: i % 3 === 0 ? 'star' : 'spark05',
        x: auraX + Math.cos(ang) * r,
        y: 0.1 + rand() * 0.4,
        z: auraZ + Math.sin(ang) * r,
        vx: Math.cos(ang) * 0.5,
        vy: speed,
        vz: Math.sin(ang) * 0.5,
        drag: 0.6,
        stretch: 0.03,
        size: c.moteSize * (0.8 + rand() * 0.6),
        life: c.moteLifeMin + rand() * (c.moteLifeMax - c.moteLifeMin),
        r: c.color[0],
        g: c.color[1],
        b: c.color[2],
        alpha: 1,
        fadeOutStart: 0.5,
      });
    }
    if (lights) lights.flash(auraX, 1.0, auraZ, c.lightColor, c.lightIntensity, c.lightDuration, c.lightDistance);
  }

  /** 闸门开 / 合：门洞两侧与门缝喷蒸汽 */
  function onGate(ev) {
    steamers.push({ x: ev.x ?? 0, z: ev.z ?? 0, left: FX.run.gate.steam.duration });
  }

  function steam(x, z, dirX, dirZ) {
    const s = FX.run.gate.steam;
    alpha.spawn({
      cell: rand() < 0.5 ? 'smoke03' : 'smoke06',
      x: x + (rand() - 0.5) * 0.4,
      y: 0.15 + rand() * 0.5,
      z: z + (rand() - 0.5) * 0.4,
      vx: dirX * (s.speedMin + rand() * (s.speedMax - s.speedMin)) + (rand() - 0.5) * 0.8,
      vy: 0.6 + rand() * 1.2,
      vz: dirZ * (s.speedMin + rand() * (s.speedMax - s.speedMin)) + (rand() - 0.5) * 0.8,
      drag: 1.6,
      size: s.size * (0.8 + rand() * 0.5),
      sizeEnd: s.sizeEnd * (0.8 + rand() * 0.5),
      life: s.lifeMin + rand() * (s.lifeMax - s.lifeMin),
      r: 0.78,
      g: 0.82,
      b: 0.86,
      alpha: s.alpha,
      fadeIn: 0.12,
      rot: rand() * 6.28,
      rotSpeed: (rand() * 2 - 1) * 0.8,
    });
  }

  return {
    /**
     * @param {Array<object>} events game.drainEvents() 的结果
     * @param {object} [state] 逻辑层状态快照
     */
    handleEvents(events, state) {
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        switch (ev.type) {
          case EVENT.LAVA_BURN: {
            // 每 0.25 秒结算一次伤害：脚下一小团火 + 火星
            const c = FX.run.lava;
            for (let k = 0; k < c.burst.flames; k++) flame(ev.x, ev.z, 1.25);
            for (let k = 0; k < c.burst.embers; k++) ember(ev.x, ev.z, 0.55);
            if (lights) {
              lights.flash(ev.x, 0.8, ev.z, c.burst.lightColor, c.burst.lightIntensity, c.burst.lightDuration, c.burst.lightDistance);
            }
            break;
          }
          case EVENT.UPGRADE_PICKED:
            onUpgradePicked(state);
            break;
          case EVENT.GATE_OPEN:
          case EVENT.GATE_CLOSE:
            onGate(ev);
            break;
          default:
            break;
        }
      }
    },

    /**
     * @param {number} dt
     * @param {object} state 逻辑层状态快照
     */
    update(dt, state) {
      // ── 熔池灼烧：站在里面时脚下持续冒火 ──
      const p = state && state.player;
      if (p && p.inLava && !p.dead) {
        const c = FX.run.lava;
        lavaAcc += dt * c.flame.rate;
        while (lavaAcc >= 1) {
          lavaAcc -= 1;
          flame(p.x, p.z);
          if (rand() < c.ember.chance) ember(p.x, p.z, 0.5);
        }
      } else {
        lavaAcc = 0;
      }

      // ── 升级光环 ──
      if (auraAge >= 0) {
        const c = FX.run.aura;
        auraAge += dt;
        const t = auraAge / c.life;
        if (t >= 1) {
          auraAge = -1;
          aura.visible = false;
        } else {
          const ease = 1 - (1 - t) * (1 - t);
          aura.position.set(auraX, 0.04, auraZ);
          aura.scale.setScalar(c.radiusFrom + (c.radiusTo - c.radiusFrom) * ease);
          auraMaterial.color.setRGB(c.color[0], c.color[1], c.color[2]);
          auraMaterial.opacity = (1 - t) * (1 - t);
        }
      }

      // ── 闸门蒸汽 ──
      for (let i = steamers.length - 1; i >= 0; i--) {
        const s = steamers[i];
        s.left -= dt;
        if (s.left <= 0) {
          steamers.splice(i, 1);
          continue;
        }
        const c = FX.run.gate.steam;
        // 每帧补几团：两侧门柱各一团朝外，门缝沿线随机一团朝上
        const n = Math.max(1, Math.round(dt * c.rate));
        for (let k = 0; k < n; k++) {
          const pick = rand();
          if (pick < 0.6) {
            const sign = rand() < 0.5 ? -1 : 1;
            steam(s.x + sign * 3.1, s.z + (rand() - 0.5) * 0.8, -sign * 0.6, (rand() - 0.5) * 0.8);
          } else {
            steam(s.x + (rand() - 0.5) * 5.6, s.z + (rand() - 0.5) * 0.9, 0, 0);
          }
        }
      }

      add.update(dt, camera);
      alpha.update(dt, camera);
    },

    /** 当前各对象池的占用情况（调试 / 截图报告用） */
    counts() {
      return { add: add.active, alpha: alpha.active, steamers: steamers.length };
    },

    /** 立刻清空全部特效（重开时用） */
    clear() {
      add.clear();
      alpha.clear();
      steamers.length = 0;
      lavaAcc = 0;
      auraAge = -1;
      aura.visible = false;
    },

    dispose() {
      scene.remove(group, aura);
      add.dispose();
      alpha.dispose();
      auraGeometry.dispose();
      auraMaterial.dispose();
    },
  };
}
