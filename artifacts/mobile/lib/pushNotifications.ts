import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import { Platform } from "react-native";

import {
  recordNotificationPermissionEvent,
  registerPushToken as registerPushTokenApi,
  unregisterPushToken as unregisterPushTokenApi,
} from "@workspace/api-client-react";
import type { RecordNotificationPermissionEventRequestEventType } from "@workspace/api-client-react";

let handlerConfigured = false;
let androidChannelConfigured = false;

export const PUSH_TOKEN_STORAGE_KEY = "kufa_push_token";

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
