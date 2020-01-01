package com.logiconsole.xpcarinfo.widgets

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import com.logiconsole.xpcarinfo.R
import com.logiconsole.xpcarinfo.widgets.headless.WidgetHeadlessService

/**
 * 组件上按钮的点击入口。
 *
 * 点按后不打开任何界面：起一个无界面 JS 任务由 RN 侧下发车控指令（签名与取 MQTT
 * 凭据都在 TS，原生做不了）。任务结束后由 JS 把结果写回快照并重画组件。
 *
 * 这里做的第一件事是**立刻落盘执行中态并重画**：冷启动时 RN 运行时起来要 1–3 秒，
 * 旧实现这段时间里组件毫无变化，用户看到的就是「点了没反应」，于是反复点，同一个
 * 指令被下发多次。同一格的重复点击也在下面被直接拦掉。
 */
class WidgetActionReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        // 入口白名单：只认三档组件自己发出的 action 前缀。接收器是 exported=false，
        // 但同包组件或将来误配 exported 时，这条校验能挡住「任意 action 当指令下发」。
        val prefix = BaseWidgetProvider.ACTION_PREFIXES.firstOrNull { action.startsWith("$it.") }
        if (prefix == null) {
            Log.w(BaseWidgetProvider.TAG, "drop unknown action=$action")
            return
        }
        // 三档组件各自的 actionPrefix 不同，但处理逻辑一致：取最后一段当指令 id。
        val commandId = action.removePrefix("$prefix.")
        if (commandId.isBlank()) return
        // 指令白名单：14 项快捷指令 + 手动刷新，其余一律丢弃。
        if (commandId != WidgetSnapshot.ACTION_REFRESH && !WidgetShortcuts.isKnown(commandId)) {
            Log.w(BaseWidgetProvider.TAG, "drop unknown command=$commandId")
            return
        }

        // 在途重复点击：这一格还在执行（35 秒内），直接忽略，既防重复下发，
        // 也不会让点击穿透到根布局把 App 打开。
        val snapshot = WidgetSnapshot.read(context)
        if (snapshot.hasPending(System.currentTimeMillis()) && snapshot.pendingAction == commandId) {
            Log.i(BaseWidgetProvider.TAG, "ignore re-entrant tap while $commandId is pending")
            return
        }
        Log.i(BaseWidgetProvider.TAG, "action received command=$commandId")

        // 1) 0 延迟反馈：不等 JS，先把「正在{动作}…」写进快照并重画。
        WidgetSnapshot.beginPending(context, commandId)
        BaseWidgetProvider.refreshAll(context)

        // 2) 起无界面任务真正下发。
        if (WidgetHeadlessService.start(context, commandId)) return

        // 3) 起不来只可能是系统限制。此时必须留下明确原因，而不是按下去毫无反应；
        //    打开 App 让用户能自己再点一次，不做「转交后自动补发」——那需要在 App 里
        //    多存一份待办指令并处理重复下发，收益不抵复杂度。
        Log.w(BaseWidgetProvider.TAG, "headless start refused, falling back to app for $commandId")
        WidgetSnapshot.finishWithError(
            context,
            commandId,
            context.getString(R.string.widget_feedback_blocked),
        )
        BaseWidgetProvider.refreshAll(context)
        val open = Intent(context, com.logiconsole.xpcarinfo.MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runCatching { context.startActivity(open) }
    }
}
