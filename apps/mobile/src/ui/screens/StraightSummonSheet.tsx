import { useEffect, useState } from 'react';
import type * as React from 'react';
import { Text, View } from 'react-native';
import { Keycap, SheetShell } from '../components';
import { Icon } from '../icons';
import { usePalette } from '../../core/theme';
import {
  enterSummon,
  exitSummon,
  haltSummon,
  startSummon,
  type SummonDirection,
  type SummonResult,
} from '../../core/summon';

export function StraightSummonSheet(props: {
  visible: boolean;
  onClose: () => void;
  bluetoothConnected: boolean;
}): React.JSX.Element {
  const { visible, onClose, bluetoothConnected } = props;
  const palette = usePalette();
  const [pressDir, setPressDir] = useState<SummonDirection | null>(null);
  const [summonText, setSummonText] = useState('未激活');
  const [note, setNote] = useState<string | null>(null);
  const [noteIsError, setNoteIsError] = useState(false);
  const [armed, setArmed] = useState(false);

  function show(result: SummonResult, done: string) {
    setSummonText(result.activated ? done : '未激活');
    setNoteIsError(!result.ok);
    setNote(result.ok ? null : result.error ?? null);
  }

  useEffect(() => {
    if (!visible) return;
    setArmed(false);
    setSummonText('激活中');
    setNote(null);
    setNoteIsError(false);
    let open = true;
    enterSummon((message) => {
      setArmed(false);
      // 方向键失败或心跳中断后不能再显示「正在向前移动」。
      setPressDir(null);
      setSummonText('未激活');
      setNoteIsError(true);
      setNote(message);
    }).then((result) => {
      // 激活帧在途时面板已被关闭：enterSummon 内部已补发退出帧，这里不再把界面置为已就绪。
      if (!open) return;
      setArmed(result.activated);
      show(result, '待命');
    });
    return () => {
      open = false;
      // 无论以哪种方式关闭（返回键、点遮罩、父组件改 visible），都退出召唤态：
      // 否则激活完成后心跳会被启动，却再没有人去停它。
      void exitSummon().catch(() => {});
    };
  }, [visible]);

  function press(direction: SummonDirection) {
    if (!bluetoothConnected) {
      setNoteIsError(true);
      setNote('蓝牙未连接，无法发送召唤指令');
      return;
    }
    if (!armed) {
      setNoteIsError(false);
      setNote('尚未进入召唤态，方向键暂不生效');
      return;
    }
    setPressDir(direction);
    startSummon(direction).then((result) => {
      // 方向帧失败：会话已停，标题不能再停在「正在移动」。
      if (!result.ok) setPressDir(null);
      show(result, '召唤中');
    });
  }

  function release() {
    if (pressDir === null) return;
    setPressDir(null);
    haltSummon().then((result) => show(result, '待命'));
  }

  function exit() {
    setPressDir(null);
    setArmed(false);
    void exitSummon().finally(onClose);
  }

  const movingForward = pressDir === 'forward';
  const movingBackward = pressDir === 'backward';
  const title = movingForward
    ? '正在向前移动 · 保持按住'
    : movingBackward
      ? '正在向后移动 · 保持按住'
      : armed
        ? '已就绪 · 请按住方向键移动'
        : '未进入召唤态';
  const sub = movingForward || movingBackward
    ? '蓝牙直连控制中 · 松开手指立即驻车'
    : '松手即刻制动停止 · 请确保车辆前后视野安全';

  return (
    <SheetShell
      visible={visible}
      onClose={exit}
      title="直线召唤"
      height="88%"
      right={
        <View className="flex-row items-center gap-1.5 px-2 py-1 bg-surface-dim border border-outline-variant rounded">
          <View
            className="w-1.5 h-1.5 rounded-full"
            style={{ backgroundColor: bluetoothConnected ? palette['secondary-fixed'] : palette.outline }}
          />
          <Text className="text-[10px] font-label text-on-surface tracking-wider">
            {bluetoothConnected ? '蓝牙通道已就绪' : '蓝牙未连接'}
          </Text>
        </View>
      }
      footer={
        <View className="px-4 py-3">
          <Keycap
            onPress={exit}
            accessibilityLabel="退出召唤"
            className="w-full h-12 rounded bg-surface-container-low items-center justify-center">
            <Text className="text-[13px] font-label font-semibold text-on-surface">退出召唤</Text>
          </Keycap>
        </View>
      }>
      <View className="flex-1 px-4 py-4 gap-4">
        <View className="bg-inset border border-outline-variant rounded-lg p-4 items-center">
          <SummonCar forwardActive={movingForward} backwardActive={movingBackward} />
          <View className="items-center mt-1">
            <Text className="text-[18px] font-headline font-bold text-on-surface text-center">
              {title}
            </Text>
            <Text className="text-[12px] font-body text-on-surface-variant text-center mt-0.5">
              {sub}
            </Text>
          </View>
        </View>

        <View className="gap-3">
          <HoldKeycap
            direction="forward"
            glyph={Icon.arrow_upward}
            title="按住向前"
            note="长按前进 · 松开即停"
            pressed={movingForward}
            onPressIn={() => press('forward')}
            onPressOut={release}
          />
          <HoldKeycap
            direction="backward"
            glyph={Icon.arrow_downward}
            title="按住向后"
            note="长按后退 · 松开即停"
            pressed={movingBackward}
            onPressIn={() => press('backward')}
            onPressOut={release}
          />
        </View>

        {note ? (
          <View
            className="rounded px-4 py-3 border border-outline-variant"
            style={{ backgroundColor: noteIsError ? palette['error-container'] : palette.inset }}>
            <Text
              className="text-[12px] font-body"
              style={{ color: noteIsError ? palette['on-error-container'] : palette['on-surface-variant'] }}>
              {note}
            </Text>
          </View>
        ) : null}

        <View className="flex-row justify-between border-t border-outline-variant pt-2">
          <Text className="text-[10px] font-label text-on-surface-variant">召唤状态</Text>
          <Text className="text-[10px] font-label text-on-surface">{summonText}</Text>
        </View>
      </View>
    </SheetShell>
  );
}

function HoldKeycap({
  glyph,
  title,
  note,
  pressed,
  onPressIn,
  onPressOut,
}: {
  direction: SummonDirection;
  glyph: string;
  title: string;
  note: string;
  pressed: boolean;
  onPressIn: () => void;
  onPressOut: () => void;
}) {
  const palette = usePalette();
  return (
    <Keycap
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      accessibilityLabel={title}
      className="relative w-full min-h-[80px] rounded-lg bg-surface-container-low px-5 py-3 flex-row items-center justify-between overflow-hidden"
      radius={8}>
      {pressed ? <View className="absolute top-0 left-0 right-0 h-[3px] bg-accent" /> : null}
      <View className="flex-row items-center gap-4 pt-0.5">
        <View className="w-11 h-11 bg-surface-dim border border-outline-variant rounded items-center justify-center">
          <Text
            className="text-[24px] font-icon"
            style={{ color: pressed ? palette.accent : palette['on-surface'] }}>
            {glyph}
          </Text>
        </View>
        <View>
          <Text className="text-[18px] font-headline font-bold text-on-surface">{title}</Text>
          <Text className="text-[10px] font-label text-on-surface-variant mt-0.5">{note}</Text>
        </View>
      </View>
      <Text
        className="text-[10px] font-label font-semibold tracking-widest border px-2 py-0.5"
        style={{
          color: pressed ? palette.accent : palette['on-surface-variant'],
          borderColor: pressed ? palette.accent : palette['outline-variant'],
        }}>
        HOLD
      </Text>
    </Keycap>
  );
}

function SummonCar({
  forwardActive,
  backwardActive,
}: {
  forwardActive: boolean;
  backwardActive: boolean;
}) {
  const palette = usePalette();
  return (
    <View style={{ width: 140, height: 156 }}>
      {/* 向前虚线 */}
      <View
        className="absolute"
        style={{
          left: 69.5,
          top: 16,
          width: 1,
          height: 24,
          borderLeftWidth: 1,
          borderStyle: 'dashed',
          borderColor: forwardActive ? palette.accent : palette.ink,
        }}
      />
      <View
        className="absolute"
        style={{
          left: 64,
          top: 6,
          width: 0,
          height: 0,
          borderLeftWidth: 6,
          borderRightWidth: 6,
          borderBottomWidth: 10,
          borderLeftColor: 'transparent',
          borderRightColor: 'transparent',
          borderBottomColor: forwardActive ? palette.accent : palette.ink,
        }}
      />
      {/* 车身 */}
      <View
        className="absolute bg-surface-container border border-ink"
        style={{ left: 50, top: 40, width: 40, height: 76, borderRadius: 14 }}
      />
      <View
        className="absolute bg-inset border border-ink"
        style={{ left: 54, top: 48, width: 32, height: 16, borderRadius: 4 }}
      />
      <View
        className="absolute bg-surface border border-ink"
        style={{ left: 55, top: 67, width: 30, height: 22 }}
      />
      <View
        className="absolute bg-inset border border-ink"
        style={{ left: 54, top: 92, width: 32, height: 16, borderRadius: 4 }}
      />
      <View
        className="absolute bg-inset border border-ink"
        style={{ left: 44, top: 55, width: 7, height: 5 }}
      />
      <View
        className="absolute bg-inset border border-ink"
        style={{ left: 89, top: 55, width: 7, height: 5 }}
      />
      {/* 向后虚线 */}
      <View
        className="absolute"
        style={{
          left: 69.5,
          top: 116,
          width: 1,
          height: 24,
          borderLeftWidth: 1,
          borderStyle: 'dashed',
          borderColor: backwardActive ? palette.accent : palette.ink,
        }}
      />
      <View
        className="absolute"
        style={{
          left: 64,
          top: 140,
          width: 0,
          height: 0,
          borderLeftWidth: 6,
          borderRightWidth: 6,
          borderTopWidth: 10,
          borderLeftColor: 'transparent',
          borderRightColor: 'transparent',
          borderTopColor: backwardActive ? palette.accent : palette.ink,
        }}
      />
    </View>
  );
}
