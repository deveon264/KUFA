import { describe, it, expect } from "vitest";
import type { Shop } from "@workspace/db/schema";
import {
  LAUNCH_FREE_DURATION_DAYS,
  LAUNCH_FREE_SHOP_LIMIT,
  computeLaunchFreeEndsAt,
  evaluateLaunchWindow,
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
