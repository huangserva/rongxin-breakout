# 《熔芯突围》移动端与演示模式

## 安卓调试包

在项目目录运行 `npm ci` 和 `npm run apk`。脚本先构建网页并同步至 Capacitor，再调用 Gradle Wrapper，产物为 `release/熔芯突围-debug.apk`。也可以运行 `npm run android:sync` 只更新安卓工程里的网页资源。

默认使用 `/usr/local/opt/openjdk@17` 和 `~/Library/Android/sdk`。可用 `RONGXIN_JAVA_HOME` 和 `ANDROID_HOME` 指定其他路径。SDK 需要 Platform 34 和 Build Tools 34.0.0。Gradle 本地缓存和 Android 调试签名副本位于忽略提交的 `.tmp/android-build`。APK 用于调试安装。

```sh
~/Library/Android/sdk/platform-tools/adb install -r release/熔芯突围-debug.apk
~/Library/Android/sdk/platform-tools/adb shell am start -n com.m78.rongxin/.MainActivity
```

## 触屏操作

左半屏按下的位置是虚拟摇杆中心。右半屏拖动转向。右下角可按住开火和瞄准，点按换弹、闪避或换枪。按住「投雷」预览轨迹，松开投出脉冲雷。屏幕上没有另一根转向手指时，按住开火按钮也能拖动转向。右上角暂停，Android 返回键在战斗中打开暂停界面，随后再按会打开退出确认。应用切到后台后，从暂停界面点按「继续」。

首次进入触屏模式时默认使用中画质。报告内存不超过 4 GB 或逻辑核心数不超过 4 的设备默认使用低画质。画质设置可在菜单中即时修改并保存。移动端渲染 DPR 上限为 1。帧率连续 1.5 秒低于 40 FPS 时分辨率降低 10 个百分点，最低为 60%。帧率连续 4 秒高于 49 FPS 时逐级恢复。低画质沿用贴图、HDRI、模型和战斗特效，关闭阴影、泛光、光柱和浮尘。GPU 无法写入半浮点颜色缓冲时，后期改用 8 位缓冲、跳过泛光，环境光由半球光提供。

拖动转向时，准星 6° 内有可见敌人会降低 40% 的转向灵敏度，并按手指位移轻微拉向目标中心。此功能不会触发开火。

## 网址参数

| 参数 | 效果 |
| --- | --- |
| `?touch=1`、`?touch=0` | 强制开启或关闭触控 |
| `?touchsens=0.8` | 设置触屏转向灵敏度倍率，接受 0.3 至 3 |
| `?assist=0` | 关闭触屏瞄准辅助 |
| `?demo=1` | 跳过菜单和引导，自动战斗并按 A→B→C 推进，阵亡 2 秒后从当前区域重试 |
| `&bot=perfect`、`&bot=clumsy` | 使用较快或较慢的演示机器人 |
| `&clean=1` | 隐藏战斗 HUD、准星、伤害数字和敌人头顶血条 |
| `&hud=min` | 仅显示生命、护盾与弹药 |
| `&clean=1&letterbox=1` | 添加上下黑边 |
| `&sound=1` | 启用演示音效。浏览器通常要求先点击一次页面 |
| `&timescale=0.5` | 使用半速演示，范围为 0.1 至 2 |
| `&cam=cine\|orbit\|top` | 轮换电影机位、持续环绕或俯瞰 |
| `&zone=A\|B\|C`、`&seed=42`、`&fx=low\|mid\|high` | 选择出生区域、随机种子或画质 |

演示模式支持竖屏，默认静音，使用独立的会话设置。机位切换只作用于渲染相机。可用 `?demo=1&clean=1&cam=cine&seed=42` 录制。机器人使用公开状态和玩家输入接口，按距离和敌人类型切换三把枪，在预估落点能覆盖敌人时投出脉冲雷。

## 验证

运行 `npm test`、`npm run check:assets`、`npm run build`。构建后可用 `node scripts/mobile-smoke.mjs` 在 Chrome 检查 主菜单、10 秒纯画面演示、896×414 触控、WebGL 恢复和竖屏演示，截图写入 `docs/shots/merge-*.png`。可通过 `CHROME_PATH` 指定 Chrome 路径。
