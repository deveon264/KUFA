import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AppState, Linking } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  PUSH_TOKEN_STORAGE_KEY,
  type PushPermissionStatus,
  getExpoPushTokenIfGranted,
  getPushPermissionStatus,
  recordPermissionEvent,
  registerPushTokenWithServer,
  requestPushPermissionAndGetToken,
} from "@/lib/pushNotifications";
import { useAuth } from "@/context/AuthContext";

const EXPLAINER_SHOWN_STORAGE_KEY = "kufa_notif_explainer_shown_v1";

interface NotificationPermissionContextValue {
  /** Current OS permission status. `null` while unknown / loading. */
  status: PushPermissionStatus | null;
  /** Whether we've shown the explainer to this user/install at least once. */
  explainerShown: boolean;
  /** Whether the explainer modal is currently open. */
  explainerVisible: boolean;
  /** Whether a permission request is in flight. */
  busy: boolean;
  /**
   * Trigger the enable flow.
   *
   * - granted   → no-op
   * - undetermined → open the explainer
   * - denied    → open the OS settings (user has to flip the switch)
   * - unsupported → no-op
   */
  promptEnable: () => Promise<void>;
  /** Manually open the explainer (e.g. from Settings). */
  openExplainer: () => void;
  /** Dismiss the explainer without granting. Marks it as shown. */
  dismissExplainer: () => Promise<void>;
  /** Confirm from the explainer → request OS permission. */
  confirmEnable: () => Promise<void>;
  /** Refresh status from the OS (e.g. after returning from Settings). */
  refreshStatus: () => Promise<void>;
  /** Open the OS-level app settings page. */
  openSystemSettings: () => Promise<void>;
}

const NotificationPermissionContext =
  createContext<NotificationPermissionContextValue | null>(null);

export function NotificationPermissionProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, token } = useAuth();
  const [status, setStatus] = useState<PushPermissionStatus | null>(null);
  const [explainerShown, setExplainerShown] = useState<boolean>(false);
  // Tracks whether we've finished reading the explainer-shown flag from
  // AsyncStorage. We MUST NOT make any "should we auto-show?" decisions
  // until this is true, otherwise the default `false` value can cause us
  // to re-show the explainer to a returning user before storage hydrates.
  const [explainerStateLoaded, setExplainerStateLoaded] =
    useState<boolean>(false);
  const [explainerVisible, setExplainerVisible] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);

  // Avoid re-running the silent-register flow for the same user multiple
  // times within a single app session.
  const lastSilentRegisterUserIdRef = useRef<number | null>(null);
  // Avoid re-prompting the same user multiple times within a session even
  // if the storage write hasn't landed yet.
  const promptedThisSessionRef = useRef<boolean>(false);

  // Load the explainer-shown flag once on mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(EXPLAINER_SHOWN_STORAGE_KEY);
        if (cancelled) return;
        setExplainerShown(raw === "1");
      } catch {
        // ignore — assume not shown
      } finally {
        if (!cancelled) setExplainerStateLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshStatus = useCallback(async () => {
    const next = await getPushPermissionStatus();
    setStatus(next);
  }, []);

  // Initial status read + refresh whenever the app returns to foreground
  // (so we pick up changes the user made in OS settings).
  useEffect(() => {
    void refreshStatus();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void refreshStatus();
      }
    });
    return () => {
      sub.remove();
    };
  }, [refreshStatus]);

  // When we have a logged-in user AND we know the permission status, do
  // one of three things:
  //  - granted     → silently fetch the token and register it server-side
  //  - undetermined & !explainerShown → show the in-app explainer
  //  - denied / explainerShown / unsupported → do nothing automatically
  useEffect(() => {
    if (!user || !token) {
      lastSilentRegisterUserIdRef.current = null;
      promptedThisSessionRef.current = false;
      return;
    }
    if (status === null) return;

    if (status === "granted") {
      if (lastSilentRegisterUserIdRef.current === user.id) return;
      lastSilentRegisterUserIdRef.current = user.id;

      let cancelled = false;
      (async () => {
        try {
          const expoToken = await getExpoPushTokenIfGranted();
          if (cancelled || !expoToken) return;
          await registerPushTokenWithServer(expoToken);
          await AsyncStorage.setItem(PUSH_TOKEN_STORAGE_KEY, expoToken);
        } catch (err) {
          console.warn("Push token registration failed:", err);
        }
      })();

      return () => {
        cancelled = true;
      };
    }

    // Wait until we've actually read the explainer-shown flag from storage
    // before deciding whether to auto-show. Otherwise the default `false`
    // value can race ahead of hydration and re-prompt a returning user.
    if (
      explainerStateLoaded &&
      status === "undetermined" &&
      !explainerShown &&
      !promptedThisSessionRef.current &&
      !explainerVisible
    ) {
      promptedThisSessionRef.current = true;
      setExplainerVisible(true);
      void recordPermissionEvent("explainer_shown");
    }
  }, [user, token, status, explainerShown, explainerStateLoaded, explainerVisible]);

  const markExplainerShown = useCallback(async () => {
    setExplainerShown(true);
    try {
      await AsyncStorage.setItem(EXPLAINER_SHOWN_STORAGE_KEY, "1");
    } catch {
      // ignore — worst case it shows again next launch
    }
  }, []);

  const dismissExplainer = useCallback(async () => {
    setExplainerVisible(false);
    void recordPermissionEvent("explainer_decline");
    await markExplainerShown();
  }, [markExplainerShown]);

  const openSystemSettings = useCallback(async () => {
    try {
      await Linking.openSettings();
    } catch (err) {
      console.warn("[push] failed to open settings:", err);
    }
  }, []);

  const confirmEnable = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    // Fire the "user accepted the in-app explainer" event before we open
    // the OS dialog so we can measure the explainer→OS-prompt funnel.
    // We only fire it when the call originates from the explainer being
    // visible — direct calls from Settings (where the user has already
    // dismissed the explainer once) shouldn't double-count.
    if (explainerVisible) {
      void recordPermissionEvent("explainer_accept");
    }
    try {
      const result = await requestPushPermissionAndGetToken();
      setStatus(result.status);
      // Record the OS-level outcome separately — some users still tap
      // "Don't allow" at the system dialog.
      if (result.status === "granted") {
        void recordPermissionEvent("os_granted");
      } else if (result.status === "denied") {
        void recordPermissionEvent("os_denied");
      } else if (result.status === "undetermined") {
        void recordPermissionEvent("os_undetermined");
      }
      if (result.status === "granted" && result.token) {
        await registerPushTokenWithServer(result.token);
        await AsyncStorage.setItem(PUSH_TOKEN_STORAGE_KEY, result.token);
        if (user) lastSilentRegisterUserIdRef.current = user.id;
      }
    } finally {
      await markExplainerShown();
      setExplainerVisible(false);
      setBusy(false);
    }
  }, [busy, explainerVisible, markExplainerShown, user]);

  const openExplainer = useCallback(() => {
    // Explainer is shown at most once per install. If we've already shown
    // it (and the user dismissed), don't open it again — callers should
    // fall back to the direct OS prompt instead.
    if (explainerShown) return;
    promptedThisSessionRef.current = true;
    setExplainerVisible(true);
    void recordPermissionEvent("explainer_shown");
  }, [explainerShown]);

  const promptEnable = useCallback(async () => {
    const current = status ?? (await getPushPermissionStatus());
    if (current !== status) setStatus(current);
    if (current === "granted" || current === "unsupported") return;
    if (current === "denied") {
      await openSystemSettings();
      return;
    }
    // current === "undetermined"
    if (explainerShown) {
      // The user already saw the explainer once and chose "Not now" — they
      // are now explicitly asking to enable from Settings, so go straight
      // to the OS dialog rather than re-showing the explainer.
      await confirmEnable();
      return;
    }
    openExplainer();
  }, [status, explainerShown, openExplainer, openSystemSettings, confirmEnable]);

  const value: NotificationPermissionContextValue = {
    status,
    explainerShown,
    explainerVisible,
    busy,
    promptEnable,
    openExplainer,
    dismissExplainer,
    confirmEnable,
    refreshStatus,
    openSystemSettings,
  };

  return (
    <NotificationPermissionContext.Provider value={value}>
      {children}
    </NotificationPermissionContext.Provider>
  );
}

export function useNotificationPermission(): NotificationPermissionContextValue {
  const ctx = useContext(NotificationPermissionContext);
  if (!ctx) {
    throw new Error(
      "useNotificationPermission must be used within NotificationPermissionProvider",
    );
  }
  return ctx;
}
