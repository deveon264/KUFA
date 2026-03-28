import { db } from "@workspace/db";
import { categoriesTable } from "@workspace/db/schema";
import { sql } from "drizzle-orm";

const DEFAULT_CATEGORIES = [
  { name: "Electronics", icon: "monitor" },
  { name: "Vehicles", icon: "truck" },
  { name: "Property", icon: "home" },
  { name: "Furniture", icon: "grid" },
  { name: "Phones & Tablets", icon: "smartphone" },
  { name: "Fashion", icon: "shopping-bag" },
  { name: "Food", icon: "food-outline" },
  { name: "Drinks", icon: "cup-outline" },
  { name: "Services", icon: "tool" },
  { name: "Jobs", icon: "briefcase" },
  { name: "Other", icon: "package" },
];

export async function seedCategories() {
  try {
    const existing = await db.select().from(categoriesTable);
    if (existing.length >= 10) return;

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
