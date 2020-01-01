package com.logiconsole.xpcarinfo.widgets

import android.content.Context
import android.util.Log
import com.logiconsole.xpcarinfo.R
import org.json.JSONObject

/**
 * 桌面组件的完整状态快照：读数 + 三态车辆状态 + 执行反馈。
 *
 * 数据源头在 JS 侧（MQTT / BLE 拿到的整包状态），原生拿不到——签名与凭据获取全在 TS。
 * 所以 JS 每次拿到新状态就写一份快照到这里，组件只负责读；点击后的「执行中」由原生
 * 直接写（不能等 JS 起来，否则用户看到的是没反应）。
 *
 * 与 JS 侧的键名必须一致：`StorageKey.widgetSnapshot = "widget.snapshot"`，
 * 走同一个 SharedPreferences（"xpeng"，与 `XpengNetModule.storageGet` 一致）。
 *
 * 两侧都会写这份 JSON，因此原生写入一律走 `update()`：读旧 JSON → 只改自己那几个
 * 键 → 写回。整包覆盖会把 JS 刚写进去的读数清空（反之亦然）。
 *
 * 三态字段统一用 `1 / 0 / -1`：组件必须能区分「关」与「不知道」。全用布尔会把未同步
 * 的锁状态显示成「已解锁」，那是在高风险方向上撒谎。
 */
data class WidgetSnapshot(
    val soc: Int?,
    val rangeKm: Int?,
    val updatedAt: Long,
    /** 充电中。判据与车控页一致：`time_to_complete_charge_min > 0`。 */
    val isCharging: Boolean,
    /** 充满还剩多少分钟；未知或未充电为 null。 */
    val chargeRemainMin: Int?,
    /** 1 已锁止 / 0 已解锁 / -1 未知。 */
    val lockState: Int,
    /** 1 五门全关 / 0 未全关 / -1 未知。 */
    val fiveDoorClosed: Int,
    /** 1 开 / 0 关 / -1 未知。 */
    val acOn: Int,
    val innerTemp: Float?,
    val targetTemp: Float?,
    val online: Boolean,
    val bleConnected: Boolean,
    /** 正在执行的指令 id（或 "refresh"）；空表示没有在途动作。 */
    val pendingAction: String?,
    /** 反馈所属的指令 id：执行结束后 pendingAction 清空，靠它把「已发送/失败」留在那一格。 */
    val feedbackAction: String?,
    val feedbackText: String?,
    /** pending / ok / error。 */
    val feedbackTone: String?,
    val feedbackUpdatedAt: Long,
) {
    /** 锁状态三态：只有严格 1 / 0 才算已知，其余一律未知。 */
    val lock: WidgetLockState
        get() = when (lockState) {
            1 -> WidgetLockState.LOCKED
            0 -> WidgetLockState.UNLOCKED
            else -> WidgetLockState.UNKNOWN
        }

    /** 在途动作是否还在有效期内（任务被系统掐掉时不会有人来清它）。 */
    fun hasPending(now: Long): Boolean =
        pendingAction != null && isFresh(now, PENDING_TTL_MS)

    /** 是否该在键帽上显示「已发送 / 失败」这类短暂反馈。 */
    fun hasTransientFeedback(now: Long): Boolean =
        !hasPending(now) && feedbackText != null && feedbackTone != TONE_PENDING && isFresh(now, FEEDBACK_TTL_MS)

    fun isFresh(now: Long, ttlMs: Long): Boolean =
        feedbackUpdatedAt > 0L && now - feedbackUpdatedAt <= ttlMs

    /** 16 段能耗条亮格数：0..16。没有读数时 0 格（不假装有电量）。 */
    fun socSegments(): Int {
        val value = soc ?: return 0
        return Math.round(value.coerceIn(0, 100) / 100f * SEGMENTS)
    }

    /** 电量百分比文本；无读数显示「—」。 */
    fun socText(context: Context): String =
        soc?.let { "$it%" } ?: context.getString(R.string.widget_placeholder)

    fun rangeText(context: Context): String =
        rangeKm?.toString() ?: context.getString(R.string.widget_placeholder)

    companion object {
        const val PREFS = "xpeng"
        const val KEY_SNAPSHOT = "widget.snapshot"

        const val TONE_PENDING = "pending"
        const val TONE_OK = "ok"
        const val TONE_ERROR = "error"

        /** 能耗条格数：16 段。 */
        const val SEGMENTS = 16

        /** pending 态的最长存活时间：超过就当作任务已被系统掐掉。 */
        const val PENDING_TTL_MS = 35_000L
        /** ok/error 的展示时长。 */
        const val FEEDBACK_TTL_MS = 15_000L

        /** 三态字段的「未知」取值。 */
        const val UNKNOWN = -1
        const val ACTION_REFRESH = "refresh"

        fun read(context: Context): WidgetSnapshot {
            val raw = runCatching {
                context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .getString(KEY_SNAPSHOT, null)
            }.getOrNull()
            if (raw.isNullOrBlank()) return empty()
            return runCatching {
                val o = JSONObject(raw)
                WidgetSnapshot(
                    soc = o.intOrNull("soc"),
                    rangeKm = o.intOrNull("rangeKm"),
                    updatedAt = o.optLong("updatedAt", 0L),
                    isCharging = o.optBoolean("isCharging", false),
                    chargeRemainMin = o.intOrNull("chargeRemainMin"),
                    lockState = o.optInt("lockState", UNKNOWN),
                    fiveDoorClosed = o.optInt("fiveDoorClosed", UNKNOWN),
                    acOn = o.optInt("acOn", UNKNOWN),
                    innerTemp = o.floatOrNull("innerTemp"),
                    targetTemp = o.floatOrNull("targetTemp"),
                    online = o.optBoolean("online", false),
                    bleConnected = o.optBoolean("bleConnected", false),
                    pendingAction = o.stringOrNull("pendingAction"),
                    feedbackAction = o.stringOrNull("feedbackAction"),
                    feedbackText = o.stringOrNull("feedbackText"),
                    feedbackTone = o.stringOrNull("feedbackTone"),
                    feedbackUpdatedAt = o.optLong("feedbackUpdatedAt", 0L),
                )
            }.getOrElse {
                Log.w(BaseWidgetProvider.TAG, "snapshot parse failed: ${it.javaClass.simpleName}")
                empty()
            }
        }

        /**
         * 点击瞬间写入「正在{动作}…」：必须同步可见，不能等 JS 运行时起来。
         *
         * 动作词按当前车况取方向（已锁 → 正在解锁、未锁 → 正在锁车），与
         * `widget-bridge.ts` 的方向判定同一口径；拿不到状态时退到「正在执行…」。
         */
        fun beginPending(context: Context, actionId: String) {
            val snapshot = read(context)
            val verb = context.getString(WidgetShortcuts.verbRes(actionId, snapshot))
            val text = context.getString(R.string.widget_busy_format, verb)
            update(context) { o ->
                o.put("pendingAction", actionId)
                o.put("feedbackAction", actionId)
                o.put("feedbackText", text)
                o.put("feedbackTone", TONE_PENDING)
                o.put("feedbackUpdatedAt", System.currentTimeMillis())
            }
        }

        /** 原生侧的失败收尾（无界面任务起不来时用）：清在途态并给出明确原因。 */
        fun finishWithError(context: Context, actionId: String, text: String) {
            update(context) { o ->
                o.put("pendingAction", JSONObject.NULL)
                o.put("feedbackAction", actionId)
                o.put("feedbackText", text)
                o.put("feedbackTone", TONE_ERROR)
                o.put("feedbackUpdatedAt", System.currentTimeMillis())
                Log.i(BaseWidgetProvider.TAG, "native feedback error action=$actionId text=$text")
            }
        }

        /**
         * onUpdate 时清掉过期的在途/反馈态。
         *
         * 30 分钟一次的系统刷新是唯一的兜底时机：App 长时间没打开时，组件上的
         * 「正在执行…」不能永远挂着。
         */
        fun pruneExpired(context: Context, now: Long = System.currentTimeMillis()) {
            val snapshot = read(context)
            val hasFeedback = snapshot.feedbackText != null || snapshot.pendingAction != null
            if (!hasFeedback) return
            if (snapshot.hasPending(now) || snapshot.hasTransientFeedback(now)) return
            update(context) { o ->
                o.put("pendingAction", JSONObject.NULL)
                o.put("feedbackAction", JSONObject.NULL)
                o.put("feedbackText", JSONObject.NULL)
                o.put("feedbackTone", JSONObject.NULL)
                o.put("feedbackUpdatedAt", 0L)
            }
        }

        /** 读旧 JSON → 只改调用方给的那几个键 → 写回。 */
        private fun update(context: Context, block: (JSONObject) -> Unit) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val raw = prefs.getString(KEY_SNAPSHOT, null)
            val o = runCatching { if (raw.isNullOrBlank()) JSONObject() else JSONObject(raw) }
                .getOrElse { JSONObject() }
            block(o)
            // apply：内存里立刻可见（组件就在本进程读），不阻塞广播回调线程。
            prefs.edit().putString(KEY_SNAPSHOT, o.toString()).apply()
        }

        fun empty() = WidgetSnapshot(
            soc = null,
            rangeKm = null,
            updatedAt = 0L,
            isCharging = false,
            chargeRemainMin = null,
            lockState = UNKNOWN,
            fiveDoorClosed = UNKNOWN,
            acOn = UNKNOWN,
            innerTemp = null,
            targetTemp = null,
            online = false,
            bleConnected = false,
            pendingAction = null,
            feedbackAction = null,
            feedbackText = null,
            feedbackTone = null,
            feedbackUpdatedAt = 0L,
        )
    }
}

/**
 * 锁状态三态。
 *
 * `driver_door_lock_st` 实测会出现 `-1`（未同步）这类非 0/1 值，`!= 1` 之类的写法会把
 * 它们读成「已解锁」——等于在不知道方向时瞎猜。所有用到锁状态的地方都走这个枚举，
 * 「非 0/1 即未知」这条规则只有一处定义。
 */
enum class WidgetLockState { LOCKED, UNLOCKED, UNKNOWN }

private fun JSONObject.intOrNull(key: String): Int? =
    if (has(key) && !isNull(key)) optInt(key) else null

private fun JSONObject.floatOrNull(key: String): Float? =
    if (has(key) && !isNull(key)) optDouble(key).toFloat() else null

private fun JSONObject.stringOrNull(key: String): String? =
    if (has(key) && !isNull(key)) optString(key).takeIf { it.isNotEmpty() } else null
