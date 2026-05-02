export const LAUNCH_FREE_SHOP_LIMIT = 6;
export const LAUNCH_FREE_DURATION_DAYS = 90;

/**
 * Phase 5 — boost duration. Both shop boosts (`shop_boosts`) and product
 * boosts (`shop_product_boosts`) run for 7 days from when they're granted.
 * This is the canonical window length used by the (future) purchase flow,
 * the admin tools, and any QA seeding helper that needs to stamp a boost
 * window without re-deriving the math.
 */
export const BOOST_DURATION_DAYS = 7;

/**
 * Subscription-expiry warning windows, in days remaining before
 * `shops.subscriptionEndsAt`. Listed largest-first because the scheduler
 * picks the smallest window the shop is currently inside (so a shop that
 * skipped earlier warnings — e.g. created with only 5 days remaining —
 * still gets the most relevant heads-up instead of a stale 14-day notice).
 *
 * `0` is the post-expiry "your shop is now hidden" final notification,
 * fired within 24h of `subscriptionEndsAt` passing so the owner doesn't
 * find out only when a buyer can't see them or they reopen the dashboard.
 */
export const SHOP_EXPIRY_WARNING_DAYS = [14, 7, 1, 0] as const;
export type ShopExpiryWarningDay = (typeof SHOP_EXPIRY_WARNING_DAYS)[number];

/**
 * TIN-certificate expiry warning windows, in days remaining before
 * `shops.tinExpiresAt`. Mirrors `SHOP_EXPIRY_WARNING_DAYS` but with a
 * longer lead time because re-issuing a TIN certificate from the
 * Namibian revenue authority typically takes weeks, not days — a 3-day
 * heads-up alone would not give a vendor enough time to act. Listed
 * largest-first so the scheduler can pick the smallest unfired window
 * the shop is currently inside (same selection rule the subscription
 * warning helper uses).
 *
 * No 0-day "post-expiry" notification: an expired TIN doesn't auto-hide
 * the shop the way an expired subscription does, and the existing admin
 * tooling already surfaces expired TINs separately.
 */
export const SHOP_TIN_EXPIRY_WARNING_DAYS = [30, 14, 3] as const;
export type ShopTinExpiryWarningDay = (typeof SHOP_TIN_EXPIRY_WARNING_DAYS)[number];
