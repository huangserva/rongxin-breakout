/**
 * 闸门：厚重的门框 + 闸板 + 状态灯 + 旋转警示灯。
 *
 * 状态灯读取逻辑层闸门的 open 状态：开 = 青色，关 = 红色，开合过程中 = 闪烁的琥珀色。
 * 门框是装饰（不参与碰撞）；闸板平时整块沉在地面以下（打开）或立在门洞里（关闭）。
 *
 * 机械动画（全部由 update(dt) 推进，不依赖 CSS / 定时器）：
 *   开门：先 0.14 秒「解锁」——闸板往上一顶；再用 1.5 秒沉进地面，全程带高频微颤；
 *   关门：闸板从地面升起，1.1 秒里先慢后快，最后一段砸到位，再抖 0.18 秒；
 *   开合期间两侧门柱顶上的警示灯旋转并闪烁。
 * 蒸汽喷出与低沉的机械声分别在 fx/runFx.js 与 audio/sfx.js 里，由逻辑层的 GATE_OPEN / GATE_CLOSE 事件驱动。
 *
 * 尺寸说明：
 *   逻辑层的门框碰撞盒在 x[-3.5,-3.02]，正好落在通道侧墙（x[-4,-3]）里面，
 *   所以外观上把门框往通道里凸出 0.12 米，保证看得见；这个凸出量在「贴合碰撞体 0.2 米」以内。
 *   门楣比逻辑层数据高（3.2 → 4.2 米）：门楣以上留空，相机从门洞穿过时不会穿模
 *   （相机最高约 4.3 米）。
 */

import * as THREE from 'three';
import { boxGeometry, StaticBatcher } from './geometry.js';

const POST_INNER = 2.88;
const POST_OUTER = 3.25;
const FRAME_HALF_DEPTH = 0.5;
const BEAM_TOP = 4.2;

/** 开门：解锁顶起的时间、沉入地面的时间（秒） */
const UNLOCK_TIME = 0.14;
const OPEN_TIME = 1.5;
/** 关门：升起的时间、砸到位后的余震时间（秒） */
const CLOSE_TIME = 1.1;
const SLAM_TIME = 0.18;
/** 开合期间闸板的微颤幅度（米） */
const VIBRATE = 0.012;
/** 警示灯颜色（琥珀）与状态灯颜色 */
const AMBER = 0xf2a51e;
const CYAN = 0x1fd0e0;
const RED = 0xff3b2f;

/**
 * @param {object} options
 * @param {object} options.level
 * @param {object} options.materials
 */
export function buildGates({ level, materials }) {
  const group = new THREE.Group();
  group.name = 'gates';

  const frameMaterial = materials.textured('brushedMetal', { color: 0x4a5562 });
  const doorMaterial = materials.textured('paintedMetal', { color: 0x5a6675 });
  const ribMaterial = materials.textured('brushedMetal', { color: 0x2c3540 });
  const stripeMaterial = materials.textured('paintedMetal', { color: 0xc9a227 });

  const doors = new Map();
  const lights = new Map();
  const owned = [];
  /** 每扇闸门一份动画状态：k = 0 关闭，1 完全打开（负值 = 往上顶） */
  const anim = new Map();

  // ── 警示灯：门柱顶上的小灯柱 + 两片交叉的加色光片（转起来就是一道扫来扫去的光）──
  const beaconGeometry = new THREE.CylinderGeometry(0.12, 0.15, 0.24, 12);
  const beamGeometry = new THREE.PlaneGeometry(2.2, 0.26);
  const beaconMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
  beaconMaterial.color.setRGB(2.6, 1.5, 0.35);
  const beamMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    blending: THREE.AdditiveBlending,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  beamMaterial.color.setRGB(1.9, 1.0, 0.2);
  owned.push(beaconMaterial, beamMaterial);
  /** 所有闸门共用的警示灯旋转体（转一次全部跟着转） */
  const beaconSpin = new THREE.Group();
  beaconSpin.name = 'gateBeacons';

  for (const gate of level.gates) {
    const z = gate.z;
    const doorBox = gate.door;
    const doorH = doorBox.y1;

    // ── 门框（静态，合并）──
    const frameBatch = new StaticBatcher();
    for (const sign of [-1, 1]) {
      const minX = sign > 0 ? POST_INNER : -POST_OUTER;
      const maxX = sign > 0 ? POST_OUTER : -POST_INNER;
      frameBatch.add(
        frameMaterial,
        boxGeometry(
          { minX, maxX, minY: 0, maxY: BEAM_TOP, minZ: z - FRAME_HALF_DEPTH, maxZ: z + FRAME_HALF_DEPTH },
          1.5,
          { skip: ['ny', 'py'] },
        ),
        null,
        true,
      );
    }
    frameBatch.add(
      frameMaterial,
      boxGeometry(
        { minX: -POST_OUTER, maxX: POST_OUTER, minY: doorH, maxY: BEAM_TOP, minZ: z - FRAME_HALF_DEPTH, maxZ: z + FRAME_HALF_DEPTH },
        1.5,
        { skip: ['py'] },
      ),
      null,
      true,
    );
    const frame = frameBatch.build({ name: `gate:${gate.id}:frame` });
    group.add(frame);

    // ── 闸板（关着才显示）──
    const doorBatch = new StaticBatcher();
    doorBatch.add(
      doorMaterial,
      boxGeometry(
        { minX: doorBox.minX, maxX: doorBox.maxX, minY: 0, maxY: doorH, minZ: doorBox.minZ, maxZ: doorBox.maxZ },
        2,
        { skip: ['ny', 'py'] },
      ),
      null,
      true,
    );
    // 横向加强筋
    for (const y of [0.7, 1.6, 2.5]) {
      doorBatch.add(
        ribMaterial,
        boxGeometry(
          { minX: doorBox.minX + 0.05, maxX: doorBox.maxX - 0.05, minY: y - 0.09, maxY: y + 0.09, minZ: doorBox.minZ - 0.05, maxZ: doorBox.maxZ + 0.05 },
          1.5,
        ),
        null,
        true,
      );
    }
    // 中缝的警示条
    doorBatch.add(
      stripeMaterial,
      boxGeometry(
        { minX: -0.16, maxX: 0.16, minY: 0.1, maxY: doorH - 0.1, minZ: doorBox.minZ - 0.03, maxZ: doorBox.maxZ + 0.03 },
        2,
      ),
      null,
      false,
    );
    const door = doorBatch.build({ name: `gate:${gate.id}:door` });
    door.visible = !gate.open;
    group.add(door);
    doors.set(gate.id, door);

    // ── 状态灯：门楣两面各一条 + 两侧门柱各一条 ──
    const lightMaterial = new THREE.MeshStandardMaterial({
      name: `gateLight:${gate.id}`,
      color: 0x05080a,
      emissive: 0x1fd0e0,
      emissiveIntensity: 3.2,
      roughness: 0.5,
      metalness: 0,
    });
    owned.push(lightMaterial);
    const lightBatch = new StaticBatcher();
    for (const side of [-1, 1]) {
      const zz = z + side * (FRAME_HALF_DEPTH + 0.02);
      lightBatch.add(
        lightMaterial,
        boxGeometry(
          { minX: -2.2, maxX: 2.2, minY: doorH + 0.42, maxY: doorH + 0.56, minZ: zz - 0.03, maxZ: zz + 0.03 },
          1,
        ),
        null,
        false,
      );
      for (const sign of [-1, 1]) {
        lightBatch.add(
          lightMaterial,
          boxGeometry(
            {
              minX: sign > 0 ? POST_INNER - 0.04 : -POST_INNER - 0.02,
              maxX: sign > 0 ? POST_INNER + 0.02 : -POST_INNER + 0.04,
              minY: 1.2,
              maxY: 2.6,
              minZ: zz - 0.03,
              maxZ: zz + 0.03,
            },
            1,
          ),
          null,
          false,
        );
      }
    }
    const light = lightBatch.build({ name: `gate:${gate.id}:light` });
    group.add(light);
    lights.set(gate.id, { material: lightMaterial, open: gate.open });
    setLightColor(lightMaterial, gate.open);

    // ── 警示灯：两侧门柱顶上各一个 ──
    const beacons = new THREE.Group();
    beacons.name = `gate:${gate.id}:beacons`;
    for (const sign of [-1, 1]) {
      const lamp = new THREE.Mesh(beaconGeometry, beaconMaterial);
      lamp.name = 'gateBeaconLamp';
      lamp.position.set(sign * (POST_INNER + POST_OUTER) * 0.5, BEAM_TOP + 0.09, z);
      lamp.castShadow = false;
      lamp.receiveShadow = false;
      beacons.add(lamp);
      const spinner = new THREE.Group();
      spinner.name = 'gateBeaconBeam';
      spinner.position.copy(lamp.position);
      for (const rotY of [0, Math.PI / 2]) {
        const beam = new THREE.Mesh(beamGeometry, beamMaterial);
        beam.rotation.y = rotY;
        beam.castShadow = false;
        beam.receiveShadow = false;
        beam.renderOrder = 6;
        spinner.add(beam);
      }
      beacons.add(spinner);
    }
    beacons.visible = false;
    group.add(beacons);

    anim.set(gate.id, {
      open: gate.open,
      /** 0 = 关闭，1 = 完全沉入地面；负值 = 往上顶 */
      k: gate.open ? 1 : 0,
      phase: 'idle',
      t: 0,
      doorH,
      beacons,
    });
    placeDoor(door, doorH, gate.open ? 1 : 0);
  }

  function setLightColor(material, open) {
    material.emissive.setHex(open ? CYAN : RED);
    material.emissiveIntensity = open ? 3.2 : 3.8;
  }

  /** 把闸板摆到 k（0 = 立在门洞里，1 = 沉进地面） */
  function placeDoor(door, doorH, k, vibrateX = 0) {
    // 留 1.5% 不沉到底：闸板顶面与地面共面会闪烁
    const sink = Math.min(0.985, Math.max(0, k));
    door.position.set(vibrateX, -doorH * (k < 0 ? k : sink), 0);
    door.visible = k < 0.985;
  }

  return {
    group,

    /**
     * 按逻辑层闸门状态开 / 合闸门（带动画）。
     * @param {string} id
     * @param {boolean} open
     * @param {boolean} [instant] true = 直接到位，不播动画（初始化 / 重开时用）
     */
    setGate(id, open, instant = false) {
      const a = anim.get(id);
      if (!a) return;
      const door = doors.get(id);
      const light = lights.get(id);
      if (a.open === open && a.phase === 'idle') return;
      a.open = open;
      if (instant) {
        a.phase = 'idle';
        a.t = 0;
        a.k = open ? 1 : 0;
        a.beacons.visible = false;
        placeDoor(door, a.doorH, a.k);
        if (light) setLightColor(light.material, open);
        return;
      }
      // 已经在往这个方向动就不打断；半路改方向就从当前高度接着走
      a.phase = open ? 'opening' : 'closing';
      a.t = 0;
      a.startK = a.k;
      a.beacons.visible = true;
    },

    /**
     * 推进闸门动画（每帧调用）。
     * @param {number} dt 这一帧经过的时间（秒）
     */
    update(dt) {
      let anyMoving = false;
      for (const [id, a] of anim) {
        if (a.phase === 'idle') continue;
        const door = doors.get(id);
        const light = lights.get(id);
        a.t += dt;
        anyMoving = true;

        if (a.phase === 'opening') {
          const from = a.startK ?? 0;
          if (a.t < UNLOCK_TIME && from < 0.05) {
            // 解锁：闸板往上一顶再落回原位
            const u = a.t / UNLOCK_TIME;
            a.k = -0.02 * Math.sin(u * Math.PI);
          } else {
            const u = Math.min(1, Math.max(0, a.t - (from < 0.05 ? UNLOCK_TIME : 0)) / OPEN_TIME);
            // 先慢后快再慢：读得出「很重」
            const ease = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
            a.k = from + (1 - from) * ease;
            if (u >= 1) {
              a.phase = 'idle';
              a.k = 1;
            }
          }
        } else if (a.phase === 'closing') {
          // 关门：从当前高度升起，先慢后快，最后一段砸到位
          const u = Math.min(1, a.t / CLOSE_TIME);
          const ease = u * u * u;
          a.k = (a.startK ?? 1) * (1 - ease);
          if (u >= 1) {
            a.k = 0;
            a.phase = 'slam';
            a.t = 0;
          }
        } else if (a.phase === 'slam') {
          // 砸到位后的余震
          if (a.t >= SLAM_TIME) {
            a.phase = 'idle';
            a.k = 0;
          }
        }

        const moving = a.phase !== 'idle';
        const vibrate = moving ? Math.sin(a.t * 78) * VIBRATE * (a.phase === 'slam' ? 2 : 1) : 0;
        placeDoor(door, a.doorH, a.k, vibrate);

        // 状态灯：开合过程中闪琥珀色
        if (light) {
          if (moving) {
            const on = Math.sin(a.t * Math.PI * 6) > 0;
            light.material.emissive.setHex(AMBER);
            light.material.emissiveIntensity = on ? 4.6 : 1.4;
          } else {
            setLightColor(light.material, a.open);
          }
        }
        if (!moving) a.beacons.visible = false;
      }
      if (anyMoving) beaconSpin.rotation.y += dt * 15;
      for (const a of anim.values()) {
        if (!a.beacons.visible) continue;
        for (const child of a.beacons.children) {
          if (child.name === 'gateBeaconBeam') child.rotation.y = beaconSpin.rotation.y;
        }
      }
    },

    /** 是否有闸门正在开合（截图报告用） */
    moving() {
      for (const a of anim.values()) if (a.phase !== 'idle') return true;
      return false;
    },

    dispose() {
      group.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
      });
      for (const m of owned) m.dispose();
    },
  };
}
