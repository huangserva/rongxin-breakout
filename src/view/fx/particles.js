/**
 * 粒子系统：实例化四边形 + 固定容量的对象池。
 *
 * 一个系统 = 1 次绘制调用。所有粒子共用同一张图集（fxAtlas.js）与同一份着色器：
 *   - 每个粒子一个槽位，槽位只复用、不新建；
 *   - 每帧在 CPU 上积分（重力、阻力、落地反弹），把还活着的粒子紧凑地写进实例缓冲；
 *   - 着色器按实例给的「中心 + 两条半轴」摆四边形，所以同一个系统里可以混用
 *     面向相机的光斑、沿速度方向拉长的火花、以及固定朝向的弹道 / 贴花。
 *
 * 混合模式两种：
 *   add   —— 加色（One / One）：火光、火星、火花、弹道、光斑。亮度高于 1 就会进泛光。
 *   alpha —— 普通半透明（One / OneMinusSrcAlpha，预乘）：烟、尘、弹痕。
 *
 * 这里只管「一个粒子从哪来、怎么动、什么时候消失」，不管什么事件该放什么粒子 ——
 * 那是 combatFx.js 的事。
 */

import * as THREE from 'three';

const VERT = /* glsl */ `
  attribute vec3 aCenter;
  attribute vec3 aAxisX;
  attribute vec3 aAxisY;
  attribute vec4 aColor;
  attribute vec4 aUvRect;
  attribute vec2 aFade;
  varying vec2 vUv;
  varying vec4 vColor;
  void main() {
    vec3 p = aCenter + aAxisX * position.x + aAxisY * position.y;
    vUv = aUvRect.xy + uv * aUvRect.zw;
    // 沿 v 方向（-axisY → +axisY）线性渐变：弹道用它做「头亮尾淡」
    float g = mix(aFade.x, aFade.y, uv.y);
    vColor = vec4(aColor.rgb, aColor.a * g);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const FRAG = /* glsl */ `
  uniform sampler2D uMap;
  varying vec2 vUv;
  varying vec4 vColor;
  void main() {
    vec4 t = texture2D(uMap, vUv);
    float a = t.a * vColor.a;
    if (a < 0.004) discard;
    // 预乘输出：加色与普通混合共用同一份片元着色器
    gl_FragColor = vec4(vColor.rgb * t.rgb * a, a);
  }
`;

const MODE_BILLBOARD = 0;
const MODE_VELOCITY = 1;
const MODE_FIXED = 2;

/** 粒子字段个数（SoA 布局，每字段一个 Float32Array） */
const FIELDS = [
  'x', 'y', 'z', 'vx', 'vy', 'vz',
  'age', 'life',
  'size', 'sizeEnd', 'stretch',
  'gravity', 'drag',
  'r', 'g', 'b', 'alpha',
  'fadeIn', 'fadeOutPow', 'fadeOutStart',
  'rot', 'rotSpeed',
  'ax', 'ay', 'az', 'bx', 'by', 'bz',
  'tail', 'head',
  'floorY',
  'len', 'lenEnd',
];

const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _v = new THREE.Vector3();
const _side = new THREE.Vector3();

/**
 * @param {object} options
 * @param {number} options.capacity 槽位数量（固定）
 * @param {object} options.atlas createFxAtlas 的结果
 * @param {'add'|'alpha'} [options.blending]
 * @param {boolean} [options.polygonOffset] 贴花用：往表面里收一点，避免和墙面抢深度
 * @param {number} [options.renderOrder]
 * @param {string} [options.name]
 */
export function createParticleSystem({ capacity, atlas, blending = 'add', polygonOffset = false, renderOrder = 8, name = 'particles' }) {
  const n = Math.max(1, capacity | 0);
  const data = {};
  for (const f of FIELDS) data[f] = new Float32Array(n);
  const alive = new Uint8Array(n);
  /** 刚生成、还没被 update 过的粒子：生成它的那一帧不老化（见 update） */
  const fresh = new Uint8Array(n);
  const mode = new Uint8Array(n);
  /** 每个槽位用的是图集里的哪一格（UV 矩形） */
  const rects = new Array(n);
  let cursor = 0;
  let activeCount = 0;

  // ── 实例缓冲 ──
  const base = new THREE.PlaneGeometry(2, 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = base.index;
  geometry.setAttribute('position', base.attributes.position);
  geometry.setAttribute('uv', base.attributes.uv);
  const attrCenter = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
  const attrAxisX = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
  const attrAxisY = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
  const attrColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
  const attrUvRect = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
  const attrFade = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2);
  for (const a of [attrCenter, attrAxisX, attrAxisY, attrColor, attrUvRect, attrFade]) {
    a.setUsage(THREE.DynamicDrawUsage);
  }
  geometry.setAttribute('aCenter', attrCenter);
  geometry.setAttribute('aAxisX', attrAxisX);
  geometry.setAttribute('aAxisY', attrAxisY);
  geometry.setAttribute('aColor', attrColor);
  geometry.setAttribute('aUvRect', attrUvRect);
  geometry.setAttribute('aFade', attrFade);
  geometry.instanceCount = 0;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const material = new THREE.ShaderMaterial({
    name: `${name}:material`,
    uniforms: { uMap: { value: atlas.texture } },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    /**
     * 必须双面：固定朝向的粒子（弹道、枪口火焰、贴花）的两根轴是
     * 「侧向量 × 方向」，叉积出来的面法线正好背对相机，单面渲染会整片被剔除。
     */
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: blending === 'add' ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
    fog: false,
    polygonOffset,
    polygonOffsetFactor: polygonOffset ? -4 : 0,
    polygonOffsetUnits: polygonOffset ? -4 : 0,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = renderOrder;
  mesh.visible = false;

  function write(i, o) {
    const d = data;
    // o.rect：直接给一块子矩形（图集里的 subRect），不指定就按格子名取整格
    const rect = o.rect || atlas.rectOf(o.cell || 'star');
    // 贴图的灰度与 alpha 携带同一份形状信息，相乘等于平方衰减；
    // 除以图集量出的有效亮度系数，o.r/g/b 就是屏幕上的实际亮度。
    const gain = rect.gain || 1;
    d.x[i] = o.x ?? 0;
    d.y[i] = o.y ?? 0;
    d.z[i] = o.z ?? 0;
    d.vx[i] = o.vx ?? 0;
    d.vy[i] = o.vy ?? 0;
    d.vz[i] = o.vz ?? 0;
    d.age[i] = 0;
    d.life[i] = o.life ?? 0.3;
    d.size[i] = o.size ?? 0.1;
    d.sizeEnd[i] = o.sizeEnd ?? d.size[i];
    d.stretch[i] = o.stretch ?? 0;
    d.gravity[i] = o.gravity ?? 0;
    d.drag[i] = o.drag ?? 0;
    d.r[i] = (o.r ?? 1) / gain;
    d.g[i] = (o.g ?? 1) / gain;
    d.b[i] = (o.b ?? 1) / gain;
    d.alpha[i] = o.alpha ?? 1;
    d.fadeIn[i] = o.fadeIn ?? 0;
    d.fadeOutPow[i] = o.fadeOutPow ?? 1;
    d.fadeOutStart[i] = o.fadeOutStart ?? 0;
    d.rot[i] = o.rot ?? 0;
    d.rotSpeed[i] = o.rotSpeed ?? 0;
    d.ax[i] = o.ax ?? 1;
    d.ay[i] = o.ay ?? 0;
    d.az[i] = o.az ?? 0;
    d.bx[i] = o.bx ?? 0;
    d.by[i] = o.by ?? 1;
    d.bz[i] = o.bz ?? 0;
    d.tail[i] = o.tail ?? 1;
    d.head[i] = o.head ?? 1;
    d.floorY[i] = o.floorY ?? -1e9;
    d.len[i] = o.len ?? 1;
    d.lenEnd[i] = o.lenEnd ?? d.len[i];
    mode[i] = o.mode === 'velocity' ? MODE_VELOCITY : o.mode === 'fixed' ? MODE_FIXED : MODE_BILLBOARD;
    rects[i] = rect;
    alive[i] = 1;
    fresh[i] = 1;
  }

  return {
    mesh,
    capacity: n,

    /**
     * 申请一个空闲槽位并写入粒子；池满时返回 -1（直接丢弃，不覆盖还活着的粒子）。
     * @returns {number} 槽位号
     */
    spawn(o) {
      for (let k = 0; k < n; k++) {
        const i = (cursor + k) % n;
        if (!alive[i]) {
          write(i, o);
          cursor = (i + 1) % n;
          return i;
        }
      }
      return -1;
    },

    /**
     * 指定槽位写入（弹痕贴花用它做「满 64 个就覆盖最老的」循环复用）。
     * @param {number} i 槽位号
     */
    spawnAt(i, o) {
      if (i < 0 || i >= n) return -1;
      write(i, o);
      return i;
    },

    /** 立刻清空全部粒子 */
    clear() {
      alive.fill(0);
      fresh.fill(0);
      geometry.instanceCount = 0;
      mesh.visible = false;
      activeCount = 0;
    },

    /**
     * 让指定槽位的粒子提前结束：直接跳到寿命末尾的淡出段（留 12% 的寿命走淡出）。
     * 用来在事件被取消时立刻收掉还在亮的特效 —— 例如炮手被脉冲雷眩晕，
     * 它那条固定时长的红色预警线必须马上灭掉，否则玩家会以为还要挨一枪。
     * @param {number} i spawn() 返回的槽位号
     * @returns {boolean} 是否真的改到了（槽位无效或粒子已死时返回 false）
     */
    expire(i) {
      if (!(i >= 0 && i < n) || !alive[i]) return false;
      const tail = data.life[i] * 0.12;
      if (data.age[i] < data.life[i] - tail) data.age[i] = data.life[i] - tail;
      return true;
    },

    /** 当前活着的粒子数 */
    get active() {
      return activeCount;
    },

    /**
     * @param {number} dt
     * @param {THREE.Camera} camera
     */
    update(dt, camera) {
      const e = camera.matrixWorld.elements;
      _right.set(e[0], e[1], e[2]);
      _up.set(e[4], e[5], e[6]);
      _camPos.set(e[12], e[13], e[14]);

      const c = attrCenter.array;
      const ax = attrAxisX.array;
      const ay = attrAxisY.array;
      const col = attrColor.array;
      const uv = attrUvRect.array;
      const fd = attrFade.array;
      const d = data;
      let w = 0;

      for (let i = 0; i < n; i++) {
        if (!alive[i]) continue;
        // 刚生成的粒子在生成它的这一帧不老化、不位移：
        // 事件是在推进逻辑之后、渲染之前分发的，如果这一帧就按整帧 dt 老化，
        // 枪口火焰（0.05 秒）、瞬时光斑这类短命特效会凭空少掉一整帧的寿命。
        // （必须用独立标记：不能拿 age === 0 判断，否则这一帧写回 age = 0，
        //   下一帧又会被当成刚生成，粒子就永远停在原地。）
        const isFresh = fresh[i] === 1;
        fresh[i] = 0;
        const age = isFresh ? 0 : d.age[i] + dt;
        const life = d.life[i];
        if (age >= life) {
          alive[i] = 0;
          continue;
        }
        d.age[i] = age;

        // ── 积分 ──
        if (!isFresh) {
          const drag = d.drag[i];
          if (drag > 0) {
            const k = Math.max(0, 1 - drag * dt);
            d.vx[i] *= k;
            d.vy[i] *= k;
            d.vz[i] *= k;
          }
          d.vy[i] -= d.gravity[i] * dt;
          d.x[i] += d.vx[i] * dt;
          d.y[i] += d.vy[i] * dt;
          d.z[i] += d.vz[i] * dt;
          const floorY = d.floorY[i];
          if (d.y[i] < floorY && d.vy[i] < 0) {
            d.y[i] = floorY;
            d.vy[i] = -d.vy[i] * 0.35;
            d.vx[i] *= 0.6;
            d.vz[i] *= 0.6;
          }
        }

        const t = age / life;
        const size = d.size[i] + (d.sizeEnd[i] - d.size[i]) * t;
        const fadeIn = d.fadeIn[i];
        let a = d.alpha[i];
        if (fadeIn > 0 && t < fadeIn) a *= t / fadeIn;
        const fadeStart = d.fadeOutStart[i];
        if (t > fadeStart) {
          const out = (1 - t) / (1 - fadeStart);
          a *= d.fadeOutPow[i] === 1 ? out : Math.pow(out, d.fadeOutPow[i]);
        }
        if (!isFresh) d.rot[i] += d.rotSpeed[i] * dt;

        // ── 写实例 ──
        const w3 = w * 3;
        c[w3] = d.x[i];
        c[w3 + 1] = d.y[i];
        c[w3 + 2] = d.z[i];

        const m = mode[i];
        if (m === MODE_BILLBOARD) {
          const cr = Math.cos(d.rot[i]);
          const sr = Math.sin(d.rot[i]);
          ax[w3] = (_right.x * cr + _up.x * sr) * size;
          ax[w3 + 1] = (_right.y * cr + _up.y * sr) * size;
          ax[w3 + 2] = (_right.z * cr + _up.z * sr) * size;
          ay[w3] = (_up.x * cr - _right.x * sr) * size;
          ay[w3 + 1] = (_up.y * cr - _right.y * sr) * size;
          ay[w3 + 2] = (_up.z * cr - _right.z * sr) * size;
        } else if (m === MODE_VELOCITY) {
          _v.set(d.vx[i], d.vy[i], d.vz[i]);
          const speed = _v.length();
          if (speed > 1e-5) _v.multiplyScalar(1 / speed);
          else _v.set(0, 1, 0);
          _side.set(_camPos.x - d.x[i], _camPos.y - d.y[i], _camPos.z - d.z[i]);
          _side.cross(_v);
          const sl = _side.length();
          if (sl > 1e-5) _side.multiplyScalar(1 / sl);
          else _side.copy(_right);
          // stretch 是「拖尾覆盖的运动时间」（秒）：半长 = 半宽 + stretch × 当前速度。
          // 之前写成 size × (1 + stretch × speed)，拉伸量被乘在 size 上，最多只有 1.2～1.3 倍，
          // 火花实际是个 2 像素的小点。
          const halfLen = size + d.stretch[i] * speed;
          ax[w3] = _side.x * size;
          ax[w3 + 1] = _side.y * size;
          ax[w3 + 2] = _side.z * size;
          ay[w3] = _v.x * halfLen;
          ay[w3 + 1] = _v.y * halfLen;
          ay[w3 + 2] = _v.z * halfLen;
        } else {
          // 固定朝向：size 缩放「宽度轴」，len 缩放「长度轴」—— 弹道越到后面越细但不变短
          const len = d.len[i] + (d.lenEnd[i] - d.len[i]) * t;
          ax[w3] = d.ax[i] * size;
          ax[w3 + 1] = d.ay[i] * size;
          ax[w3 + 2] = d.az[i] * size;
          ay[w3] = d.bx[i] * len;
          ay[w3 + 1] = d.by[i] * len;
          ay[w3 + 2] = d.bz[i] * len;
        }

        const w4 = w * 4;
        col[w4] = d.r[i];
        col[w4 + 1] = d.g[i];
        col[w4 + 2] = d.b[i];
        col[w4 + 3] = a;
        const r = rects[i];
        uv[w4] = r.u;
        uv[w4 + 1] = r.v;
        uv[w4 + 2] = r.w;
        uv[w4 + 3] = r.h;
        fd[w * 2] = d.tail[i];
        fd[w * 2 + 1] = d.head[i];
        w += 1;
      }

      activeCount = w;
      geometry.instanceCount = w;
      mesh.visible = w > 0;
      if (w > 0) {
        for (const [attr, itemSize] of [
          [attrCenter, 3],
          [attrAxisX, 3],
          [attrAxisY, 3],
          [attrColor, 4],
          [attrUvRect, 4],
          [attrFade, 2],
        ]) {
          if (typeof attr.clearUpdateRanges === 'function') {
            attr.clearUpdateRanges();
            attr.addUpdateRange(0, w * itemSize);
          }
          attr.needsUpdate = true;
        }
      }
    },

    dispose() {
      geometry.dispose();
      base.dispose();
      material.dispose();
    },
  };
}
