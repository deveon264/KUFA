import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { savedListingsTable, listingsTable, usersTable, categoriesTable, reviewsTable } from "@workspace/db/schema";
import { eq, and, count } from "drizzle-orm";
import { authMiddleware, type AuthRequest } from "../middlewares/auth";

const router: IRouter = Router();

router.get("/saved", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const savedItems = await db
      .select()
      .from(savedListingsTable)
      .where(eq(savedListingsTable.userId, req.userId!));

    const listings = await Promise.all(
      savedItems.map(async (saved) => {
        const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, saved.listingId)).limit(1);
        if (!listing || !listing.isActive) return null;

        const [category] = await db.select().from(categoriesTable).where(eq(categoriesTable.id, listing.categoryId)).limit(1);
        const [seller] = await db.select().from(usersTable).where(eq(usersTable.id, listing.userId)).limit(1);
        const [sellerReviewCountRow] = await db
          .select({ value: count() })
          .from(reviewsTable)
          .where(eq(reviewsTable.sellerId, listing.userId));

        return {
          id: listing.id,
          title: listing.title,
          description: listing.description,
          price: listing.price,
          categoryId: listing.categoryId,
          categoryName: category?.name || "Other",
          condition: listing.condition,
          city: listing.city,
          lat: listing.lat,
          lng: listing.lng,
          images: listing.images || [],
          contactPhone: listing.contactPhone,
          isFeatured: listing.isFeatured,
          isBoosted: listing.isBoosted,
          isSaved: true,
          seller: {
            id: seller.id,
            name: seller.name,
            profilePhoto: seller.profilePhoto,
            isVerified: seller.isVerified,
            rating: seller.rating,
            reviewCount: Number(sellerReviewCountRow?.value ?? 0),
          },
          createdAt: listing.createdAt.toISOString(),
          distance: null,
        };
      })
    );

    res.json(listings.filter(Boolean));
  } catch (error) {
    console.error("Get saved error:", error);
    res.status(500).json({ error: "Failed to get saved listings" });
  }
});

router.post("/saved/:listingId", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const listingId = parseInt(req.params.listingId as string);
    const existing = await db
      .select()
      .from(savedListingsTable)
      .where(and(eq(savedListingsTable.userId, req.userId!), eq(savedListingsTable.listingId, listingId)))
      .limit(1);

    if (existing.length > 0) {
      res.json({ message: "Already saved" });
      return;
    }

    await db.insert(savedListingsTable).values({
      userId: req.userId!,
      listingId,
    });

    res.json({ message: "Listing saved" });
  } catch (error) {
    console.error("Save listing error:", error);
    res.status(500).json({ error: "Failed to save listing" });
  }
});

router.delete("/saved/:listingId", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const listingId = parseInt(req.params.listingId as string);
    await db
      .delete(savedListingsTable)
      .where(and(eq(savedListingsTable.userId, req.userId!), eq(savedListingsTable.listingId, listingId)));

    res.json({ message: "Listing unsaved" });
  } catch (error) {
    console.error("Unsave listing error:", error);
    res.status(500).json({ error: "Failed to unsave listing" });
  }
});

export default router;
