/**
 * 应用外壳：登录态路由 + 三个标签页（车控 / 状态 / 设置）。
 *
 * 没有引 react-navigation：只有「登录 / 三个平级标签」这一层结构，用 useState
 * 切换即可，省掉一整套导航容器。快捷指令配置存在原生 SharedPreferences 里。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, StatusBar, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { UserProfile, Vehicle, VehicleStatus } from '@xpeng/protocol/src/vehicles';
import { vehicleModelLabel } from '@xpeng/protocol/src/vehicle-model';
import { SHIFT_STATE_PARK } from '@xpeng/protocol/src/proximity';
import { COMMANDS } from '@xpeng/protocol/src/commands';
import { carLink, type LinkState } from './src/core/car';
import { publishConnectionState, publishWidgetSnapshot } from './src/core/widget-bridge';
import { bleLink } from './src/core/ble';
import { sessionStore, type SessionState } from './src/core/session';
import { themeVars, useThemeMode } from './src/core/theme';
import { useUpdater } from './src/core/update';
import { native, onNetworkChange, StorageKey } from './src/core/native';
import { xpLog } from './src/core/native';
import {
  quickCommandsForVehicle,
  unavailableQuickCommands,
  vehicleCapabilities,
} from './src/core/vehicle-capabilities';
import { DEFAULT_CUSTOM_COMMAND_IDS, parseQuickCommands, type CustomCommandId } from './src/core/quick-commands';
import { BottomNav, OfflineBanner, TopBar, type TabKey } from './src/ui/components';
import { SpinnerIcon } from './src/ui/atoms';
import { ControlScreen } from './src/ui/screens/Control';
import { ClimateControlSheet } from './src/ui/screens/ClimateControlSheet';
import { BodySecuritySheet } from './src/ui/screens/BodySecuritySheet';
import { CustomCommandSheet } from './src/ui/screens/CustomCommandSheet';
import { LoginScreen } from './src/ui/screens/Login';
import { SettingsScreen } from './src/ui/screens/Settings';
import { StatusScreen } from './src/ui/screens/Status';
import { RemoteViewSheet } from './src/ui/screens/RemoteViewSheet';
import { StraightSummonSheet } from './src/ui/screens/StraightSummonSheet';
import { ConnectChargerSheet } from './src/ui/screens/ConnectChargerSheet';
import { ProximityCalibrationSheet } from './src/ui/screens/ProximityCalibrationSheet';
import { parseCalibration, type ProximityCalibration } from '@xpeng/protocol/src/proximity-calibration';
import { DEFAULT_SUPPRESSION, parseSuppression, serializeSuppression, type ProximitySuppression } from '@xpeng/protocol/src/proximity-suppression';

export default function App() {
  return (
    <SafeAreaProvider>
      <Shell />
    </SafeAreaProvider>
  );
}

function Shell() {
  const insets = useSafeAreaInsets();
  const [session, setSession] = useState<SessionState>({ kind: 'loading' });
  const [tab, setTab] = useState<TabKey>('control');
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [status, setStatus] = useState<VehicleStatus | null>(null);
  const [link, setLink] = useState<LinkState>('idle');
  const [latency, setLatency] = useState<number | null>(null);
  const [bluetoothReady, setBluetoothReady] = useState(false);
  /**
   * 真正有没有活动 GATT 链路。`bluetoothReady` 只表示数字钥匙材料已就绪
   * （`phase === 'ready'`），链路本身并不存在——原生 `write` 在没有 GATT 时以
   * `E_NOT_READY / BLE not subscribed` 拒绝（`XpengBleModule.kt` 的 write 判
   * `gatt == null || writer == null`）。把 ready 当「已连接」显示，等于把
   * 「按下去没有反应」这件事藏起来。
   */
  const [bluetoothConnected, setBluetoothConnected] = useState(false);
  /**
   * 数字钥匙材料是否已取到（`contextState.kind === 'ready'`）。
   *
   * 与 `bluetoothReady`（`phase === 'ready'`）不同：退避重连期间 phase 变成
   * `backoff`，但材料仍在手、mac 也记着，靠近标定照样能跑。拿 phase 当判据会把
   * 「人在车边刚被踢掉连接」这种最常见的情形误判成不可标定。
   */
  const [materialsReady, setMaterialsReady] = useState(false);
  const [quickCommands, setQuickCommands] = useState<readonly CustomCommandId[]>(DEFAULT_CUSTOM_COMMAND_IDS);
  const [sheetVisible, setSheetVisible] = useState(false);
  const [climateVisible, setClimateVisible] = useState(false);
  const [bodyVisible, setBodyVisible] = useState(false);
  const [bodySection, setBodySection] = useState<'doors' | 'security'>('doors');
  const [remoteViewVisible, setRemoteViewVisible] = useState(false);
  const [summonVisible, setSummonVisible] = useState(false);
  const [chargerVisible, setChargerVisible] = useState(false);
  const [unsupported, setUnsupported] = useState<string | null>(null);
  const [theme, setTheme, scheme] = useThemeMode();
  const [proximityEnabled, setProximityEnabled] = useState(false);
  const [verboseLog, setVerboseLog] = useState(false);
  // subscribeStatus 的回调建在只依赖登录账号 uid 的 effect 里，闭包里读 state 会永远
  // 停在初始值 false（实测 01-26 全天 0 条 vehicle-state 就是这个原因，虽然后来
  // bleLink.setVerboseLog 生效了、sample 有写，但这条诊断行一直是哑的）。
  const verboseLogRef = useRef(false);
  const [calibrationVisible, setCalibrationVisible] = useState(false);
  const [suppression, setSuppression] = useState<ProximitySuppression>(DEFAULT_SUPPRESSION);
  const [suppressionVisible, setSuppressionVisible] = useState(false);
  const [thresholds, setThresholds] = useState(bleLink.currentThresholds());
  /**
   * 站位对照采样的当前状态（临时取证用，非功能路径）。
   *
   * 它存在的唯一目的：判定「保持 GATT 连接时能不能用连接态 RSSI 判距」。车端在已有
   * 连接时不广播，两条测量路径物理互斥，`measureStation` 会先后跑完再恢复原状。
   */
  const updater = useUpdater();

  useEffect(() => {
    const unsub = sessionStore.subscribe(setSession);
    sessionStore.init().catch(() => {});
    return unsub;
  }, []);

  useEffect(() => {
    native.storageGet(StorageKey.quickCommands)
      .then((saved) => setQuickCommands(parseQuickCommands(saved)))
      .catch(() => {});
    // 启动时也让桌面组件对齐一次配置：组件读的是同一份 ui.quickCommands，但用户可能
    // 在上次保存后换过键位而组件实例还挂在桌面上，这里补一次重画，避免显示旧键位。
    void native.refreshWidgets().catch(() => 0);
    // 阈值：标定入口已移除，但此前存下的标定值仍然生效（不必强制重新标定）。
    native.storageGet(StorageKey.proximityCalibration).then((raw) => {
      bleLink.applyCalibration(parseCalibration(raw));
      setThresholds(bleLink.currentThresholds());
    }).catch(() => {});
    // 例外名单要在判距动作能触发之前就装进运行时，否则冷启动后第一次靠近会按"无例外"执行。
    native.storageGet(StorageKey.proximitySuppression).then((raw) => {
      const rules = parseSuppression(raw);
      bleLink.setSuppression(rules);
      setSuppression(rules);
    }).catch(() => {});
    native.storageGet(StorageKey.proximity).then((saved) => {
      if (saved !== '1') return;
      setProximityEnabled(true);
      // 决策函数自己会看前后台：前台开开关也不会起扫描（车端连上就不广播）。
      void bleLink.setProximityEnabled(true).catch(() => {});
    }).catch(() => {});
    // 自动闭锁的云端兜底：BLE 发不出去的锁车改走云端 MQTT（service_type 9 / cmd_type 1）。
    // 闭锁天然发生在人已走远、蓝牙已断的时刻，没有这条退路就会像 2024-01-23 那样锁不上。
    bleLink.setCloudLockFallback(async () => {
      const def = COMMANDS.find((c) => c.id === 'door.lock');
      if (!def) return false;
      // 云端闭锁发生在离车急需锁车的时刻：若 MQTT 正处于退避或离线，先立刻补连一次。
      if (carLink.linkState !== 'online') {
        await carLink.resume().catch(() => {});
      }
      const r = await carLink.send(def);
      return r.ok;
    });
    // 车辆状态续期：车速/驾驶位/车锁只在变化时推送，车停稳后就不再推。
    // 不主动补拉，解闭锁的两个否决门控会在保质期后自动失效——2024-01-26 等红灯
    // 90 秒后座椅状态过期、在车内自动解锁 4 次，就是这条缺失的直接后果；
    // 同一天离车后连续 7 次云端闭锁、22 秒内连解 4 次，也是车锁缓存没有续期。
    //
    // 必须"读到状态才算续期成功"：MQTT 断开时 readStatus 直接返回 null（state≠online），
    // 老写法 `.catch(()=>{})` 把 null 当成功吞掉，日志里看不出续期已经失败——2024-01-30
    // 12:06 断开后正是这样，座椅状态 61 秒过期、门控放行、在车内自动解锁。这里让 null
    // 抛错，由 ble.ts 的 catch 记一行 `vehicle state refresh failed`，不再假装成功。
    bleLink.setVehicleStateRefresher(async () => {
      const s = await carLink.readStatus().catch(() => null);
      if (!s) throw new Error('readStatus returned null (offline or timeout)');
    });
    // 详细日志开关：重启后要恢复，否则用户以为还开着、实际已经回到只记关键事件。
    native.storageGet(StorageKey.proximityVerboseLog).then((saved) => {
      const on = saved === '1';
      verboseLogRef.current = on;
      setVerboseLog(on);
      bleLink.setVerboseLog(on);
    }).catch(() => {});
    return bleLink.subscribe((state) => {
      setBluetoothReady(state.phase === 'ready');
      // `connected` 才是 GATT 链路真实状态（ble.ts 的 uiState 只在
      // authenticating/authenticated/command 三个活跃阶段置 true）。
      setBluetoothConnected(state.connected);
      setMaterialsReady(bleLink.contextState.kind === 'ready');
      // 连接态也要进组件快照：组件要区分「离线」与「状态未知」，两者显示与可点性不同。
      void publishConnectionState().catch(() => {});
    });
  }, []);

  useEffect(() => {
    if (!unsupported) return;
    const timer = setTimeout(() => setUnsupported(null), 2400);
    return () => clearTimeout(timer);
  }, [unsupported]);

  const vehicleRef = useRef<Vehicle | null>(null);
  const vehicleOwnerUid = useRef<number | null>(null);
  const vehicleLoadUid = useRef<number | null>(null);

  const loadVehicleAndConnect = useCallback(async (uid: number): Promise<void> => {
    if (vehicleRef.current && vehicleOwnerUid.current === uid) return;
    // 同一账号已有拉取在途：网络/前台/token 多个触发源同时到达时不重复请求。
    if (vehicleLoadUid.current === uid) return;
    const before = sessionStore.current;
    if (before.kind !== 'active' || before.session.uid !== uid) return;
    vehicleLoadUid.current = uid;
    try {
      const data = await sessionStore.call<{ vehicles: Vehicle[] }>(
        '/biz/v5/vehicle/v2/myVehicles',
        {},
      );
      const first = data?.vehicles?.[0];
      if (!first) return;
      // 请求期间可能已登出或切号：旧请求不得覆盖新账号的状态。
      const current = sessionStore.current;
      if (current.kind !== 'active' || current.session.uid !== uid) return;
      vehicleOwnerUid.current = uid;
      vehicleRef.current = first;
      setVehicle(first);
      void bleLink.autoPrepareV2(first).catch((error) => {
        console.warn('[shell] BLE V2 准备失败:', error instanceof Error ? error.message : String(error));
      });
      await carLink.connect(first.vin, current.session.uid);
    } catch (e) {
      console.warn('[shell] 读取车辆失败:', e instanceof Error ? e.message : String(e));
    } finally {
      if (vehicleLoadUid.current === uid) vehicleLoadUid.current = null;
    }
  }, []);

  /**
   * 地库/断网冷启动时首次 myVehicles 可能失败（vehicle 仍为 null）。在 token
   * 变化、切回前台、网络恢复时补拉一次；已加载车辆直接返回，不碰已在线 MQTT。
   */
  const retryVehicleLoad = useCallback(() => {
    const current = sessionStore.current;
    if (current.kind !== 'active') return;
    if (vehicleRef.current && vehicleOwnerUid.current === current.session.uid) return;
    void loadVehicleAndConnect(current.session.uid);
  }, [loadVehicleAndConnect]);

  useEffect(() => {
    if (session.kind !== 'active') {
      vehicleOwnerUid.current = null;
      vehicleRef.current = null;
      setVehicle(null);
      void carLink.disconnect();
      return;
    }
    const uid = session.session.uid;
    // 切号时清掉上一账号的车辆，避免旧数据污染与“已加载”误判。
    if (vehicleOwnerUid.current !== null && vehicleOwnerUid.current !== uid) {
      vehicleOwnerUid.current = null;
      vehicleRef.current = null;
      setVehicle(null);
    }
    let alive = true;
    (async () => {
      await loadVehicleAndConnect(uid);
      // 当前登录账号本人资料（myVehicles 的 ownerInfo 是车主，不是登录人）。
      try {
        const p = await sessionStore.call<UserProfile>('/resource/app/v3/userinfoMask', {});
        if (alive) setProfile(p);
      } catch (e) {
        console.warn('[shell] 读取账号资料失败:', e instanceof Error ? e.message : String(e));
      }
    })();
    const unsubLink = carLink.subscribe((s) => {
      setLink(s);
      void publishConnectionState().catch(() => {});
    });
    const unsubStatus = carLink.subscribeStatus((s) => {
      setStatus(s);
      // 诊断：记录车况里出现过哪些字段名（只有键名，不含数值），用来核对不同车型
      // 实际下发的字段是否与界面读取的一致。字段集合变化时才记一次。
      logStatusShape(s);
      setLatency(carLink.latencyMs);
      // 车速与挡位等车辆状态从这里取；车坐标不再参与判距或扫描决策。
      const drive = s?.interval?.drive;
      // 行驶状态：只看 speed 是否大于 0，不解读单位（任何单位下 0 都是静止）。
      const speed = drive?.speed;
      const n = typeof speed === 'number' ? speed : Number.parseFloat(String(speed ?? ''));
      bleLink.setVehicleMoving(Number.isFinite(n) ? n > 0 : null);
      // 挡位状态：非 P 档（shift_state !== 4）时绝不自动解锁（2024-02-03 22:45:43 实测）。
      const shiftState = s?.instant?.drive?.shift_state;
      bleLink.setVehicleNotInPark(typeof shiftState === 'number' ? shiftState !== SHIFT_STATE_PARK : null);
      // 车锁状态：driver_door_lock_st 为 1 表示已锁。它用来校准判距器的「是否解锁」，
      // 使解闭锁失败后状态不会被卡错（失败时车锁没变，下一轮校准拉回真值）。
      const lockState = s?.instant?.door?.driver_door_lock_st;
      bleLink.setVehicleLocked(typeof lockState === 'number' ? lockState === 1 : null);
      // 驾驶位是否有人：用来区分「等红灯」与「走回车旁」。两者车速都归零、车都锁着、
      // 车内信号都很强，唯一差别就是驾驶位有没有人（2024-01-25 等红灯误解锁实测）。
      const seatState = s?.instant?.seat?.driver_seat_state;
      bleLink.setVehicleSeated(typeof seatState === 'number' ? seatState === 1 : null);
      // 车辆状态快照：只在详细日志打开时落盘。
      // 已确认 driver_seat_state=1 表示驾驶位有人（2024-01-22 上下车实测），
      // 保留这些字段便于事后判断"当时车是什么状态"。
      if (verboseLogRef.current) {
        const seat = s?.instant?.seat;
        const power = s?.instant?.power;
        void bleLink.logUserAction(
          `vehicle-state driver_seat=${seat?.driver_seat_state} ` +
          `power_state=${power?.car_power_state} igon=${power?.car_igon_state} ` +
          `shift=${s?.instant?.drive?.shift_state} ` +
          `lock=${s?.instant?.door?.driver_door_lock_st} speed=${speed}`,
        );
      }
      // 2x4 组件要显示的电量与续航：每次拿到新状态就落一份快照并让桌面重画。
      // 组件的 updatePeriodMillis 是 1800000（30 分钟，系统下限）只负责清过期反馈，
      // 真正及时的刷新只能靠这里推。
      void publishWidgetSnapshot(s).catch(() => {});
    });
    return () => {
      alive = false;
      unsubLink();
      unsubStatus();
    };
  // MQTT 建连/心跳/订阅用的是 createMqttAccount 返回的 username/password 与 uid，
  // 不依赖 accessToken。若把 accessToken 放进依赖，每次续期都会断开已在线 MQTT
  // 再重连一次；这里只在登录账号（uid）变化时重建订阅。
  }, [session.kind === 'active' ? session.session.uid : null, loadVehicleAndConnect]);

  // 同一账号续期不重建 MQTT，但首次 myVehicles 失败时要在新 token 下补拉车辆，
  // 否则出地库后仍会永久停在“正在读取车辆信息…”。
  useEffect(() => {
    if (session.kind !== 'active') return;
    retryVehicleLoad();
  }, [session.kind === 'active' ? session.session.accessToken : null, retryVehicleLoad]);

  // 网络恢复是地库/断网冷启动最主要的恢复时机；已加载车辆时 retry 会直接返回。
  useEffect(() => onNetworkChange((e) => {
    if (e.available) retryVehicleLoad();
  }), [retryVehicleLoad]);

  const refresh = useMemo(
    () => async () => {
      const t0 = Date.now();
      const s = await carLink.readStatus();
      setLatency(Date.now() - t0);
      if (s) setStatus(s);
    },
    [],
  );

  /**
   * 前后台分工（用户已确认）：前台保持连接，退到后台释放连接、只跑扫描。
   * AppState 是唯一可靠的前后台信号；息屏时 RN 定时器会停，这里只做一次性切换。
   */
  useEffect(() => {
    void bleLink.setForeground(true);
    const sub = AppState.addEventListener('change', (next) => {
      // 前后台切换是解锁快慢的关键变量（前台不扫、后台才扫），必须落盘。
      bleLink.logUserAction(`appstate ${next}`);
      void bleLink.setForeground(next === 'active');
      // 系统会在进后台后掐断 MQTT 长连接（断开原因实测是 socket 的
      // "software caused connection abort"）。后台期间没有重连时机，回到前台
      // 必须补一次，否则用户看到的是「连接断开」而所有云端车控都发不出去。
      if (next === 'active') {
        void carLink.resume();
        retryVehicleLoad();
        // 回到前台补一次组件重画：后台期间组件上的「执行中…」可能已经过期。
        void native.refreshWidgets().catch(() => 0);
      }
    });
    return () => sub.remove();
  }, [retryVehicleLoad]);

  const toggleProximity = (enabled: boolean) => {
    // 手动操作必须落盘：排查「功能为什么会关着」时，只有记录能证明是谁在什么时候关的。
    void bleLink.logUserAction(`toggle proximity=${enabled}`);
    setProximityEnabled(enabled);
    native.storageSet(StorageKey.proximity, enabled ? '1' : '0').catch(() => {});
    void bleLink.setProximityEnabled(enabled).catch((error) => {
      console.warn('[shell] 靠近自动解闭锁切换失败:', error instanceof Error ? error.message : String(error));
    });
  };

  /**
   * 详细日志开关。落盘到 StorageKey.proximityVerboseLog，重启后保持。
   * 打开后每轮 RSSI 与状态切换都会写进日志文件（外部私有目录，adb pull 可取）。
   */
  const changeVerboseLog = (enabled: boolean) => {
    // ref 必须一起改：subscribeStatus 的回调建在只依赖登录账号 uid 的 effect 里，
    // 它读的是 ref 而不是 state。漏掉这一行，用户在设置页打开开关后 ref 仍为 false，
    // `vehicle-state` 诊断行一条都不会写（2024-01-24 到 01-27 全程如此，而同期
    // `ble: s=` 有 26205 条，证明开关本身是生效的）。
    verboseLogRef.current = enabled;
    setVerboseLog(enabled);
    bleLink.setVerboseLog(enabled);
    native.storageSet(StorageKey.proximityVerboseLog, enabled ? '1' : '0').catch(() => {});
  };

  const saveProximity = (calibration: ProximityCalibration | null, rules: ProximitySuppression) => {
    if (calibration) {
      bleLink.applyCalibration(calibration);
      native.storageSet(StorageKey.proximityCalibration, bleLink.serializeCalibration(calibration)).catch(() => {});
      setThresholds(bleLink.currentThresholds());
    }
    bleLink.setSuppression(rules);
    setSuppression(rules);
    native.storageSet(StorageKey.proximitySuppression, serializeSuppression(rules)).catch(() => {});
    setCalibrationVisible(false);
    setSuppressionVisible(false);
  };

  const suppressionSummary = (() => {
    const wifi = suppression.wifiSsids.length;
    const places = suppression.places.length;
    if (wifi === 0 && places === 0) return '未设置例外，任何 WiFi 与地点都会触发。';
    if (wifi > 0 && places > 0) return `已在 ${wifi} 个 WiFi、${places} 个地点附近停用。`;
    if (wifi > 0) return `已在 ${wifi} 个 WiFi 下停用。`;
    return `已在 ${places} 个地点附近停用。`;
  })();

  const saveQuickCommands = (ids: CustomCommandId[]) => {
    setQuickCommands(ids);
    setSheetVisible(false);
    // 必须先写完再重画：两条都是异步原生命令，并发发出去时重画可能先到，组件读到的
    // 还是旧键位（表现：改完键位桌面没变，要再点一次才生效）。
    void native.storageSet(StorageKey.quickCommands, JSON.stringify(ids))
      .then(() => native.refreshWidgets())
      .catch(() => {});
  };

  // 车况到了之后，把用不了的键位从配置里换掉并写回存储：桌面组件读的是同一份配置，
  // 不写回的话组件上会留一个点了只会失败的键位。
  const caps = vehicle ? vehicleCapabilities(vehicle, status) : null;
  useEffect(() => {
    if (!caps || !status) return;
    const fixed = quickCommandsForVehicle(quickCommands, caps);
    if (fixed.length === 4 && fixed.some((id, index) => id !== quickCommands[index])) {
      setQuickCommands(fixed);
      void native.storageSet(StorageKey.quickCommands, JSON.stringify(fixed))
        .then(() => native.refreshWidgets())
        .catch(() => {});
    }
  }, [caps, status, quickCommands]);

  const themed = themeVars(scheme);

  if (session.kind === 'loading') {
    return (
      <View style={[themed, { flex: 1 }]} className="bg-background items-center justify-center">
        <SpinnerIcon />
      </View>
    );
  }

  if (session.kind === 'anonymous' || session.kind === 'relogin') {
    return (
      <View style={[themed, { flex: 1, paddingTop: insets.top }]} className="bg-background">
        <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />
        {session.kind === 'relogin' ? (
          <View className="w-full flex-row items-center px-4 py-2.5 bg-error-container border-b border-hairline">
            <Text className="flex-1 text-[12px] font-body font-medium text-on-error-container" numberOfLines={2}>
              {`登录已失效，请重新登录（${session.reason}）`}
            </Text>
          </View>
        ) : null}
        <LoginScreen />
      </View>
    );
  }

  const plateNo = vehicle?.plateNo || '—';
  const modelName = (vehicle && vehicleModelLabel(vehicle)) || '—';
  const vehicleLabel = `${modelName} · ${plateNo}`;

  return (
    <View style={[themed, { flex: 1, paddingTop: insets.top }]} className="bg-background">
      <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />
      <TopBar
        vehicleLabel={vehicleLabel}
        online={link === 'online'}
        bluetoothState={bluetoothConnected ? 'connected' : bluetoothReady ? 'ready' : 'off'}
        onRefresh={refresh}
      />

      {link === 'offline' && vehicle ? (
        <OfflineBanner
          onRetry={() => {
            void carLink.connect(vehicle.vin, session.session.uid);
          }}
        />
      ) : null}
      {unsupported ? (
        <View className="mx-5 mb-2 rounded-box bg-surface-container-highest px-4 py-2.5">
          <Text className="text-[12px] font-body text-on-surface">{`${unsupported} 暂不可用`}</Text>
        </View>
      ) : null}

      <View className="flex-1">
        {!vehicle ? (
          <View className="flex-1 items-center justify-center gap-2">
            <SpinnerIcon />
            <Text className="text-[14px] text-on-surface-variant">正在读取车辆信息…</Text>
          </View>
        ) : tab === 'control' ? (
          <ControlScreen
            vehicle={vehicle}
            status={status}
            bottomInset={52 + insets.bottom + 12}
            quickCommands={quickCommands}
            onCustomize={() => setSheetVisible(true)}
            onUnsupported={setUnsupported}
            onRemoteView={() => setRemoteViewVisible(true)}
            onSummon={() => setSummonVisible(true)}
            onConnectCharger={() => setChargerVisible(true)}
            onOpenClimate={() => setClimateVisible(true)}
            onOpenBodySecurity={(section) => {
              setBodySection(section);
              setBodyVisible(true);
            }}
            // 车主判定不能依赖 myVehicles 的 ownerInfo：真机实测该账号
            // ownerInfo 恒为 null（子账号反而有值），拿它比对会把车主本人判成非车主。
            // 用 userinfoMask 的账号类型：车主本人 type=1，被分享子账号 type=4（均实测）。
            isOwner={profile !== null && profile.type === 1}
          />
        ) : tab === 'status' ? (
          <StatusScreen status={status} bottomInset={52 + insets.bottom + 12} />
        ) : (
          <SettingsScreen
            bottomInset={52 + insets.bottom + 12}
            session={session.session}
            vehicle={vehicle}
            profile={profile}
            linkState={link}
            latencyMs={latency ?? carLink.latencyMs}
            mqttExpireAt={carLink.credentialsExpireAt}
            theme={theme}
            onThemeChange={setTheme}
            onReconnect={() => carLink.connect(vehicle.vin, session.session.uid)}
            onLogout={() => sessionStore.logout()}
            versionName={updater.version?.versionName ?? '—'}
            versionCode={updater.version?.versionCode}
            update={updater.state}
            onCheckUpdate={updater.check}
            onDownload={updater.download}
            proximityEnabled={proximityEnabled}
            onProximityChange={toggleProximity}
            thresholds={thresholds}

            bluetoothReady={materialsReady}
            onUnsupported={setUnsupported}
            suppressionSummary={suppressionSummary}
            onEditSuppression={() => setSuppressionVisible(true)}
            verboseLog={verboseLog}
            onVerboseLogChange={changeVerboseLog}
            onRecalibrate={() => setCalibrationVisible(true)}
          />
        )}
      </View>

      <BottomNav active={tab} onChange={setTab} insetBottom={insets.bottom} />
      <CustomCommandSheet
        visible={sheetVisible}
        selected={quickCommands}
        unavailable={caps ? unavailableQuickCommands(caps) : []}
        onCancel={() => setSheetVisible(false)}
        onSave={saveQuickCommands}
      />
      <RemoteViewSheet
        visible={remoteViewVisible}
        onClose={() => setRemoteViewVisible(false)}
        isOwner={profile !== null && profile.type === 1}
      />
      {vehicle ? (
        <>
          <ClimateControlSheet
            visible={climateVisible}
            onClose={() => setClimateVisible(false)}
            vehicle={vehicle}
            status={status}
          />
          <BodySecuritySheet
            visible={bodyVisible}
            onClose={() => setBodyVisible(false)}
            vehicle={vehicle}
            status={status}
            initialSection={bodySection}
          />
        </>
      ) : null}
      <StraightSummonSheet
        visible={summonVisible}
        onClose={() => setSummonVisible(false)}
        bluetoothConnected={bluetoothConnected}
      />
      <ConnectChargerSheet
        visible={chargerVisible}
        onClose={() => setChargerVisible(false)}
        onChargingSettled={() => {
          // 命令成功后只关弹窗。车辆数据仍由 MQTT 订阅推送驱动，不强制查询：
          // 主动 readStatus 会让车端先推一条查询前的旧快照，再回本次查询的完整回执，
          // 界面会先对后错地翻一次（实测「启动充电后迟迟不变为充电中，重启才正常」）。
          setChargerVisible(false);
        }}
      />
      <ProximityCalibrationSheet
        visible={calibrationVisible || suppressionVisible}
        focus={suppressionVisible ? 'suppression' : 'calibration'}
        current={{ nearRssi: thresholds.nearRssi }}
        rules={suppression}
        onCancel={() => {
          setCalibrationVisible(false);
          setSuppressionVisible(false);
        }}
        onSave={saveProximity}
      />
    </View>
  );
}

let lastStatusShape = '';
/** 只输出字段名树，不输出任何数值。 */
function logStatusShape(status: VehicleStatus | null): void {
  if (!status?.instant) return;
  const lines: string[] = [];
  for (const [domain, value] of Object.entries(status.instant)) {
    if (value && typeof value === 'object') {
      lines.push(`${domain}: ${Object.keys(value).sort().join(',')}`);
    } else {
      lines.push(`${domain}: <${typeof value}>`);
    }
  }
  const shape = lines.sort().join(' | ');
  if (shape === lastStatusShape) return;
  lastStatusShape = shape;
  xpLog('shape', shape, 'i');
}
