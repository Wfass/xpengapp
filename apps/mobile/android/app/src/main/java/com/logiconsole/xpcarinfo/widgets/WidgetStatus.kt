package com.logiconsole.xpcarinfo.widgets

/**
 * 状态行的优先级判定：纯函数，便于单测。
 *
 * 优先级来自 docs/design 定稿（`2×4` 状态副行 / `2×2` 顶栏优先状态词）：
 * 正在执行 > 刚完成的成功或失败 > 五门未关告警 > 充电中 > 空调与车内温度 > 引导刷新。
 *
 * 这套顺序的用意是「越紧急越靠前」：执行中要让用户知道点了有反应，失败要让用户知道
 * 得重来，门没关与已解锁是安全告警，充电与空调只是信息。
 */
object WidgetStatus {

    /** 2×4 状态副行要显示哪一类内容。 */
    enum class Secondary {
        BUSY,
        FEEDBACK_OK,
        FEEDBACK_ERROR,
        DOORS_OPEN,
        CHARGING,
        CLIMATE,
        HINT,
    }

    /** 2×2 顶栏右侧的优先状态词。 */
    enum class Priority {
        NONE,
        BUSY,
        FAILED,
        SUCCEEDED,
        DOORS_OPEN,
        UNLOCKED,
    }

    fun secondary(snapshot: WidgetSnapshot, now: Long): Secondary {
        if (snapshot.hasPending(now)) return Secondary.BUSY
        if (snapshot.hasTransientFeedback(now)) {
            return if (snapshot.feedbackTone == WidgetSnapshot.TONE_ERROR) {
                Secondary.FEEDBACK_ERROR
            } else {
                Secondary.FEEDBACK_OK
            }
        }
        if (snapshot.fiveDoorClosed == 0) return Secondary.DOORS_OPEN
        if (snapshot.isCharging) return Secondary.CHARGING
        if (snapshot.acOn == 0 || snapshot.acOn == 1) return Secondary.CLIMATE
        return Secondary.HINT
    }

    fun priority(snapshot: WidgetSnapshot, now: Long): Priority {
        if (snapshot.hasPending(now)) return Priority.BUSY
        if (snapshot.hasTransientFeedback(now)) {
            return if (snapshot.feedbackTone == WidgetSnapshot.TONE_ERROR) {
                Priority.FAILED
            } else {
                Priority.SUCCEEDED
            }
        }
        if (snapshot.fiveDoorClosed == 0) return Priority.DOORS_OPEN
        if (snapshot.lock == WidgetLockState.UNLOCKED) return Priority.UNLOCKED
        return Priority.NONE
    }
}
