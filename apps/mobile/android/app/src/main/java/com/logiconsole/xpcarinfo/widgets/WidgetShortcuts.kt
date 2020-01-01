package com.logiconsole.xpcarinfo.widgets

import android.content.Context
import com.logiconsole.xpcarinfo.R
import org.json.JSONArray

/**
 * 组件里的四个快捷操作：**与主 App 首页的 `ui.quickCommands` 同源**，不另立一套。
 *
 * 用户在主 App 的自定义面板里改键位后，`App.tsx` 会把同一份 JSON 写进
 * SharedPreferences("xpeng")，并立刻调 `BaseWidgetProvider.refreshAll()`；这里每次
 * 拼 RemoteViews 都重新读一次，所以组件与首页永远显示同一组指令。
 *
 * 解析规则与 TS 侧 `quick-commands.ts` 的 `parseQuickCommands` 逐条对齐：
 * 只认已知 id、去重、最多 4 项、不足 4 项用默认项补齐。两边不一致会让组件显示的键位
 * 与点下去的动作错位——那是最难排查的一类 bug，所以宁可多写几行也不简化。
 *
 * 图标是 `res/drawable/ic_widget_*.xml`（VectorDrawable，路径取自应用内 Material
 * Symbols 字形）：launcher 进程拿不到应用内自定义字体，字体直出会变豆腐块；矢量图
 * 由 launcher 按本包资源 id 加载，颜色引用 `@color/widget_ink`，强调/警示键帽上的
 * 前景色由 `WidgetKeycap` 在运行时用 setColorFilter 覆盖。
 */
object WidgetShortcuts {

    /**
     * @param id       与 JS 侧 `CustomCommandId` 同名，无界面任务按它选指令
     * @param slot     格子序号，用于 PendingIntent 去重
     * @param labelRes 组件上的短标签（2–4 字，格位只有约 70dp 宽）
     * @param iconRes  矢量图标；门锁在已解锁时会换成 `ic_widget_lock_open`
     */
    data class Action(
        val id: String,
        val slot: Int,
        val labelRes: Int,
        val iconRes: Int,
    )

    private data class Meta(val labelRes: Int, val iconRes: Int)

    /** 14 项快捷指令的组件排版元数据：短标签 + 图标。 */
    private val META: Map<String, Meta> = mapOf(
        "doorLock" to Meta(R.string.widget_label_door_lock, R.drawable.ic_widget_lock),
        "acOn" to Meta(R.string.widget_label_ac, R.drawable.ic_widget_ac),
        "tailgateOpen" to Meta(R.string.widget_label_tailgate, R.drawable.ic_widget_trunk),
        "flash" to Meta(R.string.widget_label_flash, R.drawable.ic_widget_flash),
        "tempPark" to Meta(R.string.widget_label_temp_park, R.drawable.ic_widget_temp_park),
        "windowVent" to Meta(R.string.widget_label_window_vent, R.drawable.ic_widget_window_vent),
        "windowClose" to Meta(R.string.widget_label_window_close, R.drawable.ic_widget_window_close),
        "shadeOpen" to Meta(R.string.widget_label_shade_open, R.drawable.ic_widget_shade_open),
        "shadeClose" to Meta(R.string.widget_label_shade_close, R.drawable.ic_widget_shade_close),
        "horn" to Meta(R.string.widget_label_horn, R.drawable.ic_widget_horn),
        "quickCool" to Meta(R.string.widget_label_quick_cool, R.drawable.ic_widget_quick_cool),
        "quickWarm" to Meta(R.string.widget_label_quick_warm, R.drawable.ic_widget_quick_warm),
        "highTempSterilize" to Meta(R.string.widget_label_sterilize, R.drawable.ic_widget_sterilize),
        "sentinelOn" to Meta(R.string.widget_label_sentinel, R.drawable.ic_widget_sentinel),
    )

    /** 未配置时的默认四项，与 `quick-commands.ts` 的 `DEFAULT_CUSTOM_COMMAND_IDS` 一致。 */
    private val DEFAULT_IDS = listOf("doorLock", "acOn", "tailgateOpen", "flash")

    const val SLOT_COUNT = 4

    /** 是否是已知的 14 项快捷指令之一：接收器用它做入口白名单校验。 */
    fun isKnown(id: String): Boolean = META.containsKey(id)

    /** 读当前配置的四项；未配置、解析失败或不足四项时用默认项补齐。 */
    fun all(context: Context): List<Action> {
        val ids = normalize(parseRaw(readRaw(context)))
        return ids.mapIndexed { index, id ->
            val meta = META.getValue(id)
            Action(id, index, meta.labelRes, meta.iconRes)
        }
    }

    /**
     * 键帽图标：门锁格子在已解锁时换 `lock_open`。
     *
     * 组件上的图标是静态资源，不改就永远是一把闭着的锁——用户点了「解锁」成功后看到的
     * 还是锁止图标，会以为没生效。锁状态未知（-1）时保持锁止图标，不暗示「车开着」。
     */
    fun iconFor(action: Action, lockState: Int): Int =
        if (action.id == "doorLock" && lockState == 0) R.drawable.ic_widget_lock_open else action.iconRes

    /**
     * 键帽标签：门锁在已解锁时直接写「已解锁」（高风险态必须一眼看出来），
     * 其余指令用固定短标签。
     */
    fun labelResFor(action: Action, lockState: Int): Int =
        if (action.id == "doorLock" && lockState == 0) R.string.widget_label_unlocked else action.labelRes

    /**
     * 在途时的键帽短标签：门锁要区分锁车中/解锁中，其余统一「执行中…」。
     *
     * 方向由当前锁状态推出来——点下去的方向本来就是「锁状态取反」，与 `widget-bridge.ts`
     * 的 `resolveLockDirection` 同一口径。**锁状态未知（`-1` 或任何非 0/1 值）时不猜方向**：
     * 说「锁车中…」或「解锁中…」都可能与事实相反，只能退回中性的「执行中…」。
     */
    fun busyLabelResFor(id: String, lockState: Int): Int = when {
        id != "doorLock" -> R.string.widget_label_pending
        lockState == 1 -> R.string.widget_label_unlocking
        lockState == 0 -> R.string.widget_label_locking
        else -> R.string.widget_label_pending
    }

    fun busyLabelRes(action: Action, lockState: Int): Int = busyLabelResFor(action.id, lockState)

    /** 顶栏「正在{动作}…」里的动作词。 */
    fun verbRes(id: String, snapshot: WidgetSnapshot): Int = when (id) {
        "doorLock" -> when (snapshot.lockState) {
            1 -> R.string.widget_verb_unlock
            0 -> R.string.widget_verb_lock
            // 未知：只敢说「正在执行…」，不猜锁车还是解锁。
            else -> R.string.widget_verb_execute
        }
        "acOn" -> if (snapshot.acOn == 1) R.string.widget_verb_ac_off else R.string.widget_verb_ac_on
        "tailgateOpen" -> R.string.widget_verb_tailgate
        "flash" -> R.string.widget_verb_flash
        "horn" -> R.string.widget_verb_horn
        "tempPark" -> R.string.widget_verb_temp_park
        "windowVent" -> R.string.widget_verb_window_vent
        "windowClose" -> R.string.widget_verb_window_close
        "shadeOpen" -> R.string.widget_verb_shade_open
        "shadeClose" -> R.string.widget_verb_shade_close
        "quickCool" -> R.string.widget_verb_quick_cool
        "quickWarm" -> R.string.widget_verb_quick_warm
        "highTempSterilize" -> R.string.widget_verb_sterilize
        "sentinelOn" -> R.string.widget_verb_sentinel
        else -> R.string.widget_verb_refresh
    }

    /** 读 `ui.quickCommands` 原文；读不到按未配置处理。 */
    private fun readRaw(context: Context): String? = runCatching {
        context.getSharedPreferences(WidgetSnapshot.PREFS, Context.MODE_PRIVATE)
            .getString(KEY_QUICK_COMMANDS, null)
    }.getOrNull()

    /** JSON 数组 → 字符串列表；坏数据按「未配置」处理。 */
    private fun parseRaw(raw: String?): List<String> {
        if (raw.isNullOrBlank()) return emptyList()
        return runCatching {
            val array = JSONArray(raw)
            (0 until array.length()).map { array.optString(it, "") }
        }.getOrDefault(emptyList())
    }

    /**
     * 规整规则与 TS 侧 `parseQuickCommands` 逐条对齐：只认已知 id、去重、最多 4 项、
     * 不足 4 项用默认项补齐。与 Context / JSON 无关，便于 JVM 单测直接覆盖这条契约——
     * 两边不一致会让组件显示的键位与点下去的动作错位。
     */
    internal fun normalize(ids: List<String>): List<String> {
        val out = mutableListOf<String>()
        for (id in ids) {
            if (id.isEmpty() || !META.containsKey(id) || out.contains(id)) continue
            out.add(id)
            if (out.size == SLOT_COUNT) break
        }
        for (fallback in DEFAULT_IDS) {
            if (out.size >= SLOT_COUNT) break
            if (!out.contains(fallback)) out.add(fallback)
        }
        return out
    }

    private const val KEY_QUICK_COMMANDS = "ui.quickCommands"
}
