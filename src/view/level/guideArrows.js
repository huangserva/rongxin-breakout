/**
 * 地面引导箭头：区域清空、闸门开启后，贴在地上的一串青色发光箭头，指向闸门。
 *
 * 一整条长带由着色器画出流动的人字纹（箭头朝闸门方向流动），贴地、加色、不写深度。
 * 只在「整备完成、闸门已开、还没走进下一区」这段时间显示；走进下一区后自动淡出。
 */

import * as THREE from 'three';

const VERTEX = /* glsl */ `
  varying vec2 vPos;
  void main() {
    vPos = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uLength;
  uniform float uAlpha;
  uniform vec3 uColor;
  varying vec2 vPos;
  void main() {
    // along：0 = 起点（区域里），1 = 终点（闸门）；across：0 = 中线，1 = 两侧边
    float along = 0.5 - vPos.y;
    float across = abs(vPos.x) * 2.0;
    // 人字纹：两侧比中线更靠后（+ across），尖端指向闸门；随时间整体往闸门方向流动
    float chevron = fract(along * uLength * 0.55 - uTime * 1.5 + across * 0.45);
    float band = smoothstep(0.0, 0.08, chevron) * (1.0 - smoothstep(0.38, 0.52, chevron));
    // 两侧收窄
    float taper = 1.0 - smoothstep(0.55, 1.0, across);
    float ends = smoothstep(0.0, 0.1, along) * (1.0 - smoothstep(0.9, 1.0, along));
    // 亮度压在「加色后不会过曝成白色」的范围内：箭头带贴地、又常和升级光环叠在一起，
    // 太亮的话整条带会糊成一片青白，看不出箭头形状
    float alpha = (band * 0.62 + 0.02) * taper * ends * uAlpha;
    gl_FragColor = vec4(uColor * (0.6 + 0.6 * band), clamp(alpha, 0.0, 1.0));
  }
`;

/** 引导箭头带宽（米） */
const WIDTH = 1.5;
/** 箭头从闸门前这么远开始铺（米） */
const REACH = 9.5;
/** 箭头停在闸门前这么远（米） */
const STOP = 0.9;

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {object} options.level 关卡静态数据（取闸门与区域中心的位置）
 */
export function createGuideArrows({ scene, level }) {
  const geometry = new THREE.PlaneGeometry(1, 1, 1, 1);
  geometry.rotateX(-Math.PI / 2);
  const uniforms = {
    uTime: { value: 0 },
    uLength: { value: 1 },
    uAlpha: { value: 0 },
    uColor: { value: new THREE.Color(0.05, 0.62, 0.78) },
  };
  const material = new THREE.ShaderMaterial({
    name: 'guideArrows',
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'guideArrows';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.visible = false;
  scene.add(mesh);

  /** 当前指向的闸门 id（null = 不显示） */
  let targetId = null;
  let alpha = 0;

  /** 区域中心（矩形区取中点，圆形区取圆心） */
  function zoneCenter(id) {
    const z = level.zones && level.zones[id];
    if (!z) return null;
    if (z.shape === 'circle') return { x: z.cx, z: z.cz };
    return { x: (z.minX + z.maxX) / 2, z: (z.minZ + z.maxZ) / 2 };
  }

  /** 通往下一区的闸门 */
  function gateToNext(zone) {
    for (const g of level.gates) {
      if (g.corridor && g.corridor.startsWith(zone)) return g;
    }
    return null;
  }

  return {
    mesh,

    /**
     * @param {number} dt
     * @param {object} state 逻辑层状态快照
     */
    update(dt, state) {
      const d = state && state.director;
      let wantId = null;
      if (d && d.enabled && d.phase === 'travel' && d.zone) {
        const gate = gateToNext(d.zone);
        if (gate) wantId = gate.id;
      }
      if (wantId !== targetId) {
        targetId = wantId;
        if (wantId) {
          const gate = level.gates.find((g) => g.id === wantId);
          const center = zoneCenter(d.zone);
          if (gate && center) {
            // 闸门中心：门板碰撞盒的中心
            const gx = (gate.door.minX + gate.door.maxX) / 2;
            const gz = (gate.door.minZ + gate.door.maxZ) / 2;
            let dx = gx - center.x;
            let dz = gz - center.z;
            const len = Math.hypot(dx, dz) || 1;
            dx /= len;
            dz /= len;
            const length = REACH - STOP;
            // 几何体的 -Z 半边是「前方」：起点在闸门前 REACH 米，整体往闸门方向平移半个长度
            const midX = gx - dx * (STOP + length / 2);
            const midZ = gz - dz * (STOP + length / 2);
            mesh.position.set(midX, 0.035, midZ);
            // 让几何体的 -Z 对准 (dx, dz)：yaw = 0 时 -Z = (0, -1)
            mesh.rotation.y = Math.atan2(-dx, -dz);
            mesh.scale.set(WIDTH, 1, length);
            uniforms.uLength.value = length;
          }
        }
      }
      alpha += ((targetId ? 1 : 0) - alpha) * (1 - Math.exp(-(targetId ? 5 : 9) * dt));
      if (Math.abs((targetId ? 1 : 0) - alpha) < 0.003) alpha = targetId ? 1 : 0;
      uniforms.uAlpha.value = alpha;
      uniforms.uTime.value += dt;
      mesh.visible = alpha > 0.004;
    },

    /** 当前指向的闸门 id（截图报告用） */
    target: () => targetId,

    clear() {
      targetId = null;
      alpha = 0;
      uniforms.uAlpha.value = 0;
      mesh.visible = false;
    },

    dispose() {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}
