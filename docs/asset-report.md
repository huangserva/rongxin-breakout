# 素材报告（步骤 2）

对应任务要求第 7 条：逐项写明「计划用的素材 → 状态 → 实际使用的替代方案」。
下载失败的项写明具体网址与报错 / HTTP 状态码。

- 逐文件的路径、字节数、作者、许可、来源网址：`public/assets/manifest.json`（78 条）
- 校验脚本：`npm run check:assets`（当前结果：**通过**，78 个文件 / 41 个 glb / 24.28MB，上限 80MB）
- 素材纪律与每项修改说明：`CREDITS.md`

## 1. 计划用的素材 → 状态 → 实际使用

| # | 计划用的素材 | 状态 | 实际使用 / 替代方案 |
| --- | --- | --- | --- |
| 1 | 主角模型 `RobotExpressive.glb`（three.js 仓库 r170） | **已接入** | `public/assets/models/robot.glb`，463,988 字节，文件头 `glTF`。来源 https://raw.githubusercontent.com/mrdoob/three.js/r170/examples/models/gltf/RobotExpressive/RobotExpressive.glb |
| 2 | HDRI：至少 1 张室内工业类 1K `.hdr`（Poly Haven） | **已接入 3 张** | `hdri/empty_warehouse_01_1k.hdr`（A 区）、`hdri/industrial_workshop_foundry_1k.hdr`（B 区）、`hdri/machine_shop_02_1k.hdr`（C 区）。文件头均为 `#?RADIAN` |
| 3 | PBR 贴图 MetalPlates006（金属面板墙面） | **已接入** | `textures/metalplates006_{color,normal,roughness,metalness}.jpg`（4 张） |
| 4 | PBR 贴图 Metal032（拉丝 / 磨损金属） | **已接入** | `textures/metal032_{color,normal,roughness,metalness}.jpg`（4 张） |
| 5 | PBR 贴图 DiamondPlate008C（防滑钢板地面） | **已接入** | `textures/diamondplate008c_{color,normal,roughness,metalness,ao}.jpg`（5 张） |
| 6 | PBR 贴图 Concrete034（混凝土地面） | **已接入** | `textures/concrete034_{color,normal,roughness}.jpg`（3 张） |
| 7 | PBR 贴图 PaintedMetal007（喷漆金属） | **已接入** | `textures/paintedmetal007_{color,normal,roughness,metalness,ao}.jpg`（5 张） |
| 8 | PBR 贴图 Lava004（可选，B 区熔池） | **已接入** | `textures/lava004_{color,normal,roughness}.jpg`（3 张）。颜色贴图同时当自发光贴图用 |
| 9 | PBR 贴图 MetalWalkway008（可选，钢格栅） | **未使用** | 下载成功并校验过文件头，但 A 区最终没有做钢格栅地面 / 走道，改用 DiamondPlate008C + Concrete034 分区。已从 `public/assets` 删除，原始压缩包留在 `_inbox/MetalWalkway008_1K-JPG.zip` |
| 10 | Quaternius 官网包：Modular Sci-Fi MegaKit / Sci-Fi Essentials Kit | **不可用（许可不是 CC0）** | 见下面第 2 节第 1 条。替代方案：poly.pizza 上由 Quaternius 发布、页面标注 CC0 的 28 个模型 → `models/quaternius/` |
| 11 | Kenney Space Station Kit | **已接入** | `models/kenney-space-station/` 的 6 个 GLB（display-wall / pipe / structure-panel / table-inset / wall-detail / wall-pillar）+ `Textures/colormap.png` |
| 12 | Kenney Space Kit | **已接入** | `models/kenney-space-kit/` 的 6 个 GLB（chimney_detailed / desk_computerScreen / machine_barrelLarge / machine_generatorLarge / machine_wireless / satelliteDish_large） |
| 13 | Kenney Particle Pack（光斑 / 烟尘） | **已接入 2 张** | `fx/light_01.png`（浮尘光斑）、`fx/smoke_01.png`（光柱噪声）。包内 `circle_01.png` 下载过但最终没用到，已从 `public/assets` 删除 |
| 14 | `_inbox/` 里用户手动放入的 zip（优先使用） | **没有** | 检查时 `_inbox/` 是空的：目录里最早的文件时间戳是 11:14，晚于步骤 1 提交（11:09），命名也与本次下载一致，全部是本次联网下载的 |
| 15 | （任务未要求）音频 | **未做** | 本步没有音效 / 音乐需求，`public/assets/audio/` 不存在 |

## 2. 下载失败 / 不可用项明细

### 1) quaternius.com 官网包：许可已不是 CC0，按纪律不能用

- 网址：https://quaternius.com/license （以及首页 https://quaternius.com ）
- 现象：不是下载失败，是**许可核对不通过**。2026-12-03 抓取的许可页原文是
  「Quaternius Asset License (QAL) v1.0，Last updated: 8/28/2026」，全文没有 CC0 字样；
  条款里还保留「不得转售或再分发素材本身」「不得冒称作者」等限制，且第 4 条写明
  「We retain all intellectual property rights in the Assets」。
- 处理：**没有使用任何从 quaternius.com 直接下载的素材包**。
- 替代方案：改用 poly.pizza 上由 Quaternius 发布、且每个页面都标注 `Public Domain (CC0)` 的模型。
  下载时逐页核对了两个条件：① 页面 JSON 里 `Creator.Username === "Quaternius"`；
  ② 页面正文写明 `Public Domain (CC0)` 并链接到 https://creativecommons.org/publicdomain/zero/1.0/ 。
  核对记录在 `public/assets/licenses/quaternius-polypizza.txt`（28 个模型逐个列了来源页与下载直链）。
- 2026-12-03 复核：抽样重新抓取 https://poly.pizza/m/dQXRtm5GbO （HTTP 200），
  页面仍含 `Public Domain (CC0)` 与 CC0 许可链接。

### 2) poly.pizza 的 `ceiling-light`（publicID `sRNcgQFfLB`）：页面 404

- 网址：https://poly.pizza/m/sRNcgQFfLB
- 报错：HTTP **404**（2026-12-03 复核，仍是 404）
- 替代方案：A 区的吊顶灯体用同作者、同许可的 `light-ceiling-a.glb`
  （https://poly.pizza/m/S3HkX8iTl2 ，CC0）加代码生成的灯板自发光。

### 3) 没有其他下载失败

其余所有直链（three.js raw、Poly Haven `dl.polyhaven.org`、ambientCG `get?file=`、
Kenney 三个包的 zip、poly.pizza 的 `static.poly.pizza` GLB 直链）都返回 200，
并且下载后都校验过文件头（zip 为 `PK\x03\x04`、glb 为 `glTF`、hdr 为 `#?RADIAN`、jpg 为 `\xFF\xD8`、png 为 `\x89PNG`）。

## 3. 下载成功但最终没有用到的素材

这些都**没有**留在 `public/assets/` 里（`check:assets` 会把磁盘上多出来的文件判为错误），原始文件仍在 `_inbox/`：

| 素材 | 来源 | 为什么没用 |
| --- | --- | --- |
| `MetalWalkway008_1K-JPG.zip`（钢格栅） | https://ambientcg.com/view?id=MetalWalkway008 | A 区没有钢格栅地面 / 走道 |
| `circle_01.png` | Kenney Particle Pack | 浮尘改用 `light_01.png` 的中心亮团，`circle_01` 的实心圆边缘太硬 |
| `crate-c.glb`、`tank.glb`、`structure.glb`、`scifi-kit.glb`、`shipping-container-structure.glb` | poly.pizza（Quaternius，CC0） | A 区掩体与陈设已经够用；`scifi-kit.glb` 单个文件 3.9MB 偏大 |
| Kenney Space Kit 其余 147 个 GLB、Space Station Kit 其余 91 个 GLB | 两个 Kenney 包 | 只挑了本步用得上的 12 个 |
| Kenney Particle Pack 其余 191 张 PNG | 同上 | 本步只做浮尘与光柱，只需要光斑和烟尘 |

## 4. 仍为代码几何体的部分（不是下载的模型）

如实点名，汇报里也按这个口径：

- **地面、墙、吊顶、踢脚线、立柱、桁架、B 区熔池、C 区环形墙与灯带、闸门门框与闸板**：
  由逻辑层碰撞盒生成几何体（`src/view/level/geometry.js`），材质是 ambientCG 的 PBR 贴图、UV 取世界坐标。
  属于「代码几何体 + PBR 贴图」，**没有**替换成下载的模型。
- **掩体**：碰撞盒由下载的集装箱 / 货箱模型铺满（`bakeFillBox`），外加世界坐标的喷漆金属细节贴图。
  这一项是模型，不是代码几何体。
- **贴花**（引导线、斑马线、区域编号、掩体编号）：Canvas 2D 画进图集。
- **主角的推进背包、关节发光环**：代码拼装（盒体 / 圆柱 / 圆环），背包材质是 ambientCG Metal032。
- **光柱、浮尘、后期**：代码生成的网格 / 着色器。
- **白盒外观**（`?whitebox=1`）：完全沿用步骤 1 的代码几何体。

## 5. 核对方法

- 每个文件：路径在 `public/assets/manifest.json` 里有条目、字节数与磁盘一致、glb 文件头是 `glTF`；
  由 `npm run check:assets` 双向核对（磁盘 ↔ 清单），任何一项不符都以非零退出码结束。
- 每个包：`public/assets/licenses/` 下有对应许可文件（7 个包 7 个文件），`CREDITS.md` 逐包写明作者、来源网址、许可。
- 运行时：`docs/shots/step2-report.json` 每个场景的 `level` 字段记录了素材加载失败清单、
  关卡构建时缺的模型、警告、每个掩体的非等比缩放倍数、实际摆放的下载模型道具清单。
