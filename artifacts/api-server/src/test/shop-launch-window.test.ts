import { describe, expect, it } from "vitest";
import type { Shop } from "@workspace/db/schema";
import { BOOST_DURATION_DAYS } from "@workspace/api-zod";
import {
  computeBoostEndsAt,
  getEffectiveShopVisibility,
} from "../lib/shop-launch-window";

const NOW = new Date("2026-05-01T12:00:00Z");
const FUTURE = new Date("2026-06-01T12:00:00Z");
const PAST = new Date("2026-04-01T12:00:00Z");

function makeShop(overrides: Partial<Shop> = {}): Shop {
  return {
    id: 1,
    ownerId: 1,
    name: "Test",
    slug: "test",
    bio: null,
    logoUrl: null,
    bannerUrl: null,
    city: null,
    status: "approved",
    rejectionReason: null,
    approvedAt: NOW,
    subscriptionStatus: "launch_free",
    subscriptionStartsAt: NOW,
    subscriptionEndsAt: FUTURE,
    // Task #238 — vendor identity & TIN compliance columns. The launch-window
    // helpers don't read these, but the `Shop` type now requires them, so
    // null them out here so the fixture stays a complete `Shop`.
    vendorFirstName: null,
    vendorLastName: null,
    vendorImageUrl: null,
    shopAddress: null,
    tinNumber: null,
    tinExpiresAt: null,
    tinCertUrl: null,
    tinCertMime: null,
    termsAcceptedAt: null,
    lastWarningMessage: null,
    lastWarningAt: null,
    deletedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe("computeBoostEndsAt", () => {
  it("adds exactly BOOST_DURATION_DAYS days", () => {
    const start = new Date("2026-05-01T00:00:00Z");
    const end = computeBoostEndsAt(start);
    const diffDays = (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
    expect(diffDays).toBe(BOOST_DURATION_DAYS);
    expect(BOOST_DURATION_DAYS).toBe(7);
  });

  it("does not mutate the input date", () => {
    const start = new Date("2026-05-01T00:00:00Z");
    const startCopy = new Date(start.getTime());
    computeBoostEndsAt(start);
    expect(start.getTime()).toBe(startCopy.getTime());
  });
});

describe("getEffectiveShopVisibility", () => {
  it("returns visible for an approved launch_free shop inside its window", () => {
    const r = getEffectiveShopVisibility(makeShop(), NOW);
    expect(r).toEqual({
      visible: true,
      source: "launch_free",
      hiddenReason: null,
    });
  });

  it("returns visible for an approved active shop inside its window", () => {
    const r = getEffectiveShopVisibility(
      makeShop({ subscriptionStatus: "active" }),
      NOW,
    );
    expect(r).toEqual({
      visible: true,
      source: "active",
      hiddenReason: null,
    });
  });

  it("hides a non-approved shop with reason='not_approved'", () => {
    const r = getEffectiveShopVisibility(
      makeShop({ status: "pending" }),
      NOW,
    );
    expect(r.visible).toBe(false);
    expect(r.hiddenReason).toBe("not_approved");
  });

  it("hides a suspended shop with reason='suspended'", () => {
    const r = getEffectiveShopVisibility(
      makeShop({ status: "suspended" }),
      NOW,
    );
    expect(r.visible).toBe(false);
    expect(r.hiddenReason).toBe("suspended");
  });

  it("hides a past_due shop with reason='past_due'", () => {
    const r = getEffectiveShopVisibility(
      makeShop({ subscriptionStatus: "past_due" }),
      NOW,
    );
    expect(r.visible).toBe(false);
    expect(r.hiddenReason).toBe("past_due");
  });

  it("hides an expired shop with reason='expired'", () => {
    const r = getEffectiveShopVisibility(
      makeShop({
        subscriptionStatus: "expired",
        subscriptionEndsAt: PAST,
      }),
      NOW,
    );
    expect(r.visible).toBe(false);
    expect(r.hiddenReason).toBe("expired");
  });

  it("hides a launch_free shop whose window has elapsed with reason='expired'", () => {
    const r = getEffectiveShopVisibility(
      makeShop({
        subscriptionStatus: "launch_free",
        subscriptionEndsAt: PAST,
      }),
      NOW,
    );
    expect(r.visible).toBe(false);
    expect(r.hiddenReason).toBe("expired");
  });

  it("hides a 'none' shop with reason='no_subscription'", () => {
    const r = getEffectiveShopVisibility(
      makeShop({
        subscriptionStatus: "none",
        subscriptionStartsAt: null,
        subscriptionEndsAt: null,
      }),
      NOW,
    );
    expect(r.visible).toBe(false);
    expect(r.hiddenReason).toBe("no_subscription");
  });

  // Task #246 — admin-owned approved shops always pass the visibility
  // check, regardless of subscription state. The platform's first-party
  // KUFA shop is owned by an admin and we never want it to fall off the
  // marketplace because nobody wired it up to a paid plan.
  it("returns visible with source='admin_override' for an admin-owned approved shop with no subscription", () => {
    const r = getEffectiveShopVisibility(
      makeShop({
        subscriptionStatus: "none",
        subscriptionStartsAt: null,
        subscriptionEndsAt: null,
      }),
      NOW,
      true,
    );
    expect(r).toEqual({
      visible: true,
      source: "admin_override",
      hiddenReason: null,
    });
  });

  it("returns visible with source='admin_override' for an admin-owned approved shop whose subscription has lapsed", () => {
    const r = getEffectiveShopVisibility(
      makeShop({
        subscriptionStatus: "expired",
        subscriptionEndsAt: PAST,
      }),
      NOW,
      true,
    );
    expect(r).toEqual({
      visible: true,
      source: "admin_override",
      hiddenReason: null,
    });
  });

  it("returns visible with source='admin_override' for an admin-owned past_due shop (admin override beats past_due gate)", () => {
    const r = getEffectiveShopVisibility(
      makeShop({ subscriptionStatus: "past_due" }),
      NOW,
      true,
    );
    expect(r.visible).toBe(true);
    expect(r.source).toBe("admin_override");
  });

  // Suspension is enforced before the admin override fires — a misbehaving
  // admin-owned shop must still be pullable via the existing tooling.
  it("hides an admin-owned suspended shop (suspension wins over admin override)", () => {
    const r = getEffectiveShopVisibility(
      makeShop({ status: "suspended" }),
      NOW,
      true,
    );
    expect(r.visible).toBe(false);
    expect(r.hiddenReason).toBe("suspended");
  });

  it("hides an admin-owned non-approved shop (approval still required)", () => {
    const r = getEffectiveShopVisibility(
      makeShop({ status: "pending" }),
      NOW,
      true,
    );
    expect(r.visible).toBe(false);
    expect(r.hiddenReason).toBe("not_approved");
  });
});
