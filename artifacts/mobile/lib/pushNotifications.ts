import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  recordNotificationPermissionEvent,
  registerPushToken as registerPushTokenApi,
  unregisterPushToken as unregisterPushTokenApi,
} from "@workspace/api-client-react";
import type { RecordNotificationPermissionEventRequestEventType } from "@workspace/api-client-react";

let handlerConfigured = false;
let androidChannelConfigured = false;

export const PUSH_TOKEN_STORAGE_KEY = "kufa_push_token";

/**
 * Storage / configuration for the in-app notification explainer.
 *
 * We re-prompt users at high-intent "aha" moments (their first listing,
 * their first chat message) — but never more than `MAX_EXPLAINER_PROMPTS`
 * times total per install, and never closer than `EXPLAINER_COOLDOWN_DAYS`
 * apart, so we don't nag.
 */
export const EXPLAINER_STATE_STORAGE_KEY = "kufa_notif_explainer_state_v1";
/**
 * Legacy boolean flag used before contextual re-prompts existed. Kept here
 * so we can migrate returning users into the new state object without
 * re-prompting them on next launch.
 */
export const LEGACY_EXPLAINER_SHOWN_STORAGE_KEY = "kufa_notif_explainer_shown_v1";

export const MAX_EXPLAINER_PROMPTS = 3;
export const EXPLAINER_COOLDOWN_DAYS = 7;
export const EXPLAINER_COOLDOWN_MS =
  EXPLAINER_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;

export type ExplainerContextualTrigger = "firstListing" | "firstMessage";

export interface ExplainerState {
  /** How many times we've shown the explainer to this install. */
  shownCount: number;
  /** Epoch ms of the last time the explainer was shown, or null if never. */
  lastShownAt: number | null;
  /** Which contextual triggers have already been spent on this install. */
  triggers: Partial<Record<ExplainerContextualTrigger, boolean>>;
}

const DEFAULT_EXPLAINER_STATE: ExplainerState = {
  shownCount: 0,
  lastShownAt: null,
  triggers: {},
};

function normalizeExplainerState(raw: unknown): ExplainerState {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_EXPLAINER_STATE };
  const obj = raw as Partial<ExplainerState>;
  const triggersRaw =
    obj.triggers && typeof obj.triggers === "object" ? obj.triggers : {};
  const triggers: ExplainerState["triggers"] = {};
  if (triggersRaw.firstListing) triggers.firstListing = true;
  if (triggersRaw.firstMessage) triggers.firstMessage = true;
  return {
    shownCount:
      typeof obj.shownCount === "number" && obj.shownCount >= 0
        ? Math.floor(obj.shownCount)
        : 0,
    lastShownAt:
      typeof obj.lastShownAt === "number" && Number.isFinite(obj.lastShownAt)
        ? obj.lastShownAt
        : null,
    triggers,
  };
}

/**
 * Read the persisted explainer state. Migrates from the legacy boolean
 * flag (`kufa_notif_explainer_shown_v1`) when present so users who already
 * dismissed the prompt aren't re-shown it on next launch.
 */
export async function loadExplainerState(): Promise<ExplainerState> {
  try {
    const raw = await AsyncStorage.getItem(EXPLAINER_STATE_STORAGE_KEY);
    if (raw) {
      try {
        return normalizeExplainerState(JSON.parse(raw));
      } catch {
        // Corrupt JSON — fall through to default / legacy migration.
      }
    }
    const legacy = await AsyncStorage.getItem(LEGACY_EXPLAINER_SHOWN_STORAGE_KEY);
    if (legacy === "1") {
      // We don't know exactly when the user last saw the explainer, but
      // we know it was *some* time before they upgraded to this build.
      // Anchor `lastShownAt` to migration time so the contextual
      // re-prompt cooldown still applies — better to wait a few extra
      // days than to immediately re-prompt a returning user the moment
      // they post their next listing.
      const migrated: ExplainerState = {
        shownCount: 1,
        lastShownAt: Date.now(),
        triggers: {},
      };
      try {
        await AsyncStorage.setItem(
          EXPLAINER_STATE_STORAGE_KEY,
          JSON.stringify(migrated),
        );
        await AsyncStorage.removeItem(LEGACY_EXPLAINER_SHOWN_STORAGE_KEY);
      } catch {
        // ignore — we'll re-attempt next read
      }
      return migrated;
    }
  } catch (err) {
    console.warn("[push] failed to load explainer state:", err);
  }
  return { ...DEFAULT_EXPLAINER_STATE };
}

export async function saveExplainerState(state: ExplainerState): Promise<void> {
  try {
    await AsyncStorage.setItem(
      EXPLAINER_STATE_STORAGE_KEY,
      JSON.stringify(state),
    );
  } catch (err) {
    console.warn("[push] failed to persist explainer state:", err);
  }
}

/**
 * Whether the explainer is allowed to be shown again at this moment given
 * the recorded state — i.e. we haven't hit the per-install cap, and the
 * minimum gap since the last prompt has elapsed.
 */
export function canShowExplainerNow(
  state: ExplainerState,
  now: number = Date.now(),
): boolean {
  if (state.shownCount >= MAX_EXPLAINER_PROMPTS) return false;
  if (state.lastShownAt === null) return true;
  return now - state.lastShownAt >= EXPLAINER_COOLDOWN_MS;
}

export type PushPermissionStatus =
  | "granted"
  | "denied"
  | "undetermined"
  | "unsupported";

/**
 * Configure how foreground notifications are presented and ensure we have
 * an Android notification channel for chat messages. Safe to call multiple
 * times.
 */
export async function configurePushNotifications(): Promise<void> {
  if (!handlerConfigured) {
    handlerConfigured = true;
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        // Apply the push payload's `badge` count to the app icon even when
        // the notification arrives while the app is in the foreground.
        shouldSetBadge: true,
      }),
    });
  }

  if (Platform.OS === "android" && !androidChannelConfigured) {
    androidChannelConfigured = true;
    try {
      await Notifications.setNotificationChannelAsync("messages", {
        name: "Messages",
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: "#F49B4D",
        sound: "default",
      });
      await Notifications.setNotificationChannelAsync("default", {
        name: "Updates",
        importance: Notifications.AndroidImportance.DEFAULT,
        vibrationPattern: [0, 200, 200, 200],
        lightColor: "#F49B4D",
        sound: "default",
      });
    } catch (err) {
      console.warn("[push] failed to set Android channel:", err);
    }
  }
}

function isPushSupportedDevice(): boolean {
  if (Platform.OS === "web") return false;
  if (!Device.isDevice) return false;
  return true;
}

/**
 * Read the current OS push permission status without triggering the
 * permission dialog. Returns "unsupported" on web/simulator.
 */
export async function getPushPermissionStatus(): Promise<PushPermissionStatus> {
  if (!isPushSupportedDevice()) return "unsupported";
  try {
    const existing = await Notifications.getPermissionsAsync();
    if (existing.status === "granted") return "granted";
    if (existing.status === "denied") return "denied";
    return "undetermined";
  } catch (err) {
    console.warn("[push] failed to read permission status:", err);
    return "unsupported";
  }
}

async function getExpoPushTokenInternal(): Promise<string | null> {
  await configurePushNotifications();
  try {
    const projectId =
      (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas
        ?.projectId ??
      (Constants as unknown as { easConfig?: { projectId?: string } }).easConfig?.projectId;

    const tokenResult = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined,
    );
    return tokenResult.data ?? null;
  } catch (err) {
    // No projectId / not in a dev or standalone build / etc. We deliberately
    // swallow this — push is a nice-to-have, not a hard requirement for the
    // app to function.
    console.warn("[push] could not obtain Expo push token:", err);
    return null;
  }
}

/**
 * Return the Expo push token only if permission is *already* granted.
 * Never triggers the OS permission dialog. Use this on background
 * registration paths where you want to avoid surprising the user.
 */
export async function getExpoPushTokenIfGranted(): Promise<string | null> {
  if (!isPushSupportedDevice()) return null;
  const status = await getPushPermissionStatus();
  if (status !== "granted") return null;
  return getExpoPushTokenInternal();
}

/**
 * Explicitly request OS permission via the system dialog. Returns the
 * resulting status and (when granted) the Expo push token.
 *
 * Callers MUST have shown their own in-app explainer first — the OS
 * dialog is the second step, not the first.
 */
export async function requestPushPermissionAndGetToken(): Promise<{
  status: PushPermissionStatus;
  token: string | null;
}> {
  if (!isPushSupportedDevice()) {
    return { status: "unsupported", token: null };
  }
  await configurePushNotifications();
  try {
    const requested = await Notifications.requestPermissionsAsync();
    if (requested.status !== "granted") {
      return {
        status: requested.status === "denied" ? "denied" : "undetermined",
        token: null,
      };
    }
    const token = await getExpoPushTokenInternal();
    return { status: "granted", token };
  } catch (err) {
    console.warn("[push] permission request failed:", err);
    return { status: "undetermined", token: null };
  }
}

export async function registerPushTokenWithServer(token: string): Promise<void> {
  try {
    await registerPushTokenApi({
      token,
      platform: Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : "web",
      deviceName: Device.deviceName ?? undefined,
    });
  } catch (err) {
    console.warn("[push] failed to register token with server:", err);
  }
}

/**
 * Fire-and-forget analytics event for the notification permission flow
 * (explainer shown / accept / decline, OS grant / deny). We never throw
 * because telemetry must not break the user flow.
 */
export async function recordPermissionEvent(
  eventType: RecordNotificationPermissionEventRequestEventType,
): Promise<void> {
  try {
    const platform: "ios" | "android" | "web" =
      Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : "web";
    await recordNotificationPermissionEvent({
      eventType,
      platform,
      deviceName: Device.deviceName ?? undefined,
    });
  } catch (err) {
    console.warn("[push] failed to record permission event:", err);
  }
}

export async function unregisterPushTokenWithServer(token: string): Promise<void> {
  try {
    await unregisterPushTokenApi({ token });
  } catch (err) {
    console.warn("[push] failed to unregister token with server:", err);
  }
}

/**
 * Set the OS-level app icon badge to a specific count. Negative or
 * non-finite values are coerced to 0. Safely no-ops on platforms that
 * don't support badges or when the call fails.
 */
export async function setAppBadge(count: number): Promise<void> {
  if (Platform.OS === "web") return;
  const safe = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  try {
    await Notifications.setBadgeCountAsync(safe);
  } catch (err) {
    console.warn("[push] failed to set app badge:", err);
  }
}

/**
 * Clear the OS-level app icon badge (e.g. when the user opens a
 * conversation or marks all messages as read). Safely no-ops on platforms
 * that don't support badges or when the call fails.
 */
export async function clearAppBadge(): Promise<void> {
  await setAppBadge(0);
}
