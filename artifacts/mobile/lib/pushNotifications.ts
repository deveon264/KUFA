import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import { Platform } from "react-native";

import {
  registerPushToken as registerPushTokenApi,
  unregisterPushToken as unregisterPushTokenApi,
} from "@workspace/api-client-react";

let handlerConfigured = false;
let androidChannelConfigured = false;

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
        shouldSetBadge: false,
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

/**
 * Ask for push permission and return the Expo push token. Returns null if
 * the device can't receive push (simulator, web, denied permission, no
 * EAS projectId, etc.).
 */
export async function getExpoPushToken(): Promise<string | null> {
  if (Platform.OS === "web") return null;
  if (!Device.isDevice) {
    // Push tokens are only issued on physical devices.
    return null;
  }

  await configurePushNotifications();

  try {
    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;
    if (status !== "granted") {
      const requested = await Notifications.requestPermissionsAsync();
      status = requested.status;
    }
    if (status !== "granted") return null;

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

export async function unregisterPushTokenWithServer(token: string): Promise<void> {
  try {
    await unregisterPushTokenApi({ token });
  } catch (err) {
    console.warn("[push] failed to unregister token with server:", err);
  }
}
