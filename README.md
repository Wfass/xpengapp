# 小鹏友（XPeng）

面向小鹏汽车国内账号的非官方开源车控客户端、协议库与逆向调研仓库。

本仓库包含三部分内容：Android 车控应用 **小鹏友**（`apps/mobile`，包名 `com.logiconsole.xpcarinfo`）、零外部依赖的 TypeScript 协议库（`packages/protocol`），以及协议取证文档与命令行工具（`docs/research/`、`scripts/`）。

> [!WARNING]
> **非官方项目声明**：本项目为个人学习与自用研究产物，与小鹏汽车无任何关联。车控、直线召唤、靠近自动解闭锁等能力涉及实体车辆操作，使用前请确认周边环境安全并自行承担风险。

---

## 核心功能特性

客户端基于 React Native 新架构（Fabric / TurboModules + Hermes）构建，车辆与账号业务请求直连小鹏国内服务（`apps.xiaopeng.com` / `apps-uc.xiaopeng.com`；仅应用内检查更新会访问 GitHub Releases API），登录凭据仅保存在本机，不经过第三方服务器。

> **机型与车型边界**：本项目主要在小鹏 **P5**（车型代码 `D55` / `DF`）实车验证。云端 MQTT 车控与遥测依赖车端自身支持情况；BLE V2 数字钥匙路由、电动尾门及直线召唤当前仅在 P5（`DF`）上完成实测与启用。

### 登录与会话管理
- 支持国内账号手机号 + 4 位短信验证码登录，内置 WebView 易盾滑块校验（发码 `SMS` 与登录 `LGN` 两道校验）。
- 后台每 30 分钟自动刷新令牌（`refreshToken` 轮换）；切网或瞬时网络故障不会强制退出登录，仅在服务端明确拒收令牌时提示重登。

### 三屏主界面

| 页面 | 主要能力 |
| --- | --- |
| **车控** | 展示剩余续航、SOC 40 格电量刻度及门锁/五门/尾门/车窗/遮阳帘/太阳能天幕状态；支持 4 格可自定义快捷控制；提供空调与温控面板（16°C–30°C 步进 1°C 调温、极速降温 18°C / 极速升温 32°C / 高温抑菌 32°C 一键情景）、车身控制与安全面板（中控锁、电动尾门、临停、车窗通风/关闭、遮阳帘开合、闪灯、鸣笛、哨兵模式开关）。<br>**车控页内专享入口**：**远程查看**（Media3 ExoPlayer 播放车端 RTMP 实时视频流，支持前/后/左/右四视角切换，仅车主账号可用）、**直线召唤·蓝牙**（蓝牙直连控制车辆直线前进或后退，松手即刻制动停止）、**连接充电桩·蓝牙**（BLE 扫描并直连 `XPAC` 前缀的小鹏蓝牙私桩，支持启停充电）。 |
| **状态** | 只读车辆遥测，涵盖 5 个分区：电池与充电系统（续航、电量、总里程、充电上限、快/慢充口、预计充满、预约充电、电池保温）、上次充电统计（用电量、时长、完成时间、增加续航）、四轮胎压监测（FL/FR/RL/RR 与异常告警）、定位与行驶遥测（经纬度、航向角、车速、GCJ-02 坐标系、电源状态）、低频只读状态（远程启动、哨兵影像与灵敏度、维修模式、主驾座椅加热/通风）。 |
| **设置** | 账户与脱敏车辆档案；靠近自动解闭锁（BLE 后台判距、15 秒采样/手动阈值标定、WiFi SSID 与地点例外抑制规则、详细诊断日志）；云端 MQTT 链路状态、往返延迟与手动重连；主题切换（跟随系统 / 浅色 / 深色）；基于 GitHub Releases 的应用内检查更新与按 ABI 自动下载安装。 |

### 蓝牙优先 + 云端兜底与靠近自动解闭锁
- **指令路由**：P5（`DF`）上支持 BLE V2 的指令（解锁/锁车、闪灯、车窗升降）优先走本地蓝牙，蓝牙不可达时自动回退云端 MQTT；电动尾门仅支持蓝牙近车操作。
- **靠近自动解闭锁**：前台保持 BLE 连接，退到后台切换为前台服务扫描判距；自动闭锁在蓝牙断开后支持云端 MQTT 兜底，并结合车速、挡位、驾驶位座椅与车锁状态避免车内误解锁。

### Android 桌面小组件（三档规格）
提供 `2×2`（紧凑状态行 + 4 格快捷指令）、`1×4`（4 格快捷指令）、`2×4`（续航/电量 16 段刻度条、中控锁胶囊、动态状态副行 + 4 格快捷指令）三档桌面组件：
- 4 格键位与主 App「快捷控制」配置实时同步，可从 14 项内置指令中任选 4 项（中控锁、空调、闪灯、鸣笛、关闭车窗、车窗通风、打开/关闭遮阳帘、极速降温、极速升温、高温抑菌、哨兵模式、电动尾门、开启临停）。
- 点击键帽通过 Android `HeadlessJsTaskService` 在后台无界面下发车控指令，无需打开主应用；支持系统明暗主题自适应。

---

## 项目结构与技术栈

```text
.
├── apps/mobile/             # Android 客户端「小鹏友」（React Native + Kotlin 原生模块与桌面组件）
│   ├── App.tsx              # 登录路由与三屏外壳
│   ├── src/core/            # 会话、MQTT/BLE 链路、靠近判距、私桩、召唤、应用内更新、组件桥接
│   ├── src/ui/              # 页面、控制面板、滑块弹层、RTMP 播放器组件
│   └── android/             # Gradle 工程、原生网络/MQTT/BLE/RTMP 模块与三档 AppWidget
├── packages/protocol/       # 纯 TypeScript 协议库（@xpeng/protocol，无外部运行时依赖）
├── scripts/                 # Node 单测（*.test.mts）、协议验证脚本及 Python 命令行调试工具
├── docs/
│   ├── research/            # 逆向协议调研正文、附录与专项文档
│   └── design/              # 界面与组件定稿 HTML
└── .github/workflows/       # GitHub Actions Release 自动构建流水线
```

### 主要技术栈与版本

| 层次 | 技术与版本 |
| --- | --- |
| Workspace 与包管理 | Node.js `>= 22.11.0`、`pnpm 12.4.1`（monorepo） |
| 移动端前端 | React `19.3.0`、React Native `0.88.1`（New Architecture + Hermes）、TypeScript `6.0.3`、NativeWind `4.2.7` / Tailwind CSS `3.4.17` |
| Android 原生 | Kotlin `2.2.0`、Gradle `9.4.1`、Media3 ExoPlayer `1.5.1`（含 `media3-datasource-rtmp`）、`minSdk 26` / `targetSdk 36` / `compileSdk 37` / `NDK 27.1.12297006` |
| 加密与协议 | `@noble/ciphers`、`@noble/hashes`、纯 TS 协议状态机与帧编解码 |
| Python 调试环境（可选） | `pixi` 管理的 Python `3.13` + OpenJDK `21`（见 `pixi.toml`） |

---

## 环境要求与快速开始

### 前置环境
- **Node.js** `>= 22.11.0` 与 **pnpm** `12.4.1`
- **JDK 21**（推荐使用 Temurin 21 或通过 `pixi` 提供）
- **Android SDK**（安装以下组件）：
  - `platforms;android-37.0`
  - `build-tools;37.0.0`
  - `ndk;27.1.12297006`
- 可选：**pixi**（仅在需要运行 `scripts/` 下的 Python 协议或取证脚本时安装）

### 1. 安装依赖与运行检查

```bash
pnpm install --frozen-lockfile

# TypeScript 类型检查
pnpm --filter @xpeng/mobile typecheck

# 运行协议与前端逻辑单元测试（Node 内置测试运行器）
node --test scripts/*.test.mts

# 运行 Android 原生逻辑 JVM 单元测试
cd apps/mobile/android && ./gradlew testDebugUnitTest
```

### 2. 本地调试运行

连接已开启 USB/无线调试的 Android 真机或启动模拟器后：

```bash
# 终端 1：启动 Metro
pnpm --filter @xpeng/mobile start

# 终端 2：构建并安装 Debug 包
pnpm --filter @xpeng/mobile android
```

### 3. 本地构建 Release APK

```bash
pnpm --filter @xpeng/mobile build:apk
```

> 本地 `build:apk` 需先按下一节配置签名；只做调试请用 `pnpm --filter @xpeng/mobile android` 构建 Debug 包。

构建完成后，会在 `apps/mobile/android/app/build/outputs/apk/release/` 下生成 `arm64-v8a`、`armeabi-v7a` 与 `universal` 三个 APK。

- **签名配置**：Release 构建必须提供 Release 签名，缺少时 Gradle 会直接报错（不再回退至 `debug.keystore`，因为 debug 密钥是公开的）。在 `apps/mobile/android/keystore/signing.properties`（已在 `.gitignore` 中忽略）中填写：

  ```properties
  xpReleaseStoreFile=keystore/your-release.jks
  xpReleaseStorePassword=<your-store-password>
  xpReleaseKeyAlias=<your-key-alias>
  xpReleaseKeyPassword=<your-key-password>
  ```

- **版本号规则**：`versionCode` 默认按构建时刻的 epoch 分钟数自动单调递增（也可用 `-PxpVersionCode` 显式覆盖），避免本地包与 CI 正式版因号段冲突导致无法覆盖安装；`versionName` 可通过 `-PxpVersionName=<version>` 指定。
- **安装到设备**：

  ```bash
  adb install -r apps/mobile/android/app/build/outputs/apk/release/app-arm64-v8a-release.apk
  ```

### 4. Python 命令行协议工具（可选）

`scripts/` 中包含用于协议研究与命令行验证的脚本（如 `login.py`、`renew.py`、`mqtt-send.py`、`probe.py`）。运行前需在 `.gitignore` 的 `work/local.env` 中配置本地环境变量（格式见 [`scripts/local_env.py`](scripts/local_env.py)）：

```env
XP_SECRET=<client-signing-secret>
XP_DI=<device-id>
XP_UID=<account-uid>
XP_VIN=<vehicle-vin>
```

通过 `pixi` 的 `rev` 环境运行，例如查看令牌状态或执行续期：

```bash
pixi run -e rev python scripts/renew.py status
pixi run -e rev python scripts/renew.py auto
```

---

## 发布构建与 CI 说明

仓库的自动化发版流程定义在 [`.github/workflows/release.yml`](.github/workflows/release.yml)：

- **触发方式**：
  - 推送 `v*` 格式标签（例如 `v0.9.0`）时，自动构建并发布同名 GitHub Release；`versionName` 自动去掉前导 `v`，与客户端内更新逻辑（[`apps/mobile/src/core/update.ts`](apps/mobile/src/core/update.ts)）保持一致。
  - 手动触发 `workflow_dispatch` 时，仅执行构建并上传名为 `apks` 的 Workflow Artifact（版本号占位 `0.0.0-dev`），不会创建 Release。
- **所需 GitHub Secrets**：
  - `XP_RELEASE_KEYSTORE_B64`：Release keystore 文件的 Base64 编码内容
  - `XP_RELEASE_STORE_PASSWORD`：Keystore 密码
  - `XP_RELEASE_KEY_ALIAS`：密钥别名
  - `XP_RELEASE_KEY_PASSWORD`：密钥密码
- **产物命名**：自动重命名为 `xpcarinfo-<version>-arm64-v8a.apk`、`xpcarinfo-<version>-armeabi-v7a.apk` 与 `xpcarinfo-<version>-universal.apk`，供应用内更新按设备主 ABI 精准拉取。

---

## 相关文档索引

协议细节、接口字段与排查依据统一维护在 `docs/research/` 中，此处仅作索引：

- [`docs/research/xpeng-app-teardown.md`](docs/research/xpeng-app-teardown.md) —— 小鹏国内版 App 协议逆向调研正文（端点、签名、登录与续期、MQTT 指令、BLE 数字钥匙、错误码等）
- [`docs/research/xpeng-app-teardown-appendix.md`](docs/research/xpeng-app-teardown-appendix.md) —— 逆向调研附录（脱敏后的实测样本、常量与历史取证记录）
- [`docs/research/xpeng-ble-charging-pile.md`](docs/research/xpeng-ble-charging-pile.md) —— 小鹏蓝牙私桩协议调研（GATT 布局、握手与启停充电）
- [`docs/research/xpeng-mqtt-command-candidates.md`](docs/research/xpeng-mqtt-command-candidates.md) —— 云端 MQTT 指令候选清单与跨来源核对
- [`docs/research/mijia-integration.md`](docs/research/mijia-integration.md) —— 自研车控接入米家的可行路径评估

---

## 安全与免责声明

1. **非官方声明**：本项目为独立开发的开源研究项目，与小鹏汽车官方无任何隶属或合作关系，商标及车辆服务均归原权利人所有。
2. **单会话约束**：小鹏账号存在单端登录限制，在自研客户端登录同一账号会将官方小鹏 App 踢下线；两者切勿混用同一会话。
3. **凭据与隐私保护**：
   - 切勿将真实手机号、短信验证码、Access/Refresh Token、VIN、车牌号、设备 MAC 或签名密钥提交到 Git 仓库、Issue 或 Pull Request 中。
   - 本地调试生成的令牌与抓取文件（`work/`）以及正式签名文件（`apps/mobile/android/keystore/*.jks`、`signing.properties`）均已列入 [`.gitignore`](.gitignore)，请勿强制追踪。
4. **合规与安全使用**：请勿对线上服务实施压测、批量枚举或未授权探测；涉及车辆解锁、召唤、远程启动等物理动作时，请务必确认车辆处于安全可控状态。使用本项目所产生的一切风险与后果均由使用者自行承担。
