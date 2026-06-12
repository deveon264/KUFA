/**
 * Pure (no DB / no Drizzle) view of the notification-category contract.
 *
 * Split out from `notification-preferences.ts` so that:
 *
 *   1. Anything that just needs to know "what category does type X map to"
 *      (e.g. cross-package contract tests) can import this without pulling
 *      in `@workspace/db` and the schema/connection it transitively wires
 *      up at module load.
 *   2. The mobile app's mirror of this map — see
 *      `artifacts/mobile/lib/notificationCategoryMap.ts` — has a small,
 *      stable target to be cross-checked against.
 *
 * `notification-preferences.ts` re-exports everything here, so existing
 * call sites continue to work unchanged.
 */

export interface NotificationCategoryDef {
  id: string;
  label: string;
  description: string;
  /** If false, the user cannot toggle this category off. */
  mutable: boolean;
}

export const NOTIFICATION_CATEGORIES: NotificationCategoryDef[] = [
  {
    id: "messages",
    label: "Messages",
    description: "When a buyer or seller sends you a new chat message.",
    mutable: true,
  },
  {
    id: "ratings",
    label: "Ratings & reviews",
    description: "When a buyer leaves you a new star rating or review.",
    mutable: true,
  },
  {
    id: "recommendations",
    label: "Recommendations",
    description:
      "New listings in categories you've saved items from. Sent at most every 6 hours.",
    mutable: true,
  },
  {
    id: "safety_tips",
    label: "Safety tips",
    description: "Periodic reminders about safe meet-ups and trading practices.",
    mutable: true,
  },
  {
    id: "admin",
    label: "Announcements from KUFA",
    description: "Broadcasts from the KUFA team about features, events, and updates.",
    mutable: true,
  },
  {
    id: "account",
    label: "Account & security",
    description:
      "Important updates about your account such as password and email changes. Always on.",
    mutable: false,
  },
];

const MUTABLE_CATEGORY_IDS = new Set(
  NOTIFICATION_CATEGORIES.filter((c) => c.mutable).map((c) => c.id),
);

const ALL_CATEGORY_IDS = new Set(NOTIFICATION_CATEGORIES.map((c) => c.id));

/**
 * Authoritative server-side map from the underlying notification `type`
 * value (as stored in the `notifications` table / push payload) to the
 * user-facing category id. Exposed as a Record (not a switch) so callers
 * can iterate over the keys — which is what the cross-package contract
 * test in
 * `artifacts/api-server/src/test/notification-deep-link-mapping.test.ts`
 * relies on to guarantee the mobile mirror covers every server type.
 */
export const NOTIFICATION_TYPE_TO_CATEGORY: Record<string, string> = {
  "message:new": "messages",
  rating: "ratings",
  recommendation: "recommendations",
  safety: "safety_tips",
  admin: "admin",
  system: "account",
  // Subscription-expiry warnings live under the always-on `account`
  // category so a shop owner can never accidentally mute the only
  // proactive heads-up they get before their shop is hidden from
  // buyers. The dedicated tap destination (the dashboard renew flow)
  // is wired in PushNotificationHandler, not via the deep-link `url`.
  "shop:subscription_expiry": "account",
  // TIN-certificate expiry warnings (Task #244) ride the same always-on
  // `account` category so a vendor can never accidentally mute the only
  // proactive heads-up they get before their TIN lapses and admins
  // start moving toward suspension. The dedicated tap destination
  // (the resubmit form) is wired in PushNotificationHandler, not via
  // the deep-link `url`.
  "shop:tin_expiry": "account",
  // Admin moderation warnings (Task #5) — a vendor must always receive a
  // formal warning from the platform, so it rides the always-on `account`
  // category and can never be muted.
  "shop:warning": "account",
};

/**
 * Map an underlying notification `type` to one of our user-facing categories.
 * Returns null if the type does not map to any known category, in which
 * case the push is always delivered (fail-open: a new notification type
 * shouldn't accidentally be silenced because we forgot to wire it up).
 */
export function categoryForNotificationType(type: string): string | null {
  return NOTIFICATION_TYPE_TO_CATEGORY[type] ?? null;
}

export function isMutableCategory(category: string): boolean {
  return MUTABLE_CATEGORY_IDS.has(category);
}

export function isKnownCategory(category: string): boolean {
  return ALL_CATEGORY_IDS.has(category);
}
