/**
 * 主题：亮/暗两套 CSS 变量 + 用户偏好。
 *
 * 组件里只写 `bg-surface` 这类语义类，取值由根节点注入的 `--c-*` 变量决定；
 * 切换主题 = 换一组变量，不重写任何 className。取值在 `colors.ts`。
 *
 * 状态放在模块级 store（`theme-store.ts`）：存储只读一次、系统外观只监听一次，
 * 所有页面、常驻 Modal 与键帽共享同一份订阅，切换时同步刷新。
 */
import { useSyncExternalStore } from 'react';
import { Appearance } from 'react-native';
import { vars } from 'nativewind';
import { DARK_COLORS, LIGHT_COLORS, toVars } from './colors';
import { native, StorageKey } from './native';
import { createThemeStore, type Scheme, type ThemeMode } from './theme-store';

export type { Scheme, ThemeMode } from './theme-store';
export { resolveScheme } from './theme-store';

const LIGHT_VARS = toVars(LIGHT_COLORS);
const DARK_VARS = toVars(DARK_COLORS);

/**
 * 根节点用的 style：把对应的一套变量注入进去。
 *
 * 返回的对象必须**原样**传给 `style`（或放进 style 数组），不能展开成普通对象：
 * NativeWind 把变量元数据挂在 WeakMap 上，键就是这个对象的引用，`{ ...vars }`
 * 会得到一个空对象，所有 `--c-*` 变量随之消失（表现为全页面无配色、边框变黑）。
 */
export function themeVars(scheme: Scheme) {
  return scheme === 'dark' ? DARK_STYLE : LIGHT_STYLE;
}

const LIGHT_STYLE = vars(LIGHT_VARS);
const DARK_STYLE = vars(DARK_VARS);

const store = createThemeStore({
  getSystemScheme: () => (Appearance.getColorScheme() === 'dark' ? 'dark' : 'light'),
  loadMode: async () => {
    const saved = await native.storageGet(StorageKey.theme);
    return saved === 'system' || saved === 'light' || saved === 'dark' ? saved : null;
  },
  saveMode: (mode) => {
    native.storageSet(StorageKey.theme, mode).catch(() => {});
  },
  subscribeSystem: (listener) => {
    const sub = Appearance.addChangeListener(listener);
    return () => sub.remove();
  },
});

/** 当前主题模式、切换函数与生效亮暗。 */
export function useThemeMode(): [ThemeMode, (mode: ThemeMode) => void, Scheme] {
  const mode = useSyncExternalStore(store.subscribe, store.getMode);
  const scheme = useSyncExternalStore(store.subscribe, store.getScheme);
  return [mode, store.setMode, scheme];
}

/** 当前生效的亮暗，供只需要 scheme 的硬件质感组件使用。 */
export function useScheme(): Scheme {
  return useSyncExternalStore(store.subscribe, store.getScheme);
}

/** 当前色板：动态颜色统一走 `style={{ color: palette.xxx }}`，不拼 className。 */
export function usePalette() {
  const scheme = useSyncExternalStore(store.subscribe, store.getScheme);
  return scheme === 'dark' ? DARK_COLORS : LIGHT_COLORS;
}
