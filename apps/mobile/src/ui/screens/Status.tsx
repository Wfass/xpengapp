import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { VehicleStatus } from '@xpeng/protocol/src/vehicles';
import { ScreenScroll, SectionLabel } from '../components';
import { usePalette } from '../../core/theme';
import { chargeGauge } from '../vehicle-summary';

const EMPTY = '—';

type Scalar = number | string | null | undefined;

function readout(value: Scalar, unit = ''): string {
  const text = value === null || value === undefined || value === '' ? EMPTY : String(value);
  return unit ? `${text} ${unit}` : text;
}

function minutes(value: Scalar): string {
  if (value === null || value === undefined || value === '') return EMPTY;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? `${n} 分钟` : '未充电';
}

function portText(value?: number): string {
  if (value === undefined) return EMPTY;
  return value === 0 ? '已关闭' : '已打开';
}

function keepWarmText(value?: number): string {
  if (value === undefined) return EMPTY;
  return value === 0 ? '待机' : '保温中';
}

function formatChargeDuration(ms?: number): string {
  if (ms === undefined || ms <= 0) return EMPTY;
  return `${Math.round(ms / 60000)} min`;
}

function formatCompleteTime(ts?: number): string {
  if (ts === undefined || ts <= 0) return EMPTY;
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function pressureBar(kpa?: number): string {
  return kpa === undefined ? EMPTY : (kpa / 100).toFixed(1);
}

function compass(angle?: number): string {
  if (angle === undefined) return EMPTY;
  const names = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
  return names[Math.round((((angle % 360) + 360) % 360) / 45) % 8];
}

function coordText(type?: number): string {
  if (type === undefined) return EMPTY;
  if (type === 2) return 'GCJ-02';
  return String(type);
}

function powerText(state?: number): string {
  if (state === undefined) return EMPTY;
  return state === 0 ? '已下电' : '已上电';
}

function Metric({
  label,
  value,
  unit,
  small,
  borderRight,
}: {
  label: string;
  value: string;
  unit?: string;
  small?: boolean;
  borderRight?: boolean;
}) {
  const palette = usePalette();
  return (
    <View
      className="flex-1 p-2.5"
      style={{
        borderRightWidth: borderRight ? 1 : 0,
        borderRightColor: palette['outline-variant'],
      }}>
      <Text className="text-[10px] font-label text-on-surface-variant mb-1">{label}</Text>
      <Text
        className="font-headline font-bold text-on-surface tabular-nums leading-none"
        style={{ fontSize: small ? 13 : 28 }}
        numberOfLines={1}>
        {value}
        {unit ? <Text className="text-[10px] font-label font-normal text-on-surface-variant">{` ${unit}`}</Text> : null}
      </Text>
    </View>
  );
}

function SpecRow({ label, value, last }: { label: string; value: string; last?: boolean }) {
  const palette = usePalette();
  return (
    <View
      className="flex-row items-center justify-between py-2"
      style={last ? undefined : { borderBottomWidth: 1, borderBottomColor: palette['outline-variant'] }}>
      <Text className="text-[12px] font-body text-on-surface-variant flex-shrink">{label}</Text>
      <Text
        className="text-[11px] font-label text-on-surface tabular-nums flex-shrink ml-3 text-right"
        numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function StatCell({
  label,
  value,
  borderRight,
  borderBottom,
}: {
  label: string;
  value: string;
  borderRight?: boolean;
  borderBottom?: boolean;
}) {
  const palette = usePalette();
  return (
    <View
      className="flex-1 p-3"
      style={{
        borderRightWidth: borderRight ? 1 : 0,
        borderRightColor: palette['outline-variant'],
        borderBottomWidth: borderBottom ? 1 : 0,
        borderBottomColor: palette['outline-variant'],
      }}>
      <Text className="text-[10px] font-label text-on-surface-variant mb-1">{label}</Text>
      <Text className="text-[13px] font-label font-bold text-on-surface tabular-nums" numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function Wireframe() {
  return (
    <View style={{ width: 112, height: 176 }}>
      {/* 车身 */}
      <View
        className="absolute border border-ink bg-surface-container"
        style={{ left: 22, right: 22, top: 10, bottom: 10, borderRadius: 24 }}
      />
      {/* 前后风挡 */}
      <View className="absolute border border-ink bg-inset" style={{ left: 29, right: 29, top: 38, height: 22 }} />
      <View className="absolute border border-ink bg-inset" style={{ left: 29, right: 29, top: 118, height: 22 }} />
      {/* 车顶 */}
      <View className="absolute border border-ink" style={{ left: 34, right: 34, top: 62, height: 54 }} />
      {/* 中轴虚线 */}
      <View
        className="absolute border-l border-ink"
        style={{ left: 56, top: 16, height: 146, borderStyle: 'dashed', opacity: 0.5 }}
      />
      {/* 轮子 */}
      <View className="absolute border border-ink bg-surface-variant" style={{ left: 12, top: 28, width: 9, height: 28 }} />
      <View className="absolute border border-ink bg-surface-variant" style={{ right: 12, top: 28, width: 9, height: 28 }} />
      <View className="absolute border border-ink bg-surface-variant" style={{ left: 12, bottom: 28, width: 9, height: 28 }} />
      <View className="absolute border border-ink bg-surface-variant" style={{ right: 12, bottom: 28, width: 9, height: 28 }} />
      {/* 后视镜 */}
      <View className="absolute border border-ink bg-inset" style={{ left: 14, top: 56, width: 8, height: 7 }} />
      <View className="absolute border border-ink bg-inset" style={{ right: 14, top: 56, width: 8, height: 7 }} />
    </View>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return <View className="bg-surface-container border border-outline-variant">{children}</View>;
}

export function StatusScreen({
  status,
  bottomInset,
}: {
  status: VehicleStatus | null;
  bottomInset: number;
}) {
  const palette = usePalette();
  const charge = status?.instant?.charge;
  const odometer = status?.instant?.odometer;
  const tpms = status?.instant?.tpms;
  // 车型没有胎压数据时整节不显示，后面的编号顺延。
  const hasTpms = tpms !== undefined && tpms !== null;
  const numAfterTpms = hasTpms ? 4 : 3;
  const power = status?.instant?.power;
  const stats = status?.instant?.chargeStatistics;
  const drive = status?.interval?.drive;
  const ext = status?.instant?.ext;
  const seat = status?.instant?.seat;

  const soc = charge?.battery_soc;
  const limit = charge?.max_range_charge;
  const gauge = chargeGauge(soc, limit);
  const tpmsValues = [
    tpms?.tpms_pressure_fl_warn,
    tpms?.tpms_pressure_fr_warn,
    tpms?.tpms_pressure_rl_warn,
    tpms?.tpms_pressure_rr_warn,
  ];
  const tpmsNormal =
    tpmsValues.some((v) => v === undefined)
      ? null
      : tpmsValues.every((v) => v === 0);
  const remoteStart = power?.remote_start_status;
  const sentinel = ext?.soldier_camera_status;
  const sensitivity = ext?.sentinel_mode_sensitivity;

  return (
    <ScreenScroll bottomInset={bottomInset}>
      <View className="mb-5">
        <SectionLabel
          right={<Text className="text-[10px] font-label text-on-surface-variant">只读遥测</Text>}>
          01 // 电池与充电系统
        </SectionLabel>
        <Panel>
          <View className="flex-row">
            <Metric
              label="剩余续航"
              value={readout(odometer?.avalible_driving_distance === undefined ? undefined : Math.round(odometer.avalible_driving_distance))}
              unit="km"
              borderRight
            />
            <Metric label="电量" value={readout(soc)} unit="%" borderRight />
            <Metric
              label="总里程"
              value={
                odometer?.total_mileage === undefined
                  ? EMPTY
                  : odometer.total_mileage.toLocaleString()
              }
              unit="km"
              small
            />
          </View>
        </Panel>

        <View className="mt-3 bg-surface-container border border-outline-variant p-3">
          <View className="flex-row items-center justify-between mb-2">
            <Text className="text-[11px] font-label text-on-surface">
              {`充电上限 · 只读 ${limit === undefined ? EMPTY : `${limit}%`}`}
            </Text>
            <Text className="text-[10px] font-label text-secondary">
              {`MAX ${limit === undefined ? EMPTY : `${limit}%`}`}
            </Text>
          </View>
          <View className="relative w-full h-5 bg-surface-dim border border-outline-variant overflow-hidden">
            {gauge.socPct !== null ? (
              <View className="h-full bg-ink" style={{ width: `${gauge.socPct}%` }} />
            ) : null}
            {gauge.limitPct !== null ? (
              <View
                className="absolute top-0 bottom-0 w-0.5 bg-accent"
                style={{ left: `${gauge.limitPct}%` }}
              />
            ) : null}
            <View className="absolute inset-0 flex-row justify-between pointer-events-none">
              {Array.from({ length: 11 }).map((_, index) => (
                <View
                  key={index}
                  className="self-end"
                  style={{
                    width: 1,
                    height: index === 5 ? 10 : 8,
                    backgroundColor: index === 5 ? palette['on-surface'] : palette.outline,
                  }}
                />
              ))}
            </View>
          </View>
          <View className="flex-row justify-between mt-1">
            <Text className="text-[10px] font-label text-on-surface-variant">0%</Text>
            <Text className="text-[10px] font-label text-on-surface-variant">50%</Text>
            <Text className="text-[10px] font-label text-accent">
              {limit === undefined ? EMPTY : `${limit}%`}
            </Text>
            <Text className="text-[10px] font-label text-on-surface-variant">100%</Text>
          </View>
        </View>

        <View className="mt-3 border-t border-outline-variant">
          <SpecRow label="快充口状态" value={portText(charge?.fast_charge_port_status)} />
          <SpecRow label="慢充口状态" value={portText(charge?.slow_charge_port_status)} />
          <SpecRow label="预计充满" value={minutes(charge?.time_to_complete_charge_min)} />
          <SpecRow
            label="预约充电"
            value={
              charge?.reserve_charge_start_time === undefined ||
              charge.reserve_charge_start_time === ''
                ? '未设置'
                : charge.reserve_charge_start_time
            }
          />
          <SpecRow label="电池保温" value={keepWarmText(charge?.battery_keep_warm_status)} last />
        </View>
      </View>

      <View className="mb-5">
        <SectionLabel
          right={<Text className="text-[10px] font-label text-on-surface-variant">最近一次</Text>}>
          02 // 上次充电统计
        </SectionLabel>
        <View className="border border-outline-variant bg-surface-container">
          <View className="flex-row">
            <StatCell
              label="用电量"
              value={
                stats?.usageElectricity === undefined
                  ? EMPTY
                  : `${stats.usageElectricity.toFixed(1)} kWh`
              }
              borderRight
              borderBottom
            />
            <StatCell label="充电时长" value={formatChargeDuration(stats?.chargeTime)} borderBottom />
          </View>
          <View className="flex-row">
            <StatCell label="完成时间" value={formatCompleteTime(stats?.completeTime)} borderRight />
            <StatCell
              label="增加续航"
              value={stats?.addedRange === undefined ? EMPTY : `+${stats.addedRange} km`}
            />
          </View>
        </View>
      </View>

      {hasTpms ? (
      <View className="mb-5">
        <SectionLabel
          right={
            <View className="flex-row items-center gap-1.5">
              <View
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor:
                    tpmsNormal === null
                      ? palette.outline
                      : tpmsNormal
                        ? palette['secondary-fixed']
                        : palette.error,
                }}
              />
              <Text className="text-[10px] font-label text-on-surface-variant">
                {tpmsNormal === null ? EMPTY : tpmsNormal ? '四轮正常' : '胎压异常'}
              </Text>
            </View>
          }>
          03 // 四轮胎压监测
        </SectionLabel>
        <View className="bg-surface-container border border-outline-variant p-3">
          <View className="flex-row items-center gap-2">
            <View className="flex-1 justify-between h-44 py-2">
              <TireCell label="左前 FL" value={pressureBar(tpms?.tpms_pressure_fl)} />
              <TireCell label="左后 RL" value={pressureBar(tpms?.tpms_pressure_rl)} />
            </View>
            <View className="items-center justify-center">
              <Wireframe />
            </View>
            <View className="flex-1 justify-between h-44 py-2">
              <TireCell label="右前 FR" value={pressureBar(tpms?.tpms_pressure_fr)} right />
              <TireCell label="右后 RR" value={pressureBar(tpms?.tpms_pressure_rr)} right />
            </View>
          </View>
        </View>
      </View>
      ) : null}

      <View className="mb-5">
        <SectionLabel
          right={<Text className="text-[10px] font-label text-on-surface-variant">GNSS</Text>}>
          {`0${numAfterTpms} // 定位与行驶遥测`}
        </SectionLabel>
        <View className="border-t border-outline-variant">
          <SpecRow
            label="经纬度"
            value={
              drive?.latitude === undefined || drive?.longitude === undefined
                ? EMPTY
                : `${drive.latitude.toFixed(4)}°N, ${drive.longitude.toFixed(4)}°E`
            }
          />
          <SpecRow
            label="航向角"
            value={drive?.angle === undefined ? EMPTY : `${drive.angle}° ${compass(drive.angle)}`}
          />
          <SpecRow
            label="车速"
            value={drive?.speed === undefined ? EMPTY : `${drive.speed} km/h`}
          />
          <SpecRow label="坐标系" value={coordText(drive?.coordType)} />
          <SpecRow label="电源状态" value={powerText(power?.car_power_state)} last />
        </View>
      </View>

      <View>
        <SectionLabel
          right={<Text className="text-[10px] font-label text-on-surface-variant">SYS-REG</Text>}>
          {`0${numAfterTpms + 1} // 低频只读状态`}
        </SectionLabel>
        <View className="border-t border-outline-variant">
          <SpecRow
            label="远程启动"
            value={remoteStart === undefined ? EMPTY : remoteStart === 1 ? '运行中' : '未启动'}
          />
          <SpecRow
            label="哨兵影像"
            value={sentinel === undefined ? EMPTY : sentinel === 1 ? '开启' : '关闭'}
          />
          <SpecRow
            label="哨兵灵敏度"
            value={
              sensitivity === undefined
                ? EMPTY
                : (['低', '中', '高'] as const)[sensitivity - 1] ?? String(sensitivity)
            }
          />
          <SpecRow
            label="维修模式"
            value={ext?.repairMode === undefined ? EMPTY : ext.repairMode === 1 ? '开启' : '关闭'}
          />
          <SpecRow
            label="主驾座椅"
            value={
              seat === undefined
                ? EMPTY
                : `${seat.driver_seat_heat > 0 ? '加热开' : '加热关'} · ${
                    seat.driver_seat_ventilation > 0 ? '通风开' : '通风关'
                  }`
            }
            last
          />
        </View>
      </View>
    </ScreenScroll>
  );
}

function TireCell({ label, value, right }: { label: string; value: string; right?: boolean }) {
  return (
    <View
      className="bg-surface-dim border border-outline-variant p-2"
      style={{ alignItems: right ? 'flex-end' : 'flex-start' }}>
      <Text className="text-[10px] font-label text-on-surface-variant">{label}</Text>
      <Text className="text-[13px] font-label font-bold text-on-surface tabular-nums mt-0.5">
        {value}
        <Text className="text-[10px] font-label font-normal text-on-surface-variant"> bar</Text>
      </Text>
    </View>
  );
}
