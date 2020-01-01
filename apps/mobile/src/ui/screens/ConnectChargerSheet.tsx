import { useCallback, useEffect, useRef, useState } from 'react';
import type * as React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Keycap, SheetShell, SpinnerIcon } from '../components';
import { Icon } from '../icons';
import { bleLink } from '../../core/ble';
import { connectPile } from '../../core/pile';
import { usePalette } from '../../core/theme';

const PILE_NAME_PREFIX = 'XPAC';

/** 扫描到的一台充电桩。 */
type PileDevice = { mac: string; name: string | null };

type PileState =
  | { kind: 'idle' }
  | { kind: 'searching' }
  /** 扫到了桩，但**连接前必须由用户确认目标**：附近可能不止一台，充电桩握手也没有身份校验。 */
  | { kind: 'pick'; piles: PileDevice[] }
  | { kind: 'connecting'; name: string; mac: string }
  | { kind: 'connected'; name: string; mac: string; error?: string }
  | { kind: 'starting'; name: string; mac: string }
  | { kind: 'started'; name: string; mac: string; error?: string }
  | { kind: 'stopping'; name: string; mac: string }
  | { kind: 'error'; message: string };

function explain(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'E_BUSY') return `蓝牙通道正忙（同一地址已有一条链路），请稍后重试。原生返回：${raw}`;
  if (code === 'E_PERMISSION') return `缺少蓝牙权限。原生返回：${raw}`;
  if (code === 'E_BLUETOOTH_OFF') return `系统蓝牙未开启。原生返回：${raw}`;
  if (code === 'E_SCAN') return `蓝牙扫描失败。原生返回：${raw}`;
  if (raw.includes('unexpected start-charging reply shape')) {
    return '充电桩拒绝了启动充电（回执 payload=01：当前条件不满足，桩不细分原因；车已在充电时重复下发也会被拒）。';
  }
  return raw;
}

export function ConnectChargerSheet(props: {
  visible: boolean;
  onClose: () => void;
  onChargingSettled?: () => void;
}): React.JSX.Element {
  const { visible, onClose } = props;
  const onSettled = useRef(props.onChargingSettled);
  onSettled.current = props.onChargingSettled;
  const [pile, setPile] = useState<PileState>({ kind: 'idle' });
  const pileRef = useRef<PileState>(pile);
  pileRef.current = pile;
  const live = useRef<Awaited<ReturnType<typeof connectPile>> | null>(null);
  const opening = useRef(false);
  // 每次重连递增：旧链路的 onDrop 不得覆盖新链路的状态。
  const sessionToken = useRef(0);
  // 链路掉线的次数：启动/停止过程中若掉线，完成回调不得再把状态改成「供电中/已连接」。
  const dropCount = useRef(0);
  const palette = usePalette();

  /** 扫描并把找到的桩交给用户选择；不自动连接任何一台。 */
  const connect = useCallback(async () => {
    const token = sessionToken.current + 1;
    sessionToken.current = token;
    // 重连前先安全断开旧链路：同一地址已有链路时原生会以 E_BUSY 拒绝。
    const previous = live.current;
    live.current = null;
    if (previous) {
      try {
        await previous.transport.disconnect();
      } catch {
        // 旧链路可能已经掉了，忽略断开失败，继续重新扫描。
      }
    }
    setPile({ kind: 'searching' });
    try {
      const perms = await bleLink.requestPermissions();
      if (!perms.granted) {
        setPile({
          kind: 'error',
          message: `缺少蓝牙权限：${perms.missing.join('、') || '未知权限'}。请在系统设置里授予后重试。`,
        });
        return;
      }
      const devices = await bleLink.scan(6000);
      // 扫描期间面板可能已被关闭：这时不再建立任何连接。
      if (token !== sessionToken.current) return;
      const piles = devices
        .filter((device) => device.name?.startsWith(PILE_NAME_PREFIX))
        .map((device) => ({ mac: device.mac, name: device.name }));
      if (piles.length === 0) {
        const seen = devices.map((d) => d.name).filter((n): n is string => !!n);
        setPile({
          kind: 'error',
          message: seen.length === 0
            ? '扫描完成：一个蓝牙设备都没发现（检查定位/蓝牙权限与系统蓝牙开关）'
            : `未发现 XPAC 前缀的充电桩。本次扫到 ${seen.length} 台：${seen.slice(0, 4).join('、')}`,
        });
        return;
      }
      setPile({ kind: 'pick', piles });
    } catch (error) {
      if (token !== sessionToken.current) return;
      setPile({ kind: 'error', message: explain(error) });
    } finally {
      opening.current = false;
    }
  }, []);

  /** 连接用户选定的那一台桩。 */
  const connectTo = useCallback(async (device: PileDevice) => {
    if (opening.current) return;
    opening.current = true;
    const token = sessionToken.current;
    const name = device.name ?? '充电桩';
    setPile({ kind: 'connecting', name, mac: device.mac });
    try {
      const handshake = await connectPile(device.mac);
      if (token !== sessionToken.current) {
        void handshake.transport.disconnect().catch(() => {});
        return;
      }
      live.current = handshake;
      handshake.transport.onDrop((reason) => {
        if (token !== sessionToken.current) return;
        live.current = null;
        dropCount.current += 1;
        setPile({ kind: 'error', message: `充电桩连接已断开：${reason}` });
      });
      setPile({ kind: 'connected', name, mac: device.mac });
    } catch (error) {
      if (token !== sessionToken.current) return;
      setPile({ kind: 'error', message: explain(error) });
    } finally {
      opening.current = false;
    }
  }, []);

  const startCharging = useCallback(async () => {
    const session = live.current;
    if (!session) return;
    const current = pileRef.current;
    if (current.kind !== 'connected' && current.kind !== 'started') return;
    const dropsBefore = dropCount.current;
    setPile({ kind: 'starting', name: current.name, mac: current.mac });
    try {
      await session.startCharging();
      // 下发期间链路已掉线：onDrop 已把状态置为异常，不能再改回「供电中」。
      if (dropsBefore !== dropCount.current) return;
      setPile({ kind: 'started', name: current.name, mac: current.mac });
      onSettled.current?.();
    } catch (error) {
      // 启动被拒时连接通常还在：保留连接态并单独显示原因，用户可以直接重试，不必重新连接。
      if (dropsBefore !== dropCount.current) return;
      setPile({ kind: 'connected', name: current.name, mac: current.mac, error: explain(error) });
    }
  }, []);

  const stopCharging = useCallback(async () => {
    const session = live.current;
    if (!session) return;
    const current = pileRef.current;
    if (current.kind !== 'started' && current.kind !== 'connected') return;
    const dropsBefore = dropCount.current;
    setPile({ kind: 'stopping', name: current.name, mac: current.mac });
    try {
      await session.stopCharging();
      if (dropsBefore !== dropCount.current) return;
      setPile({ kind: 'connected', name: current.name, mac: current.mac });
      onSettled.current?.();
    } catch (error) {
      if (dropsBefore !== dropCount.current) return;
      // 停止失败：保持原来的状态（供电中或已连接），并显示原因。
      setPile(
        current.kind === 'started'
          ? { kind: 'started', name: current.name, mac: current.mac, error: explain(error) }
          : { kind: 'connected', name: current.name, mac: current.mac, error: explain(error) },
      );
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    if (opening.current) return;
    opening.current = true;
    void connect();
    return () => {
      opening.current = false;
      sessionToken.current += 1;
      const session = live.current;
      live.current = null;
      if (session) void session.transport.disconnect().catch(() => {});
    };
  }, [visible, connect]);

  const retry = useCallback(() => {
    if (opening.current) return;
    opening.current = true;
    void connect();
  }, [connect]);

  const named = pile.kind === 'connecting' || pile.kind === 'connected'
    || pile.kind === 'starting' || pile.kind === 'started' || pile.kind === 'stopping'
    ? pile
    : null;
  const pick = pile.kind === 'pick' ? pile : null;
  const name = named?.name ?? '—';
  const mac = named?.mac ?? '—';
  const connected = pile.kind === 'connected' || pile.kind === 'started';
  const busy = pile.kind === 'searching' || pile.kind === 'connecting'
    || pile.kind === 'starting' || pile.kind === 'stopping';
  const canStart = pile.kind === 'connected';
  const canStop = connected;
  // 链路还在但上一步指令失败时，异常原因单独显示，连接状态保持可用。
  const failure = pile.kind === 'error'
    ? pile.message
    : pile.kind === 'connected' || pile.kind === 'started'
      ? pile.error ?? null
      : null;

  const headline =
    pile.kind === 'searching'
      ? '正在扫描 XPAC 充电桩…'
      : pile.kind === 'pick'
        ? `发现 ${pile.piles.length} 台 XPAC 充电桩，请选择要连接的桩`
        : pile.kind === 'connecting'
        ? `正在连接 ${pile.name}`
        : pile.kind === 'connected'
          ? '已连接至附近 XPAC 充电桩'
          : pile.kind === 'starting'
            ? '正在下发启动充电'
            : pile.kind === 'started'
              ? 'XPAC 充电桩供电中'
              : pile.kind === 'stopping'
                ? '正在下发结束充电'
                : pile.kind === 'error'
                  ? '充电桩连接异常'
                  : '未连接充电桩';
  const scanBadge =
    pile.kind === 'searching'
      ? '蓝牙搜索中'
      : pile.kind === 'pick'
        ? '待选择'
        : pile.kind === 'connecting'
        ? '配对请求中'
        : pile.kind === 'started'
          ? '输出稳定'
          : pile.kind === 'stopping'
            ? '结束中'
            : pile.kind === 'error'
              ? '失败'
              : pile.kind === 'connected'
                ? '已确认目标'
                : '待扫描';
  const connectionText =
    pile.kind === 'started'
      ? '蓝牙已连接 · 充电中'
      : pile.kind === 'connected'
        ? '蓝牙已配对 · 待启动'
        : pile.kind === 'connecting'
          ? '配对请求中…'
          : pile.kind === 'searching'
            ? '扫描中…'
            : pile.kind === 'pick'
              ? '待选择充电桩'
            : pile.kind === 'error'
              ? '未连接'
              : '待连接';

  return (
    <SheetShell visible={visible} onClose={onClose} title="连接充电桩" height="62%" right={
      <Text className="text-[10px] font-label text-on-surface-variant bg-surface-dim px-1.5 py-0.5 border border-outline-variant rounded">
        蓝牙 · XPAC
      </Text>
    }>
      <ScrollView
        className="flex-1"
        contentContainerClassName="p-4 gap-4"
        showsVerticalScrollIndicator={false}>
        <View className="bg-surface-dim border border-outline-variant rounded">
          <View className="flex-row items-center justify-between px-3.5 py-2.5 border-b border-outline-variant">
            <View className="flex-row items-center gap-2 flex-shrink">
              <View
                className="w-2 h-2 rounded-full"
                style={{
                  backgroundColor:
                    pile.kind === 'error'
                      ? palette.error
                      : connected
                        ? palette['secondary-fixed']
                        : palette.outline,
                }}
              />
              <Text
                className="text-[12px] font-body font-medium text-on-surface flex-shrink"
                numberOfLines={1}>
                {headline}
              </Text>
            </View>
            <Text className="text-[10px] font-label text-on-surface-variant">{scanBadge}</Text>
          </View>
          <View className="flex-row items-center justify-between px-3.5 py-2.5 border-b border-outline-variant">
            <Text className="text-[12px] font-body text-on-surface-variant">充电桩名称</Text>
            <Text className="text-[11px] font-label text-on-surface" numberOfLines={1}>{name}</Text>
          </View>
          <View className="flex-row items-center justify-between px-3.5 py-2.5 border-b border-outline-variant">
            <Text className="text-[12px] font-body text-on-surface-variant">设备编号</Text>
            <Text className="text-[11px] font-label text-on-surface" numberOfLines={1}>{mac}</Text>
          </View>
          <View className="flex-row items-center justify-between px-3.5 py-2.5">
            <Text className="text-[12px] font-body text-on-surface-variant">连接状态</Text>
            <Text className="text-[11px] font-label text-on-surface">{connectionText}</Text>
          </View>
        </View>

        {pick ? (
          <View className="gap-2">
            <Text className="text-[10px] font-label text-on-surface-variant">
              充电桩握手不校验身份，请只连接你自己的桩
            </Text>
            {pick.piles.map((device) => (
              <Keycap
                key={device.mac}
                onPress={() => void connectTo(device)}
                disabled={busy}
                accessibilityLabel={`连接充电桩 ${device.name ?? device.mac}`}
                className="w-full min-h-[48px] rounded bg-surface-container-low border border-outline-variant px-3 py-2 flex-row items-center justify-between">
                <Text className="text-[13px] font-label text-on-surface" numberOfLines={1}>
                  {device.name ?? '充电桩'}
                </Text>
                <Text className="text-[11px] font-label text-on-surface-variant" numberOfLines={1}>
                  {device.mac}
                </Text>
              </Keycap>
            ))}
          </View>
        ) : null}

        <View className="gap-2.5">
          <Keycap
            onPress={startCharging}
            disabled={!canStart}
            accessibilityLabel="启动充电"
            className="w-full h-12 rounded bg-primary items-center justify-center flex-row gap-2">
            {pile.kind === 'starting' ? (
              <SpinnerIcon size={18} className="text-on-primary" />
            ) : (
              <Text className="text-[18px] font-icon text-on-primary">{Icon.bolt}</Text>
            )}
            <Text className="text-[13px] font-label text-on-primary tracking-wider">
              {pile.kind === 'starting' ? '启动中…' : '启动充电'}
            </Text>
          </Keycap>
          <View className="flex-row gap-2.5">
            <Keycap
              onPress={stopCharging}
              disabled={!canStop || busy}
              accessibilityLabel="结束充电"
              className="flex-1 h-11 rounded bg-surface-container-low items-center justify-center flex-row gap-1.5">
              {pile.kind === 'stopping' ? (
                <SpinnerIcon size={14} className="text-on-surface" />
              ) : (
                <Text className="text-[16px] font-icon text-on-surface">{Icon.stop_circle}</Text>
              )}
              <Text className="text-[11px] font-label text-on-surface">结束充电</Text>
            </Keycap>
            <Keycap
              onPress={retry}
              disabled={busy}
              accessibilityLabel="重新连接"
              className="flex-1 h-11 rounded bg-surface-container-low items-center justify-center flex-row gap-1.5">
              <Text className="text-[16px] font-icon text-on-surface">{Icon.bluetooth_searching}</Text>
              <Text className="text-[11px] font-label text-on-surface">重新连接</Text>
            </Keycap>
          </View>
        </View>

        {failure ? (
          <View className="bg-error-container border border-outline-variant rounded px-3 py-2.5 flex-row items-start gap-2">
            <Text className="text-[16px] font-icon text-on-error-container">{Icon.gpp_bad}</Text>
            <Text className="flex-1 text-[12px] font-body text-on-error-container">{failure}</Text>
          </View>
        ) : (
          <View className="bg-surface-dim border border-outline-variant rounded px-3 py-2.5 flex-row items-start gap-2">
            <Text className="text-[16px] font-icon text-on-surface-variant">{Icon.info}</Text>
            <Text className="flex-1 text-[12px] font-body text-on-surface-variant">
              若附近未发现 XPAC 桩，请确认手机蓝牙已开启并靠近充电桩后点重新连接
            </Text>
          </View>
        )}
      </ScrollView>
    </SheetShell>
  );
}
