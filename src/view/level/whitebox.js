/**
 * 表现层：按关卡数据生成白盒几何体（步骤 1 的外观）。
 *
 * 只读 level 数据，不改任何规则数据。全部用基础几何体 + 纯色材质，
 * 不加载任何外部模型 / 贴图 / 字体 / 音频。
 *
 * 步骤 2 起它只在 ?whitebox=1 时使用，留作对比镜头。
 */

import * as THREE from 'three';
import { CONFIG } from '../../sim/config.js';

/** 白盒配色 */
export const COLORS = {
  background: 0x161d29,
  ground: 0x2b2f36,
  grid: 0x454b55,
  wall: 0xc2c7cf,
  cover: 0xa9afb8,
  pillar: 0xc2c7cf,
  lowwall: 0x98a0aa,
  hazard: 0xff7a1a,
  gateFrame: 0x1fd0e0,
  gateDoor: 0xd0453a,
};

const GRID_STEP = CONFIG.visuals.gridStep;
const GRID_Y = 0.012;
const HAZARD_Y = 0.02;

function lambert(color, emissive = 0x000000, emissiveIntensity = 1) {
  return new THREE.MeshLambertMaterial({ color, emissive, emissiveIntensity });
}

/** 矩形区域的 1 米网格线 */
function rectGridLines(minX, maxX, minZ, maxZ, out) {
  const startX = Math.ceil(minX / GRID_STEP) * GRID_STEP;
  for (let x = startX; x <= maxX + 1e-6; x += GRID_STEP) {
    out.push(x, GRID_Y, minZ, x, GRID_Y, maxZ);
  }
  const startZ = Math.ceil(minZ / GRID_STEP) * GRID_STEP;
  for (let z = startZ; z <= maxZ + 1e-6; z += GRID_STEP) {
    out.push(minX, GRID_Y, z, maxX, GRID_Y, z);
  }
}

/** 圆形区域的 1 米网格线（只画落在圆内的那一段） */
function circleGridLines(cx, cz, r, out) {
  const startX = Math.ceil((cx - r) / GRID_STEP) * GRID_STEP;
  for (let x = startX; x <= cx + r + 1e-6; x += GRID_STEP) {
    const dx = x - cx;
    const half = Math.sqrt(Math.max(0, r * r - dx * dx));
    if (half < 0.05) continue;
    out.push(x, GRID_Y, cz - half, x, GRID_Y, cz + half);
  }
  const startZ = Math.ceil((cz - r) / GRID_STEP) * GRID_STEP;
  for (let z = startZ; z <= cz + r + 1e-6; z += GRID_STEP) {
    const dz = z - cz;
    const half = Math.sqrt(Math.max(0, r * r - dz * dz));
    if (half < 0.05) continue;
    out.push(cx - half, GRID_Y, z, cx + half, GRID_Y, z);
  }
  // 圆周
  const segments = 96;
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    out.push(
      cx + Math.sin(a0) * r,
      GRID_Y,
      cz + Math.cos(a0) * r,
      cx + Math.sin(a1) * r,
      GRID_Y,
      cz + Math.cos(a1) * r,
    );
  }
}

function boxMesh(c, material) {
  const w = c.maxX - c.minX;
  const h = c.y1 - c.y0;
  const d = c.maxZ - c.minZ;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set((c.minX + c.maxX) / 2, (c.y0 + c.y1) / 2, (c.minZ + c.maxZ) / 2);
  return mesh;
}

function cylMesh(c, material) {
  const h = c.y1 - c.y0;
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(c.r, c.r, h, 28), material);
  mesh.position.set(c.x, (c.y0 + c.y1) / 2, c.z);
  return mesh;
}

/**
 * @param {object} level 关卡数据
 * @returns {{group: THREE.Group, setGate: (id: string, open: boolean) => void, dispose: () => void}}
 */
export function createWhiteboxLevel(level) {
  const group = new THREE.Group();
  group.name = 'level';

  const materials = {
    ground: lambert(COLORS.ground),
    wall: lambert(COLORS.wall),
    cover: lambert(COLORS.cover),
    pillar: lambert(COLORS.pillar),
    lowwall: lambert(COLORS.lowwall),
    hazard: lambert(COLORS.hazard, 0x7a2c00, 0.9),
    gateFrame: lambert(COLORS.gateFrame, 0x0b5a63, 0.8),
    gateDoor: lambert(COLORS.gateDoor, 0x5a1410, 0.6),
  };
  const gridMaterial = new THREE.LineBasicMaterial({ color: COLORS.grid });

  // ── 地面 + 1 米网格线 ──
  const gridPositions = [];

  for (const zone of Object.values(level.zones)) {
    if (zone.shape === 'rect') {
      const w = zone.maxX - zone.minX;
      const d = zone.maxZ - zone.minZ;
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, d), materials.ground);
      plane.rotation.x = -Math.PI / 2;
      plane.position.set((zone.minX + zone.maxX) / 2, 0, (zone.minZ + zone.maxZ) / 2);
      plane.receiveShadow = true;
      group.add(plane);
      rectGridLines(zone.minX, zone.maxX, zone.minZ, zone.maxZ, gridPositions);
    } else {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(zone.r, 96), materials.ground);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(zone.cx, 0, zone.cz);
      disc.receiveShadow = true;
      group.add(disc);
      circleGridLines(zone.cx, zone.cz, zone.r, gridPositions);
    }
  }

  for (const corridor of level.corridors) {
    const w = corridor.maxX - corridor.minX;
    const d = corridor.maxZ - corridor.minZ;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, d), materials.ground);
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(
      (corridor.minX + corridor.maxX) / 2,
      0,
      (corridor.minZ + corridor.maxZ) / 2,
    );
    plane.receiveShadow = true;
    group.add(plane);
    rectGridLines(corridor.minX, corridor.maxX, corridor.minZ, corridor.maxZ, gridPositions);
  }

  const gridGeometry = new THREE.BufferGeometry();
  gridGeometry.setAttribute('position', new THREE.Float32BufferAttribute(gridPositions, 3));
  group.add(new THREE.LineSegments(gridGeometry, gridMaterial));

  // ── 熔池危险区（橙色地面标记，本步不做伤害） ──
  for (const hazard of level.hazards) {
    const w = hazard.maxX - hazard.minX;
    const d = hazard.maxZ - hazard.minZ;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), materials.hazard);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(
      (hazard.minX + hazard.maxX) / 2,
      HAZARD_Y,
      (hazard.minZ + hazard.maxZ) / 2,
    );
    mesh.receiveShadow = true;
    mesh.name = `hazard:${hazard.id}`;
    group.add(mesh);
  }

  // ── 墙、掩体、圆柱、矮墙 ──
  for (const c of level.colliders) {
    const material = materials[c.kind] || materials.wall;
    const mesh = c.type === 'box' ? boxMesh(c, material) : cylMesh(c, material);
    mesh.name = c.id;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // ── 闸门：青色门框 + 门板（打开时不显示） ──
  const doors = new Map();
  for (const gate of level.gates) {
    for (const part of gate.frame) {
      const mesh = boxMesh(part, materials.gateFrame);
      mesh.name = part.id;
      mesh.castShadow = true;
      group.add(mesh);
    }
    const door = boxMesh(gate.door, materials.gateDoor);
    door.name = gate.door.id;
    door.castShadow = true;
    door.visible = !gate.open;
    group.add(door);
    doors.set(gate.id, door);
  }

  return {
    group,
    /** 按逻辑层的闸门状态显示 / 隐藏门板 */
    setGate(id, open) {
      const door = doors.get(id);
      if (door) door.visible = !open;
    },
    dispose() {
      group.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
      });
      for (const material of Object.values(materials)) material.dispose();
      gridMaterial.dispose();
    },
  };
}
