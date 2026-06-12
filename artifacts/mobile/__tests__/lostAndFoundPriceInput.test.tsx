import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Alert } from "react-native";

vi.mock("@/context/AuthContext", () => import("./__mocks__/auth-context"));

// PostScreen fires a contextual notification prompt after a successful
// create; stub the context so the screen renders without the real provider.
vi.mock("@/context/NotificationPermissionContext", () => ({
  useNotificationPermission: () => ({
    triggerContextualPrompt: vi.fn(),
  }),
}));

vi.mock("expo-image", () => ({
  Image: (props: Record<string, unknown>) =>
    React.createElement("img", {
      "data-testid": "expo-image",
      src: (props.source as { uri?: string } | undefined)?.uri ?? "",
    }),
}));

vi.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: vi.fn(async () => ({ canceled: true, assets: [] })),
}));

vi.mock("@/lib/imageUrl", () => ({
  resolveImageUri: (uri: string | null | undefined): string | null =>
    uri ?? null,
}));

// The photo / accessory / grid sub-components pull in reanimated and the
// gesture system, which aren't part of the price-field behaviour under
// test, so replace them with inert stubs.
vi.mock("@/components/PhotoAdjustModal", () => ({
  default: () => null,
}));

vi.mock("@/components/NumericDoneAccessory", () => ({
  NumericDoneAccessory: () => null,
  NUMERIC_ACCESSORY_ID: "numeric-accessory",
}));

vi.mock("@/components/DraggableImageGrid", () => ({
  default: () => null,
}));

// The shared api-client-react mock doesn't include the listing form hooks,
// so provide them inline. Mutations route through hoisted spies and the
// listing-by-id query is driven per-test via the holders below (hoisted so
// the vi.mock factory can reference them).
const holders = vi.hoisted(() => ({
  categories: [
    { id: 1, name: "Electronics" },
    { id: 2, name: "Lost & Found" },
    { id: 3, name: "Jobs" },
  ] as Array<{ id: number; name: string }>,
  listingByIdResult: { data: undefined, isLoading: false } as unknown,
  createMutateAsync: vi.fn(async () => ({ id: 1 })),
  updateMutateAsync: vi.fn(async () => ({ id: 1 })),
  uploadMutateAsync: vi.fn(async () => ({ url: "https://example.test/x.jpg" })),
}));

vi.mock("@workspace/api-client-react", () => ({
  CreateListingRequestCondition: {
    new: "new",
    good: "good",
    used: "used",
    fair: "fair",
    poor: "poor",
    fresh: "fresh",
    frozen: "frozen",
    warm: "warm",
    cold: "cold",
  },
  useGetCategories: () => ({ data: holders.categories, isLoading: false }),
  useGetListingById: () => holders.listingByIdResult,
  useCreateListing: () => ({
    mutateAsync: holders.createMutateAsync,
    isPending: false,
  }),
  useUpdateListing: () => ({
    mutateAsync: holders.updateMutateAsync,
    isPending: false,
  }),
  useUploadListingImage: () => ({
    mutateAsync: holders.uploadMutateAsync,
    isPending: false,
  }),
}));

import PostScreen from "@/app/post";
import EditListingScreen from "@/app/edit-listing";
import { ThemeProvider } from "@/context/ThemeContext";
import { MockAuthProvider } from "./__mocks__/auth-context";
import { useLocalSearchParams } from "./__mocks__/expo-router";

type MockUser = { id: number; email: string };

function renderWithProviders(
  node: React.ReactNode,
  { user, token }: { user: MockUser | null; token: string | null } = {
    user: { id: 99, email: "owner@example.test" },
    token: "test-token",
  },
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MockAuthProvider user={user} token={token}>
          {node}
        </MockAuthProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

function editListing(overrides: Record<string, unknown>) {
  return {
    id: 1,
    title: "Lost brown wallet",
    description: "Found near the market, contact to claim.",
    price: null as number | null,
    categoryId: 2,
    condition: null as string | null,
    city: "Windhoek",
    priceType: null as string | null,
    images: [] as string[],
    seller: { id: 99, name: "Sam" },
    ...overrides,
  };
}

beforeEach(() => {
  holders.createMutateAsync.mockClear();
  holders.updateMutateAsync.mockClear();
  holders.uploadMutateAsync.mockClear();
  holders.listingByIdResult = { data: undefined, isLoading: false };
});

describe("Post form — Lost & Found hides the price", () => {
  it("hides the price input and allows submission without a price", async () => {
    const { getByText, queryByText, getByPlaceholderText, queryByPlaceholderText } =
      renderWithProviders(<PostScreen />);

    // Price field is visible before a no-price category is chosen.
    expect(getByText("Price (N$) *")).toBeTruthy();

    fireEvent.click(getByText("Lost & Found"));

    // Selecting Lost & Found hides the price label and input.
    expect(queryByText("Price (N$) *")).toBeNull();
    expect(queryByPlaceholderText("0.00")).toBeNull();

    fireEvent.change(getByPlaceholderText("What are you selling?"), {
      target: { value: "Lost brown wallet" },
    });
    fireEvent.change(getByPlaceholderText("Describe your item..."), {
      target: { value: "Found near the market" },
    });
    fireEvent.click(getByText("Select your city"));
    fireEvent.click(getByText("Windhoek"));

    fireEvent.click(getByText("Post Listing"));

    await waitFor(() => {
      expect(holders.createMutateAsync).toHaveBeenCalledTimes(1);
    });
    expect(Alert.alert).not.toHaveBeenCalled();
    const arg = (holders.createMutateAsync.mock.calls[0] as unknown[])[0] as {
      data: { price: number | null };
    };
    expect(arg.data.price).toBeNull();
  });
});

describe("Post form — switching to Lost & Found clears a stale price type", () => {
  it("nulls priceType in the create payload after a Jobs chip is picked", async () => {
    const { getByText, queryByText, getByPlaceholderText } =
      renderWithProviders(<PostScreen />);

    // Pick Jobs, which surfaces the per-time price-type chips.
    fireEvent.click(getByText("Jobs"));
    expect(getByText("Per Hour")).toBeTruthy();
    fireEvent.click(getByText("Per Hour"));

    // Switch to Lost & Found — the price-type chips disappear, but the
    // selected value still lingers in state.
    fireEvent.click(getByText("Lost & Found"));
    expect(queryByText("Per Hour")).toBeNull();

    fireEvent.change(getByPlaceholderText("What are you selling?"), {
      target: { value: "Lost brown wallet" },
    });
    fireEvent.change(getByPlaceholderText("Describe your item..."), {
      target: { value: "Found near the market" },
    });
    fireEvent.click(getByText("Select your city"));
    fireEvent.click(getByText("Windhoek"));

    fireEvent.click(getByText("Post Listing"));

    await waitFor(() => {
      expect(holders.createMutateAsync).toHaveBeenCalledTimes(1);
    });
    const arg = (holders.createMutateAsync.mock.calls[0] as unknown[])[0] as {
      data: { priceType: string | null };
    };
    expect(arg.data.priceType).toBeNull();
  });
});

describe("Post form — switching away from Lost & Found restores price-type", () => {
  it("carries the chosen priceType in the create payload after leaving Lost & Found", async () => {
    const { getByText, queryByText, getByPlaceholderText } =
      renderWithProviders(<PostScreen />);

    // Start on Lost & Found — no price input and no price-type chips.
    fireEvent.click(getByText("Lost & Found"));
    expect(queryByText("Per Hour")).toBeNull();

    // Switch to Jobs — the price input and per-time chips come back.
    fireEvent.click(getByText("Jobs"));
    expect(getByText("Per Hour")).toBeTruthy();
    fireEvent.click(getByText("Per Hour"));

    fireEvent.change(getByPlaceholderText("What are you selling?"), {
      target: { value: "Plumbing help" },
    });
    fireEvent.change(getByPlaceholderText("Describe your item..."), {
      target: { value: "Experienced plumber available" },
    });
    fireEvent.change(getByPlaceholderText("0.00"), {
      target: { value: "150" },
    });
    fireEvent.click(getByText("Select your city"));
    fireEvent.click(getByText("Windhoek"));

    fireEvent.click(getByText("Post Listing"));

    await waitFor(() => {
      expect(holders.createMutateAsync).toHaveBeenCalledTimes(1);
    });
    const arg = (holders.createMutateAsync.mock.calls[0] as unknown[])[0] as {
      data: { priceType: string | null };
    };
    expect(arg.data.priceType).toBe("per_hour");
  });
});

describe("Post form — normal category requires the price", () => {
  it("shows the price input and blocks submission when it is empty", () => {
    const { getByText, getByPlaceholderText } = renderWithProviders(
      <PostScreen />,
    );

    fireEvent.click(getByText("Electronics"));

    // Price field stays visible for a normal category.
    expect(getByText("Price (N$) *")).toBeTruthy();
    expect(getByPlaceholderText("0.00")).toBeTruthy();

    fireEvent.change(getByPlaceholderText("What are you selling?"), {
      target: { value: "Used phone" },
    });
    fireEvent.change(getByPlaceholderText("Describe your item..."), {
      target: { value: "Good condition" },
    });
    fireEvent.click(getByText("Select your city"));
    fireEvent.click(getByText("Windhoek"));

    // Submit with no price entered.
    fireEvent.click(getByText("Post Listing"));

    expect(Alert.alert).toHaveBeenCalledWith(
      "Missing Fields",
      "Please fill in all required fields",
    );
    expect(holders.createMutateAsync).not.toHaveBeenCalled();
  });
});

describe("Edit form — Lost & Found listing hides the price", () => {
  it("hides the price input and saves without a price", async () => {
    useLocalSearchParams.mockReturnValue({ id: "1" });
    holders.listingByIdResult = {
      data: editListing({ categoryId: 2, price: null }),
      isLoading: false,
    };

    const { getByText, queryByText, queryByPlaceholderText } =
      renderWithProviders(<EditListingScreen />);

    // The screen renders a spinner until it hydrates from the listing.
    await waitFor(() => {
      expect(getByText("Save Changes")).toBeTruthy();
    });

    expect(queryByText("Price (N$) *")).toBeNull();
    expect(queryByPlaceholderText("0.00")).toBeNull();

    fireEvent.click(getByText("Save Changes"));

    await waitFor(() => {
      expect(holders.updateMutateAsync).toHaveBeenCalledTimes(1);
    });
    const arg = (holders.updateMutateAsync.mock.calls[0] as unknown[])[0] as {
      data: { price: number | null };
    };
    expect(arg.data.price).toBeNull();
  });
});

describe("Edit form — switching to Lost & Found clears a stale price type", () => {
  it("nulls priceType in the update payload for a Jobs listing", async () => {
    useLocalSearchParams.mockReturnValue({ id: "1" });
    holders.listingByIdResult = {
      data: editListing({
        categoryId: 3,
        price: 150,
        priceType: "per_hour",
        title: "Plumbing help",
        description: "Experienced plumber available",
      }),
      isLoading: false,
    };

    const { getByText, queryByText } = renderWithProviders(
      <EditListingScreen />,
    );

    // Hydrates from the listing — the Jobs price-type chips are present.
    await waitFor(() => {
      expect(getByText("Per Hour")).toBeTruthy();
    });

    // Switch to Lost & Found, hiding the chips while the value lingers.
    fireEvent.click(getByText("Lost & Found"));
    expect(queryByText("Per Hour")).toBeNull();

    fireEvent.click(getByText("Save Changes"));

    await waitFor(() => {
      expect(holders.updateMutateAsync).toHaveBeenCalledTimes(1);
    });
    const arg = (holders.updateMutateAsync.mock.calls[0] as unknown[])[0] as {
      data: { priceType: string | null };
    };
    expect(arg.data.priceType).toBeNull();
  });
});

describe("Edit form — switching away from Lost & Found restores price-type", () => {
  it("carries the chosen priceType in the update payload after leaving Lost & Found", async () => {
    useLocalSearchParams.mockReturnValue({ id: "1" });
    holders.listingByIdResult = {
      data: editListing({ categoryId: 2, price: null, priceType: null }),
      isLoading: false,
    };

    const { getByText, queryByText, getByPlaceholderText } =
      renderWithProviders(<EditListingScreen />);

    // Hydrates onto a Lost & Found listing — no price-type chips.
    await waitFor(() => {
      expect(getByText("Save Changes")).toBeTruthy();
    });
    expect(queryByText("Per Hour")).toBeNull();

    // Switch to Jobs — the price input and per-time chips reappear.
    fireEvent.click(getByText("Jobs"));
    expect(getByText("Per Hour")).toBeTruthy();
    fireEvent.click(getByText("Per Hour"));

    fireEvent.change(getByPlaceholderText("0.00"), {
      target: { value: "150" },
    });

    fireEvent.click(getByText("Save Changes"));

    await waitFor(() => {
      expect(holders.updateMutateAsync).toHaveBeenCalledTimes(1);
    });
    const arg = (holders.updateMutateAsync.mock.calls[0] as unknown[])[0] as {
      data: { priceType: string | null };
    };
    expect(arg.data.priceType).toBe("per_hour");
  });
});

describe("Edit form — normal listing shows the seeded price", () => {
  it("shows the price input pre-filled with the existing price", async () => {
    useLocalSearchParams.mockReturnValue({ id: "1" });
    holders.listingByIdResult = {
      data: editListing({ categoryId: 1, price: 250, condition: "good" }),
      isLoading: false,
    };

    const { getByText, getByPlaceholderText } = renderWithProviders(
      <EditListingScreen />,
    );

    await waitFor(() => {
      expect(getByText("Save Changes")).toBeTruthy();
    });

    expect(getByText("Price (N$) *")).toBeTruthy();
    const priceInput = getByPlaceholderText("0.00") as HTMLInputElement;
    expect(priceInput.value).toBe("250");
  });
});
