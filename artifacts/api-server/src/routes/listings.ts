import { Router, type IRouter } from "express";
import multer from "multer";
import { db, LOST_AND_FOUND_CATEGORY_NAME } from "@workspace/db";
import { listingsTable, usersTable, categoriesTable, savedListingsTable, reviewsTable } from "@workspace/db/schema";
import type { Listing } from "@workspace/db/schema";
import { eq, and, gte, lte, ilike, desc, asc, count, or, inArray } from "drizzle-orm";
import { authMiddleware, optionalAuth, type AuthRequest } from "../middlewares/auth";
import { getCityCoordinates } from "../city-coordinates";
import { ObjectStorageService } from "../lib/objectStorage";
import { sniffImageMimeType } from "../lib/imageType";
import { stripImageMetadata } from "../lib/imageMetadata";
import {
  INVALID_CONDITION,
  conditionErrorMessage,
  isAllowedCondition,
  validateConditionInput,
} from "../lib/conditions";

const objectStorageService = new ObjectStorageService();

function buildPublicObjectPath(objectId: string): string {
  return `/api/storage/objects/uploads/${objectId}`;
}

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const router: IRouter = Router();

interface CategoryRow {
  id: number;
  name: string;
  icon: string;
}

interface SellerRow {
  id: number;
  name: string;
  profilePhoto: string | null;
  isVerified: boolean;
  rating: number | null;
}

interface SellerWithReviewCount extends SellerRow {
  reviewCount: number;
}

function haversineDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

function formatListing(
  listing: Listing,
  category: CategoryRow | undefined,
  seller: SellerWithReviewCount,
  isSaved: boolean,
  userLat?: number,
  userLng?: number
) {
  let distance: number | null = null;
  if (userLat && userLng) {
    let listingLat = listing.lat;
    let listingLng = listing.lng;

    if (!listingLat || !listingLng) {
      const cityCoords = getCityCoordinates(listing.city);
      if (cityCoords) {
        listingLat = cityCoords.lat;
        listingLng = cityCoords.lng;
      }
    }

    if (listingLat && listingLng) {
      distance = haversineDistance(userLat, userLng, listingLat, listingLng);
    }
  }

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
    priceType: listing.priceType || null,
    contactPhone: listing.contactPhone,
    isFeatured: listing.isFeatured,
    isBoosted: listing.isBoosted,
    isSold: listing.isSold,
    isSaved,
    seller: {
      id: seller.id,
      name: seller.name,
      profilePhoto: seller.profilePhoto,
      isVerified: seller.isVerified,
      rating: seller.rating,
      reviewCount: seller.reviewCount,
    },
    createdAt: listing.createdAt.toISOString(),
    distance,
  };
}

async function batchFormatListings(
  listings: Listing[],
  currentUserId: number | undefined,
  userLat?: number,
  userLng?: number
) {
  if (listings.length === 0) return [];

  const categoryIds = [...new Set(listings.map((l) => l.categoryId))];
  const sellerIds = [...new Set(listings.map((l) => l.userId))];

  const [categories, sellers, savedRows, reviewCounts] = await Promise.all([
    categoryIds.length > 0
      ? db.select().from(categoriesTable).where(inArray(categoriesTable.id, categoryIds))
      : [],
    sellerIds.length > 0
      ? db.select().from(usersTable).where(inArray(usersTable.id, sellerIds))
      : [],
    currentUserId && listings.length > 0
      ? db
          .select()
          .from(savedListingsTable)
          .where(
            and(
              eq(savedListingsTable.userId, currentUserId),
              inArray(savedListingsTable.listingId, listings.map((l) => l.id))
            )
          )
      : [],
    sellerIds.length > 0
      ? db
          .select({ sellerId: reviewsTable.sellerId, count: count() })
          .from(reviewsTable)
          .where(inArray(reviewsTable.sellerId, sellerIds))
          .groupBy(reviewsTable.sellerId)
      : [],
  ]);

  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const sellerMap = new Map(sellers.map((s) => [s.id, s]));
  const savedSet = new Set((savedRows || []).map((s) => s.listingId));
  const reviewCountMap = new Map((reviewCounts || []).map((r) => [r.sellerId, Number(r.count)]));

  return listings
    .map((listing) => {
      const seller = sellerMap.get(listing.userId);
      if (!seller || seller.deletedAt) return null;
      const category = categoryMap.get(listing.categoryId);
      const isSaved = savedSet.has(listing.id);
      const sellerWithCount: SellerWithReviewCount = {
        id: seller.id,
        name: seller.name,
        profilePhoto: seller.profilePhoto,
        isVerified: seller.isVerified,
        rating: seller.rating,
        reviewCount: reviewCountMap.get(seller.id) ?? 0,
      };
      const formatted = formatListing(listing, category, sellerWithCount, isSaved, userLat, userLng);
      formatted.images = formatted.images.slice(0, 1);
      return formatted;
    })
    .filter(Boolean);
}

// IMPORTANT — strict separation from shop products (Phase 3+):
// `/api/listings` and every helper in this file query `listingsTable` only.
// Shop products live in `shop_products` and are managed via
// `./shop-products.ts`. They MUST NOT bleed into the marketplace feed,
// search, saved, featured, or recommendations. The isolation is asserted by
// `src/test/shop-products.test.ts` ("Isolation: shop products never appear
// in marketplace endpoints" describe block) — please keep that
// test green if you ever join, union, or backfill data across the two
// tables.
router.get("/listings", optionalAuth, async (req: AuthRequest, res) => {
  try {
    const {
      search,
      categoryId,
      minPrice,
      maxPrice,
      condition,
      city,
      lat,
      lng,
      radius,
      sort,
      page = "1",
      limit = "20",
      featured,
      userId,
    } = req.query;

    const pageNum = parseInt(page as string) || 1;
    const limitNum = Math.min(parseInt(limit as string) || 20, 50);
    const offset = (pageNum - 1) * limitNum;

    const conditions = [eq(listingsTable.isActive, true)];

    if (!userId) {
      conditions.push(eq(listingsTable.isSold, false));
    }

    if (search) {
      const matchingCategories = await db
        .select({ id: categoriesTable.id })
        .from(categoriesTable)
        .where(ilike(categoriesTable.name, `%${search}%`));
      const matchingCatIds = matchingCategories.map((c) => c.id);

      const searchConditions = [
        ilike(listingsTable.title, `%${search}%`),
        ilike(listingsTable.description, `%${search}%`),
      ];
      if (matchingCatIds.length > 0) {
        searchConditions.push(inArray(listingsTable.categoryId, matchingCatIds));
      }
      conditions.push(or(...searchConditions)!);
    }
    if (categoryId) conditions.push(eq(listingsTable.categoryId, parseInt(categoryId as string)));
    if (minPrice) conditions.push(gte(listingsTable.price, parseFloat(minPrice as string)));
    if (maxPrice) conditions.push(lte(listingsTable.price, parseFloat(maxPrice as string)));
    if (condition) {
      // Validate against the same nine-value enum the OpenAPI spec
      // documents for both request bodies and the listings query
      // parameter. An unknown value would silently match nothing —
      // prefer a loud 400 so typos surface as contract errors.
      if (!isAllowedCondition(condition)) {
        res.status(400).json({ error: conditionErrorMessage() });
        return;
      }
      conditions.push(eq(listingsTable.condition, condition));
    }
    if (city) conditions.push(ilike(listingsTable.city, `%${city}%`));
    if (featured === "true") conditions.push(eq(listingsTable.isFeatured, true));
    if (userId) conditions.push(eq(listingsTable.userId, parseInt(userId as string)));

    const sortStr = sort as string | undefined;
    const isDistanceSort = sortStr === "distance";
    const orderByClause = sortStr === "price_asc"
      ? asc(listingsTable.price)
      : sortStr === "price_desc"
        ? desc(listingsTable.price)
        : desc(listingsTable.createdAt);

    const whereClause = and(...conditions);

    const userLat = lat ? parseFloat(lat as string) : undefined;
    const userLng = lng ? parseFloat(lng as string) : undefined;
    const radiusKm = radius ? parseFloat(radius as string) : undefined;

    if (isDistanceSort && userLat && userLng) {
      const allListings = await db
        .select()
        .from(listingsTable)
        .where(whereClause);

      const formattedAll = await batchFormatListings(allListings, req.userId, userLat, userLng) as any[];

      let sorted = formattedAll.sort((a, b) => {
        if (a.distance === null && b.distance === null) return 0;
        if (a.distance === null) return 1;
        if (b.distance === null) return -1;
        return a.distance - b.distance;
      });

      if (radiusKm) {
        sorted = sorted.filter((l) => l.distance !== null && l.distance <= radiusKm);
      }

      const totalCount = sorted.length;
      const paged = sorted.slice(offset, offset + limitNum);

      res.json({
        listings: paged,
        total: totalCount,
        page: pageNum,
        totalPages: Math.ceil(totalCount / limitNum),
      });
      return;
    }

    const [totalResult] = await db.select({ value: count() }).from(listingsTable).where(whereClause);
    const listings = await db
      .select()
      .from(listingsTable)
      .where(whereClause)
      .orderBy(orderByClause)
      .limit(limitNum)
      .offset(offset);

    const formattedListings = await batchFormatListings(listings, req.userId, userLat, userLng) as any[];

    let filteredListings = formattedListings;
    let totalCount = totalResult.value;
    if (userLat && userLng && radiusKm) {
      filteredListings = formattedListings.filter(
        (l) => l.distance !== null && l.distance <= radiusKm
      );
      totalCount = filteredListings.length;
    }

    res.json({
      listings: filteredListings,
      total: totalCount,
      page: pageNum,
      totalPages: Math.ceil(totalCount / limitNum),
    });
  } catch (error) {
    console.error("Get listings error:", error);
    res.status(500).json({ error: "Failed to get listings" });
  }
});

router.get("/listings/:id", optionalAuth, async (req: AuthRequest, res) => {
  try {
    const id = parseInt(req.params.id as string);
    const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, id)).limit(1);
    if (!listing) {
      res.status(404).json({ error: "Listing not found" });
      return;
    }

    const [category] = await db.select().from(categoriesTable).where(eq(categoriesTable.id, listing.categoryId)).limit(1);
    const [seller] = await db.select().from(usersTable).where(eq(usersTable.id, listing.userId)).limit(1);

    if (!seller || seller.deletedAt) {
      res.status(404).json({ error: "Listing not found" });
      return;
    }

    let isSaved = false;
    if (req.userId) {
      const [saved] = await db
        .select()
        .from(savedListingsTable)
        .where(and(eq(savedListingsTable.userId, req.userId), eq(savedListingsTable.listingId, listing.id)))
        .limit(1);
      isSaved = !!saved;
    }

    const [reviewCountRow] = await db
      .select({ value: count() })
      .from(reviewsTable)
      .where(eq(reviewsTable.sellerId, seller.id));

    res.json(
      formatListing(
        listing,
        category,
        { ...seller, reviewCount: Number(reviewCountRow?.value ?? 0) },
        isSaved,
      ),
    );
  } catch (error) {
    console.error("Get listing error:", error);
    res.status(500).json({ error: "Failed to get listing" });
  }
});

router.post("/listings", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { title, description, price, categoryId, condition, city, lat, lng, images, contactPhone, priceType } = req.body;

    if (!title || !description || !categoryId || !city || !images) {
      res.status(400).json({ error: "All required fields must be provided" });
      return;
    }

    // Resolve the selected category up front: Lost & Found listings aren't
    // for sale, so price (and condition) are optional for them. Every other
    // category keeps the original price-required check intact.
    const [selectedCategory] = await db
      .select()
      .from(categoriesTable)
      .where(eq(categoriesTable.id, parseInt(categoryId)))
      .limit(1);
    const isLostAndFound =
      selectedCategory?.name === LOST_AND_FOUND_CATEGORY_NAME;

    // Every non–Lost & Found category keeps the original price-required check:
    // a real, numeric price must be supplied. Lost & Found may omit it entirely.
    const priceMissingOrInvalid =
      price === undefined ||
      price === null ||
      price === "" ||
      Number.isNaN(Number(price));
    if (!isLostAndFound && priceMissingOrInvalid) {
      res.status(400).json({ error: "All required fields must be provided" });
      return;
    }

    // Validate `condition` against the same nine-value enum the OpenAPI
    // spec documents. The shop-products route applies the same guard so
    // both endpoints reject the same shapes. An absent condition is valid
    // (returns undefined) — required for Lost & Found, harmless elsewhere.
    const validatedCondition = validateConditionInput(condition);
    if (validatedCondition === INVALID_CONDITION) {
      res.status(400).json({ error: conditionErrorMessage() });
      return;
    }

    const hasPrice =
      price !== undefined && price !== null && price !== "";
    const parsedPrice = hasPrice ? parseFloat(price) : null;

    let parsedLat = lat ? parseFloat(lat) : null;
    let parsedLng = lng ? parseFloat(lng) : null;

    if (!parsedLat || !parsedLng) {
      const cityCoords = getCityCoordinates(city);
      if (cityCoords) {
        parsedLat = cityCoords.lat;
        parsedLng = cityCoords.lng;
      }
    }

    const [listing] = await db.insert(listingsTable).values({
      title,
      description,
      price: parsedPrice,
      categoryId: parseInt(categoryId),
      condition: validatedCondition ?? null,
      city,
      lat: parsedLat,
      lng: parsedLng,
      images,
      priceType: priceType || null,
      contactPhone: contactPhone || "",
      userId: req.userId!,
    }).returning();

    const [category] = await db.select().from(categoriesTable).where(eq(categoriesTable.id, listing.categoryId)).limit(1);
    const [seller] = await db.select().from(usersTable).where(eq(usersTable.id, listing.userId)).limit(1);
    const [reviewCountRow] = await db
      .select({ value: count() })
      .from(reviewsTable)
      .where(eq(reviewsTable.sellerId, seller.id));

    res.status(201).json(
      formatListing(
        listing,
        category,
        { ...seller, reviewCount: Number(reviewCountRow?.value ?? 0) },
        false,
      ),
    );
  } catch (error) {
    console.error("Create listing error:", error);
    res.status(500).json({ error: "Failed to create listing" });
  }
});

router.post(
  "/listings/upload-image",
  authMiddleware,
  imageUpload.single("image"),
  async (req: AuthRequest, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Image file is required" });
        return;
      }

      const sniffedMime = sniffImageMimeType(req.file.buffer);
      if (!sniffedMime) {
        res.status(400).json({
          error:
            "Unsupported image type. Allowed: JPEG, PNG, WebP, GIF, HEIC/HEIF.",
        });
        return;
      }

      const fileName = (req.body?.fileName as string | undefined) || req.file.originalname || "image.jpg";

      // Scrub EXIF / XMP / GPS metadata before the bytes leave this
      // process. Phone cameras embed home-address-precision GPS in
      // JPEG / HEIC EXIF; we don't want that to land in Object Storage.
      const scrubbedBuffer = stripImageMetadata(req.file.buffer, sniffedMime);

      const { objectId } = await objectStorageService.uploadBuffer({
        buffer: scrubbedBuffer,
        contentType: sniffedMime,
      });

      res.json({
        url: buildPublicObjectPath(objectId),
        fileName,
      });
    } catch (error) {
      console.error("Upload image error:", error);
      res.status(500).json({ error: "Failed to upload image" });
    }
  },
);

router.put("/listings/:id", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const id = parseInt(req.params.id as string);
    const [existing] = await db.select().from(listingsTable).where(eq(listingsTable.id, id)).limit(1);

    if (!existing) {
      res.status(404).json({ error: "Listing not found" });
      return;
    }
    if (existing.userId !== req.userId) {
      res.status(403).json({ error: "Not authorized to update this listing" });
      return;
    }

    const updateData: Record<string, unknown> = {};
    const { title, description, price, categoryId, condition, city, lat, lng, images, contactPhone, priceType } = req.body;

    // Determine the listing's effective category (the incoming one if it's being
    // changed, otherwise the existing one) so price rules match the create route:
    // Lost & Found may clear its price, every other category must keep a real one.
    const effectiveCategoryId = categoryId ? parseInt(categoryId) : existing.categoryId;
    const [effectiveCategory] = await db
      .select()
      .from(categoriesTable)
      .where(eq(categoriesTable.id, effectiveCategoryId))
      .limit(1);
    const isLostAndFound =
      effectiveCategory?.name === LOST_AND_FOUND_CATEGORY_NAME;

    if (title) updateData.title = title;
    if (description) updateData.description = description;
    if (price !== undefined) {
      if (price === null || price === "") {
        // An explicit empty price is only valid for Lost & Found.
        if (!isLostAndFound) {
          res.status(400).json({ error: "Price is required for this category" });
          return;
        }
        updateData.price = null;
      } else {
        const parsedPrice = Number(price);
        if (Number.isNaN(parsedPrice)) {
          res.status(400).json({ error: "Price must be a valid number" });
          return;
        }
        updateData.price = parsedPrice;
      }
    }
    if (categoryId) updateData.categoryId = parseInt(categoryId);
    if (condition !== undefined) {
      const validatedCondition = validateConditionInput(condition);
      if (validatedCondition === INVALID_CONDITION) {
        res.status(400).json({ error: conditionErrorMessage() });
        return;
      }
      updateData.condition = validatedCondition ?? null;
    }
    if (city) updateData.city = city;
    if (lat !== undefined) updateData.lat = lat ? parseFloat(lat) : null;
    if (lng !== undefined) updateData.lng = lng ? parseFloat(lng) : null;
    if (images) updateData.images = images;
    if (contactPhone) updateData.contactPhone = contactPhone;
    if (priceType !== undefined) updateData.priceType = priceType || null;

    const [listing] = await db.update(listingsTable).set(updateData).where(eq(listingsTable.id, id)).returning();
    const [category] = await db.select().from(categoriesTable).where(eq(categoriesTable.id, listing.categoryId)).limit(1);
    const [seller] = await db.select().from(usersTable).where(eq(usersTable.id, listing.userId)).limit(1);
    const [reviewCountRow] = await db
      .select({ value: count() })
      .from(reviewsTable)
      .where(eq(reviewsTable.sellerId, seller.id));

    res.json(
      formatListing(
        listing,
        category,
        { ...seller, reviewCount: Number(reviewCountRow?.value ?? 0) },
        false,
      ),
    );
  } catch (error) {
    console.error("Update listing error:", error);
    res.status(500).json({ error: "Failed to update listing" });
  }
});

router.patch("/listings/:id/sold", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const id = parseInt(req.params.id as string);
    const { isSold } = req.body;
    if (typeof isSold !== "boolean") {
      res.status(400).json({ error: "isSold (boolean) is required" });
      return;
    }

    const [existing] = await db.select().from(listingsTable).where(eq(listingsTable.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: "Listing not found" });
      return;
    }
    if (existing.userId !== req.userId) {
      res.status(403).json({ error: "Not authorized to update this listing" });
      return;
    }

    await db.update(listingsTable).set({ isSold }).where(eq(listingsTable.id, id));
    res.json({ message: isSold ? "Listing marked as sold" : "Listing marked as available" });
  } catch (error) {
    console.error("Mark sold error:", error);
    res.status(500).json({ error: "Failed to update listing" });
  }
});

router.delete("/listings/:id", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const id = parseInt(req.params.id as string);
    const [existing] = await db.select().from(listingsTable).where(eq(listingsTable.id, id)).limit(1);

    if (!existing) {
      res.status(404).json({ error: "Listing not found" });
      return;
    }
    if (existing.userId !== req.userId) {
      res.status(403).json({ error: "Not authorized to delete this listing" });
      return;
    }

    await db.update(listingsTable).set({ isActive: false }).where(eq(listingsTable.id, id));
    res.json({ message: "Listing deleted" });
  } catch (error) {
    console.error("Delete listing error:", error);
    res.status(500).json({ error: "Failed to delete listing" });
  }
});

router.get("/listings/:id/og-image", async (req, res) => {
  try {
    const listingId = parseInt(req.params.id);
    if (isNaN(listingId)) {
      res.status(400).send("Invalid listing ID");
      return;
    }

    const [listing] = await db
      .select({ images: listingsTable.images })
      .from(listingsTable)
      .where(eq(listingsTable.id, listingId))
      .limit(1);

    if (!listing || !listing.images?.length) {
      res.status(404).send("Image not found");
      return;
    }

    const firstImage = listing.images[0];
    if (typeof firstImage !== "string") {
      res.status(404).send("Image not found");
      return;
    }

    // Listing images are stored as remote URLs only. Legacy base64 data: URIs
    // were migrated out of the database in task #165, so we no longer decode them here.
    if (firstImage.startsWith("http")) {
      res.redirect(firstImage);
    } else if (firstImage.startsWith("/")) {
      const protocol = req.headers["x-forwarded-proto"] || req.protocol || "https";
      const host = req.headers["x-forwarded-host"] || req.headers.host || "";
      res.redirect(`${protocol}://${host}${firstImage}`);
    } else {
      res.status(404).send("Image not found");
    }
  } catch (error) {
    console.error("OG image error:", error);
    res.status(500).send("Internal server error");
  }
});

export default router;
