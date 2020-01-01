package com.logiconsole.xpcarinfo.widgets.headless

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.logiconsole.xpcarinfo.R
import com.logiconsole.xpcarinfo.widgets.BaseWidgetProvider

/**
 * 无界面的 JS 任务入口：组件上的按钮点了以后，靠它把 App 的 RN 运行时拉起来跑一次下发。
 *
 * 为什么不在原生侧直接发：签名（两层）、密钥池、MQTT 凭据全在 TypeScript，
 * 原生只有 TLS 与 MQTT 帧传输。要么把整条协议搬进 Kotlin，要么让 JS 跑一次；
 * 用户选了后者，代价是冷启动时第一次点击要等 1–3 秒。
 *
 * 任务名与 JS 侧 `AppRegistry.registerHeadlessTask('XpengWidgetAction')` 必须一致。
 *
 * 后台启动合规（targetSdk 36）：
 * - 组件点击属于用户显式交互，系统给临时白名单，普通 `startService` 通常允许；
 * - 若被 `BackgroundServiceStartNotAllowedException` / `ForegroundServiceStartNotAllowedException`
 *   拒绝，退到 `startForegroundService` 并在 `onStartCommand` 里**第一时间**
 *   `startForeground`——HeadlessJsTaskService 自己不会发通知，超过 5 秒没挂通知就会被
 *   系统按 ANR 杀掉，所以这条退路必须在这里补齐；
 * - 两条都不行时返回 false，由 `WidgetActionReceiver` 写入明确失败反馈并打开 App。
 */
class WidgetHeadlessService : HeadlessJsTaskService() {

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.getBooleanExtra(EXTRA_FOREGROUND, false) == true) {
            // 前台服务变体必须在这里立刻挂通知（5 秒硬上限）。
            val posted = runCatching { startForeground(NOTIFICATION_ID, buildNotification()) }
                .onFailure { Log.w(TAG, "startForeground failed: ${it.javaClass.simpleName} ${it.message}") }
                .isSuccess
            if (!posted) {
                // 通知挂不上就立刻收摊：继续跑会在 5 秒后被系统按 ANR 杀掉整个进程
                // （连同 App 里其它正在跑的链路）。失败反馈由 WidgetActionReceiver 写。
                stopSelf(startId)
                return START_NOT_STICKY
            }
        }
        return super.onStartCommand(intent, flags, startId)
    }

    /**
     * shortService 类型的前台服务有 3 分钟上限：到点由系统回调这里。
     *
     * 必须主动 stopSelf——否则系统直接杀进程，正在跑的车控下发会连带被杀。
     * 组件上的「正在执行…」由 35 秒过期兜底清掉。
     */
    override fun onTimeout(startId: Int) {
        Log.w(TAG, "foreground short service timed out startId=$startId")
        stopSelf(startId)
    }

    override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
        val commandId = intent?.getStringExtra(EXTRA_COMMAND) ?: return null
        val data = Arguments.createMap().apply {
            putString("commandId", commandId)
            // 亮暗不影响下发，但 JS 侧要据此在插件结果里带上主题标记，
            // 免得同一次点击在亮暗两种桌面上重画成不同结论。
            putBoolean("nightMode", isNightMode(this@WidgetHeadlessService))
        }
        return HeadlessJsTaskConfig(
            TASK_KEY,
            data,
            // 下发链路最多要等车端回执 20s（carLink.send 的默认超时），再加上建连、
            // 冷启动判方向时的一次读状态（5s）与下发后回读（5s）；超时只会终止 JS
            // 运行时，不影响车端动作。
            TIMEOUT_MS,
            // 允许前台执行：用户可能正开着 App 就点桌面组件，此时不应该被拒绝。
            true,
        )
    }

    private fun buildNotification(): Notification {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.widget_channel_name),
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = getString(R.string.widget_channel_desc)
            setShowBadge(false)
        }
        manager.createNotificationChannel(channel)
        return Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_widget_notify)
            .setContentTitle(getString(R.string.widget_fgs_title))
            .setContentText(getString(R.string.widget_fgs_text))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .build()
    }

    private fun isNightMode(context: Context): Boolean =
        (context.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
            android.content.res.Configuration.UI_MODE_NIGHT_YES

    companion object {
        const val TAG = BaseWidgetProvider.TAG
        const val TASK_KEY = "XpengWidgetAction"
        const val EXTRA_COMMAND = "xpeng.widget.command"

        /** 本次是从前台服务变体起的：需要立刻挂通知。 */
        private const val EXTRA_FOREGROUND = "xpeng.widget.foreground"
        private const val CHANNEL_ID = "xpeng_widget_action"
        private const val NOTIFICATION_ID = 0x5A11

        /**
         * 冷启动（进程被杀）要拉 RN 运行时 + 建连 + 下发 + 回读，最慢的一次实测
         * 接近 30 秒；留到 60 秒，超时只是终止 JS，车端动作不受影响。
         */
        private const val TIMEOUT_MS = 60_000L

        /**
         * 起一次下发任务；返回是否成功交给了系统。
         *
         * 首选普通 `startService`：组件点击属于用户显式交互，不在后台启动限制范围内，
         * 多一条通知只会让用户困惑。只有被系统拒绝时才退到前台服务变体。
         */
        fun start(context: Context, commandId: String): Boolean {
            val base = Intent(context, WidgetHeadlessService::class.java).apply {
                putExtra(EXTRA_COMMAND, commandId)
            }
            // 不能用 startForegroundService 起「普通」服务：HeadlessJsTaskService 不会
            // startForeground，五秒内会被系统按 ANR 杀掉。所以前台变体只在退路里用，
            // 并且由 onStartCommand 立刻补通知。
            runCatching { context.startService(base) }
                .onSuccess { return true }
                .onFailure { e ->
                    // 具体类型在低版本系统上不存在，按名字记日志即可（instanceof 会在
                    // 老设备上抛 NoClassDefFoundError，反而把退路也炸掉）。
                    Log.w(TAG, "startService refused: ${e.javaClass.simpleName} ${e.message}")
                }

            val foreground = Intent(base).putExtra(EXTRA_FOREGROUND, true)
            return runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(foreground)
                } else {
                    context.startService(foreground)
                }
                true
            }.getOrElse { e ->
                Log.w(TAG, "startForegroundService refused: ${e.javaClass.simpleName} ${e.message}")
                false
            }
        }
    }
}
