import type { Shop } from "@workspace/db/schema";
import {
  LAUNCH_FREE_SHOP_LIMIT,
  LAUNCH_FREE_DURATION_DAYS,
  BOOST_DURATION_DAYS,
  SHOP_EXPIRY_WARNING_DAYS,
  SHOP_TIN_EXPIRY_WARNING_DAYS,
  type ShopExpiryWarningDay,
  type ShopTinExpiryWarningDay,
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
  SHOP_EXPIRY_WARNING_DAYS,
  SHOP_TIN_EXPIRY_WARNING_DAYS,
  type ShopExpiryWarningDay,
  type ShopTinExpiryWarningDay,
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
export type ShopVisibilitySource = "launch_free" | "active" | "admin_override";
export type ShopHiddenReason =
  | "not_approved"
  | "suspended"
  | "no_subscription"
  | "past_due"
  | "expired"
  | "deleted";

export interface ShopVisibilityResult {
  visible: boolean;
  source: ShopVisibilitySource | null;
  hiddenReason: ShopHiddenReason | null;
}

/**
 * Decide whether a given shop+now pair is currently inside one of the
 * configured expiry-warning windows, and if so which one is most relevant.
 *
 * Rules (kept pure so the scheduler test can drive them with fixed
 * timestamps and an in-memory `alreadySent` set):
 *
 *   - Only `launch_free` and `active` subscriptions are considered. A
 *     shop with status `none` / `past_due` / `expired` doesn't have an
 *     "ends at" worth warning about — past_due/expired are already
 *     surfaced on the dashboard, and `none` was never paid for.
 *   - The shop must be `approved`. Pending/rejected/suspended shops
 *     don't show to buyers anyway, so warning the owner about the
 *     subscription window is noise.
 *   - For each warning window D ∈ {14, 7, 1}, the zone "the shop is
 *     currently inside it" is `(D_lower, D] days` where `D_lower` is
 *     the next-smaller window (or 0 for D=1). This means once a shop
 *     enters a tighter zone, the looser windows stop being chosen even
 *     if they were missed earlier — the scheduler always surfaces the
 *     most-actionable warning.
 *   - For D=0 (the post-expiry final notification), the zone is
 *     `(-1, 0]` days — i.e. the subscription has just elapsed and the
 *     shop has been hidden in the last 24h. Beyond that we go quiet so
 *     a long-dormant expired shop doesn't get a stale final notice.
 *   - `alreadySent` is the set of windows that have already been
 *     stamped in `shop_subscription_warnings` for this (shop,
 *     subscriptionEndsAt) pair, so the helper never returns a window
 *     that's already been delivered.
 */
/**
 * The (lower, upper] zone for each warning window in
 * `SHOP_EXPIRY_WARNING_DAYS`, derived rather than hard-coded so adding
 * or removing a window in the api-zod constant automatically updates
 * the scheduler logic and SQL pre-filter without code drift.
 *
 * Construction rule:
 *   - Sort the configured windows ascending → [0, 1, 7, 14].
 *   - For each positive window D, `lower` is the next-smaller positive
 *     window (or 0 if D is the smallest positive). So 1 → (0, 1],
 *     7 → (1, 7], 14 → (7, 14].
 *   - The 0-day final-notification window has zone `(-1, 0]` — fires
 *     once within the 24h after expiry, then goes quiet.
 *
 * Returned tightest-first so callers can iterate to surface the most
 * urgent unfired warning.
 */
export const SHOP_EXPIRY_WARNING_ZONES: ReadonlyArray<{
  window: ShopExpiryWarningDay;
  lower: number;
  upper: number;
}> = (() => {
  const ascending = [...SHOP_EXPIRY_WARNING_DAYS].sort((a, b) => a - b);
  const positives = ascending.filter((d) => d > 0);
  return ascending.map((window) => {
    if (window === 0) return { window, lower: -1, upper: 0 };
    const idx = positives.indexOf(window);
    const lower = idx === 0 ? 0 : positives[idx - 1]!;
    return { window, lower, upper: window };
  }).sort((a, b) => a.upper - b.upper); // tightest-first
})();

/**
 * Tightest lower bound and widest upper bound across every warning
 * zone, used by the scheduler to bound the SQL candidate set.
 *
 * Concretely with the default windows: lower = -1 day, upper = 14 days.
 */
export const SHOP_EXPIRY_WARNING_DAYS_RANGE: {
  earliestDays: number;
  latestDays: number;
} = {
  earliestDays: Math.min(...SHOP_EXPIRY_WARNING_ZONES.map((z) => z.lower)),
  latestDays: Math.max(...SHOP_EXPIRY_WARNING_ZONES.map((z) => z.upper)),
};

/**
 * Structural subset of `Shop` that {@link pickPendingExpiryWarning} actually
 * reads. Pinned as `Pick<Shop, ...>` (not just an inline type) so adding a
 * column to `shops.ts` doesn't accidentally widen this contract — the
 * scheduler's narrow `db.select({...})` deliberately omits columns the
 * notifier doesn't need, and we want the typechecker to catch it the
 * moment we read a new column here without first selecting it.
 */
export type ExpiryWarningCandidate = Pick<
  Shop,
  "status" | "subscriptionStatus" | "subscriptionEndsAt"
>;

export function pickPendingExpiryWarning(
  shop: ExpiryWarningCandidate,
  now: Date,
  alreadySent: ReadonlySet<number>,
  ownerIsAdmin: boolean = false,
): ShopExpiryWarningDay | null {
  if (shop.status !== "approved") return null;
  // Task #246 — admin-owned shops bypass the Phase 5 subscription gate
  // entirely, so warning the owner that the subscription window is about
  // to end would be noise: there is nothing for them to renew, and the
  // shop won't drop off the marketplace either way.
  if (ownerIsAdmin) return null;
  if (
    shop.subscriptionStatus !== "launch_free" &&
    shop.subscriptionStatus !== "active"
  ) {
    return null;
  }
  const endsAt = shop.subscriptionEndsAt;
  if (!endsAt) return null;

  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  const daysUntil = (endsAt.getTime() - now.getTime()) / ONE_DAY_MS;

  for (const zone of SHOP_EXPIRY_WARNING_ZONES) {
    if (
      daysUntil > zone.lower &&
      daysUntil <= zone.upper &&
      !alreadySent.has(zone.window)
    ) {
      return zone.window;
    }
  }
  return null;
}

/**
 * The (lower, upper] zone for each TIN-certificate warning window in
 * `SHOP_TIN_EXPIRY_WARNING_DAYS`. Same construction rule as
 * `SHOP_EXPIRY_WARNING_ZONES` but without the 0-day post-expiry zone:
 * the TIN warning ladder stops at 3 days because we deliberately do
 * not fire after the certificate has already lapsed (admin tooling
 * surfaces expired TINs separately, and a "your TIN is now expired"
 * push without a renewed certificate to upload would be noise).
 *
 * With the default windows: 3 → (0, 3], 14 → (3, 14], 30 → (14, 30].
 * Returned tightest-first so callers can iterate to surface the most
 * urgent unfired warning.
 */
export const SHOP_TIN_EXPIRY_WARNING_ZONES: ReadonlyArray<{
  window: ShopTinExpiryWarningDay;
  lower: number;
  upper: number;
}> = (() => {
  const ascending = [...SHOP_TIN_EXPIRY_WARNING_DAYS].sort((a, b) => a - b);
  return ascending.map((window, idx) => {
    const lower = idx === 0 ? 0 : ascending[idx - 1]!;
    return { window, lower, upper: window };
  }).sort((a, b) => a.upper - b.upper); // tightest-first
})();

/**
 * Tightest lower bound and widest upper bound across every TIN
 * warning zone, used by the scheduler to bound the SQL candidate set.
 *
 * With the default windows: lower = 0 days, upper = 30 days.
 */
export const SHOP_TIN_EXPIRY_WARNING_DAYS_RANGE: {
  earliestDays: number;
  latestDays: number;
} = {
  earliestDays: Math.min(...SHOP_TIN_EXPIRY_WARNING_ZONES.map((z) => z.lower)),
  latestDays: Math.max(...SHOP_TIN_EXPIRY_WARNING_ZONES.map((z) => z.upper)),
};

/**
 * Structural subset of `Shop` that {@link pickPendingTinExpiryWarning}
 * actually reads. Pinned as `Pick<Shop, ...>` (not just an inline type)
 * so adding a column to `shops.ts` doesn't accidentally widen this
 * contract — the scheduler's narrow `db.select({...})` deliberately
 * omits columns the notifier doesn't need, and we want the typechecker
 * to catch it the moment we read a new column here without first
 * selecting it.
 */
export type TinExpiryWarningCandidate = Pick<
  Shop,
  "status" | "tinExpiresAt"
>;

/**
 * Decides which TIN-expiry warning window — if any — should fire for
 * the given shop+now pair. Mirrors `pickPendingExpiryWarning` for
 * subscriptions but keyed against the vendor's TIN certificate.
 *
 * Rules (kept pure so the scheduler test can drive them with fixed
 * timestamps and an in-memory `alreadySent` set):
 *
 *   - The shop must be `approved`. Pending/rejected/suspended shops
 *     don't show to buyers anyway, so warning the owner about an
 *     expiring TIN is noise — and a rejected shop likely has the
 *     wrong TIN attached in the first place.
 *   - `tinExpiresAt` must be set. Legacy shops (created before
 *     Task #238) carry a NULL TIN expiry and are silently skipped
 *     so the scheduler doesn't crash on them.
 *   - For each warning window D ∈ {30, 14, 3}, the zone "the shop is
 *     currently inside it" is `(D_lower, D] days` where `D_lower` is
 *     the next-smaller window (or 0 for D=3). Once a shop enters a
 *     tighter zone, the looser windows stop being chosen even if
 *     they were missed earlier — the scheduler always surfaces the
 *     most-actionable warning.
 *   - No post-expiry (D=0) window: an already-expired TIN is
 *     surfaced by the admin tooling and there's nothing actionable
 *     to push at that point that the owner hasn't already seen.
 *   - `alreadySent` is the set of windows that have already been
 *     stamped in `shop_tin_warnings` for this (shop, tinExpiresAt)
 *     pair, so the helper never returns a window that's already
 *     been delivered.
 */
export function pickPendingTinExpiryWarning(
  shop: TinExpiryWarningCandidate,
  now: Date,
  alreadySent: ReadonlySet<number>,
  ownerIsAdmin: boolean = false,
): ShopTinExpiryWarningDay | null {
  if (shop.status !== "approved") return null;
  // Task #246 — admin-owned shops sit outside the vendor-compliance flow,
  // so a TIN-cert expiry reminder for the platform's own first-party shop
  // would be noise. Same short-circuit as the subscription-expiry helper
  // so all "your shop is expiring" pushes stay aligned.
  if (ownerIsAdmin) return null;
  const expiresAt = shop.tinExpiresAt;
  if (!expiresAt) return null;

  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  const daysUntil = (expiresAt.getTime() - now.getTime()) / ONE_DAY_MS;

  for (const zone of SHOP_TIN_EXPIRY_WARNING_ZONES) {
    if (
      daysUntil > zone.lower &&
      daysUntil <= zone.upper &&
      !alreadySent.has(zone.window)
    ) {
      return zone.window;
    }
  }
  return null;
}

export function getEffectiveShopVisibility(
  shop: Shop,
  now: Date,
  ownerIsAdmin: boolean = false,
): ShopVisibilityResult {
  // Task #5 — a soft-deleted shop is hidden everywhere, regardless of its
  // status or subscription window. Checked first so a deleted-but-approved
  // (or admin-owned) shop can never leak back onto a public surface.
  if (shop.deletedAt) {
    return { visible: false, source: null, hiddenReason: "deleted" };
  }
  if (shop.status === "suspended") {
    return { visible: false, source: null, hiddenReason: "suspended" };
  }
  if (shop.status !== "approved") {
    return { visible: false, source: null, hiddenReason: "not_approved" };
  }

  // Task #246 — admin-owned approved shops are always visible to buyers,
  // regardless of subscription state. The platform's own first-party
  // KUFA shop is owned by an admin and we never want it to fall off the
  // marketplace because nobody wired it up to a paid subscription.
  // Suspension still wins (handled above) so a misbehaving admin-owned
  // shop can be pulled down via the existing admin tooling.
  if (ownerIsAdmin) {
    return { visible: true, source: "admin_override", hiddenReason: null };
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
