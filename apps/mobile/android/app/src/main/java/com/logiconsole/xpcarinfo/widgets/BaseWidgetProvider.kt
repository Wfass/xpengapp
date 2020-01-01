package com.logiconsole.xpcarinfo.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import android.view.View
import android.widget.RemoteViews
import com.logiconsole.xpcarinfo.MainActivity
import com.logiconsole.xpcarinfo.R
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 三档桌面组件的共同骨架。
 *
 * 三档的几何与内容差别很大（2×4 有读数区与状态副行、2×2 有紧凑状态行、1×4 只有键帽），
 * 所以拼装各自实现在 `fill()` 里；这里只保留真正共用的三件事：
 *
 * 1. 点击路由：四格键帽各自下发一条车控指令，走无界面 JS 任务，不打开界面；
 * 2. 键帽外观：三态锁色 / 空调橙 / 执行中禁用态，统一由 `WidgetKeycap` 判定；
 * 3. 刷新与兜底：过期反馈清理、`refreshAll` 重画、点卡片打开 App。
 *
 * 配色与几何全部取自 `values/widget_colors.xml`、`values-night/widget_colors.xml`、
 * `values/widget.xml`，与 docs/design 的两份定稿 HTML 一一对应。
 */
abstract class BaseWidgetProvider(private val layoutId: Int) : AppWidgetProvider() {

    /** 单个按钮的点击 action 前缀；子类用 actionPrefix + commandId 拼出完整 action。 */
    protected abstract val actionPrefix: String

    /**
     * 键帽上是否显示「已发送 / 失败」短暂反馈。
     *
     * 2×4 由顶栏状态副行承担，键帽保持安静；1×4 与 2×2 没有状态行，只能就地显示。
     */
    protected open val keycapTransientLabel: Boolean = true

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray,
    ) {
        // 先清过期的在途/反馈态：App 长期没打开时，这是唯一能收拾掉
        // 永远挂在「正在执行…」的时机（updatePeriodMillis 是 30 分钟）。
        WidgetSnapshot.pruneExpired(context)
        for (id in appWidgetIds) {
            appWidgetManager.updateAppWidget(id, buildViews(context, id))
        }
        Log.i(TAG, "onUpdate ids=${appWidgetIds.toList()} layout=$layoutId")
    }

    /** 子类在这里填自己那档的动态内容。 */
    protected abstract fun fill(
        context: Context,
        views: RemoteViews,
        widgetId: Int,
        snapshot: WidgetSnapshot,
        actions: List<WidgetShortcuts.Action>,
        now: Long,
    )

    protected fun buildViews(context: Context, widgetId: Int): RemoteViews {
        val views = RemoteViews(context.packageName, layoutId)
        val snapshot = WidgetSnapshot.read(context)
        val actions = WidgetShortcuts.all(context)
        fill(context, views, widgetId, snapshot, actions, System.currentTimeMillis())
        val rootId = resId(context, "widget_root")
        if (rootId != 0) views.setOnClickPendingIntent(rootId, openAppIntent(context))
        return views
    }

    /** 四格键帽：外观按状态换，点击各自一个 PendingIntent。 */
    protected fun bindKeycaps(
        context: Context,
        views: RemoteViews,
        widgetId: Int,
        actions: List<WidgetShortcuts.Action>,
        snapshot: WidgetSnapshot,
        now: Long,
    ) {
        for (action in actions) {
            val slotId = resId(context, "widget_slot_${action.slot}")
            if (slotId == 0) continue
            val state = WidgetKeycap.state(action, snapshot, now, keycapTransientLabel)

            views.setInt(slotId, "setBackgroundResource", keycapBackground(state.style))
            val iconId = resId(context, "widget_icon_${action.slot}")
            if (iconId != 0) {
                views.setImageViewResource(iconId, state.iconRes)
                // VectorDrawable 的填充色是 @color/widget_ink（随明暗切换），橙底/红底上的
                // 前景色用 setColorFilter 覆盖；传资源 id，主题切换后跟着变。
                setIconTintRes(context, views, iconId, state.foregroundRes)
            }
            val labelId = resId(context, "widget_label_${action.slot}")
            if (labelId != 0) {
                views.setTextViewText(labelId, context.getString(state.labelRes))
                setTextColorRes(context, views, labelId, state.foregroundRes)
            }
            val dotId = resId(context, "widget_dot_${action.slot}")
            if (dotId != 0) {
                views.setViewVisibility(dotId, if (state.showSafeDot) View.VISIBLE else View.GONE)
            }
            // 执行中的那一格仍然挂点击：让重入点击落到接收器被拦下，而不是穿透到根布局
            // 把 App 打开（见 WidgetActionReceiver 的在途判断）。
            views.setOnClickPendingIntent(slotId, actionIntent(context, widgetId, action.id, action.slot))
        }
    }

    /** 2×4 右上 48dp 刷新热区。 */
    protected fun bindRefreshHotspot(context: Context, views: RemoteViews, widgetId: Int) {
        val refreshId = resId(context, "widget_refresh")
        if (refreshId != 0) {
            views.setOnClickPendingIntent(
                refreshId,
                actionIntent(context, widgetId, WidgetSnapshot.ACTION_REFRESH, REFRESH_SLOT),
            )
        }
    }

    /** 2×2 整条状态行（34dp）作为刷新热区：与键帽区零重叠。 */
    protected fun bindRefreshRow(context: Context, views: RemoteViews, widgetId: Int) {
        val rowId = resId(context, "widget_status_row")
        if (rowId != 0) {
            views.setOnClickPendingIntent(
                rowId,
                actionIntent(context, widgetId, WidgetSnapshot.ACTION_REFRESH, REFRESH_SLOT),
            )
        }
    }

    /**
     * 文本颜色：**传颜色资源 id，不传已解析的 ARGB**。
     *
     * 系统切换深浅模式时，Launcher 会拿缓存的 RemoteViews 重新 inflate：背景 drawable
     * 会按新主题取色，但 `setTextColor(int)` 里烤死的 ARGB 不会变——实测出现白底白字、
     * 暗色红底白字（对比度跌到 2.2:1）。API 31 起 `RemoteViews.setColor(viewId, method,
     * colorResource)` 传的就是资源 id，由 Launcher 在 apply 时按当前主题解析，跟随切换。
     * API 26–30 没有这个 API，只能退回静态 ARGB（旧系统上主题切换仍需 App 推一次重画）。
     */
    protected fun setTextColorRes(context: Context, views: RemoteViews, viewId: Int, colorRes: Int) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            views.setColor(viewId, "setTextColor", colorRes)
        } else {
            views.setTextColor(viewId, context.getColor(colorRes))
        }
    }

    /** 图标着色：与 [setTextColorRes] 同一套语义（API 31+ 传资源 id）。 */
    protected fun setIconTintRes(context: Context, views: RemoteViews, viewId: Int, colorRes: Int) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            views.setColor(viewId, "setColorFilter", colorRes)
        } else {
            views.setInt(viewId, "setColorFilter", context.getColor(colorRes))
        }
    }

    protected fun resId(context: Context, name: String): Int =
        context.resources.getIdentifier(name, "id", context.packageName)

    /** 时间戳：当天显示 HH:mm，超过 24 小时显示 MM-dd（陈旧数据要能一眼看出）。 */
    protected fun timeText(context: Context, snapshot: WidgetSnapshot, now: Long): String {
        if (snapshot.updatedAt <= 0L) return context.getString(R.string.widget_placeholder)
        val stale = now - snapshot.updatedAt > DAY_MS
        val pattern = if (stale) "MM-dd" else "HH:mm"
        return SimpleDateFormat(pattern, Locale.getDefault()).format(Date(snapshot.updatedAt))
    }

    /** 温度文本：24.0 → "24"，22.5 → "22.5"。 */
    protected fun tempText(value: Float?): String? {
        if (value == null) return null
        val rounded = Math.round(value * 10f) / 10f
        return if (rounded % 1f == 0f) rounded.toInt().toString() else rounded.toString()
    }

    /** 2×4 顶栏状态副行（单行，按 WidgetStatus 的优先级取内容与语气）。 */
    protected fun bindStatusLine(context: Context, views: RemoteViews, snapshot: WidgetSnapshot, now: Long) {
        val statusId = resId(context, "widget_status")
        if (statusId == 0) return
        val kind = WidgetStatus.secondary(snapshot, now)
        val colorRes: Int
        val text: String
        // 圆点前缀只用在「事件型」状态上（执行中 / 刚完成 / 门未关）；充电与空调是常驻
        // 读数，前面再挂一个 ● 只会让单行更挤、还容易被误读成告警。
        val prefixed: Boolean
        when (kind) {
            WidgetStatus.Secondary.BUSY -> {
                text = snapshot.feedbackText ?: context.getString(R.string.widget_status_hint)
                colorRes = R.color.widget_busy_text
                prefixed = true
            }
            WidgetStatus.Secondary.FEEDBACK_OK -> {
                text = snapshot.feedbackText ?: context.getString(R.string.widget_status_hint)
                colorRes = R.color.widget_safe
                prefixed = true
            }
            WidgetStatus.Secondary.FEEDBACK_ERROR -> {
                text = snapshot.feedbackText ?: context.getString(R.string.widget_status_hint)
                colorRes = R.color.widget_danger_text
                prefixed = true
            }
            WidgetStatus.Secondary.DOORS_OPEN -> {
                text = context.getString(R.string.widget_status_doors_open)
                colorRes = R.color.widget_danger_text
                prefixed = true
            }
            WidgetStatus.Secondary.CHARGING -> {
                text = chargingText(context, snapshot)
                colorRes = R.color.widget_safe
                prefixed = false
            }
            WidgetStatus.Secondary.CLIMATE -> {
                text = climateText(context, snapshot)
                colorRes = R.color.widget_muted
                prefixed = false
            }
            WidgetStatus.Secondary.HINT -> {
                text = context.getString(R.string.widget_status_hint)
                colorRes = R.color.widget_muted
                prefixed = false
            }
        }
        val dot = if (prefixed) context.getString(R.string.widget_dot_prefix) else ""
        views.setTextViewText(statusId, dot + text)
        setTextColorRes(context, views, statusId, colorRes)
    }

    protected fun chargingText(context: Context, snapshot: WidgetSnapshot): String {
        val remain = snapshot.chargeRemainMin
        return if (remain != null && remain > 0) {
            context.getString(R.string.widget_status_charging_remain, remain)
        } else {
            context.getString(R.string.widget_status_charging)
        }
    }

    /** 空调与车内温度摘要：数据缺失时逐级退让，绝不拼出「空调 °C」这种残句。 */
    protected fun climateText(context: Context, snapshot: WidgetSnapshot): String {
        val inner = tempText(snapshot.innerTemp)
        val target = tempText(snapshot.targetTemp)
        val head = when {
            snapshot.acOn == 1 && target != null -> context.getString(R.string.widget_climate_on, target)
            snapshot.acOn == 1 -> context.getString(R.string.widget_climate_on_no_temp)
            else -> context.getString(R.string.widget_climate_off)
        }
        return if (inner != null) head + context.getString(R.string.widget_climate_inner_suffix, inner) else head
    }

    private fun keycapBackground(style: WidgetKeycap.Style): Int = when (style) {
        WidgetKeycap.Style.NORMAL -> R.drawable.widget_keycap_normal
        WidgetKeycap.Style.ACCENT -> R.drawable.widget_keycap_accent
        WidgetKeycap.Style.DANGER -> R.drawable.widget_keycap_danger
        WidgetKeycap.Style.BUSY_DANGER -> R.drawable.widget_keycap_busy_danger
        WidgetKeycap.Style.BUSY -> R.drawable.widget_keycap_busy
    }

    /** 按钮点击：不进界面，直接交给无界面任务下发。 */
    private fun actionIntent(
        context: Context,
        widgetId: Int,
        commandId: String,
        slot: Int,
    ): PendingIntent {
        val intent = Intent(context, WidgetActionReceiver::class.java).apply {
            this.action = "$actionPrefix.$commandId"
            putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
            // data 必须唯一：PendingIntent 的相等判定含 data，四格用同一个 action 会互相覆盖。
            data = Uri.parse("xpeng://widget/$widgetId/$commandId")
        }
        return PendingIntent.getBroadcast(
            context,
            widgetId * 10 + slot,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    /** 点卡片进 App。App 默认就停在车控页，所以只负责把 App 带到前台。 */
    private fun openAppIntent(context: Context): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            this.action = Intent.ACTION_MAIN
            addCategory(Intent.CATEGORY_LAUNCHER)
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            data = Uri.parse("xpeng://open/control")
        }
        return PendingIntent.getActivity(
            context,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    companion object {
        const val TAG = "XPWidget"

        /** 刷新按钮的 slot 序号：与四格（0–3）分开，避免 PendingIntent requestCode 撞号。 */
        const val REFRESH_SLOT = 9

        /** 三档组件各自的点击 action 前缀；接收器按这个白名单校验入口。 */
        const val PREFIX_2X2 = "com.logiconsole.xpcarinfo.widget.ACTION_2X2"
        const val PREFIX_1X4 = "com.logiconsole.xpcarinfo.widget.ACTION_1X4"
        const val PREFIX_2X4 = "com.logiconsole.xpcarinfo.widget.ACTION_2X4"
        val ACTION_PREFIXES = listOf(PREFIX_2X2, PREFIX_1X4, PREFIX_2X4)

        private const val DAY_MS = 24 * 60 * 60 * 1000L

        /** 状态变了就重画所有已经放到桌面上的组件；返回重画了几个。 */
        fun refreshAll(context: Context): Int {
            val manager = AppWidgetManager.getInstance(context)
            var count = 0
            listOf(
                WidgetQuick2x2Provider::class.java,
                WidgetQuick1x4Provider::class.java,
                WidgetDashboard2x4Provider::class.java,
            ).forEach { cls ->
                val ids = manager.getAppWidgetIds(ComponentName(context, cls))
                if (ids.isEmpty()) return@forEach
                count += ids.size
                val intent = Intent(context, cls).apply { action = AppWidgetManager.ACTION_APPWIDGET_UPDATE }
                intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
                context.sendBroadcast(intent)
            }
            return count
        }
    }
}

/**
 * 2×4：完整车控仪表板。
 *
 * 顶栏左列是「续航 412 km · 78% · 16 段刻度 · 锁胶囊 + 状态副行」，右列是
 * 「在线点 · 蓝牙 · 时间戳 · 48dp 刷新热区」；底栏 4 个机械键帽。
 */
class WidgetDashboard2x4Provider : BaseWidgetProvider(R.layout.widget_dashboard_2x4) {
    override val actionPrefix = PREFIX_2X4
    // 2×4 有状态副行，键帽不显示「已发送/失败」，保持版面安静。
    override val keycapTransientLabel = false

    override fun fill(
        context: Context,
        views: RemoteViews,
        widgetId: Int,
        snapshot: WidgetSnapshot,
        actions: List<WidgetShortcuts.Action>,
        now: Long,
    ) {
        val rangeId = resId(context, "widget_range_value")
        if (rangeId != 0) views.setTextViewText(rangeId, snapshot.rangeText(context))
        val socId = resId(context, "widget_soc_value")
        if (socId != 0) views.setTextViewText(socId, snapshot.socText(context))

        // 16 段能耗条：两条 ProgressBar 共用几何，按是否充电切换可见性，
        // 这样填充色走资源（widget_track_fill / widget_safe），不必运行时染色。
        val segments = snapshot.socSegments()
        val barId = resId(context, "widget_soc_bar")
        val chargingBarId = resId(context, "widget_soc_bar_charging")
        if (barId != 0) {
            views.setProgressBar(barId, WidgetSnapshot.SEGMENTS, segments, false)
            views.setViewVisibility(barId, if (snapshot.isCharging) View.GONE else View.VISIBLE)
        }
        if (chargingBarId != 0) {
            views.setProgressBar(chargingBarId, WidgetSnapshot.SEGMENTS, segments, false)
            views.setViewVisibility(chargingBarId, if (snapshot.isCharging) View.VISIBLE else View.GONE)
        }

        bindLockPill(context, views, snapshot)
        bindStatusLine(context, views, snapshot, now)

        val onlineDotId = resId(context, "widget_online_dot")
        if (onlineDotId != 0) {
            views.setImageViewResource(
                onlineDotId,
                if (snapshot.online) R.drawable.widget_dot_safe else R.drawable.widget_dot_offline,
            )
        }
        val bleId = resId(context, "widget_ble_icon")
        if (bleId != 0) {
            setIconTintRes(
                context,
                views,
                bleId,
                if (snapshot.bleConnected) R.color.widget_safe else R.color.widget_offline_dot,
            )
        }
        val timeId = resId(context, "widget_time")
        if (timeId != 0) views.setTextViewText(timeId, timeText(context, snapshot, now))

        bindRefreshHotspot(context, views, widgetId)
        bindKeycaps(context, views, widgetId, actions, snapshot, now)
    }

    /** 中控锁胶囊：已锁止安全绿 / 已解锁红 / 未知中性灰（绝不误亮红灯）。 */
    private fun bindLockPill(context: Context, views: RemoteViews, snapshot: WidgetSnapshot) {
        val pillId = resId(context, "widget_lock_pill")
        if (pillId == 0) return
        val background: Int
        val dotColor: Int
        val textColor: Int
        val text: String
        when (snapshot.lock) {
            WidgetLockState.LOCKED -> {
                background = R.drawable.widget_pill_safe
                dotColor = R.color.widget_safe_dot
                textColor = R.color.widget_safe_pill_fg
                text = context.getString(R.string.widget_lock_locked)
            }
            WidgetLockState.UNLOCKED -> {
                background = R.drawable.widget_pill_danger
                dotColor = R.color.widget_danger_fg
                textColor = R.color.widget_danger_fg
                text = context.getString(R.string.widget_lock_unlocked)
            }
            WidgetLockState.UNKNOWN -> {
                background = R.drawable.widget_pill_neutral
                dotColor = R.color.widget_offline_dot
                textColor = R.color.widget_muted
                text = context.getString(R.string.widget_lock_unknown)
            }
        }
        views.setInt(pillId, "setBackgroundResource", background)
        val dotId = resId(context, "widget_lock_pill_dot")
        if (dotId != 0) setIconTintRes(context, views, dotId, dotColor)
        val textId = resId(context, "widget_lock_pill_text")
        if (textId != 0) {
            views.setTextViewText(textId, text)
            setTextColorRes(context, views, textId, textColor)
        }
    }
}

/** 1×4：一行四格快捷操作（纯触发器，不承担读数）。 */
class WidgetQuick1x4Provider : BaseWidgetProvider(R.layout.widget_quick_1x4) {
    override val actionPrefix = PREFIX_1X4

    override fun fill(
        context: Context,
        views: RemoteViews,
        widgetId: Int,
        snapshot: WidgetSnapshot,
        actions: List<WidgetShortcuts.Action>,
        now: Long,
    ) {
        bindKeycaps(context, views, widgetId, actions, snapshot, now)
    }
}

/**
 * 2×2：四宫格车控面板。
 *
 * 顶部 34dp 状态行整条作为刷新热区（bot:UX 审计师方案 A），与键帽区零重叠；
 * 状态行从左到右是「锁状态点 · 紧凑读数 · 优先状态词 · 刷新图标」。
 */
class WidgetQuick2x2Provider : BaseWidgetProvider(R.layout.widget_quick_2x2) {
    override val actionPrefix = PREFIX_2X2

    override fun fill(
        context: Context,
        views: RemoteViews,
        widgetId: Int,
        snapshot: WidgetSnapshot,
        actions: List<WidgetShortcuts.Action>,
        now: Long,
    ) {
        val dotId = resId(context, "widget_status_dot")
        if (dotId != 0) {
            views.setImageViewResource(
                dotId,
                when (snapshot.lock) {
                    WidgetLockState.LOCKED -> R.drawable.widget_dot_safe
                    WidgetLockState.UNLOCKED -> R.drawable.widget_dot_danger
                    WidgetLockState.UNKNOWN -> R.drawable.widget_dot_offline
                },
            )
        }
        val priorityKind = WidgetStatus.priority(snapshot, now)
        val statusId = resId(context, "widget_status")
        if (statusId != 0) {
            val soc = snapshot.soc?.let { "$it%" } ?: context.getString(R.string.widget_placeholder)
            val range = snapshot.rangeKm?.let { "${it}km" } ?: context.getString(R.string.widget_placeholder)
            // 有优先状态词时切成无空格紧凑格式，把宽度让给右侧那个绝不能被截断的告警词；
            // 没有状态词时留一点呼吸感。
            val compact = priorityKind != WidgetStatus.Priority.NONE
            views.setTextViewText(statusId, if (compact) "$soc·$range" else "$soc · $range")
            // 充电中切安全绿：这一档没有能耗条，颜色是唯一能看出「正在充电」的信号。
            setTextColorRes(
                context,
                views,
                statusId,
                if (snapshot.isCharging) R.color.widget_safe else R.color.widget_ink,
            )
        }
        bindPriority(context, views, snapshot, priorityKind)
        bindRefreshRow(context, views, widgetId)
        bindKeycaps(context, views, widgetId, actions, snapshot, now)
    }

    /** 右侧优先状态词：执行中 / 失败 / 已执行 / 门未关 / 已解锁，wrap_content 绝不截断。 */
    private fun bindPriority(
        context: Context,
        views: RemoteViews,
        snapshot: WidgetSnapshot,
        kind: WidgetStatus.Priority,
    ) {
        val priorityId = resId(context, "widget_priority")
        if (priorityId == 0) return
        if (kind == WidgetStatus.Priority.NONE) {
            views.setViewVisibility(priorityId, View.GONE)
            return
        }
        views.setViewVisibility(priorityId, View.VISIBLE)
        val textRes: Int
        val colorRes: Int
        when (kind) {
            WidgetStatus.Priority.BUSY -> {
                // 与那一格键帽用同一粒度的词：中控锁在途显示「锁车中…/解锁中…」，
                // 其余显示「执行中…」，锁状态未知时同样退回中性的「执行中…」。
                textRes = WidgetShortcuts.busyLabelResFor(
                    snapshot.pendingAction ?: "",
                    snapshot.lockState,
                )
                colorRes = R.color.widget_busy_text
            }
            WidgetStatus.Priority.FAILED -> {
                textRes = R.string.widget_priority_failed
                colorRes = R.color.widget_danger_text
            }
            WidgetStatus.Priority.SUCCEEDED -> {
                textRes = R.string.widget_priority_succeeded
                colorRes = R.color.widget_safe
            }
            WidgetStatus.Priority.DOORS_OPEN -> {
                textRes = R.string.widget_priority_doors
                colorRes = R.color.widget_danger_text
            }
            WidgetStatus.Priority.UNLOCKED -> {
                textRes = R.string.widget_priority_unlocked
                colorRes = R.color.widget_danger_text
            }
            WidgetStatus.Priority.NONE -> return
        }
        views.setTextViewText(priorityId, context.getString(textRes))
        setTextColorRes(context, views, priorityId, colorRes)
    }
}
