export const CONDITION_LABELS: Record<string, string> = {
  new: "New",
  good: "Good",
  used: "Used",
  fair: "Fair",
  poor: "Poor",
  fresh: "Fresh",
  frozen: "Frozen",
  warm: "Warm",
  cold: "Cold",
};

export const ALL_CONDITIONS = [
  "new",
  "good",
  "used",
  "fair",
  "poor",
  "fresh",
  "frozen",
  "warm",
  "cold",
] as const;

const PHYSICAL_GOODS_CONDITIONS = [
  "new",
  "good",
  "used",
  "fair",
  "poor",
] as const;

const PERISHABLE_CONDITIONS = ["fresh", "frozen", "warm", "cold"] as const;

/**
 * Lost & Found listings aren't for sale, so the post/edit forms hide the
 * price and condition inputs and skip their validation for this category.
 */
export const LOST_AND_FOUND_CATEGORY = "Lost & Found";

export const CATEGORY_CONDITIONS: Record<string, readonly string[]> = {
  "Lost & Found": [],
  Electronics: PHYSICAL_GOODS_CONDITIONS,
  Vehicles: PHYSICAL_GOODS_CONDITIONS,
  Housing: PHYSICAL_GOODS_CONDITIONS,
  Jobs: [],
  Phones: PHYSICAL_GOODS_CONDITIONS,
  Smartwatches: PHYSICAL_GOODS_CONDITIONS,
  Food: PERISHABLE_CONDITIONS,
  Drinks: PERISHABLE_CONDITIONS,
  Furniture: PHYSICAL_GOODS_CONDITIONS,
  Clothing: PHYSICAL_GOODS_CONDITIONS,
  Shoes: PHYSICAL_GOODS_CONDITIONS,
  Accessories: PHYSICAL_GOODS_CONDITIONS,
  Wigs: PHYSICAL_GOODS_CONDITIONS,
  Cosmetics: PHYSICAL_GOODS_CONDITIONS,
  "Home Appliances": PHYSICAL_GOODS_CONDITIONS,
  Services: [],
  Gaming: PHYSICAL_GOODS_CONDITIONS,
  Fitness: PHYSICAL_GOODS_CONDITIONS,
  Books: PHYSICAL_GOODS_CONDITIONS,
  Equipment: PHYSICAL_GOODS_CONDITIONS,
  "Kids Stuff": PHYSICAL_GOODS_CONDITIONS,
  Pets: [],
  Livestock: PERISHABLE_CONDITIONS,
  Plants: [],
  Art: PHYSICAL_GOODS_CONDITIONS,
  Other: [],
};

/**
 * Returns the ordered list of condition keys allowed for a given category
 * name. When no category is provided (e.g. on the search filter before a
 * category is picked) returns the full union of conditions so users can
 * still filter freely. Unknown category names fall back to the standard
 * physical-goods set.
 */
export function getConditionsForCategory(
  name: string | null | undefined,
): readonly string[] {
  if (!name) return ALL_CONDITIONS;
  return CATEGORY_CONDITIONS[name] ?? PHYSICAL_GOODS_CONDITIONS;
}

export const NAMIBIAN_CITIES = [
  "Windhoek",
  "Walvis Bay",
  "Swakopmund",
  "Ongwediva",
  "Oshakati",
  "Rundu",
  "Katima Mulilo",
  "Otjiwarongo",
  "Gobabis",
  "Keetmanshoop",
  "Ondangwa",
  "Rehoboth",
  "Okahandja",
  "Tsumeb",
  "Mariental",
  "Lüderitz",
];

export const RADIUS_OPTIONS = [5, 10, 25, 50];
