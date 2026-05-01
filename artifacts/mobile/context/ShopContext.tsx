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
}

const ShopContext = createContext<ShopContextValue | null>(null);

export function ShopProvider({ children }: { children: React.ReactNode }) {
  const { token, user } = useAuth();
  const [shop, setShop] = useState<Shop | null | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    setIsLoading(true);
    setError(null);
    try {
      const res = await getMyShop();
      const next = res.shop ?? null;
      setShop(next);
      await persist(next);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load shop");
    } finally {
      setIsLoading(false);
    }
  }, [token, persist]);

  // Whenever auth state changes, refetch. Logging out clears the local view
  // so the Profile tab snaps back to "Switch to Shop" for the next user.
  useEffect(() => {
    if (!token) {
      setShop(undefined);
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
      const updated = await updateMyShop(input);
      setShop(updated);
      await persist(updated);
      return updated;
    },
    [persist],
  );

  const value = useMemo<ShopContextValue>(
    () => ({ shop, isLoading, error, refresh, apply, update }),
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
