import { useEffect, useState } from 'react';
import type * as React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Keycap, SheetShell } from '../components';
import { Icon } from '../icons';
import {
  canSaveQuickCommands,
  normalizeQuickCommands,
  type CustomCommandId,
} from '../../core/quick-commands';
import { usePalette } from '../../core/theme';

export type { CustomCommandId } from '../../core/quick-commands';

export const CUSTOM_COMMAND_OPTIONS: ReadonlyArray<{
  id: CustomCommandId;
  label: string;
  short: string;
  icon: keyof typeof Icon;
}> = [
  { id: 'doorLock', label: '中控锁', short: '中控锁', icon: 'lock' },
  { id: 'acOn', label: '空调开关', short: '空调', icon: 'ac_unit' },
  { id: 'tailgateOpen', label: '电动尾门 · 蓝牙', short: '电动尾门', icon: 'bluetooth' },
  { id: 'flash', label: '闪灯', short: '闪灯', icon: 'flashlight_on' },
  { id: 'tempPark', label: '开启临停', short: '开启临停', icon: 'local_parking' },
  { id: 'windowVent', label: '车窗通风', short: '车窗通风', icon: 'air' },
  { id: 'windowClose', label: '关闭车窗', short: '关闭车窗', icon: 'window' },
  { id: 'shadeOpen', label: '打开遮阳帘', short: '开遮阳帘', icon: 'wb_sunny' },
  { id: 'shadeClose', label: '关闭遮阳帘', short: '关遮阳帘', icon: 'blinds_closed' },
  { id: 'horn', label: '鸣笛', short: '鸣笛', icon: 'campaign' },
  { id: 'quickCool', label: '极速降温 18°C', short: '极速降温', icon: 'severe_cold' },
  { id: 'quickWarm', label: '极速升温 32°C', short: '极速升温', icon: 'local_fire_department' },
  { id: 'highTempSterilize', label: '高温抑菌 32°C', short: '高温抑菌', icon: 'sanitizer' },
  { id: 'sentinelOn', label: '哨兵模式', short: '哨兵模式', icon: 'visibility' },
];

const MAX_COMMANDS = 4;

export function CustomCommandSheet(props: {
  visible: boolean;
  selected: readonly CustomCommandId[];
  /** 当前车型用不了的指令：不出现在候选清单里。 */
  unavailable?: readonly CustomCommandId[];
  onCancel: () => void;
  onSave: (ids: CustomCommandId[]) => void;
}): React.JSX.Element {
  const { visible, selected, unavailable = [], onCancel, onSave } = props;
  const options = CUSTOM_COMMAND_OPTIONS.filter((item) => !unavailable.includes(item.id));
  const palette = usePalette();
  const [draft, setDraft] = useState<CustomCommandId[]>([...selected]);
  const [hint, setHint] = useState<string | null>(null);
  const canSave = canSaveQuickCommands(draft);

  useEffect(() => {
    if (visible) {
      setDraft([...selected]);
      setHint(null);
    }
  }, [visible, selected]);

  const toggle = (id: CustomCommandId) => {
    setHint(null);
    setDraft((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (prev.length >= MAX_COMMANDS) {
        setHint('最多选择 4 项，请先取消一项');
        return prev;
      }
      return [...prev, id];
    });
  };

  return (
    <SheetShell
      visible={visible}
      onClose={onCancel}
      title="自定义快捷指令"
      height="88%"
      right={
        <Text className="text-[12px] font-label font-bold text-primary-fixed-dim tabular-nums">
          {`已选 ${draft.length} / 4`}
        </Text>
      }
      footer={
        <View className="flex-row items-center gap-3 px-4 py-3">
          <Keycap
            onPress={onCancel}
            accessibilityLabel="取消"
            className="flex-1 h-11 rounded bg-surface-container-low items-center justify-center">
            <Text className="text-[13px] font-label text-on-surface">取消</Text>
          </Keycap>
          <Keycap
            onPress={canSave ? () => onSave(normalizeQuickCommands(draft)) : undefined}
            disabled={!canSave}
            accessibilityLabel="保存配置"
            className="flex-[1.4] h-11 rounded bg-primary items-center justify-center">
            <Text className="text-[13px] font-label text-on-primary">保存配置</Text>
          </Keycap>
        </View>
      }>
      <View className="px-4 py-3 bg-surface-dim border-b border-outline-variant">
        <View className="flex-row items-center justify-between mb-2">
          <Text className="text-[10px] font-label text-on-surface-variant">当前键位顺序（01–04）</Text>
          <Text className="text-[10px] font-label text-on-surface-variant">MAX 4 SLOTS</Text>
        </View>
        <View className="flex-row gap-2">
          {Array.from({ length: 4 }).map((_, index) => {
            const id = draft[index];
            const option = CUSTOM_COMMAND_OPTIONS.find((item) => item.id === id);
            const filled = option !== undefined;
            return (
              <View
                key={index}
                className="flex-1 h-[52px] p-1.5 justify-between border"
                style={{
                  backgroundColor: filled ? palette['surface-container-low'] : palette['surface-container'],
                  borderColor: filled ? palette.primary : palette['outline-variant'],
                }}>
                <Text
                  className="text-[10px] font-label tabular-nums font-bold"
                  style={{ color: filled ? palette['primary-fixed-dim'] : palette['on-surface-variant'] }}>
                  {`0${index + 1}`}
                </Text>
                <Text
                  className="text-[11px] font-body font-medium"
                  style={{ color: filled ? palette['on-surface'] : palette['on-surface-variant'] }}
                  numberOfLines={1}>
                  {option?.short ?? '—'}
                </Text>
              </View>
            );
          })}
        </View>
        <Text className="text-[10px] font-label text-on-surface-variant mt-2">
          同步应用于首页快捷控制与桌面组件
        </Text>
      </View>

      <View className="px-4 py-3">
        <View className="flex-row items-center justify-between mb-1">
          <Text className="text-[10px] font-label text-on-surface-variant">可用车辆指令（14）</Text>
          <Text className="text-[10px] font-label text-on-surface-variant">
            {draft.length >= MAX_COMMANDS ? '已选满 4 项 · 取消某项后可替换' : `已选 ${draft.length} 项`}
          </Text>
        </View>
        {hint ? (
          <Text className="text-[10px] font-label text-accent mb-2">{hint}</Text>
        ) : null}
        {!canSave ? (
          <Text className="text-[10px] font-label text-accent mb-2">请选满 4 项快捷指令</Text>
        ) : null}
      </View>

      <ScrollView
        className="flex-1"
        contentContainerClassName="px-4 pb-4 flex-row flex-wrap gap-2"
        showsVerticalScrollIndicator={false}>
        {options.map((option) => {
          const selectedOption = draft.includes(option.id);
          return (
            <Pressable
              key={option.id}
              onPress={() => toggle(option.id)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selectedOption }}
              className="basis-[47.5%] flex-grow min-h-[44px] px-2.5 py-2.5 flex-row items-center justify-between gap-2 border active:translate-y-[1px]"
              style={{
                backgroundColor: palette['surface-container-low'],
                borderColor: selectedOption ? palette.primary : palette['outline-variant'],
              }}>
              <View className="flex-row items-center gap-1.5 flex-shrink">
                <Text
                  className="text-[16px] font-icon"
                  style={{ color: selectedOption ? palette['on-surface'] : palette['on-surface-variant'] }}>
                  {Icon[option.icon]}
                </Text>
                <Text
                  className="text-[12px] font-body"
                  style={{ color: palette['on-surface'] }}
                  numberOfLines={1}
                  ellipsizeMode="tail">
                  {option.label}
                </Text>
              </View>
              <View
                className="w-4 h-4 items-center justify-center border"
                style={{
                  backgroundColor: selectedOption ? palette.accent : palette['surface-dim'],
                  borderColor: selectedOption ? palette.primary : palette['outline-variant'],
                }}>
                {selectedOption ? (
                  <Text className="text-[12px] font-icon text-on-primary">{Icon.check}</Text>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </SheetShell>
  );
}
