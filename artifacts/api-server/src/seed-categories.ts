import { db, CANONICAL_CATEGORIES, NON_CANONICAL_DISPLAY_ORDER } from "@workspace/db";
import { categoriesTable, listingsTable } from "@workspace/db/schema";
import { and, eq, lt, notInArray } from "drizzle-orm";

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

    for (let i = 0; i < CANONICAL_CATEGORIES.length; i++) {
      const cat = CANONICAL_CATEGORIES[i];
      const displayOrder = i;
      await db
        .insert(categoriesTable)
        .values({ name: cat.name, icon: cat.icon, iconSet: cat.iconSet, displayOrder })
        .onConflictDoUpdate({
          target: categoriesTable.name,
          set: { icon: cat.icon, iconSet: cat.iconSet, displayOrder },
        });
    }

    const canonicalNames = CANONICAL_CATEGORIES.map((c) => c.name);
    await db
      .update(categoriesTable)
      .set({ displayOrder: NON_CANONICAL_DISPLAY_ORDER })
      .where(
        and(
          notInArray(categoriesTable.name, canonicalNames),
          lt(categoriesTable.displayOrder, NON_CANONICAL_DISPLAY_ORDER),
        ),
      );

    console.log("Categories seeded successfully");
  } catch (error) {
    console.error("Failed to seed categories:", error);
  }
}
