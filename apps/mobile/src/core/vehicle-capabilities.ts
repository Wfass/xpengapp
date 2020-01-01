import type { CustomCommandId } from './quick-commands.ts';
import { CUSTOM_COMMAND_IDS, DEFAULT_CUSTOM_COMMAND_IDS } from './quick-commands.ts';
import type { VehicleStatus } from '@xpeng/protocol/src/vehicles';
import { bleKeyProtocol } from '../../../../packages/protocol/src/vehicle-model.ts';

/**
 * 这台车实际能用的功能。
 *
 * 两个来源：车型代码决定蓝牙钥匙是否可用；车况里有没有对应字段决定这项信息能不能读到。
 * 不同车型下发的字段差别很大（老 P7 就没有遮阳帘位置、太阳能天幕和胎压），界面不读到的
 * 信息一律不显示，也不提供对应的按钮，免得显示成一排「—」或者点了没有反应。
 */
export interface VehicleCapabilities {
  /** 蓝牙钥匙：电动尾门、直线召唤、靠近自动解闭锁的前提。 */
  bleKey: boolean;
  /** 车况里有遮阳帘位置字段。车况未到时按「没有」处理。 */
  shade: boolean;
  /** 车况里有太阳能天幕数据。 */
  solarRoof: boolean;
  /** 车况里有胎压数据。 */
  tpms: boolean;
  /** 这台车走老 P7 的蓝牙钥匙协议（功能比 P5 少）。 */
  p7: boolean;
}

export function vehicleCapabilities(
  vehicle: { vehicleTypeCode?: string },
  status: VehicleStatus | null,
): VehicleCapabilities {
  const instant = status?.instant;
  const bleKey = bleKeyProtocol(vehicle) !== 'none';
  return {
    bleKey,
    /** 老 P7 有蓝牙钥匙，但目前只实现了解锁与锁车。 */
    p7: bleKeyProtocol(vehicle) === 'p7',
    shade: instant?.window?.sky_sun_shade_position !== undefined,
    solarRoof: instant?.solarRoof !== undefined && instant.solarRoof !== null,
    tpms: instant?.tpms !== undefined && instant.tpms !== null,
  };
}

/** 当前车型用不了的快捷指令。 */
export function unavailableQuickCommands(caps: VehicleCapabilities): readonly CustomCommandId[] {
  const ids: CustomCommandId[] = [];
  if (!caps.bleKey || caps.p7) ids.push('tailgateOpen');
  if (!caps.shade) ids.push('shadeOpen', 'shadeClose');
  return ids;
}

export function availableQuickCommands(caps: VehicleCapabilities): readonly CustomCommandId[] {
  const hidden = unavailableQuickCommands(caps);
  // 默认四项排在最前，其余按指令表的顺序补位。
  const order: readonly CustomCommandId[] = [
    ...DEFAULT_CUSTOM_COMMAND_IDS,
    ...CUSTOM_COMMAND_IDS.filter((id) => !DEFAULT_CUSTOM_COMMAND_IDS.includes(id)),
  ];
  return order.filter((id) => !hidden.includes(id));
}

/**
 * 把用户配置的 4 个键位限制在当前车型可用的范围内：用不了的键位按顺序换成第一个
 * 还没用上的可用指令，保持「4 个键位、互不重复」。
 */
export function quickCommandsForVehicle(
  ids: readonly CustomCommandId[],
  caps: VehicleCapabilities,
): CustomCommandId[] {
  const available = availableQuickCommands(caps);
  const kept = ids.filter((id) => available.includes(id)).slice(0, 4);
  for (const fallback of available) {
    if (kept.length >= 4) break;
    if (!kept.includes(fallback)) kept.push(fallback);
  }
  return kept;
}
