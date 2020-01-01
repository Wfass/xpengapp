import type * as React from 'react';
import { useEffect, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import type { Vehicle, VehicleStatus } from '@xpeng/protocol/src/vehicles';
import type { CommandDef } from '@xpeng/protocol/src/commands';
import { BLE_KEY_UNSUPPORTED_TEXT, supportsBleKey } from '@xpeng/protocol/src/vehicle-model';
import type { CustomCommandId } from '../../core/quick-commands';
import { usePalette, useScheme } from '../../core/theme';
import { FeedbackBar, Keycap, ScreenScroll, SpinnerIcon } from '../components';
import { Icon, type IconName } from '../icons';
import { TEMP_PARK_COMMAND, useBleConnected, useCommandRunner, type CommandOutcome } from '../command-runner';
import { fiveDoorText, windowPercent } from '../vehicle-summary';
import { quickCommandId } from '../quick-dispatch';
import { quickCommandsForVehicle, vehicleCapabilities } from '../../core/vehicle-capabilities';

const CAR_LINE_DARK = require('../../assets/car/p7-line-dark.png');
const CAR_LINE_LIGHT = require('../../assets/car/p7-line-light.png');
const CAR_HALO = require('../../assets/car/car-halo-dark.png');
const DASH = '—';

/** 老 P7 的「钥匙启动」：走蓝牙解锁并带登录标识，不回退云端。 */
const KEY_START: CommandDef = { id: 'key.start', label: '钥匙启动', group: 'door', serviceType: 0, msgContent: {} };

const QUICK_META: Record<CustomCommandId, { label: string; icon: IconName }> = {
  doorLock: { label: '中控锁', icon: 'lock' },
  acOn: { label: '空调', icon: 'ac_unit' },
  flash: { label: '闪灯', icon: 'flashlight_on' },
  windowClose: { label: '关闭车窗', icon: 'window' },
  windowVent: { label: '车窗通风', icon: 'air' },
  shadeOpen: { label: '打开遮阳帘', icon: 'wb_sunny' },
  shadeClose: { label: '关闭遮阳帘', icon: 'blinds_closed' },
  quickCool: { label: '极速降温', icon: 'severe_cold' },
  quickWarm: { label: '极速升温', icon: 'local_fire_department' },
  highTempSterilize: { label: '高温抑菌', icon: 'sanitizer' },
  sentinelOn: { label: '哨兵模式', icon: 'shield' },
  horn: { label: '鸣笛', icon: 'volume_up' },
  tailgateOpen: { label: '电动尾门', icon: 'luggage' },
  tempPark: { label: '开启临停', icon: 'local_parking' },
};

export function ControlScreen(props: {
  vehicle: Vehicle;
  status: VehicleStatus | null;
  bottomInset: number;
  quickCommands: readonly CustomCommandId[];
  onCustomize: () => void;
  onUnsupported: (label: string) => void;
  onRemoteView: () => void;
  onSummon: () => void;
  onConnectCharger: () => void;
  onOpenClimate: () => void;
  onOpenBodySecurity: (section: 'doors' | 'security') => void;
  isOwner: boolean;
}): React.JSX.Element {
  const {
    vehicle,
    status,
    bottomInset,
    quickCommands,
    onCustomize,
    onUnsupported,
    onRemoteView,
    onSummon,
    onConnectCharger,
    onOpenClimate,
    onOpenBodySecurity,
    isOwner,
  } = props;

  const palette = usePalette();
  const scheme = useScheme();
  const bleConnected = useBleConnected();
  const runner = useCommandRunner(vehicle);
  const [temp, setTemp] = useState<number | null>(null);

  const i = status?.instant;
  const d = i?.door;
  const w = i?.window;
  const h = i?.hvac;
  const c = i?.charge;
  const solar = i?.solarRoof;
  const ext = i?.ext;
  const lockSt = d?.driver_door_lock_st;
  // 三态必须分开：`driver_door_lock_st === 1` 已锁止、`=== 0` 已解锁、`== null` 未同步。
  // 把「未同步」并进「已解锁」会让没读过状态的页面直接亮红灯，并进「已锁止」则会
  // 把高风险态藏起来。
  const locked = lockSt === 1;
  const unlocked = lockSt === 0;
  const tailgateOpen = (d?.trunk_ajar_st ?? 0) > 0;
  const caps = vehicleCapabilities(vehicle, status);
  const bleKey = caps.bleKey;
  // 车型用不了的键位换成可用的，界面上不出现点了没反应的按钮。
  const shownQuickCommands = quickCommandsForVehicle(quickCommands, caps);
  // 主图是 P7 线稿：同一张图出了深线和浅线两版，跟随明暗主题切换。
  const carImage = scheme === 'dark' ? CAR_LINE_LIGHT : CAR_LINE_DARK;
  const summonBlocked = !bleKey || !bleConnected;

  const remoteTemp = h?.hvac_temp;
  // 远端目标温度变化（含弹窗重开后的新快照）时清掉本地乐观值，避免卡在旧预设。
  useEffect(() => {
    setTemp(null);
  }, [remoteTemp]);

  const soc = c?.battery_soc;
  const socText = soc === undefined ? DASH : String(soc);
  const range =
    status?.instant?.odometer?.avalible_driving_distance === undefined
      ? DASH
      : String(Math.round(status.instant.odometer.avalible_driving_distance));
  const chargeMin = c?.time_to_complete_charge_min;
  const charging = chargeMin !== undefined && chargeMin > 0;
  const chargeText = charging ? `充电中 · 约 ${chargeMin} 分钟充满` : '未充电';
  const filledTicks = soc === undefined ? 0 : Math.round((Math.max(0, Math.min(100, soc)) / 100) * 40);

  const lockText = locked ? '已锁止' : unlocked ? '已解锁' : DASH;
  const tailgateText =
    d?.trunk_ajar_st === undefined ? DASH : tailgateOpen ? '已开启' : '已关闭';
  const shadePercent =
    w?.sky_sun_shade_position === undefined ? DASH : String(w.sky_sun_shade_position);
  const solarText =
    solar?.solarWorkStatus === undefined
      ? DASH
      : solar.solarWorkStatus === 1
        ? '太阳能采光'
        : '太阳能待机';
  const sentinelOn = ext?.soldier_camera_status === 1;
  const sentinelText =
    ext?.soldier_camera_status === undefined ? DASH : sentinelOn ? '哨兵已开启' : '哨兵未开启';

  const targetTemp = temp ?? remoteTemp;
  const targetText = targetTemp === undefined ? DASH : String(targetTemp);
  const innerText = h?.hvac_inner_temp === undefined ? DASH : String(h.hvac_inner_temp);
  const tempPending = runner.stateOf('hvac.temp') === 'pending';

  function stateFor(id: CustomCommandId): CommandOutcome {
    const commandId = quickCommandId(id, {
      locked,
      tailgateOpen,
      sentinelOn,
      hvacOn: h?.hvac_on === 1,
    });
    return commandId ? runner.stateOf(commandId) : 'idle';
  }

  function runQuick(id: CustomCommandId) {
    if (id === 'tailgateOpen') {
      if (!bleKey) {
        onUnsupported(`电动尾门（${BLE_KEY_UNSUPPORTED_TEXT}）`);
        return;
      }
      if (!bleConnected) {
        onUnsupported('电动尾门（需蓝牙连接）');
        return;
      }
      void runner.runId(tailgateOpen ? 'trunk.close' : 'trunk.open');
      return;
    }
    if (id === 'tempPark') {
      void runner.run(TEMP_PARK_COMMAND);
      return;
    }
    const commandId = quickCommandId(id, {
      locked,
      tailgateOpen,
      sentinelOn,
      hvacOn: h?.hvac_on === 1,
    });
    if (commandId) void runner.runId(commandId);
  }

  async function changeTemp(delta: number) {
    if (tempPending) return;
    const next = await runner.changeTemp(targetTemp ?? 22, delta);
    // 下发失败时不保留乐观值：界面继续显示车端实际的目标温度。
    if (next !== null) setTemp(next);
  }

  const openRemoteView = () => {
    if (isOwner) onRemoteView();
    else onUnsupported('远程查看（仅车主可用）');
  };

  const activeFor = (id: CustomCommandId): boolean => {
    if (id === 'doorLock') return locked;
    if (id === 'tailgateOpen') return tailgateOpen;
    if (id === 'acOn') return h?.hvac_on === 1;
    if (id === 'sentinelOn') return sentinelOn;
    return false;
  };

  const disabledFor = (id: CustomCommandId): boolean => {
    if (id === 'tailgateOpen') return !bleKey || !bleConnected;
    return false;
  };

  const iconFor = (id: CustomCommandId): IconName => {
    // 未知态显示锁止图标：`lock_open` 会被读成「车是开着的」，那是我们在没有状态时
    // 最不该给的暗示。
    if (id === 'doorLock') return unlocked ? 'lock_open' : 'lock';
    return QUICK_META[id].icon;
  };

  return (
    <ScreenScroll bottomInset={bottomInset}>
      {/* 车图展台 */}
      <View className="w-full">
        <View className="w-full" style={{ height: 168 }}>
          {scheme === 'dark' ? (
            <Image source={CAR_HALO} className="absolute inset-0 w-full h-full" resizeMode="contain" />
          ) : null}
          <Image source={carImage} className="w-full h-full" resizeMode="contain" />
        </View>
        <View
          className="w-full h-px"
          style={{ backgroundColor: scheme === 'dark' ? '#6B6860' : palette.ink }}
        />
      </View>

      {/* 续航与 40 格刻度 */}
      <View className="pt-2.5 pb-1">
        <View className="flex-row items-end justify-between">
          <View className="flex-row items-baseline gap-1">
            <Text
              className="text-on-surface font-headline font-bold tabular-nums"
              style={{ fontSize: 76, lineHeight: 70, letterSpacing: -3 }}>
              {range}
            </Text>
            <Text className="text-[11px] font-label text-on-surface-variant pb-2">km</Text>
          </View>
          <View className="items-end pb-2">
            <Text className="text-[12px] font-body text-on-surface-variant leading-snug">
              {/* 已解锁是高风险提示态，用 error 文字色单独强调，其余仍是次要文字色。 */}
              <Text style={unlocked ? { color: palette.error } : undefined}>{lockText}</Text>
              {` · ${fiveDoorText(status)} · 尾门${tailgateText}`}
            </Text>
            <Text className="text-[12px] font-body text-on-surface-variant leading-snug">
              {`窗 ${windowPercent(status)}%${caps.shade ? ` · 帘 ${shadePercent}%` : ''}${
                caps.solarRoof ? ` · ${solarText}` : ''
              }`}
            </Text>
          </View>
        </View>
        <View className="mt-2.5 flex-row justify-between items-center h-3">
          {Array.from({ length: 40 }).map((_, index) => (
            <View
              key={index}
              className="w-[2px] h-3"
              style={{ backgroundColor: index < filledTicks ? palette['on-surface'] : palette['outline-variant'] }}
            />
          ))}
        </View>
        <View className="mt-1.5 flex-row items-center justify-between">
          <Text
            className="text-[10px] font-label tracking-wider"
            style={{ color: charging ? palette.secondary : palette['on-surface-variant'] }}>
            {`SOC ${socText}% · ${chargeText}`}
          </Text>
          <Text className="text-[10px] font-label text-on-surface-variant tabular-nums">
            {`${socText} / 100`}
          </Text>
        </View>
      </View>

      {/* 快捷控制 */}
      <View className="mt-4">
        <View className="flex-row items-center justify-between mb-1.5">
          <Text className="text-[10px] font-label text-on-surface-variant">快捷控制</Text>
          <Pressable
            onPress={onCustomize}
            accessibilityRole="button"
            className="min-h-[44px] min-w-[44px] items-end justify-center active:translate-y-[1px]">
            <Text className="text-[10px] font-label text-on-surface-variant">自定义</Text>
          </Pressable>
        </View>
        <View className="flex-row gap-2">
          {shownQuickCommands.slice(0, 4).map((id) => {
            const pending = stateFor(id) === 'pending';
            const active = activeFor(id);
            const disabled = disabledFor(id);
            // 中控锁不是「选中态」而是风险指示器：已解锁用 error 红警示，已锁止与未同步
            // 都回到常态铝面板底。其余快捷键保持原有的「已开启 = primary」语义。
            const risk = id === 'doorLock' && unlocked;
            const highlight = !risk && id !== 'doorLock' && active;
            const background = risk
              ? palette.error
              : highlight
                ? palette.primary
                : palette.surface;
            const foreground = risk
              ? palette['on-error']
              : highlight
                ? palette['on-primary']
                : palette['on-surface'];
            return (
              <Keycap
                key={id}
                onPress={() => runQuick(id)}
                disabled={pending || disabled}
                accessibilityLabel={QUICK_META[id].label}
                className="flex-1 items-center justify-center gap-1.5 py-2.5 px-1 rounded-lg"
                radius={8}
                style={{
                  backgroundColor: background,
                  opacity: disabled ? 0.45 : 1,
                }}>
                {/* 已锁止的安全常态用一颗 6dp 绿点指示，与桌面组件的键帽角标同一套语义；
                    未同步态不画点，避免把「不知道」装成「已锁好」。 */}
                {id === 'doorLock' && locked ? (
                  <View
                    pointerEvents="none"
                    className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: palette.secondary }}
                  />
                ) : null}
                {pending ? (
                  <SpinnerIcon size={20} color={foreground} />
                ) : (
                  <Text className="text-[20px] font-icon" style={{ color: foreground }}>
                    {Icon[iconFor(id)]}
                  </Text>
                )}
                <Text
                  className="text-[12px] font-body font-medium"
                  style={{ color: foreground }}
                  numberOfLines={1}>
                  {pending ? '执行中…' : QUICK_META[id].label}
                </Text>
              </Keycap>
            );
          })}
        </View>
      </View>

      {/* 空调与温控凹槽：外层普通 View，左右两区平级，避免嵌套 Pressable 手势穿透 */}
      <View className="mt-4 flex-row items-center justify-between bg-inset border border-outline-variant rounded-lg pl-3.5 pr-2.5 py-2.5">
        <Pressable
          onPress={onOpenClimate}
          accessibilityRole="button"
          accessibilityLabel="打开空调与温控"
          className="flex-1 min-h-[44px] justify-center active:translate-y-[1px]">
          <View className="flex-row items-center gap-0.5">
            <Text className="text-[14px] font-body font-medium text-on-surface">空调与温控</Text>
            <Text className="text-[16px] font-icon text-on-surface-variant">{Icon.chevron_right}</Text>
          </View>
          <Text className="text-[10px] font-label text-on-surface-variant mt-0.5">
            {`车内 ${innerText}°C`}
          </Text>
        </Pressable>
        <View className="flex-row items-center gap-2.5">
          <Pressable
            onPress={() => void changeTemp(-1)}
            disabled={tempPending}
            hitSlop={{ top: 5, bottom: 5, left: 5, right: 5 }}
            accessibilityLabel="降低温度"
            className="w-[34px] h-[34px] rounded-full bg-inverse-surface items-center justify-center active:translate-y-[1px]">
            <Text className="text-[18px] font-icon text-inverse-on-surface">{Icon.remove}</Text>
          </Pressable>
          <View className="items-center min-w-[46px]">
            <Text className="text-[13px] font-label font-bold text-on-surface tabular-nums">
              {`${targetText}°C`}
            </Text>
            <View className="flex-row items-end gap-[2px] mt-1 h-2">
              {[0, 1, 2, 3, 4].map((tick) => (
                <View
                  key={tick}
                  style={{
                    width: tick === 2 ? 1.5 : 1,
                    height: tick === 2 ? 8 : 6,
                    backgroundColor: tick === 2 ? palette.accent : palette['outline-variant'],
                  }}
                />
              ))}
            </View>
          </View>
          <Pressable
            onPress={() => void changeTemp(1)}
            disabled={tempPending}
            hitSlop={{ top: 5, bottom: 5, left: 5, right: 5 }}
            accessibilityLabel="升高温度"
            className="w-[34px] h-[34px] rounded-full bg-inverse-surface items-center justify-center active:translate-y-[1px]">
            <Text className="text-[18px] font-icon text-inverse-on-surface">{Icon.add}</Text>
          </Pressable>
        </View>
      </View>

      {/* 三栏专享入口 + 两行收纳入口 */}
      <View className="mt-4 border-t border-b border-outline-variant">
        <View className="flex-row border-b border-outline-variant">
          <FeatureCell icon="videocam" label="远程查看" onPress={openRemoteView} rightBorder />
          {caps.p7 ? (
            <FeatureCell
              icon="key"
              label="钥匙启动·蓝牙"
              inactive={!bleConnected}
              onPress={() =>
                bleConnected ? void runner.run(KEY_START) : onUnsupported('钥匙启动（蓝牙未连接）')
              }
              rightBorder
            />
          ) : bleKey ? (
            <FeatureCell
              icon="swap_vert"
              label="直线召唤·蓝牙"
              inactive={summonBlocked}
              onPress={() => (summonBlocked ? onUnsupported('直线召唤（蓝牙未连接）') : onSummon())}
              rightBorder
            />
          ) : null}
          <FeatureCell icon="ev_station" label="连接充电桩·蓝牙" onPress={onConnectCharger} />
        </View>
        <Pressable
          onPress={() => onOpenBodySecurity('doors')}
          className="flex-row items-center justify-between px-1 py-2.5 border-b border-outline-variant min-h-[44px] active:bg-surface-container">
          <Text className="text-[14px] font-body text-on-surface">
            {caps.shade ? '车门与窗帘' : '车门与车窗'}
          </Text>
          <View className="flex-row items-center gap-1">
            <Text
              className="text-[12px] font-body text-on-surface-variant flex-shrink ml-3"
              numberOfLines={1}
              ellipsizeMode="tail">
              {`${fiveDoorText(status)} · 窗 ${windowPercent(status)}%${
                caps.shade ? ` · 帘 ${shadePercent}%` : ''
              }`}
            </Text>
            <Text className="text-[16px] font-icon text-on-surface-variant">{Icon.chevron_right}</Text>
          </View>
        </Pressable>
        <Pressable
          onPress={() => onOpenBodySecurity('security')}
          className="flex-row items-center justify-between px-1 py-2.5 min-h-[44px] active:bg-surface-container">
          <Text className="text-[14px] font-body text-on-surface">寻车与哨兵</Text>
          <View className="flex-row items-center gap-1">
            <Text
              className="text-[12px] font-body text-on-surface-variant flex-shrink ml-3"
              numberOfLines={1}
              ellipsizeMode="tail">
              {sentinelText}
            </Text>
            <Text className="text-[16px] font-icon text-on-surface-variant">{Icon.chevron_right}</Text>
          </View>
        </Pressable>
      </View>

      {runner.feedback ? (
        <View className="mt-2">
          <FeedbackBar kind={runner.feedback.kind} text={`指令反馈：${runner.feedback.text}`} />
        </View>
      ) : null}
    </ScreenScroll>
  );
}

function FeatureCell({
  icon,
  label,
  inactive,
  onPress,
  rightBorder,
}: {
  icon: IconName;
  label: string;
  inactive?: boolean;
  onPress: () => void;
  rightBorder?: boolean;
}) {
  const palette = usePalette();
  const textColor = inactive ? palette['on-surface-variant'] : palette['on-surface'];
  return (
    <Pressable
      onPress={onPress}
      className="flex-1 items-center justify-center gap-1 py-2.5 min-h-[44px]"
      style={{
        borderRightWidth: rightBorder ? 1 : 0,
        borderRightColor: palette['outline-variant'],
        borderWidth: inactive ? 1 : 0,
        borderStyle: inactive ? 'dashed' : undefined,
        borderColor: inactive ? palette['tertiary-fixed-dim'] : undefined,
        backgroundColor: inactive ? palette['surface-variant'] : undefined,
      }}>
      <Text className="text-[18px] font-icon" style={{ color: textColor }}>
        {Icon[icon]}
      </Text>
      <Text className="text-[12px] font-body" style={{ color: textColor }} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}
