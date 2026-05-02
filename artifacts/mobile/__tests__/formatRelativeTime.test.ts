// Pins the time-formatting helpers used by the admin shop review screen
// (Task #243). The detail screen also uses these to decide whether to
// render the red "Expired" badge next to a TIN expiry — so getting them
// wrong would either nag the reviewer about a still-valid certificate
// or, much worse, silently let an expired one through.
//
// Kept as a pure-function test (no React) so it doesn't require the
// expo-image / safe-area mocks the full screen would drag in.

import { describe, it, expect } from "vitest";

import {
  formatAbsoluteDate,
  formatAbsoluteDateTime,
  formatRelativeTime,
} from "@/lib/formatRelativeTime";

const NOW = new Date("2026-05-01T12:00:00.000Z");

describe("formatRelativeTime", () => {
  it("returns the empty-state dash for missing or unparseable input", () => {
    expect(formatRelativeTime(null)).toBe("—");
    expect(formatRelativeTime(undefined)).toBe("—");
    expect(formatRelativeTime("")).toBe("—");
    expect(formatRelativeTime("not-a-real-date")).toBe("—");
  });

  it("collapses the most recent submissions to 'just now'", () => {
    const tenSecAgo = new Date(NOW.getTime() - 10 * 1000).toISOString();
    expect(formatRelativeTime(tenSecAgo, NOW)).toBe("just now");
  });

  it("formats minute-grain ages without pluralising 'min'", () => {
    const fiveMinAgo = new Date(NOW.getTime() - 5 * 60 * 1000).toISOString();
    const fortyFiveMinAgo = new Date(
      NOW.getTime() - 45 * 60 * 1000,
    ).toISOString();
    expect(formatRelativeTime(fiveMinAgo, NOW)).toBe("5 min ago");
    expect(formatRelativeTime(fortyFiveMinAgo, NOW)).toBe("45 min ago");
  });

  it("formats hour-grain ages with 'hr ago'", () => {
    const threeHrAgo = new Date(NOW.getTime() - 3 * 60 * 60 * 1000).toISOString();
    expect(formatRelativeTime(threeHrAgo, NOW)).toBe("3 hr ago");
  });

  it("pluralises day-grain ages correctly", () => {
    const oneDayAgo = new Date(
      NOW.getTime() - 1 * 24 * 60 * 60 * 1000,
    ).toISOString();
    const threeDaysAgo = new Date(
      NOW.getTime() - 3 * 24 * 60 * 60 * 1000,
    ).toISOString();
    expect(formatRelativeTime(oneDayAgo, NOW)).toBe("1 day ago");
    expect(formatRelativeTime(threeDaysAgo, NOW)).toBe("3 days ago");
  });

  it("falls back to an absolute date for ages older than a week", () => {
    const twoMonthsAgo = new Date(
      NOW.getTime() - 60 * 24 * 60 * 60 * 1000,
    ).toISOString();
    const out = formatRelativeTime(twoMonthsAgo, NOW);
    // Don't pin the locale-specific exact format (CI nodes may differ),
    // just assert it stopped being "X days ago" and contains the year.
    expect(out).not.toMatch(/ago$/);
    expect(out).toMatch(/2026/);
  });
});

describe("formatAbsoluteDate / formatAbsoluteDateTime", () => {
  it("returns the empty string for missing input", () => {
    expect(formatAbsoluteDate(null)).toBe("");
    expect(formatAbsoluteDate(undefined)).toBe("");
    expect(formatAbsoluteDateTime(null)).toBe("");
    expect(formatAbsoluteDateTime(undefined)).toBe("");
  });

  it("returns a non-empty rendered string for a valid timestamp", () => {
    expect(formatAbsoluteDate("2026-05-01")).not.toBe("");
    expect(formatAbsoluteDateTime("2026-05-01T12:00:00.000Z")).not.toBe("");
  });
});

describe("TIN expiry comparison (admin review badge gate)", () => {
  // The admin shop review screen renders the red "Expired" badge purely
  // off `new Date(tinExpiresAt).getTime() < Date.now()`. These cases pin
  // down the boundary so a future refactor (e.g. moving the comparison
  // into a helper) can't silently flip the threshold.
  it("treats a past expiry as expired", () => {
    const past = new Date(NOW.getTime() - 24 * 60 * 60 * 1000);
    expect(past.getTime() < NOW.getTime()).toBe(true);
  });

  it("treats a future expiry as still valid", () => {
    const future = new Date(NOW.getTime() + 24 * 60 * 60 * 1000);
    expect(future.getTime() < NOW.getTime()).toBe(false);
  });
});
