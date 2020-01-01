/**
 * 车控指令执行的共享状态：pending / success / failed / unconfirmed 与 3 秒反馈。
 *
 * 车控页、空调 Sheet、车身控制 Sheet 都从这里下发，避免三处各写一套超时、
 * 蓝牙兜底与回读逻辑。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CommandDef } from '@xpeng/protocol/src/commands';
import { COMMANDS, TEMP_PARK_COMMAND, setTemperature } from '@xpeng/protocol/src/commands';
import { sendVehicleCommand, isBleOnlyCommand } from '@xpeng/protocol/src/ble-v2-routing';
import type { Vehicle } from '@xpeng/protocol/src/vehicles';
import { carLink } from '../core/car';
import { bleLink } from '../core/ble';

export type CommandOutcome = 'idle' | 'pending' | 'success' | 'failed' | 'unconfirmed';

export interface CommandFeedback {
  kind: 'success' | 'failed' | 'unconfirmed';
  text: string;
}

const DEFS: Record<string, CommandDef> = Object.fromEntries(
  COMMANDS.map((def) => [def.id, def]),
);

export { TEMP_PARK_COMMAND };

const TEMP_MIN = 16;
const TEMP_MAX = 30;

function temperatureCommand(celsius: number): CommandDef {
  return {
    id: 'hvac.temp',
    label: '设定温度',
    group: 'hvac',
    ...setTemperature(celsius),
  };
}

export function useBleConnected(): boolean {
  const [connected, setConnected] = useState(bleLink.uiState.connected);
  useEffect(() => bleLink.subscribe((state) => setConnected(state.connected)), []);
  return connected;
}

export function useCommandRunner(vehicle: Vehicle) {
  const [states, setStates] = useState<Record<string, CommandOutcome>>({});
  const [feedback, setFeedback] = useState<CommandFeedback | null>(null);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (clearTimer.current) clearTimeout(clearTimer.current);
    if (readTimer.current) clearTimeout(readTimer.current);
  }, []);

  const run = useCallback(async (def: CommandDef): Promise<CommandOutcome> => {
    if (isBleOnlyCommand(def.id) && !bleLink.uiState.connected) {
      const text = '蓝牙未连接，该指令需要靠近车辆操作';
      setFeedback({ kind: 'failed', text });
      setStates((s) => ({ ...s, [def.id]: 'failed' }));
      if (clearTimer.current) clearTimeout(clearTimer.current);
      clearTimer.current = setTimeout(() => {
        setStates((s) => ({ ...s, [def.id]: 'idle' }));
        setFeedback(null);
      }, 3000);
      return 'failed';
    }

    setStates((s) => ({ ...s, [def.id]: 'pending' }));
    bleLink.logUserAction(`command ${def.id} tap`);
    let result: Awaited<ReturnType<typeof sendVehicleCommand>>;
    try {
      result = await sendVehicleCommand(vehicle, def, {
        send: (command) => carLink.send(command),
        executePreparedV2: (vin, code) => bleLink.executePreparedV2(vin, code),
      });
    } catch (error) {
      // 下发过程抛错（云端链路断开时发布失败、原生桥接 reject）也必须走到下面的公共收尾，
      // 否则状态停在 pending，对应的键帽一直禁用并显示「执行中…」。
      result = { ok: false, msgId: '', error: error instanceof Error ? error.message : String(error) };
    }
    bleLink.logUserAction(
      `command ${def.id} result ok=${result.ok}${result.error ? ` err=${result.error}` : ''}`,
    );

    const outcome: CommandOutcome = result.ok
      ? 'success'
      : result.unconfirmed ? 'unconfirmed' : 'failed';
    setStates((s) => ({ ...s, [def.id]: outcome }));
    setFeedback({
      kind: outcome === 'success' ? 'success' : outcome === 'unconfirmed' ? 'unconfirmed' : 'failed',
      text: result.ok
        ? `${def.label} · 已下发`
        : result.unconfirmed
          ? `${def.label} · 已下发但未确认`
          : `${def.label} · ${result.error ?? '下发失败'}`,
    });

    if (clearTimer.current) clearTimeout(clearTimer.current);
    clearTimer.current = setTimeout(() => {
      setStates((s) => ({ ...s, [def.id]: 'idle' }));
      setFeedback(null);
    }, 3000);

    carLink.readStatus().catch(() => {});
    if (readTimer.current) clearTimeout(readTimer.current);
    readTimer.current = setTimeout(() => {
      carLink.readStatus().catch(() => {});
    }, 6000);
    return outcome;
  }, [vehicle]);

  const runId = useCallback((id: string): Promise<CommandOutcome> | null => {
    const def = DEFS[id];
    if (!def) return null;
    return run(def);
  }, [run]);

  /**
   * 调温：把「算下一档 + 下发 + 3 秒反馈」收敛到一处，车控页与空调 Sheet 共用，
   * 避免两边各写一套超时与乐观值逻辑后漂移。
   *
   * 返回实际下发成功的目标温度；下发失败或抛错时返回 null，调用方**不得**更新本地显示值——
   * 否则反馈条消失后界面会一直显示一个车端并没有收到的温度。
   */
  const changeTemp = useCallback(async (base: number, delta: number): Promise<number | null> => {
    const next = Math.min(TEMP_MAX, Math.max(TEMP_MIN, Math.round(base) + delta));
    const def = temperatureCommand(next);
    setStates((s) => ({ ...s, [def.id]: 'pending' }));
    let sent = false;
    try {
      const result = await carLink.send(def);
      sent = result.ok;
      setStates((s) => ({ ...s, [def.id]: result.ok ? 'success' : 'failed' }));
      setFeedback({
        kind: result.ok ? 'success' : 'failed',
        text: result.ok ? `目标温度 ${next}°C · 已下发` : `目标温度 ${next}°C · ${result.error ?? '下发失败'}`,
      });
      carLink.readStatus().catch(() => {});
    } catch (error) {
      setStates((s) => ({ ...s, [def.id]: 'failed' }));
      setFeedback({
        kind: 'failed',
        text: error instanceof Error ? error.message : '温度下发失败',
      });
    }
    if (clearTimer.current) clearTimeout(clearTimer.current);
    clearTimer.current = setTimeout(() => {
      setStates((s) => ({ ...s, [def.id]: 'idle' }));
      setFeedback(null);
    }, 3000);
    return sent ? next : null;
  }, []);

  const stateOf = useCallback((id: string): CommandOutcome => states[id] ?? 'idle', [states]);

  return { run, runId, changeTemp, stateOf, feedback, setFeedback };
}
