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
  shopId?: number | string;
  /**
   * Server-supplied deep-link to a notification-preferences row, e.g.
   * `/notification-preferences?category=admin`. Used as the fallback
   * destination for notification types whose tap doesn't have a more
   * specific destination (no chat, listing, or seller to open). The
   * server constructs this from the same type→category map exercised
   * by the cross-package contract test, so adding a new type without
   * registering a category fails loudly there before it can ship.
   */
  url?: string;
}

function toIdString(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && value.length > 0) return value;
  return null;
}

/**
 * Parse a server-supplied `data.url` into a `/notification-preferences`
 * deep-link if and only if it points there. We deliberately do NOT route
 * to arbitrary URLs from the push payload — that would let a malformed
 * (or maliciously crafted) push send the user anywhere inside the app.
 * Returns null for anything we don't recognise so the caller can fall
 * back to its default destination.
 */
export function parsePreferenceDeepLink(
  url: string | null | undefined,
): { category: string | null } | null {
  if (typeof url !== "string" || url.length === 0) return null;

  // Strip any scheme/host so we only consider the path+query. Real push
  // payloads emit a relative path, but be tolerant of a future change
  // that prefixes the app's URL scheme without breaking the contract.
  let path = url;
  const schemeIdx = path.indexOf("://");
  if (schemeIdx !== -1) {
    const rest = path.slice(schemeIdx + 3);
    const slashIdx = rest.indexOf("/");
    path = slashIdx === -1 ? "/" : rest.slice(slashIdx);
  }

  const [pathname, queryString = ""] = path.split("?", 2);
  if (pathname !== "/notification-preferences") return null;

  let category: string | null = null;
  if (queryString.length > 0) {
    for (const part of queryString.split("&")) {
      const eqIdx = part.indexOf("=");
      if (eqIdx === -1) continue;
      const key = part.slice(0, eqIdx);
      if (key !== "category") continue;
      const raw = part.slice(eqIdx + 1);
      try {
        const decoded = decodeURIComponent(raw);
        if (decoded.length > 0) category = decoded;
      } catch {
        // Malformed escape — treat as "no category" rather than throwing
        // and aborting the navigation.
      }
      break;
    }
  }
  return { category };
}

function pushPreferenceDeepLink(category: string | null): void {
  if (category) {
    router.push({
      pathname: "/notification-preferences",
      params: { category },
    });
  } else {
    router.push("/notification-preferences");
  }
}

export function navigateForNotification(
  data: NotificationData | null | undefined,
): void {
  if (!data) return;

  // For each known type, attempt the type-specific destination first
  // (chat, listing, seller). If the payload lacks the ids needed for
  // that destination, fall through to the settings deep-link in
  // `data.url` so users still land on the matching preferences row
  // instead of the generic Notifications list.
  const settingsDeepLink = parsePreferenceDeepLink(data.url);
  const fallbackToSettingsOrNotifications = () => {
    if (settingsDeepLink) {
      pushPreferenceDeepLink(settingsDeepLink.category);
    } else {
      router.push("/notifications");
    }
  };

  switch (data.type) {
    case "message:new": {
      const id = toIdString(data.conversationId);
      if (id) {
        router.push({ pathname: "/chat/[id]", params: { id } });
        return;
      }
      fallbackToSettingsOrNotifications();
      return;
    }
    case "shop:subscription_expiry": {
      // Owner-side subscription warning — always route to the dashboard
      // where the renew CTA lives. The hero card on the dashboard
      // already handles every subscription state (in-window, past_due,
      // expired, none, window-elapsed) so the same destination works
      // for every D in SHOP_EXPIRY_WARNING_DAYS. We deliberately do
      // NOT consult `data.url`: this type lives under the always-on
      // `account` category so that fallback would point at a
      // non-mutable preferences row, which is a confusing dead-end
      // when the user actually needs to renew.
      router.push("/shop/dashboard");
      return;
    }
    case "shop:tin_expiry": {
      // Owner-side TIN-certificate expiry warning (Task #244) — route
      // straight to the resubmit form so the vendor can upload a
      // renewed certificate without hunting through the dashboard.
      // Same `data.url` rationale as `shop:subscription_expiry`: this
      // type lives under the always-on `account` category, so the
      // fallback would point at a non-mutable preferences row, which
      // is a confusing dead-end when the user actually needs to act
      // on the certificate.
      router.push({
        pathname: "/shop/apply",
        params: { resubmit: "1" },
      });
      return;
    }
    case "rating": {
      // Recipient is the seller — open their public profile (where reviews show).
      const id = toIdString(data.recipientId);
      if (id) {
        router.push({ pathname: "/seller/[id]", params: { id } });
      } else {
        fallbackToSettingsOrNotifications();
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
      fallbackToSettingsOrNotifications();
      return;
    }
    default:
      // safety, system, admin broadcasts, promotion, etc. Prefer the
      // settings deep-link the server attached so a tap on, say, an
      // "Announcements from KUFA" push lands directly on that row in
      // the preferences screen — saving the user from navigating
      // through /notifications and the row's overflow menu just to
      // mute the category.
      fallbackToSettingsOrNotifications();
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
