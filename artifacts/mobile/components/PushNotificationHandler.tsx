import { useEffect } from "react";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";

import { configurePushNotifications } from "@/lib/pushNotifications";

interface NotificationData {
  type?: string;
  conversationId?: number | string;
}

function navigateForNotification(data: NotificationData | null | undefined): void {
  if (!data) return;
  if (data.type === "message:new" && data.conversationId != null) {
    const id =
      typeof data.conversationId === "number"
        ? String(data.conversationId)
        : data.conversationId;
    router.push({ pathname: "/chat/[id]", params: { id } });
  }
}

/**
 * Wires up Expo notification listeners so tapping a push delivers the user
 * to the relevant chat. Mounted once at the root of the app.
 */
export function PushNotificationHandler(): null {
  useEffect(() => {
    void configurePushNotifications();

    // Cold-start: app was launched by tapping a notification.
    let cancelled = false;
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (cancelled || !response) return;
        const data = response.notification.request.content.data as NotificationData;
        navigateForNotification(data);
      })
      .catch(() => {
        // ignore - some platforms (e.g. web) don't implement this
      });

    // Warm: app is already running when the user taps a push.
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as NotificationData;
      navigateForNotification(data);
    });

    return () => {
      cancelled = true;
      sub.remove();
    };
  }, []);

  return null;
}
