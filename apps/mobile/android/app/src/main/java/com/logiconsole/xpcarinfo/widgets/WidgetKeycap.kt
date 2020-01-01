package com.logiconsole.xpcarinfo.widgets

import com.logiconsole.xpcarinfo.R

/**
 * 键帽视觉状态：把「哪一格、什么车况、有没有在途动作」折算成一组资源 id。
 *
 * 纯函数（不碰 Context / View），因此可以单测——三态锁色、空调橙、执行中禁用态
 * 这些规则一旦写反，用户看到的要么是「车明明锁着却亮红灯」，要么是「点了没反应」。
 *
 * 配色全部走 `values/widget_colors.xml` / `values-night/widget_colors.xml`，
 * 这里只挑资源，不出现任何字面色号。
 */
object WidgetKeycap {

    enum class Style {
        /** 常态铝面键帽。 */
        NORMAL,
        /** 活跃强调（空调开启）：橙底白字。 */
        ACCENT,
        /** 高风险警示（中控锁已解锁）：红底高对比前景。 */
        DANGER,
        /** 中控锁执行中：降饱和红底 + 白字。 */
        BUSY_DANGER,
        /** 普通指令执行中：降饱和凹槽禁用态。 */
        BUSY,
    }

    data class State(
        val style: Style,
        val iconRes: Int,
        val labelRes: Int,
        /** 图标与文字的前景色资源。 */
        val foregroundRes: Int,
        /** 右上角 6dp 安全绿点：只有「中控锁已锁止」才亮。 */
        val showSafeDot: Boolean,
    )

    /**
     * @param transientLabel 是否在键帽上显示「已发送 / 失败」这类短暂反馈。
     *        2×4 由顶栏状态副行承担，键帽保持安静；1×4 与 2×2 没有状态行，只能就地显示。
     */
    fun state(
        action: WidgetShortcuts.Action,
        snapshot: WidgetSnapshot,
        now: Long,
        transientLabel: Boolean,
    ): State {
        val lockState = snapshot.lockState
        // 1) 在途：这一格正在执行，切禁用样式防重复下发。
        if (snapshot.hasPending(now) && snapshot.pendingAction == action.id) {
            return if (action.id == "doorLock") {
                // 只有「已锁」才可能在解锁、「已解锁」才可能在锁车；未知态保持锁止图标 +
                // 中性的「执行中…」，不暗示方向。
                val unlocking = lockState == 1
                State(
                    style = Style.BUSY_DANGER,
                    iconRes = if (unlocking) R.drawable.ic_widget_lock_open else R.drawable.ic_widget_lock,
                    labelRes = WidgetShortcuts.busyLabelRes(action, lockState),
                    foregroundRes = R.color.widget_busy_danger_fg,
                    showSafeDot = false,
                )
            } else {
                State(
                    style = Style.BUSY,
                    iconRes = action.iconRes,
                    labelRes = R.string.widget_label_pending,
                    foregroundRes = R.color.widget_muted,
                    showSafeDot = false,
                )
            }
        }
        // 2) 刚完成：1×4 / 2×2 在那一格短暂显示「已发送 / 失败」。
        if (transientLabel && snapshot.hasTransientFeedback(now) && snapshot.feedbackAction == action.id) {
            val failed = snapshot.feedbackTone == WidgetSnapshot.TONE_ERROR
            return State(
                style = Style.NORMAL,
                iconRes = WidgetShortcuts.iconFor(action, lockState),
                labelRes = if (failed) R.string.widget_label_failed else R.string.widget_label_sent,
                foregroundRes = if (failed) R.color.widget_danger_text else R.color.widget_safe,
                showSafeDot = false,
            )
        }
        // 3) 中控锁三态：已解锁红、已锁止常态 + 绿点、未知常态且绝不误亮红灯。
        if (action.id == "doorLock") {
            return when (snapshot.lock) {
                WidgetLockState.UNLOCKED -> State(
                    style = Style.DANGER,
                    iconRes = R.drawable.ic_widget_lock_open,
                    labelRes = R.string.widget_label_unlocked,
                    foregroundRes = R.color.widget_danger_fg,
                    showSafeDot = false,
                )
                WidgetLockState.LOCKED -> State(
                    style = Style.NORMAL,
                    iconRes = R.drawable.ic_widget_lock,
                    labelRes = R.string.widget_label_door_lock,
                    foregroundRes = R.color.widget_ink,
                    showSafeDot = true,
                )
                WidgetLockState.UNKNOWN -> State(
                    style = Style.NORMAL,
                    iconRes = R.drawable.ic_widget_lock,
                    labelRes = R.string.widget_label_door_lock,
                    foregroundRes = R.color.widget_ink,
                    showSafeDot = false,
                )
            }
        }
        // 4) 空调开启切强调橙。
        if (action.id == "acOn" && snapshot.acOn == 1) {
            return State(
                style = Style.ACCENT,
                iconRes = action.iconRes,
                labelRes = action.labelRes,
                foregroundRes = R.color.widget_accent_fg,
                showSafeDot = false,
            )
        }
        return State(
            style = Style.NORMAL,
            iconRes = action.iconRes,
            labelRes = action.labelRes,
            foregroundRes = R.color.widget_ink,
            showSafeDot = false,
        )
    }
}
