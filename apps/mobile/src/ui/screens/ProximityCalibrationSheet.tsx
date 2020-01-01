import { useEffect, useRef, useState } from 'react';
import type * as React from 'react';
import { Pressable, ScrollView, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import {
  parseManualThresholds,
  type ProximityCalibration,
} from '@xpeng/protocol/src/proximity-calibration';
import {
  parseSuppression,
  type ProximitySuppression,
  type SuppressionPlace,
} from '@xpeng/protocol/src/proximity-suppression';
import { bleLink } from '../../core/ble';
import { Keycap, SheetShell, SpinnerIcon } from '../components';
import { Icon } from '../icons';
import { usePalette } from '../../core/theme';

const SAMPLING_SECONDS = 15;

type Phase =
  | { kind: 'intro' }
  | { kind: 'sampling'; secondsLeft: number }
  | { kind: 'done'; calibration: ProximityCalibration }
  | { kind: 'manual'; nearText: string; error: string | null }
  | { kind: 'failed'; reason: string; count: number };

export interface ProximityConfigProps {
  visible: boolean;
  focus?: 'calibration' | 'suppression';
  current: { nearRssi: number };
  rules: ProximitySuppression;
  onCancel: () => void;
  onSave: (calibration: ProximityCalibration | null, rules: ProximitySuppression) => void;
}

export function ProximityCalibrationSheet(props: ProximityConfigProps): React.JSX.Element {
  const { visible, focus = 'calibration', current, rules, onCancel, onSave } = props;
  const [phase, setPhase] = useState<Phase>({ kind: 'intro' });
  const [draft, setDraft] = useState<ProximitySuppression>(rules);
  const [ssidInput, setSsidInput] = useState('');
  const [busy, setBusy] = useState<'ssid' | 'locate' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const cancelled = useRef(false);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const ticker = useRef<ReturnType<typeof setInterval> | null>(null);
  const [exceptionsY, setExceptionsY] = useState(0);
  const palette = usePalette();

  useEffect(() => {
    if (!visible) return;
    cancelled.current = false;
    setPhase({ kind: 'intro' });
    setDraft(rules);
    setSsidInput('');
    setMessage(null);
    setBusy(null);
    return () => {
      cancelled.current = true;
      if (ticker.current) {
        clearInterval(ticker.current);
        ticker.current = null;
      }
    };
  }, [visible]);

  useEffect(() => {
    if (!visible || focus !== 'suppression') return;
    const timer = setTimeout(() => {
      scrollRef.current?.scrollTo({ y: Math.max(0, exceptionsY - 8), animated: false });
    }, 80);
    return () => clearTimeout(timer);
  }, [visible, focus, exceptionsY]);

  const close = () => {
    cancelled.current = true;
    onCancel();
  };

  const start = async () => {
    setMessage(null);
    setPhase({ kind: 'sampling', secondsLeft: SAMPLING_SECONDS });
    const startedAt = Date.now();
    ticker.current = setInterval(() => {
      if (cancelled.current) return;
      const left = Math.max(0, SAMPLING_SECONDS - Math.floor((Date.now() - startedAt) / 1000));
      setPhase((prev) => (prev.kind === 'sampling' ? { kind: 'sampling', secondsLeft: left } : prev));
    }, 500);
    let result: Awaited<ReturnType<typeof bleLink.startCalibration>> | null = null;
    let failure: string | null = null;
    try {
      result = await bleLink.startCalibration(SAMPLING_SECONDS * 1000);
    } catch (error) {
      // 采样期间断链、账号切换、恢复判距失败等都会抛到这里。不接住的话阶段永远停在
      // 「采样中」，按钮一直禁用并转圈，只能关掉面板重开。
      failure = `采样中断：${error instanceof Error ? error.message : String(error)}`;
    } finally {
      if (ticker.current) {
        clearInterval(ticker.current);
        ticker.current = null;
      }
    }
    if (cancelled.current) return;
    if (failure || !result) {
      setPhase({ kind: 'failed', reason: failure ?? '采样未完成，请重试。', count: 0 });
      return;
    }
    if (result.ok && result.calibration) {
      setPhase({ kind: 'done', calibration: result.calibration });
    } else {
      const reason = result.reason === 'too-few-samples'
        ? `只采到 ${result.count} 次有效信号，不足以定值。请把手机拿稳、离车再近一些重试。`
        : '没扫到车辆蓝牙。请确认蓝牙已开、车在附近，然后重试。';
      setPhase({ kind: 'failed', reason, count: result.count });
    }
  };

  const ensureLocationPermission = async (): Promise<{ granted: boolean; locationEnabled: boolean } | null> => {
    const permission = await bleLink.requestLocationPermission();
    if (!permission.granted) {
      setMessage('缺少定位权限，无法记录。请在弹出的系统对话框里选择「使用精确位置」。');
      return null;
    }
    if (permission.precise === false) {
      setMessage('只有「大致位置」权限时读不到 WiFi 名、坐标也不够准。请到系统设置里把定位权限改为「精确」。');
      return null;
    }
    if (!permission.locationEnabled) {
      setMessage('系统定位开关是关的，请先打开定位。');
      return null;
    }
    return permission;
  };

  const addSsid = (raw: string) => {
    const name = raw.trim();
    if (name === '') return;
    setDraft((currentRules) => {
      const exists = currentRules.wifiSsids.some((s) => s.trim().toLowerCase() === name.toLowerCase());
      return exists ? currentRules : { ...currentRules, wifiSsids: [...currentRules.wifiSsids, name] };
    });
  };

  const addCurrentSsid = async () => {
    setBusy('ssid');
    setMessage(null);
    try {
      const permission = await ensureLocationPermission();
      if (!permission) return;
      const ssid = await bleLink.currentWifiSsid();
      if (!ssid) {
        setMessage('读不到当前 WiFi 的名字。请确认已连上目标网络、系统定位开关已打开。');
        return;
      }
      addSsid(ssid);
      setMessage(`已加入「${ssid}」。`);
    } catch (error) {
      setMessage(`读取当前 WiFi 失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(null);
    }
  };

  const addCurrentPlace = async () => {
    setBusy('locate');
    setMessage(null);
    try {
      const permission = await ensureLocationPermission();
      if (!permission) return;
      const fix = await bleLink.currentLocation(30_000, 8_000);
      if (!fix) {
        setMessage('这次没取到坐标，请到室外或靠窗的地方再试。');
        return;
      }
      const place: SuppressionPlace = {
        id: `p${Date.now()}`,
        name: '',
        lat: fix.lat,
        lon: fix.lon,
        radiusM: 100,
      };
      setDraft((currentRules) => ({ ...currentRules, places: [...currentRules.places, place] }));
      setMessage('已记录当前坐标，给它起个名字，并确认半径。');
    } catch (error) {
      setMessage(`取坐标失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(null);
    }
  };

  const removeSsid = (name: string) => {
    setDraft((currentRules) => ({
      ...currentRules,
      wifiSsids: currentRules.wifiSsids.filter((s) => s !== name),
    }));
  };

  const removePlace = (id: string) => {
    setDraft((currentRules) => ({
      ...currentRules,
      places: currentRules.places.filter((p) => p.id !== id),
    }));
  };

  const updatePlace = (id: string, patch: Partial<SuppressionPlace>) => {
    setDraft((currentRules) => ({
      ...currentRules,
      places: currentRules.places.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  };

  const sampling = phase.kind === 'sampling';
  const elapsed = phase.kind === 'sampling' ? SAMPLING_SECONDS - phase.secondsLeft : 0;
  const filled = phase.kind === 'done' ? 15 : elapsed;
  const reading = phase.kind === 'done' ? phase.calibration.nearRssi : current.nearRssi;
  const progressText =
    phase.kind === 'sampling'
      ? `已采 ${elapsed}/15 秒 · 剩余 ${phase.secondsLeft} s`
      : phase.kind === 'done'
        ? `已采 15/15 秒 · 完成`
        : phase.kind === 'manual'
          ? '手动阈值模式 · 输入 1~120'
          : phase.kind === 'failed'
            ? `采样失败 · 有效 ${phase.count} 次`
            : `待采样 · 当前 ${current.nearRssi} dBm`;
  const phaseLabel =
    phase.kind === 'sampling'
      ? 'SAMPLING'
      : phase.kind === 'done'
        ? 'DONE'
        : phase.kind === 'manual'
          ? 'MANUAL'
          : phase.kind === 'failed'
            ? 'FAILED'
            : 'READY';

  return (
    <SheetShell
      visible={visible}
      onClose={close}
      title="靠近解闭锁配置"
      height="92%"
      avoidKeyboard
      right={
        <View className="flex-row items-center gap-1.5">
          <View className="w-2 h-2 rounded-full bg-secondary-fixed" />
          <Text className="text-[10px] font-label text-on-surface-variant">AUTO UNLOCK</Text>
        </View>
      }
      footer={
        <View className="flex-row items-center gap-3 px-4 py-3">
          <Keycap
            onPress={close}
            accessibilityLabel="取消"
            className="flex-1 h-11 rounded bg-surface-container-low items-center justify-center">
            <Text className="text-[13px] font-label text-on-surface">取消</Text>
          </Keycap>
          <Keycap
            onPress={() => {
              const calibration = phase.kind === 'done' ? phase.calibration : null;
              onSave(calibration, parseSuppression(JSON.stringify(draft)));
            }}
            accessibilityLabel="保存规则"
            className="flex-1 h-11 rounded bg-ink items-center justify-center">
            <Text className="text-[13px] font-label text-inverse-on-surface">保存规则</Text>
          </Keycap>
        </View>
      }>
      <ScrollView
        ref={scrollRef}
        className="flex-1"
        contentContainerClassName="px-4 py-3 gap-4"
        showsVerticalScrollIndicator={false}>
        <View className="border-b border-outline-variant pb-3 gap-2.5">
          <View className="flex-row items-center justify-between">
            <Text className="text-[13px] font-label text-on-surface">01 标定解锁距离</Text>
            <Text className="text-[10px] font-label text-on-surface-variant tabular-nums">
              {`RSSI · ${current.nearRssi} dBm`}
            </Text>
          </View>

          <View className="bg-surface-dim border border-outline-variant rounded-lg p-3 gap-2">
            <View className="flex-row items-baseline justify-center gap-1">
              <Text className="text-[28px] font-headline font-bold text-on-surface tabular-nums">
                {String(reading)}
              </Text>
              <Text className="text-[13px] font-label text-on-surface-variant">dBm</Text>
            </View>
            <View className="flex-row gap-1 w-full">
              {Array.from({ length: 15 }).map((_, index) => (
                <View
                  key={index}
                  className="flex-1 h-3 rounded-sm border"
                  style={{
                    backgroundColor:
                      index < filled ? palette.accent : palette['surface-container-highest'],
                    borderColor: index < filled ? palette.primary : palette['outline-variant'],
                  }}
                />
              ))}
            </View>
            <View className="flex-row items-center justify-between">
              <Text className="text-[10px] font-label text-on-surface tabular-nums">
                {progressText}
              </Text>
              <Text
                className="text-[10px] font-label font-bold"
                style={{ color: phase.kind === 'failed' ? palette.error : palette['primary-fixed-dim'] }}>
                {phaseLabel}
              </Text>
            </View>
            <Text className="text-[11px] font-body text-on-surface-variant text-center pt-1.5 border-t border-outline-variant">
              请持手机站于期望解锁位置保持不动 · 闭锁阈值自动减 15 dB
            </Text>
          </View>

          <Keycap
            onPress={() => void start()}
            disabled={sampling}
            accessibilityLabel="开始 15 秒采样"
            className="w-full h-11 rounded bg-primary items-center justify-center flex-row gap-2">
            {sampling ? (
              <SpinnerIcon size={16} className="text-on-primary" />
            ) : (
              <Text className="text-[18px] font-icon text-on-primary">{Icon.sensors}</Text>
            )}
            <Text className="text-[13px] font-label text-on-primary">
              {sampling ? '采样中…' : '开始 15 秒采样'}
            </Text>
          </Keycap>

          <View className="flex-row items-center gap-2 pt-1 border-t border-outline-variant">
            <TextInput
              value={phase.kind === 'manual' ? phase.nearText : ''}
              onChangeText={(text) =>
                setPhase({ kind: 'manual', nearText: text, error: null })
              }
              keyboardType="number-pad"
              placeholder={`手动阈值（1~120，当前 ${current.nearRssi} dBm）`}
              placeholderTextColor={palette['tertiary-fixed']}
              className="flex-1 h-11 bg-surface-dim border border-ink rounded-lg px-3 text-[11px] font-label text-on-surface"
              style={{ paddingVertical: 0, includeFontPadding: false }}
            />
            <Keycap
              onPress={() => {
                const parsed = parseManualThresholds(
                  phase.kind === 'manual' ? phase.nearText : '',
                );
                if (!parsed.ok) {
                  setPhase({
                    kind: 'manual',
                    nearText: phase.kind === 'manual' ? phase.nearText : '',
                    error: '请填一个 1~120 的整数（例如 75）。',
                  });
                  return;
                }
                setPhase({ kind: 'done', calibration: parsed.calibration });
              }}
              accessibilityLabel="确认手动阈值"
              className="h-11 min-w-[44px] px-3 rounded bg-surface-container-low items-center justify-center">
              <Text className="text-[11px] font-label text-on-surface">确认</Text>
            </Keycap>
          </View>
          {phase.kind === 'manual' && phase.error ? (
            <Text className="text-[11px] font-body text-error">{phase.error}</Text>
          ) : null}
          {phase.kind === 'failed' ? (
            <Text className="text-[11px] font-body text-error">{phase.reason}</Text>
          ) : null}
          {phase.kind === 'done' ? (
            <Text className="text-[11px] font-body text-secondary">
              {`已应用阈值 ${phase.calibration.nearRssi} dBm · 采样 ${phase.calibration.sampleCount} 次`}
            </Text>
          ) : null}
        </View>

        <View className="gap-2.5" onLayout={(event) => setExceptionsY(event.nativeEvent.layout.y)}>
          <Text className="text-[13px] font-label text-on-surface">
            02 例外设置（WiFi / 地点不自动解闭锁）
          </Text>

          <View className="gap-1.5">
            <View className="flex-row items-center justify-between">
              <Text className="text-[10px] font-label text-on-surface-variant">WIFI 名单</Text>
              <Text className="text-[10px] font-label text-on-surface-variant tabular-nums">
                {`${draft.wifiSsids.length} 项`}
              </Text>
            </View>
            <View className="bg-surface-container-low border border-outline-variant rounded-lg">
              {draft.wifiSsids.length === 0 ? (
                <Text className="px-3 py-3 text-[11px] font-body text-on-surface-variant">
                  还没有添加任何网络。
                </Text>
              ) : (
                draft.wifiSsids.map((name, index) => (
                  <View
                    key={name}
                    className="flex-row items-center justify-between px-3 py-2"
                    style={
                      index < draft.wifiSsids.length - 1
                        ? { borderBottomWidth: 1, borderBottomColor: palette['outline-variant'] }
                        : undefined
                    }>
                    <View className="flex-row items-center gap-2 flex-shrink">
                      <Text className="text-[16px] font-icon text-on-surface-variant">{Icon.wifi}</Text>
                      <Text
                        className="text-[11px] font-label text-on-surface flex-shrink"
                        numberOfLines={1}
                        ellipsizeMode="tail">
                        {name}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => removeSsid(name)}
                      accessibilityLabel={`删除 ${name}`}
                      className="w-11 h-11 items-center justify-center">
                      <Text className="text-[16px] font-icon text-on-surface-variant">{Icon.close}</Text>
                    </Pressable>
                  </View>
                ))
              )}
            </View>
            <View className="flex-row items-center gap-2">
              <TextInput
                value={ssidInput}
                onChangeText={setSsidInput}
                placeholder="输入 WiFi 名称"
                placeholderTextColor={palette['tertiary-fixed']}
                autoCapitalize="none"
                autoCorrect={false}
                className="flex-1 min-w-0 h-11 bg-surface-dim border border-ink rounded-lg px-3 text-[11px] font-label text-on-surface"
                style={{ paddingVertical: 0, includeFontPadding: false }}
                onSubmitEditing={() => {
                  addSsid(ssidInput);
                  setSsidInput('');
                }}
                returnKeyType="done"
              />
              <Keycap
                onPress={() => {
                  addSsid(ssidInput);
                  setSsidInput('');
                }}
                disabled={ssidInput.trim() === ''}
                accessibilityLabel="添加 WiFi"
                className="h-11 min-w-[44px] px-3 rounded bg-surface-container-low items-center justify-center">
                <Text className="text-[11px] font-label text-on-surface">添加</Text>
              </Keycap>
              <Keycap
                onPress={() => void addCurrentSsid()}
                disabled={busy !== null}
                accessibilityLabel="加入当前 WiFi"
                className="h-11 px-3 rounded bg-surface-container-low items-center justify-center">
                {busy === 'ssid' ? (
                  <SpinnerIcon size={12} className="text-on-surface" />
                ) : (
                  <Text className="text-[11px] font-label text-on-surface">加入当前 WiFi</Text>
                )}
              </Keycap>
            </View>
          </View>

          <View className="gap-1.5 pt-2 border-t border-outline-variant">
            <View className="flex-row items-center justify-between">
              <Text className="text-[10px] font-label text-on-surface-variant">地点名单</Text>
              <Text className="text-[10px] font-label text-on-surface-variant tabular-nums">
                {`${draft.places.length} 项`}
              </Text>
            </View>
            <View className="bg-surface-container-low border border-outline-variant rounded-lg">
              {draft.places.length === 0 ? (
                <Text className="px-3 py-3 text-[11px] font-body text-on-surface-variant">
                  还没有记录任何地点。
                </Text>
              ) : (
                draft.places.map((place, index) => (
                  <View
                    key={place.id}
                    className="px-3 py-2 gap-1.5"
                    style={
                      index < draft.places.length - 1
                        ? { borderBottomWidth: 1, borderBottomColor: palette['outline-variant'] }
                        : undefined
                    }>
                    <View className="flex-row items-center gap-2">
                      <Text className="text-[16px] font-icon text-on-surface-variant">{Icon.location_on}</Text>
                      <TextInput
                        value={place.name}
                        onChangeText={(name) => updatePlace(place.id, { name })}
                        placeholder="给这个地点起个名字"
                        placeholderTextColor={palette['tertiary-fixed']}
                        className="flex-1 h-11 px-2 bg-transparent text-[11px] font-label text-on-surface"
                        style={{ paddingVertical: 0, includeFontPadding: false }}
                      />
                      <Pressable
                        onPress={() => removePlace(place.id)}
                        accessibilityLabel="删除这个地点"
                        className="w-11 h-11 items-center justify-center">
                        <Text className="text-[16px] font-icon text-on-surface-variant">{Icon.close}</Text>
                      </Pressable>
                    </View>
                    <View className="flex-row items-center gap-2 pl-6">
                      <Text className="text-[10px] font-label text-on-surface-variant">半径</Text>
                      <TextInput
                        value={String(place.radiusM)}
                        onChangeText={(raw) => {
                          const n = Number(raw.replace(/[^0-9]/g, ''));
                          updatePlace(place.id, { radiusM: Number.isFinite(n) ? n : 0 });
                        }}
                        keyboardType="number-pad"
                        className="w-16 h-9 bg-surface-dim border border-outline-variant rounded px-2 text-[11px] font-label text-on-surface text-center"
                        style={{ paddingVertical: 0, includeFontPadding: false }}
                      />
                      <Text className="text-[10px] font-label text-on-surface-variant">米内不解锁</Text>
                    </View>
                  </View>
                ))
              )}
            </View>
            <Keycap
              onPress={() => void addCurrentPlace()}
              disabled={busy !== null}
              accessibilityLabel="记录当前位置"
              className="w-full h-11 rounded bg-surface-container-low items-center justify-center flex-row gap-2">
              {busy === 'locate' ? (
                <SpinnerIcon size={14} className="text-on-surface" />
              ) : (
                <Text className="text-[16px] font-icon text-on-surface">{Icon.my_location}</Text>
              )}
              <Text className="text-[11px] font-label text-on-surface">
                {busy === 'locate' ? '正在取坐标，最多 8 秒…' : '记录当前位置（需精确位置权限）'}
              </Text>
            </Keycap>
          </View>

          {message ? (
            <Text className="text-[11px] font-body text-on-surface-variant">{message}</Text>
          ) : null}
        </View>
      </ScrollView>
    </SheetShell>
  );
}
