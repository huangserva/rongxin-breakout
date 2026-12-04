# 素材报告（步骤 2–5）

对应任务要求第 7 条：逐项写明「计划用的素材 → 状态 → 实际使用的替代方案」。
第 1–5 节是步骤 2 的记录，第 6–8 节是步骤 3 新增的内容，第 9–11 节是步骤 4 新增的内容，
第 12 节是步骤 5 新增的内容。
下载失败的项写明具体网址与报错 / HTTP 状态码。

- 逐文件的路径、字节数、作者、许可、来源网址：`public/assets/manifest.json`（162 条）
- 校验脚本：`npm run check:assets`（当前结果：**通过**，162 个文件 / 57 个 glb / 34.09MB，上限 80MB）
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
| 9 | PBR 贴图 MetalWalkway008（可选，钢格栅） | **已接入（步骤 5）** | 步骤 2 下载并校验过文件头，当时 A 区没有用；步骤 5 拿来做 C 区地面的格栅环：`textures/metalwalkway008_{color,normal,roughness,metalness,opacity}.jpg`（5 张）。压缩包仍在 `_inbox/MetalWalkway008_1K-JPG.zip` |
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
| `scifi-kit.glb`、`shipping-container-structure.glb` | poly.pizza（Quaternius，CC0） | A 区掩体与陈设已经够用；`scifi-kit.glb` 单个文件 3.9MB 偏大。`crate-c.glb`、`tank.glb`、`structure.glb` 步骤 2 也没用到，**步骤 5 已接入**（见第 12 节） |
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

---

## 6. 步骤 3：计划用的素材 → 状态 → 实际使用

| # | 计划用的素材 | 状态 | 实际使用 |
| --- | --- | --- | --- |
| 16 | 枪械模型：Kenney Blaster Kit（https://kenney.nl/assets/blaster-kit ） | **已接入** | 6 个 GLB → `models/kenney-blaster-kit/`：`rifle.glb`（包内 `blaster-p.glb`，脉冲步枪）、`shotgun.glb`（`blaster-g.glb`，霰弹枪）、`heavy.glb`（`blaster-e.glb`，重型枪）、`target.glb`（`target-large.glb`，靶面）、`target-fragment-a/b.glb`（击毁碎片）。三把枪按任务要求一并入库，后两把本步只入库不接入 |
| 17 | 特效贴图：Kenney Particle Pack（枪口火焰 / 火花 / 烟 / 光斑） | **已接入 14 张** | `_inbox/kenney-particle-pack.zip` 是步骤 2 就下载好的，本步直接从里面取，没有重新下载：`muzzle_01/04/05`（枪口火焰）、`spark_05`（击中 / 击毁火花）、`smoke_01`（弹痕外圈灼痕、闪避尘土）、`smoke_03/06`（击中烟团、爆炸烟、闪避尘土）、`scorch_01`（弹痕中心崩口，取中心子矩形）、`flare_01`（爆炸光晕）、`star_05`（弹道拖尾、枪口亮斑与火星、命中 / 爆炸光斑）、`fire_01`（爆炸闪光）；另有 `spark_01`、`spark_07`、`trace_01/02` 已入库但本步未使用（弹道与火星改用 `star_05`） |
| 18 | 音效：Kenney Sci-Fi Sounds（https://kenney.nl/assets/sci-fi-sounds ） | **已接入 7 个** | `audio/sci-fi-sounds/`：`laserSmall_000/001/002`（开火）、`explosionCrunch_000` + `lowFrequency_explosion_001`（击毁爆炸）、`forceField_001`（闪避气流）；`forceField_000` 已入库但本步未使用 |
| 19 | 音效：Kenney Impact Sounds（https://kenney.nl/assets/impact-sounds ） | **已接入 15 个** | `audio/impact-sounds/`：`impactMetal_medium_000/003/004`（换弹、击中地面）、`impactMetal_light_000/001/002/004`（击中金属墙、换弹退出弹匣、空仓）、`impactBell_heavy_004`（击毁确认音）、`footstep_concrete_000–003`（脚步）；`impactGlass_light_000/001/002` 已入库但本步未使用（命中提示音改用代码合成） |
| 20 | `_inbox/` 里现成的 zip | **有 1 个可用** | `kenney-particle-pack.zip`（步骤 2 下载）直接复用。枪械与音效包是本步新下载的，已一并放进 `_inbox/` |

**步骤 3 没有下载失败的项**：三个 Kenney 页面（`/assets/blaster-kit`、`/assets/sci-fi-sounds`、
`/assets/impact-sounds`）都返回 HTTP 200，页面写明 `CC0 License`；三个 zip 都下载成功
（1.72MB / 5.88MB / 0.80MB），文件头是 `PK\x03\x04`；解包后逐个核对了包内 `License.txt`，
三份都写明 `License: (Creative Commons Zero, CC0)`，已复制到 `public/assets/licenses/`。
落地到 `public/assets/` 的 45 个新文件全部校验过文件头（glb 为 `glTF`、png 为 `\x89PNG`、ogg 为 `OggS`）。

**下载方式说明**（以后再下 Kenney 的包会用到）：页面 HTML 里没有直接的 zip 地址，
`Continue without donating…` 链接上的 `data-download-id` 是包路径的十六进制
（`assets/blaster-kit` → `6173736574732f626c61737465722d6b6974`），
请求 `https://kenney.nl/download-link/<id>` 会返回 `{"url": "…"}` 的签名直链（带 `expires`）。

## 7. 步骤 3：下载成功但没有用到的素材

| 素材 | 来源 | 为什么没用 |
| --- | --- | --- |
| Kenney Blaster Kit 其余 38 个 GLB | Blaster Kit | 18 把枪里只挑了 3 把（步枪 `blaster-p`、霰弹枪 `blaster-g`、重型枪 `blaster-e`）；靶标只用了 `target-large`，`target-small` / `target-detail` 尺寸不合适 |
| Kenney Particle Pack 其余 PNG（`flame_*`、`magic_*`、`star_*` 其余、`twirl_*` 等） | Particle Pack | 选定清单已覆盖枪口火焰 / 火花 / 拖尾 / 烟 / 光斑 / 弹痕；`flame_*` 的火苗形状不像枪口火焰 |
| Kenney Sci-Fi Sounds 其余 71 个 ogg | Sci-Fi Sounds | `laserLarge` / `laserRetro` 偏"激光炮"，`spaceEngine*` / `thrusterFire` 是 5 秒循环音，不适合单发 |
| Kenney Impact Sounds 其余 119 个 ogg | Impact Sounds | `footstep_carpet/grass/snow/wood` 地面材质不符（地面是防滑钢板）；`impactWood*` / `impactSoft*` 不适合金属表面 |

这些都没有放进 `public/assets/`（`check:assets` 会把磁盘上多出来的文件判为错误），
原始 zip 都在 `_inbox/`（`blaster-kit.zip`、`sci-fi-sounds.zip`、`impact-sounds.zip`）。

## 8. 步骤 3：仍为代码几何体 / 代码合成的部分

如实点名，汇报里也按这个口径：

- **枪身的青色自发光条**：代码生成的细长盒体，贴在枪身两侧。枪身本体是下载的模型。
- **靶机的立柱与底座**：代码几何体（圆台 + 圆柱）+ ambientCG Metal032 PBR 贴图。靶面是下载的模型。
- **靶机血条、弹壳、弹痕贴花、闪避残影、点光对象池**：代码生成。弹痕贴花与各项粒子用的贴图
  来自 Kenney Particle Pack。
- **音效合成层**：步枪开火声下面的低频冲击与咔哒、击中表面 / 地面的短促咔哒、换弹的机械咔哒、
  空仓的干涩咔哒、闪避的气流扫频、击毁的下行确认音，是 Web Audio 实时合成，没有音频文件；
  这些类别都至少有一个下载的 CC0 文件打底。**命中目标的提示音是纯合成**（`synth.js` 的 `ping`，
  1320Hz 短促正弦），没有对应的音频文件 —— 包里的 `impactGlass_light_*` 本来打算用它，
  最后没有接入。脚步声只有文件，没有合成层。
  （步骤 4 起 `impactGlass_light_*` 改作护盾碎裂声、`forceField_000` 改作重新开始提示音，
  见下面第 9 节。）

---

## 9. 步骤 4：计划用的素材 → 状态 → 实际使用

| # | 计划用的素材 | 状态 | 实际使用 |
| --- | --- | --- | --- |
| 21 | `_inbox/` 里的 Quaternius 包（Sci-Fi Essentials Kit / Animated Mech Pack / Ultimate Space Kit / Cyberpunk Game Kit / Ultimate Monsters 等） | **没有** | 步骤 4 开始时 `_inbox/` 里只有步骤 2、3 自己下载的压缩包（Kenney 四个包 + ambientCG 两个 zip + poly.pizza 的散装 glb），没有任何 Quaternius 的整包。按任务给的顺序，第 1 条走不通，直接走第 2 条 |
| 22 | quaternius.com 对应包页面的下载入口 | **不可用（许可不是 CC0）** | 与步骤 2 的结论一致：https://quaternius.com/license 现在是 QAL v1.0（Last updated: 8/28/2026），全文没有 CC0 字样，按素材纪律不能用。**没有从 quaternius.com 下载任何东西** |
| 23 | poly.pizza 上由 Quaternius 发布、页面标注 CC0 的单个模型 | **已接入 3 个（+3 个备用）** | `models/enemies/`：`drone-robot-enemy.glb`（Robot Enemy，工蜂）、`gunner-mech.glb`（Mech，炮手）、`roller-spiky-ball.glb`（Spiky Ball，滚雷）；`models/enemies/reserve/`：`robot-enemy-large.glb`（Robot Enemy Large，盾卫候选）、`tank.glb`（Tank，Boss 底盘候选）、`turret-cannon.glb`（Turret Cannon，Boss 炮塔候选）。来源页、直链、sha256 见 `public/assets/licenses/quaternius-polypizza.txt` 的「步骤 4」段 |
| 24 | 保底方案（用已有的 RobotExpressive 做三种变体） | **未启用** | 三个专用模型都拿到了带骨骼动画的版本（工蜂 15 骨骼 7 动画、炮手 13 骨骼 17 动画），滚雷按任务允许的「无骨骼、代码做滚动与闪烁」处理，**不需要保底方案**。`RobotExpressive` 仍然只用于主角 |
| 25 | 敌方与生存的音效 | **未新增下载** | 复用步骤 3 已入库的 Kenney 音频：`impactGlass_light_*`（护盾碎裂，步骤 3 入库未用）、`forceField_000`（重新开始，步骤 3 入库未用）、`laserSmall_001`（炮手开火，降调 0.62）、`lowFrequency_explosion_001` + `explosionCrunch_000`（滚雷爆炸 / 敌人被击毁）、`impactMetal_*`（工蜂撕咬、能量弹撞墙）。新增的只有 `synth.js` 里的合成层 |

**步骤 4 没有下载失败的项**。6 个 poly.pizza 模型页面都返回 HTTP 200，6 个 `static.poly.pizza`
直链都下载成功、文件头是 `glTF`，并且重新下载后 sha256 与落地文件一致。

**选型时核对过的候选**：一共从 poly.pizza 抓了 20 个 Quaternius 的 CC0 模型到 `_inbox/enemies/`，
按「三种轮廓一眼可分」筛掉 14 个（多数是静态道具或与已有模型撞轮廓），
落地的 6 个是筛完的结果。筛选依据与淘汰名单没有逐个留档，原始文件都在 `_inbox/enemies/`。

**与任务描述的偏差（如实记录）**：

- 任务写工蜂是「扁平四足爬行机」，实际用的 `Robot Enemy` 是**双足**的圆顶爬行机
  （模型尺寸 1.296 × 0.71 × 0.462，15 根骨骼里只有 `Foot.L` / `Foot.R` 两只脚）。
  poly.pizza 上 Quaternius 的 CC0 模型里没有找到带动画的扁平四足爬行机。
  缩放到 0.62 米高之后它仍然是三种敌人里最矮、最小的一个，轮廓与另外两种区分得开。
- 炮手的模型宽度约 2.1 米（双肩炮），远大于逻辑层的碰撞圆半径 0.6 米。
  贴墙时肩炮会伸进墙里；敌人之间的分离半径另外用了 `sepRadius: 0.95` 缓解重叠。
- 滚雷按任务允许的方式处理：模型无骨骼无动画，滚动与闪烁全部由代码完成。

## 10. 步骤 4：仍为代码几何体 / 代码合成的部分

如实点名，汇报里也按这个口径：

- **敌人头顶血条、出生光圈、炮手预警线与末端光点、能量弹核心与拖尾、工蜂爪击弧光、
  爆炸冲击环、带重力的金属碎屑**：全部是代码生成的网格 / 粒子，贴图来自 Kenney Particle Pack
  的 `star_05.png`、`spark_05.png`、`smoke_*`、`fire_01.png`、`flare_01.png`、`scorch_01.png`
  （步骤 3 已入库）。
- **滚雷的滚动与引爆闪烁、敌人的受击抖动 / 闪白 / 出生升起 / 死亡缩小消失**：代码演出。
- **玩家受击抖动**：代码补的（主角模型没有受击动画）；主角死亡用的是模型自带的 `Death`。
- **HUD 的护盾条 / 生命条 / 受伤方向弧 / 死亡提示**：DOM + CSS。
- **画面泛红、色差、低血量脉动、死亡变灰**：后期着色器新增的 uniform。
- **音效合成层**：新增 `scrape` / `charge` / `blast` / `beep` / `beepSequence` / `hurt` /
  `shieldBreak` / `shutdown`。其中**滚雷引信的滴滴声与炮手的蓄能音是纯合成**，没有音频文件打底。
- **敌人本体不是代码几何体**：三个敌人都是下载的模型；只有滚雷的动作（滚动 / 闪烁）是代码做的。

## 11. 步骤 4：许可证据的边界

- poly.pizza 的单模型下载包里**没有 License.txt**（步骤 2 的 28 个模型也是这样）。
  许可证据只有模型页面本身，逐页核对了 ① `Creator.Username === "Quaternius"`；
  ② 页面正文写明 `Public Domain (CC0)` 并链接到 https://creativecommons.org/publicdomain/zero/1.0/ ；
  ③ 页面 JSON 的 Licence 字段为 `CC0 1.0`。核对记录与 sha256 在
  `public/assets/licenses/quaternius-polypizza.txt`。
- 没有第三方许可文件可供交叉验证，这一点如实写明。

---

## 12. 步骤 5：计划用的素材 → 状态 → 实际使用

| # | 计划用的素材 | 状态 | 实际使用 |
| --- | --- | --- | --- |
| 26 | 三把枪各用一个不同的枪械模型（Kenney Blaster Kit 或 Quaternius 枪械） | **已接入** | 步骤 3 已入库的 3 个 GLB 本步接入：`rifle.glb`（`blaster-p`）→ 脉冲步枪、`shotgun.glb`（`blaster-g`）→ 熔切霰弹、`heavy.glb`（`blaster-e`）→ 轨道炮。三把枪都压成深色金属，各加一条自己的发光色条（步枪青、霰弹橙白、轨道炮青白） |
| 27 | 脉冲雷的模型 | **已接入** | `models/kenney-blaster-kit/grenade-a.glb`。步骤 3 下载的 `blaster-kit.zip` 里就有，本步才落地 |
| 28 | 霰弹 / 轨道炮 / 换枪 / 脉冲雷 / 掉落物 / 眩晕的音效 | **已接入 23 个** | Kenney Sci-Fi Sounds 19 个（`laserLarge_000–004`、`lowFrequency_explosion_000`、`forceField_002/003/004`、`explosionCrunch_001/002`、`impactMetal_000–004`、`thrusterFire_000`、`spaceEngineLow_000`、`engineCircular_000`）+ Kenney Impact Sounds 4 个（`impactPlate_heavy_000/001`、`impactMetal_heavy_000`、`impactPlate_medium_000`）。**全部 23 个都在 `src/audio/sfx.js` 里被引用**，逐个用途见 `CREDITS.md` 第 7、8 节 |
| 29 | B / C 区的陈设模型 | **已接入 3 个（实际用 1 个）** | `models/quaternius/crate-c.glb`（B 区用了 2 件：东墙、北墙的货箱）；`tank.glb`、`structure.glb` 落地并登记了，但两个区域都没用（原因见第 13 节） |
| 30 | 钢格栅贴图 MetalWalkway008 | **已接入（步骤 2 下载，步骤 5 启用）** | `textures/metalwalkway008_{color,normal,roughness,metalness,opacity}.jpg`（5 张）。步骤 2 就下载并校验过文件头，当时没有任何区域用；步骤 5 拿来做 C 区地面的 2 圈格栅环和 B 区围栏的格栅嵌板（alphaTest 镂空） |
| 31 | 掉落物的小模型 | **未下载，用代码几何体** | 任务允许「发光的几何造型加 PBR 材质」。三种掉落物（修复包 / 护盾电池 / 技能充能）是代码几何体 + PBR 材质 + 光柱 + 点光，没有为它们单独下载模型 |

**步骤 5 没有下载失败的项。** 本步没有新的联网下载动作：

- 三个 Quaternius 模型（`tank` / `structure` / `crate-c`）是**步骤 2 就下载到 `_inbox/pp/` 的候选**，当时没有落地。
  步骤 5 重新逐个打开了模型页核对许可（`Creator.Username === "Quaternius"`、页面写明
  `Public Domain (CC0)` 并链接到 CC0 全文、页面 JSON 的 `Licence` 字段为 `CC0 1.0`），
  并比对落地文件的 sha256 与 `_inbox/pp/` 里的原文件一致（三个都一致），才放进 `public/assets/`。
  核对记录写进了 `public/assets/licenses/quaternius-polypizza.txt` 的「步骤 5」段。
- 23 个音效全部来自步骤 3 已经下载好的 `sci-fi-sounds.zip` 与 `impact-sounds.zip`，没有重新下载。
- 钢格栅贴图来自步骤 2 下载的 `MetalWalkway008_1K-JPG.zip`。

`npm run check:assets` 当前结果：**通过**，162 个文件 / 57 个 glb / 34.09MB（上限 80MB）。

## 13. 步骤 5：下载成功但没有用到的素材

| 素材 | 来源 | 为什么没用 |
| --- | --- | --- |
| `models/quaternius/tank.glb` | https://poly.pizza/m/FA5daiyZQq | 17.7 × 4.6 × 10 米、带骨骼的履带坦克，远大于「贴墙陈设凸出墙面不超过 0.45 米」的约束；放进 B 区任何一个位置都会挡住通行或撞进碰撞体。已登记进 `manifest.json` 与运行时清单（`src/view/assets/manifest.js` 的 `MODELS.tank`），但没有任何区域调用 |
| `models/quaternius/structure.glb` | https://poly.pizza/m/ilWoURnbZW | 7.87 × 9.52 × 4.52 米的建筑结构件，尺寸与上面的原因相同。同样已登记、未使用（`MODELS.structure`） |
| Kenney Sci-Fi Sounds / Impact Sounds 里本步没选的其余 ogg | 两个 Kenney 包 | 步骤 3 的第 7 节已经列过淘汰理由（`laserRetro` 偏"激光炮"、`spaceEngine*` 是 5 秒循环音等），步骤 5 沿用同一批选择 |

这两个模型留在 `public/assets/` 里（`check:assets` 只校验文件与清单一致，不会因为"没被引用"报错），
汇报里按「下载成功但最终没有用到」如实点名，不说成已替换的场景元素。

## 14. 步骤 5：仍为代码几何体 / 代码合成的部分

如实点名，汇报里也按这个口径：

**武器库与技能**

- **三把枪的发光色条**：代码生成的细长盒体（`src/view/player/weaponView.js`），贴在枪身两侧。
  枪身本体是 Kenney Blaster Kit 的模型，只有这条发光条是代码几何体。
- **脉冲雷的青色自发光环**：代码生成的圆环，套在 `grenade-a.glb` 的模型外面。
- **霰弹的枪口火焰 / 8 条橙白弹道 / 击杀碎屑**、**轨道炮的蓄力光球 / 冲击环 / 光束 / 沿途电弧与烟 / 墙面灼痕**、
  **脉冲雷的拖尾 / 落点预览弧线与地面圆圈 / 电磁球 / 贴地冲击环 / 眩晕电弧**、
  **三种掉落物的本体 / 光柱 / 吸附轨迹**：全部是代码生成的网格与粒子，贴图来自
  Kenney Particle Pack 的 `muzzle_*`、`star_05`、`spark_05`、`smoke_*`、`fire_01`、`flare_01`、`scorch_01`
  （步骤 3 已入库）。特效全部事件驱动、走对象池。
- **镜头后坐 / FOV 外扩回弹 / 震屏**：`src/view/fx/cameraKick.js` 的代码演出。
- **HUD 的武器栏、脉冲雷冷却圆环、轨道炮蓄力环**：DOM + CSS。
- **音效合成层**（`src/audio/synth.js` 新增）：`shotgunFire`（霰弹开火的低频冲击）、
  `railFire`（轨道炮的重低音闷响）、`railCharge` / `railChargeFull` / `railChargeCancel`（蓄能上行音、
  蓄满提示、取消泄能）、`weaponSwitchStart` / `weaponSwitchEnd`（收枪 / 举枪到位）、
  `reloadCancel`（换弹被打断）、`grenadeThrow` / `grenadeLand` / `grenadeExplode` / `grenadeReady` /
  `grenadeDenied`（抛出、落地、起爆、冷却完成、冷却没好）、`enemyStun`（眩晕电流声）、
  `pickupDrop` / `pickupCollect` / `pickupExpire`（掉落物出现、拾取、消失）。
  这些类别**都叠了下载的 CC0 音频文件打底**（见 `CREDITS.md` 第 7、8 节），只有合成层是代码生成的。

**B 区「熔炼厅」**（模型道具 59 件，全部贴墙或挂在吊顶下）

- **仍是代码几何体**：地面、墙、踢脚线、吊顶与桁架；8 根熔炉立式罐体（裙座 / 罐身 / 3 道箍环 /
  观火缝 / 肩台 / 烟道 / 侧竖管）；6 段矮墙（机组：底座 + 顶板 + 3 根竖管 + 状态灯条；
  管束：底座 + 3 根并行管 + 3 道支架）；6 段熔池围栏（立柱 + 黄黑条纹顶杆 + 中杆 / 底杆 +
  格栅嵌板，全部画在 0.2 米厚的碰撞盒里）；熔池池沿；4 个墙面熔炉外壳（本体 / 加强筋 / 炉门框 /
  发光观火缝 / 烟道）；6 根墙面粗管；2 扇高窗；吊杆、桥式起重梁、小车、浇包（罐体 / 口沿 / 熔液 /
  吊梁 / 钢缆）、料斗（漏斗 / 口沿 / 出料口 / 吊杆）；顶灯灯体。
  这些全部是「代码几何体 + ambientCG PBR 贴图」，不是下载的模型。
- **熔池着色器**：自定义 GLSL（`src/view/level/zoneB.js`），两层滚动的熔岩贴图 + 噪声扰动 UV，
  贴图自身亮度当「暗壳 / 亮液」遮罩。熔岩贴图是步骤 2 入库的 `lava004_color.jpg`。
- **热浪**：池面上方 4 片交叉的上升噪声片（加色混合），噪声贴图是 Kenney Particle Pack 的 `smoke_01.png`
  克隆一份改成 MirroredRepeat 平铺。**低档位不建**。
- **火星 / 蒸汽**：固定容量的点云对象池（高档 160 / 70、中档 90 / 40、低档 40 / 16），
  贴图是 `star_05.png` 与 `smoke_03.png`。
- **警示斑马线**：步骤 2 就有的 Canvas 贴花图集（`decals.js` 的 `zebra`）。

**C 区「核心井」**（模型道具 63 件）

- **仍是代码几何体**：环形墙（22 段墙板 / 21 根壁柱 / 竖向灯带 / 踢脚 / 腰线 / 门垛）；
  全部地面同心环（井口盖板 → 围边 → 钢板 → 格栅 → 钢板 → 格栅 → 钢板）与中央井口；
  四根立柱与全部残骸（断柱 / 断口茬口 / 外露钢筋 / 碎块）；竖井井壁 / 环形结构 / 竖肋 / 井顶；
  吊顶环 / 井口环梁 / 放射桁架；顶灯灯体；地面标识线（全部是自发光几何体，没有用贴花）。
- **竖井着色器 / 浮尘 / 残骸电火花**：自定义 GLSL + 固定容量对象池（浮尘 600、电火花 48），
  贴图是 Kenney Particle Pack 的 `light_01.png` 与 `spark_01.png`。
- **红色警戒**：C 区自己持有 15 份材质副本，警戒时加一层均匀的暗红自发光（线性 0.05–0.19），
  自发光材质换色换强度，腰线应急灯带亮起。光源 / 光柱 / 雾 / 主光转红由共享代码
  （`render/lighting.js`、`render/volumetrics.js`、`render/environment.js`、`render/zoneTuning.js`）负责。

**B / C 两区都没有用到的模型**：C 区没有用 `tank` / `structure` / `crateC`；B 区用了 `crateC`（2 件）
但没用 `tank` / `structure`。原因是尺寸与「贴墙凸出不超过 0.45 米」的约束冲突。

---

## 15. 步骤 7：计划用的素材 → 状态 → 实际使用

| 计划 | 状态 | 实际 |
| --- | --- | --- |
| Boss 主体：CC0 大型机甲 / 机械模型的部件（躯干、肩甲、炮管、履带或底盘、管线） | 已完成 | 新下载 Quaternius 的 `Mech`（poly.pizza `4UvIHxnoSR`）当躯干；复用步骤 4 入库的 `tank.glb` 当履带底盘、`turret-cannon.glb` ×2 当肩炮；复用场景模型 `chimney_detailed` / `pipes-a` / `pipe` / `metal-support` / `vent` 当管线细节 |
| 钻头（带螺旋槽的锥体） | **代码生成** | 没有下载模型：`makeDrillGeometry` 生成带螺旋槽的锥面网格，材质用已入库的 ambientCG `brushedMetal` 法线 / 粗糙度 / 金属度贴图 |
| 背部散热核心 | **代码生成** | 外壳 + 12 片鳍片 + 发光球，代码几何体；外壳与鳍片挂 `brushedMetal` 细节贴图 |
| 胸口可炸开的装甲板 | **代码生成** | 4 块盒体 + Canvas 画的黄黑斜条贴图，叠 `paintedMetal` 细节贴图；炸开时按带重力的碎块处理 |
| PBR 贴图与法线细节 | 已完成 | 复用已入库的 ambientCG 贴图（`brushedMetal`、`paintedMetal`、`wallPanels`），按真实尺寸做盒投影展开第二套 UV |

## 16. 步骤 7：下载失败 / 不可用项

无。本步只新下载了一个文件（`models/boss/mech.glb`），一次成功；许可证据与 sha256 记录在
`public/assets/licenses/quaternius-polypizza.txt` 的「步骤 7」段，并已登记进
`public/assets/manifest.json`（163 个文件，`npm run check:assets` 通过）。

## 17. 步骤 7：下载成功但没有用到的素材

无。`models/boss/mech.glb` 的四肢与头部骨骼在拼装时丢弃（只烘焙 `Torso / Chest / Body` 三个骨骼），
其余部件全部用上。

## 18. 步骤 7：仍为代码几何体 / 代码合成的部分

如实点名，汇报里也按这个口径：

- **Boss 专属的三个部件都是代码生成的几何体**（钻头、背部散热核心、胸口装甲板），不是下载的模型。
  它们挂了 ambientCG 的 PBR 细节贴图与法线，但几何体本身是代码算出来的。
- **Boss 的传感器头、6 盏警示灯、钻头卡箍、4 条黄黑警示漆条**：代码几何体。
- **地面预警**（扇形 / 直线带 / 圆形 / 双直线 / 熔流圈）：自定义着色器，代码生成。
- **招式特效**（熔柱、灼烧区、回旋光束、冲击波、裂纹、拖尾、碎块、蒸汽、白闪、余烬）：代码生成的
  网格与粒子，粒子贴图来自 Kenney Particle Pack。
- **Boss HUD 与 Boss 音效合成层**：DOM + CSS / Web Audio 合成，没有新的音频文件。
