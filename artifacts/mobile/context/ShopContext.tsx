import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  applyForShop,
  getMyShop,
  updateMyShop,
  type Shop,
  type ApplyForShopRequest,
  type UpdateMyShopRequest,
} from "@workspace/api-client-react";

import { useAuth } from "@/context/AuthContext";

const SHOP_CACHE_KEY = "kufa_my_shop_cache_v1";

/**
 * Light-weight client-side mirror of the server's per-user shop. We keep this
 * in a Context (not just a React Query) because:
 *   1. The Profile tab needs to render the right entry row ("Apply" vs.
 *      "Open My Shop") on mount, before the network round-trip completes.
 *      A persistent AsyncStorage cache eliminates the flash-of-wrong-state.
 *   2. Several screens (status, dashboard, apply) need to subscribe to the
 *      same data; threading react-query through every parent would force
 *      extra re-fetches and complicate the optimistic resubmit flow.
 *
 * The cache stores `null` to mean "we asked and the user has no shop", so we
 * can distinguish that from "we have not asked yet" (`undefined`).
 */
interface ShopContextValue {
  /** undefined = unknown, null = no shop, Shop = the user's shop. */
  shop: Shop | null | undefined;
  /** True the very first time we hit the network, even with a cache hit. */
  isLoading: boolean;
  /** Set when the most recent fetch failed; cleared on success. */
  error: string | null;
  /** Re-fetches /shops/me and overwrites the cache. */
  refresh: () => Promise<void>;
  /** Applies for a new shop and updates context + cache atomically. */
  apply: (input: ApplyForShopRequest) => Promise<Shop>;
  /** Edits the in-flight shop application and updates context + cache. */
  update: (input: UpdateMyShopRequest) => Promise<Shop>;
  /**
   * Task #264 — point the context at a specific owned shop. Admins own
   * many shops; tapping "Manage shop" on storefront A must open A's
   * dashboard, not the most recently created shop. Screens that live
   * under the Manage flow (`/shop/dashboard`, `/shop/status`,
   * `/shop/apply` in edit mode) call this with the route param so
   * `refresh()` and `update()` are scoped to the tapped shop. Pass
   * `null` to clear (the legacy "latest owned shop" behaviour).
   */
  setTargetShopId: (shopId: number | null) => void;
}

const ShopContext = createContext<ShopContextValue | null>(null);

export function ShopProvider({ children }: { children: React.ReactNode }) {
  const { token, user } = useAuth();
  const [shop, setShop] = useState<Shop | null | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Task #264 — see `setTargetShopId` on ShopContextValue. `null` means
  // "ask the server for the latest owned shop" (the historical default);
  // a number scopes every subsequent /shops/me request to that shop id.
  const [targetShopId, setTargetShopId] = useState<number | null>(null);
  // Task #264 — `refresh()` is called from many places (auth changes,
  // route param changes, pull-to-refresh) and `targetShopId` flips as
  // the user navigates between screens. Without sequencing, an in-flight
  // unscoped GET can resolve AFTER a fresh scoped GET and overwrite the
  // pinned shop with the owner's most-recent one. We tag every request
  // with a monotonic id and only commit the response if it's still the
  // latest one started.
  const refreshSeqRef = React.useRef(0);

  // Hydrate from AsyncStorage as soon as the app boots so the Profile tab
  // can render the correct CTA without waiting for the API. We key the cache
  // by user id so signing out + signing in as a different user doesn't leak
  // the previous user's shop into this one's UI.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!user?.id) {
        setShop(undefined);
        return;
      }
      try {
        const raw = await AsyncStorage.getItem(`${SHOP_CACHE_KEY}:${user.id}`);
        if (cancelled) return;
        if (raw) {
          const parsed = JSON.parse(raw) as Shop | null;
          setShop(parsed);
        }
      } catch {
        // A corrupt cache shouldn't lock the user out of the app — just
        // continue with no cached value and let the network settle it.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const persist = useCallback(
    async (next: Shop | null) => {
      if (!user?.id) return;
      try {
        await AsyncStorage.setItem(
          `${SHOP_CACHE_KEY}:${user.id}`,
          JSON.stringify(next),
        );
      } catch {
        // Cache failures are non-fatal; surface nothing.
      }
    },
    [user?.id],
  );

  const refresh = useCallback(async () => {
    if (!token) {
      setShop(undefined);
      return;
    }
    // Task #264 — claim a sequence number for this in-flight request and
    // ignore the response if a newer refresh has already started while
    // we were awaiting the network. Without this guard, an unscoped
    // refresh from auth-state-change can land AFTER a scoped refresh
    // from a route param change and overwrite the pinned shop with the
    // owner's most recent one.
    const seq = ++refreshSeqRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const res = await getMyShop(
        targetShopId !== null ? { shopId: targetShopId } : undefined,
      );
      if (seq !== refreshSeqRef.current) return;
      const next = res.shop ?? null;
      setShop(next);
      await persist(next);
    } catch (e: unknown) {
      if (seq !== refreshSeqRef.current) return;
      setError(e instanceof Error ? e.message : "Failed to load shop");
    } finally {
      if (seq === refreshSeqRef.current) setIsLoading(false);
    }
  }, [token, persist, targetShopId]);

  // Whenever auth state changes, refetch. Logging out clears the local view
  // so the Profile tab snaps back to "Switch to Shop" for the next user.
  useEffect(() => {
    if (!token) {
      setShop(undefined);
      // Clear any pinned shop target on logout so the next user doesn't
      // inherit the previous user's Manage-flow scoping.
      setTargetShopId(null);
      return;
    }
    void refresh();
  }, [token, refresh]);

  const apply = useCallback(
    async (input: ApplyForShopRequest) => {
      const created = await applyForShop(input);
      setShop(created);
      await persist(created);
      return created;
    },
    [persist],
  );

  const update = useCallback(
    async (input: UpdateMyShopRequest) => {
      // Mirror `refresh()` — when a shop id is pinned, scope the PATCH to
      // it so an admin editing storefront A doesn't accidentally rewrite
      // their most-recent storefront B (Task #264).
      const updated = await updateMyShop(
        input,
        targetShopId !== null ? { shopId: targetShopId } : undefined,
      );
      setShop(updated);
      await persist(updated);
      return updated;
    },
    [persist, targetShopId],
  );

  const value = useMemo<ShopContextValue>(
    () => ({ shop, isLoading, error, refresh, apply, update, setTargetShopId }),
    [shop, isLoading, error, refresh, apply, update],
  );

  return <ShopContext.Provider value={value}>{children}</ShopContext.Provider>;
}

export function useShop(): ShopContextValue {
  const ctx = useContext(ShopContext);
  if (!ctx) {
    throw new Error("useShop must be used inside a <ShopProvider />");
  }
  return ctx;
}
