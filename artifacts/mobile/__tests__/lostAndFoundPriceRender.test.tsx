import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/context/AuthContext", () => import("./__mocks__/auth-context"));

vi.mock("expo-image", () => ({
  Image: (props: Record<string, unknown>) =>
    React.createElement("img", {
      "data-testid": "expo-image",
      src: (props.source as { uri?: string } | undefined)?.uri ?? "",
    }),
}));

vi.mock("@/lib/imageUrl", () => ({
  resolveImageUri: (uri: string | null | undefined): string | null =>
    uri ?? null,
}));

vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(async () => {}),
  ImpactFeedbackStyle: { Light: "light", Medium: "medium", Heavy: "heavy" },
}));

// The shared api-client-react mock does not include the listing hooks these
// screens use, so provide them inline. Query data is driven per-test via the
// hoisted holders below (hoisted so the vi.mock factory can reference them).
const holders = vi.hoisted(() => ({
  listingsResult: { data: { listings: [] }, isLoading: false } as unknown,
  listingByIdResult: { data: undefined, isLoading: false } as unknown,
}));

vi.mock("@workspace/api-client-react", () => {
  const noopMutation = () => ({
    mutateAsync: vi.fn(async () => ({})),
    isPending: false,
  });
  return {
    useSaveListing: noopMutation,
    useUnsaveListing: noopMutation,
    useDeleteListing: noopMutation,
    useGetListings: () => holders.listingsResult,
    useGetListingById: () => holders.listingByIdResult,
  };
});

import { ListingCard } from "@/components/ListingCard";
import ListingDetailScreen from "@/app/listing/[id]";
import MyListingsScreen from "@/app/my-listings";
import { ThemeProvider } from "@/context/ThemeContext";
import { MockAuthProvider } from "./__mocks__/auth-context";
import { useLocalSearchParams } from "./__mocks__/expo-router";

function renderWithProviders(node: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MockAuthProvider user={null} token={null}>
          {node}
        </MockAuthProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

const NOW = new Date().toISOString();

function cardListing(overrides: Record<string, unknown>) {
  return {
    id: 1,
    title: "Lost brown wallet",
    price: null as number | null,
    priceType: null as string | null,
    city: "Windhoek",
    images: [] as string[],
    isFeatured: false,
    isSold: false,
    isSaved: false,
    seller: { name: "Sam", isVerified: false },
    createdAt: NOW,
    ...overrides,
  };
}

function detailListing(overrides: Record<string, unknown>) {
  return {
    id: 1,
    title: "Lost brown wallet",
    description: "Found near the market, contact to claim.",
    price: null as number | null,
    priceType: null as string | null,
    city: "Windhoek",
    condition: null as string | null,
    // Deliberately NOT "Lost & Found" so the L&F tag text is unambiguous.
    categoryName: "General",
    images: [] as string[],
    isFeatured: false,
    isSold: false,
    isSaved: false,
    createdAt: NOW,
    seller: {
      id: 99,
      name: "Sam",
      isVerified: false,
      reviewCount: 0,
      rating: null as number | null,
      profilePhoto: null as string | null,
    },
    ...overrides,
  };
}

function myListingItem(overrides: Record<string, unknown>) {
  return {
    id: 1,
    title: "Lost brown wallet",
    price: null as number | null,
    priceType: null as string | null,
    city: "Windhoek",
    categoryName: "General",
    images: [] as string[],
    isFeatured: false,
    isSold: false,
    createdAt: NOW,
    ...overrides,
  };
}

describe("ListingCard — price vs Lost & Found tag", () => {
  it('renders the "Lost & Found" tag and no price when price is null', () => {
    const { getByText, queryByText } = renderWithProviders(
      <ListingCard listing={cardListing({ price: null })} />,
    );
    expect(getByText("Lost & Found")).toBeTruthy();
    expect(queryByText(/N\$/)).toBeNull();
  });

  it("renders the formatted price when a price is present", () => {
    const { getByText, queryByText } = renderWithProviders(
      <ListingCard listing={cardListing({ price: 250 })} />,
    );
    expect(getByText("N$250")).toBeTruthy();
    expect(queryByText("Lost & Found")).toBeNull();
  });
});

describe("Listing detail — price vs Lost & Found tag", () => {
  it('renders the "Lost & Found" tag and no price when price is null', () => {
    useLocalSearchParams.mockReturnValue({ id: "1" });
    holders.listingByIdResult = {
      data: detailListing({ price: null }),
      isLoading: false,
    };
    const { getByText, queryByText } = renderWithProviders(
      <ListingDetailScreen />,
    );
    expect(getByText("Lost & Found")).toBeTruthy();
    expect(queryByText(/N\$/)).toBeNull();
  });

  it("renders the formatted price when a price is present", () => {
    useLocalSearchParams.mockReturnValue({ id: "1" });
    holders.listingByIdResult = {
      data: detailListing({ price: 250 }),
      isLoading: false,
    };
    const { getByText, queryByText } = renderWithProviders(
      <ListingDetailScreen />,
    );
    expect(getByText("N$250")).toBeTruthy();
    expect(queryByText("Lost & Found")).toBeNull();
  });
});

describe("My listings — price vs Lost & Found tag", () => {
  it('renders "Lost & Found" and no price when a listing has null price', () => {
    holders.listingsResult = {
      data: { listings: [myListingItem({ price: null })] },
      isLoading: false,
      refetch: vi.fn(async () => ({})),
    };
    const { getByText, queryByText } = renderWithProviders(<MyListingsScreen />);
    expect(getByText("Lost & Found")).toBeTruthy();
    expect(queryByText(/N\$/)).toBeNull();
  });

  it("renders the formatted price when a listing has a price", () => {
    holders.listingsResult = {
      data: { listings: [myListingItem({ price: 250 })] },
      isLoading: false,
      refetch: vi.fn(async () => ({})),
    };
    const { getByText, queryByText } = renderWithProviders(<MyListingsScreen />);
    expect(getByText("N$250")).toBeTruthy();
    expect(queryByText("Lost & Found")).toBeNull();
  });
});
