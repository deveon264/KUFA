import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { categoriesTable, listingsTable } from "@workspace/db/schema";
import { eq, count, and, asc } from "drizzle-orm";

const router: IRouter = Router();

router.get("/categories", async (_req, res) => {
  try {
    const categories = await db
      .select()
      .from(categoriesTable)
      .orderBy(asc(categoriesTable.displayOrder), asc(categoriesTable.name));

    const result = await Promise.all(
      categories.map(async (cat) => {
        const [countResult] = await db
          .select({ value: count() })
          .from(listingsTable)
          .where(and(eq(listingsTable.categoryId, cat.id), eq(listingsTable.isActive, true)));
        return {
          id: cat.id,
          name: cat.name,
          icon: cat.icon,
          iconSet: cat.iconSet,
          listingsCount: countResult.value,
        };
      })
    );

    res.json(result);
  } catch (error) {
    console.error("Get categories error:", error);
    res.status(500).json({ error: "Failed to get categories" });
  }
});

export default router;
