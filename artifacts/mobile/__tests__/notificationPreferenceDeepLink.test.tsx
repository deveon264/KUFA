import React, { useRef } from "react";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEEP_LINK_HIGHLIGHT_DURATION_MS,
  DEEP_LINK_SCROLL_DELAY_MS,
  type ScrollableRefLike,
  useNotificationPreferenceDeepLink,
} from "@/lib/useNotificationPreferenceDeepLink";
import {
  NOTIFICATION_TYPE_TO_NAVIGATE_CATEGORY,
  getNavigateCategoryForNotificationType,
} from "@/lib/notificationCategoryMap";

interface HarnessProps {
  targetCategory: string | null;
  knownIds: string[] | null;
  /** Y position of each row inside the list container. */
  rowYs: Record<string, number>;
  /** Y position of the list container inside the ScrollView. */
  listY: number;
  scrollSpy: ScrollableRefLike;
  onHighlight: (next: string | null) => void;
}

// Minimal renderer that exposes the hook's behaviour to the test. We deliberately
// don't render the full preferences screen — that screen pulls in expo-router,
// safe-area, gradients, react-query etc. which aren't worth shimming when the
// behaviour we care about is entirely encapsulated in the hook.
function Harness({
  targetCategory,
  knownIds,
  rowYs,
  listY,
  scrollSpy,
  onHighlight,
}: HarnessProps) {
  const scrollRef = useRef<ScrollableRefLike | null>(scrollSpy);
  const rowYsRef = useRef<Record<string, number>>(rowYs);
  const listYRef = useRef<number>(listY);

  // Keep the refs in sync with the latest props so a test can simulate
  // layout settling between renders without unmounting the harness.
  rowYsRef.current = rowYs;
  listYRef.current = listY;

  const refs = React.useMemo(
    () => ({ scrollRef, rowYsRef, listYRef }),
    [],
  );

  const knownCategoryIds = React.useMemo(
    () => (knownIds ? new Set(knownIds) : null),
    [knownIds],
  );

  const { highlightedCategory } = useNotificationPreferenceDeepLink({
    targetCategory,
    knownCategoryIds,
    refs,
  });

  // Surface the highlight value to the test via a callback rather than
  // through DOM, since happy-dom doesn't render React Native primitives.
  React.useEffect(() => {
    onHighlight(highlightedCategory);
  }, [highlightedCategory, onHighlight]);

  return null;
}

interface SetupOptions {
  targetCategory: string | null;
  knownIds?: string[] | null;
  rowYs?: Record<string, number>;
  listY?: number;
}

const DEFAULT_KNOWN_IDS = [
  "messages",
  "ratings",
  "safety_tips",
  "admin",
  "account",
];

function resolveKnownIds(opts: SetupOptions): string[] | null {
  // Use `in` rather than `??` so an explicit `null` (which represents
  // "data still loading") survives the call instead of being replaced
  // by the default list.
  if ("knownIds" in opts) return opts.knownIds ?? null;
  return DEFAULT_KNOWN_IDS;
}

function setup(opts: SetupOptions) {
  const scrollSpy: ScrollableRefLike = { scrollTo: vi.fn() };
  const highlights: Array<string | null> = [];
  const onHighlight = (next: string | null) => {
    highlights.push(next);
  };

  const utils = render(
    <Harness
      targetCategory={opts.targetCategory}
      knownIds={resolveKnownIds(opts)}
      rowYs={opts.rowYs ?? {}}
      listY={opts.listY ?? 0}
      scrollSpy={scrollSpy}
      onHighlight={onHighlight}
    />,
  );

  return {
    ...utils,
    scrollSpy,
    highlights,
    rerender: (next: SetupOptions) => {
      utils.rerender(
        <Harness
          targetCategory={next.targetCategory}
          knownIds={resolveKnownIds(next)}
          rowYs={next.rowYs ?? {}}
          listY={next.listY ?? 0}
          scrollSpy={scrollSpy}
          onHighlight={onHighlight}
        />,
      );
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useNotificationPreferenceDeepLink", () => {
  it("scrolls the matching row into view and highlights it after the layout delay", () => {
    const { scrollSpy, highlights } = setup({
      targetCategory: "safety_tips",
      rowYs: { messages: 0, ratings: 80, safety_tips: 240 },
      listY: 50,
    });

    // Nothing should happen before the layout delay elapses — the hook
    // intentionally waits one frame so onLayout has populated the row Y
    // map before we try to scroll.
    expect(scrollSpy.scrollTo).not.toHaveBeenCalled();
    expect(highlights.at(-1)).toBe(null);

    act(() => {
      vi.advanceTimersByTime(DEEP_LINK_SCROLL_DELAY_MS);
    });

    // listY (50) + rowY (240) - 12px breathing room = 278.
    expect(scrollSpy.scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollSpy.scrollTo).toHaveBeenCalledWith({ y: 278, animated: true });
    expect(highlights.at(-1)).toBe("safety_tips");
  });

  it("clears the highlight after the highlight duration", () => {
    const { highlights } = setup({
      targetCategory: "messages",
      rowYs: { messages: 0 },
      listY: 0,
    });

    act(() => {
      vi.advanceTimersByTime(DEEP_LINK_SCROLL_DELAY_MS);
    });
    expect(highlights.at(-1)).toBe("messages");

    // Just before the highlight duration elapses, it should still be on.
    act(() => {
      vi.advanceTimersByTime(
        DEEP_LINK_HIGHLIGHT_DURATION_MS - DEEP_LINK_SCROLL_DELAY_MS - 1,
      );
    });
    expect(highlights.at(-1)).toBe("messages");

    // One more tick past the threshold and it clears.
    act(() => {
      vi.advanceTimersByTime(2);
    });
    expect(highlights.at(-1)).toBe(null);
  });

  it("clamps the scroll target to 0 so a row that resolves above the list never scrolls negative", () => {
    // If onLayout reports an unexpectedly low Y (e.g. a layout race
    // between the banner showing/hiding), we'd rather sit at the top
    // than scroll into negative coordinates and have the ScrollView
    // bounce.
    const { scrollSpy } = setup({
      targetCategory: "messages",
      rowYs: { messages: -200 },
      listY: 50,
    });

    act(() => {
      vi.advanceTimersByTime(DEEP_LINK_SCROLL_DELAY_MS);
    });
    expect(scrollSpy.scrollTo).toHaveBeenCalledWith({ y: 0, animated: true });
  });

  it("does nothing when no target category is provided", () => {
    const { scrollSpy, highlights } = setup({
      targetCategory: null,
      rowYs: { messages: 0 },
    });

    act(() => {
      vi.advanceTimersByTime(DEEP_LINK_HIGHLIGHT_DURATION_MS + 100);
    });

    expect(scrollSpy.scrollTo).not.toHaveBeenCalled();
    // Only the initial "null" highlight value should have been emitted.
    expect(highlights.every((h) => h === null)).toBe(true);
  });

  it("waits until the data has loaded (knownIds non-null) before scrolling", () => {
    // Production code passes `knownCategoryIds = null` while the
    // preferences query is loading. The hook must not scroll until the
    // data arrives — otherwise we'd land on the top of the screen
    // because rowYs hasn't been populated yet.
    const { rerender, scrollSpy, highlights } = setup({
      targetCategory: "ratings",
      knownIds: null,
      rowYs: {},
    });

    act(() => {
      vi.advanceTimersByTime(DEEP_LINK_HIGHLIGHT_DURATION_MS + 100);
    });
    expect(scrollSpy.scrollTo).not.toHaveBeenCalled();
    expect(highlights.at(-1)).toBe(null);

    // Now data loads with the row populated.
    rerender({
      targetCategory: "ratings",
      knownIds: ["messages", "ratings", "admin"],
      rowYs: { messages: 0, ratings: 100, admin: 200 },
      listY: 0,
    });

    act(() => {
      vi.advanceTimersByTime(DEEP_LINK_SCROLL_DELAY_MS);
    });
    expect(scrollSpy.scrollTo).toHaveBeenCalledWith({ y: 88, animated: true });
    expect(highlights.at(-1)).toBe("ratings");
  });

  it("does not scroll when the deep-link target is not a known category id", () => {
    // E.g. someone opens /notification-preferences?category=garbage
    // by hand. We should silently ignore it rather than scroll into
    // a row that doesn't exist.
    const { scrollSpy, highlights } = setup({
      targetCategory: "not_a_real_category",
      knownIds: ["messages", "ratings"],
      rowYs: { messages: 0, ratings: 100 },
    });

    act(() => {
      vi.advanceTimersByTime(DEEP_LINK_HIGHLIGHT_DURATION_MS + 100);
    });
    expect(scrollSpy.scrollTo).not.toHaveBeenCalled();
    expect(highlights.every((h) => h === null)).toBe(true);
  });

  it("does not re-scroll if the parent re-renders with the same target", () => {
    // The "handled" guard means we should fire scroll/highlight exactly
    // once per arriving target, even if React re-renders us several
    // times in a row (which it will, e.g. when the preferences query
    // refetches in the background).
    const { rerender, scrollSpy } = setup({
      targetCategory: "messages",
      rowYs: { messages: 50 },
      listY: 0,
    });

    act(() => {
      vi.advanceTimersByTime(DEEP_LINK_SCROLL_DELAY_MS);
    });
    expect(scrollSpy.scrollTo).toHaveBeenCalledTimes(1);

    // Force several rerenders with the same target. None of them
    // should trigger another scroll.
    for (let i = 0; i < 3; i++) {
      rerender({
        targetCategory: "messages",
        rowYs: { messages: 50 },
        listY: 0,
      });
      act(() => {
        vi.advanceTimersByTime(DEEP_LINK_SCROLL_DELAY_MS);
      });
    }
    expect(scrollSpy.scrollTo).toHaveBeenCalledTimes(1);
  });

  it("re-scrolls when the deep-link target changes to a different category", () => {
    // The user might navigate from one notification card straight to
    // another. The hook resets its internal "handled" flag whenever
    // the target id changes so the new target gets its own scroll.
    const { rerender, scrollSpy, highlights } = setup({
      targetCategory: "messages",
      rowYs: { messages: 0, admin: 400 },
      listY: 0,
    });
    act(() => {
      vi.advanceTimersByTime(DEEP_LINK_HIGHLIGHT_DURATION_MS + 10);
    });
    expect(scrollSpy.scrollTo).toHaveBeenCalledTimes(1);

    rerender({
      targetCategory: "admin",
      rowYs: { messages: 0, admin: 400 },
      listY: 0,
    });
    act(() => {
      vi.advanceTimersByTime(DEEP_LINK_SCROLL_DELAY_MS);
    });
    expect(scrollSpy.scrollTo).toHaveBeenCalledTimes(2);
    expect(scrollSpy.scrollTo).toHaveBeenLastCalledWith({
      y: 388,
      animated: true,
    });
    expect(highlights.at(-1)).toBe("admin");
  });

  it("highlights the right row for every notification type the Notifications screen can deep-link to", () => {
    // End-to-end check: feed every server-side notification type
    // through the mobile navigate map and verify the hook scrolls to
    // the row id that matches. This is the integration that the
    // "Manage in Settings" link relies on, and the most direct way to
    // catch a regression in either the map OR the hook.
    const rowYs: Record<string, number> = {
      messages: 0,
      ratings: 80,
      recommendations: 160,
      safety_tips: 240,
      admin: 320,
      account: 400,
    };
    const knownIds = Object.keys(rowYs);

    for (const type of Object.keys(NOTIFICATION_TYPE_TO_NAVIGATE_CATEGORY)) {
      const category = getNavigateCategoryForNotificationType(type);
      expect(category, `type "${type}" should resolve to a row`).not.toBeNull();

      const { scrollSpy, highlights, unmount } = setup({
        targetCategory: category,
        knownIds,
        rowYs,
        listY: 0,
      });

      act(() => {
        vi.advanceTimersByTime(DEEP_LINK_SCROLL_DELAY_MS);
      });

      const expectedY = Math.max(0, rowYs[category!] - 12);
      expect(scrollSpy.scrollTo).toHaveBeenCalledWith({
        y: expectedY,
        animated: true,
      });
      expect(highlights.at(-1)).toBe(category);

      unmount();
    }
  });
});
