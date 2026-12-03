/**
 * 闸门：厚重的门框 + 闸板 + 状态灯。
 *
 * 状态灯读取逻辑层闸门的 open 状态：开 = 青色，关 = 红色。
 * 门框是装饰（不参与碰撞）；闸板在打开时隐藏。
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
  }

  function setLightColor(material, open) {
    material.emissive.set(open ? 0x1fd0e0 : 0xff3b2f);
    material.emissiveIntensity = open ? 3.2 : 3.8;
  }

  return {
    group,
    /** 按逻辑层闸门状态显示 / 隐藏闸板，并切换状态灯颜色 */
    setGate(id, open) {
      const door = doors.get(id);
      if (door) door.visible = !open;
      const light = lights.get(id);
      if (light && light.open !== open) {
        light.open = open;
        setLightColor(light.material, open);
      }
    },
    dispose() {
      group.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
      });
      for (const m of owned) m.dispose();
    },
  };
}
