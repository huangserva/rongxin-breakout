/**
 * 灯光：主光（投影）+ 点缀光池。
 *
 * 主光：
 *   一盏方向光，阴影贴图 2048（按画质档位），阴影范围跟随玩家、约 50 米见方。
 *   位置按阴影贴图的纹素对齐，避免玩家移动时阴影边缘抖动。
 *
 * 点缀光：
 *   「光池」—— 场景里固定数量的一组聚光 / 点光（总数不超过 10），按玩家所在区域切换到对应的一套参数。
 *   数量固定是为了不触发着色器重编译（灯的数量一变，材质就要重新编译）。
 *   切换时先淡出、再换位置、再淡入。
 *
 *   A 区：6 盏吊顶冷白聚光（每盏下方有可见的照亮范围）+ 闸门状态灯 + 橙色警示灯 + 控制台青色灯
 *   B 区：4 盏暖色聚光 + 熔池 2 盏橙色点光 + 警示灯
 *   C 区：4 盏暗青聚光 + 环形墙灯带 3 盏青色点光
 */

import * as THREE from 'three';
import { ZONE_TUNING } from './zoneTuning.js';
import {
  CEILING_LAMPS,
  POINT_LIGHTS,
  B_CEILING_LAMPS,
  B_POINT_LIGHTS,
  C_CEILING_LAMPS,
  C_POINT_LIGHTS,
  SHAFT,
} from '../level/plan.js';

const KEY_DISTANCE = 60;
const SET_FADE_TIME = 0.35;

/** 吊顶灯的聚光参数：下方要有一块看得见的照亮范围 */
function ceilingSpot(lamp, color, intensity) {
  return {
    x: lamp.x,
    // 灯具模型从 lamp.y 往下挂 1.3 米左右，光源放在灯具下方，灯具本体不会挡住自己
    y: lamp.y - 1.55,
    z: lamp.z,
    tx: lamp.x,
    ty: 0,
    tz: lamp.z,
    color,
    intensity,
    distance: 22,
    angle: 0.95,
    penumbra: 0.55,
    decay: 1.4,
  };
}

function pointLight(p) {
  return {
    x: p.x,
    y: p.y,
    z: p.z,
    color: p.color,
    intensity: p.intensity,
    distance: p.distance,
    decay: 1.6,
  };
}

/** 各区域的点缀光配置 */
export const ZONE_LIGHT_SETS = {
  A: {
    // 吊顶聚光故意压在主光之下：主光（keyIntensity 3.2）是唯一投影的大光源，
    // 聚光只负责在每盏灯下画出一块看得见的照亮范围。聚光若压过主光，
    // 主光投出的阴影就会被不投影的聚光冲淡，脚下只剩一层灰影。
    spots: CEILING_LAMPS.map((l) => ceilingSpot(l, 0xd8ecff, 66)),
    points: [
      { ...pointLight(POINT_LIGHTS.gate), id: 'gate' },
      { ...pointLight(POINT_LIGHTS.warn), id: 'warn' },
      { ...pointLight(POINT_LIGHTS.console), id: 'console' },
    ],
  },
  B: {
    spots: B_CEILING_LAMPS.map((l) => ceilingSpot(l, 0xffb070, 90)),
    points: [
      { ...pointLight(B_POINT_LIGHTS.poolA), id: 'poolA' },
      { ...pointLight(B_POINT_LIGHTS.poolB), id: 'poolB' },
      { ...pointLight(B_POINT_LIGHTS.warn), id: 'warn' },
    ],
  },
  C: {
    spots: C_CEILING_LAMPS.map((l) => ceilingSpot(l, 0x7fe6f0, 70)),
    points: [
      { ...pointLight(C_POINT_LIGHTS.stripW), id: 'stripW' },
      { ...pointLight(C_POINT_LIGHTS.stripE), id: 'stripE' },
      { ...pointLight(C_POINT_LIGHTS.stripN), id: 'stripN' },
    ],
  },
};

/** 通道沿用前一区的灯：AB 用 A，BC 用 B */
export function lightSetIdFor(zone) {
  if (!zone) return 'A';
  if (zone.kind === 'corridor') return zone.id === 'BC' ? 'B' : 'A';
  return ZONE_LIGHT_SETS[zone.id] ? zone.id : 'A';
}

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {object} options.quality 画质档位
 */
export function createLighting({ scene, quality }) {
  // ── 主光 ──
  const key = new THREE.DirectionalLight(0xffffff, 2);
  key.name = 'keyLight';
  const shadowsOn = quality.shadowMapSize > 0;
  key.castShadow = shadowsOn;
  if (shadowsOn) {
    const size = quality.shadowMapSize;
    const half = (quality.shadowRange || 50) / 2;
    key.shadow.mapSize.set(size, size);
    const cam = key.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = 1;
    cam.far = KEY_DISTANCE * 2;
    cam.updateProjectionMatrix();
    // 2048 贴图覆盖 50 米 → 每个纹素约 2.4 厘米；bias 压条纹，normalBias 防漏光
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.045;
    key.shadow.radius = 2.5;
  }
  scene.add(key, key.target);

  // ── 点缀光池 ──
  const spots = [];
  for (let i = 0; i < quality.accentSpots; i++) {
    const light = new THREE.SpotLight(0xffffff, 0, 20, 0.9, 0.5, 1.4);
    light.name = `accentSpot${i}`;
    if (i < quality.accentShadowLights && shadowsOn) {
      light.castShadow = true;
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.camera.near = 0.5;
      light.shadow.camera.far = 26;
      light.shadow.bias = -0.0006;
      light.shadow.normalBias = 0.03;
      light.shadow.radius = 3;
    }
    scene.add(light, light.target);
    spots.push({ light, spec: null, base: 0 });
  }
  const points = [];
  for (let i = 0; i < quality.accentPoints; i++) {
    const light = new THREE.PointLight(0xffffff, 0, 10, 1.6);
    light.name = `accentPoint${i}`;
    scene.add(light);
    points.push({ light, spec: null, base: 0, id: null });
  }

  let activeSetId = null;
  let pendingSetId = null;
  let fade = 0; // 0 = 全灭，1 = 全亮
  let fadeDir = 1;

  /** 闸门状态灯的颜色（由逻辑层闸门状态驱动） */
  const gateColor = new THREE.Color(POINT_LIGHTS.gate.color);
  let gateColorTarget = new THREE.Color(POINT_LIGHTS.gate.color);

  function applySet(setId) {
    const set = ZONE_LIGHT_SETS[setId];
    if (!set) return;
    activeSetId = setId;
    for (let i = 0; i < spots.length; i++) {
      const slot = spots[i];
      const spec = set.spots[i] || null;
      slot.spec = spec;
      slot.base = spec ? spec.intensity : 0;
      if (!spec) {
        slot.light.intensity = 0;
        continue;
      }
      slot.light.position.set(spec.x, spec.y, spec.z);
      slot.light.target.position.set(spec.tx, spec.ty, spec.tz);
      slot.light.target.updateMatrixWorld();
      slot.light.color.set(spec.color);
      slot.light.distance = spec.distance;
      slot.light.angle = spec.angle;
      slot.light.penumbra = spec.penumbra;
      slot.light.decay = spec.decay;
    }
    for (let i = 0; i < points.length; i++) {
      const slot = points[i];
      const spec = set.points[i] || null;
      slot.spec = spec;
      slot.base = spec ? spec.intensity : 0;
      slot.id = spec ? spec.id : null;
      if (!spec) {
        slot.light.intensity = 0;
        continue;
      }
      slot.light.position.set(spec.x, spec.y, spec.z);
      slot.light.color.set(spec.color);
      slot.light.distance = spec.distance;
      slot.light.decay = spec.decay;
    }
  }

  /** 立刻切到某一套（初始化 / 截图场景用） */
  function setZoneNow(zone) {
    const id = lightSetIdFor(zone);
    pendingSetId = null;
    applySet(id);
    fade = 1;
    fadeDir = 1;
  }

  const _dir = new THREE.Vector3();
  const _texel = new THREE.Vector3();

  return {
    key,
    spots,
    points,

    /** 立即切换（不做淡入淡出） */
    setZoneNow,

    /** 闸门状态灯：开 = 青色，关 = 红色 */
    setGateOpen(open) {
      gateColorTarget = new THREE.Color(open ? POINT_LIGHTS.gate.color : 0xff3b2f);
    },

    /**
     * @param {number} dt
     * @param {{id: string, kind: string}} zone 玩家所在区域
     * @param {THREE.Vector3} focus 阴影跟随的目标点（玩家位置）
     * @param {object} tuning 当前插值后的区域氛围参数
     */
    update(dt, zone, focus, tuning) {
      // ── 区域切换：淡出 → 换参数 → 淡入 ──
      const wantId = lightSetIdFor(zone);
      if (wantId !== activeSetId && pendingSetId !== wantId) {
        pendingSetId = wantId;
        fadeDir = -1;
      }
      if (fadeDir < 0) {
        fade = Math.max(0, fade - dt / SET_FADE_TIME);
        if (fade === 0) {
          applySet(pendingSetId);
          pendingSetId = null;
          fadeDir = 1;
        }
      } else if (fade < 1) {
        fade = Math.min(1, fade + dt / SET_FADE_TIME);
      }

      // 闸门状态灯颜色平滑过渡
      gateColor.lerp(gateColorTarget, Math.min(1, dt * 6));

      for (const slot of spots) {
        slot.light.intensity = slot.base * fade;
      }
      for (const slot of points) {
        slot.light.intensity = slot.base * fade;
        if (slot.id === 'gate') slot.light.color.copy(gateColor);
      }

      // ── 主光：方向、颜色、强度来自区域氛围；阴影相机跟随玩家 ──
      _dir.set(tuning.keyDir[0], tuning.keyDir[1], tuning.keyDir[2]).normalize();
      key.color.setRGB(tuning.keyColor[0], tuning.keyColor[1], tuning.keyColor[2]);
      key.intensity = tuning.keyIntensity;

      if (shadowsOn) {
        // 阴影相机跟着玩家走；按纹素对齐，移动时阴影边缘不抖
        const texelWorld = (quality.shadowRange || 50) / quality.shadowMapSize;
        _texel.set(
          Math.round(focus.x / texelWorld) * texelWorld,
          0,
          Math.round(focus.z / texelWorld) * texelWorld,
        );
        key.target.position.copy(_texel);
        key.position.copy(_texel).addScaledVector(_dir, KEY_DISTANCE);
      } else {
        key.target.position.set(focus.x, 0, focus.z);
        key.position.set(focus.x, 0, focus.z).addScaledVector(_dir, KEY_DISTANCE);
      }
      key.target.updateMatrixWorld();
    },

    /** 当前实际生效的聚光 / 点光数量（调试与报告用） */
    activeCounts() {
      let s = 0;
      let p = 0;
      for (const slot of spots) if (slot.base > 0) s += 1;
      for (const slot of points) if (slot.base > 0) p += 1;
      return { spots: s, points: p, total: s + p };
    },

    dispose() {
      scene.remove(key, key.target);
      key.dispose();
      for (const slot of spots) {
        scene.remove(slot.light, slot.light.target);
        slot.light.dispose();
      }
      for (const slot of points) {
        scene.remove(slot.light);
        slot.light.dispose();
      }
    },
  };
}

/** 吊顶灯在地面上的照亮半径（给光柱和贴花用） */
export function lampFloorRadius() {
  return SHAFT.bottomRadius;
}
