export type CategoryIconSet = "feather" | "mci";

export interface CanonicalCategory {
  name: string;
  icon: string;
  iconSet: CategoryIconSet;
}

export const CANONICAL_CATEGORIES: readonly CanonicalCategory[] = [
  { name: "Lost & Found", icon: "map-marker-question", iconSet: "mci" },
  { name: "Electronics", icon: "monitor", iconSet: "feather" },
  { name: "Vehicles", icon: "car-outline", iconSet: "mci" },
  { name: "Housing", icon: "home", iconSet: "feather" },
  { name: "Jobs", icon: "briefcase", iconSet: "feather" },
  { name: "Phones", icon: "smartphone", iconSet: "feather" },
  { name: "Smartwatches", icon: "watch", iconSet: "mci" },
  { name: "Food", icon: "silverware-fork-knife", iconSet: "mci" },
  { name: "Drinks", icon: "cup-outline", iconSet: "mci" },
  { name: "Furniture", icon: "sofa-outline", iconSet: "mci" },
  { name: "Clothing", icon: "tshirt-crew-outline", iconSet: "mci" },
  { name: "Shoes", icon: "shoe-formal", iconSet: "mci" },
  { name: "Accessories", icon: "necklace", iconSet: "mci" },
  { name: "Wigs", icon: "face-woman", iconSet: "mci" },
  { name: "Cosmetics", icon: "lipstick", iconSet: "mci" },
  { name: "Home Appliances", icon: "microwave", iconSet: "mci" },
  { name: "Services", icon: "tool", iconSet: "feather" },
  { name: "Gaming", icon: "gamepad-variant-outline", iconSet: "mci" },
  { name: "Fitness", icon: "dumbbell", iconSet: "mci" },
  { name: "Books", icon: "book-open-variant", iconSet: "mci" },
  { name: "Equipment", icon: "hammer-wrench", iconSet: "mci" },
  { name: "Kids Stuff", icon: "baby-carriage", iconSet: "mci" },
  { name: "Pets", icon: "paw", iconSet: "mci" },
  { name: "Livestock", icon: "cow", iconSet: "mci" },
  { name: "Plants", icon: "flower-outline", iconSet: "mci" },
  { name: "Art", icon: "palette", iconSet: "mci" },
  { name: "Other", icon: "package", iconSet: "feather" },
] as const;

export const NON_CANONICAL_DISPLAY_ORDER = 9999;

/**
 * The Lost & Found category is special: listings posted under it are not for
 * sale, so price and condition are optional both in the form and on the
 * server. Routes and seeding compare against this exact name.
 */
export const LOST_AND_FOUND_CATEGORY_NAME = "Lost & Found";
