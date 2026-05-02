import { Router, type IRouter, type Response } from "express";
import multer from "multer";
import { db } from "@workspace/db";
import {
  shopsTable,
  shopProductsTable,
  shopBoostsTable,
  usersTable,
  reviewsTable,
  type Shop,
  type ShopProduct,
} from "@workspace/db/schema";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lte,
  sql,
} from "drizzle-orm";
import {
  authMiddleware,
  optionalAuth,
  adminMiddleware,
  type AuthRequest,
} from "../middlewares/auth";
import { generateUniqueShopSlug } from "../lib/shop-slug";
import {
  computeLaunchFreeEndsAt,
  getEffectiveShopVisibility,
  qualifiesForLaunchFreeWindow,
} from "../lib/shop-launch-window";
import { getCityCoordinates } from "../city-coordinates";
import { ObjectStorageService } from "../lib/objectStorage";
import { sniffImageMimeType } from "../lib/imageType";
import { stripImageMetadata } from "../lib/imageMetadata";

const router: IRouter = Router();

const objectStorageService = new ObjectStorageService();

function buildPublicObjectPath(objectId: string): string {
  return `/api/storage/objects/uploads/${objectId}`;
}

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES },
});

/**
 * Wraps `imageUpload.single("image")` so that multer's
 * `LIMIT_FILE_SIZE` error becomes a deterministic `413 Payload Too Large`
 * with a human-readable message. Without this, multer's error would bubble
 * up to Express's default error handler and surface as an opaque 500 — the
 * mobile client would have no way to tell "you picked a huge photo" apart
 * from a real server crash.
 */
function uploadShopImageMiddleware(
  req: AuthRequest,
  res: import("express").Response,
  next: import("express").NextFunction,
) {
  imageUpload.single("image")(req, res, (err: unknown) => {
    if (err && err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: `Image too large. Maximum size is ${Math.round(
            MAX_IMAGE_BYTES / (1024 * 1024),
          )}MB.`,
        });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }
    if (err) {
      next(err as Error);
      return;
    }
    next();
  });
}

const NAME_MIN = 2;
const NAME_MAX = 80;
const BIO_MAX = 1000;

function formatShop(shop: Shop) {
  return {
    id: shop.id,
    ownerId: shop.ownerId,
    name: shop.name,
    slug: shop.slug,
    bio: shop.bio,
    logoUrl: shop.logoUrl,
    bannerUrl: shop.bannerUrl,
    city: shop.city,
    status: shop.status,
    rejectionReason: shop.rejectionReason,
    subscriptionStatus: shop.subscriptionStatus,
    subscriptionStartsAt: shop.subscriptionStartsAt
      ? shop.subscriptionStartsAt.toISOString()
      : null,
    subscriptionEndsAt: shop.subscriptionEndsAt
      ? shop.subscriptionEndsAt.toISOString()
      : null,
    approvedAt: shop.approvedAt ? shop.approvedAt.toISOString() : null,
    createdAt: shop.createdAt.toISOString(),
    updatedAt: shop.updatedAt.toISOString(),
  };
}

function formatShopSummary(shop: Shop) {
  return {
    id: shop.id,
    name: shop.name,
    slug: shop.slug,
    logoUrl: shop.logoUrl,
    bannerUrl: shop.bannerUrl,
    city: shop.city,
    status: shop.status,
  };
}

/**
 * Validates the editable string fields shared by the apply + update endpoints.
 * Returns an error message when something is invalid, or null when it's OK.
 * Centralised so both POST /shops/apply and PATCH /shops/me reject the same
 * payloads with identical messages.
 */
function validateShopFields(input: {
  name?: unknown;
  bio?: unknown;
  city?: unknown;
  logoUrl?: unknown;
  bannerUrl?: unknown;
}): string | null {
  if (input.name !== undefined) {
    if (typeof input.name !== "string") return "name must be a string";
    const trimmed = input.name.trim();
    if (trimmed.length < NAME_MIN) {
      return `name must be at least ${NAME_MIN} characters`;
    }
    if (trimmed.length > NAME_MAX) {
      return `name must be at most ${NAME_MAX} characters`;
    }
  }
  if (input.bio !== undefined && input.bio !== null) {
    if (typeof input.bio !== "string") return "bio must be a string";
    if (input.bio.length > BIO_MAX) {
      return `bio must be at most ${BIO_MAX} characters`;
    }
  }
  if (input.city !== undefined && input.city !== null) {
    if (typeof input.city !== "string") return "city must be a string";
  }
  if (input.logoUrl !== undefined && input.logoUrl !== null) {
    if (typeof input.logoUrl !== "string") return "logoUrl must be a string";
  }
  if (input.bannerUrl !== undefined && input.bannerUrl !== null) {
    if (typeof input.bannerUrl !== "string") return "bannerUrl must be a string";
  }
  return null;
}

async function findShopByOwner(ownerId: number): Promise<Shop | null> {
  const [shop] = await db
    .select()
    .from(shopsTable)
    .where(eq(shopsTable.ownerId, ownerId))
    .limit(1);
  return shop ?? null;
}

async function loadShopOr404(
  id: number,
  res: Response,
): Promise<Shop | null> {
  const [shop] = await db
    .select()
    .from(shopsTable)
    .where(eq(shopsTable.id, id))
    .limit(1);
  if (!shop) {
    res.status(404).json({ error: "Shop not found" });
    return null;
  }
  return shop;
}

// ─── Owner-facing endpoints ──────────────────────────────────────────────────

router.get("/shops/me", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const shop = await findShopByOwner(req.userId!);
    res.json({ shop: shop ? formatShop(shop) : null });
  } catch (err) {
    console.error("getMyShop error:", err);
    res.status(500).json({ error: "Failed to load shop" });
  }
});

router.post("/shops/apply", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const validationError = validateShopFields(req.body ?? {});
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }
    if (!req.body?.name) {
      res.status(400).json({ error: "name is required" });
      return;
    }

    // Enforce one-shop-per-user. Doing the lookup before the insert keeps
    // the error surface friendly (409 with a clear message) instead of
    // surfacing an opaque unique-violation from the DB layer in a future
    // schema where ownerId becomes unique.
    const existing = await findShopByOwner(req.userId!);
    if (existing) {
      res.status(409).json({ error: "You already have a shop application" });
      return;
    }

    const name = (req.body.name as string).trim();
    const slug = await generateUniqueShopSlug(name);

    const bio =
      typeof req.body.bio === "string" ? req.body.bio.trim() || null : null;
    const city =
      typeof req.body.city === "string" ? req.body.city.trim() || null : null;
    const logoUrl =
      typeof req.body.logoUrl === "string" ? req.body.logoUrl || null : null;
    const bannerUrl =
      typeof req.body.bannerUrl === "string"
        ? req.body.bannerUrl || null
        : null;

    const [shop] = await db
      .insert(shopsTable)
      .values({
        ownerId: req.userId!,
        name,
        slug,
        bio,
        city,
        logoUrl,
        bannerUrl,
        status: "pending",
        subscriptionStatus: "none",
      })
      .returning();

    res.status(201).json(formatShop(shop));
  } catch (err) {
    console.error("applyForShop error:", err);
    res.status(500).json({ error: "Failed to submit shop application" });
  }
});

router.patch("/shops/me", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const validationError = validateShopFields(req.body ?? {});
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }

    const existing = await findShopByOwner(req.userId!);
    if (!existing) {
      res.status(404).json({ error: "You have no shop yet" });
      return;
    }
    if (existing.status !== "pending" && existing.status !== "rejected") {
      // Approved + suspended shops can't be edited via this Phase 2 endpoint.
      // Phase 3+ will add a separate "edit my live shop" surface.
      res
        .status(403)
        .json({ error: "Shop is not in an editable state" });
      return;
    }

    const updateData: Record<string, unknown> = { updatedAt: new Date() };

    if (typeof req.body.name === "string") {
      updateData.name = req.body.name.trim();
    }
    if (req.body.bio !== undefined) {
      updateData.bio =
        typeof req.body.bio === "string" ? req.body.bio.trim() || null : null;
    }
    if (req.body.city !== undefined) {
      updateData.city =
        typeof req.body.city === "string"
          ? req.body.city.trim() || null
          : null;
    }
    if (req.body.logoUrl !== undefined) {
      updateData.logoUrl =
        typeof req.body.logoUrl === "string"
          ? req.body.logoUrl || null
          : null;
    }
    if (req.body.bannerUrl !== undefined) {
      updateData.bannerUrl =
        typeof req.body.bannerUrl === "string"
          ? req.body.bannerUrl || null
          : null;
    }

    // Resubmission loop: editing a rejected shop flips it back to pending so
    // an admin sees it in the queue again. We also clear the previous
    // rejection reason so the user does not keep seeing the old admin note
    // after they've addressed it.
    if (existing.status === "rejected") {
      updateData.status = "pending";
      updateData.rejectionReason = null;
    }

    const [shop] = await db
      .update(shopsTable)
      .set(updateData)
      .where(eq(shopsTable.id, existing.id))
      .returning();

    res.json(formatShop(shop));
  } catch (err) {
    console.error("updateMyShop error:", err);
    res.status(500).json({ error: "Failed to update shop" });
  }
});

/**
 * POST /api/shops/upload-image
 *
 * Mirrors `/listings/upload-image` and `/users/me/profile-photo`. Accepts a
 * multipart `image` and returns a host-independent serve URL the mobile app
 * can pass back as `logoUrl` / `bannerUrl` on `POST /shops/apply` or
 * `PATCH /shops/me`.
 *
 * Auth-only — deliberately does NOT require an existing shop, because the
 * apply-form uses this endpoint to upload branding before the shop row even
 * exists. Bytes are EXIF-scrubbed before they leave this process so phone
 * GPS data never reaches Object Storage.
 */
router.post(
  "/shops/upload-image",
  authMiddleware,
  uploadShopImageMiddleware,
  async (req: AuthRequest, res) => {
    try {
      if (!req.file?.buffer) {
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

      const fileName =
        (req.body?.fileName as string | undefined) ||
        req.file.originalname ||
        "image.jpg";

      const scrubbedBuffer = stripImageMetadata(req.file.buffer, sniffedMime);

      const { objectId } = await objectStorageService.uploadBuffer({
        buffer: scrubbedBuffer,
        contentType: sniffedMime,
      });

      res.json({
        url: buildPublicObjectPath(objectId),
        fileName,
      });
    } catch (err) {
      console.error("uploadShopImage error:", err);
      res.status(500).json({ error: "Failed to upload image" });
    }
  },
);

// ─── Public endpoints (Phase 4) ──────────────────────────────────────────────

/** Earth radius in km — same constant as `routes/listings.ts` so distance
 * results between marketplace listings and shop locations are comparable. */
function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

/**
 * Phase 5 — SQL-side visibility predicate for public reads.
 *
 * A shop surfaces to the public when:
 *  - `status = 'approved'`, AND
 *  - `subscription_status IN ('launch_free', 'active')`, AND
 *  - `subscription_ends_at IS NOT NULL` AND `subscription_ends_at > now`.
 *
 * Mirrors `getEffectiveShopVisibility` in `shop-launch-window.ts`. The pure
 * helper is what the JS-side filtering paths use (e.g. shops loaded out of
 * a join hydration); this fragment is what the SQL paths use so totals,
 * pagination, and ordering all see the same set.
 */
function visibleShopSqlConditions(now: Date) {
  return [
    eq(shopsTable.status, "approved" as const),
    inArray(shopsTable.subscriptionStatus, [
      "launch_free" as const,
      "active" as const,
    ]),
    gte(shopsTable.subscriptionEndsAt, now),
  ];
}

// Mirrors ShopSummary in openapi.yaml plus optional discovery fields.
interface PublicShopRow {
  id: number;
  name: string;
  slug: string;
  logoUrl: string | null;
  bannerUrl: string | null;
  city: string | null;
  status: "approved";
  ownerId: number;
  rating: number | null;
  reviewCount: number;
  productCount: number;
  /** Distance in km from the supplied lat/lng to the shop's city centroid.
   * Populated whenever both query params were valid numbers (regardless of
   * sort mode), so cards can render "X km away" on Recent / Top Rated too. */
  distanceKm?: number | null;
  ownerName: string | null;
  ownerVerified: boolean;
}

interface OwnerStats {
  ownerName: string;
  ownerVerified: boolean;
  rating: number | null;
  reviewCount: number;
}

interface ShopMeta {
  productCount: number;
  owner: OwnerStats;
}

// Batched per-shop hydration (active product count + owner stats). Shop
// rating reuses the owner's seller rating until per-shop reviews land.
async function loadShopMeta(shops: Shop[]): Promise<Map<number, ShopMeta>> {
  const meta = new Map<number, ShopMeta>();
  if (shops.length === 0) return meta;

  const shopIds = shops.map((s) => s.id);
  const ownerIds = [...new Set(shops.map((s) => s.ownerId))];

  // Active product counts per shop. We deliberately scope this to
  // `status = 'active'` so the public count matches what buyers will
  // actually see in the catalog grid.
  const productCounts = await db
    .select({
      shopId: shopProductsTable.shopId,
      total: count(),
    })
    .from(shopProductsTable)
    .where(
      and(
        inArray(shopProductsTable.shopId, shopIds),
        eq(shopProductsTable.status, "active"),
      ),
    )
    .groupBy(shopProductsTable.shopId);
  const productCountMap = new Map(
    productCounts.map((row) => [row.shopId, Number(row.total)]),
  );

  // Owner profile + rating in a single query. Phase 4 reuses the seller
  // rating; per-shop reviews land in a later phase (TODO).
  const owners = await db
    .select({
      id: usersTable.id,
      name: usersTable.name,
      isVerified: usersTable.isVerified,
      rating: usersTable.rating,
    })
    .from(usersTable)
    .where(inArray(usersTable.id, ownerIds));

  const reviewCounts = await db
    .select({
      sellerId: reviewsTable.sellerId,
      total: count(),
    })
    .from(reviewsTable)
    .where(inArray(reviewsTable.sellerId, ownerIds))
    .groupBy(reviewsTable.sellerId);
  const reviewCountMap = new Map(
    reviewCounts.map((row) => [row.sellerId, Number(row.total)]),
  );

  const ownerMap = new Map<number, OwnerStats>(
    owners.map((o) => [
      o.id,
      {
        ownerName: o.name,
        ownerVerified: !!o.isVerified,
        rating: o.rating ?? null,
        reviewCount: reviewCountMap.get(o.id) ?? 0,
      },
    ]),
  );

  for (const shop of shops) {
    const owner =
      ownerMap.get(shop.ownerId) ?? {
        ownerName: "",
        ownerVerified: false,
        rating: null,
        reviewCount: 0,
      };
    meta.set(shop.id, {
      productCount: productCountMap.get(shop.id) ?? 0,
      owner,
    });
  }
  return meta;
}

function formatPublicShopRow(
  shop: Shop,
  meta: ShopMeta,
  userLat?: number,
  userLng?: number,
): PublicShopRow {
  let distanceKm: number | null = null;
  if (typeof userLat === "number" && typeof userLng === "number") {
    const cityCoords = shop.city ? getCityCoordinates(shop.city) : null;
    if (cityCoords) {
      distanceKm = haversineKm(
        userLat,
        userLng,
        cityCoords.lat,
        cityCoords.lng,
      );
    }
  }
  return {
    id: shop.id,
    name: shop.name,
    slug: shop.slug,
    logoUrl: shop.logoUrl,
    bannerUrl: shop.bannerUrl,
    city: shop.city,
    status: "approved",
    ownerId: shop.ownerId,
    rating: meta.owner.rating,
    reviewCount: meta.owner.reviewCount,
    productCount: meta.productCount,
    distanceKm,
    ownerName: meta.owner.ownerName,
    ownerVerified: meta.owner.ownerVerified,
  };
}

router.get("/shops", optionalAuth, async (req: AuthRequest, res) => {
  try {
    const featured = req.query.featured === "true";
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const sortRaw = typeof req.query.sort === "string" ? req.query.sort : "";
    const allowedSorts = new Set(["recent", "rating", "distance"]);
    const sort = allowedSorts.has(sortRaw) ? sortRaw : "recent";
    const lat =
      typeof req.query.lat === "string" ? Number(req.query.lat) : NaN;
    const lng =
      typeof req.query.lng === "string" ? Number(req.query.lng) : NaN;
    const haveCoords = Number.isFinite(lat) && Number.isFinite(lng);

    const pageNum = Math.max(parseInt((req.query.page as string) || "1", 10) || 1, 1);
    const limitNum = Math.min(
      Math.max(parseInt((req.query.limit as string) || "20", 10) || 20, 1),
      50,
    );

    const now = new Date();

    if (featured) {
      const FEATURED_LIMIT = 6;
      // Boosted shops first, ordered by most-recent boost startsAt. Phase 5
      // requires the visibility filter to apply here too — a shop with an
      // active boost row but a past_due / expired subscription should NOT
      // make the carousel.
      const boostRows = await db
        .select({
          shopId: shopBoostsTable.shopId,
          startedAt: sql<Date>`MAX(${shopBoostsTable.startsAt})`.as("started_at"),
        })
        .from(shopBoostsTable)
        .innerJoin(shopsTable, eq(shopsTable.id, shopBoostsTable.shopId))
        .where(
          and(
            ...visibleShopSqlConditions(now),
            lte(shopBoostsTable.startsAt, now),
            gte(shopBoostsTable.endsAt, now),
          ),
        )
        .groupBy(shopBoostsTable.shopId)
        .orderBy(desc(sql`MAX(${shopBoostsTable.startsAt})`))
        .limit(FEATURED_LIMIT);

      const boostedIds = boostRows.map((b) => b.shopId);
      const boostOrder = new Map(boostRows.map((b, idx) => [b.shopId, idx]));

      // Fill remaining slots with non-boosted visible shops, ordered by
      // createdAt desc, so the carousel always renders something useful
      // even before any shop has paid for a boost.
      const remainingSlots = FEATURED_LIMIT - boostedIds.length;
      const fallbackShops =
        remainingSlots > 0
          ? await db
              .select()
              .from(shopsTable)
              .where(
                and(
                  ...visibleShopSqlConditions(now),
                  ...(boostedIds.length > 0
                    ? [
                        sql`${shopsTable.id} NOT IN (${sql.join(
                          boostedIds.map((id) => sql`${id}`),
                          sql`, `,
                        )})`,
                      ]
                    : []),
                ),
              )
              .orderBy(desc(shopsTable.createdAt))
              .limit(remainingSlots)
          : [];

      const boostedShops =
        boostedIds.length > 0
          ? await db
              .select()
              .from(shopsTable)
              .where(inArray(shopsTable.id, boostedIds))
          : [];
      boostedShops.sort(
        (a, b) => (boostOrder.get(a.id) ?? 0) - (boostOrder.get(b.id) ?? 0),
      );

      const featuredShops: Shop[] = [...boostedShops, ...fallbackShops];

      const meta = await loadShopMeta(featuredShops);
      const formatted = featuredShops.map((s) =>
        formatPublicShopRow(
          s,
          meta.get(s.id) ?? {
            productCount: 0,
            owner: {
              ownerName: "",
              ownerVerified: false,
              rating: null,
              reviewCount: 0,
            },
          },
          haveCoords ? lat : undefined,
          haveCoords ? lng : undefined,
        ),
      );
      res.json({
        shops: formatted,
        total: formatted.length,
        page: 1,
        totalPages: formatted.length === 0 ? 0 : 1,
      });
      return;
    }

    // Standard listing — visibility filter applied here too.
    const conditions = [...visibleShopSqlConditions(now)];
    if (q.length > 0) {
      conditions.push(ilike(shopsTable.name, `%${q}%`));
    }
    const where = conditions.length === 1 ? conditions[0] : and(...conditions);

    const [{ value: total }] = await db
      .select({ value: count() })
      .from(shopsTable)
      .where(where);

    // rating: SQL ORDER BY users.rating. distance: JS-sorted (no PostGIS).
    let rows: Shop[];
    const offset = (pageNum - 1) * limitNum;
    if (sort === "rating") {
      rows = await db
        .select()
        .from(shopsTable)
        .leftJoin(usersTable, eq(usersTable.id, shopsTable.ownerId))
        .where(where)
        .orderBy(desc(usersTable.rating), desc(shopsTable.createdAt))
        .limit(limitNum)
        .offset(offset)
        .then((joined) => joined.map((j) => j.shops));
    } else if (sort === "distance" && haveCoords) {
      // Sorted in JS (no PostGIS); soft cap until SQL-side distance ordering exists.
      const DISTANCE_SORT_HARD_CAP = 5000;
      const wide = await db
        .select()
        .from(shopsTable)
        .where(where)
        .orderBy(desc(shopsTable.createdAt))
        .limit(DISTANCE_SORT_HARD_CAP);
      const meta = await loadShopMeta(wide);
      const withDistance = wide.map((s) => ({
        shop: s,
        row: formatPublicShopRow(
          s,
          meta.get(s.id) ?? {
            productCount: 0,
            owner: {
              ownerName: "",
              ownerVerified: false,
              rating: null,
              reviewCount: 0,
            },
          },
          lat,
          lng,
        ),
      }));
      withDistance.sort((a, b) => {
        const da = a.row.distanceKm ?? Number.POSITIVE_INFINITY;
        const db_ = b.row.distanceKm ?? Number.POSITIVE_INFINITY;
        if (da !== db_) return da - db_;
        return b.shop.id - a.shop.id;
      });
      const sliced = withDistance.slice(offset, offset + limitNum);
      res.json({
        shops: sliced.map((s) => s.row),
        total: Number(total),
        page: pageNum,
        totalPages: Math.max(1, Math.ceil(Number(total) / limitNum)),
      });
      return;
    } else {
      rows = await db
        .select()
        .from(shopsTable)
        .where(where)
        .orderBy(desc(shopsTable.createdAt))
        .limit(limitNum)
        .offset(offset);
    }

    const meta = await loadShopMeta(rows);
    res.json({
      shops: rows.map((s) =>
        formatPublicShopRow(
          s,
          meta.get(s.id) ?? {
            productCount: 0,
            owner: {
              ownerName: "",
              ownerVerified: false,
              rating: null,
              reviewCount: 0,
            },
          },
          haveCoords ? lat : undefined,
          haveCoords ? lng : undefined,
        ),
      ),
      total: Number(total),
      page: pageNum,
      totalPages: Math.max(1, Math.ceil(Number(total) / limitNum)),
    });
  } catch (err) {
    console.error("getShops error:", err);
    res.status(500).json({ error: "Failed to load shops" });
  }
});

router.get("/shops/:id", optionalAuth, async (req: AuthRequest, res) => {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (!Number.isFinite(id)) {
      res.status(404).json({ error: "Shop not found" });
      return;
    }
    const [shop] = await db
      .select()
      .from(shopsTable)
      .where(eq(shopsTable.id, id))
      .limit(1);
    if (!shop || !getEffectiveShopVisibility(shop, new Date()).visible) {
      // Don't leak existence of pending / rejected / suspended shops, or
      // approved shops whose subscription window has lapsed.
      res.status(404).json({ error: "Shop not found" });
      return;
    }

    const [owner] = await db
      .select({
        id: usersTable.id,
        name: usersTable.name,
        isVerified: usersTable.isVerified,
        profilePhoto: usersTable.profilePhoto,
        rating: usersTable.rating,
        memberSince: usersTable.createdAt,
      })
      .from(usersTable)
      .where(eq(usersTable.id, shop.ownerId))
      .limit(1);
    const [{ value: reviewCount }] = await db
      .select({ value: count() })
      .from(reviewsTable)
      .where(eq(reviewsTable.sellerId, shop.ownerId));
    const [{ value: productCount }] = await db
      .select({ value: count() })
      .from(shopProductsTable)
      .where(
        and(
          eq(shopProductsTable.shopId, shop.id),
          eq(shopProductsTable.status, "active"),
        ),
      );

    res.json({
      id: shop.id,
      ownerId: shop.ownerId,
      name: shop.name,
      slug: shop.slug,
      bio: shop.bio,
      logoUrl: shop.logoUrl,
      bannerUrl: shop.bannerUrl,
      city: shop.city,
      status: "approved" as const,
      approvedAt: shop.approvedAt ? shop.approvedAt.toISOString() : null,
      memberSince: (owner?.memberSince ?? shop.createdAt).toISOString(),
      ownerName: owner?.name ?? "",
      ownerProfilePhoto: owner?.profilePhoto ?? null,
      ownerVerified: !!owner?.isVerified,
      rating: owner?.rating ?? null,
      reviewCount: Number(reviewCount),
      productCount: Number(productCount),
    });
  } catch (err) {
    console.error("getShopById error:", err);
    res.status(500).json({ error: "Failed to load shop" });
  }
});

// GET /api/shops/:id/products — public storefront catalog (active products only).
router.get(
  "/shops/:id/products",
  optionalAuth,
  async (req: AuthRequest, res) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      if (!Number.isFinite(id)) {
        res.status(404).json({ error: "Shop not found" });
        return;
      }
      const [shop] = await db
        .select()
        .from(shopsTable)
        .where(eq(shopsTable.id, id))
        .limit(1);
      if (!shop || !getEffectiveShopVisibility(shop, new Date()).visible) {
        res.status(404).json({ error: "Shop not found" });
        return;
      }

      const pageNum = Math.max(parseInt((req.query.page as string) || "1", 10) || 1, 1);
      const limitNum = Math.min(
        Math.max(parseInt((req.query.limit as string) || "20", 10) || 20, 1),
        50,
      );
      const offset = (pageNum - 1) * limitNum;

      const where = and(
        eq(shopProductsTable.shopId, shop.id),
        eq(shopProductsTable.status, "active"),
      );

      const [{ value: total }] = await db
        .select({ value: count() })
        .from(shopProductsTable)
        .where(where);

      const rows = await db
        .select()
        .from(shopProductsTable)
        .where(where)
        .orderBy(desc(shopProductsTable.updatedAt), asc(shopProductsTable.id))
        .limit(limitNum)
        .offset(offset);

      res.json({
        products: rows.map(formatPublicShopProduct),
        total: Number(total),
        page: pageNum,
        totalPages: Math.max(1, Math.ceil(Number(total) / limitNum)),
      });
    } catch (err) {
      console.error("getShopProducts error:", err);
      res.status(500).json({ error: "Failed to load shop products" });
    }
  },
);

function formatPublicShopProduct(p: ShopProduct) {
  return {
    id: p.id,
    shopId: p.shopId,
    title: p.title,
    description: p.description,
    price: p.price,
    categoryId: p.categoryId,
    condition: p.condition,
    city: p.city,
    lat: p.lat,
    lng: p.lng,
    images: p.images ?? [],
    priceType: p.priceType,
    contactPhone: p.contactPhone,
    status: p.status,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

// ─── Admin endpoints ─────────────────────────────────────────────────────────

router.get(
  "/admin/shops",
  authMiddleware,
  adminMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const status = req.query.status as string | undefined;
      const pageNum = Math.max(parseInt((req.query.page as string) || "1", 10), 1);
      const limitNum = Math.min(
        Math.max(parseInt((req.query.limit as string) || "20", 10), 1),
        100,
      );
      const offset = (pageNum - 1) * limitNum;

      const statusFilter =
        status === "pending" ||
        status === "approved" ||
        status === "rejected" ||
        status === "suspended"
          ? status
          : null;

      const totalRow = statusFilter
        ? await db
            .select({ value: count() })
            .from(shopsTable)
            .where(eq(shopsTable.status, statusFilter))
        : await db.select({ value: count() }).from(shopsTable);
      const total = totalRow[0].value;

      const rows = statusFilter
        ? await db
            .select()
            .from(shopsTable)
            .where(eq(shopsTable.status, statusFilter))
            .orderBy(desc(shopsTable.createdAt))
            .limit(limitNum)
            .offset(offset)
        : await db
            .select()
            .from(shopsTable)
            .orderBy(desc(shopsTable.createdAt))
            .limit(limitNum)
            .offset(offset);

      res.json({
        shops: rows.map(formatShop),
        total: Number(total),
        page: pageNum,
        totalPages: Math.max(1, Math.ceil(Number(total) / limitNum)),
      });
    } catch (err) {
      console.error("adminListShops error:", err);
      res.status(500).json({ error: "Failed to list shops" });
    }
  },
);

router.post(
  "/admin/shops/:id/approve",
  authMiddleware,
  adminMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      if (!Number.isFinite(id)) {
        res.status(400).json({ error: "Invalid shop id" });
        return;
      }
      const shop = await loadShopOr404(id, res);
      if (!shop) return;

      const now = new Date();
      const updateData: Record<string, unknown> = {
        status: "approved",
        approvedAt: now,
        rejectionReason: null,
        updatedAt: now,
      };

      // Decide whether this shop gets the launch-free intro window. We count
      // existing approved shops, exclude self, and feed the count into the
      // Phase 1 helper. Stamping the window now keeps the data correct even
      // though Phase 5 hasn't enforced perks yet.
      if (shop.subscriptionStatus === "none") {
        const [{ value: approvedCount }] = await db
          .select({ value: count() })
          .from(shopsTable)
          .where(eq(shopsTable.status, "approved"));
        if (qualifiesForLaunchFreeWindow(Number(approvedCount))) {
          updateData.subscriptionStatus = "launch_free";
          updateData.subscriptionStartsAt = now;
          updateData.subscriptionEndsAt = computeLaunchFreeEndsAt(now);
        }
      }

      const [updated] = await db
        .update(shopsTable)
        .set(updateData)
        .where(eq(shopsTable.id, id))
        .returning();

      res.json(formatShop(updated));
    } catch (err) {
      console.error("adminApproveShop error:", err);
      res.status(500).json({ error: "Failed to approve shop" });
    }
  },
);

router.post(
  "/admin/shops/:id/reject",
  authMiddleware,
  adminMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      if (!Number.isFinite(id)) {
        res.status(400).json({ error: "Invalid shop id" });
        return;
      }
      const reason =
        typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
      if (!reason) {
        res.status(400).json({ error: "reason is required" });
        return;
      }
      if (reason.length > 1000) {
        res.status(400).json({ error: "reason must be at most 1000 characters" });
        return;
      }

      const shop = await loadShopOr404(id, res);
      if (!shop) return;

      const [updated] = await db
        .update(shopsTable)
        .set({
          status: "rejected",
          rejectionReason: reason,
          updatedAt: new Date(),
        })
        .where(eq(shopsTable.id, id))
        .returning();

      res.json(formatShop(updated));
    } catch (err) {
      console.error("adminRejectShop error:", err);
      res.status(500).json({ error: "Failed to reject shop" });
    }
  },
);

/**
 * POST /api/admin/shops/:id/subscription
 *
 * Phase 5 admin override — lets internal tooling stamp a shop's
 * subscription window directly without going through a real payment
 * provider. Body shape:
 *
 *   { status: "none" | "launch_free" | "active" | "past_due" | "expired",
 *     startsAt?: ISO date string,
 *     endsAt?: ISO date string }
 *
 * Defaults: when transitioning into `launch_free` or `active` and no
 * `endsAt` is supplied, we stamp `now + LAUNCH_FREE_DURATION_DAYS` for
 * `launch_free` and `now + 30 days` for `active`. When transitioning into
 * `none` we always clear both timestamps. The endpoint never reads or
 * writes a payment provider record — that's reserved for a later phase.
 */
router.post(
  "/admin/shops/:id/subscription",
  authMiddleware,
  adminMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      if (!Number.isFinite(id)) {
        res.status(400).json({ error: "Invalid shop id" });
        return;
      }
      const allowedStatuses = new Set([
        "none",
        "launch_free",
        "active",
        "past_due",
        "expired",
      ]);
      const status = req.body?.status;
      if (typeof status !== "string" || !allowedStatuses.has(status)) {
        res.status(400).json({
          error:
            "status must be one of none, launch_free, active, past_due, expired",
        });
        return;
      }

      function parseOptionalDate(
        value: unknown,
        field: string,
      ): Date | null | undefined {
        if (value === undefined) return undefined;
        if (value === null) return null;
        if (typeof value !== "string") {
          throw new Error(`${field} must be an ISO date string`);
        }
        const d = new Date(value);
        if (Number.isNaN(d.getTime())) {
          throw new Error(`${field} must be a valid ISO date string`);
        }
        return d;
      }

      let startsAtInput: Date | null | undefined;
      let endsAtInput: Date | null | undefined;
      try {
        startsAtInput = parseOptionalDate(req.body?.startsAt, "startsAt");
        endsAtInput = parseOptionalDate(req.body?.endsAt, "endsAt");
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Invalid date input",
        });
        return;
      }

      const shop = await loadShopOr404(id, res);
      if (!shop) return;

      const now = new Date();
      const updateData: Record<string, unknown> = {
        subscriptionStatus: status,
        updatedAt: now,
      };

      if (status === "none") {
        // Clearing the subscription wipes both timestamps so the shop drops
        // out of the public surfaces immediately.
        updateData.subscriptionStartsAt = null;
        updateData.subscriptionEndsAt = null;
      } else if (status === "launch_free" || status === "active") {
        updateData.subscriptionStartsAt =
          startsAtInput !== undefined ? startsAtInput : now;
        if (endsAtInput !== undefined) {
          updateData.subscriptionEndsAt = endsAtInput;
        } else if (status === "launch_free") {
          updateData.subscriptionEndsAt = computeLaunchFreeEndsAt(now);
        } else {
          // 30 days is just a sane default for an admin-stamped active
          // window — the real payment integration will set this off the
          // billing period.
          const ends = new Date(now.getTime());
          ends.setUTCDate(ends.getUTCDate() + 30);
          updateData.subscriptionEndsAt = ends;
        }
      } else {
        // past_due / expired — keep existing window endpoints unless the
        // caller explicitly supplied new ones, so we don't lose the
        // historical record of when the subscription started.
        if (startsAtInput !== undefined) {
          updateData.subscriptionStartsAt = startsAtInput;
        }
        if (endsAtInput !== undefined) {
          updateData.subscriptionEndsAt = endsAtInput;
        }
      }

      const [updated] = await db
        .update(shopsTable)
        .set(updateData)
        .where(eq(shopsTable.id, id))
        .returning();

      res.json(formatShop(updated));
    } catch (err) {
      console.error("adminUpdateShopSubscription error:", err);
      res.status(500).json({ error: "Failed to update subscription" });
    }
  },
);

router.post(
  "/admin/shops/:id/suspend",
  authMiddleware,
  adminMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      if (!Number.isFinite(id)) {
        res.status(400).json({ error: "Invalid shop id" });
        return;
      }
      const shop = await loadShopOr404(id, res);
      if (!shop) return;

      const [updated] = await db
        .update(shopsTable)
        .set({
          status: "suspended",
          updatedAt: new Date(),
        })
        .where(eq(shopsTable.id, id))
        .returning();

      res.json(formatShop(updated));
    } catch (err) {
      console.error("adminSuspendShop error:", err);
      res.status(500).json({ error: "Failed to suspend shop" });
    }
  },
);

export { formatShop, formatShopSummary };
export default router;
