# CREDITS.md

《熔芯突围》使用的全部外部素材。每一项都注明：包名、作者、来源网址、许可（均为 CC0 1.0）、
本项目实际用了哪些文件、做了哪些修改。

- 素材纪律：**只使用明确标注 CC0 的外部素材**，来源限定为 Quaternius（quaternius.com 或 poly.pizza 上由
  Quaternius 发布且页面标注 CC0 的模型）、Kenney、ambientCG、Poly Haven，以及 three.js 仓库里的
  `RobotExpressive.glb`。不使用任何现有游戏的名称、角色、标志。
- 逐文件清单（路径 / 包 / 作者 / 许可 / 来源网址）见 `public/assets/manifest.json`，
  由 `npm run check:assets` 校验。
- 每个包的许可文件在 `public/assets/licenses/`。
- 计划用但没接入 / 下载失败的素材见 `docs/asset-report.md`。
- 代码生成的内容单列在本文件最后一节。

---

## 1. three.js RobotExpressive

| 项 | 内容 |
| --- | --- |
| 作者 | Tomás Laulhé（Quaternius）；Don McCurdy 修改 |
| 来源网址 | https://github.com/mrdoob/three.js/tree/r170/examples/models/gltf/RobotExpressive |
| 下载直链 | https://raw.githubusercontent.com/mrdoob/three.js/r170/examples/models/gltf/RobotExpressive/RobotExpressive.glb |
| 许可 | CC0 1.0（three.js r170 的 `examples/models/gltf/RobotExpressive/README.md` 原文写明） |
| 许可文件 | `public/assets/licenses/threejs-robotexpressive.txt` |

**用到的文件**

- `public/assets/models/robot.glb`（463,988 字节，文件头 `glTF`）—— 主角「扳手」

**做了哪些修改**（不是原样使用）

- 缩放：模型整体高 4.461 个单位，缩放到 1.8 米（`CONFIG.player.height`），脚底对齐 y = 0。
- 朝向：模型正面朝 +Z，逻辑层 yaw = 0 面向 -Z，所以外面套了一层固定旋转 π 的容器。
- 材质：原模型的三种材质（Main 橙 / Grey 灰 / Black 黑）全部换成新的 PBR 材质 ——
  深钢蓝主体（金属度 0.6–0.78，粗糙度 0.38–0.5，有反光但不镜面）。
- 眼睛：`Head_4` 这一个网格里有 4 个连通岛（2 只眼睛 + 2 片眼睑）。把眼睛那两只球单独拆成一个
  材质组，改成青色自发光；眼睑保持深色。morph target 不动，动画里的眨眼照常生效。
- 关节：肩、肘、膝各加一圈青色自发光环（挂在对应骨骼上，跟着动画走）。
- 背部：加了一个代码拼装的推进背包（拉丝金属 PBR 贴图），底部两个青色发光喷口。
  背包几何体由本项目代码生成，见最后一节。
- 动画：14 个片段全部登记进映射表（`src/view/player/robotPlayer.js` 的 `ANIMATION_MAP`）。
  移动动画的播放速率按实际移动速度换算（Running 自然速度 2.47 m/s、Walking 1.45 m/s），
  交叉淡入淡出 0.15 秒。

---

## 2. Quaternius 模型（poly.pizza 分发）

| 项 | 内容 |
| --- | --- |
| 作者 | Tomás Laulhé（Quaternius） |
| 来源网址 | https://poly.pizza/u/Quaternius （每个模型的页面见下表） |
| 许可 | CC0 1.0（每个模型页面标注 `Public Domain (CC0)` 并链接到 CC0 许可页） |
| 许可文件 | `public/assets/licenses/quaternius-polypizza.txt` |

**为什么不是 quaternius.com 官网的包**：2026-08-28 起 quaternius.com 的许可页变成 QAL v1.0，
不再是 CC0，按素材纪律不能用。改用 poly.pizza 上由 Quaternius 发布且页面标注 CC0 的模型，
并逐个页面核对过 `Creator.Username === "Quaternius"`。详见 `docs/asset-report.md`。

**用到的文件**（`public/assets/models/quaternius/`，28 个 GLB）

| 文件 | 模型页面 |
| --- | --- |
| `antenna.glb` | https://poly.pizza/m/OuHQCigiUR |
| `barrel-a.glb` | https://poly.pizza/m/MraIiFnpAY |
| `barrel-b.glb` | https://poly.pizza/m/ONdghDBByN |
| `computer-large.glb` | https://poly.pizza/m/or4LLmesjq |
| `computer.glb` | https://poly.pizza/m/emxvTSMKnt |
| `container-green.glb` | https://poly.pizza/m/h5RUr3vlcS |
| `container-red.glb` | https://poly.pizza/m/vzzCNUB6Zn |
| `container-small.glb` | https://poly.pizza/m/B79i6fHgVU |
| `crate-a.glb` | https://poly.pizza/m/3VGWnZPXmG |
| `crate-b.glb` | https://poly.pizza/m/CnMGEDwg8s |
| `cube-crate.glb` | https://poly.pizza/m/YAghI6GBls |
| `light-ceiling-a.glb` | https://poly.pizza/m/S3HkX8iTl2 |
| `light-stand.glb` | https://poly.pizza/m/9L6lLUl9sD |
| `metal-support.glb` | https://poly.pizza/m/ZyUjmgnTyw |
| `pallet.glb` | https://poly.pizza/m/MwOFAOgOhg |
| `pipe.glb` | https://poly.pizza/m/CpCnSuo786 |
| `pipes-a.glb` | https://poly.pizza/m/GB6AFkoiZb |
| `pipes-panel.glb` | https://poly.pizza/m/rzvuy93JU3 |
| `propane-tank.glb` | https://poly.pizza/m/3revwBHxDC |
| `scifi-computer.glb` | https://poly.pizza/m/U0xmt6tUlL |
| `scifi-container.glb` | https://poly.pizza/m/22FBVK7m9c |
| `scifi-crate.glb` | https://poly.pizza/m/bPeXlVjwCH |
| `scifi-pod.glb` | https://poly.pizza/m/hedSWVZx9E |
| `shelf-tall.glb` | https://poly.pizza/m/TDgvIuorcX |
| `shipping-container.glb` | https://poly.pizza/m/dQXRtm5GbO |
| `support.glb` | https://poly.pizza/m/Z1TYxDMXMx |
| `vent.glb` | https://poly.pizza/m/UDFcnJ0U73 |
| `wall-modular.glb` | https://poly.pizza/m/itasw0GWNf |

**做了哪些修改**

- 改色：模型自带的材质按名字统一收编到本项目的配色纪律上（`src/view/level/props.js` 的
  `MATERIAL_REMAP`）：橙色 / 绿色 / 红色等「强调色」改成钢蓝或暗红，屏幕（`Screen`）改成青色自发光，
  灯体（`Light`）改成高亮自发光。带调色板贴图的材质（`Atlas*`）不改颜色，只调金属度与粗糙度。
- 调色板贴图改采样方式（`src/view/assets/loader.js` 的 `applyPaletteFilter`）：这些模型内嵌的
  Atlas 调色板只有 32×32，格子之间是硬边色块。默认的三线性 mipmap 在远处会取到高层 mip，
  把相邻格子的颜色混进来 —— 实测 `crate-b.glb` 的木箱主体采样格是木色 (140,111,76)，
  远处却被相邻的粉 (254,114,236) / 紫 (177,65,255) 混成紫灰色。所以对全部 `MODELS` 场景模型的
  `map` / `emissiveMap` 关掉 mipmap 并改成最近邻采样。主角模型没有贴图，不启用这一步。
- 木质模型单独调参（`props.js` 的 `MODEL_TWEAK`）：`crate-b.glb` 与 `pallet.glb` 的金属度压到 0、
  粗糙度提到 0.85，避免木头出现金属反光。
- 缩放：按摆放位置缩放 0.5–2.2 倍（等比）。掩体用的集装箱 / 货箱是**非等比**缩放到铺满碰撞盒，
  每个掩体的缩放倍数记录在截图报告的 `report.coverScales` 里，超过 1.5 倍会报警。
- 旋转 / 平移：按贴墙方向旋转，凸出墙面不超过 0.45 米（玩家半径 0.5 米，贴墙走不会穿模）。
- 合并：所有摆放都把变换烘焙进几何体，再按材质合并成静态网格（`StaticBatcher`），
  一个模型不再是一个绘制调用。
- 掩体另外叠加了世界坐标的喷漆金属细节贴图（法线 / 粗糙度 / 金属度，uv1）。
  木箱堆（掩体 A-06）不套这层细节贴图（`COVER_LOOKS[6].detail = null`），保留木头本来的样子。
- 掩体 A-08 改用 `container-small.glb`（`COVER_LOOKS[8]`）：这个掩体的碰撞盒是 3.0 × 2.6 × 2.6 米，
  接近立方；原先用的 `shipping-container.glb` 长宽比太大，铺满它要 1.81 倍非等比缩放，
  超过 1.5 倍上限。

---

## 3. Kenney Space Station Kit

| 项 | 内容 |
| --- | --- |
| 作者 | Kenney Vleugels（kenney.nl） |
| 来源网址 | https://kenney.nl/assets/space-station-kit |
| 许可 | CC0 1.0（包内 `License.txt`） |
| 许可文件 | `public/assets/licenses/kenney-space-station-kit.txt` |

**用到的文件**（`public/assets/models/kenney-space-station/`）

- `display-wall.glb`、`pipe.glb`、`structure-panel.glb`、`table-inset.glb`、`wall-detail.glb`、`wall-pillar.glb`
- `Textures/colormap.png` —— 上面 6 个 GLB 通过相对路径 `Textures/colormap.png` 引用的调色板贴图，
  原样保留相对路径

**做了哪些修改**

- 缩放 1.0–2.6 倍（等比）；按贴墙方向旋转；变换烘焙进几何体后按材质合并。
- `colormap` 材质不改颜色，只把金属度调到 0.6、粗糙度调到 0.55。
- `Textures/colormap.png` 与 Quaternius 模型的 Atlas 一样，关掉 mipmap 并改成最近邻采样
  （同一个 `applyPaletteFilter`），避免远景把相邻色块混色。
- 已知偏差：`wall-detail.glb` 自带的色块里有橙 (255,154,51) / 黄 (255,205,94)。
  按「带调色板贴图不改颜色」的政策没有改色；它们不发光，但与「橙红 = 危险」的配色纪律
  有轻微冲突，留到步骤 5 统一处理。

---

## 4. Kenney Space Kit

| 项 | 内容 |
| --- | --- |
| 作者 | Kenney Vleugels（kenney.nl） |
| 来源网址 | https://kenney.nl/assets/space-kit |
| 许可 | CC0 1.0（包内 `License.txt`） |
| 许可文件 | `public/assets/licenses/kenney-space-kit.txt` |

**用到的文件**（`public/assets/models/kenney-space-kit/`，6 个 GLB）

- `chimney_detailed.glb`、`desk_computerScreen.glb`、`machine_barrelLarge.glb`、
  `machine_generatorLarge.glb`、`machine_wireless.glb`、`satelliteDish_large.glb`

**做了哪些修改**

- 改色：`metalRed` 改成钢蓝（原来的红色会被读成危险色），`metal` / `metalDark` / `dark` 调成冷灰钢色。
- 缩放 0.9–1.6 倍（等比）；按贴墙方向旋转；变换烘焙进几何体后按材质合并。

---

## 5. Kenney Particle Pack

| 项 | 内容 |
| --- | --- |
| 作者 | Kenney Vleugels（kenney.nl） |
| 来源网址 | https://kenney.nl/assets/particle-pack |
| 许可 | CC0 1.0（包内 `License.txt`） |
| 许可文件 | `public/assets/licenses/kenney-particle-pack.txt` |

**用到的文件**（`public/assets/fx/`）

- `light_01.png` —— 浮尘粒子的光斑
- `smoke_01.png` —— 光柱里的柔和噪声

**做了哪些修改**

- `light_01.png`：着色器里只采样贴图正中最亮的一小团（外圈有一道暗环，整张用会像肥皂泡），
  再乘一个径向衰减。
- `smoke_01.png`：在光柱着色器里当两层缓慢滚动的噪声用。
- 包里的 `circle_01.png` 下载过但最终没有用到，已从 `public/assets` 移除。

---

## 6. ambientCG PBR 贴图

| 项 | 内容 |
| --- | --- |
| 作者 | ambientCG（ambientcg.com） |
| 来源网址 | https://docs.ambientcg.com/license/ （各资产的来源页见 `public/assets/licenses/ambientcg.txt`） |
| 下载直链格式 | https://ambientcg.com/get?file=<资产ID>_1K-JPG.zip |
| 许可 | CC0 1.0 |
| 许可文件 | `public/assets/licenses/ambientcg.txt` |

**用到的文件**（`public/assets/textures/`，1K JPG，共 24 张）

| 资产 ID | 用途 | 用了哪些贴图 |
| --- | --- | --- |
| MetalPlates006 | 墙面金属面板 | Color / NormalGL / Roughness / Metalness |
| Metal032 | 拉丝金属（踢脚线、立柱、闸门、钢结构、主角背包） | Color / NormalGL / Roughness / Metalness |
| DiamondPlate008C | 防滑钢板地面（A 区、通道） | Color / NormalGL / Roughness / Metalness / AmbientOcclusion |
| Concrete034 | 混凝土地面、吊顶 | Color / NormalGL / Roughness |
| PaintedMetal007 | 喷漆金属（集装箱细节、闸门） | Color / NormalGL / Roughness / Metalness / AmbientOcclusion |
| Lava004 | B 区熔池 | Color / NormalGL / Roughness |

**做了哪些修改**

- 分辨率统一用 1K；颜色贴图设 sRGB，其余按线性处理；开启各向异性过滤（上限随画质档位 2 / 4 / 8）。
- 贴图按世界尺寸平铺（每 1.5–4 米重复一次），由碰撞数据生成的盒子和墙体按世界坐标生成 UV，
  不会出现贴图被拉长的面。
- 材质上叠加了颜色系数（`materials.textured(setName, { color })`）来统一到冷色钢蓝的配色。
- `Lava004` 的颜色贴图同时当自发光贴图用。
- `MetalWalkway008`（钢格栅）下载并校验过，但最终没有用到，已从 `public/assets` 移除。

---

## 7. Poly Haven HDRI

| 项 | 内容 |
| --- | --- |
| 作者 | Poly Haven（polyhaven.com） |
| 来源网址 | https://polyhaven.com/license |
| 下载直链格式 | https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/<id>_1k.hdr |
| 许可 | CC0 1.0 |
| 许可文件 | `public/assets/licenses/polyhaven.txt` |

**用到的文件**（`public/assets/hdri/`，3 张 1K `.hdr`，文件头 `#?RADIAN`）

| 文件 | 用途 |
| --- | --- |
| `empty_warehouse_01_1k.hdr` | A 区「装卸坞」的环境光 |
| `industrial_workshop_foundry_1k.hdr` | B 区「熔炼厅」的环境光 |
| `machine_shop_02_1k.hdr` | C 区「核心井」的环境光 |

**做了哪些修改**

- 经 PMREM 预滤波后设为 `scene.environment`；**背景不显示 HDRI**，背景是深色渐变加雾。
- 每个区域按各自的色调乘一个颜色系数（A 冷白、B 暖橙、C 暗青），区域切换时强度先降后升、
  在中点换贴图。

---

## 由本项目代码生成

下面这些不是下载来的素材，全部由本项目代码生成（`src/view/`）：

- **地面 / 墙 / 吊顶 / 踢脚线 / 立柱 / 桁架 / 熔池 / C 区环形墙与灯带 / 闸门门框与闸板**：
  由逻辑层的碰撞盒生成几何体（`src/view/level/geometry.js`），材质用上面的 ambientCG PBR 贴图，
  UV 取世界坐标。这些是「代码几何体 + PBR 贴图」，不是下载的模型。
- **贴花**（黄色引导线、警示斑马线、区域编号、掩体编号）：`src/view/level/decals.js` 用 Canvas 2D
  画进一张图集，底材是 PBR 贴图的地面 / 掩体。
- **主角的推进背包**：几何体由 `src/view/player/robotPlayer.js` 拼装（盒体 + 圆柱），
  材质用 ambientCG 的 Metal032（拉丝金属）PBR 贴图，喷口是青色自发光。
- **主角的关节发光环**：`THREE.TorusGeometry`，青色自发光。
- **光柱**：开口锥形网格 + 自定义着色器（`src/view/render/volumetrics.js`），噪声贴图来自
  Kenney Particle Pack。
- **浮尘**：对象池粒子 + 自定义着色器，光斑贴图来自 Kenney Particle Pack。
- **后期**（泛光、暗角、胶片颗粒）：`src/view/render/post.js`。
