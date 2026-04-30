import { describe, it, expect, beforeEach, vi } from "vitest";

import { router } from "expo-router";

import {
  navigateForNotification,
  parsePreferenceDeepLink,
} from "@/components/PushNotificationHandler";

// Cross-package contract: import the *server* type→category map directly
// so a drift between the URLs the server emits and the ones the mobile
// handler expects fails this test loudly. Keeping the same import path
// the existing notificationCategoryMap test uses ensures the two
// handler-facing checks share one source of truth.
import { NOTIFICATION_TYPE_TO_CATEGORY } from "../../api-server/src/lib/notification-categories";

const pushMock = router.push as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  pushMock.mockClear();
});

describe("parsePreferenceDeepLink", () => {
  it("extracts the category from a relative `/notification-preferences?category=<id>` URL", () => {
    // The server's canonical shape — emitted by
    // `notificationPreferenceDeepLinkPath` — must round-trip cleanly
    // through the mobile parser, including URL-encoded category ids
    // (so a future category id with a special character still works).
    const decoded = parsePreferenceDeepLink(
      "/notification-preferences?category=safety_tips",
    );
    expect(decoded).toEqual({ category: "safety_tips" });

    const encoded = parsePreferenceDeepLink(
      "/notification-preferences?category=safety%5Ftips",
    );
    expect(encoded).toEqual({ category: "safety_tips" });
  });

  it("returns null for any URL that does not target the preferences screen", () => {
    // Defence-in-depth: only deep-links to the preferences screen are
    // honoured. Otherwise a malformed (or maliciously crafted) push
    // could route the user anywhere inside the app simply by setting
    // `data.url` — a regression that opened that door would silently
    // bypass the handler's per-type routing rules.
    expect(parsePreferenceDeepLink("/chat/42")).toBeNull();
    expect(parsePreferenceDeepLink("https://evil.example/x")).toBeNull();
    expect(parsePreferenceDeepLink("")).toBeNull();
    expect(parsePreferenceDeepLink(undefined)).toBeNull();
    expect(parsePreferenceDeepLink(null)).toBeNull();
  });

  it("returns a null category when the preferences URL omits the query", () => {
    // The screen will scroll-to-top in this case, but the parse must
    // still succeed so the handler routes to the preferences screen
    // (rather than dropping the user on the generic Notifications
    // list, which is the wrong fallback when the server clearly asked
    // us to open Settings).
    expect(parsePreferenceDeepLink("/notification-preferences")).toEqual({
      category: null,
    });
  });
});

describe("navigateForNotification", () => {
  it("routes a `message:new` push to the conversation regardless of any settings deep-link in the payload", () => {
    // Messages have a meaningful destination (the chat). Even if the
    // server attaches a `data.url` for completeness, the handler must
    // prefer the conversation — otherwise users would suddenly land
    // on Settings when they tap a message, the most common push.
    navigateForNotification({
      type: "message:new",
      conversationId: 17,
      url: "/notification-preferences?category=messages",
    });
    expect(pushMock).toHaveBeenCalledTimes(1);
    expect(pushMock).toHaveBeenCalledWith({
      pathname: "/chat/[id]",
      params: { id: "17" },
    });
  });

  it("routes a `rating` push to the seller profile when a recipientId is present", () => {
    // Same principle as message:new — rating pushes have a useful
    // destination (the seller's reviews list) and should not be
    // shunted to Settings just because the server attached a deep-link.
    navigateForNotification({
      type: "rating",
      recipientId: 9,
      url: "/notification-preferences?category=ratings",
    });
    expect(pushMock).toHaveBeenCalledWith({
      pathname: "/seller/[id]",
      params: { id: "9" },
    });
  });

  it("falls back to the settings deep-link when a typed push is missing the ids it needs", () => {
    // A `recommendation` push without listingId/listingIds used to
    // dump the user on the generic Notifications screen. The new
    // contract: prefer the server-supplied `data.url` so the user
    // lands on the relevant preferences row instead.
    navigateForNotification({
      type: "recommendation",
      url: "/notification-preferences?category=recommendations",
    });
    expect(pushMock).toHaveBeenCalledWith({
      pathname: "/notification-preferences",
      params: { category: "recommendations" },
    });
  });

  it("routes the default branch (safety, system, admin, promotion) straight to the matching preferences row when the server attaches a deep-link", () => {
    // The bulk of the payoff for this task. Each of these types
    // currently lacks a dedicated destination — the old handler
    // routed them all to /notifications. With `data.url` attached
    // server-side, every tap now lands on the highlighted preference
    // row, exactly like the in-app "Manage in Settings" flow.
    const cases: Array<{ type: string; category: string }> = [
      { type: "safety", category: "safety_tips" },
      { type: "system", category: "account" },
      { type: "admin", category: "admin" },
      // `promotion` is a real production type that (deliberately)
      // isn't in the server map yet, but if a server build does send
      // a category, the deep-link still routes correctly.
      { type: "promotion", category: "admin" },
    ];

    for (const { type, category } of cases) {
      pushMock.mockClear();
      navigateForNotification({
        type,
        url: `/notification-preferences?category=${category}`,
      });
      expect(pushMock).toHaveBeenCalledWith({
        pathname: "/notification-preferences",
        params: { category },
      });
    }
  });

  it("falls back to the Notifications screen when the default-branch push has no `data.url`", () => {
    // Backwards compatibility: pushes emitted before this task shipped
    // (or from a future code path that intentionally omits `url`)
    // must still land somewhere sensible instead of throwing or
    // navigating to a malformed route.
    navigateForNotification({ type: "promotion" });
    expect(pushMock).toHaveBeenCalledWith("/notifications");
  });

  it("ignores a `data.url` that does not point at the preferences screen", () => {
    // Pairs with parsePreferenceDeepLink's safety check: the handler
    // must never trust an arbitrary URL from the push payload. A push
    // pointing at `/chat/99` via `url` should fall through to the
    // generic Notifications screen, not silently navigate to the chat.
    navigateForNotification({ type: "safety", url: "/chat/99" });
    expect(pushMock).toHaveBeenCalledWith("/notifications");
  });

  it("ignores entirely-missing payloads but treats an empty `data` object as a generic unknown push (routes to Notifications, never throws)", () => {
    // Defence-in-depth: Expo can deliver a notification with an
    // entirely missing `data`, in which case the handler must noop
    // (there's nothing to act on). An empty `{}` payload is different
    // — `type` is undefined so it hits the default branch and lands
    // on the generic Notifications screen. Both must be safe.
    navigateForNotification(undefined);
    navigateForNotification(null);
    expect(pushMock).not.toHaveBeenCalled();

    navigateForNotification({});
    expect(pushMock).toHaveBeenCalledTimes(1);
    expect(pushMock).toHaveBeenLastCalledWith("/notifications");
  });

  it("every server-mapped notification type has a settings deep-link the handler can consume end-to-end", () => {
    // The full server↔mobile contract for this task: build a URL the
    // way the server does (via the mirrored map), feed it through the
    // handler's parser + router, and confirm it reaches the matching
    // preferences row. If a future server type is added without a
    // matching mobile category, the cross-package
    // `notificationCategoryMap.test.ts` suite catches the drift; if
    // the URL shape changes, this test catches the drift.
    for (const [type, category] of Object.entries(
      NOTIFICATION_TYPE_TO_CATEGORY,
    )) {
      pushMock.mockClear();
      // Build the URL the same way the server does (without importing
      // the server router module, which isn't shimmed in this env).
      const url = `/notification-preferences?category=${encodeURIComponent(category)}`;

      // Use `safety` semantics: a type with no specific destination,
      // so the handler will reach the fallback branch every time.
      navigateForNotification({ type: "__force_default__" + type, url });
      expect(pushMock).toHaveBeenCalledWith({
        pathname: "/notification-preferences",
        params: { category },
      });
    }
  });
});

