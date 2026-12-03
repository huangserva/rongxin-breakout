export function createCinematic() {
  let lastMode = '';
  let time = 0;
  const camera = {};
  return (state, mode, dt, aspect) => {
    if (mode !== lastMode) {
      time = 0;
      lastMode = mode;
    }
    if (!mode) return state;
    time += dt;
    const victory = mode === 'victory';
    // 通关镜头使用核心井固定的安全站位，避开战斗结束时的掩体和井口。
    const p = victory ? { ...state.player, x: 1, prevX: 1, z: -87, prevZ: -87,
      yaw: Math.PI - 0.3, prevYaw: Math.PI - 0.3, speed: 0 } : state.player;
    const death = mode === 'death';
    const angle = death ? p.yaw + 0.48 + Math.min(time * 0.12, 0.45)
      : (victory ? -0.34 : -0.57) + Math.sin(time * 0.23) * 0.40;
    const distance = death ? 2.8 + 2 * (1 - Math.exp(-time * 0.65)) : 3.9;
    const side = Math.sin(angle);
    const front = Math.cos(angle);
    const offset = Math.min(aspect, 2) * (death ? 0.48 : 0.64);
    Object.assign(camera, {
      x: p.x + side * distance, y: death ? 1.65 + Math.min(time * 0.23, 0.6) : 1.17,
      z: p.z + front * distance, tx: p.x - front * offset,
      ty: death ? 0.7 : 1.04, tz: p.z + side * offset,
      fov: aspect < 1 ? 59 : 44, distance,
    });
    return {
      ...state, player: p, camera, cameraPrev: camera, presentation: mode,
      ...(victory ? { zone: { id: 'C', name: '核心井', kind: 'zone' }, entities: [], bolts: [] } : {}),
    };
  };
}
