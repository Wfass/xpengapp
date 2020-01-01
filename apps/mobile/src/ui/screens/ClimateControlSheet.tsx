import { useEffect, useState } from 'react';
import type * as React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import type { Vehicle, VehicleStatus } from '@xpeng/protocol/src/vehicles';
import { FeedbackBar, HardwareSwitch, Keycap, SheetShell, SpinnerIcon } from '../components';
import { Icon } from '../icons';
import { useCommandRunner } from '../command-runner';
import { usePalette } from '../../core/theme';

const DASH = '—';

export function ClimateControlSheet({
  visible,
  onClose,
  vehicle,
  status,
}: {
  visible: boolean;
  onClose: () => void;
  vehicle: Vehicle;
  status: VehicleStatus | null;
}): React.JSX.Element {
  const runner = useCommandRunner(vehicle);
  const [temp, setTemp] = useState<number | null>(null);
  const palette = usePalette();
  const h = status?.instant?.hvac;
  const hvacOn = h?.hvac_on === 1;
  const remoteTemp = h?.hvac_temp;
  const target = temp ?? remoteTemp ?? 22;
  const inner = h?.hvac_inner_temp === undefined ? DASH : String(h.hvac_inner_temp);
  const wind = h?.hvac_wind_speed === undefined ? DASH : String(h.hvac_wind_speed);
  const auto = h?.hvac_auto === undefined ? DASH : h.hvac_auto === 1 ? 'AUTO' : '手动';
  const tempPending = runner.stateOf('hvac.temp') === 'pending';

  // 弹窗重开或远端目标温度变化时清掉本地乐观值，避免卡在旧预设。
  useEffect(() => {
    setTemp(null);
  }, [visible, remoteTemp]);

  const stateOf = (id: string) => runner.stateOf(id);

  async function changeTemp(delta: number) {
    if (tempPending) return;
    const next = await runner.changeTemp(target, delta);
    // 下发失败时不保留乐观值：界面继续显示车端实际的目标温度。
    if (next !== null) setTemp(next);
  }

  function runPreset(id: 'hvac.quickCool' | 'hvac.quickWarm' | 'hvac.highTemp', nextTemp: number) {
    // 预设温度在指令下发成功后才写入；失败时保持车端回传的目标温度。
    void runner.runId(id)?.then((outcome) => {
      if (outcome === 'success' || outcome === 'unconfirmed') setTemp(nextTemp);
    });
  }

  const runnerFeedback = runner.feedback;
  const feedback = runnerFeedback
    ? { kind: runnerFeedback.kind, text: `指令反馈：${runnerFeedback.text}` }
    : {
        kind: 'idle' as const,
        text: `指令反馈：空调${hvacOn ? '运行中' : '已关闭'} · 目标 ${target}°C`,
      };

  return (
    <SheetShell
      visible={visible}
      onClose={onClose}
      title="空调与温控"
      height="86%"
      footer={<FeedbackBar kind={feedback.kind} text={feedback.text} />}>
      <ScrollView
        className="flex-1"
        contentContainerClassName="px-4 py-4 gap-4"
        showsVerticalScrollIndicator={false}>
        <View className="bg-inset border border-outline-variant rounded-lg px-3.5 py-3 flex-row items-center justify-between">
          <View className="flex-1">
            <Text className="text-[10px] font-label text-on-surface-variant">实时舱内遥测</Text>
            <Text className="text-[11px] font-label text-on-surface tabular-nums mt-0.5">
              {`车内实测 ${inner}°C · 风量 ${wind} 档 · ${auto}`}
            </Text>
          </View>
          <View className="flex-row items-center gap-2.5">
            <Text className="text-[10px] font-label text-on-surface">空调开关</Text>
            <HardwareSwitch
              value={hvacOn}
              onChange={() => void runner.runId(hvacOn ? 'hvac.off' : 'hvac.on')}
              accessibilityLabel="空调开关"
            />
          </View>
        </View>

        <View className="bg-surface-container border border-outline-variant rounded-lg p-4 items-center gap-4">
          <View className="w-full flex-row items-center justify-between px-2">
            <Pressable
              onPress={() => void changeTemp(-1)}
              disabled={tempPending}
              accessibilityLabel="降低温度"
              className="w-12 h-12 rounded-full bg-inverse-surface border border-ink items-center justify-center active:translate-y-[2px]">
              <Text className="text-[22px] font-icon text-inverse-on-surface">{Icon.remove}</Text>
            </Pressable>
            <View className="items-center">
              <Text className="text-[10px] font-label text-on-surface-variant">目标温度</Text>
              <Text
                className="text-on-surface font-headline font-bold tabular-nums tracking-tight"
                style={{ fontSize: 40, lineHeight: 44 }}>
                {`${target}°C`}
              </Text>
            </View>
            <Pressable
              onPress={() => void changeTemp(1)}
              disabled={tempPending}
              accessibilityLabel="升高温度"
              className="w-12 h-12 rounded-full bg-inverse-surface border border-ink items-center justify-center active:translate-y-[2px]">
              <Text className="text-[22px] font-icon text-inverse-on-surface">{Icon.add}</Text>
            </Pressable>
          </View>

          <View className="w-full gap-2 pt-1">
            <View className="w-full flex-row items-end justify-between h-6 px-1 border-b border-outline-variant pb-1.5">
              {Array.from({ length: 15 }).map((_, index) => {
                const value = 16 + index;
                const current = value === target;
                return (
                  <View
                    key={value}
                    style={{
                      width: current ? 4 : 1,
                      height: current ? 16 : value % 2 === 0 ? 10 : 6,
                      backgroundColor: current
                        ? palette.accent
                        : value % 2 === 0
                          ? palette['on-surface-variant']
                          : palette['outline-variant'],
                    }}
                  />
                );
              })}
            </View>
            <View className="w-full flex-row justify-between items-center">
              <Text className="text-[10px] font-label text-on-surface-variant">16°C</Text>
              <Text className="text-[10px] font-label text-on-surface-variant">
                手动调温 16°C–30°C · 步进 1°C
              </Text>
              <Text className="text-[10px] font-label text-on-surface-variant">30°C</Text>
            </View>
          </View>
        </View>

        <View className="gap-2">
          <Text className="text-[10px] font-label text-on-surface-variant">
            一键情景（预设直达 · 含 32°C 强效档）
          </Text>
          <View className="flex-row gap-2.5">
            <PresetKeycap
              label="极速降温"
              temp="18°C"
              pending={stateOf('hvac.quickCool') === 'pending'}
              onPress={() => runPreset('hvac.quickCool', 18)}
            />
            <PresetKeycap
              label="极速升温"
              temp="32°C"
              pending={stateOf('hvac.quickWarm') === 'pending'}
              onPress={() => runPreset('hvac.quickWarm', 32)}
            />
            <PresetKeycap
              label="高温抑菌"
              temp="32°C"
              pending={stateOf('hvac.highTemp') === 'pending'}
              onPress={() => runPreset('hvac.highTemp', 32)}
            />
          </View>
        </View>
      </ScrollView>
    </SheetShell>
  );
}

function PresetKeycap({
  label,
  temp,
  pending,
  onPress,
}: {
  label: string;
  temp: string;
  pending: boolean;
  onPress: () => void;
}) {
  return (
    <Keycap
      onPress={onPress}
      disabled={pending}
      accessibilityLabel={label}
      className="flex-1 items-center justify-center gap-1 py-3 px-2 rounded-lg bg-surface-container-low"
      radius={8}>
      {pending ? (
        <SpinnerIcon size={16} className="text-on-surface" />
      ) : (
        <Text className="text-[15px] font-headline text-on-surface">{label}</Text>
      )}
      <Text className="text-[10px] font-label text-on-surface-variant tabular-nums">{temp}</Text>
    </Keycap>
  );
}
