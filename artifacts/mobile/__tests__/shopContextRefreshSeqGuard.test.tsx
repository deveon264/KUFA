import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";

// Task #266 — locks in the sequence-guard inside ShopContext.refresh()
// that Task #264 added. An unscoped refresh kicked off by an
// auth-state change can land AFTER a scoped refresh kicked off by a
// route-param change; without the seq guard the unscoped response
// would overwrite the pinned shop with the owner's most-recent one,
// silently snapping the Manage flow back to the wrong storefront.

interface PendingCall {
  resolve: (value: { shop: ShopShape | null }) => void;
  reject: (err: unknown) => void;
  params: { shopId?: number } | undefined;
}

interface ShopShape {
  id: number;
  ownerId: number;
  name: string;
  slug: string;
  status: "pending" | "approved" | "rejected" | "suspended";
  subscriptionStatus: string;
  createdAt: string;
  updatedAt: string;
}

const hoisted = vi.hoisted(() => {
  const pending: PendingCall[] = [];
  const getMyShopMock = vi.fn(
    (params?: { shopId?: number }) =>
      new Promise<{ shop: ShopShape | null }>((resolve, reject) => {
        pending.push({ resolve, reject, params });
      }),
  );
  return { pending, getMyShopMock };
});
const { pending, getMyShopMock } = hoisted;

vi.mock("@/context/AuthContext", () => import("./__mocks__/auth-context"));
vi.mock("@workspace/api-client-react", async () => {
  const actual = await import("./__mocks__/api-client-react");
  return {
    ...actual,
    getMyShop: hoisted.getMyShopMock,
    applyForShop: vi.fn(async () => ({})),
    updateMyShop: vi.fn(async () => ({})),
  };
});

import { MockAuthProvider } from "./__mocks__/auth-context";
import { ShopProvider, useShop } from "@/context/ShopContext";

afterEach(() => {
  pending.length = 0;
  getMyShopMock.mockClear();
});

const LATEST_SHOP: ShopShape = {
  id: 1,
  ownerId: 42,
  name: "Latest (unscoped)",
  slug: "latest",
  status: "approved",
  subscriptionStatus: "active",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const PINNED_SHOP: ShopShape = {
  id: 77,
  ownerId: 42,
  name: "Pinned (scoped)",
  slug: "pinned",
  status: "approved",
  subscriptionStatus: "active",
  createdAt: "2026-02-01T00:00:00.000Z",
  updatedAt: "2026-02-01T00:00:00.000Z",
};

interface ProbeHandle {
  setTargetShopId: (id: number | null) => void;
  shopName: () => string | null | undefined;
}

function Probe({ handleRef }: { handleRef: { current: ProbeHandle | null } }) {
  const { shop, setTargetShopId } = useShop();
  handleRef.current = {
    setTargetShopId,
    shopName: () => (shop === undefined ? undefined : shop?.name ?? null),
  };
  return (
    <div data-testid="probe">
      {shop === undefined ? "(unknown)" : shop?.name ?? "(none)"}
    </div>
  );
}

describe("ShopContext.refresh() — sequence guard", () => {
  it("ignores a stale unscoped response that resolves after a scoped one", async () => {
    const handleRef: { current: ProbeHandle | null } = { current: null };

    render(
      <MockAuthProvider user={{ id: 42, email: "a@b.com" }} token="t">
        <ShopProvider>
          <Probe handleRef={handleRef} />
        </ShopProvider>
      </MockAuthProvider>,
    );

    // Auth-state change fires the initial unscoped refresh on mount.
    await waitFor(() => {
      expect(pending.length).toBe(1);
    });
    const unscopedCall = pending[0];
    expect(unscopedCall.params).toBeUndefined();

    // Route-param change pins the shop, which re-creates the refresh
    // callback (it depends on `targetShopId`) and re-runs the
    // [token, refresh] effect — so a second, scoped GET is dispatched.
    act(() => {
      handleRef.current!.setTargetShopId(PINNED_SHOP.id);
    });
    await waitFor(() => {
      expect(pending.length).toBe(2);
    });
    const scopedCall = pending[1];
    expect(scopedCall.params).toEqual({ shopId: PINNED_SHOP.id });

    // Resolve the SCOPED call first — this is the freshest request and
    // its response should win and become the visible shop.
    await act(async () => {
      scopedCall.resolve({ shop: PINNED_SHOP });
    });
    await waitFor(() => {
      expect(handleRef.current!.shopName()).toBe(PINNED_SHOP.name);
    });

    // Now the stale unscoped request resolves with the owner's
    // most-recent storefront. Without the seq guard this would
    // overwrite `shop` and snap the UI back to the wrong storefront.
    await act(async () => {
      unscopedCall.resolve({ shop: LATEST_SHOP });
    });

    // Give React a microtask to flush any (incorrect) state update.
    await new Promise((r) => setTimeout(r, 0));

    expect(handleRef.current!.shopName()).toBe(PINNED_SHOP.name);
  });
});
