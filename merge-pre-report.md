# 《熔芯突围》预合并报告

`integration` 从步骤 5 的 `0a1e9a8` 快进到 `ui-audio` 的 `e675cce`，再合并 `mobile-prep` 的 `a3f56f0`。所有提交与构建都在 `/Users/serva/Desktop/m78-rongxin-merge` 执行。步骤 6、7 留待后续合并 `main`。

## 冲突处理

| 文件 | 处理方式 |
| --- | --- |
| `src/main.js` | 保留 UI 会话、固定步进、单次事件分发、音频总线、命中停顿及截图库。按截图、演示、触屏、键鼠的优先级选择输入。整合移动端暂停、分辨率重采样、上下文恢复、演示机位及音频解锁。通过异步启动函数兼容已有 Vite 构建目标。 |
| `src/view/createView.js` | 合并三档热切换及移动分辨率。切换档位时沿用当前 DPR 上限和缩放比例。演示导演机位由渲染层覆盖，原越肩机位继续使用设置中的镜头震动。WebGL 恢复后重新生成环境贴图并刷新主阴影。 |
| `index.html` | 采用移动端安全区 viewport、应用描述与 SVG 图标，沿用步骤 8 的标题和 HUD 节点。 |

以下文件由 Git 自动合并，已核对接线。

| 文件 | 核对结果 |
| --- | --- |
| `src/view/render/post.js` | HDR 场景、泛光、调色与输出转换、FXAA 沿用步骤 9。缺少半浮点颜色缓冲时降低为 8 位并跳过泛光。 |
| `src/view/render/environment.js`、`src/view/enemies/enemyViews.js` | 保留分区环境光、PMREM 恢复、半球光回退和录制时隐藏敌人头顶血条。 |
| `package.json`、`package-lock.json`、`vite.config.js` | 保留 Capacitor 与安卓打包脚本、Vite 相对路径和 Chrome 80／Safari 14 构建目标。应用启动路径使用兼容的 JavaScript 内置方法。 |
| `tests/helpers.js` | 测试与机器人继续复用移动方向和越肩瞄准换算，步骤 5 至 9 的测试用例通过。 |

## 演示与触控

- `?demo=1` 直接进战斗，跳过引导，默认静音并使用会话内的默认设置。保留 `zone`、`seed`、`fx`、`cam`、`timescale`、`sound` 和竖屏录制。阵亡后等待两秒，调用会话的本区重试。
- 机器人以霰弹应对近距离及逼近的滚雷，以轨道炮应对远距离和中远距离炮手，其他交火用脉冲步枪。轨道炮按蓄满后松开的协议开火，脉冲雷用落点预测检查是否覆盖敌人。
- A、B 区各先战斗，再沿打开的闸门步行推进。导航避开碰撞体和熔池，进入 C 区后继续战斗。路线复用流场实现，通过配置地图边界判定使通道接缝连通，敌人的既有流场参数继续沿用。默认种子 `20261203` 在模拟第 17.88 秒进入 B 区，第 35.17 秒进入 C 区。55 秒内三把枪均开火，投雷 3 次，击毁 15 名敌人。
- `?demo=1&clean=1` 隐藏战斗 HUD、步骤 8 的目标与提示、准星、伤害数字、头顶血条及演示阵亡面板。
- 触屏使用步骤 8 的菜单、暂停、重试与设置。增加换枪和投雷，按住投雷可预瞄，释放后投出。触点被系统取消或暂停时会清除预瞄。触控引导、操作说明和技能提示使用触屏文案。移动、转向和射击可并发。
- 首次触屏会话默认中画质，报告内存不超过 4 GB 或逻辑核心不超过 4 个的设备默认低画质。用户选定档位后可保存；DPR 上限为 1，动态分辨率为 60%–100%。安卓继续使用横屏、沉浸式界面和常亮，前后台切换暂停战斗、挂起音频，返回键进入暂停或退出确认。

## 验证

| 项目 | 结果 |
| --- | --- |
| `npm install` | 通过，安装 155 个包。npm 报告 5 项依赖审计提示。 |
| `npm test` | 127 项通过，含实走 A→B→C、三枪和投雷，以及触控换枪、点击锁存和取消投雷。 |
| `npm run build` | 通过，构建目标为 Chrome 80 和 Safari 14。浏览器自查使用本机 Chrome。 |
| `npm run check:assets` | 通过，162 个清单文件，总计 34.09 MB。 |
| `node scripts/mobile-smoke.mjs` | 通过。检查桌面主菜单、10 秒纯画面演示推进 595 步且无浏览器报错，另检查触屏多点输入、换枪与投雷、暂停继续、WebGL 恢复、竖屏演示及默认和持久化画质。 |
| `npm run apk` | Gradle 8.2.1 使用 `--no-daemon` 打包通过。APK 为 34,038,571 字节，APK v2 签名通过。包名 `com.m78.rongxin`，入口为 `com.m78.rongxin.MainActivity`。与 `dist` 对照，169 个 Web 文件逐字节一致。 |

APK 位于 [release/熔芯突围-debug.apk](release/熔芯突围-debug.apk)。SHA-256 为 `ff7cbfc2f7d05eabb2e2e6f994c909a75b36fb6ce540dcc1fea4fc5545d1937e`。验证范围为构建、签名和包内容，未安装到手机。已确认 Gradle 进程全部退出。

截图并排自查覆盖主菜单、无 HUD 战斗画面和触屏战斗 HUD。验证期间每次只运行一个无头 Chrome，浏览器及临时 HTTP 服务由脚本关闭。

- [主菜单](docs/shots/merge-menu.png)
- [纯画面演示](docs/shots/merge-demo-clean.png)
- [触屏战斗](docs/shots/merge-touch.png)

## 后续合并 main 的预计冲突与接线

预计最集中的是 `src/main.js` 的循环与回调、`src/sim/game.js` 的导演和重试、`src/sim/events.js` 与 `src/sim/enemies.js` 的 Boss／精英事件、`src/view/createView.js` 的 Boss 画面接线及 HUD。步骤 6 若同时实现升级界面，需核对 `src/ui/session.js`、`src/ui/interface.js`、`src/ui/interface.css`。步骤 7 若加入素材，复核 `CREDITS.md`、素材索引和 `check:assets`。这些是基于现有接口的预计冲突。

| 接线 | 合并时核对的行为 |
| --- | --- |
| 入口和事件 | 沿用 `createSession` 和 `session.step` 的冻结语义及一次 `game.drainEvents()`。会话先归集统计，视图、音效、音乐及 HUD 复用同一批事件。把 M4 新接线加到这一循环，接好 `state.gates`、`state.pillarsDown` 和警报。 |
| 难度与训练 | `createGame({ difficulty, training })` 继续传入。巡检伤害×0.70、生命×0.85，标准×1，熔毁伤害×1.35、生命×1.20、同屏上限加 4，熔毁 Boss 招式间隔倍率 0.8。倍率每项只计算一次。让正式第一波等待 `game.finishTraining()`，由 `session.training` 反映引导状态。 |
| 波次和闸门 | 用正式导演接替临时刷怪。将 `{ current, total, remaining, intermission }` 送到 `session.setWave(...)`，供顶部 HUD 与配乐使用。用 `session.ui.queueNotice(text)` 显示整备、清除和闸门消息，区域沿用 `state.zone`。 |
| 三选一升级 | 选择开始时调用 `session.showUpgradeChoice(options)`，冻结固定步并释放桌面指针锁。接入步骤 6 的卡片、触屏点选和生效逻辑。完成时调用 `session.setUpgrades(values)` 与 `session.finishUpgradeChoice()`，再从暂停页继续。演示需要自动选卡并继续，避免停在升级或暂停。 |
| 盾卫和掘心者 | 把 `session.setBossBar(name, hp, phase)` 的 `hp` 归一化为 0–1、`phase` 映射为数字 1–3，正式血条读取 `session.boss`，清除时传空名称。阶段警报走 `view.setRedAlert(flag)`，重试和离场恢复。将实际事件映射到 `destroy.elite`、`bossPhase`、`bossDefeated`，用于音效、命中停顿和配乐。 |
| 获胜和重试 | 消费最终一批逻辑事件后调用 `session.onRunEnd('victory', stats)`；命中率传 0–1，波次和升级可在参数中覆盖。阵亡沿用 `state.player.dead`。若导演引入检查点，统一 `game.restart()`、闸门、导演、升级、Boss、统计基线及演示恢复。 |
| 演示和触控 | 让机器人遵守清波、道中升级和正式闸门开放条件，用当前演示导航走物理通道。在现有按距离选武器的规则上加入盾卫与 Boss 的合法攻击时机。验证纯画面隐藏新波次、选择卡和 Boss 血条，触屏能继续、选卡和重试。 |

合入步骤 6、7 后应跑一局正常开局到击败掘心者的流程，再核对演示自动选卡、阵亡重试、各难度与移动端 HUD。
