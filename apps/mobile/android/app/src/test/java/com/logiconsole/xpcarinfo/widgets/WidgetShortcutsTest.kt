package com.logiconsole.xpcarinfo.widgets

import com.logiconsole.xpcarinfo.R
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * 组件键位规整规则必须与 TS 侧 `parseQuickCommands` 一致。
 *
 * 不一致的后果不是崩溃，而是组件上显示的键位与点下去的动作错位——用户在组件上点
 * 「闪灯」，实际发出去的是别的指令。所以这些用例与 `scripts/quick-commands.test.mts`
 * 逐条对应。
 */
class WidgetShortcutsTest {
    private val defaults = listOf("doorLock", "acOn", "tailgateOpen", "flash")

    @Test
    fun fallsBackToTheFourDesignedShortcutsWhenNothingIsStored() {
        assertEquals(defaults, WidgetShortcuts.normalize(emptyList()))
    }

    @Test
    fun keepsStoredOrderAndCapsAtFour() {
        val saved = listOf("flash", "notAnId", "windowClose", "acOn", "tempPark", "shadeOpen")
        assertEquals(
            listOf("flash", "windowClose", "acOn", "tempPark"),
            WidgetShortcuts.normalize(saved),
        )
    }

    @Test
    fun dropsRemovedIdsAndFillsTheEmptySlotWithARealDefault() {
        val saved = listOf("doorLock", "remoteUnlock", "acOn", "flash")
        assertEquals(
            listOf("doorLock", "acOn", "flash", "tailgateOpen"),
            WidgetShortcuts.normalize(saved),
        )
    }

    @Test
    fun neverReturnsDuplicateOrEmptySlots() {
        val saved = listOf("flash", "flash", "remoteUnlock", "acOn")
        assertEquals(listOf("flash", "acOn", "doorLock", "tailgateOpen"), WidgetShortcuts.normalize(saved))
    }

    @Test
    fun doorLockBusyTextOnlyNamesADirectionWhenTheStateIsKnown() {
        // 已锁 → 正在解锁；已解锁 → 正在锁车；未知（-1 或任何非 0/1 值）→ 中性「执行中…」。
        assertEquals(R.string.widget_label_unlocking, WidgetShortcuts.busyLabelResFor("doorLock", 1))
        assertEquals(R.string.widget_label_locking, WidgetShortcuts.busyLabelResFor("doorLock", 0))
        for (unknown in listOf(WidgetSnapshot.UNKNOWN, 2, -7)) {
            assertEquals(
                R.string.widget_label_pending,
                WidgetShortcuts.busyLabelResFor("doorLock", unknown),
            )
        }
        // 其余指令不区分方向。
        assertEquals(R.string.widget_label_pending, WidgetShortcuts.busyLabelResFor("flash", 1))
    }

    @Test
    fun supportsAllFourteenQuickCommands() {
        val all = listOf(
            "doorLock", "acOn", "tailgateOpen", "flash", "tempPark", "windowVent", "windowClose",
            "shadeOpen", "shadeClose", "horn", "quickCool", "quickWarm", "highTempSterilize",
            "sentinelOn",
        )
        assertEquals(14, all.size)
        for (id in all) {
            // 每一项都必须被认作已知 id（未知 id 会被替换成默认项，那样这个断言会失败）。
            assertEquals(listOf(id), WidgetShortcuts.normalize(listOf(id)).take(1))
        }
    }
}
