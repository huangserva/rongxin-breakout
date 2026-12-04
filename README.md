# 熔芯突围 · Rongxin Breakout

一款原创的 3D 第三人称越肩射击游戏，基于 three.js 的网页游戏，并用 Capacitor 打包成安卓应用。游戏从一个空文件夹开始，主体由 **MiniMax M78 → M4** 在 MiniMax Code 中逐步开发完成。

> An original third-person shooter built with three.js (web + Android via Capacitor). The core game was developed step by step by MiniMax's M78/M4 models inside MiniMax Code.

[![点击观看 44 秒实机精华](docs/media/highlight-poster.jpg)](https://cdn.jsdelivr.net/gh/huangserva/rongxin-breakout@main/docs/media/highlight.mp4)

▲ 点击图片观看 44 秒实机精华（A 区开战 → B 区熔炼厅 → Boss 三阶段 → 通关，带配乐与音效）

## 实机视频

在 [Releases v1.0](../../releases/tag/v1.0) 下载（1920×1080，带游戏配乐与音效，画面由演示模式的机器人操作）：

| 视频 | 时长 | 小体积版 | 原画质 |
|---|---|---|---|
| 完整一局：主菜单 → 三个区域 → Boss → 通关结算 | 5:31 | `rongxin-full-playthrough-1080p-small.mp4` | `rongxin-full-playthrough-original.mp4` |
| Boss 战 · 实玩视角（带界面） | 1:00 | `rongxin-boss-gameplay-hud-1080p-small.mp4` | `rongxin-boss-gameplay-hud-original.mp4` |
| Boss 战 · 电影机位（无界面） | 1:00 | `rongxin-boss-cinematic-1080p-small.mp4` | `rongxin-boss-cinematic-original.mp4` |
| Boss 战 · 半速慢镜头 | 0:25 | `rongxin-boss-slowmo-1080p-small.mp4` | `rongxin-boss-slowmo-original.mp4` |

## 截图

![Boss 战实机画面](docs/media/boss-highlight.gif)

![主菜单](docs/shots/final-menu.png)

| | |
|---|---|
| ![波次战斗](docs/shots/final-a-wave-combat.png) | ![三选一升级](docs/shots/final-upgrade.png) |
| ![Boss 第二阶段](docs/shots/final-boss-phase-2.png) | ![Boss 光束](docs/shots/final-boss-beam.png) |
| ![通关结算](docs/shots/final-victory.png) | ![手机触控](docs/shots/final-touch.png) |

## 游戏内容

赤环七号熔炼站失控。检修机器人「扳手」要打穿三个区域，停下核心井里的掘进机械「掘心者」。

- **一局流程**：主菜单（巡检 / 标准 / 熔毁三档难度）→ A 区装卸坞 → 整备三选一升级 → B 区熔炼厅 → C 区核心井 → 三阶段 Boss → 结算评级，一局约 5 分钟。
- **武器**：脉冲步枪、霰弹枪、轨道炮（蓄力）、脉冲雷，外加闪避。
- **敌人**：蜘蛛工蜂、机甲炮手、自爆滚雷、举盾精英，以及三阶段 Boss「掘心者」。
- **画面**：PBR 材质、HDRI 环境光、实时阴影、泛光、体积光柱、分区调色，高中低三档画质。
- **声音**：程序化生成的动态配乐与音效、命中停顿。
- **平台**：桌面浏览器（键鼠）与安卓手机（横屏触控）。

## 怎么玩

安卓：在 [Releases](../../releases) 下载 APK 安装（调试签名，需要允许安装未知来源应用）。

电脑：

```bash
npm install
npm run dev
```

然后打开终端提示的地址。

| 操作 | 键鼠 | 触屏 |
|---|---|---|
| 移动 | WASD | 左侧摇杆 |
| 视角 | 鼠标（点击画面锁定） | 右侧拖动 |
| 开火 / 瞄准 | 左键 / 右键 | 开火 / 瞄准按钮 |
| 换弹 / 闪避 | R / 空格 | 换弹 / 闪避按钮 |
| 换枪 / 投雷 | 1–3 / Q | 换枪 / 投雷按钮 |
| 暂停 | Esc | 暂停按钮 |

演示模式（机器人自动游玩，适合录屏）：

- `?demo=1&sound=1`：从头打完整一局
- `?demo=1&zone=C&boss=1&sound=1`：直接进入 Boss 战
- 可叠加 `&clean=1`（隐藏界面）、`&cam=cine`（电影机位）、`&timescale=0.5`（慢镜头）、`&letterbox=1`（上下黑边）

## 开发

```bash
npm test               # 175 项自动测试（含机器人从 A 区打到通关）
npm run build          # 生产构建，输出到 dist/
npm run check:assets   # 核对素材清单与许可
npm run apk            # 打包安卓调试 APK（需要 JDK 17 与 Android SDK 34）
```

结构：`src/sim` 是逻辑层（固定步长、可在 Node 中测试），`src/view` 是 three.js 表现层，`src/input` 是键鼠与触控输入，`src/demo` 是演示机器人，`android/` 是 Capacitor 工程。

## 开发过程与分工

提交历史保留了逐步开发的过程：

| 步骤 | 内容 | 完成者 |
|---|---|---|
| 1–2 | 骨架与控制器、画面底座（素材管线、光影、A 区场景） | MiniMax M78 |
| 3 | 脉冲步枪与射击反馈（中途由 M4 接手完成） | M78 → M4 |
| 4–7 | 敌人与 AI、武器库与 B/C 区场景、波次与升级、三阶段 Boss | MiniMax M4 |
| 8–9 | 界面流程、配乐与混音 | 其他 AI 辅助 |
| 移动端 | 触控、演示模式、安卓打包，以及各部分合并 | 其他 AI 辅助 |

## 素材与许可

游戏内所有第三方素材均为 **CC0**（Kenney、Quaternius via Poly Pizza、Poly Haven、ambientCG、three.js 示例模型 RobotExpressive），逐项来源见 [CREDITS.md](CREDITS.md) 与 `public/assets/licenses/`。
