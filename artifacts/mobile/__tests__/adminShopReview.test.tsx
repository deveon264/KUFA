import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/context/AuthContext", () => import("./__mocks__/auth-context"));
vi.mock("expo-image", () => ({
  Image: (props: Record<string, unknown>) =>
    React.createElement("img", {
      "data-testid": "expo-image",
      src: (props.source as { uri?: string } | undefined)?.uri,
    }),
}));
vi.mock("expo-web-browser", () => ({
  openBrowserAsync: vi.fn(async () => ({ type: "opened" })),
}));
// ImageViewer transitively pulls in react-native-reanimated /
// react-native-worklets, which can't initialize under happy-dom. The
// admin detail tests don't drive image previews, so stub it out and
// keep the import surface clean.
vi.mock("@/components/ImageViewer", () => ({ default: () => null }));

import AdminShopsScreen from "@/app/admin/index";
import AdminShopDetailScreen from "@/app/admin/shop/[id]";
import AdminStackLayout from "@/app/admin/_layout";
import { ThemeProvider } from "@/context/ThemeContext";
import { MockAuthProvider } from "./__mocks__/auth-context";
import {
  __setAdminBucket,
  __setAdminShopDetail,
  __setAdminApproveImpl,
  __setAdminRejectImpl,
  adminApproveMutateAsync,
  adminRejectMutateAsync,
  type AdminShopDetail,
  type Shop,
} from "./__mocks__/api-client-react";
import { router, useLocalSearchParams } from "./__mocks__/expo-router";
import { __getLastAlert, __pressAlertButton } from "./__mocks__/react-native";

function makeShop(overrides: Partial<Shop> = {}): Shop {
  return {
    id: 1,
    ownerId: 10,
    name: "Mama's Pastries",
    slug: "mamas-pastries",
    bio: null,
    logoUrl: "/uploads/logo.png",
    bannerUrl: "/uploads/banner.png",
    city: "Manila",
    vendorFirstName: "Maria",
    vendorLastName: "Reyes",
    vendorImageUrl: null,
    shopAddress: "1 Rizal Ave",
    tinNumber: "123-456-789",
    tinExpiresAt: "2030-01-01",
    tinCertUrl: "/uploads/tin.pdf",
    tinCertMime: "application/pdf",
    termsAcceptedAt: new Date().toISOString(),
    status: "pending",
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

function makeDetail(shop: Shop): AdminShopDetail {
  return {
    shop,
    owner: {
      id: shop.ownerId,
      name: "Maria R.",
      email: "maria@example.com",
      profilePhoto: null,
      createdAt: new Date("2025-12-01").toISOString(),
    },
    events: [],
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

describe("Admin shops list (Task #239)", () => {
  it("renders Pending tab by default with rows and bucket count badges", () => {
    // Seed each bucket so the four tab badges all show real counts and
    // the Pending list shows the seeded shop row.
    __setAdminBucket("pending", [makeShop({ id: 1, name: "Mama's Pastries" })], 7);
    __setAdminBucket("approved", [], 12);
    __setAdminBucket("rejected", [], 3);
    __setAdminBucket("suspended", [], 1);

    renderScreen(<AdminShopsScreen />);

    expect(screen.getByText("Mama's Pastries")).toBeTruthy();
    // Each tab badge surfaces its bucket's `total`.
    expect(screen.getByText("7")).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getByText("1")).toBeTruthy();
  });

  it("switches to Approved tab and shows that bucket's rows", () => {
    __setAdminBucket("pending", [makeShop({ id: 1, name: "Mama's Pastries" })], 1);
    __setAdminBucket(
      "approved",
      [makeShop({ id: 2, name: "Reyes Bikes", status: "approved" })],
      1,
    );

    renderScreen(<AdminShopsScreen />);

    fireEvent.click(screen.getByText("Approved"));

    // The pending row must be gone (its bucket isn't visible) and the
    // approved row must take its place — proves the active-tab key
    // remount drove a fresh `useAdminListShops({ status: "approved" })`.
    expect(screen.queryByText("Mama's Pastries")).toBeNull();
    expect(screen.getByText("Reyes Bikes")).toBeTruthy();
  });

  it("navigates to the detail screen when a row is tapped", () => {
    __setAdminBucket("pending", [makeShop({ id: 42, name: "Tap Me" })], 1);

    renderScreen(<AdminShopsScreen />);

    fireEvent.click(screen.getByLabelText("Review shop Tap Me"));

    expect(router.push).toHaveBeenCalledWith("/admin/shop/42");
  });
});

describe("Admin shop detail (Task #239)", () => {
  // useLocalSearchParams is invoked on every re-render, so mockReturnValue
  // (sticky) is needed instead of mockReturnValueOnce — otherwise the
  // second render returns the default `{}`, which trips the screen's
  // "Invalid shop id" guard before we can interact with anything.
  afterEach(() => {
    useLocalSearchParams.mockReset();
    useLocalSearchParams.mockImplementation(() => ({}));
  });

  it("renders vendor, shop, and TIN details with an Approve/Reject footer for pending shops", () => {
    const shop = makeShop({ id: 11 });
    __setAdminShopDetail(makeDetail(shop));
    useLocalSearchParams.mockReturnValue({ id: "11" });

    renderScreen(<AdminShopDetailScreen />);

    // The shop name renders both as the header title and as the
    // Shop > Name field — assert both are present without picking one.
    expect(screen.getAllByText("Mama's Pastries").length).toBeGreaterThanOrEqual(
      2,
    );
    expect(screen.getByText("maria@example.com")).toBeTruthy();
    expect(screen.getByText("123-456-789")).toBeTruthy();
    expect(screen.getByLabelText("Approve shop")).toBeTruthy();
    expect(screen.getByLabelText("Reject shop")).toBeTruthy();
  });

  it("hides the action footer for non-pending shops (e.g. already approved)", () => {
    const shop = makeShop({ id: 12, status: "approved" });
    __setAdminShopDetail(makeDetail(shop));
    useLocalSearchParams.mockReturnValue({ id: "12" });

    renderScreen(<AdminShopDetailScreen />);

    // Once a shop has left the pending bucket, re-approving / re-rejecting
    // is meaningless. The footer must not render so admins don't fire
    // server requests that the API will 400 / no-op.
    expect(screen.queryByLabelText("Approve shop")).toBeNull();
    expect(screen.queryByLabelText("Reject shop")).toBeNull();
  });

  it("requires confirmation before approving and pops back on success", async () => {
    const shop = makeShop({ id: 13 });
    __setAdminShopDetail(makeDetail(shop));
    useLocalSearchParams.mockReturnValue({ id: "13" });
    __setAdminApproveImpl(async () => ({ ...shop, status: "approved" }));

    renderScreen(<AdminShopDetailScreen />);

    fireEvent.click(screen.getByLabelText("Approve shop"));

    // Tapping Approve must surface a confirm dialog first — flipping
    // the shop into a billable / publicly-visible state should never
    // be a one-tap action.
    await waitFor(() => {
      expect(__getLastAlert()?.title).toBe("Approve this shop?");
    });
    expect(adminApproveMutateAsync).not.toHaveBeenCalled();

    expect(__pressAlertButton("Approve")).toBe(true);

    await waitFor(() => {
      expect(adminApproveMutateAsync).toHaveBeenCalledWith({ id: 13 });
    });
    await waitFor(() => {
      expect(__getLastAlert()?.title).toBe("Shop approved");
    });
    // The success alert's OK button calls router.back so the admin
    // returns to the bucket list (where the row is now gone).
    expect(__pressAlertButton("OK")).toBe(true);
    expect(router.back).toHaveBeenCalled();
  });

  it("does not fire the approve mutation when the confirm dialog is cancelled", async () => {
    const shop = makeShop({ id: 23 });
    __setAdminShopDetail(makeDetail(shop));
    useLocalSearchParams.mockReturnValue({ id: "23" });
    __setAdminApproveImpl(async () => ({ ...shop, status: "approved" }));

    renderScreen(<AdminShopDetailScreen />);

    fireEvent.click(screen.getByLabelText("Approve shop"));
    await waitFor(() => {
      expect(__getLastAlert()?.title).toBe("Approve this shop?");
    });
    expect(__pressAlertButton("Cancel")).toBe(true);

    // Give the next microtask a chance to flush; the mutation must
    // still not have fired.
    await new Promise((r) => setTimeout(r, 0));
    expect(adminApproveMutateAsync).not.toHaveBeenCalled();
  });

  it("renders Approved + Submitted timestamps in the Status section for an approved shop", () => {
    const shop = makeShop({
      id: 16,
      status: "approved",
      approvedAt: new Date("2026-04-15T10:00:00Z").toISOString(),
    });
    __setAdminShopDetail(makeDetail(shop));
    useLocalSearchParams.mockReturnValue({ id: "16" });

    renderScreen(<AdminShopDetailScreen />);

    // The "Approved" label appears in both the StatusBadge and as the
    // Status-section field label, so assert at least 2 occurrences
    // rather than picking one and being brittle to ordering changes.
    expect(screen.getByText("Submitted")).toBeTruthy();
    expect(screen.getAllByText("Approved").length).toBeGreaterThanOrEqual(2);
    // The Approved-at timestamp from the seeded ISO must render too.
    expect(screen.getByText(/4\/15\/2026/)).toBeTruthy();
  });

  it("flags an expired TIN with the error palette", () => {
    const shop = makeShop({
      id: 17,
      // Picked well in the past so the test isn't sensitive to clock drift.
      tinExpiresAt: new Date("2020-01-01").toISOString(),
    });
    __setAdminShopDetail(makeDetail(shop));
    useLocalSearchParams.mockReturnValue({ id: "17" });

    renderScreen(<AdminShopDetailScreen />);

    // The TinExpiryField appends "(expired)" when the date is in the
    // past so the visual cue is verifiable in jsdom (where colors
    // collapse to inline style).
    expect(screen.getByText(/\(expired\)/)).toBeTruthy();
  });
});

describe("Admin layout gate (Task #239)", () => {
  it("redirects non-admin users to the home tab", () => {
    renderScreen(<AdminStackLayout />, {
      user: { id: 5, email: "buyer@example.com", isAdmin: false },
      token: "auth-token",
    });

    // expo-router's <Redirect /> mock fires router.replace on mount,
    // so we can assert the destination directly.
    expect(router.replace).toHaveBeenCalledWith("/(tabs)");
  });

  it("redirects logged-out users to the auth screen", () => {
    renderScreen(<AdminStackLayout />, { user: null, token: null });

    expect(router.replace).toHaveBeenCalledWith("/auth");
  });

  it("opens the reject modal, validates non-empty reason, and calls the reject mutation", async () => {
    const shop = makeShop({ id: 14, name: "Needs More Info" });
    __setAdminShopDetail(makeDetail(shop));
    useLocalSearchParams.mockReturnValue({ id: "14" });
    __setAdminRejectImpl(async () => ({ ...shop, status: "rejected" }));

    renderScreen(<AdminShopDetailScreen />);

    fireEvent.click(screen.getByLabelText("Reject shop"));
    // Modal opens; submit button is initially disabled because reason
    // hasn't been typed.
    const submitBtn = await screen.findByLabelText("Submit rejection");
    expect((submitBtn as HTMLButtonElement).disabled).toBe(true);

    const textarea = screen.getByLabelText("Rejection reason");
    fireEvent.change(textarea, {
      target: { value: "TIN certificate is illegible — please re-upload." },
    });

    const submitBtnEnabled = await screen.findByLabelText("Submit rejection");
    expect((submitBtnEnabled as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(submitBtnEnabled);

    await waitFor(() => {
      expect(adminRejectMutateAsync).toHaveBeenCalledWith({
        id: 14,
        data: { reason: "TIN certificate is illegible — please re-upload." },
      });
    });
    await waitFor(() => {
      expect(__getLastAlert()?.title).toBe("Shop rejected");
    });
  });

  it("surfaces the previous rejection reason for shops in the Rejected bucket", () => {
    const shop = makeShop({
      id: 15,
      status: "rejected",
      rejectionReason: "Documents missing pages 2-3.",
    });
    __setAdminShopDetail(makeDetail(shop));
    useLocalSearchParams.mockReturnValue({ id: "15" });

    renderScreen(<AdminShopDetailScreen />);

    // Rejection reason must surface so reviewers (and an admin returning
    // to the row later) can see why the seller was bounced without
    // having to dig through audit logs.
    expect(screen.getByText("Documents missing pages 2-3.")).toBeTruthy();
  });
});
