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

**用到的文件**（`public/assets/models/quaternius/`，31 个 GLB）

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
| `crate-c.glb` | https://poly.pizza/m/SfJtdV8GDr （步骤 5 新增） |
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
| `structure.glb` | https://poly.pizza/m/ilWoURnbZW （步骤 5 新增） |
| `support.glb` | https://poly.pizza/m/Z1TYxDMXMx |
| `tank.glb` | https://poly.pizza/m/FA5daiyZQq （步骤 5 新增） |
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

### 步骤 4：敌人模型与备用件（poly.pizza 分发）

三个敌人 + 三个备用件。来源页、下载直链与 sha256 逐个记录在
`public/assets/licenses/quaternius-polypizza.txt` 的「步骤 4」段。

| 用途 | 文件（`public/assets/models/enemies/`） | 模型页面 | 骨骼 | 自带动画 | 原始尺寸（宽 × 高 × 深，模型单位） |
| --- | --- | --- | --- | --- | --- |
| 工蜂（近战） | `drone-robot-enemy.glb` | https://poly.pizza/m/1gNo5ezvmr | 15 根 | 7 条 | 1.296 × 0.71 × 0.462 |
| 炮手（远程） | `gunner-mech.glb` | https://poly.pizza/m/o3Ps8z8ByP | 13 根 | 17 条 | 3.383 × 3.063 × 1.986 |
| 滚雷（自爆） | `roller-spiky-ball.glb` | https://poly.pizza/m/HEKBGK7iIk | 无 | 无 | 1.179 × 1.19 × 1.179 |
| 备用：大型机甲（盾卫用） | `reserve/robot-enemy-large.glb` | https://poly.pizza/m/mPDR0L5uKx | 30 根 | 8 条 | 1.447 × 1.075 × 0.968 |
| 备用：Boss 部件（履带底盘） | `reserve/tank.glb` | https://poly.pizza/m/uYHpj7lz1J | 135 根 | 4 条 | 16.138 × 5.978 × 9.979 |
| 备用：Boss 部件（炮塔） | `reserve/turret-cannon.glb` | https://poly.pizza/m/mNJ6poH7Cp | 无 | 无 | 1.158 × 0.647 × 1.115 |

三个备用件本步**只入库、不加载**（`src/view/assets/manifest.js` 里没有登记），
留给后面的盾卫与 Boss 选型用。

**许可核对**：poly.pizza 的单模型下载包里**没有 License.txt**，许可证据只有模型页面本身 ——
逐页核对了 ① 页面 JSON 里 `Creator.Username === "Quaternius"`；② 页面正文写明
`Public Domain (CC0)` 并链接到 CC0 全文；③ 页面 JSON 的 Licence 字段为 `CC0 1.0`；
并重新从直链下载比对 sha256 与本地文件一致。核对记录写在
`public/assets/licenses/quaternius-polypizza.txt`。

**动作映射**（`src/view/enemies/enemyModels.js` 的 `ENEMY_ANIMATION_MAP`；「代码补」= 模型没有这一段）

| 动作 | 工蜂 | 炮手 | 滚雷 |
| --- | --- | --- | --- |
| 移动 | **自带** `Run`；实际速度低于 2.2 m/s 时换 `Walk`。播放速率 = 实际速度 / 动画自然速度，不滑步 | **自带** `Walk`，播放速率同样按实际速度换算（`Run` 已映射，本步逻辑速度 3.8 m/s 用不到） | **代码补**：按实际位移累积四元数滚动 |
| 攻击 | **自带** `Attack`（1.67 秒，加速 2.6 倍播放）+ **代码补**的躯干后缩 / 前扑 | **自带** `Shoot_Big` + **代码补**的预警后仰蓄力与开火后坐 | **代码补**：两档共享材质快速明灭 |
| 受击 | **代码补**：抖动 + 0.06 秒整只闪白 | **自带** `HitRecieve_1` / `HitRecieve_2` 轮换 + 闪白 | **代码补**：抖动 + 闪白 |
| 死亡 | **自带** `Death` + **代码补**的火花 / 烟 / 地面焦痕，1 秒内移除 | **自带** `Death` + 同上 | **代码补**：炸裂（滚雷的死亡就是爆炸本身，模型立刻收掉） |
| 出生 | **代码补**：0.5 秒内从地面橙色光圈升起 | **代码补**：同左 | **代码补**：同左 |
| 待机 | **自带** `Idle` | **自带** `Idle` | — |

**做了哪些修改**

- 朝向：三个模型正面都朝 +Z，逻辑层 yaw = 0 面向 -Z，外面套一层固定转 π 的容器。
- 缩放：按模型真实高度缩放到 `CONFIG.enemies.<kind>.height`（工蜂 0.62 米、炮手 1.9 米、
  滚雷 1.0 米），脚底对齐 y = 0。
- 材质：全部重调成「暗色金属 + 橙红自发光」（`ENEMY_COLORS`），与青色的主角明确区分。
  - 工蜂 / 滚雷的原模型按材质分好了组，按材质名直接换（工蜂 `Main` / `Main2` / `Edge` /
    `Dark` / `Eye`；滚雷 `Black` / `DarkMetal` / `Metal`）。
  - 炮手整个模型只有一张 32×32 调色板贴图、一个材质，所以**重画了一张调色板**
    （军绿主体 → 暗钢灰，胸甲 / 脚 → 暗橙点缀），并**新生成一张自发光贴图**：
    只有「眼睛」那一格自发光（强度 3.2，高于泛光阈值 0.9）。
- 眼睛 / 核心：前摇、预警、引爆时换成一档更亮的共享材质（`glowHot`）。
- 受击闪白：全敌人共用一个白色自发光材质，0.06 秒整只换掉。
- 复制与对象池：同种敌人用 `SkeletonUtils.clone` 复制模板（几何体与材质共享），
  实例走对象池（每种一个数组），循环里不新建几何体与材质。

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

**用到的文件**（`public/assets/fx/`，16 张）

| 文件 | 用途 |
| --- | --- |
| `light_01.png` | 浮尘粒子的光斑 |
| `smoke_01.png` | 光柱里的柔和噪声；弹痕贴花的外圈灼痕；闪避起步的尘土 |
| `muzzle_01.png`、`muzzle_04.png`、`muzzle_05.png` | 枪口火焰精灵（每发随机挑一张） |
| `spark_05.png` | 击中表面 / 击中目标 / 击毁爆炸的火花粒子 |
| `smoke_03.png`、`smoke_06.png` | 击中表面的一小团烟、击毁爆炸的烟、闪避起步的尘土 |
| `scorch_01.png` | 弹痕贴花的中心崩口（只取贴图中心一块子矩形） |
| `flare_01.png` | 击毁爆炸的橙色光晕 |
| `star_05.png` | 弹道拖尾（只取贴图中心一条横带）、枪口中心亮斑与向前喷出的火星、击中与爆炸的瞬时光斑、火花 |
| `fire_01.png` | 靶机击毁的爆炸闪光 |
| `spark_01.png`、`spark_07.png`、`trace_01.png`、`trace_02.png` | 已入库但本步没有用到（弹道与火星改用 `star_05.png`） |

**做了哪些修改**

- `light_01.png`：着色器里只采样贴图正中最亮的一小团（外圈有一道暗环，整张用会像肥皂泡），
  再乘一个径向衰减。
- `smoke_01.png`：在光柱着色器里当两层缓慢滚动的噪声用。
- 其余贴图原样使用，只在着色器里乘上项目配色（青白色枪口火光 / 青色弹道 / 橙红命中碎屑 /
  橙黄火花）并按需做加色混合。
- 包里的 `circle_01.png` 下载过但最终没有用到，已从 `public/assets` 移除。
- 全部取自包内的 `PNG (Transparent)` 目录（不是 `PNG (Black background)`）。

---

## 6. Kenney Blaster Kit

| 项 | 内容 |
| --- | --- |
| 作者 | Kenney Vleugels（kenney.nl） |
| 来源网址 | https://kenney.nl/assets/blaster-kit |
| 下载直链 | 页面上的 `Continue without donating…` → `https://kenney.nl/download-link/6173736574732f626c61737465722d6b6974` 返回的签名地址（Blaster Kit 2.1，2025-07-31） |
| 许可 | CC0 1.0（包内 `License.txt` 原文：`License: (Creative Commons Zero, CC0)`） |
| 许可文件 | `public/assets/licenses/kenney-blaster-kit.txt` |

**用到的文件**（`public/assets/models/kenney-blaster-kit/`，7 个 GLB + 1 张贴图）

| 文件 | 包内原名 | 用途 |
| --- | --- | --- |
| `rifle.glb` | `blaster-p.glb` | 脉冲步枪 |
| `shotgun.glb` | `blaster-g.glb` | 熔切霰弹（步骤 5 接入） |
| `heavy.glb` | `blaster-e.glb` | 轨道炮（步骤 5 接入） |
| `grenade-a.glb` | `grenade-a.glb` | 脉冲雷（步骤 5 新增） |
| `target.glb` | `target-large.glb` | 靶机的靶面 |
| `target-fragment-a.glb` | `target-fragment-large.glb` | 靶机击毁碎片（大） |
| `target-fragment-b.glb` | `target-fragment-small.glb` | 靶机击毁碎片（小） |
| `Textures/colormap.png` | `Textures/colormap.png` | 上面 7 个 GLB 共用的调色板贴图（原样保留相对路径） |

**做了哪些修改**

- 改名：包内文件名是 `blaster-p.glb` 这类字母编号，本项目按用途重命名（`rifle.glb` 等），
  原名记录在上面的表里。`grenade-a.glb` 保持包内原名。
- 贴图：模型用的是包内的 `colormap.png` 调色板（512×512、16×16 色块）。**它没有内嵌在 GLB 里** ——
  7 个 GLB 的 `images[0].uri` 都是相对路径 `Textures/colormap.png`，所以必须把贴图按原相对路径
  一起放进来（`Textures/colormap.png`，10223 字节），否则加载时每把枪都会缺贴图。
  加载时关掉 mipmap 并改成最近邻采样（与其它调色板模型同一个 `applyPaletteFilter`），
  避免远景把相邻色块混色。
- 枪械材质：原贴图色块是冷灰蓝（步枪）/ 橙黄（霰弹枪、重型枪的强调色）。按任务要求把三把枪
  统一压成**深色金属**（颜色系数 0xbcc8d6 + 金属度 0.75 + 粗糙度 0.38），并各自加一条**自发光条**
  （代码生成的细长盒体，贴在枪身两侧），发光色按武器分：步枪青色、霰弹橙白、轨道炮青白。
  自发光条几何体由本项目代码生成，见最后一节。
- 脉冲雷：`grenade-a.glb` 同样压成深色金属，并加一圈青色自发光环（代码几何体）。
- 靶面：原贴图色块本身就是橙红（225,93,73 / 249,106,66 / 213,86,77）加白色环，**没有改色**，
  只加了自发光（颜色贴图同时当自发光贴图用）让它在暗场景里读得出来。
- 靶机的立柱与底座：不是这个包里的模型，由本项目代码生成（见最后一节）。
- 缩放：步枪模型长 0.862 个单位，按主角 1.8 米身高整体放大 0.85 倍到 0.733 米（等比）；
  靶面直径 0.34 个单位，放大到 0.9 米。霰弹与轨道炮按各自模型长度缩放（见 `weaponView.js`）。
- 朝向：三个枪模型的枪口都朝 -Z、枪托朝 +Z，与主角 yaw = 0 的朝向一致，不需要额外旋转。

---

## 7. Kenney Sci-Fi Sounds

| 项 | 内容 |
| --- | --- |
| 作者 | Kenney Vleugels（kenney.nl） |
| 来源网址 | https://kenney.nl/assets/sci-fi-sounds |
| 许可 | CC0 1.0（包内 `License.txt` 原文：`License: (Creative Commons Zero, CC0)`） |
| 许可文件 | `public/assets/licenses/kenney-sci-fi-sounds.txt` |

**用到的文件**（`public/assets/audio/sci-fi-sounds/`，26 个 `.ogg`，44.1kHz）

| 文件 | 用途 |
| --- | --- |
| `laserSmall_000.ogg`、`laserSmall_001.ogg`、`laserSmall_002.ogg` | 步枪开火（随机挑一个，叠代码合成层加厚）；`laserSmall_001` 降调后作炮手开火 |
| `explosionCrunch_000.ogg` | 靶机击毁 / 滚雷爆炸的爆炸声 |
| `lowFrequency_explosion_001.ogg` | 靶机击毁的低频余震（与上面叠加） |
| `forceField_001.ogg` | 闪避冲刺的气流声（截短到 0.35 秒并淡出，叠代码合成的气流扫频） |
| `forceField_000.ogg` | 重新开始提示音 |
| `laserLarge_000.ogg` – `laserLarge_004.ogg` | 步骤 5：霰弹开火的激光层（降调到 0.86）、轨道炮发射的高频层（降调到 0.68）；五条随机挑一条 |
| `lowFrequency_explosion_000.ogg` | 步骤 5：霰弹开火与轨道炮发射的低频冲击 |
| `explosionCrunch_001.ogg`、`explosionCrunch_002.ogg` | 步骤 5：脉冲雷起爆的碎裂层 |
| `forceField_002.ogg` | 步骤 5：轨道炮蓄满提示、脉冲雷冷却完成提示 |
| `forceField_003.ogg` | 步骤 5：轨道炮蓄力被取消的泄能声、轨道炮换弹完成、掉落物到时间消失 |
| `forceField_004.ogg` | 步骤 5：脉冲雷起爆的力场层、掉落物出现、掉落物拾取 |
| `impactMetal_000.ogg` – `impactMetal_004.ogg` | 步骤 5：换枪收枪 / 举枪到位、换弹被打断、轨道炮换弹卸匣、脉冲雷落地、冷却没好时按 Q、敌人被眩晕的电流声 |
| `thrusterFire_000.ogg` | 步骤 5：脉冲雷抛出 |
| `spaceEngineLow_000.ogg` | 步骤 5：轨道炮蓄力底噪、轨道炮换弹的充能段 |
| `engineCircular_000.ogg` | 步骤 5：脉冲雷起爆的环形引擎层 |

**做了哪些修改**

- 原样使用（文件名、采样率、音量都没改）。播放时的随机音高（±5%）、音量、淡出都在
  `src/audio/` 里按用途设置。

---

## 8. Kenney Impact Sounds

| 项 | 内容 |
| --- | --- |
| 作者 | Kenney Vleugels（kenney.nl） |
| 来源网址 | https://kenney.nl/assets/impact-sounds |
| 许可 | CC0 1.0（包内 `License.txt` 原文：`License: (Creative Commons Zero, CC0)`） |
| 许可文件 | `public/assets/licenses/kenney-impact-sounds.txt` |

**用到的文件**（`public/assets/audio/impact-sounds/`，19 个 `.ogg`，44.1kHz）

| 文件 | 用途 |
| --- | --- |
| `impactMetal_medium_000.ogg`、`impactMetal_medium_003.ogg`、`impactMetal_medium_004.ogg` | 换弹（弹匣退出 / 插入 / 上膛）；子弹击中地面的叮当声（三条随机挑一条） |
| `impactMetal_light_000.ogg`、`impactMetal_light_001.ogg`、`impactMetal_light_002.ogg`、`impactMetal_light_004.ogg` | 子弹击中金属墙的叮当声（四条随机挑一条）；其中 `_001` 用于换弹退出弹匣、`_004` 用于空仓 |
| `impactBell_heavy_004.ogg` | 击毁确认音（更重） |
| `footstep_concrete_000.ogg` – `footstep_concrete_003.ogg` | 脚步声（按移动动画节奏触发，四条随机挑一条，±8% 随机音高） |
| `impactGlass_light_000.ogg`、`impactGlass_light_001.ogg`、`impactGlass_light_002.ogg` | 护盾碎裂 |
| `impactPlate_heavy_000.ogg`、`impactPlate_heavy_001.ogg` | 步骤 5：霰弹开火后的上膛声、霰弹换弹的卸匣 / 上匣 |
| `impactMetal_heavy_000.ogg` | 步骤 5：轨道炮发射的机械撞击层、轨道炮换弹的锁定 |
| `impactPlate_medium_000.ogg` | 步骤 5：换枪举枪到位、霰弹换弹完成 |

**做了哪些修改**

- 原样使用。地面是防滑钢板，包里没有金属脚步声，脚步直接用 `footstep_concrete`
  （没有再叠合成层）。

---

## 9. ambientCG PBR 贴图

| 项 | 内容 |
| --- | --- |
| 作者 | ambientCG（ambientcg.com） |
| 来源网址 | https://docs.ambientcg.com/license/ （各资产的来源页见 `public/assets/licenses/ambientcg.txt`） |
| 下载直链格式 | https://ambientcg.com/get?file=<资产ID>_1K-JPG.zip |
| 许可 | CC0 1.0 |
| 许可文件 | `public/assets/licenses/ambientcg.txt` |

**用到的文件**（`public/assets/textures/`，1K JPG，共 29 张）

| 资产 ID | 用途 | 用了哪些贴图 |
| --- | --- | --- |
| MetalPlates006 | 墙面金属面板 | Color / NormalGL / Roughness / Metalness |
| Metal032 | 拉丝金属（踢脚线、立柱、闸门、钢结构、主角背包） | Color / NormalGL / Roughness / Metalness |
| DiamondPlate008C | 防滑钢板地面（A 区、通道） | Color / NormalGL / Roughness / Metalness / AmbientOcclusion |
| Concrete034 | 混凝土地面、吊顶 | Color / NormalGL / Roughness |
| PaintedMetal007 | 喷漆金属（集装箱细节、闸门） | Color / NormalGL / Roughness / Metalness / AmbientOcclusion |
| Lava004 | B 区熔池 | Color / NormalGL / Roughness |
| MetalWalkway008 | 钢格栅（C 区地面的格栅环，步骤 5 新增） | Color / NormalGL / Roughness / Metalness / Opacity |

**做了哪些修改**

- 分辨率统一用 1K；颜色贴图设 sRGB，其余按线性处理；开启各向异性过滤（上限随画质档位 2 / 4 / 8）。
- 贴图按世界尺寸平铺（每 1.5–4 米重复一次），由碰撞数据生成的盒子和墙体按世界坐标生成 UV，
  不会出现贴图被拉长的面。
- 材质上叠加了颜色系数（`materials.textured(setName, { color })`）来统一到冷色钢蓝的配色。
- `Lava004` 的颜色贴图同时当自发光贴图用。
- `MetalWalkway008` 的 Opacity 贴图当 alphaMap 用（alphaTest 镂空），做 C 区地面的格栅环。

---

## 10. Poly Haven HDRI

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

<!-- // [ui-audio] -->
- **动态配乐、三分区环境声、界面悬停与点击音、结算收束乐句**：本项目原创。
  `src/audio/score.js` 与 `src/audio/liveMix.js` 使用 Web Audio 振荡器、固定种子的噪声和增益包络实时生成。
  无外部音乐文件、第三方录音或采样；战斗素材仍来自本清单列出的 CC0 音效包。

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
- **枪械的青色自发光条**：三把枪两侧的细长盒体（`src/view/player/weaponView.js`），青色自发光材质。
  枪身本体是 Kenney Blaster Kit 的模型，只有这条发光条是代码几何体。
- **靶机的立柱与底座**：圆台 + 圆柱（`src/view/entities/targetView.js`），材质用 ambientCG 的 Metal032
  （拉丝金属）PBR 贴图。靶面是 Kenney Blaster Kit 的 `target.glb`。
- **靶机头顶的血条**：始终朝向相机的平面条（底板 + 前景条），着色器按生命比例裁切。
- **弹壳**：圆柱体实例化网格（`src/view/fx/chunks.js` 的对象池，容量 24），黄铜色金属材质。
- **弹痕贴花**：粒子系统里固定朝向的四边形（`src/view/fx/particles.js` 的 `fxDecal`），
  沿命中法线偏移 0.01 米贴在表面上，材质开 polygonOffset、不写深度。一颗弹痕画两层：
  外圈深色灼痕用 Kenney Particle Pack 的 `smoke_01.png`（图集里的 `smoke` 格），
  中心亮色崩口用 `scorch_01.png` 的中心子矩形。数量上限 64，循环复用。
- **闪避残影**：主角模型的姿态快照副本（`SkeletonUtils.clone` + 拷贝世界矩阵），加色混合的
  青色 MeshBasicMaterial（`src/view/fx/afterimages.js`），对象池 4 个。
- **枪口点光 / 命中闪光 / 爆炸闪光**：代码创建并复用的 `THREE.PointLight` 对象池。
- **音效的合成层**（`src/audio/synth.js`）：步枪开火声下面的低频冲击与咔哒、击中表面 / 地面的
  短促咔哒、命中目标的清脆提示音、击毁的下行确认音、换弹的机械咔哒、空仓的干涩咔哒、
  闪避的气流扫频。全部用 Web Audio 振荡器 + 噪声 + 包络实时合成，没有音频文件。
  这些是「代码合成」，不是下载的音频。脚步声只有文件，没有合成层。
- **HUD**（准星、命中标记、弹匣、换弹进度、闪避冷却条、伤害数字）：DOM + CSS（`src/view/hud/`）。

### 步骤 4 新增的代码生成内容

- **敌人头顶血条**：全部敌人的血条合成一个实例化网格（1 次绘制调用），顶点着色器里按相机的
  右 / 上向量展开，永远正对镜头（`src/view/enemies/enemyViews.js`）。受伤后才显示。
- **出生光圈**：地面上的橙色环形粒子（加色混合）+ 火花。
- **炮手预警线与末端光点**：粒子系统里固定朝向的四边形（`mode: 'fixed'`），
  贴图取 Kenney Particle Pack `star_05.png` 的一个子矩形。
- **能量弹**：实例化网格的核心（容量 12）+ 2 盏常驻点光 + 拖尾粒子。
- **工蜂爪击弧光**：同样的固定朝向粒子。
- **爆炸的冲击环**：环形网格对象池（8 个），向外扩散并淡出。
- **带重力的金属碎屑**：对象池 chunk 系统（`src/view/fx/enemyFx.js`）。
- **滚雷的滚动与引爆闪烁**：滚动是代码累积的四元数；闪烁是两档共享材质按越来越短的间隔切换。
- **敌人受击抖动 / 闪白材质 / 出生升起 / 死亡缩小消失**：`enemyViews.js` 里的代码演出。
- **玩家受击抖动**：`src/view/player/robotPlayer.js` 的 `onHurt()`（模型没有受击动画）。
- **受伤方向弧、护盾条 / 生命条、「机体损毁 / 按 R 重新开始」**：DOM + CSS（`src/view/hud/hud.js`）。
- **画面的泛红、色差、低血量边缘脉动、死亡变灰**：`src/view/render/post.js` 的 GradeShader 新增的
  `uHurt / uLowHp / uLowHpRate / uShield / uChroma / uDesat` 六个 uniform。
- **敌方与生存的合成音**（`src/audio/synth.js` 新增）：`scrape`（工蜂撕咬的金属刮擦）、
  `charge`（炮手蓄能上行音）、`blast`（炮手开火的低频冲击 + 下滑音）、`beep` / `beepSequence`
  （滚雷引信越来越急的滴滴）、`hurt`（玩家受伤）、`shieldBreak`（护盾碎裂）、`shutdown`（机体损毁）。
  这些类别都叠了下载的 CC0 音频文件打底（见上面第 7、8 节），只有合成层是代码生成的。
  **滚雷引信的滴滴声与炮手的蓄能音是纯合成**，没有对应的音频文件。


### 步骤 5 新增的代码生成内容

本步没有为下列内容下载任何第三方模型或贴图，它们全部由本项目代码生成
（几何体 + 着色器 + 已有 CC0 贴图 + 音频合成）。逐项清单见 `docs/asset-report.md` 第 14 节。

**武器库与技能**

- 三把枪的发光色条、脉冲雷的青色自发光环：代码几何体（枪身与脉冲雷本体是上面登记的下载模型）。
- 霰弹的枪口火焰 / 橙白弹道 / 击杀碎屑、轨道炮的蓄力光球 / 冲击环 / 光束 / 沿途电弧与烟 / 墙面灼痕、
  脉冲雷的拖尾 / 落点预览弧线与地面圆圈 / 电磁球 / 贴地冲击环 / 眩晕电弧、三种掉落物的本体 / 光柱 /
  吸附轨迹：代码生成的网格与粒子。粒子贴图来自第 5 节的 Kenney Particle Pack。
- 镜头后坐 / FOV 外扩回弹 / 震屏：代码演出。HUD 的武器栏 / 冷却环 / 蓄力环：DOM + CSS。
- 音频合成层（`src/audio/synth.js` 新增）：霰弹开火、轨道炮发射与蓄能、换枪、换弹打断、
  脉冲雷抛出 / 落地 / 起爆 / 冷却完成 / 冷却拒绝、敌人眩晕、掉落物出现 / 拾取 / 消失。
  这些类别都叠了第 7、8 节登记的下载音频文件打底，只有合成层是代码生成的。

**B 区「熔炼厅」**

- 熔池着色器（两层滚动熔岩贴图 + 噪声扰动，贴图是第 9 节的 `lava004_color.jpg`）、
  热浪噪声片（贴图是第 5 节的 `smoke_01.png` 克隆平铺）、火星 / 蒸汽点云对象池。
- 地面、墙、踢脚线、吊顶与桁架、8 根熔炉立式罐体、6 段矮墙、6 段熔池围栏、熔池池沿、
  4 个墙面熔炉外壳、6 根墙面粗管、2 扇高窗、桥式起重梁 / 小车 / 浇包 / 料斗、顶灯灯体：
  代码几何体 + 第 9 节的 ambientCG PBR 贴图。

**C 区「核心井」**

- 竖井着色器、浮尘与残骸电火花对象池（贴图是第 5 节的 `light_01.png`、`spark_01.png`）。
- 环形墙板 / 壁柱 / 灯带、全部地面同心环与中央井口、四根立柱与残骸（断柱 / 钢筋 / 碎块）、
  竖井井壁与井顶、吊顶环梁与放射桁架、顶灯灯体、地面标识线：代码几何体 + 第 9 节的 ambientCG PBR 贴图。
- 红色警戒状态：C 区自持的 15 份材质副本加一层暗红自发光 + 腰线应急灯带；光源 / 光柱 / 雾的转红由共享渲染代码负责。

---

## 步骤 7：Boss「掘心者」的部件来源

Boss 用「模型拼装」做成原创设计：下载的 CC0 模型部件做主体，代码生成但挂 PBR 贴图与法线细节的
专属部件做钻头、核心与装甲。所有部件的装配在 `src/view/boss/bossModel.js`。

### 模型部件（下载的 CC0 模型）

| 部位 | 文件 | 模型页面 | 怎么用 |
| --- | --- | --- | --- |
| 躯干 | `public/assets/models/boss/mech.glb`（本步新下载） | https://poly.pizza/m/4UvIHxnoSR | 取 `Torso / Chest / Body` 三个骨骼所在的蒙皮，烘焙成静态网格；非等比放大成宽肩机身。模型自带的四肢与头部骨骼丢弃。 |
| 底盘与履带 | `models/enemies/reserve/tank.glb`（步骤 4 入库，本步启用） | https://poly.pizza/m/uYHpj7lz1J | 整车转 90° 当履带底盘，隐藏炮塔与炮管；履带板沿用模型自带的 `Tank_Forward` 骨骼动画，播放速率按 Boss 实际速度换算。 |
| 两侧炮管 | `models/enemies/reserve/turret-cannon.glb`（步骤 4 入库，本步启用） | https://poly.pizza/m/mNJ6poH7Cp | 复制两份当肩炮，炮口对齐 `CONFIG.boss.bolt` 的炮口位置；开火时沿炮管轴向后坐。 |
| 排气管 / 管线 / 护栏 / 通风口 | 场景模型 `chimney_detailed`、`pipes-a`、`pipe`、`metal-support`、`vent`（步骤 2–5 入库） | 见上面第 3、4 节 | 作为机身外部的管线细节，按材质名重映射成 Boss 的暗钢 / 黄漆 / 枪灰材质。 |

许可核对与步骤 4 相同（页面 Creator 为 Quaternius、页面写明 Public Domain (CC0)、页面 JSON 的
Licence 字段为 `CC0 1.0`，并从直链重新下载比对 sha256）。记录在
`public/assets/licenses/quaternius-polypizza.txt` 的「步骤 7」段。

### 代码生成部件（几何体由代码生成，材质用已入库的 ambientCG PBR 贴图）

| 部位 | 几何体 | 材质 |
| --- | --- | --- |
| 钻头（带螺旋槽的锥体） | 自定义顶点 / UV 的锥面网格（`makeDrillGeometry`） | `brushedMetal`（拉丝金属）法线 / 粗糙度 / 金属度细节贴图 + 发红自发光（冲撞前摇时升到过曝） |
| 钻头卡箍与后环 | 开口圆柱 / 圆环 | 黄黑警示漆（Canvas 画的斜条 + `paintedMetal` 细节贴图） / 暗钢 |
| 背部散热核心 | 外壳（开口圆柱）+ 12 片散热鳍片（盒体）+ 发光球 | 外壳暗钢、鳍片暗钢、发光球为橙红自发光（呼吸式明灭） |
| 胸口装甲板（4 块，可炸开） | 盒体，带「炸飞」用的物理状态 | 黄黑警示漆（Canvas 斜条 + `paintedMetal` 细节贴图） |
| 胸口外露核心与腔体环 | 球体 + 圆环 | 橙白自发光 / 暗钢 |
| 传感器头与眼 | 盒体 + 球体 | 暗钢 + 红色自发光 |
| 6 盏警示灯 | 球体 | 琥珀 / 红色自发光，方波闪烁 |
| 黄黑警示漆条（4 条） | 盒体 | 同胸甲 |

**它们是「代码几何体 + PBR 贴图」，不是下载的模型** —— 钻头、背部核心、胸口装甲这三样 Boss 专属部件
没有下载对应的 CC0 模型，全部由代码生成几何体，材质贴图是上面第 9 节登记的 ambientCG 贴图。

### 步骤 7 新增的代码生成内容

- **地面预警**（扇形 / 直线带 / 圆形 / 双直线 / 熔流圈）：自定义着色器的贴地网格，统一「半透明红色填充 +
  亮描边 + 进度收拢」，不受场景灯光影响（`src/view/fx/bossFx.js`）。
- **招式特效**：熔流喷发柱与灼烧区、回旋光束（含起点辉光、沿途灼痕、扫过柱子的火花）、震地裂纹贴花与
  环形冲击波、冲撞拖尾与撞柱碎块 / 尘云 / 强震屏、登场蒸汽、转阶段连环小爆炸、击败白闪与余烬、
  受击火花。全部事件驱动、走对象池；粒子贴图来自第 5 节的 Kenney Particle Pack。
- **井口盖板与竖井**：盖板能打开沉入竖井（登场与击败时），坑壁 / 坑底 / 灯带是代码几何体 + ambientCG 贴图。
- **Boss HUD**（顶部大血条与 66% / 33% 阶段刻度、名字「掘心者」、无敌标记、弱点伤害数字、通关文字）：DOM + CSS。
- **Boss 音效合成层**（`src/audio/synth.js` 新增）：六种前摇提示音、咆哮、撞柱、光束低频与持续音、
  第二 / 三阶段的低频脉冲；这些类别叠了第 7、8 节的下载音频打底，只有合成层是代码生成的。
