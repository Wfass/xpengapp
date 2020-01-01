/**
 * C1 铝面板的硬件化原语：顶栏、底部三段导航、物理键帽、凹槽、Sheet 外壳。
 *
 * 所有颜色都走 `--c-*` 语义 Token；明暗差异只允许出现在这里（键帽边框、
 * 激活块等需要 inline style 的硬件质感），业务组件不写 `dark:`。
 *
 * className 一律静态：随状态变化的颜色/边框/透明度全部走 `style`，避免
 * NativeWind 在运行时重新解析 class 字符串把 JS 线程拖进死循环。
 */
import type { ReactNode } from 'react';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { themeVars, usePalette, useScheme } from '../core/theme';
import { Icon, type IconName } from './icons';
import { SpinnerIcon } from './atoms';

export type TabKey = 'control' | 'status' | 'settings';
export type BluetoothState = 'connected' | 'ready' | 'off';

/**
 * 物理键帽的按压/禁用透明度。
 *
 * 边框**不能**放在这里：NativeWind 的 interop 把 `props.style` 当作内联目标，
 * 一旦 `style` 是函数（Pressable 的 `({pressed}) => ...` 形式），
 * `assignToTarget` 会把整个 style 替换成 className 派生对象，键帽的 1px 硬边 +
 * 3px 硬底边随之丢失。边框改由 `Keycap` 内一个静态 className 的绝对定位层绘制，
 * 这里只负责透明度。
 */
export function keycapStyle(_scheme: 'light' | 'dark', disabled?: boolean): ViewStyle {
  return { opacity: disabled ? 0.45 : 1 };
}

export function TopBar({
  vehicleLabel,
  online,
  bluetoothState,
  onRefresh,
}: {
  vehicleLabel: string;
  online: boolean;
  bluetoothState: BluetoothState;
  onRefresh: () => void | Promise<void>;
}) {
  const palette = usePalette();
  const [refreshing, setRefreshing] = useState(false);
  const bluetoothOn = bluetoothState === 'connected';

  const pressRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <View className="w-full flex-row items-center justify-between px-4 py-3 border-b border-hairline bg-background">
      <View className="flex-row items-center gap-2 flex-shrink">
        <Text className="text-[20px] font-icon text-on-surface">{Icon.directions_car}</Text>
        <Text
          className="text-[13px] font-label font-bold text-on-surface tracking-wider flex-shrink"
          numberOfLines={1}
          ellipsizeMode="tail">
          {vehicleLabel}
        </Text>
      </View>
      <View className="flex-row items-center gap-3">
        <View className="flex-row items-center gap-1.5">
          <View
            className="w-1.5 h-1.5 rounded-full"
            style={{ backgroundColor: online ? palette['secondary-fixed'] : palette.error }}
          />
          <Text className="text-[10px] font-label text-on-surface-variant">
            {online ? '在线' : '离线'}
          </Text>
        </View>
        <View className="flex-row items-center gap-1.5">
          <View
            className="w-1.5 h-1.5 rounded-full"
            style={{
              backgroundColor: bluetoothOn ? palette['secondary-fixed'] : palette['tertiary-fixed'],
            }}
          />
          <Text className="text-[10px] font-label text-on-surface-variant">
            {bluetoothOn ? '蓝牙' : '蓝牙未连'}
          </Text>
        </View>
        <Pressable
          onPress={pressRefresh}
          disabled={refreshing}
          accessibilityRole="button"
          accessibilityLabel="刷新状态"
          className="w-11 h-11 items-center justify-center rounded-lg active:bg-surface-container">
          {refreshing ? (
            <SpinnerIcon size={18} color={palette['on-surface-variant']} />
          ) : (
            <Text className="text-[18px] font-icon text-on-surface-variant">{Icon.refresh}</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}

export function OfflineBanner({ onRetry }: { onRetry: () => void }) {
  return (
    <View className="w-full flex-row items-center justify-between px-4 py-2 bg-error-container border-b border-hairline">
      <Text className="flex-1 text-[12px] font-body font-medium text-on-error-container" numberOfLines={1}>
        云端连接已断开
      </Text>
      <Pressable
        onPress={onRetry}
        accessibilityRole="button"
        accessibilityLabel="重试连接"
        className="min-h-[44px] min-w-[44px] flex-row items-center justify-end gap-1">
        <Text className="text-[14px] font-icon text-on-error-container">{Icon.refresh}</Text>
        <Text className="text-[11px] font-label font-bold text-on-error-container">重试</Text>
      </Pressable>
    </View>
  );
}

const TABS: Array<{ key: TabKey; label: string; icon: IconName }> = [
  { key: 'control', label: '车控', icon: 'tune' },
  { key: 'status', label: '状态', icon: 'analytics' },
  { key: 'settings', label: '设置', icon: 'settings' },
];

export function BottomNav({
  active,
  onChange,
  insetBottom,
}: {
  active: TabKey;
  onChange: (k: TabKey) => void;
  insetBottom: number;
}) {
  const palette = usePalette();
  return (
    <View
      className="absolute bottom-0 left-0 right-0 bg-surface-container border-t border-hairline"
      style={{ paddingBottom: Math.max(insetBottom, 0) }}>
      <View className="h-[52px] flex-row">
        {TABS.map((tab) => {
          const on = tab.key === active;
          return (
            <Pressable
              key={tab.key}
              onPress={() => onChange(tab.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={tab.label}
              className="flex-1 items-center justify-center active:translate-y-[1px]"
              style={{ backgroundColor: on ? palette['inverse-surface'] : 'transparent' }}>
              <Text
                className="text-[20px] font-icon"
                style={{ color: on ? palette['inverse-on-surface'] : palette['on-surface-variant'] }}>
                {Icon[tab.icon]}
              </Text>
              <Text
                className="text-[10px] font-label mt-0.5"
                style={{ color: on ? palette['inverse-on-surface'] : palette['on-surface-variant'] }}>
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function SectionLabel({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <View className="flex-row items-center justify-between mb-2">
      <Text className="text-[10px] font-label text-on-surface-variant tracking-widest">{children}</Text>
      {right}
    </View>
  );
}

export function HairlineRow({
  label,
  value,
  last,
  valueTone = 'default',
}: {
  label: string;
  value: string;
  last?: boolean;
  valueTone?: 'default' | 'accent' | 'muted' | 'error';
}) {
  const palette = usePalette();
  const toneColor =
    valueTone === 'accent'
      ? palette.accent
      : valueTone === 'muted'
        ? palette['on-surface-variant']
        : valueTone === 'error'
          ? palette.error
          : palette['on-surface'];
  return (
    <View
      className="flex-row items-center justify-between px-3 py-2.5"
      style={last ? undefined : { borderBottomWidth: 1, borderBottomColor: palette['outline-variant'] }}>
      <Text className="text-[14px] font-body text-on-surface-variant flex-shrink">{label}</Text>
      <Text
        className="text-[11px] font-label flex-shrink ml-3 text-right"
        style={{ color: toneColor }}
        numberOfLines={1}
        ellipsizeMode="middle">
        {value}
      </Text>
    </View>
  );
}

export function Keycap({
  children,
  onPress,
  onPressIn,
  onPressOut,
  disabled,
  className,
  style,
  accessibilityLabel,
  radius = 4,
}: {
  children: ReactNode;
  onPress?: () => void;
  onPressIn?: () => void;
  onPressOut?: () => void;
  disabled?: boolean;
  className?: string;
  style?: ViewStyle;
  accessibilityLabel?: string;
  radius?: number;
}) {
  const scheme = useScheme();
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => {
        setPressed(true);
        onPressIn?.();
      }}
      onPressOut={() => {
        setPressed(false);
        onPressOut?.();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      className={className}
      style={[
        keycapStyle(scheme, disabled),
        pressed ? { transform: [{ translateY: 1 }] } : null,
        style,
      ]}>
      {children}
      {/* 边框用静态 className 画在独立图层：不受 NativeWind 对 style 的合并顺序影响。 */}
      {disabled ? (
        scheme === 'dark' ? (
          <View
            pointerEvents="none"
            className="absolute inset-0 border border-dashed border-[#45433D]"
            style={{ borderRadius: radius }}
          />
        ) : (
          <View
            pointerEvents="none"
            className="absolute inset-0 border border-dashed border-outline"
            style={{ borderRadius: radius }}
          />
        )
      ) : scheme === 'dark' ? (
        <View
          pointerEvents="none"
          className="absolute inset-0 border border-[#45433D] border-b-[3px] border-b-[#0A0A08]"
          style={{ borderRadius: radius }}
        />
      ) : (
        <View
          pointerEvents="none"
          className="absolute inset-0 border border-outline border-b-[3px]"
          style={{ borderRadius: radius }}
        />
      )}
    </Pressable>
  );
}

export function HardwareSwitch({
  value,
  onChange,
  accessibilityLabel,
}: {
  value: boolean;
  onChange: (next: boolean) => void;
  accessibilityLabel?: string;
}) {
  const palette = usePalette();
  return (
    <Pressable
      onPress={() => onChange(!value)}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={accessibilityLabel}
      className="min-h-[44px] justify-center pl-2">
      <View
        className="w-12 h-6 border border-ink p-0.5 flex-row items-center"
        style={{
          backgroundColor: value ? palette['secondary-container'] : palette['surface-dim'],
          justifyContent: value ? 'flex-end' : 'flex-start',
        }}>
        <View className="w-5 h-full bg-surface-container-low border border-ink" />
      </View>
    </Pressable>
  );
}

export function FeedbackBar({
  kind,
  text,
}: {
  kind: 'success' | 'failed' | 'unconfirmed' | 'idle';
  text: string;
}) {
  const palette = usePalette();
  const dotColor =
    kind === 'success'
      ? palette.success
      : kind === 'failed'
        ? palette.error
        : kind === 'unconfirmed'
          ? palette.accent
          : palette.outline;
  return (
    <View className="w-full flex-row items-center justify-center gap-2 border-t border-hairline py-2.5">
      <View className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: dotColor }} />
      <Text
        className="text-[11px] font-label text-on-surface-variant"
        numberOfLines={1}
        ellipsizeMode="tail">
        {text}
      </Text>
    </View>
  );
}

export function SheetShell({
  visible,
  onClose,
  title,
  titleAccent,
  right,
  children,
  footer,
  height = '88%',
  avoidKeyboard,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  titleAccent?: boolean;
  right?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  height?: ViewStyle['height'];
  avoidKeyboard?: boolean;
}) {
  const scheme = useScheme();
  const insets = useSafeAreaInsets();

  const panel = (
    <View
      className="w-full bg-surface-container border-t border-outline rounded-t-xl overflow-hidden"
      style={{ height }}>
      <View className="w-full items-center pt-2.5 pb-1.5">
        <View className="w-10 h-1 rounded-full bg-outline" />
      </View>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-outline-variant">
        <View className="flex-row items-center gap-2 flex-shrink">
          {titleAccent ? <View className="w-1.5 h-4 bg-accent" /> : null}
          <Text
            className="text-[20px] font-headline font-bold text-on-surface tracking-tight"
            numberOfLines={1}>
            {title}
          </Text>
        </View>
        <View className="flex-row items-center gap-2.5">
          {right}
          <Keycap
            onPress={onClose}
            accessibilityLabel="关闭"
            className="w-11 h-11 items-center justify-center bg-surface-container-low"
            radius={0}>
            <Text className="text-[18px] font-icon text-on-surface">{Icon.close}</Text>
          </Keycap>
        </View>
      </View>
      <View className="flex-1">{children}</View>
      {footer ? (
        <View
          className="border-t border-outline-variant bg-surface-container"
          style={{ paddingBottom: Math.max(insets.bottom, 8) }}>
          {footer}
        </View>
      ) : null}
    </View>
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/45" style={themeVars(scheme)}>
        {avoidKeyboard ? (
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={{ flex: 1, justifyContent: 'flex-end' }}>
            {panel}
          </KeyboardAvoidingView>
        ) : (
          panel
        )}
      </View>
    </Modal>
  );
}

export function ScreenScroll({
  children,
  bottomInset,
}: {
  children: ReactNode;
  bottomInset: number;
}) {
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="px-4 pt-3"
      contentContainerStyle={{ paddingBottom: bottomInset }}
      showsVerticalScrollIndicator={false}>
      {children}
    </ScrollView>
  );
}

export { SpinnerIcon };
