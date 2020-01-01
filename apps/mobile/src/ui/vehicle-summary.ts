/**
 * 车况摘要的纯函数：只读展示用，不发起任何指令。
 *
 * 单独成文件是为了让「五门是否全关」「车窗平均开度」这些边界能被单测覆盖：
 * 旧版把尾门漏在五门之外，导致尾门开着也显示「全关」。
 */
import type { VehicleStatus } from '@xpeng/protocol/src/vehicles';

const DASH = '—';

export function fiveDoorText(status: VehicleStatus | null): string {
  const door = status?.instant?.door;
  if (!door) return DASH;
  const values = [
    door.driver_door_ajar_st,
    door.passenger_door_ajar_st,
    door.rear_left_door_ajar_st,
    door.rear_right_door_ajar_st,
    door.trunk_ajar_st,
  ];
  if (values.some((v) => typeof v !== 'number')) return DASH;
  return values.every((v) => v === 0) ? '全关' : '未全关';
}

export function windowPercent(status: VehicleStatus | null): string {
  const w = status?.instant?.window;
  if (!w) return DASH;
  const values = [
    w.front_left_window_position,
    w.front_right_window_position,
    w.rear_left_window_position,
    w.rear_right_window_position,
  ];
  if (values.some((v) => typeof v !== 'number')) return DASH;
  return String(Math.round(values.reduce((sum, v) => sum + v, 0) / values.length));
}

/**
 * 充电上限刻度：缺失时 `socPct` / `limitPct` 为 null，调用方不得渲染填充或
 * 橙色上限标线（旧版用 `limit !== null` 判 undefined，会假画一条 0% 橙线）。
 */
export function chargeGauge(soc?: number, limit?: number): {
  socPct: number | null;
  limitPct: number | null;
} {
  const clamp = (value: number) => Math.max(0, Math.min(100, value));
  return {
    socPct: soc === undefined ? null : clamp(soc),
    limitPct: limit === undefined ? null : clamp(limit),
  };
}
