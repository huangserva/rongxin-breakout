/**
 * 画质档位。
 *
 * 三档：low / mid / high。默认 high；网址参数 ?fx=low|mid|high 强制指定；
 * 之后的设置界面会改成从存档里读，再调用 setQuality() 切换。
 *
 *   高：全部效果，阴影 2048，像素比上限 2；
 *   中：泛光半分辨率，阴影 1024，浮尘与粒子容量减半，像素比上限 1.5；
 *   低：关闭泛光、阴影、光柱和浮尘，像素比上限 1，但保留 PBR 材质与 HDRI 环境光。
 */

/** @typedef {'low'|'mid'|'high'} QualityId */

export const QUALITY_ORDER = ['low', 'mid', 'high'];

export const QUALITY = {
  low: {
    id: 'low',
    label: '低',
    pixelRatioMax: 1,
    /** 阴影贴图边长；0 表示不开阴影 */
    shadowMapSize: 0,
    /** 阴影范围（米）：阴影相机覆盖玩家周围这么大的方块 */
    shadowRange: 0,
    /** 泛光：null 表示关闭 */
    bloom: null,
    /** 渲染目标的多重采样数（抗锯齿）。三档统一用 FXAA 收尾，不再叠加 MSAA */
    msaaSamples: 0,
    /** 后期是否用 FXAA 收尾 */
    fxaa: true,
    /** 暗角与胶片颗粒 */
    grade: true,
    lightShafts: false,
    /** 浮尘粒子容量（对象池大小） */
    dustCount: 0,
    /** 同时生效的点缀光（不含主方向光）：聚光 + 点光，总数不超过 10 */
    accentSpots: 2,
    accentPoints: 2,
    /** 其中有几个聚光投影 */
    accentShadowLights: 0,
    /** 贴图各向异性过滤上限 */
    anisotropy: 2,
  },
  mid: {
    id: 'mid',
    label: '中',
    pixelRatioMax: 1.5,
    shadowMapSize: 1024,
    shadowRange: 50,
    bloom: { strength: 0.6, radius: 0.4, threshold: 0.9, resolutionScale: 0.5 },
    msaaSamples: 0,
    fxaa: true,
    grade: true,
    lightShafts: true,
    dustCount: 300,
    accentSpots: 4,
    accentPoints: 2,
    accentShadowLights: 0,
    anisotropy: 4,
  },
  high: {
    id: 'high',
    label: '高',
    pixelRatioMax: 2,
    /**
     * 阴影贴图边长。
     * 2048 时阴影相机覆盖 50 米见方，每米 41 像素；降到 1536 是每米 31 像素，
     * 阴影边缘从 2.4 厘米粗到 3.3 厘米，肉眼看不出差别，但阴影那一遍的填充量少了四成多。
     * 实测 B 区第 3 波混战（wave-fight）在 2048 下平均帧时间贴着 18 毫秒的线上下抖。
     */
    shadowMapSize: 1536,
    shadowRange: 50,
    bloom: { strength: 0.6, radius: 0.4, threshold: 0.9, resolutionScale: 0.55 }, // [ui-audio] 泛光低分辨率计算；主场景保留原分辨率。
    msaaSamples: 0,
    fxaa: true,
    grade: true,
    lightShafts: true,
    dustCount: 600,
    accentSpots: 6,
    accentPoints: 3,
    /** 步骤 4 起只有主光投射阴影：14 个带骨骼的敌人 + 弹丸特效时帧时间要稳在 18 毫秒以内 */
    accentShadowLights: 0,
    anisotropy: 8,
  },
};

/**
 * 解析网址参数里的画质档位。
 * @param {string|null|undefined} value 形如 "low" / "mid" / "high"
 * @returns {{id: QualityId, forced: boolean, invalid: boolean}}
 */
export function resolveQuality(value) {
  const raw = (value || '').trim().toLowerCase();
  if (raw === '') return { id: 'high', forced: false, invalid: false };
  if (QUALITY_ORDER.includes(raw)) return { id: /** @type {QualityId} */ (raw), forced: true, invalid: false };
  return { id: 'high', forced: false, invalid: true };
}
