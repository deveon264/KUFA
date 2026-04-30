export interface CanonicalCategory {
  name: string;
  icon: string;
}

export const CANONICAL_CATEGORIES: readonly CanonicalCategory[] = [
  { name: "Electronics", icon: "monitor" },
  { name: "Vehicles", icon: "truck" },
  { name: "Housing", icon: "home" },
  { name: "Jobs", icon: "briefcase" },
  { name: "Phones", icon: "smartphone" },
  { name: "Smartwatches", icon: "watch" },
  { name: "Food", icon: "food-outline" },
  { name: "Drinks", icon: "cup-outline" },
  { name: "Furniture", icon: "grid" },
  { name: "Clothing", icon: "tshirt-crew-outline" },
  { name: "Shoes", icon: "shoe-formal" },
  { name: "Accessories", icon: "shopping-bag" },
  { name: "Wigs", icon: "face-woman" },
  { name: "Cosmetics", icon: "lipstick" },
  { name: "Home Appliances", icon: "microwave" },
  { name: "Services", icon: "tool" },
  { name: "Gaming", icon: "gamepad-variant-outline" },
  { name: "Fitness", icon: "dumbbell" },
  { name: "Books", icon: "book-open" },
  { name: "Equipment", icon: "settings" },
  { name: "Kids Stuff", icon: "baby-carriage" },
  { name: "Pets", icon: "paw" },
  { name: "Livestock", icon: "cow" },
  { name: "Plants", icon: "flower-outline" },
  { name: "Art", icon: "palette" },
  { name: "Other", icon: "package" },
] as const;

export const NON_CANONICAL_DISPLAY_ORDER = 9999;
