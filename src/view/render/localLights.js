import { ShaderChunk } from 'three';

// 点缀灯和闪光灯必须保留固定池大小。提前跳过零强度或范围外的光源，
// 让无效光源避开距离衰减、BRDF 与骨骼网格同样使用的 PBR 计算。
const localVector = /vec3 lVector = (pointLight|spotLight)\.position - geometryPosition;/g;
const direct = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';

const localParameters = ShaderChunk.lights_pars_begin.replace(localVector, (line, name) => `${line}
  float localDistanceSq = dot(lVector, lVector);
  if (${name}.color == vec3(0.0) ||
      (${name}.distance > 0.0 && localDistanceSq >= ${name}.distance * ${name}.distance)) {
    light.color = vec3(0.0);
    light.direction = vec3(0.0, 0.0, 1.0);
    light.visible = false;
    return;
  }
`);

let loopIndex = 0;
const lightLoops = ShaderChunk.lights_fragment_begin.replaceAll(direct, (line) =>
  loopIndex++ < 2 ? `if (directLight.visible) { ${line} }` : line,
);

export function skipUnlitFragments(shader) {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <lights_pars_begin>', localParameters)
    .replace('#include <lights_fragment_begin>', lightLoops);
}
