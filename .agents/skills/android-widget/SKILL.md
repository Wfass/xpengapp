---
name: android-widget
description: 改 `apps/mobile` 的桌面组件（Android AppWidget / RemoteViews）时加载。涉及新增或调整组件规格、改组件布局与文案、组件点击下发车控、组件读数刷新、排查「无法加载微件」或图标豆腐块。
---

# 桌面组件

三档组件（2×2 / 1×4 / 2×4）在 `apps/mobile/android/app/src/main/java/com/logiconsole/xpcarinfo/widgets/`，
布局与资源在 `android/app/src/main/res/{layout,xml,drawable,values,values-night}/widget_*`。

**视觉唯一真相是两份定稿导出**（C1 阳极氧化铝面板，经 UX 审计两轮收敛）：
`docs/design/3decc66e5de249bba4020d5cc17ac521.html`（明色）与
`docs/design/24787809af8749759f5bfd420ad2e3e9.html`（暗色）。改组件先读它们，
配色只允许取 `values/widget_colors.xml` / `values-night/widget_colors.xml` 里已有的色号。

交付前至少验证三件事：`npx tsc --noEmit`、`:app:assembleDebug`、组件在模拟器组件库里的预览（见末节）。

## RemoteViews 只认一批白名单类

布局里出现裸 `View`、`Space` 之类的占位控件，launcher inflate 时会抛
`Class not allowed to be inflated android.view.View`，桌面显示「无法加载微件」。
**间距一律用 `layout_margin`**，不要用空 View 撑开。

同理不能用的还有：

- **自定义控件**（除 `@RemoteView` 注解过的）——组件里只能用 `LinearLayout`、`FrameLayout`、`TextView`、`ImageView`、`ProgressBar` 这些框架类；
- **图标字体连字**（`fontFamily="@font/material_symbols"` 直出码位）——见下节；
  普通文本字体（`@font/space_grotesk` 这类）可以正常解析，最坏情况是静默回退到系统字体；
- **`setViewLayoutWidth`**——要 API 31，本项目 minSdk 是 26。

排查「无法加载微件」先看 `adb logcat | grep "Error inflating"`，堆栈里的行号直接指到布局的哪一行。

## 图标不能用字体，用 VectorDrawable

launcher 跑在自己进程里，**拿不到应用打包的字体**。早期用 `fontFamily="@font/material_symbols"`
直出 Material Symbols 码位，四个图标全渲染成豆腐块（2024-01-17，Pixel 4a / Android 13 实测）。

现在的做法：每项指令一个 VectorDrawable `res/drawable/ic_widget_<指令>.xml`，路径取自
**应用内 Material Symbols 字体子集的字形轮廓**（fontTools 导出、y 轴翻转，24dp 视口），
与主 App 的图标字形逐像素一致；填充色统一 `@color/widget_ink`（明暗各一套）。
强调橙 / 警示红 / 执行中键帽上的白字前景用 `setInt(iconId, "setColorFilter", color)` 覆盖，
不为每种底色另存一份图标。

新增指令时补一个 `ic_widget_*.xml` 并在 `WidgetShortcuts.META` 里登记（短标签 2–4 字，
资源名 `widget_label_*`）。

## 键帽与配色

键帽背景是 `<layer-list>`（`widget_keycap_*.xml`）：10dp 圆角 + 1dp 描边 + **底部 2dp 硬底边**，
没有模糊阴影。五套：常态 `normal`、空调激活 `accent`（橙底白字）、已解锁 `danger`（红底）、
中控锁执行中 `busy_danger`（降饱和红）、普通指令执行中 `busy`（凹槽禁用态）。

**取色一律传资源 id，绝不传已解析的 ARGB**：`setTextColorRes` / `setIconTintRes`
（`BaseWidgetProvider`）在 API 31+ 走 `RemoteViews.setColor(viewId, method, colorRes)`
（参数名就是 `colorResource`，Launcher 在 apply 时按当前主题解析），API 26–30 才退回
`context.getColor()`。写死 ARGB 的后遗症实测过：`cmd uimode night yes` 之后背景变暗、
字还是黑的，对比度掉到 2.2:1。

三态锁色由 `WidgetKeycap.state()` 决定（纯函数、有单测），锁状态统一走
`WidgetSnapshot.lock`（`WidgetLockState` 枚举，非 0/1 一律未知）：

| 锁状态 | 键帽 | 右上 6dp 角标 |
| --- | --- | --- |
| `lockState == 1` 已锁止 | 常态铝面 + `lock` + 「中控锁」 | 绿点 `widget_dot_safe` |
| `lockState == 0` 已解锁 | 红底 + `lock_open` + 「已解锁」 | 无 |
| `-1` 未知 | 常态铝面 + `lock` + 「中控锁」 | 无（**绝不误亮红灯**） |

空调 `acOn == 1` 切橙底；在途那格切禁用样式并在接收器里拦掉重入点击。
**锁状态未知时的在途文案只能是中性的「执行中…」**：既不能说「锁车中…」也不能说
「解锁中…」（`WidgetShortcuts.busyLabelResFor`）。

2×2 的两行键帽用 `weight` 等分 + 一条独立 6dp `FrameLayout` 间距条（不要用第二行的
`marginTop`），否则两行会差 6dp 高度。

## 16 段能耗刻度条

不用 16 个独立 View（RemoteViews 要 16 次跨进程 `setBackgroundColor`）。做法是
`widget_seg_track.xml`（16 段空槽）+ `widget_seg_fill.xml`（16 段全亮）+ 两条
`ProgressBar`（`widget_soc_bar` / `widget_soc_bar_charging`）共用几何、按是否充电切可见性。
段宽 8dp、间距 2dp、总宽 160dp——**第 i 段起点固定在 i×10dp**，所以 `max=16` 按 1/16 裁剪时
裁剪边界正好落在段间隙，不会切出半截刻度。

## 组件规格由 minWidth/minHeight 决定，不是 targetCell

只写 `targetCellWidth/Height` 而不写 `minWidth/minHeight`，launcher 会按最小尺寸分配格位——
2×2 组件被分到 1 列宽的窄条，四格标签全截成「远…」「开…」（实测）。

`minWidth/minHeight` 用经典格位公式：**每格 70dp 减 30dp**。

| 规格 | minWidth | minHeight |
| --- | --- | --- |
| 2×2 | 110dp | 110dp |
| 1×4 | 250dp | 40dp |
| 2×4 | 250dp | 110dp |

改完尺寸要**重新添加**组件实例才会生效：已放到桌面的实例沿用添加时的格位，
改代码不会让老实例自动变大。验证时清一次 launcher 数据（`pm clear com.google.android.apps.nexuslauncher`）再重新添加。

## 点击下发走无界面 JS 任务

签名链路、密钥池、MQTT 凭据全在 TypeScript，原生侧没有，所以原生做不了下发。
按钮点击 → `WidgetActionReceiver` → `WidgetHeadlessService` 起无界面 RN 运行时 → JS `runWidgetCommand()`。

- 任务名 `XpengWidgetAction` 在两侧各写了一遍（`WidgetHeadlessService.TASK_KEY` 与
  `widget-task.ts` 的 `registerHeadlessTask`），**必须逐字一致**，改一处要改两处；
- **点击后第一件事是写「正在执行…」并重画**（`WidgetSnapshot.beginPending` +
  `refreshAll`），不能等 JS 起来：冷启动 1–3 秒里毫无变化，用户会反复点、指令被重复下发；
- 同一格的重复点击由接收器拦掉（在途 35 秒内直接 return），既防重复下发，也不让点击
  穿透到根布局把 App 打开；
- 首选 `startService`；被系统拒绝（`BackgroundServiceStartNotAllowedException` /
  `ForegroundServiceStartNotAllowedException`）才退到 `startForegroundService`，并且由
  `onStartCommand` 立刻 `startForeground`——`HeadlessJsTaskService` 自己不发通知，五秒内
  没挂通知会被判 ANR。服务在 manifest 里声明了 `foregroundServiceType="shortService"`；
  两条都不行时写明确失败反馈并打开 App，绝不留「点了没反应」；
- 无界面任务里 `sessionStore` 停在 `loading`（`init()` 原本只在 `App.tsx` 的 effect 里跑），
  不主动初始化会把每次点击都判成「未登录」。`runWidgetCommand` 里已补这一步；
- P5 的门锁与闪灯走 BLE V2，下发前要先 `bleLink.autoPrepareV2()`，否则
  `executePreparedV2` 抛 `context is not prepared`。

## 读数刷新靠 App 推送

及时刷新靠 App 推：JS 拿到状态帧就写 `widget.snapshot` 到 SharedPreferences（`xpeng`
同名，键 `StorageKey.widgetSnapshot`），再调原生 `refreshWidgets()` 让组件重画。
`updatePeriodMillis` 仍设 1800000（30 分钟，系统下限），只负责「App 长期没打开」时
在 `onUpdate` 里清掉过期的执行反馈。

快照字段（两侧键名必须逐字一致，见 `widget-bridge.ts` 与 `WidgetSnapshot.kt`）：
`soc` / `rangeKm` / `updatedAt` / `isCharging` / `chargeRemainMin` / `lockState` /
`fiveDoorClosed` / `acOn` / `innerTemp` / `targetTemp` / `online` / `bleConnected` /
`pendingAction` / `feedbackAction` / `feedbackText` / `feedbackTone` / `feedbackUpdatedAt`。
三态字段用 `1 / 0 / -1`（`-1` = 未知），不要用布尔。

`pendingAction` 是「正在做什么」，`feedbackAction` 是「刚做完什么」——执行结束后前者清空，
1×4 / 2×2 还要靠后者在那一格短暂显示「已发送 / 失败」。

**两侧都会写这份 JSON**：原生写执行反馈，JS 写车辆读数。任何一侧写入都必须
「读旧 JSON → 只改自己那几个键 → 写回」，整包覆盖会把对方刚写的内容清空。

**没有读数时显示「—」而不是 0**：`WidgetSnapshot` 用 `Int?`，能耗条亮格数取
`Math.round(soc / 100f * 16)`，无读数时 0 格。宁可空条，也不要让用户把上次的数字当成现在的。

## 状态行优先级

`2×4` 顶栏副行与 `2×2` 优先状态词都由 `WidgetStatus`（纯函数、有单测）按这个顺序取：

1. 正在执行 → `widget_busy_text`「● 正在{动作}…」（动作词按当前状态取方向）
2. 刚完成（15 秒内）→ 成功 `widget_safe`「● 已锁止」/ 失败 `widget_danger_text`「● 失败：{原因}」
3. 五门未关 → `widget_danger_text`「● 车门未全关」
4. 充电中 → `widget_safe`「充电中 · 约 {N} 分充满」
5. 空调与车内温度 → `widget_muted`「空调 22°C · 车内 24°C」
6. 都没有 → 「点击右上刷新车况」

在途态超过 35 秒、反馈超过 15 秒即视为过期（无界面任务被系统掐掉时不会有人来清）。

## View ID 契约

`BaseWidgetProvider` 不用 `R.id.xxx` 直接引用，而是 `getIdentifier(name, "id", packageName)`
按名字查（三档布局共用一份拼装代码）。所以**布局里的 id 名字不能随便改**，改了组件不会报错，
只是那一块永远不更新：

| id | 谁用 |
| --- | --- |
| `widget_root` | 整卡点击打开 App |
| `widget_slot_0..3` | 四格点击（各自一个 PendingIntent） |
| `widget_icon_0..3` / `widget_label_0..3` / `widget_dot_0..3` | 每格图标、标签与安全绿点 |
| `widget_range_value` / `widget_soc_value` | 2×4 续航与电量百分比 |
| `widget_soc_bar` / `widget_soc_bar_charging` | 2×4 16 段能耗条（按是否充电切可见性） |
| `widget_lock_pill` / `_dot` / `_text` | 2×4 中控锁胶囊 |
| `widget_status` | 2×4 状态副行；2×2 紧凑读数 |
| `widget_online_dot` / `widget_ble_icon` / `widget_time` | 2×4 顶栏右列 |
| `widget_refresh` | 2×4 右上 48×48 刷新热区 |
| `widget_status_row` / `widget_status_dot` / `widget_priority` / `widget_refresh_small` | 2×2 顶栏（**整条 34dp 状态行就是刷新热区**，与键帽区零重叠） |

查不到 id 时全部静默跳过，方便三档共用同一段代码；代价是改名不会立刻炸，只能靠肉眼发现。

## 验收：用组件库预览代替拖放

ADB 模拟不了 launcher 的长按拖动，`input swipe` / `input motionevent` 都放不上桌面。
改用组件库预览——它同样是真实 RemoteViews inflate 真实布局，能验证渲染、尺寸与亮暗：

```
adb shell input swipe 540 700 540 700 1200   # 长按桌面
adb shell input tap 768 342                  # 微件
adb shell input tap 540 2160                 # 关掉首次提示
```

滚动到 `小鹏友` 后展开，`uiautomator dump` 里 `com.logiconsole.xpcarinfo:id/widget_root`
的 bounds 就是实际渲染尺寸。暗色用 `adb shell cmd uimode night yes` 切换，切完要
`am force-stop com.google.android.apps.nexuslauncher` 让 launcher 重新读配置。
