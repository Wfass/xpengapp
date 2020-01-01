export type CustomCommandId =
  | 'doorLock'
  | 'acOn'
  | 'flash'
  | 'windowClose'
  | 'windowVent'
  | 'shadeOpen'
  | 'shadeClose'
  | 'quickCool'
  | 'quickWarm'
  | 'highTempSterilize'
  | 'sentinelOn'
  | 'horn'
  | 'tailgateOpen'
  | 'tempPark';

/** 14 项快捷指令全集：主 App 的自定义面板与桌面组件共用这一份清单。 */
export const CUSTOM_COMMAND_IDS: readonly CustomCommandId[] = [
  'doorLock', 'acOn', 'flash', 'horn', 'windowClose', 'windowVent',
  'shadeOpen', 'shadeClose', 'quickCool', 'quickWarm', 'highTempSterilize',
  'sentinelOn', 'tailgateOpen', 'tempPark',
];

export const DEFAULT_CUSTOM_COMMAND_IDS: readonly CustomCommandId[] = [
  'doorLock', 'acOn', 'tailgateOpen', 'flash',
];

const VALID_IDS = new Set<string>(CUSTOM_COMMAND_IDS);

export function parseQuickCommands(saved: string | null): CustomCommandId[] {
  if (!saved) return [...DEFAULT_CUSTOM_COMMAND_IDS];
  try {
    const ids: unknown = JSON.parse(saved);
    if (!Array.isArray(ids)) return [...DEFAULT_CUSTOM_COMMAND_IDS];
    const parsed = ids
      .filter((id): id is CustomCommandId => typeof id === 'string' && VALID_IDS.has(id))
      .filter((id, index, all) => all.indexOf(id) === index)
      .slice(0, 4);
    // 老版本存过已移除的 remoteUnlock：过滤后不足 4 项时用默认项补齐，避免空槽。
    for (const fallback of DEFAULT_CUSTOM_COMMAND_IDS) {
      if (parsed.length >= 4) break;
      if (!parsed.includes(fallback)) parsed.push(fallback);
    }
    return parsed;
  } catch {
    return [...DEFAULT_CUSTOM_COMMAND_IDS];
  }
}

/** 保存前校验：必须恰好 4 项、互不重复且都是已知指令。 */
export function canSaveQuickCommands(ids: readonly string[]): boolean {
  return (
    ids.length === 4 &&
    new Set(ids).size === 4 &&
    ids.every((id) => VALID_IDS.has(id))
  );
}

/** 保存时统一走与启动加载相同的规整逻辑，避免重启前后不一致。 */
export function normalizeQuickCommands(ids: readonly CustomCommandId[]): CustomCommandId[] {
  return parseQuickCommands(JSON.stringify(ids));
}
