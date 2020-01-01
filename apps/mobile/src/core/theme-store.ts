/**
 * 主题状态的最小实现：模块级单一状态 + 订阅集合。
 *
 * 不依赖 React Native，便于单测。`theme.ts` 负责注入存储、系统外观与订阅；
 * 组件只通过 `useThemeMode` / `usePalette` 读取，因此所有常驻 Modal 与键帽
 * 都会在同一刻收到切换通知，不需要各自读存储或注册原生监听。
 */
export type ThemeMode = 'system' | 'light' | 'dark';
export type Scheme = 'light' | 'dark';

export interface ThemeStoreDeps {
  getSystemScheme: () => Scheme;
  loadMode: () => Promise<ThemeMode | null>;
  saveMode: (mode: ThemeMode) => void;
  subscribeSystem: (listener: () => void) => () => void;
}

export interface ThemeStore {
  init: () => void;
  getMode: () => ThemeMode;
  getScheme: () => Scheme;
  setMode: (mode: ThemeMode) => void;
  subscribe: (listener: () => void) => () => void;
}

export function resolveScheme(mode: ThemeMode, system: Scheme): Scheme {
  return mode === 'system' ? system : mode;
}

export function createThemeStore(deps: ThemeStoreDeps): ThemeStore {
  let mode: ThemeMode = 'system';
  let scheme: Scheme = resolveScheme('system', deps.getSystemScheme());
  const listeners = new Set<() => void>();
  let initialized = false;

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const init = () => {
    if (initialized) return;
    initialized = true;
    deps
      .loadMode()
      .then((saved) => {
        if (!saved) return;
        mode = saved;
        scheme = resolveScheme(saved, deps.getSystemScheme());
        emit();
      })
      .catch(() => {});
    deps.subscribeSystem(() => {
      if (mode !== 'system') return;
      scheme = deps.getSystemScheme();
      emit();
    });
  };

  return {
    init,
    getMode: () => mode,
    getScheme: () => scheme,
    setMode: (next) => {
      mode = next;
      scheme = resolveScheme(next, deps.getSystemScheme());
      deps.saveMode(next);
      emit();
    },
    subscribe: (listener) => {
      init();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
