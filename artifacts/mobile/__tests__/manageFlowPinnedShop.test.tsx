import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";

// Task #266 — locks in the post-submit redirect that Task #264 fixed.
// When admin opens the Manage flow on a pinned shop (route param
// `shopId=<n>`), submitting the apply/edit wizard must redirect to
// /shop/status WITH that same shopId so the status screen continues
// to operate on the same storefront instead of snapping back to the
// owner's most-recently created shop.
const applyMock = vi.fn();
const updateMock = vi.fn();
const refreshMock = vi.fn(async () => {});
const setTargetShopIdMock = vi.fn();

vi.mock("@/context/AuthContext", () => import("./__mocks__/auth-context"));
vi.mock("@/context/ShopContext", () => ({
  useShop: () => ({
    shop: null,
    isLoading: false,
    error: null,
    refresh: refreshMock,
    apply: applyMock,
    update: updateMock,
    setTargetShopId: setTargetShopIdMock,
  }),
}));
vi.mock("@/context/ThemeContext", async () => {
  const { lightColors } = await import("@/constants/colors");
  return {
    useColors: () => lightColors,
    useTheme: () => ({ isDark: false, toggleTheme: () => {}, colors: lightColors }),
    ThemeProvider: ({ children }: { children: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
  };
});
vi.mock("expo-image", () => ({
  Image: (props: Record<string, unknown>) =>
    React.createElement("img", {
      "data-testid": "expo-image",
      src: (props.source as { uri?: string } | undefined)?.uri,
    }),
}));
vi.mock("@/lib/imageUrl", () => ({
  resolveImageUri: (uri: string | null | undefined): string | null =>
    uri ?? null,
  getBaseUrl: () => "",
}));
vi.mock("@/lib/pickShopBrandingAsset", () => ({
  pickShopBrandingAsset: vi.fn(async () => null),
}));
vi.mock("@/lib/pickShopDocumentAsset", () => ({
  pickShopDocumentAsset: vi.fn(async () => null),
}));
vi.mock("@workspace/api-client-react", async () => {
  const actual = await import("./__mocks__/api-client-react");
  return {
    ...actual,
    useUploadShopImage: () => ({
      mutateAsync: vi.fn(async () => ({ url: "" })),
      isPending: false,
    }),
    useUploadShopDocument: () => ({
      mutateAsync: vi.fn(async () => ({ url: "", mime: "" })),
      isPending: false,
    }),
  };
});

import { MockAuthProvider } from "./__mocks__/auth-context";
import { useLocalSearchParams, router } from "./__mocks__/expo-router";
import { __seedAsyncStorage } from "./__mocks__/async-storage";
import ShopApplyScreen from "@/app/shop/apply";

const USER_ID = 42;
const DRAFT_KEY = `kufa_shop_apply_draft_v1:${USER_ID}`;
const PINNED_SHOP_ID = 77;
const FUTURE_TIN_DATE = "2099-01-01";

const completeForm = {
  vendorFirstName: "Alice",
  vendorLastName: "Mwananyemba",
  vendorImageUrl: "",
  name: "Curio Box",
  bio: "Hand-made souvenirs.",
  shopAddress: "5 Independence Ave, Windhoek",
  city: "Windhoek",
  logoUrl: "",
  bannerUrl: "",
  tinNumber: "TIN-77-2026",
  tinExpiresAt: FUTURE_TIN_DATE,
  tinCertUrl: "https://cdn.example/tin.pdf",
  tinCertMime: "application/pdf",
  tinCertFileName: "tin.pdf",
  agreedToTerms: true,
};

afterEach(() => {
  applyMock.mockReset();
  updateMock.mockReset();
  refreshMock.mockClear();
  setTargetShopIdMock.mockClear();
  useLocalSearchParams.mockReset();
  useLocalSearchParams.mockReturnValue({});
  router.replace.mockReset();
});

describe("Manage flow — pinned shopId survives post-submit redirect", () => {
  it("preserves the pinned shopId on the /shop/status redirect after submit", async () => {
    // Route arrives with the Manage-flow pin: ?shopId=77. ShopContext is
    // mocked with shop=null so the screen takes the draft-mode + apply()
    // path; the redirect logic under test is shared with the edit/update
    // path, so this exercises the same `if (targetShopIdParam !== null)`
    // branch that Task #264 added.
    useLocalSearchParams.mockReturnValue({ shopId: String(PINNED_SHOP_ID) });
    applyMock.mockResolvedValueOnce({ id: PINNED_SHOP_ID, status: "pending" });
    __seedAsyncStorage({
      [DRAFT_KEY]: JSON.stringify({
        form: completeForm,
        stepIdx: 4, // jump straight to Review so Submit is rendered
        savedAt: Date.now(),
      }),
    });

    const { findByText } = render(
      <MockAuthProvider user={{ id: USER_ID, email: "alice@example.com" }} token="t">
        <ShopApplyScreen />
      </MockAuthProvider>,
    );

    const submitBtn = (await findByText("Submit application"))
      .closest("button") as HTMLButtonElement;
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(applyMock).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith({
        pathname: "/shop/status",
        params: { shopId: String(PINNED_SHOP_ID) },
      });
    });

    // And the screen scoped ShopContext to the pinned shop on mount, so
    // any update() the wizard issued would have hit THIS shop, not the
    // owner's most-recent storefront.
    expect(setTargetShopIdMock).toHaveBeenCalledWith(PINNED_SHOP_ID);
  });

  it("falls back to the bare /shop/status route when no shopId is pinned", async () => {
    // Mirrors the new-application path (?fresh=1, no pin). The redirect
    // must NOT spuriously synthesize a shopId param — Task #264 only
    // forwards an explicitly-provided pin.
    useLocalSearchParams.mockReturnValue({ fresh: "1" });
    applyMock.mockResolvedValueOnce({ id: 1, status: "pending" });
    __seedAsyncStorage({
      [DRAFT_KEY]: JSON.stringify({
        form: completeForm,
        stepIdx: 4,
        savedAt: Date.now(),
      }),
    });

    const { findByText } = render(
      <MockAuthProvider user={{ id: USER_ID, email: "alice@example.com" }} token="t">
        <ShopApplyScreen />
      </MockAuthProvider>,
    );

    const submitBtn = (await findByText("Submit application"))
      .closest("button") as HTMLButtonElement;
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(applyMock).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith("/shop/status");
    });
  });
});
