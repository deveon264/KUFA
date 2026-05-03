import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";

// Stable spy for the apply mutation surfaced by ShopContext. Tests reset
// it in afterEach and override its implementation per case.
const applyMock = vi.fn();
const updateMock = vi.fn();
const refreshMock = vi.fn(async () => {});

vi.mock("@/context/AuthContext", () => import("./__mocks__/auth-context"));
vi.mock("@/context/ShopContext", () => ({
  useShop: () => ({
    shop: null,
    isLoading: false,
    error: null,
    refresh: refreshMock,
    apply: applyMock,
    update: updateMock,
    setTargetShopId: () => {},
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

// useUploadShopImage / useUploadShopDocument are referenced by the
// screen but never invoked in this test (we don't drive the picker), so
// we extend the existing api-client-react mock with minimal stubs.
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
import {
  __seedAsyncStorage,
  __snapshotAsyncStorage,
} from "./__mocks__/async-storage";
import ShopApplyScreen from "@/app/shop/apply";

const USER_ID = 42;
const DRAFT_KEY = `kufa_shop_apply_draft_v1:${USER_ID}`;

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

function renderScreen() {
  return render(
    <MockAuthProvider user={{ id: USER_ID, email: "alice@example.com" }} token="t">
      <ShopApplyScreen />
    </MockAuthProvider>,
  );
}

afterEach(() => {
  applyMock.mockReset();
  updateMock.mockReset();
  refreshMock.mockClear();
  useLocalSearchParams.mockReset();
  useLocalSearchParams.mockReturnValue({});
  router.replace.mockReset();
});

describe("ShopApplyScreen — draft hydration + clear-on-submit", () => {
  it("hydrates the wizard from a saved draft (form values + step index)", async () => {
    useLocalSearchParams.mockReturnValue({ fresh: "1" });
    __seedAsyncStorage({
      [DRAFT_KEY]: JSON.stringify({
        form: { ...completeForm, vendorFirstName: "DraftedAlice" },
        stepIdx: 1, // Shop step
        savedAt: Date.now(),
      }),
    });

    const { findByPlaceholderText, getByPlaceholderText } = renderScreen();

    // Hydrated form lands on the Shop step (placeholder "e.g. Curio Box").
    const shopName = (await findByPlaceholderText(
      "e.g. Curio Box",
    )) as HTMLInputElement;
    expect(shopName.value).toBe("Curio Box");
    expect(
      (getByPlaceholderText("e.g. 5 Independence Ave, Windhoek") as HTMLInputElement)
        .value,
    ).toBe("5 Independence Ave, Windhoek");
  });

  it("clears the saved draft after a successful submit", async () => {
    useLocalSearchParams.mockReturnValue({ fresh: "1" });
    applyMock.mockResolvedValueOnce({ id: 1, status: "pending" });
    __seedAsyncStorage({
      [DRAFT_KEY]: JSON.stringify({
        form: completeForm,
        stepIdx: 4, // Review step — Submit button is rendered.
        savedAt: Date.now(),
      }),
    });

    const { findByText } = renderScreen();

    const submitBtn = (await findByText("Submit application"))
      .closest("button") as HTMLButtonElement;
    expect(submitBtn).toBeTruthy();

    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(applyMock).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(__snapshotAsyncStorage()[DRAFT_KEY]).toBeUndefined();
    });
    expect(router.replace).toHaveBeenCalledWith("/shop/status");
  });
});
