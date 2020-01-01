package com.logiconsole.xpcarinfo.bridge

import android.annotation.SuppressLint
import android.widget.FrameLayout
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.datasource.rtmp.RtmpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.Event
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

/**
 * 远程查看的实时画面播放器。
 *
 * 车端开流的回执里给的是 RTMP 地址（`rtmp://live.xiaopeng.com/...?auth_key=...`，
 * 见 docs/research/xpeng-app-teardown.md §5.7）。Media3 的默认数据源不认识 rtmp
 * scheme，因此整条链路只挂 [RtmpDataSource]：这里只可能播 RTMP，不需要回退。
 *
 * `auth_key` 是每次开流现签的时效凭据，地址只从当次回执取、不可缓存，所以
 * `streamUrl` 变化（切视角、重开流）就整条重建播放；置空即关流。
 */
@SuppressLint("ViewConstructor")
class RtmpPlayerView(context: ThemedReactContext) : FrameLayout(context) {

    private val exoPlayer: ExoPlayer = ExoPlayer.Builder(context)
        .setMediaSourceFactory(DefaultMediaSourceFactory(RtmpDataSource.Factory()))
        .build()

    private val playerView: PlayerView = PlayerView(context).apply {
        player = exoPlayer
        useController = false
        resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
    }

    init {
        addView(playerView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        // 流中途断开或被车端结束时通知 JS：否则界面会一直显示「实时画面中」。
        // 只回传原因类别，不回传播放器的错误原文（里面可能带流地址与签名参数）。
        exoPlayer.addListener(object : Player.Listener {
            override fun onPlayerError(error: PlaybackException) {
                emitStreamEnded("error")
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                if (playbackState == Player.STATE_ENDED) emitStreamEnded("ended")
            }
        })
    }

    private fun emitStreamEnded(reason: String) {
        // 与 CaptchaWebView 同一派发方式：新架构下 `getJSModule(RCTEventEmitter)` 已不可用。
        val dispatcher =
            UIManagerHelper.getEventDispatcherForReactTag(context as ReactContext, id) ?: return
        val surfaceId = UIManagerHelper.getSurfaceId(this)
        val payload: WritableMap = Arguments.createMap().apply { putString("reason", reason) }
        dispatcher.dispatchEvent(
            object : Event<StreamEndedEvent>(surfaceId, id) {
                override fun getEventName() = "topStreamEnded"
                override fun getEventData(): WritableMap = payload
            },
        )
    }

    fun setStreamUrl(url: String?) {
        if (url.isNullOrEmpty()) {
            exoPlayer.stop()
            exoPlayer.clearMediaItems()
            return
        }
        exoPlayer.setMediaItem(MediaItem.fromUri(url))
        exoPlayer.prepare()
        exoPlayer.playWhenReady = true
    }

    /** 播放器持有解码器与 Surface，必须在 View 被丢弃时显式释放，否则会泄漏并占住解码器。 */
    fun release() {
        exoPlayer.release()
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        exoPlayer.pause()
    }
}

private class StreamEndedEvent(surfaceId: Int, viewTag: Int) : Event<StreamEndedEvent>(surfaceId, viewTag) {
    override fun getEventName() = "topStreamEnded"
    override fun getEventData(): WritableMap = Arguments.createMap()
}

class RtmpPlayerViewManager : SimpleViewManager<RtmpPlayerView>() {
    override fun getName() = "RtmpPlayerView"

    override fun createViewInstance(ctx: ThemedReactContext) = RtmpPlayerView(ctx)

    override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> =
        mapOf("topStreamEnded" to mapOf("registrationName" to "onStreamEnded")).toMutableMap()

    @ReactProp(name = "streamUrl")
    fun setStreamUrl(view: RtmpPlayerView, url: String?) {
        view.setStreamUrl(url)
    }

    override fun onDropViewInstance(view: RtmpPlayerView) {
        view.release()
        super.onDropViewInstance(view)
    }
}
