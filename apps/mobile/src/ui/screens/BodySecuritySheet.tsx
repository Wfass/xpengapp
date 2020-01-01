import { useEffect, useRef, useState } from 'react';
import type * as React from 'react';
import { Pressable, ScrollView, Text, View, type ScrollViewInstance } from 'react-native';
import type { Vehicle, VehicleStatus } from '@xpeng/protocol/src/vehicles';
import { vehicleCapabilities } from '../../core/vehicle-capabilities';
import { FeedbackBar, Keycap, SheetShell, SpinnerIcon } from '../components';
import { Icon, type IconName } from '../icons';
import { TEMP_PARK_COMMAND, useBleConnected, useCommandRunner } from '../command-runner';
import { fiveDoorText, windowPercent } from '../vehicle-summary';
import { usePalette } from '../../core/theme';

const DASH = '—';

export function BodySecuritySheet({
  visible,
  onClose,
  vehicle,
  status,
  initialSection = 'doors',
}: {
  visible: boolean;
  onClose: () => void;
  vehicle: Vehicle;
  status: VehicleStatus | null;
  initialSection?: 'doors' | 'security';
}): React.JSX.Element {
  const runner = useCommandRunner(vehicle);
  const bleConnected = useBleConnected();
  const palette = usePalette();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [securityY, setSecurityY] = useState(0);

  const d = status?.instant?.door;
  const w = status?.instant?.window;
  const ext = status?.instant?.ext;
  const solar = status?.instant?.solarRoof;
  const lockSt = d?.driver_door_lock_st;
  // 三态分开：1 已锁止 / 0 已解锁 / null 未同步。未同步绝不能当「已解锁」亮红灯。
  const locked = lockSt === 1;
  const unlocked = lockSt === 0;
  const tailgateOpen = (d?.trunk_ajar_st ?? 0) > 0;
  const sentinelOn = ext?.soldier_camera_status === 1;
  const lockText = locked ? '已锁止' : unlocked ? '已解锁' : DASH;
  // 门锁状态点：已解锁用 error（高风险）、已锁止用 secondary（安全常态）、未知用 outline。
  const lockDot = unlocked ? palette.error : locked ? palette.secondary : palette.outline;
  const tailgateText =
    d?.trunk_ajar_st === undefined ? DASH : tailgateOpen ? '已开' : '已关';
  const sentinelText =
    ext?.soldier_camera_status === undefined ? DASH : sentinelOn ? '哨兵已开启' : '哨兵未开启';
  const caps = vehicleCapabilities(vehicle, status);
  const bleKey = caps.bleKey;
  const shade = w?.sky_sun_shade_position === undefined ? DASH : String(w.sky_sun_shade_position);
  const solarText =
    solar?.solarWorkStatus === undefined
      ? DASH
      : solar.solarWorkStatus === 1
        ? '太阳能采光'
        : '太阳能待机';

  useEffect(() => {
    if (!visible) return;
    if (initialSection === 'security') {
      const timer = setTimeout(() => {
        scrollRef.current?.scrollTo({ y: Math.max(0, securityY - 8), animated: false });
      }, 60);
      return () => clearTimeout(timer);
    }
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    return undefined;
  }, [visible, initialSection, securityY]);

  const stateOf = (id: string) => runner.stateOf(id);

  const feedback = runner.feedback
    ? { kind: runner.feedback.kind, text: `指令反馈：${runner.feedback.text}` }
    : {
        kind: 'idle' as const,
        text: `指令反馈：${locked ? '车辆已锁止' : unlocked ? '车辆已解锁' : '车辆锁状态未知'}`,
      };

  return (
    <SheetShell
      visible={visible}
      onClose={onClose}
      title="车身控制与安全"
      titleAccent
      height="90%"
      footer={<FeedbackBar kind={feedback.kind} text={feedback.text} />}>
      <ScrollView
        ref={scrollRef}
        className="flex-1"
        contentContainerClassName="px-4 pb-4"
        showsVerticalScrollIndicator={false}>
        {/* 01 门锁与车门 */}
        <View className="py-3.5 border-b border-outline-variant">
          <View className="flex-row items-center justify-between mb-2.5">
            <View className="flex-row items-center gap-1.5">
              <Text className="text-[11px] font-label text-on-surface-variant">01</Text>
              <Text className="text-[15px] font-body font-semibold text-on-surface">门锁与车门</Text>
            </View>
            <View className="flex-row items-center gap-1.5">
              <View
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: lockDot }}
              />
              <Text className="text-[10px] font-label text-on-surface-variant">
                {`${lockText} · ${fiveDoorText(status)} · 尾门${tailgateText}`}
              </Text>
            </View>
          </View>
          <View className="flex-row gap-2">
            <DoorKeycap
              icon={unlocked ? 'lock_open' : 'lock'}
              title="中控锁"
              note={
                locked ? '已锁止 · 点按解锁' : unlocked ? '已解锁 · 点按锁止' : '状态未同步 · 点按锁止'
              }
              risk={unlocked}
              pending={stateOf(locked ? 'door.unlock' : 'door.lock') === 'pending'}
              onPress={() => void runner.runId(locked ? 'door.unlock' : 'door.lock')}
            />
            {bleKey ? (
              !bleConnected ? (
                <View className="flex-1 min-h-[72px] bg-surface-dim border border-dashed border-tertiary-fixed-dim rounded px-2 py-2.5 justify-between opacity-70">
                  <Text className="text-[20px] font-icon text-on-surface-variant">{Icon.luggage}</Text>
                  <View>
                    <Text className="text-[14px] font-body font-medium text-on-surface-variant leading-tight">
                      电动尾门
                    </Text>
                    <Text className="text-[10px] font-label text-on-surface-variant mt-0.5">
                      需蓝牙连接
                    </Text>
                  </View>
                </View>
              ) : (
                <DoorKeycap
                  icon="luggage"
                  title="电动尾门"
                  note={tailgateOpen ? '已开启 · 点按关闭' : '已关闭 · 点按开启'}
                  pending={stateOf(tailgateOpen ? 'trunk.close' : 'trunk.open') === 'pending'}
                  onPress={() => void runner.runId(tailgateOpen ? 'trunk.close' : 'trunk.open')}
                />
              )
            ) : null}
            <DoorKeycap
              icon="local_parking"
              title="开启临停"
              note="临时停靠"
              pending={stateOf(TEMP_PARK_COMMAND.id) === 'pending'}
              onPress={() => void runner.run(TEMP_PARK_COMMAND)}
            />
          </View>
        </View>

        {/* 02 车窗与天幕 */}
        <View className="py-3.5 border-b border-outline-variant">
          <View className="flex-row items-center justify-between mb-2.5">
            <View className="flex-row items-center gap-1.5">
              <Text className="text-[11px] font-label text-on-surface-variant">02</Text>
              <Text className="text-[15px] font-body font-semibold text-on-surface">
                {caps.shade || caps.solarRoof ? '车窗与天幕' : '车窗'}
              </Text>
            </View>
            <Text className="text-[10px] font-label text-on-surface-variant">
              {`四窗 ${windowPercent(status)}%${caps.shade ? ` · 遮阳帘 ${shade}%` : ''}${
                caps.solarRoof ? ` · ${solarText}` : ''
              }`}
            </Text>
          </View>
          <View className="flex-row flex-wrap gap-2">
            <WindowKeycap
              icon="air"
              label="车窗通风"
              pending={stateOf('window.down') === 'pending'}
              onPress={() => void runner.runId('window.down')}
            />
            <WindowKeycap
              icon="window"
              label="关闭车窗"
              pending={stateOf('window.up') === 'pending'}
              onPress={() => void runner.runId('window.up')}
            />
            {caps.shade ? (
              <>
                <WindowKeycap
                  icon="wb_sunny"
                  label="打开遮阳帘"
                  pending={stateOf('shade.open') === 'pending'}
                  onPress={() => void runner.runId('shade.open')}
                />
                <WindowKeycap
                  icon="blinds_closed"
                  label="关闭遮阳帘"
                  pending={stateOf('shade.close') === 'pending'}
                  onPress={() => void runner.runId('shade.close')}
                />
              </>
            ) : null}
          </View>
        </View>

        {/* 03 寻车与哨兵 */}
        <View
          className="py-3.5"
          onLayout={(event) => setSecurityY(event.nativeEvent.layout.y)}>
          <View className="flex-row items-center justify-between mb-2.5">
            <View className="flex-row items-center gap-1.5">
              <Text className="text-[11px] font-label text-on-surface-variant">03</Text>
              <Text className="text-[15px] font-body font-semibold text-on-surface">寻车与哨兵</Text>
            </View>
            <View className="flex-row items-center gap-1.5">
              <View
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: sentinelOn ? palette['secondary-fixed'] : palette.outline }}
              />
              <Text className="text-[10px] font-label text-on-surface-variant">
                {sentinelText}
              </Text>
            </View>
          </View>
          <View className="flex-row gap-2">
            <SecurityKeycap
              icon="highlight"
              label="闪灯"
              pending={stateOf('light.flash') === 'pending'}
              onPress={() => void runner.runId('light.flash')}
            />
            <SecurityKeycap
              icon="volume_up"
              label="鸣笛"
              pending={stateOf('light.horn') === 'pending'}
              onPress={() => void runner.runId('light.horn')}
            />
            <SecurityKeycap
              icon="shield"
              label={sentinelOn ? '关闭哨兵模式' : '开启哨兵模式'}
              pending={stateOf(sentinelOn ? 'sentinel.off' : 'sentinel.on') === 'pending'}
              onPress={() => void runner.runId(sentinelOn ? 'sentinel.off' : 'sentinel.on')}
            />
          </View>
        </View>

        {bleKey && !bleConnected ? (
          <View className="bg-inset border border-outline-variant rounded px-3 py-2.5 flex-row items-start gap-2">
            <Text className="text-[16px] font-icon text-on-surface-variant">{Icon.bluetooth_disabled}</Text>
            <Text className="flex-1 text-[12px] font-body text-on-surface-variant">
              蓝牙未连接时，电动尾门与直线召唤暂不可用
            </Text>
          </View>
        ) : null}
      </ScrollView>
    </SheetShell>
  );
}

function DoorKeycap({
  icon,
  title,
  note,
  risk,
  pending,
  onPress,
}: {
  icon: IconName;
  title: string;
  note: string;
  /** 已解锁是高风险警示态：error 底 + on-error 字；已锁止与未同步都用常态铝面板底。 */
  risk?: boolean;
  pending: boolean;
  onPress: () => void;
}) {
  const palette = usePalette();
  const background = risk ? palette.error : palette['surface-container-low'];
  const foreground = risk ? palette['on-error'] : palette['on-surface'];
  return (
    <Keycap
      onPress={onPress}
      disabled={pending}
      accessibilityLabel={title}
      className="flex-1 min-h-[72px] rounded px-2 py-2.5 justify-between items-start"
      style={{ backgroundColor: background }}>
      {pending ? (
        <SpinnerIcon size={20} color={foreground} />
      ) : (
        <Text className="text-[20px] font-icon" style={{ color: foreground }}>
          {Icon[icon]}
        </Text>
      )}
      <View>
        <Text
          className="text-[14px] font-body font-semibold leading-tight"
          style={{ color: foreground }}>
          {title}
        </Text>
        <Text
          className="text-[10px] font-label mt-0.5"
          style={{
            color: risk ? palette['on-error'] : palette['on-surface-variant'],
            opacity: risk ? 0.9 : 1,
          }}
          numberOfLines={1}>
          {note}
        </Text>
      </View>
    </Keycap>
  );
}

function WindowKeycap({
  icon,
  label,
  pending,
  onPress,
}: {
  icon: IconName;
  label: string;
  pending: boolean;
  onPress: () => void;
}) {
  return (
    <Keycap
      onPress={onPress}
      disabled={pending}
      accessibilityLabel={label}
      className="basis-[48%] flex-grow h-[54px] rounded bg-surface-container-low px-3 flex-row items-center gap-2.5">
      {pending ? (
        <SpinnerIcon size={18} className="text-on-surface" />
      ) : (
        <Text className="text-[20px] font-icon text-on-surface">{Icon[icon]}</Text>
      )}
      <Text className="text-[14px] font-body font-medium text-on-surface" numberOfLines={1}>
        {label}
      </Text>
    </Keycap>
  );
}

function SecurityKeycap({
  icon,
  label,
  pending,
  onPress,
}: {
  icon: IconName;
  label: string;
  pending: boolean;
  onPress: () => void;
}) {
  return (
    <Keycap
      onPress={onPress}
      disabled={pending}
      accessibilityLabel={label}
      className="flex-1 min-h-[64px] rounded bg-surface-container-low px-2 py-2.5 items-center justify-center gap-1.5">
      {pending ? (
        <SpinnerIcon size={18} className="text-on-surface" />
      ) : (
        <Text className="text-[20px] font-icon text-on-surface">{Icon[icon]}</Text>
      )}
      <Text className="text-[14px] font-body font-medium text-on-surface text-center" numberOfLines={1}>
        {label}
      </Text>
    </Keycap>
  );
}
