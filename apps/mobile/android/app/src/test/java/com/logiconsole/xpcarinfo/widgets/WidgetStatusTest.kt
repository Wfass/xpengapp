package com.logiconsole.xpcarinfo.widgets

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * 状态行优先级：`2×4` 副行与 `2×2` 优先状态词都从这里取结论。
 *
 * 这套顺序写错的后果是「该报的没报」：比如车门没关却被充电中盖掉，或者执行失败被
 * 一句空调摘要顶掉。所以逐条钉死。
 */
class WidgetStatusTest {

    private val now = 1_700_000_000_000L

    private fun snapshot(
        pendingAction: String? = null,
        feedbackAction: String? = null,
        feedbackTone: String? = null,
        feedbackText: String? = null,
        feedbackAgeMs: Long = 0L,
        lockState: Int = WidgetSnapshot.UNKNOWN,
        fiveDoorClosed: Int = WidgetSnapshot.UNKNOWN,
        acOn: Int = WidgetSnapshot.UNKNOWN,
        isCharging: Boolean = false,
    ) = WidgetSnapshot(
        soc = 78,
        rangeKm = 412,
        updatedAt = now - 60_000L,
        isCharging = isCharging,
        chargeRemainMin = if (isCharging) 42 else null,
        lockState = lockState,
        fiveDoorClosed = fiveDoorClosed,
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
    fun pendingBeatsEveryOtherSignal() {
        val s = snapshot(
            pendingAction = "doorLock",
            feedbackTone = WidgetSnapshot.TONE_PENDING,
            feedbackText = "正在锁车…",
            fiveDoorClosed = 0,
            isCharging = true,
        )
        assertEquals(WidgetStatus.Secondary.BUSY, WidgetStatus.secondary(s, now))
        assertEquals(WidgetStatus.Priority.BUSY, WidgetStatus.priority(s, now))
    }

    @Test
    fun stalePendingFallsThroughInsteadOfHangingForever() {
        val s = snapshot(
            pendingAction = "doorLock",
            feedbackTone = WidgetSnapshot.TONE_PENDING,
            feedbackText = "正在锁车…",
            feedbackAgeMs = WidgetSnapshot.PENDING_TTL_MS + 1,
            fiveDoorClosed = 0,
        )
        assertEquals(WidgetStatus.Secondary.DOORS_OPEN, WidgetStatus.secondary(s, now))
        assertEquals(WidgetStatus.Priority.DOORS_OPEN, WidgetStatus.priority(s, now))
    }

    @Test
    fun freshFeedbackSplitsIntoSuccessAndFailure() {
        val ok = snapshot(
            feedbackAction = "doorLock",
            feedbackTone = WidgetSnapshot.TONE_OK,
            feedbackText = "已锁止",
        )
        assertEquals(WidgetStatus.Secondary.FEEDBACK_OK, WidgetStatus.secondary(ok, now))
        assertEquals(WidgetStatus.Priority.SUCCEEDED, WidgetStatus.priority(ok, now))

        val failed = snapshot(
            feedbackAction = "doorLock",
            feedbackTone = WidgetSnapshot.TONE_ERROR,
            feedbackText = "失败：离线",
            fiveDoorClosed = 0,
        )
        assertEquals(WidgetStatus.Secondary.FEEDBACK_ERROR, WidgetStatus.secondary(failed, now))
        assertEquals(WidgetStatus.Priority.FAILED, WidgetStatus.priority(failed, now))
    }

    @Test
    fun expiredFeedbackDropsBackToLiveState() {
        val s = snapshot(
            feedbackAction = "doorLock",
            feedbackTone = WidgetSnapshot.TONE_OK,
            feedbackText = "已锁止",
            feedbackAgeMs = WidgetSnapshot.FEEDBACK_TTL_MS + 1,
            isCharging = true,
        )
        assertEquals(WidgetStatus.Secondary.CHARGING, WidgetStatus.secondary(s, now))
        assertEquals(WidgetStatus.Priority.NONE, WidgetStatus.priority(s, now))
    }

    @Test
    fun doorsOpenOutranksChargingAndClimate() {
        val s = snapshot(fiveDoorClosed = 0, isCharging = true, acOn = 1)
        assertEquals(WidgetStatus.Secondary.DOORS_OPEN, WidgetStatus.secondary(s, now))
        assertEquals(WidgetStatus.Priority.DOORS_OPEN, WidgetStatus.priority(s, now))
    }

    @Test
    fun chargingOutranksClimateAndUnknownDoorsNeverAlarm() {
        val s = snapshot(fiveDoorClosed = WidgetSnapshot.UNKNOWN, isCharging = true, acOn = 1)
        assertEquals(WidgetStatus.Secondary.CHARGING, WidgetStatus.secondary(s, now))
    }

    @Test
    fun climateShowsWheneverAcStateIsKnown() {
        val s = snapshot(acOn = 0)
        assertEquals(WidgetStatus.Secondary.CLIMATE, WidgetStatus.secondary(s, now))
    }

    @Test
    fun nothingKnownFallsBackToTheRefreshHint() {
        val s = snapshot()
        assertEquals(WidgetStatus.Secondary.HINT, WidgetStatus.secondary(s, now))
        assertEquals(WidgetStatus.Priority.NONE, WidgetStatus.priority(s, now))
    }

    @Test
    fun invalidLockStateValuesAreNotReadAsUnlocked() {
        // 只有严格 0 才算「已解锁」；`-1` / `2` 这类值必须是「不知道」。
        for (invalid in listOf(WidgetSnapshot.UNKNOWN, 2, -2, 7)) {
            assertEquals(
                "lockState=$invalid 不该顶出「已解锁」",
                WidgetStatus.Priority.NONE,
                WidgetStatus.priority(snapshot(lockState = invalid), now),
            )
        }
    }

    @Test
    fun unlockedIsOnlyAnnouncedWhenTheStateIsActuallyKnown() {
        assertEquals(
            WidgetStatus.Priority.UNLOCKED,
            WidgetStatus.priority(snapshot(lockState = 0), now),
        )
        assertEquals(
            WidgetStatus.Priority.NONE,
            WidgetStatus.priority(snapshot(lockState = 1), now),
        )
        // 未知态绝不能顶出「已解锁」红字。
        assertEquals(
            WidgetStatus.Priority.NONE,
            WidgetStatus.priority(snapshot(lockState = WidgetSnapshot.UNKNOWN), now),
        )
    }
}
