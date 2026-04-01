import { db } from "@workspace/db";
import { categoriesTable } from "@workspace/db/schema";
import { sql } from "drizzle-orm";

const DEFAULT_CATEGORIES = [
  { name: "Electronics", icon: "monitor" },
  { name: "Vehicles", icon: "truck" },
  { name: "Property", icon: "home" },
  { name: "Furniture", icon: "grid" },
  { name: "Phones & Tablets", icon: "smartphone" },
  { name: "Smartwatches", icon: "watch" },
  { name: "Fashion", icon: "shopping-bag" },
  { name: "Food", icon: "food-outline" },
  { name: "Drinks", icon: "cup-outline" },
  { name: "Accessories", icon: "shopping-bag" },
  { name: "Gaming", icon: "gamepad-variant-outline" },
  { name: "Fitness", icon: "dumbbell" },
  { name: "Books", icon: "book-open" },
  { name: "Equipment", icon: "settings" },
  { name: "Kids Stuff", icon: "baby-carriage" },
  { name: "Animals", icon: "paw" },
  { name: "Plants", icon: "flower-outline" },
  { name: "Services", icon: "tool" },
  { name: "Jobs", icon: "briefcase" },
  { name: "Other", icon: "package" },
];

export async function seedCategories() {
  try {
    const existing = await db.select().from(categoriesTable);
    if (existing.length >= 20) return;

    for (const cat of DEFAULT_CATEGORIES) {
      await db
        .insert(categoriesTable)
        .values(cat)
        .onConflictDoNothing({ target: categoriesTable.name });
    }

    console.log("Categories seeded successfully");
  } catch (error) {
    console.error("Failed to seed categories:", error);
  }
}
