/**
 * 快捷键位 → 真实指令 id 的纯函数。
 *
 * 锁/尾门/哨兵/空调都是「按当前状态切换方向」的开关，方向判定放在这里，
 * 便于单测覆盖，也避免车控页与其它入口各写一份。
 */
import type { CustomCommandId } from '../core/quick-commands';

export interface QuickState {
  locked: boolean;
  tailgateOpen: boolean;
  sentinelOn: boolean;
  hvacOn: boolean;
}

const STATIC_COMMAND: Partial<Record<CustomCommandId, string>> = {
  flash: 'light.flash',
  windowClose: 'window.up',
  windowVent: 'window.down',
  shadeOpen: 'shade.open',
  shadeClose: 'shade.close',
  quickCool: 'hvac.quickCool',
  quickWarm: 'hvac.quickWarm',
  highTempSterilize: 'hvac.highTemp',
  horn: 'light.horn',
};

export function quickCommandId(id: CustomCommandId, state: QuickState): string | null {
  switch (id) {
    case 'doorLock':
      return state.locked ? 'door.unlock' : 'door.lock';
    case 'tailgateOpen':
      return state.tailgateOpen ? 'trunk.close' : 'trunk.open';
    case 'acOn':
      return state.hvacOn ? 'hvac.off' : 'hvac.on';
    case 'sentinelOn':
      return state.sentinelOn ? 'sentinel.off' : 'sentinel.on';
    case 'tempPark':
      return 'temp.park';
    default:
      return STATIC_COMMAND[id] ?? null;
  }
}
