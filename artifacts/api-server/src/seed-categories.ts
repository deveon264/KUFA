import { db } from "@workspace/db";
import { categoriesTable, listingsTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

const DEFAULT_CATEGORIES = [
  { name: "Electronics", icon: "monitor" },
  { name: "Vehicles", icon: "truck" },
  { name: "Housing", icon: "home" },
  { name: "Furniture", icon: "grid" },
  { name: "Smartwatches", icon: "watch" },
  { name: "Food", icon: "food-outline" },
  { name: "Drinks", icon: "cup-outline" },
  { name: "Clothing", icon: "tshirt-crew-outline" },
  { name: "Shoes", icon: "shoe-formal" },
  { name: "Accessories", icon: "shopping-bag" },
  { name: "Wigs", icon: "face-woman" },
  { name: "Cosmetics", icon: "lipstick" },
  { name: "Home Appliances", icon: "microwave" },
  { name: "Gaming", icon: "gamepad-variant-outline" },
  { name: "Fitness", icon: "dumbbell" },
  { name: "Books", icon: "book-open" },
  { name: "Equipment", icon: "settings" },
  { name: "Kids Stuff", icon: "baby-carriage" },
  { name: "Pets", icon: "paw" },
  { name: "Livestock", icon: "cow" },
  { name: "Plants", icon: "flower-outline" },
  { name: "Art", icon: "palette" },
  { name: "Services", icon: "tool" },
  { name: "Jobs", icon: "briefcase" },
  { name: "Other", icon: "package" },
];

export async function seedCategories() {
  try {
    const [animalsRow] = await db
      .select()
      .from(categoriesTable)
      .where(eq(categoriesTable.name, "Animals"))
      .limit(1);
    if (animalsRow) {
      const [petsRow] = await db
        .select()
        .from(categoriesTable)
        .where(eq(categoriesTable.name, "Pets"))
        .limit(1);
      if (petsRow) {
        await db.transaction(async (tx) => {
          await tx
            .update(listingsTable)
            .set({ categoryId: petsRow.id })
            .where(eq(listingsTable.categoryId, animalsRow.id));
          await tx.delete(categoriesTable).where(eq(categoriesTable.id, animalsRow.id));
        });
      } else {
        await db
          .update(categoriesTable)
          .set({ name: "Pets", icon: "paw" })
          .where(eq(categoriesTable.id, animalsRow.id));
      }
    }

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
