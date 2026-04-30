import { useEffect, useRef, useState } from "react";

/**
 * Window after the layout pass before we scroll/highlight, so onLayout has
 * a chance to populate the row Y map. Exported so tests can advance fake
 * timers by exactly this amount.
 */
export const DEEP_LINK_SCROLL_DELAY_MS = 120;

/**
 * How long the highlight stays visible before fading. Long enough to draw
 * the eye, short enough to be gone before the user starts toggling. Also
 * exported for tests so the constant lives in exactly one place.
 */
export const DEEP_LINK_HIGHLIGHT_DURATION_MS = 2200;

/**
 * Minimal interface of the parts of `ScrollView` that we actually use,
 * so test harnesses can pass a plain object with a spy `scrollTo`.
 */
export interface ScrollableRefLike {
  scrollTo: (opts: { y: number; animated?: boolean }) => void;
}

export interface DeepLinkRefs {
  scrollRef: { current: ScrollableRefLike | null };
  rowYsRef: { current: Record<string, number> };
  listYRef: { current: number };
}

export interface UseDeepLinkParams {
  /** Target row id read from `?category=<id>`. Null = no deep-link. */
  targetCategory: string | null;
  /**
   * Set of category ids that exist in the loaded preference data. The
   * effect waits until the target id is in this set before scrolling, so
   * that a deep-link to a category we haven't loaded yet doesn't silently
   * miss because the row hadn't been rendered yet.
   */
  knownCategoryIds: ReadonlySet<string> | null;
  /** Refs for the ScrollView and per-row Y positions. */
  refs: DeepLinkRefs;
}

export interface UseDeepLinkResult {
  /** Currently highlighted row id, or null when nothing is highlighted. */
  highlightedCategory: string | null;
}

/**
 * Encapsulates the "Manage in Settings" deep-link behaviour:
 *
 *   1. Wait until the preferences data is loaded and contains the
 *      requested row id.
 *   2. After {@link DEEP_LINK_SCROLL_DELAY_MS} (one layout pass) scroll
 *      the matching row into view at the top of the viewport.
 *   3. Highlight it for {@link DEEP_LINK_HIGHLIGHT_DURATION_MS}, then
 *      fade.
 *   4. Never re-fire for the same target — the scroll/highlight is one
 *      shot per arrival. The internal "handled" flag resets when the
 *      target id changes, so navigating back with a different category
 *      still works.
 *
 * Extracted from the screen so its timing/layout contract can be unit
 * tested without rendering the full preferences screen (which transitively
 * pulls in expo-router, safe-area, gradients, react-query, etc).
 */
export function useNotificationPreferenceDeepLink({
  targetCategory,
  knownCategoryIds,
  refs,
}: UseDeepLinkParams): UseDeepLinkResult {
  const [highlightedCategory, setHighlightedCategory] = useState<string | null>(
    null,
  );
  const handledTargetRef = useRef<string | null>(null);

  // Reset the "already handled" guard when the deep-link target itself
  // changes, so navigating from one category to another still scrolls.
  useEffect(() => {
    handledTargetRef.current = null;
  }, [targetCategory]);

  useEffect(() => {
    if (!targetCategory || !knownCategoryIds) return;
    if (handledTargetRef.current === targetCategory) return;
    if (!knownCategoryIds.has(targetCategory)) return;
    handledTargetRef.current = targetCategory;

    const scrollTimer = setTimeout(() => {
      const rowY = refs.rowYsRef.current[targetCategory];
      if (typeof rowY === "number") {
        const target = Math.max(0, refs.listYRef.current + rowY - 12);
        refs.scrollRef.current?.scrollTo({ y: target, animated: true });
      }
      setHighlightedCategory(targetCategory);
    }, DEEP_LINK_SCROLL_DELAY_MS);

    const clearHighlightTimer = setTimeout(() => {
      setHighlightedCategory((prev) =>
        prev === targetCategory ? null : prev,
      );
    }, DEEP_LINK_HIGHLIGHT_DURATION_MS);

    return () => {
      clearTimeout(scrollTimer);
      clearTimeout(clearHighlightTimer);
    };
  }, [targetCategory, knownCategoryIds, refs]);

  return { highlightedCategory };
}
