import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

vi.mock("expo-image", () => ({
  Image: (props: Record<string, unknown>) =>
    React.createElement("img", {
      "data-testid": "expo-image",
      src: (props.source as { uri?: string } | undefined)?.uri,
    }),
}));

import { ShopCard, type PublicShop } from "@/components/ShopCard";
import { ThemeProvider } from "@/context/ThemeContext";

function renderCard(shop: PublicShop) {
  return render(
    <ThemeProvider>
      <ShopCard shop={shop} />
    </ThemeProvider>,
  );
}

const baseShop: PublicShop = {
  id: 1,
  name: "Curio Corner",
  slug: "curio-corner",
  city: "Windhoek",
};

describe("ShopCard street address (directory / carousel)", () => {
  it("renders the street address when present", () => {
    const { getByText } = renderCard({
      ...baseShop,
      shopAddress: "12 Independence Ave",
    });
    // The street address must be surfaced on discovery cards alongside the
    // city so shoppers can locate brick-and-mortar shops.
    expect(getByText("12 Independence Ave")).toBeTruthy();
  });

  it("trims surrounding whitespace before displaying the address", () => {
    const { getByText } = renderCard({
      ...baseShop,
      shopAddress: "  12 Independence Ave  ",
    });
    expect(getByText("12 Independence Ave")).toBeTruthy();
  });

  it("shows only the city and no address line when no address is saved", () => {
    const { queryByText, getByText } = renderCard({
      ...baseShop,
      shopAddress: null,
    });
    // City-only behavior must be preserved for shops with no address.
    expect(getByText("Windhoek")).toBeTruthy();
    expect(queryByText("12 Independence Ave")).toBeNull();
  });

  it("does not render an address line for a blank (whitespace-only) address", () => {
    const { queryByText } = renderCard({
      ...baseShop,
      shopAddress: "   ",
    });
    expect(queryByText("   ")).toBeNull();
  });
});
