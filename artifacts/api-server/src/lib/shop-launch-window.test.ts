import { describe, it, expect } from "vitest";
import type { Shop } from "@workspace/db/schema";
import {
  LAUNCH_FREE_DURATION_DAYS,
  LAUNCH_FREE_SHOP_LIMIT,
  SHOP_EXPIRY_WARNING_DAYS,
  computeLaunchFreeEndsAt,
  evaluateLaunchWindow,
  pickPendingExpiryWarning,
  qualifiesForLaunchFreeWindow,
} from "./shop-launch-window";

const NOW = new Date("2026-04-30T12:00:00.000Z");

function shop(overrides: Partial<Shop> = {}): Shop {
  return {
    id: 1,
    ownerId: 1,
    name: "Test Shop",
    slug: "test-shop",
    bio: null,
    logoUrl: null,
    bannerUrl: null,
    city: null,
    status: "approved",
    rejectionReason: null,
    subscriptionStatus: "none",
    subscriptionStartsAt: null,
    subscriptionEndsAt: null,
    approvedAt: null,
    // Task #238 — vendor identity & TIN compliance columns. None of the
    // launch-window helpers read these, but `Shop` requires them, so the
    // fixture must provide complete null defaults.
    vendorFirstName: null,
    vendorLastName: null,
    vendorImageUrl: null,
    shopAddress: null,
    tinNumber: null,
    tinExpiresAt: null,
    tinCertUrl: null,
    tinCertMime: null,
    termsAcceptedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe("qualifiesForLaunchFreeWindow", () => {
  it("returns true while approved-shop count is below the limit", () => {
    expect(qualifiesForLaunchFreeWindow(0)).toBe(true);
    expect(qualifiesForLaunchFreeWindow(LAUNCH_FREE_SHOP_LIMIT - 1)).toBe(true);
  });

  it("returns false once the limit has been reached", () => {
    expect(qualifiesForLaunchFreeWindow(LAUNCH_FREE_SHOP_LIMIT)).toBe(false);
    expect(qualifiesForLaunchFreeWindow(LAUNCH_FREE_SHOP_LIMIT + 1)).toBe(false);
  });
});

describe("computeLaunchFreeEndsAt", () => {
  it("adds the launch-free duration to the approval time", () => {
    const start = new Date("2026-04-30T00:00:00.000Z");
    const end = computeLaunchFreeEndsAt(start);
    const diffDays = (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
    expect(diffDays).toBe(LAUNCH_FREE_DURATION_DAYS);
  });

  it("does not mutate the input date", () => {
    const start = new Date("2026-04-30T00:00:00.000Z");
    const startCopy = new Date(start.getTime());
    computeLaunchFreeEndsAt(start);
    expect(start.getTime()).toBe(startCopy.getTime());
  });
});

describe("evaluateLaunchWindow", () => {
  it("reports the launch_free window when still inside it", () => {
    const endsAt = new Date(NOW.getTime() + 7 * 24 * 60 * 60 * 1000);
    const result = evaluateLaunchWindow(
      shop({
        subscriptionStatus: "launch_free",
        subscriptionStartsAt: NOW,
        subscriptionEndsAt: endsAt,
      }),
      NOW,
    );
    expect(result).toEqual({ inLaunchWindow: true, source: "launch_free", endsAt });
  });

  it("reports no window once the launch_free window has expired", () => {
    const endsAt = new Date(NOW.getTime() - 24 * 60 * 60 * 1000);
    const result = evaluateLaunchWindow(
      shop({
        subscriptionStatus: "launch_free",
        subscriptionStartsAt: new Date(NOW.getTime() - 100 * 24 * 60 * 60 * 1000),
        subscriptionEndsAt: endsAt,
      }),
      NOW,
    );
    expect(result).toEqual({ inLaunchWindow: false, source: null, endsAt: null });
  });

  it("reports no window when the shop never had one", () => {
    const result = evaluateLaunchWindow(shop(), NOW);
    expect(result).toEqual({ inLaunchWindow: false, source: null, endsAt: null });
  });

  it("treats a manually-set active subscription as overriding launch_free", () => {
    const endsAt = new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000);
    const result = evaluateLaunchWindow(
      shop({
        subscriptionStatus: "active",
        subscriptionStartsAt: NOW,
        subscriptionEndsAt: endsAt,
      }),
      NOW,
    );
    expect(result).toEqual({ inLaunchWindow: true, source: "active", endsAt });
  });

  it("reports no window for past_due even when endsAt is still in the future", () => {
    const endsAt = new Date(NOW.getTime() + 24 * 60 * 60 * 1000);
    const result = evaluateLaunchWindow(
      shop({
        subscriptionStatus: "past_due",
        subscriptionEndsAt: endsAt,
      }),
      NOW,
    );
    expect(result).toEqual({ inLaunchWindow: false, source: null, endsAt: null });
  });

  it("reports no window for expired status", () => {
    const endsAt = new Date(NOW.getTime() + 24 * 60 * 60 * 1000);
    const result = evaluateLaunchWindow(
      shop({
        subscriptionStatus: "expired",
        subscriptionEndsAt: endsAt,
      }),
      NOW,
    );
    expect(result).toEqual({ inLaunchWindow: false, source: null, endsAt: null });
  });
});

describe("pickPendingExpiryWarning", () => {
  const ONE_DAY = 24 * 60 * 60 * 1000;
  function withEndsAt(daysFromNow: number, overrides: Partial<Shop> = {}): Shop {
    return shop({
      subscriptionStatus: "launch_free",
      subscriptionStartsAt: new Date(NOW.getTime() - 60 * ONE_DAY),
      subscriptionEndsAt: new Date(NOW.getTime() + daysFromNow * ONE_DAY),
      ...overrides,
    });
  }

  it("declares the configured warning windows in the expected order", () => {
    // Pin the constant so a future copy/paste regression that changes
    // the array (e.g. removes the 0-day final notification) is caught
    // by an assertion that names every window explicitly.
    expect(SHOP_EXPIRY_WARNING_DAYS).toEqual([14, 7, 1, 0]);
  });

  it("returns null when the shop is not approved", () => {
    const s = withEndsAt(5, { status: "pending" });
    expect(pickPendingExpiryWarning(s, NOW, new Set())).toBeNull();
  });

  it("returns null for subscription statuses without a meaningful endsAt", () => {
    for (const status of ["none", "past_due", "expired"] as const) {
      const s = withEndsAt(5, { subscriptionStatus: status });
      expect(pickPendingExpiryWarning(s, NOW, new Set())).toBeNull();
    }
  });

  it("returns null when subscriptionEndsAt is missing", () => {
    const s = shop({
      subscriptionStatus: "launch_free",
      subscriptionEndsAt: null,
    });
    expect(pickPendingExpiryWarning(s, NOW, new Set())).toBeNull();
  });

  it("returns null when the shop is well outside the warning windows (e.g. 30 days remaining)", () => {
    const s = withEndsAt(30);
    expect(pickPendingExpiryWarning(s, NOW, new Set())).toBeNull();
  });

  it("picks the 14-day window when the shop has just entered the (7, 14] zone", () => {
    expect(pickPendingExpiryWarning(withEndsAt(14), NOW, new Set())).toBe(14);
    expect(pickPendingExpiryWarning(withEndsAt(10), NOW, new Set())).toBe(14);
    // Boundary just above 7 still falls in the 14 zone (lower exclusive).
    expect(
      pickPendingExpiryWarning(withEndsAt(7.01), NOW, new Set()),
    ).toBe(14);
  });

  it("picks the 7-day window in the (1, 7] zone", () => {
    expect(pickPendingExpiryWarning(withEndsAt(7), NOW, new Set())).toBe(7);
    expect(pickPendingExpiryWarning(withEndsAt(3), NOW, new Set())).toBe(7);
    expect(
      pickPendingExpiryWarning(withEndsAt(1.01), NOW, new Set()),
    ).toBe(7);
  });

  it("picks the 1-day window in the (0, 1] zone", () => {
    expect(pickPendingExpiryWarning(withEndsAt(1), NOW, new Set())).toBe(1);
    expect(
      pickPendingExpiryWarning(withEndsAt(0.5), NOW, new Set()),
    ).toBe(1);
  });

  it("picks the 0-day final notification within 24h after expiry, but not earlier or later", () => {
    // Exactly at expiry (daysUntil === 0) → falls in (-1, 0] zone.
    expect(pickPendingExpiryWarning(withEndsAt(0), NOW, new Set())).toBe(0);
    // 12 hours past expiry — still inside the (-1, 0] zone.
    expect(
      pickPendingExpiryWarning(withEndsAt(-0.5), NOW, new Set()),
    ).toBe(0);
    // 1 day past expiry — boundary is exclusive, so we go quiet.
    expect(pickPendingExpiryWarning(withEndsAt(-1), NOW, new Set())).toBeNull();
    // Long-expired shop must not get a stale final notice.
    expect(pickPendingExpiryWarning(withEndsAt(-30), NOW, new Set())).toBeNull();
  });

  it("returns null when the eligible window has already been sent for this subscription period", () => {
    const s = withEndsAt(5);
    // 5 days remaining → would normally fire D=7. With 7 stamped as
    // already sent, we should NOT reach back up to D=14 (too stale)
    // because the shop is no longer in the (7, 14] zone.
    expect(pickPendingExpiryWarning(s, NOW, new Set([7]))).toBeNull();
  });

  it("surfaces the most-urgent unfired window, skipping looser ones already delivered", () => {
    // Daily-cadence path: at 13 days remaining the 14-day was already
    // sent yesterday, and we should sit silent until we cross into
    // the next zone.
    expect(
      pickPendingExpiryWarning(withEndsAt(13), NOW, new Set([14])),
    ).toBeNull();
    // At 6 days remaining the 14-day was sent before; the eligible
    // unfired window is now 7.
    expect(
      pickPendingExpiryWarning(withEndsAt(6), NOW, new Set([14])),
    ).toBe(7);
    // At 12 hours remaining with both 14 and 7 sent: we fire 1.
    expect(
      pickPendingExpiryWarning(withEndsAt(0.5), NOW, new Set([14, 7])),
    ).toBe(1);
  });

  it("treats `active` subscriptions identically to `launch_free`", () => {
    const s = withEndsAt(7, { subscriptionStatus: "active" });
    expect(pickPendingExpiryWarning(s, NOW, new Set())).toBe(7);
  });

  it("does not mutate the provided `alreadySent` set", () => {
    const sent = new Set([14]);
    pickPendingExpiryWarning(withEndsAt(5), NOW, sent);
    expect(Array.from(sent)).toEqual([14]);
  });
});
