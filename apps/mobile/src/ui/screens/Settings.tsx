import type * as React from 'react';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { UserProfile, Vehicle } from '@xpeng/protocol/src/vehicles';
import { supportsBleKey, vehicleModelLabel } from '@xpeng/protocol/src/vehicle-model';
import type { LinkState } from '../../core/car';
import type { SessionState } from '../../core/session';
import type { ThemeMode } from '../../core/theme';
import type { UpdateState } from '../../core/update';
import { HairlineRow, HardwareSwitch, Keycap, ScreenScroll, SectionLabel, SpinnerIcon } from '../components';
import { usePalette } from '../../core/theme';

const THEME_OPTIONS: Array<{ key: ThemeMode; label: string }> = [
  { key: 'system', label: '跟随系统' },
  { key: 'light', label: '浅色' },
  { key: 'dark', label: '深色' },
];

export function SettingsScreen(props: {
  bottomInset: number;
  session: Extract<SessionState, { kind: 'active' }>['session'];
  vehicle: Vehicle;
  profile: UserProfile | null;
  linkState: LinkState;
  latencyMs: number | null;
  mqttExpireAt: number | null;
  theme: ThemeMode;
  onThemeChange: (m: ThemeMode) => void;
  onReconnect: () => void;
  onLogout: () => void;
  versionName: string;
  versionCode?: number;
  update: UpdateState;
  onCheckUpdate: () => void;
  onDownload: () => void;
  proximityEnabled: boolean;
  onProximityChange: (enabled: boolean) => void;
  thresholds: { nearRssi: number; calibrated: boolean };
  onRecalibrate: () => void;
  verboseLog: boolean;
  onVerboseLogChange: (enabled: boolean) => void;
  bluetoothReady: boolean;
  onUnsupported: (label: string) => void;
  suppressionSummary: string;
  onEditSuppression: () => void;
}): React.JSX.Element {
  const {
    bottomInset,
    session,
    vehicle,
    profile,
    linkState,
    latencyMs,
    mqttExpireAt,
    theme,
    onThemeChange,
    onReconnect,
    onLogout,
    versionName,
    versionCode,
    update,
    onCheckUpdate,
    onDownload,
    proximityEnabled,
    onProximityChange,
    thresholds,
    onRecalibrate,
    verboseLog,
    onVerboseLogChange,
    bluetoothReady,
    onUnsupported,
    suppressionSummary,
    onEditSuppression,
  } = props;
  const palette = usePalette();

  const linkText =
    linkState === 'online'
      ? '已连接'
      : linkState === 'connecting'
        ? '连接中'
        : linkState === 'offline'
          ? '未连接'
          : '—';
  const online = linkState === 'online';
  // 靠近自动解闭锁依赖蓝牙钥匙，车型没有适配协议时整节不显示。
  const bleKey = supportsBleKey(vehicle);

  return (
    <ScreenScroll bottomInset={bottomInset}>
      <Section title="01 // 账户信息">
        <Card>
          <HairlineRow label="昵称" value={profile?.nickName || '—'} />
          <HairlineRow label="手机号" value={profile?.mobile ? maskMobile(profile.mobile) : '—'} />
          <HairlineRow label="令牌剩余时间" value={formatSpan(session.expiresAt - Date.now())} />
          <View className="flex-row items-center justify-between px-3 py-2.5 bg-surface-dim">
            <Text className="text-[10px] font-label text-on-surface-variant">AUTH SESSION</Text>
            <Keycap
              onPress={onLogout}
              accessibilityLabel="退出登录"
              className="min-h-[44px] px-3.5 rounded bg-surface-container-low items-center justify-center">
              <Text className="text-[11px] font-label text-on-surface">退出登录</Text>
            </Keycap>
          </View>
        </Card>
      </Section>

      <Section title="02 // 车辆档案">
        <Card>
          <HairlineRow label="车型名" value={vehicleModelLabel(vehicle) || '—'} />
          <HairlineRow label="车牌" value={vehicle.plateNo || '—'} />
          <HairlineRow label="车型代码" value={vehicle.vehicleTypeCode || '—'} />
          <HairlineRow label="VIN" value={maskVin(vehicle.vin)} />
          <HairlineRow
            label="车辆总里程"
            value={
              vehicle.totalMileage === undefined
                ? '—'
                : `${vehicle.totalMileage.toLocaleString()} km`
            }
            last
          />
        </Card>
      </Section>

      {bleKey ? (
      <Section title="03 // 靠近自动解闭锁">
        <Card>
          <View className="flex-row items-center justify-between px-3 py-2.5 border-b border-outline-variant min-h-[44px]">
            <Text className="text-[14px] font-body text-on-surface">靠近自动解闭锁</Text>
            <HardwareSwitch
              value={proximityEnabled}
              onChange={onProximityChange}
              accessibilityLabel="靠近自动解闭锁"
            />
          </View>
          <View className="flex-row items-center justify-between px-3 py-2.5 border-b border-outline-variant min-h-[44px]">
            <View>
              <Text className="text-[14px] font-body text-on-surface-variant">触发阈值</Text>
              <Text className="text-[11px] font-label text-on-surface mt-0.5 tabular-nums">
                {`${thresholds.nearRssi} dBm`}
              </Text>
            </View>
            <Pressable
              onPress={() => (bluetoothReady ? onRecalibrate() : onUnsupported('蓝牙未连接'))}
              className="min-h-[44px] flex-row items-center gap-0.5 pl-2 active:translate-y-[1px]">
              <Text className="text-[11px] font-label text-on-surface">重新标定</Text>
              <Text className="text-[11px] font-label text-on-surface">&gt;</Text>
            </Pressable>
          </View>
          <View className="flex-row items-center justify-between px-3 py-2.5 border-b border-outline-variant min-h-[44px]">
            <View className="flex-1 pr-3">
              <Text className="text-[14px] font-body text-on-surface-variant">例外规则</Text>
              <Text className="text-[11px] font-label text-on-surface mt-0.5">
                {suppressionSummary}
              </Text>
            </View>
            <Pressable
              onPress={onEditSuppression}
              className="min-h-[44px] flex-row items-center gap-0.5 pl-2 active:translate-y-[1px]">
              <Text className="text-[11px] font-label text-on-surface">设置例外</Text>
              <Text className="text-[11px] font-label text-on-surface">&gt;</Text>
            </Pressable>
          </View>
          <View className="flex-row items-center justify-between px-3 py-2.5 min-h-[44px]">
            <Text className="text-[14px] font-body text-on-surface">详细日志</Text>
            <HardwareSwitch
              value={verboseLog}
              onChange={onVerboseLogChange}
              accessibilityLabel="详细日志"
            />
          </View>
        </Card>
      </Section>
      ) : null}

      <Section title="04 // 通讯与遥测连接">
        <Card>
          <View className="flex-row items-center justify-between px-3 py-2.5 border-b border-outline-variant">
            <Text className="text-[14px] font-body text-on-surface-variant">云端状态</Text>
            <View className="flex-row items-center gap-1.5">
              <View
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: online ? palette['secondary-fixed'] : palette.error }}
              />
              <Text className="text-[11px] font-label text-on-surface">{linkText}</Text>
            </View>
          </View>
          <HairlineRow
            label="往返延迟"
            value={latencyMs === null ? '— ms' : `${latencyMs} ms`}
          />
          <HairlineRow
            label="MQTT 凭据剩余"
            value={mqttExpireAt === null ? '—' : formatSpan(Math.max(0, mqttExpireAt - Date.now()))}
          />
          <View className="flex-row items-center justify-between px-3 py-2.5 bg-surface-dim">
            <Text className="text-[10px] font-label text-on-surface-variant">TELEMETRY LINK</Text>
            <Keycap
              onPress={onReconnect}
              accessibilityLabel="重新连接"
              className="min-h-[44px] px-3.5 rounded bg-surface-container-low items-center justify-center">
              <Text className="text-[11px] font-label text-on-surface">重新连接</Text>
            </Keycap>
          </View>
        </Card>
      </Section>

      <Section title="05 // 外观与主题">
        <View className="bg-surface-dim border border-ink p-1 flex-row gap-1">
          {THEME_OPTIONS.map((option) => {
            const selected = theme === option.key;
            return (
              <Pressable
                key={option.key}
                onPress={() => onThemeChange(option.key)}
                className="flex-1 min-h-[44px] items-center justify-center border active:translate-y-[1px]"
                style={{
                  backgroundColor: selected ? palette.ink : palette['surface-container-low'],
                  borderColor: selected ? palette.ink : palette['outline-variant'],
                }}>
                <Text
                  className="text-[11px] font-label"
                  style={{ color: selected ? palette['inverse-on-surface'] : palette['on-surface'] }}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Section>

      <Section title="06 // 关于客户端">
        <Card>
          <HairlineRow
            label="当前版本"
            value={
              versionName === '—'
                ? '—'
                : `v${versionName}${versionCode ? ` (Build ${versionCode})` : ''}`
            }
          />
          <View className="flex-row items-center justify-between gap-3 px-3 py-2.5">
            <View className="flex-1">
              <Text className="text-[12px] font-body text-on-surface-variant">
                {updateStatusText(update)}
              </Text>
              {update.kind === 'downloading' ? (
                <View className="mt-2 h-1.5 bg-surface-dim border border-outline-variant overflow-hidden">
                  <View
                    className="h-full bg-accent"
                    style={{
                      width:
                        update.total > 0
                          ? `${Math.min(100, Math.round((update.done / update.total) * 100))}%`
                          : '30%',
                    }}
                  />
                </View>
              ) : null}
            </View>
            <UpdateButton
              update={update}
              onCheck={onCheckUpdate}
              onDownload={onDownload}
            />
          </View>
        </Card>
      </Section>
    </ScreenScroll>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="mb-5">
      <SectionLabel>{title}</SectionLabel>
      {children}
    </View>
  );
}

function Card({ children }: { children: ReactNode }) {
  return (
    <View className="bg-surface-container-high border border-outline-variant">{children}</View>
  );
}

function updateStatusText(update: UpdateState): string {
  switch (update.kind) {
    case 'idle':
      return '点击检查是否有可用更新';
    case 'checking':
      return '正在向服务器查询版本信息…';
    case 'current':
      return `当前已是最新版本 v${update.version}`;
    case 'available':
      return `发现新版本 v${update.release.version}`;
    case 'downloading':
      return update.total > 0
        ? `下载中 ${Math.min(100, Math.round((update.done / update.total) * 100))}%`
        : `下载中 ${formatBytes(update.done)}`;
    case 'installing':
      return '正在唤起系统安装器…';
    case 'failed':
      return update.message;
  }
}

function UpdateButton({
  update,
  onCheck,
  onDownload,
}: {
  update: UpdateState;
  onCheck: () => void;
  onDownload: () => void;
}) {
  if (update.kind === 'checking' || update.kind === 'downloading' || update.kind === 'installing') {
    return (
      <Keycap disabled className="min-h-[44px] px-3.5 rounded bg-surface-container-low items-center justify-center">
        <SpinnerIcon size={12} className="text-on-surface" />
      </Keycap>
    );
  }
  if (update.kind === 'available') {
    return (
      <Keycap
        onPress={onDownload}
        accessibilityLabel="下载并安装"
        className="min-h-[44px] px-3.5 rounded bg-primary items-center justify-center">
        <Text className="text-[11px] font-label text-on-primary">下载并安装</Text>
      </Keycap>
    );
  }
  return (
    <Keycap
      onPress={onCheck}
      accessibilityLabel={update.kind === 'failed' ? '重试' : '检查更新'}
      className="min-h-[44px] px-3.5 rounded bg-surface-container-low items-center justify-center">
      <Text className="text-[11px] font-label text-on-surface">
        {update.kind === 'failed' ? '重试' : '检查更新'}
      </Text>
    </Keycap>
  );
}

function maskVin(vin: string): string {
  if (!vin) return '—';
  return vin.length > 6 ? `${vin.slice(0, -6)}******` : vin;
}

function maskMobile(mobile: string): string {
  if (!mobile || mobile.length < 11) return mobile || '—';
  return `${mobile.slice(0, 3)}******${mobile.slice(-2)}`;
}

function formatSpan(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${mins} 分`;
  if (mins > 0) return `${mins} 分`;
  return '不足 1 分';
}

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
