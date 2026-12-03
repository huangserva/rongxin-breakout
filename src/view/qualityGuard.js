// 首次行动跳过加载与编译阶段后，只自动降一档。手动切换画质会关闭本次检测。
export function createQualityGuard() {
  let warmup = 1;
  let elapsed = 0;
  let frames = 0;
  let finished = false;
  return {
    cancel() { finished = true; },
    sample(dt, quality) {
      if (finished || quality === 'low' || !(dt > 0)) return null;
      if (warmup > 0) {
        warmup -= dt;
        return null;
      }
      elapsed += dt;
      frames += 1;
      if (elapsed < 3) return null;
      const fps = frames / elapsed;
      elapsed = 0;
      if (fps < 45) {
        finished = true;
        return quality === 'high' ? 'mid' : 'low';
      }
      frames = 0;
      return null;
    },
  };
}
