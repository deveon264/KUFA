import { describe, it, expect } from "vitest";

import {
  NOTIFICATION_TYPE_TO_NAVIGATE_CATEGORY,
  NON_MUTABLE_NOTIFICATION_TYPES,
  NOT_MUTABLE,
  getCategoryForNotificationType,
  getNavigateCategoryForNotificationType,
} from "@/lib/notificationCategoryMap";

// The cross-package contract: import the *server* category map directly
// so a drift between server and mobile fails this test loudly. The
// server file is intentionally pure (no DB / Drizzle imports), so it can
// be loaded into the mobile vitest environment with no shimming.
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_TYPE_TO_CATEGORY,
  categoryForNotificationType,
} from "../../api-server/src/lib/notification-categories";

describe("notification deep-link category mapping (server ⇄ mobile contract)", () => {
  it("every server notification type has a matching mobile navigation category", () => {
    // The "Manage in Settings" link relies on the mobile map covering
    // every server-side type. If the server adds a new type and the
    // mobile map is forgotten, the deep-link silently lands at the top
    // of the preferences screen — which is exactly the regression this
    // test exists to prevent.
    const serverTypes = Object.keys(NOTIFICATION_TYPE_TO_CATEGORY).sort();
    const mobileTypes = Object.keys(NOTIFICATION_TYPE_TO_NAVIGATE_CATEGORY).sort();
    expect(mobileTypes).toEqual(serverTypes);
  });

  it("server and mobile maps agree on the destination category id for every type", () => {
    // Same destination id on both sides — a typo on either side would
    // mean the deep-link scrolls to the wrong (or non-existent) row.
    for (const [type, serverCategory] of Object.entries(
      NOTIFICATION_TYPE_TO_CATEGORY,
    )) {
      const mobileCategory = NOTIFICATION_TYPE_TO_NAVIGATE_CATEGORY[type];
      expect(
        mobileCategory,
        `mobile is missing notification type "${type}"`,
      ).toBe(serverCategory);

      // Round-trip through both functions to make sure the public
      // helpers (which is what production code actually calls) behave
      // the same way as the underlying record lookup.
      expect(categoryForNotificationType(type)).toBe(serverCategory);
      expect(getNavigateCategoryForNotificationType(type)).toBe(serverCategory);
    }
  });

  it("every mapped destination id exists in NOTIFICATION_CATEGORIES", () => {
    // The preferences screen renders one row per entry in
    // NOTIFICATION_CATEGORIES. A deep-link to a non-existent row would
    // fail silently because the highlight effect short-circuits when
    // the id isn't in the loaded data — so the contract is "the
    // mapped id MUST be a known category".
    const knownCategoryIds = new Set(NOTIFICATION_CATEGORIES.map((c) => c.id));
    for (const [type, category] of Object.entries(
      NOTIFICATION_TYPE_TO_CATEGORY,
    )) {
      expect(
        knownCategoryIds.has(category),
        `type "${type}" maps to unknown category "${category}"`,
      ).toBe(true);
    }
  });

  it("non-mutable types map to the always-on `account` row on mobile and surface NOT_MUTABLE for mute flows", () => {
    // The `system` notification type is intentionally always-on
    // (security/account messages must reach the user). Mute UIs use
    // `getCategoryForNotificationType` and get the NOT_MUTABLE
    // sentinel; the "Manage in Settings" deep-link uses
    // `getNavigateCategoryForNotificationType` and gets the `account`
    // row id so the user can still be shown *where* the always-on
    // toggle lives. This test pins both behaviours so a future refactor
    // can't accidentally collapse them.
    for (const type of NON_MUTABLE_NOTIFICATION_TYPES) {
      const category = NOTIFICATION_TYPE_TO_NAVIGATE_CATEGORY[type];
      expect(category, `non-mutable type "${type}" must map to a row`).toBeDefined();

      const def = NOTIFICATION_CATEGORIES.find((c) => c.id === category);
      expect(def, `category "${category}" must be defined on the server`).toBeDefined();
      expect(def?.mutable).toBe(false);

      expect(getCategoryForNotificationType(type)).toBe(NOT_MUTABLE);
      expect(getNavigateCategoryForNotificationType(type)).toBe(category);
    }
  });

  it("unknown notification types return null on both sides (fail-open)", () => {
    // A novel type the server hasn't classified yet should not silence
    // the push and should not crash the mobile deep-link — both sides
    // return null so callers can fall through to safe defaults.
    expect(categoryForNotificationType("definitely-not-a-real-type")).toBeNull();
    expect(
      getNavigateCategoryForNotificationType("definitely-not-a-real-type"),
    ).toBeNull();
    expect(
      getCategoryForNotificationType("definitely-not-a-real-type"),
    ).toBeNull();
  });
});
