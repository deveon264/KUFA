import type { Shop } from "@workspace/db/schema";
import {
  LAUNCH_FREE_SHOP_LIMIT,
  LAUNCH_FREE_DURATION_DAYS,
  BOOST_DURATION_DAYS,
} from "@workspace/api-zod";

/**
 * Phase 1 launch promotion: the first N approved shops automatically receive a
 * free intro subscription window when they get approved. After that quota is
 * filled, newly approved shops have to pay (Phase 5+).
 *
 * Constants live in `@workspace/api-zod` so backend, admin tooling, and the
 * mobile onboarding copy all read from the same single source of truth.
 */
export {
  LAUNCH_FREE_SHOP_LIMIT,
  LAUNCH_FREE_DURATION_DAYS,
  BOOST_DURATION_DAYS,
};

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

/**
 * Phase 5 — boost helpers. Both `shop_boosts` and `shop_product_boosts` rows
 * use the same fixed 7-day window: callers stamp `startsAt = now` and
 * `endsAt = computeBoostEndsAt(now)` when granting a boost, so the discovery
 * surfaces (`featured`, `promoted`) automatically stop showing the row once
 * the window elapses.
 */
export function computeBoostEndsAt(startsAt: Date): Date {
  const ends = new Date(startsAt.getTime());
  ends.setUTCDate(ends.getUTCDate() + BOOST_DURATION_DAYS);
  return ends;
}

/**
 * Phase 5 — public visibility decision. A shop is hidden from the public
 * directory, detail screen, catalog, and embedded card surfaces when:
 *
 *   - It's not `approved` (pending / rejected / suspended), OR
 *   - Its subscription is not currently in a valid window — meaning the
 *     status is not one of `launch_free` / `active`, OR the
 *     `subscriptionEndsAt` timestamp is missing or in the past.
 *
 * The pure helper `evaluateLaunchWindow` already encodes the in-window
 * check; this wraps it with the approval / suspension gates so every
 * public read endpoint can apply the same single rule.
 *
 * `hiddenReason` is purely informational — public endpoints just look at
 * `visible`. The owner-side dashboard reads the same shop row directly and
 * derives its banner copy without going through this helper, but a future
 * admin tool could surface `hiddenReason` to explain why a buyer can't see
 * a particular shop.
 */
export type ShopVisibilitySource = "launch_free" | "active";
export type ShopHiddenReason =
  | "not_approved"
  | "suspended"
  | "no_subscription"
  | "past_due"
  | "expired";

export interface ShopVisibilityResult {
  visible: boolean;
  source: ShopVisibilitySource | null;
  hiddenReason: ShopHiddenReason | null;
}

export function getEffectiveShopVisibility(
  shop: Shop,
  now: Date,
): ShopVisibilityResult {
  if (shop.status === "suspended") {
    return { visible: false, source: null, hiddenReason: "suspended" };
  }
  if (shop.status !== "approved") {
    return { visible: false, source: null, hiddenReason: "not_approved" };
  }

  if (shop.subscriptionStatus === "past_due") {
    return { visible: false, source: null, hiddenReason: "past_due" };
  }

  const window_ = evaluateLaunchWindow(shop, now);
  if (window_.inLaunchWindow && window_.source) {
    return { visible: true, source: window_.source, hiddenReason: null };
  }

  // Not in a window. Distinguish "subscription explicitly expired or window
  // elapsed" from "shop never had a paid/grant window in the first place"
  // so the admin tool / future tooling can show better copy.
  if (
    shop.subscriptionStatus === "expired" ||
    (shop.subscriptionStatus === "launch_free" && shop.subscriptionEndsAt) ||
    (shop.subscriptionStatus === "active" && shop.subscriptionEndsAt)
  ) {
    return { visible: false, source: null, hiddenReason: "expired" };
  }

  return { visible: false, source: null, hiddenReason: "no_subscription" };
}
