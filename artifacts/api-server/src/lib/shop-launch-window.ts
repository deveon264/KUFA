import type { Shop } from "@workspace/db/schema";

/**
 * Phase 1 launch promotion: the first N approved shops automatically receive a
 * free intro subscription window when they get approved. After that quota is
 * filled, newly approved shops have to pay (Phase 5+).
 *
 * Exported as constants so admin tooling and the (future) approval endpoint can
 * read the same values without hard-coding magic numbers in multiple places.
 */
export const LAUNCH_FREE_SHOP_LIMIT = 6;
export const LAUNCH_FREE_DURATION_DAYS = 90;

/**
 * Returns true when the shop being approved should get a free launch window.
 *
 * `approvedShopCount` is the number of shops that already have status
 * `approved` BEFORE this one is approved. The first `LAUNCH_FREE_SHOP_LIMIT`
 * approvals (counts 0..LIMIT-1) qualify.
 */
export function qualifiesForLaunchFreeWindow(approvedShopCount: number): boolean {
  return approvedShopCount < LAUNCH_FREE_SHOP_LIMIT;
}

/**
 * Computes the end of the launch-free window starting at `approvedAt`.
 * Pure: does not read the clock or hit the DB.
 */
export function computeLaunchFreeEndsAt(approvedAt: Date): Date {
  const ends = new Date(approvedAt.getTime());
  ends.setUTCDate(ends.getUTCDate() + LAUNCH_FREE_DURATION_DAYS);
  return ends;
}

export type LaunchWindowSource = "launch_free" | "active";

export interface LaunchWindowResult {
  /**
   * True when the shop currently has a valid subscription window open — either
   * the launch-free intro grant or a paid `active` subscription. Callers in
   * Phase 5+ use this to gate shop perks (featured slots, ranking boosts, etc).
   */
  inLaunchWindow: boolean;
  /**
   * Which kind of window the shop is currently inside. Null when the shop has
   * never been granted one, or the window has expired / been suspended.
   */
  source: LaunchWindowSource | null;
  /**
   * When the current window ends. Null when `source` is null.
   */
  endsAt: Date | null;
}

/**
 * Pure helper: given a shop row and the current time, decides whether the
 * shop is currently inside its launch-free intro window or its paid active
 * window.
 *
 * Rules:
 *  - `subscriptionStatus === "active"` with a future `subscriptionEndsAt`
 *    overrides everything (a paid plan supersedes the intro grant).
 *  - `subscriptionStatus === "launch_free"` with a future `subscriptionEndsAt`
 *    means the shop is in its intro window.
 *  - Anything else (none / past_due / expired / missing endsAt / endsAt in
 *    the past) returns `{ inLaunchWindow: false, source: null, endsAt: null }`.
 */
export function evaluateLaunchWindow(shop: Shop, now: Date): LaunchWindowResult {
  const endsAt = shop.subscriptionEndsAt;
  if (!endsAt || endsAt.getTime() <= now.getTime()) {
    return { inLaunchWindow: false, source: null, endsAt: null };
  }

  if (shop.subscriptionStatus === "active") {
    return { inLaunchWindow: true, source: "active", endsAt };
  }

  if (shop.subscriptionStatus === "launch_free") {
    return { inLaunchWindow: true, source: "launch_free", endsAt };
  }

  return { inLaunchWindow: false, source: null, endsAt: null };
}
