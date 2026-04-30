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
  type ExplainerContextualTrigger,
  type ExplainerState,
  type PushPermissionStatus,
  canShowExplainerNow,
  getExpoPushTokenIfGranted,
  getPushPermissionStatus,
  loadExplainerState,
  recordPermissionEvent,
  registerPushTokenWithServer,
  requestPushPermissionAndGetToken,
  saveExplainerState,
} from "@/lib/pushNotifications";
import { useAuth } from "@/context/AuthContext";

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
  /**
   * Re-show the explainer at a high-intent "aha" moment (first listing,
   * first chat message, …). Only fires once per trigger per install, only
   * when permission is still `undetermined`, only when we haven't hit the
   * per-install cap, and only when the cooldown since the last prompt has
   * elapsed. Safe to call unconditionally from product flows.
   */
  triggerContextualPrompt: (
    trigger: ExplainerContextualTrigger,
  ) => Promise<void>;
}

const NotificationPermissionContext =
  createContext<NotificationPermissionContextValue | null>(null);

const INITIAL_EXPLAINER_STATE: ExplainerState = {
  shownCount: 0,
  lastShownAt: null,
  triggers: {},
};

export function NotificationPermissionProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, token } = useAuth();
  const [status, setStatus] = useState<PushPermissionStatus | null>(null);
  const [explainerState, setExplainerState] = useState<ExplainerState>(
    INITIAL_EXPLAINER_STATE,
  );
  // Tracks whether we've finished reading the explainer state from
  // AsyncStorage. We MUST NOT make any "should we auto-show?" decisions
  // until this is true, otherwise the default empty state can cause us
  // to re-show the explainer to a returning user before storage hydrates.
  const [explainerStateLoaded, setExplainerStateLoaded] =
    useState<boolean>(false);
  const [explainerVisible, setExplainerVisible] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);

  // Mirror of `explainerState` for use inside callbacks that fire across
  // async boundaries (e.g. `triggerContextualPrompt`) so they always read
  // the most recent value, not a captured stale one.
  const explainerStateRef = useRef<ExplainerState>(INITIAL_EXPLAINER_STATE);
  useEffect(() => {
    explainerStateRef.current = explainerState;
  }, [explainerState]);

  // Avoid re-running the silent-register flow for the same user multiple
  // times within a single app session.
  const lastSilentRegisterUserIdRef = useRef<number | null>(null);
  // Avoid re-prompting the same user multiple times within a session even
  // if the storage write hasn't landed yet.
  const promptedThisSessionRef = useRef<boolean>(false);

  const explainerShown = explainerState.shownCount > 0;

  // Load the explainer state once on mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const loaded = await loadExplainerState();
      if (cancelled) return;
      setExplainerState(loaded);
      setExplainerStateLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const updateExplainerState = useCallback(
    (mutator: (prev: ExplainerState) => ExplainerState) => {
      setExplainerState((prev) => {
        const next = mutator(prev);
        if (next === prev) return prev;
        explainerStateRef.current = next;
        void saveExplainerState(next);
        return next;
      });
    },
    [],
  );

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
  //  - undetermined & shownCount === 0 → show the in-app explainer once
  //    on first install (contextual re-prompts after that are driven by
  //    `triggerContextualPrompt`, not this effect)
  //  - denied / already-shown / unsupported → do nothing automatically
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

    // Wait until we've actually read the explainer state from storage
    // before deciding whether to auto-show. Otherwise the default empty
    // state can race ahead of hydration and re-prompt a returning user.
    if (
      explainerStateLoaded &&
      status === "undetermined" &&
      explainerState.shownCount === 0 &&
      !promptedThisSessionRef.current &&
      !explainerVisible
    ) {
      promptedThisSessionRef.current = true;
      setExplainerVisible(true);
      void recordPermissionEvent("explainer_shown");
    }
  }, [
    user,
    token,
    status,
    explainerState.shownCount,
    explainerStateLoaded,
    explainerVisible,
  ]);

  const recordExplainerShown = useCallback(() => {
    updateExplainerState((prev) => ({
      ...prev,
      shownCount: prev.shownCount + 1,
      lastShownAt: Date.now(),
    }));
  }, [updateExplainerState]);

  const dismissExplainer = useCallback(async () => {
    setExplainerVisible(false);
    void recordPermissionEvent("explainer_decline");
    recordExplainerShown();
  }, [recordExplainerShown]);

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
      recordExplainerShown();
      setExplainerVisible(false);
      setBusy(false);
    }
  }, [busy, explainerVisible, recordExplainerShown, user]);

  const openExplainer = useCallback(() => {
    // Once we've already shown the explainer to this install, callers
    // (Settings) should fall back to the direct OS prompt rather than
    // re-showing the modal. Contextual re-prompts go through
    // `triggerContextualPrompt`, which has its own gating.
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

  const triggerContextualPrompt = useCallback(
    async (trigger: ExplainerContextualTrigger) => {
      // Wait for storage hydration so we don't double-fire a trigger.
      if (!explainerStateLoaded) return;

      const current = explainerStateRef.current;
      if (current.triggers[trigger]) return;

      const burnTrigger = () => {
        updateExplainerState((prev) => {
          if (prev.triggers[trigger]) return prev;
          return {
            ...prev,
            triggers: { ...prev.triggers, [trigger]: true },
          };
        });
      };

      // Permission must still be undetermined; if the user already
      // granted / denied / is on a platform without push, there's nothing
      // for the explainer to do — burn the trigger so we never re-attempt.
      const liveStatus = await getPushPermissionStatus();
      if (liveStatus !== status) setStatus(liveStatus);
      if (liveStatus !== "undetermined") {
        burnTrigger();
        return;
      }

      // Soft-blocked: cap reached, cooldown still in effect, the
      // explainer is already on screen, or we already prompted earlier
      // in this session. Do NOT burn the trigger — leave the intent
      // armed so the *next* qualifying action (the user's next listing
      // post or message send, in a future session / after cooldown
      // elapses) gets the prompt. Burning here would silently waste the
      // re-engagement opportunity, which is exactly what this feature
      // exists to prevent.
      if (
        !canShowExplainerNow(current) ||
        explainerVisible ||
        promptedThisSessionRef.current
      ) {
        return;
      }

      // Eligible: open the explainer and consume the trigger.
      promptedThisSessionRef.current = true;
      burnTrigger();
      setExplainerVisible(true);
    },
    [
      explainerStateLoaded,
      explainerVisible,
      status,
      updateExplainerState,
    ],
  );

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
    triggerContextualPrompt,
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
