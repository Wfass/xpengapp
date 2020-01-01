package com.logiconsole.xpcarinfo.widgets

import com.logiconsole.xpcarinfo.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 键帽三态配色与执行中禁用态：`WidgetKeycap.state()` 是纯函数，这里逐态钉死。
 *
 * 最要紧的两条：**未知锁状态绝不亮红**、**执行中必须换成禁用样式且文案指向正在做的事**。
 */
class WidgetKeycapTest {

    private val now = 1_700_000_000_000L

    /** 直接造 Action，避免测试依赖 SharedPreferences（`WidgetShortcuts.all` 要 Context）。 */
    private fun action(id: String, slot: Int = 0) = when (id) {
        "doorLock" -> WidgetShortcuts.Action(id, slot, R.string.widget_label_door_lock, R.drawable.ic_widget_lock)
        "acOn" -> WidgetShortcuts.Action(id, slot, R.string.widget_label_ac, R.drawable.ic_widget_ac)
        else -> WidgetShortcuts.Action(id, slot, R.string.widget_label_flash, R.drawable.ic_widget_flash)
    }

    private fun snapshot(
        lockState: Int = WidgetSnapshot.UNKNOWN,
        acOn: Int = WidgetSnapshot.UNKNOWN,
        pendingAction: String? = null,
        feedbackAction: String? = null,
        feedbackTone: String? = null,
        feedbackText: String? = null,
        feedbackAgeMs: Long = 0L,
    ) = WidgetSnapshot(
        soc = 78,
        rangeKm = 412,
        updatedAt = now,
        isCharging = false,
        chargeRemainMin = null,
        lockState = lockState,
        fiveDoorClosed = 1,
        acOn = acOn,
        innerTemp = 24f,
        targetTemp = 22f,
        online = true,
        bleConnected = true,
        pendingAction = pendingAction,
        feedbackAction = feedbackAction,
        feedbackText = feedbackText,
        feedbackTone = feedbackTone,
        feedbackUpdatedAt = if (feedbackText == null) 0L else now - feedbackAgeMs,
    )

    @Test
    fun unlockedDoorLockIsTheRedRiskState() {
        val state = WidgetKeycap.state(action("doorLock"), snapshot(lockState = 0), now, transientLabel = true)
        assertEquals(WidgetKeycap.Style.DANGER, state.style)
        assertEquals(R.drawable.ic_widget_lock_open, state.iconRes)
        assertEquals(R.string.widget_label_unlocked, state.labelRes)
        assertEquals(R.color.widget_danger_fg, state.foregroundRes)
        assertFalse(state.showSafeDot)
    }

    @Test
    fun lockedDoorLockStaysAluminiumWithASafeDot() {
        val state = WidgetKeycap.state(action("doorLock"), snapshot(lockState = 1), now, transientLabel = true)
        assertEquals(WidgetKeycap.Style.NORMAL, state.style)
        assertEquals(R.drawable.ic_widget_lock, state.iconRes)
        assertEquals(R.color.widget_ink, state.foregroundRes)
        assertTrue(state.showSafeDot)
    }

    @Test
    fun unknownLockStateNeverLightsRed() {
        val state = WidgetKeycap.state(
            action("doorLock"),
            snapshot(lockState = WidgetSnapshot.UNKNOWN),
            now,
            transientLabel = true,
        )
        assertEquals(WidgetKeycap.Style.NORMAL, state.style)
        assertEquals(R.color.widget_ink, state.foregroundRes)
        assertFalse(state.showSafeDot)
    }

    @Test
    fun runningAirConditionerTurnsTheKeycapOrange() {
        val on = WidgetKeycap.state(action("acOn"), snapshot(acOn = 1), now, transientLabel = true)
        assertEquals(WidgetKeycap.Style.ACCENT, on.style)
        assertEquals(R.color.widget_accent_fg, on.foregroundRes)

        val off = WidgetKeycap.state(action("acOn"), snapshot(acOn = 0), now, transientLabel = true)
        assertEquals(WidgetKeycap.Style.NORMAL, off.style)
        assertEquals(R.color.widget_ink, off.foregroundRes)
    }

    @Test
    fun pendingDoorLockUsesTheDesaturatedRedAndSaysWhatItIsDoing() {
        val unlocking = WidgetKeycap.state(
            action("doorLock"),
            snapshot(
                lockState = 1,
                pendingAction = "doorLock",
                feedbackTone = WidgetSnapshot.TONE_PENDING,
                feedbackText = "正在解锁…",
            ),
            now,
            transientLabel = true,
        )
        assertEquals(WidgetKeycap.Style.BUSY_DANGER, unlocking.style)
        assertEquals(R.string.widget_label_unlocking, unlocking.labelRes)
        assertEquals(R.color.widget_busy_danger_fg, unlocking.foregroundRes)

        val locking = WidgetKeycap.state(
            action("doorLock"),
            snapshot(
                lockState = 0,
                pendingAction = "doorLock",
                feedbackTone = WidgetSnapshot.TONE_PENDING,
                feedbackText = "正在锁车…",
            ),
            now,
            transientLabel = true,
        )
        assertEquals(WidgetKeycap.Style.BUSY_DANGER, locking.style)
        assertEquals(R.string.widget_label_locking, locking.labelRes)
        assertEquals(R.drawable.ic_widget_lock, locking.iconRes)
    }

    @Test
    fun pendingDoorLockWithUnknownStateNeverClaimsADirection() {
        // 锁状态未知时点「中控锁」，方向只能由 JS 侧现场读一次再定；键帽上既不能说
        // 「锁车中…」也不能说「解锁中…」，只能退回中性的「执行中…」。
        for (unknown in listOf(WidgetSnapshot.UNKNOWN, 2, 7)) {
            val state = WidgetKeycap.state(
                action("doorLock"),
                snapshot(
                    lockState = unknown,
                    pendingAction = "doorLock",
                    feedbackTone = WidgetSnapshot.TONE_PENDING,
                    feedbackText = "正在执行…",
                ),
                now,
                transientLabel = true,
            )
            assertEquals(WidgetKeycap.Style.BUSY_DANGER, state.style)
            assertEquals(R.string.widget_label_pending, state.labelRes)
            assertEquals(R.drawable.ic_widget_lock, state.iconRes)
        }
    }

    @Test
    fun pendingOtherCommandsUseTheRecessedDisabledStyle() {
        val state = WidgetKeycap.state(
            action("flash"),
            snapshot(
                pendingAction = "flash",
                feedbackTone = WidgetSnapshot.TONE_PENDING,
                feedbackText = "正在闪灯…",
            ),
            now,
            transientLabel = true,
        )
        assertEquals(WidgetKeycap.Style.BUSY, state.style)
        assertEquals(R.string.widget_label_pending, state.labelRes)
        assertEquals(R.color.widget_muted, state.foregroundRes)
    }

    @Test
    fun transientFeedbackIsOnlyShownWhereThereIsNoStatusLine() {
        val s = snapshot(
            feedbackAction = "flash",
            feedbackTone = WidgetSnapshot.TONE_OK,
            feedbackText = "已闪灯",
        )
        val onKeycap = WidgetKeycap.state(action("flash"), s, now, transientLabel = true)
        assertEquals(R.string.widget_label_sent, onKeycap.labelRes)
        assertEquals(R.color.widget_safe, onKeycap.foregroundRes)

        val onDashboard = WidgetKeycap.state(action("flash"), s, now, transientLabel = false)
        assertEquals(R.string.widget_label_flash, onDashboard.labelRes)
    }

    @Test
    fun failedCommandShowsRedFailureText() {
        val s = snapshot(
            feedbackAction = "flash",
            feedbackTone = WidgetSnapshot.TONE_ERROR,
            feedbackText = "失败：离线",
        )
        val state = WidgetKeycap.state(action("flash"), s, now, transientLabel = true)
        assertEquals(R.string.widget_label_failed, state.labelRes)
        assertEquals(R.color.widget_danger_text, state.foregroundRes)
    }

    @Test
    fun expiredFeedbackAndPendingNoLongerAffectTheKeycap() {
        val expired = snapshot(
            pendingAction = "flash",
            feedbackAction = "flash",
            feedbackTone = WidgetSnapshot.TONE_ERROR,
            feedbackText = "失败：离线",
            feedbackAgeMs = WidgetSnapshot.PENDING_TTL_MS + 1,
        )
        val state = WidgetKeycap.state(action("flash"), expired, now, transientLabel = true)
        assertEquals(WidgetKeycap.Style.NORMAL, state.style)
        assertEquals(R.string.widget_label_flash, state.labelRes)
    }
}
