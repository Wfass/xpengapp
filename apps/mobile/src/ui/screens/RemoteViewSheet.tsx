import { useCallback, useEffect, useRef, useState } from 'react';
import type * as React from 'react';
import { AppState, Pressable, Text, View, type ViewStyle } from 'react-native';
import { Keycap, SheetShell } from '../components';
import { Icon } from '../icons';
import { RtmpPlayer } from '../RtmpPlayer';
import { usePalette } from '../../core/theme';
import {
  closeRemoteView,
  openRemoteView,
  switchView,
  type RemoteViewAngle,
} from '../../core/remote-view';

const VIEW_OPTIONS: ReadonlyArray<{ label: string; angle: RemoteViewAngle; lens: string }> = [
  { label: '前', angle: 'front', lens: '前视广角' },
  { label: '后', angle: 'back', lens: '后视广角' },
  { label: '左', angle: 'left', lens: '左侧盲区广角' },
  { label: '右', angle: 'right', lens: '右侧盲区广角' },
];

/** 开流要连发三条指令，每条最长等 20 s；超过它按失败处理，不让界面永远停在「正在拉流」。 */
const OPEN_TIMEOUT_MS = 45_000;
const SWITCH_TIMEOUT_MS = 25_000;
/** 两次切换视角之间的最小间隔，避免快速连点向车端连发多条切换指令。 */
const SWITCH_DEBOUNCE_MS = 1000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}超时，请关闭后重试`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const CORNER_BASE: ViewStyle = {
  position: 'absolute',
  width: 16,
  height: 16,
  borderColor: 'rgba(196,199,199,0.75)',
};
const CORNER_STYLES: ReadonlyArray<ViewStyle> = [
  { top: 10, left: 10, borderTopWidth: 1, borderLeftWidth: 1 },
  { top: 10, right: 10, borderTopWidth: 1, borderRightWidth: 1 },
  { bottom: 10, left: 10, borderBottomWidth: 1, borderLeftWidth: 1 },
  { bottom: 10, right: 10, borderBottomWidth: 1, borderRightWidth: 1 },
];

export function RemoteViewSheet(props: {
  visible: boolean;
  onClose: () => void;
  isOwner: boolean;
}): React.JSX.Element {
  const { visible, onClose, isOwner } = props;
  const palette = usePalette();
  const [active, setActive] = useState<RemoteViewAngle>('front');
  const [linkOk, setLinkOk] = useState(false);
  const [pictureText, setPictureText] = useState('—');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [liveUrl, setLiveUrl] = useState<string | null>(null);
  // 递增请求 token：切视角/关闭时作废在途回调，避免旧镜头结果覆盖新选择。
  const requestToken = useRef(0);
  const lastSwitchAt = useRef(0);

  // 「实时画面中」必须同时满足：回执说流已建立，且手里确实有播放地址。
  // 只看回执文案时，流中途断开或回执不带地址，界面都会一直显示「实时画面中」。
  const streaming = liveUrl !== null && (pictureText === '已开流' || pictureText === '画面正常');

  useEffect(() => {
    if (!visible || !isOwner) return;
    let alive = true;
    requestToken.current += 1;
    setActive('front');
    setPictureText('正在拉流');
    setErrorText(null);
    setLiveUrl(null);
    withTimeout(openRemoteView(), OPEN_TIMEOUT_MS, '开流')
      .then((result) => {
        if (!alive) return;
        setLinkOk(result.ok);
        setPictureText(result.ok ? '已开流' : '拉流失败');
        setErrorText(result.ok ? null : (result.error ?? '下发失败（无错误文案）'));
        if (result.ok) setLiveUrl(result.echo?.camera_live_url ?? null);
      })
      .catch((error: unknown) => {
        if (!alive) return;
        const raw = error instanceof Error ? error.message : String(error);
        setLinkOk(false);
        setPictureText('拉流失败');
        setErrorText(raw);
        // 超时的那组指令里可能已有部分被车端执行：补发一次关闭，避免车端在无人观看时继续推流。
        void closeRemoteView().catch(() => {});
      });
    return () => {
      alive = false;
      requestToken.current += 1;
    };
  }, [visible, isOwner]);

  const selectAngle = useCallback((angle: RemoteViewAngle) => {
    if (!isOwner) return;
    const now = Date.now();
    if (now - lastSwitchAt.current < SWITCH_DEBOUNCE_MS) return;
    lastSwitchAt.current = now;
    const token = requestToken.current + 1;
    requestToken.current = token;
    setActive(angle);
    setPictureText('切换中');
    setErrorText(null);
    withTimeout(switchView(angle), SWITCH_TIMEOUT_MS, '切换视角')
      .then((result) => {
        if (token !== requestToken.current) return;
        setPictureText(result.ok ? '画面正常' : '切换失败');
        setErrorText(result.ok ? null : (result.error ?? '切换失败（无错误文案）'));
        if (result.ok && result.echo?.camera_live_url) setLiveUrl(result.echo.camera_live_url);
      })
      .catch((error: unknown) => {
        if (token !== requestToken.current) return;
        setPictureText('切换失败');
        setErrorText(error instanceof Error ? error.message : String(error));
      });
  }, [isOwner]);

  const close = useCallback(() => {
    requestToken.current += 1;
    setPictureText('正在关闭');
    setLiveUrl(null);
    void closeRemoteView().catch(() => {});
    onClose();
  }, [onClose]);

  // 应用退到后台或锁屏时关流：车端不会因为界面不可见而停止推送视频。
  // 只在面板打开期间监听；关掉面板本身不会再触发一次关流。
  const streamOpen = useRef(false);
  streamOpen.current = visible && (pictureText !== '正在关闭');
  useEffect(() => {
    if (!visible) return;
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active' && streamOpen.current) close();
    });
    return () => sub.remove();
  }, [visible, close]);

  // 播放器报告流已断开或被车端结束：撤掉播放地址，状态回到「画面中断」。
  const onStreamEnded = useCallback(() => {
    requestToken.current += 1;
    setLiveUrl(null);
    setPictureText('画面中断');
    setErrorText('实时画面已中断，请关闭后重新打开');
  }, []);

  const lens = VIEW_OPTIONS.find((option) => option.angle === active)?.lens ?? '前视广角';
  const statusText = !isOwner
    ? '仅车主可用'
    : streaming
      ? '实时画面中'
      : pictureText === '正在拉流' || pictureText === '切换中'
        ? '连接中…'
        : '画面中断';
  const liveLabel = !isOwner
    ? '无权限 · 前视摄像头'
    : streaming
      ? `实时 · ${lens}`
      : `${pictureText} · ${lens}`;
  const rtmpLabel = !isOwner
    ? 'RTMP 未连接'
    : streaming
      ? 'RTMP 已连接'
      : linkOk
        ? 'RTMP 等待画面'
        : 'RTMP 未连接';

  return (
    <SheetShell
      visible={visible}
      onClose={close}
      title="远程查看"
      height="78%"
      right={
        <View className="flex-row items-center gap-2">
          <Text className="text-[10px] font-label text-on-surface-variant bg-surface-dim border border-outline-variant px-1.5 py-0.5 rounded">
            仅车主
          </Text>
          <View className="flex-row items-center gap-1.5">
            <View
              className="w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: streaming ? palette['secondary-fixed'] : palette.outline }}
            />
            <Text className="text-[10px] font-label text-on-surface-variant">{statusText}</Text>
          </View>
        </View>
      }
      footer={
        <View className="px-4 py-3">
          <Keycap
            onPress={close}
            accessibilityLabel="关闭查看"
            className="w-full min-h-[48px] rounded bg-surface-container-low items-center justify-center">
            <Text className="text-[13px] font-label text-on-surface">关闭查看</Text>
          </Keycap>
        </View>
      }>
      <View className="flex-1 px-4 py-4 gap-4">
        <View
          className="relative w-full bg-[#161614] border border-ink overflow-hidden items-center justify-center"
          style={{ aspectRatio: 16 / 9 }}>
          {/* 原生播放器先挂载，HUD 徽标随后渲染才能盖在它上面 */}
          {isOwner && liveUrl ? (
            <RtmpPlayer
              streamUrl={liveUrl}
              onStreamEnded={onStreamEnded}
              style={{ position: 'absolute', inset: 0 }}
            />
          ) : null}

          {CORNER_STYLES.map((corner, index) => (
            <View key={index} style={[CORNER_BASE, corner]} />
          ))}
          <View className="absolute inset-0 items-center justify-center">
            <View className="absolute w-px h-full bg-white/15" />
            <View className="absolute h-px w-full bg-white/15" />
            <View className="w-4 h-px bg-white/60" />
            <View className="absolute w-px h-4 bg-white/60" />
            <View
              className="absolute border border-white/15"
              style={{ bottom: -40, width: '78%', height: 90, borderRadius: 999, borderBottomWidth: 0 }}
            />
            <View
              className="absolute border border-white/10"
              style={{ bottom: -24, width: '58%', height: 70, borderRadius: 999, borderBottomWidth: 0 }}
            />
          </View>

          <View className="absolute top-2.5 left-2.5 flex-row items-center gap-1.5 bg-black/60 border border-white/25 px-2 py-0.5 rounded">
            <View
              className="w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: streaming ? palette['secondary-fixed'] : palette.outline }}
            />
            <Text className="text-[10px] font-label text-white">{liveLabel}</Text>
          </View>
          <View className="absolute top-2.5 right-2.5 bg-black/60 border border-white/25 px-2 py-0.5 rounded">
            <Text className="text-[10px] font-label text-white/80">{rtmpLabel}</Text>
          </View>

          {!isOwner ? (
            <View className="items-center gap-2 px-6">
              <Text className="text-[28px] font-icon text-white/70">{Icon.videocam}</Text>
              <Text className="text-[13px] font-body text-white text-center">
                仅车主账号可使用远程查看
              </Text>
              <Pressable onPress={close} className="min-h-[44px] justify-center">
                <Text className="text-[12px] font-label text-white/80">关闭</Text>
              </Pressable>
            </View>
          ) : !liveUrl ? (
            <View className="items-center justify-center gap-1.5">
              <Text className="text-[28px] font-icon text-white/40">{Icon.videocam}</Text>
              <Text className="text-[12px] font-body text-white/50">{pictureText}</Text>
            </View>
          ) : null}
        </View>

        <View className="flex-row border border-ink bg-surface-container-low">
          {VIEW_OPTIONS.map((option, index) => {
            const selected = active === option.angle;
            return (
              <Pressable
                key={option.angle}
                onPress={() => selectAngle(option.angle)}
                disabled={!isOwner}
                accessibilityLabel={option.lens}
                className="flex-1 min-h-[44px] items-center justify-center py-2.5"
                style={{
                  backgroundColor: selected ? palette.ink : palette['surface-container-low'],
                  borderRightWidth: index < VIEW_OPTIONS.length - 1 ? 1 : 0,
                  borderRightColor: palette.ink,
                  opacity: isOwner ? 1 : 0.45,
                }}>
                <View
                  className="absolute top-1.5 w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: selected ? palette.accent : 'transparent' }}
                />
                <Text
                  className="text-[13px] font-label mt-1"
                  style={{ color: selected ? palette['inverse-on-surface'] : palette['on-surface'] }}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View className="border-t border-b border-outline-variant">
          <View className="flex-row items-center justify-between py-2.5 border-b border-outline-variant">
            <Text className="text-[14px] font-body text-on-surface-variant">通道状态</Text>
            <Text className="text-[11px] font-label text-on-surface">
              {!isOwner
                ? '无远程查看权限'
                : streaming
                  ? '已建立实时视频流'
                  : linkOk
                    ? '已连接，等待画面'
                    : '未建立视频流'}
            </Text>
          </View>
          <View className="flex-row items-center justify-between py-2.5">
            <Text className="text-[14px] font-body text-on-surface-variant">当前镜头</Text>
            <Text className="text-[11px] font-label text-on-surface">{lens}</Text>
          </View>
        </View>

        {errorText ? (
          <View className="bg-error-container border border-outline-variant rounded px-3 py-2.5">
            <Text className="text-[12px] font-body text-on-error-container">{errorText}</Text>
          </View>
        ) : (
          <View className="bg-surface-dim border border-outline-variant px-3 py-2.5 flex-row items-start gap-2 rounded">
            <Text className="text-[16px] font-icon text-on-surface-variant">{Icon.info}</Text>
            <Text className="flex-1 text-[12px] font-body text-on-surface-variant">
              若画面中断，可切换视角或重新发起查看（非车主账号无此权限）
            </Text>
          </View>
        )}
      </View>
    </SheetShell>
  );
}
