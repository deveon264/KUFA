/**
 * Pure (no React Native / Expo deps) mapping from server-side notification
 * `type` values to the mobile app's notion of "which category does this
 * belong to". Kept in its own module so that:
 *
 *   1. The Notifications screen and any other caller share a single source
 *      of truth instead of redeclaring the switch.
 *   2. Tests can import this map and cross-check it against the server-side
 *      `categoryForNotificationType` map without dragging in the React
 *      Native runtime — which lets the cross-package contract test fail
 *      loudly the moment the two maps drift apart.
 */

/**
 * Marker value returned by {@link getCategoryForNotificationType} for
 * notification types that are intentionally non-mutable on the server
 * (currently only `system` → `account`). The Notifications screen uses
 * this to show an explanatory alert instead of silently muting.
 */
export const NOT_MUTABLE = Symbol("not-mutable");
export type CategoryResult = string | null | typeof NOT_MUTABLE;

/**
 * Single source of truth for which user-facing notification category each
 * server `type` value belongs to. Mirrors `categoryForNotificationType` /
 * `NOTIFICATION_TYPE_TO_CATEGORY` in
 * `artifacts/api-server/src/lib/notification-categories.ts`. The cross-
 * package test in `artifacts/api-server/src/test/notification-deep-link
 * -mapping.test.ts` enforces that every server type has an entry here.
 */
export const NOTIFICATION_TYPE_TO_NAVIGATE_CATEGORY: Record<string, string> = {
  "message:new": "messages",
  rating: "ratings",
  recommendation: "recommendations",
  safety: "safety_tips",
  admin: "admin",
  system: "account",
  // Subscription-expiry warnings ride the always-on `account` category
  // (mirrors the server's `NOTIFICATION_TYPE_TO_CATEGORY`). The mobile
  // PushNotificationHandler routes the OS tap to the dashboard renew
  // flow rather than the preferences row, but the category mapping is
  // still required so the cross-package contract test passes and so a
  // user opening the in-app notification feed sees it grouped sensibly.
  "shop:subscription_expiry": "account",
  // TIN-certificate expiry warnings (Task #244) — same always-on
  // `account` category as the subscription warning. The mobile
  // PushNotificationHandler routes the OS tap to the resubmit form
  // rather than the preferences row, but the category mapping is
  // still required so the cross-package contract test passes and
  // so a user opening the in-app notification feed sees it grouped
  // sensibly.
  "shop:tin_expiry": "account",
  // Admin moderation warnings (Task #5) — mirrors the server's always-on
  // `account` mapping so the vendor can never mute a formal warning.
  "shop:warning": "account",
};

/**
 * Set of server `type` values whose mapped category is non-mutable on the
 * server. Used to decide between `getCategoryForNotificationType` (returns
 * the {@link NOT_MUTABLE} sentinel) and
 * {@link getNavigateCategoryForNotificationType} (returns the navigable id
 * for deep-link scrolling on the preferences screen).
 */
export const NON_MUTABLE_NOTIFICATION_TYPES: ReadonlySet<string> = new Set([
  "system",
]);

/**
 * For mute-style flows: returns the mutable category id, or
 * {@link NOT_MUTABLE} for always-on types, or null when the type isn't
 * recognised at all.
 */
export function getCategoryForNotificationType(type: string): CategoryResult {
  const category = NOTIFICATION_TYPE_TO_NAVIGATE_CATEGORY[type];
  if (category === undefined) return null;
  if (NON_MUTABLE_NOTIFICATION_TYPES.has(type)) return NOT_MUTABLE;
  return category;
}

/**
 * For "Manage in Settings" deep-links: returns the row id to scroll to on
 * the preferences screen, even for non-mutable types (so `system` lands on
 * the always-on `account` row instead of the top of the page). Returns
 * null for unknown types so the caller can fall back to the screen's
 * default scroll position.
 */
export function getNavigateCategoryForNotificationType(
  type: string,
): string | null {
  return NOTIFICATION_TYPE_TO_NAVIGATE_CATEGORY[type] ?? null;
}
