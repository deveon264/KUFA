type AppStateListener = (state: "active" | "background" | "inactive") => void;

const appStateListeners = new Set<AppStateListener>();

export const Platform = {
  OS: "ios" as "ios" | "android" | "web",
  select: <T,>(spec: { ios?: T; android?: T; web?: T; default?: T }): T | undefined =>
    spec[Platform.OS] ?? spec.default,
};

export const AppState = {
  currentState: "active" as "active" | "background" | "inactive",
  addEventListener(_event: "change", listener: AppStateListener) {
    appStateListeners.add(listener);
    return {
      remove() {
        appStateListeners.delete(listener);
      },
    };
  },
};

export const Linking = {
  openSettings: async () => {},
  openURL: async () => {},
};

export function __resetReactNative(): void {
  appStateListeners.clear();
  Platform.OS = "ios";
  AppState.currentState = "active";
}

export default {
  Platform,
  AppState,
  Linking,
};
