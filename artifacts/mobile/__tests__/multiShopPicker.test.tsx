import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/context/AuthContext", () => import("./__mocks__/auth-context"));
vi.mock("expo-image", () => ({
  Image: (props: Record<string, unknown>) =>
    React.createElement("img", {
      "data-testid": "expo-image",
      src: (props.source as { uri?: string } | undefined)?.uri,
    }),
}));
vi.mock("@/lib/imageUrl", () => ({
  resolveImageUri: (uri: string | null | undefined): string | null => uri ?? null,
  getBaseUrl: () => "",
}));

// Profile.tsx pulls in useShop from ShopContext to drive the non-admin
// shop-row label/destination. Stubbed here so the profile-tab test can
// flip `shop` between { status } variants without standing up a real
// provider that would itself fire network requests.
const useShopMock = vi.fn(() => ({
  shop: null as null | { status: string },
  isLoading: false,
  error: null,
  refresh: vi.fn(async () => {}),
  apply: vi.fn(),
  update: vi.fn(),
  setTargetShopId: vi.fn(),
}));
vi.mock("@/context/ShopContext", () => ({
  useShop: () => useShopMock(),
}));

import ShopPickerScreen from "@/app/shop/picker";
import ProfileScreen from "@/app/(tabs)/profile";
import { ThemeProvider } from "@/context/ThemeContext";
import { MockAuthProvider } from "./__mocks__/auth-context";
import {
  __setMyOwnedShops,
  __setMyOwnedShopsQueryState,
  type Shop,
} from "./__mocks__/api-client-react";
import { router } from "./__mocks__/expo-router";

function makeShop(overrides: Partial<Shop> = {}): Shop {
  return {
    id: 1,
    ownerId: 10,
    name: "Mama's Pastries",
    slug: "mamas-pastries",
    bio: null,
    logoUrl: "/uploads/logo.png",
    bannerUrl: null,
    city: "Manila",
    vendorFirstName: "Maria",
    vendorLastName: "Reyes",
    vendorImageUrl: null,
    shopAddress: "1 Rizal Ave",
    tinNumber: "123-456-789",
    tinExpiresAt: "2030-01-01",
    tinCertUrl: null,
    tinCertMime: null,
    termsAcceptedAt: new Date().toISOString(),
    status: "approved",
    rejectionReason: null,
    subscriptionStatus: "none",
    subscriptionStartsAt: null,
    subscriptionEndsAt: null,
    approvedAt: null,
    createdAt: new Date("2026-04-01").toISOString(),
    updatedAt: new Date("2026-04-01").toISOString(),
    ...overrides,
  };
}

function renderScreen(
  node: React.ReactElement,
  authOverride?: {
    user: { id: number; email: string; isAdmin?: boolean } | null;
    token: string | null;
  },
) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, staleTime: 0 },
      mutations: { retry: false },
    },
  });
  const auth = authOverride ?? {
    user: { id: 99, email: "admin@kufa.app", isAdmin: true },
    token: "auth-token",
  };
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MockAuthProvider user={auth.user} token={auth.token}>
          {node}
        </MockAuthProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe("Multi-shop picker (Task #265)", () => {
  it("renders a row for every owned shop", () => {
    __setMyOwnedShops([
      makeShop({ id: 1, name: "Mama's Pastries" }),
      makeShop({ id: 2, name: "Reyes Bikes", status: "pending" }),
      makeShop({ id: 3, name: "Coast Coffee", status: "rejected" }),
    ]);

    renderScreen(<ShopPickerScreen />);

    // Each owned shop must render so the admin can pick which one to
    // open — silently dropping a row would strand a storefront with no
    // way to reach its dashboard.
    expect(screen.getByText("Mama's Pastries")).toBeTruthy();
    expect(screen.getByText("Reyes Bikes")).toBeTruthy();
    expect(screen.getByText("Coast Coffee")).toBeTruthy();
    expect(screen.getByText(/You own 3 shops/)).toBeTruthy();
  });

  it("router.replaces into /shop/dashboard with the chosen shopId on tap", () => {
    __setMyOwnedShops([
      makeShop({ id: 11, name: "Shop A" }),
      makeShop({ id: 22, name: "Shop B" }),
    ]);

    renderScreen(<ShopPickerScreen />);

    fireEvent.click(screen.getByText("Shop B"));

    // Must `replace` (not `push`) so back-navigation doesn't strand the
    // user on the picker, and shopId must be the tapped shop's id so
    // ShopContext pins the dashboard / status screen to THAT storefront
    // rather than the owner's most-recently-created one (Task #264).
    expect(router.replace).toHaveBeenCalledWith({
      pathname: "/shop/dashboard",
      params: { shopId: "22" },
    });
  });

  it("auto-redirects single-shop owners straight to the dashboard (no extra hop)", () => {
    __setMyOwnedShops([makeShop({ id: 7, name: "Solo Shop" })]);

    renderScreen(<ShopPickerScreen />);

    // Single-shop admins must never see the picker UI — Task #265
    // explicitly preserves their one-tap shortcut. The screen replaces
    // straight into the dashboard with the shopId pinned the moment
    // the owned-list resolves.
    expect(router.replace).toHaveBeenCalledWith({
      pathname: "/shop/dashboard",
      params: { shopId: "7" },
    });
  });

  it("redirects zero-shop admins to the onboarding entry instead of an empty picker", () => {
    __setMyOwnedShops([]);

    renderScreen(<ShopPickerScreen />);

    // An admin who hasn't applied yet should land on the same
    // onboarding flow non-admins use — leaving them on an empty
    // picker would give no clear next action.
    expect(router.replace).toHaveBeenCalledWith("/shop/onboarding");
  });

  it("does not redirect while the owned-shops query is still loading", () => {
    __setMyOwnedShopsQueryState({
      data: undefined,
      isLoading: true,
      isSuccess: false,
    });

    renderScreen(<ShopPickerScreen />);

    // The auto-redirect effect is gated on `isSuccess` so a fast tap
    // can't fall back to "latest shop" routing while the list is still
    // in flight (the loading-race the picker was designed to fix).
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe("Profile-tab shop entry routing (Task #265)", () => {
  it("routes admins through the picker so the shopId is always pinned", () => {
    useShopMock.mockReturnValue({
      shop: { status: "approved" },
      isLoading: false,
      error: null,
      refresh: vi.fn(async () => {}),
      apply: vi.fn(),
      update: vi.fn(),
      setTargetShopId: vi.fn(),
    });

    renderScreen(<ProfileScreen />);

    fireEvent.click(screen.getByText("Open My Shop"));

    // Admins must always go through /shop/picker — even when their
    // ShopContext currently exposes a shop — because that context
    // surfaces only the most recently created storefront. The picker
    // is what lets them pick any of the others.
    expect(router.push).toHaveBeenCalledWith("/shop/picker");
  });

  it("sends non-admin owners straight to /shop/dashboard for an approved shop", () => {
    useShopMock.mockReturnValue({
      shop: { status: "approved" },
      isLoading: false,
      error: null,
      refresh: vi.fn(async () => {}),
      apply: vi.fn(),
      update: vi.fn(),
      setTargetShopId: vi.fn(),
    });

    renderScreen(<ProfileScreen />, {
      user: { id: 5, email: "seller@kufa.app", isAdmin: false },
      token: "auth-token",
    });

    fireEvent.click(screen.getByText("Open My Shop"));

    // Non-admins are capped at one shop, so the picker would be a
    // pointless detour — they go straight to the dashboard.
    expect(router.push).toHaveBeenCalledWith("/shop/dashboard");
    expect(router.push).not.toHaveBeenCalledWith("/shop/picker");
  });

  it("sends non-admin owners to /shop/status while their shop is pending review", () => {
    useShopMock.mockReturnValue({
      shop: { status: "pending" },
      isLoading: false,
      error: null,
      refresh: vi.fn(async () => {}),
      apply: vi.fn(),
      update: vi.fn(),
      setTargetShopId: vi.fn(),
    });

    renderScreen(<ProfileScreen />, {
      user: { id: 5, email: "seller@kufa.app", isAdmin: false },
      token: "auth-token",
    });

    fireEvent.click(screen.getByText("Shop Application"));

    // Pending / rejected / suspended shops surface their review status
    // page so the seller sees why the shop isn't live yet — never the
    // dashboard, which assumes an approved storefront.
    expect(router.push).toHaveBeenCalledWith("/shop/status");
    expect(router.push).not.toHaveBeenCalledWith("/shop/picker");
  });
});
