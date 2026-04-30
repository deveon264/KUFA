import { useEffect } from "react";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";

import { configurePushNotifications } from "@/lib/pushNotifications";

interface NotificationData {
  type?: string;
  conversationId?: number | string;
  recipientId?: number | string;
  reviewerId?: number | string;
  listingId?: number | string;
  listingIds?: Array<number | string>;
}

function toIdString(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && value.length > 0) return value;
  return null;
}

function navigateForNotification(data: NotificationData | null | undefined): void {
  if (!data) return;

  switch (data.type) {
    case "message:new": {
      const id = toIdString(data.conversationId);
      if (id) {
        router.push({ pathname: "/chat/[id]", params: { id } });
      }
      return;
    }
    case "rating": {
      // Recipient is the seller — open their public profile (where reviews show).
      const id = toIdString(data.recipientId);
      if (id) {
        router.push({ pathname: "/seller/[id]", params: { id } });
      } else {
        router.push("/notifications");
      }
      return;
    }
    case "recommendation": {
      const single = toIdString(data.listingId);
      if (single) {
        router.push({ pathname: "/listing/[id]", params: { id: single } });
        return;
      }
      const first = Array.isArray(data.listingIds)
        ? toIdString(data.listingIds[0])
        : null;
      if (first) {
        router.push({ pathname: "/listing/[id]", params: { id: first } });
        return;
      }
      router.push("/notifications");
      return;
    }
    default:
      // safety, system, admin broadcasts, promotion, etc.
      router.push("/notifications");
  }
}

/**
 * Wires up Expo notification listeners so tapping a push delivers the user
 * to the relevant screen. Mounted once at the root of the app.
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
