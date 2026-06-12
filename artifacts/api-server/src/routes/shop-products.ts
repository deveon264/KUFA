import { Router, type IRouter, type Response } from "express";
import multer from "multer";
import { db } from "@workspace/db";
import {
  shopsTable,
  shopProductsTable,
  shopProductBoostsTable,
  categoriesTable,
  usersTable,
  reviewsTable,
  type Shop,
  type ShopProduct,
} from "@workspace/db/schema";
import { SHOP_PRODUCT_STATUSES } from "@workspace/db/schema";
import type { ShopProductStatus } from "@workspace/db/schema";
import {
  and,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import {
  authMiddleware,
  optionalAuth,
  type AuthRequest,
} from "../middlewares/auth";
import { ObjectStorageService } from "../lib/objectStorage";
import { sniffImageMimeType } from "../lib/imageType";
import { stripImageMetadata } from "../lib/imageMetadata";
import { getEffectiveShopVisibility } from "../lib/shop-launch-window";
import {
  INVALID_CONDITION,
  conditionErrorMessage,
  validateConditionInput,
} from "../lib/conditions";

/**
 * Shop product CRUD (Phase 3).
 *
 * IMPORTANT — strict separation from marketplace listings:
 *   Shop products live in their own `shop_products` table and are intentionally
 *   excluded from `/api/listings`, search, saved, featured, and recommendations.
 *   This module never reads or writes `listings`. The mobile catalog UI for
 *   shops talks exclusively to these endpoints.
 *
 * All endpoints here are owner-scoped: the caller must own an approved shop,
 * and they may only see/modify products belonging to that shop. Public
 * (non-owner) consumption ships with the rest of the shop pages in Phase 4.
 */

const objectStorageService = new ObjectStorageService();

function buildPublicObjectPath(objectId: string): string {
  return `/api/storage/objects/uploads/${objectId}`;
}

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const router: IRouter = Router();

// ─── Validation helpers ──────────────────────────────────────────────────────

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 5000;
const CITY_MAX = 100;
const PHONE_MAX = 30;
const IMAGES_MAX = 5;
const PRICE_TYPE_MAX = 40;

interface NormalizedProductInput {
  title?: string;
  description?: string;
  price?: number;
  categoryId?: number;
  condition?: string | null;
  city?: string;
  lat?: number | null;
  lng?: number | null;
  images?: string[];
  priceType?: string | null;
  contactPhone?: string;
  status?: ShopProductStatus;
}

function badRequest(res: Response, message: string): null {
  res.status(400).json({ error: message });
  return null;
}

/**
 * Validates and normalises the editable fields shared by POST/PATCH. When
 * `requireAll` is true (POST), missing required fields produce a 400. When
 * false (PATCH), only fields that are present are validated, and the result
 * carries just those keys so the caller can build a partial UPDATE.
 *
 * Returns null when validation failed (and writes the response). Returns the
 * normalised object on success.
 */
function validateProductInput(
  body: Record<string, unknown> | null | undefined,
  res: Response,
  requireAll: boolean,
): NormalizedProductInput | null {
  const input = body ?? {};
  const out: NormalizedProductInput = {};

  // ── title
  if (input.title !== undefined) {
    if (typeof input.title !== "string") return badRequest(res, "title must be a string");
    const trimmed = input.title.trim();
    if (trimmed.length === 0) return badRequest(res, "title is required");
    if (trimmed.length > TITLE_MAX) {
      return badRequest(res, `title must be at most ${TITLE_MAX} characters`);
    }
    out.title = trimmed;
  } else if (requireAll) {
    return badRequest(res, "title is required");
  }

  // ── description
  if (input.description !== undefined) {
    if (typeof input.description !== "string") {
      return badRequest(res, "description must be a string");
    }
    const trimmed = input.description.trim();
    if (trimmed.length === 0) return badRequest(res, "description is required");
    if (trimmed.length > DESCRIPTION_MAX) {
      return badRequest(res, `description must be at most ${DESCRIPTION_MAX} characters`);
    }
    out.description = trimmed;
  } else if (requireAll) {
    return badRequest(res, "description is required");
  }

  // ── price (must be a finite, non-negative number; we accept 0 for "free")
  if (input.price !== undefined) {
    const n = typeof input.price === "string" ? Number(input.price) : input.price;
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0) {
      return badRequest(res, "price must be a non-negative number");
    }
    out.price = n;
  } else if (requireAll) {
    return badRequest(res, "price is required");
  }

  // ── categoryId
  if (input.categoryId !== undefined) {
    const id =
      typeof input.categoryId === "string"
        ? Number(input.categoryId)
        : input.categoryId;
    if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) {
      return badRequest(res, "categoryId must be a positive integer");
    }
    out.categoryId = id;
  } else if (requireAll) {
    return badRequest(res, "categoryId is required");
  }

  // ── condition (optional, nullable). Delegated to the shared helper so
  // listings and shop-products accept/reject the exact same shapes.
  if (input.condition !== undefined) {
    const validated = validateConditionInput(input.condition);
    if (validated === INVALID_CONDITION) {
      return badRequest(res, conditionErrorMessage());
    }
    out.condition = validated ?? null;
  }

  // ── city
  if (input.city !== undefined) {
    if (typeof input.city !== "string") return badRequest(res, "city must be a string");
    const trimmed = input.city.trim();
    if (trimmed.length === 0) return badRequest(res, "city is required");
    if (trimmed.length > CITY_MAX) {
      return badRequest(res, `city must be at most ${CITY_MAX} characters`);
    }
    out.city = trimmed;
  } else if (requireAll) {
    return badRequest(res, "city is required");
  }

  // ── lat/lng (both optional, nullable)
  for (const key of ["lat", "lng"] as const) {
    if (input[key] !== undefined) {
      if (input[key] === null) {
        out[key] = null;
      } else {
        const n =
          typeof input[key] === "string" ? Number(input[key]) : input[key];
        if (typeof n !== "number" || !Number.isFinite(n)) {
          return badRequest(res, `${key} must be a number or null`);
        }
        out[key] = n;
      }
    }
  }

  // ── images (array of non-empty strings, capped at IMAGES_MAX)
  if (input.images !== undefined) {
    if (!Array.isArray(input.images)) {
      return badRequest(res, "images must be an array of strings");
    }
    if (input.images.length > IMAGES_MAX) {
      return badRequest(res, `images may contain at most ${IMAGES_MAX} entries`);
    }
    const cleaned: string[] = [];
    for (const entry of input.images) {
      if (typeof entry !== "string" || entry.trim().length === 0) {
        return badRequest(res, "images entries must be non-empty strings");
      }
      cleaned.push(entry);
    }
    out.images = cleaned;
  } else if (requireAll) {
    out.images = [];
  }

  // ── priceType (optional, nullable)
  if (input.priceType !== undefined) {
    if (input.priceType === null || input.priceType === "") {
      out.priceType = null;
    } else if (typeof input.priceType !== "string") {
      return badRequest(res, "priceType must be a string");
    } else if (input.priceType.length > PRICE_TYPE_MAX) {
      return badRequest(res, `priceType must be at most ${PRICE_TYPE_MAX} characters`);
    } else {
      out.priceType = input.priceType;
    }
  }

  // ── contactPhone
  if (input.contactPhone !== undefined) {
    if (typeof input.contactPhone !== "string") {
      return badRequest(res, "contactPhone must be a string");
    }
    const trimmed = input.contactPhone.trim();
    if (trimmed.length === 0) return badRequest(res, "contactPhone is required");
    if (trimmed.length > PHONE_MAX) {
      return badRequest(res, `contactPhone must be at most ${PHONE_MAX} characters`);
    }
    out.contactPhone = trimmed;
  } else if (requireAll) {
    return badRequest(res, "contactPhone is required");
  }

  // ── status (optional; only the documented enum values)
  if (input.status !== undefined) {
    if (
      typeof input.status !== "string" ||
      !(SHOP_PRODUCT_STATUSES as readonly string[]).includes(input.status)
    ) {
      return badRequest(
        res,
        `status must be one of ${SHOP_PRODUCT_STATUSES.join(", ")}`,
      );
    }
    out.status = input.status as ShopProductStatus;
  }

  return out;
}

// ─── Owner-shop loading ──────────────────────────────────────────────────────

/**
 * Resolves the caller's shop and asserts it's approved. Writes the right HTTP
 * response and returns null on failure so handlers can `if (!shop) return;`.
 *
 * Admins can own multiple shops (Task #256), so the lookup must be explicit
 * and deterministic:
 *   - `shopId` provided → resolve that specific owned, non-deleted shop.
 *     A `shopId` the caller doesn't own resolves to no row → 404 (we never
 *     leak or mutate another owner's shop). An owned-but-unapproved shop → 403.
 *   - `shopId` omitted → fall back to the caller's most recently created shop
 *     (`ORDER BY createdAt DESC`), matching `findShopByOwner` instead of an
 *     unordered `LIMIT 1` that picked an arbitrary shop.
 */
async function loadOwnerApprovedShop(
  ownerId: number,
  res: Response,
  shopId?: number,
): Promise<Shop | null> {
  const conditions = [
    eq(shopsTable.ownerId, ownerId),
    isNull(shopsTable.deletedAt),
  ];
  if (shopId !== undefined) {
    conditions.push(eq(shopsTable.id, shopId));
  }
  const [shop] = await db
    .select()
    .from(shopsTable)
    .where(and(...conditions))
    .orderBy(desc(shopsTable.createdAt))
    .limit(1);
  if (!shop) {
    res.status(404).json({ error: "You have no shop yet" });
    return null;
  }
  if (shop.status !== "approved") {
    res
      .status(403)
      .json({ error: "Shop is not approved — you can't manage products yet" });
    return null;
  }
  return shop;
}

/**
 * Parses an owner-supplied `shopId` (query param). `me`, empty, or omitted
 * resolves to `undefined` (use the deterministic default). A positive integer
 * is returned as-is; anything else writes a 400 and returns `{ ok: false }`.
 */
function parseOwnerShopId(
  raw: unknown,
  res: Response,
): { ok: true; shopId: number | undefined } | { ok: false } {
  if (raw === undefined || raw === "" || raw === "me") {
    return { ok: true, shopId: undefined };
  }
  const n = typeof raw === "string" ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n <= 0) {
    res
      .status(400)
      .json({ error: "shopId must be 'me' or a positive integer" });
    return { ok: false };
  }
  return { ok: true, shopId: n };
}

/**
 * Loads a product by id and asserts (a) the caller owns the parent shop AND
 * (b) the parent shop is currently approved. Used by every by-id endpoint so
 * the policy stays uniform with the list/create/upload paths.
 *
 *   - product missing or owned by someone else → 404 (don't leak existence)
 *   - owner matches but shop status !== approved → 403 (consistent with
 *     loadOwnerApprovedShop, since the owner already knows their own shop)
 */
async function loadOwnerProductWithApprovedShop(
  productId: number,
  ownerId: number,
  res: Response,
): Promise<{ product: ShopProduct; shop: Shop } | null> {
  const [product] = await db
    .select()
    .from(shopProductsTable)
    .where(eq(shopProductsTable.id, productId))
    .limit(1);
  if (!product) {
    res.status(404).json({ error: "Product not found" });
    return null;
  }
  const [shop] = await db
    .select()
    .from(shopsTable)
    .where(and(eq(shopsTable.id, product.shopId), isNull(shopsTable.deletedAt)))
    .limit(1);
  if (!shop || shop.ownerId !== ownerId) {
    res.status(404).json({ error: "Product not found" });
    return null;
  }
  if (shop.status !== "approved") {
    res
      .status(403)
      .json({ error: "Shop is not approved — you can't manage products yet" });
    return null;
  }
  return { product, shop };
}

// ─── Formatter ───────────────────────────────────────────────────────────────

function formatShopProduct(p: ShopProduct) {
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

// ─── Routes ──────────────────────────────────────────────────────────────────

/**
 * GET /api/shop-products
 * Lists the caller's shop products. Owner sees every status; the manage-
 * products screen filters client-side via ?status=. Pagination mirrors
 * /api/listings (page+limit, capped at 50).
 */
router.get("/shop-products", authMiddleware, async (req: AuthRequest, res) => {
  try {
    // Optional `shopId` drives which of the caller's shops we read from.
    // `me` (or omitted) resolves the caller's most recent shop; a numeric id
    // scopes to that specific owned shop so multi-shop owners (admins) see the
    // catalog of the shop they're actually managing. A `shopId` the caller
    // doesn't own resolves to no shop → 404 (handled by the helper).
    const parsed = parseOwnerShopId(req.query.shopId, res);
    if (!parsed.ok) return;
    const shop = await loadOwnerApprovedShop(req.userId!, res, parsed.shopId);
    if (!shop) return;

    // The status filter must be one of the documented enum values. Silently
    // ignoring an unknown value would make typos look like "no products in
    // that bucket" instead of surfacing a contract mismatch — reject up front
    // with a 400 so callers (and our generated zod) see the failure.
    const rawStatus = req.query.status;
    let status: ShopProductStatus | undefined;
    if (rawStatus !== undefined && rawStatus !== "") {
      if (
        typeof rawStatus !== "string" ||
        !(SHOP_PRODUCT_STATUSES as readonly string[]).includes(rawStatus)
      ) {
        res.status(400).json({
          error: `status must be one of: ${SHOP_PRODUCT_STATUSES.join(", ")}`,
        });
        return;
      }
      status = rawStatus as ShopProductStatus;
    }
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

    const pageNum = Math.max(parseInt((req.query.page as string) || "1", 10) || 1, 1);
    const limitNum = Math.min(
      Math.max(parseInt((req.query.limit as string) || "20", 10) || 20, 1),
      50,
    );
    const offset = (pageNum - 1) * limitNum;

    const conditions = [eq(shopProductsTable.shopId, shop.id)];
    if (status) {
      conditions.push(eq(shopProductsTable.status, status));
    }
    if (search.length > 0) {
      conditions.push(ilike(shopProductsTable.title, `%${search}%`));
    }
    const where = conditions.length === 1 ? conditions[0] : and(...conditions);

    const [{ value: total }] = await db
      .select({ value: count() })
      .from(shopProductsTable)
      .where(where);

    const rows = await db
      .select()
      .from(shopProductsTable)
      .where(where)
      .orderBy(desc(shopProductsTable.updatedAt))
      .limit(limitNum)
      .offset(offset);

    res.json({
      products: rows.map(formatShopProduct),
      total: Number(total),
      page: pageNum,
      totalPages: Math.max(1, Math.ceil(Number(total) / limitNum)),
    });
  } catch (err) {
    console.error("getMyShopProducts error:", err);
    res.status(500).json({ error: "Failed to load shop products" });
  }
});

/**
 * POST /api/shop-products
 * Creates a product on the caller's approved shop. `shopId` is derived from
 * the auth token — clients can't poke at someone else's shop.
 */
router.post("/shop-products", authMiddleware, async (req: AuthRequest, res) => {
  try {
    // The owner picks which of their shops to create on via `?shopId=`.
    // The body's `shopId` (if any) is still ignored — selection is driven
    // exclusively by the query param resolved against the caller's shops.
    const parsed = parseOwnerShopId(req.query.shopId, res);
    if (!parsed.ok) return;
    const shop = await loadOwnerApprovedShop(req.userId!, res, parsed.shopId);
    if (!shop) return;

    const input = validateProductInput(
      req.body as Record<string, unknown> | null,
      res,
      true,
    );
    if (!input) return;

    // Verify the category exists. Without this check Drizzle would surface a
    // foreign-key violation as a generic 500.
    const [cat] = await db
      .select({ id: categoriesTable.id })
      .from(categoriesTable)
      .where(eq(categoriesTable.id, input.categoryId!))
      .limit(1);
    if (!cat) {
      res.status(400).json({ error: "Unknown categoryId" });
      return;
    }

    const [row] = await db
      .insert(shopProductsTable)
      .values({
        shopId: shop.id,
        title: input.title!,
        description: input.description!,
        price: input.price!,
        categoryId: input.categoryId!,
        condition: input.condition ?? null,
        city: input.city!,
        lat: input.lat ?? null,
        lng: input.lng ?? null,
        images: input.images ?? [],
        priceType: input.priceType ?? null,
        contactPhone: input.contactPhone!,
        status: input.status ?? "draft",
      })
      .returning();

    res.status(201).json(formatShopProduct(row));
  } catch (err) {
    console.error("createShopProduct error:", err);
    res.status(500).json({ error: "Failed to create shop product" });
  }
});

/**
 * POST /api/shop-products/upload-image
 * Mirrors `/listings/upload-image`. Accepts multipart `image`, returns a
 * host-independent serve URL for use in `images[]`.
 */
router.post(
  "/shop-products/upload-image",
  authMiddleware,
  imageUpload.single("image"),
  async (req: AuthRequest, res) => {
    try {
      // Scope the approval check to the shop the owner is managing via
      // `?shopId=` so a multi-shop owner can't upload against an unapproved
      // sibling shop. The bytes themselves are shop-agnostic.
      const parsed = parseOwnerShopId(req.query.shopId, res);
      if (!parsed.ok) return;
      const shop = await loadOwnerApprovedShop(req.userId!, res, parsed.shopId);
      if (!shop) return;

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

      // Mirrors `/listings/upload-image`: scrub EXIF/GPS metadata before the
      // bytes leave this process so we don't persist home-precision GPS.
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
      console.error("uploadShopProductImage error:", err);
      res.status(500).json({ error: "Failed to upload image" });
    }
  },
);

// GET /api/shop-products/promoted — public, currently boosted products only.
// Must be defined before the `:id` route to avoid Express matching "promoted" as :id.
router.get(
  "/shop-products/promoted",
  optionalAuth,
  async (req: AuthRequest, res) => {
    try {
      const requested = parseInt((req.query.limit as string) || "10", 10);
      const limit = Math.min(
        Math.max(Number.isFinite(requested) && requested > 0 ? requested : 10, 1),
        20,
      );

      const now = new Date();
      // Aggregate boosts per product so a product with overlapping boost
      // rows only appears once. Order by the most recent `startsAt`.
      // Phase 5 — shop must be `approved` AND inside a valid subscription
      // window (launch_free / active with future endsAt). A product on a
      // past_due / expired shop is hidden even if its own boost is live.
      // Task #246 — admin-owned approved shops bypass the subscription
      // gate via the same `ownerId IN (admins)` subquery used by
      // `visibleShopSqlConditions` in shops.ts. Without this branch the
      // platform's own first-party shop would never surface promoted
      // products, even after an admin paid to boost them.
      const adminOwnedShop = sql`${shopsTable.ownerId} IN (SELECT ${usersTable.id} FROM ${usersTable} WHERE ${usersTable.isAdmin} = true)`;
      const inSubscriptionWindow = and(
        inArray(shopsTable.subscriptionStatus, [
          "launch_free" as const,
          "active" as const,
        ]),
        gte(shopsTable.subscriptionEndsAt, now),
      );
      const boostRows = await db
        .select({
          productId: shopProductBoostsTable.shopProductId,
          startedAt:
            sql<Date>`MAX(${shopProductBoostsTable.startsAt})`.as("started_at"),
          endedAt:
            sql<Date>`MAX(${shopProductBoostsTable.endsAt})`.as("ended_at"),
        })
        .from(shopProductBoostsTable)
        .innerJoin(
          shopProductsTable,
          eq(shopProductsTable.id, shopProductBoostsTable.shopProductId),
        )
        .innerJoin(shopsTable, eq(shopsTable.id, shopProductsTable.shopId))
        .where(
          and(
            eq(shopsTable.status, "approved"),
            isNull(shopsTable.deletedAt),
            or(adminOwnedShop, inSubscriptionWindow),
            eq(shopProductsTable.status, "active"),
            lte(shopProductBoostsTable.startsAt, now),
            gte(shopProductBoostsTable.endsAt, now),
          ),
        )
        .groupBy(shopProductBoostsTable.shopProductId)
        .orderBy(desc(sql`MAX(${shopProductBoostsTable.startsAt})`))
        .limit(limit);

      if (boostRows.length === 0) {
        res.json({ products: [] });
        return;
      }

      const ids = boostRows.map((b) => b.productId);
      const products = await db
        .select()
        .from(shopProductsTable)
        .where(inArray(shopProductsTable.id, ids));
      const order = new Map(boostRows.map((b, idx) => [b.productId, idx]));
      products.sort(
        (a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
      );

      // Hydrate parent shops once, keyed by id, so we can embed a shop
      // summary on every promoted card without N+1 round trips.
      const shopIds = [...new Set(products.map((p) => p.shopId))];
      const shops = await db
        .select()
        .from(shopsTable)
        .where(inArray(shopsTable.id, shopIds));
      const shopMap = new Map(shops.map((s) => [s.id, s]));
      const owners = await db
        .select({
          id: usersTable.id,
          name: usersTable.name,
          isVerified: usersTable.isVerified,
          rating: usersTable.rating,
        })
        .from(usersTable)
        .where(inArray(usersTable.id, [...new Set(shops.map((s) => s.ownerId))]));
      const ownerMap = new Map(owners.map((o) => [o.id, o]));
      const reviewCounts = await db
        .select({ sellerId: reviewsTable.sellerId, total: count() })
        .from(reviewsTable)
        .where(inArray(reviewsTable.sellerId, owners.map((o) => o.id)))
        .groupBy(reviewsTable.sellerId);
      const reviewCountMap = new Map(
        reviewCounts.map((r) => [r.sellerId, Number(r.total)]),
      );

      const formatted = products
        .map((p) => {
          const shop = shopMap.get(p.shopId);
          if (!shop) return null;
          const owner = ownerMap.get(shop.ownerId);
          const window_ = boostRows.find((b) => b.productId === p.id)!;
          return {
            id: p.id,
            shopId: p.shopId,
            title: p.title,
            price: p.price,
            priceType: p.priceType,
            city: p.city,
            images: p.images ?? [],
            categoryId: p.categoryId,
            boostStartsAt: new Date(window_.startedAt).toISOString(),
            boostEndsAt: new Date(window_.endedAt).toISOString(),
            shop: {
              id: shop.id,
              name: shop.name,
              slug: shop.slug,
              logoUrl: shop.logoUrl,
              bannerUrl: shop.bannerUrl,
              city: shop.city,
              status: shop.status,
              ownerId: shop.ownerId,
              rating: owner?.rating ?? null,
              reviewCount: reviewCountMap.get(shop.ownerId) ?? 0,
              productCount: 0,
              ownerName: owner?.name ?? null,
              ownerVerified: !!owner?.isVerified,
            },
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      res.json({ products: formatted });
    } catch (err) {
      console.error("getPromotedShopProducts error:", err);
      res.status(500).json({ error: "Failed to load promoted products" });
    }
  },
);

// GET /api/shop-products/:id — public for active products on approved shops;
// owner can also see their own non-active rows. All other cases 404.
router.get(
  "/shop-products/:id",
  optionalAuth,
  async (req: AuthRequest, res) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      if (!Number.isFinite(id)) {
        res.status(404).json({ error: "Product not found" });
        return;
      }

      const [product] = await db
        .select()
        .from(shopProductsTable)
        .where(eq(shopProductsTable.id, id))
        .limit(1);
      if (!product) {
        res.status(404).json({ error: "Product not found" });
        return;
      }
      const [shopRow] = await db
        .select({ shop: shopsTable, ownerIsAdmin: usersTable.isAdmin })
        .from(shopsTable)
        .innerJoin(usersTable, eq(usersTable.id, shopsTable.ownerId))
        .where(eq(shopsTable.id, product.shopId))
        .limit(1);
      if (!shopRow) {
        res.status(404).json({ error: "Product not found" });
        return;
      }
      const shop = shopRow.shop;
      const ownerIsAdmin = !!shopRow.ownerIsAdmin;

      const isOwner =
        typeof req.userId === "number" && shop.ownerId === req.userId;

      if (isOwner) {
        // Mirror the previous owner-side semantics: non-approved shops still
        // 403 so the owner UX matches the rest of the management surface.
        if (shop.status !== "approved") {
          res.status(403).json({
            error: "Shop is not approved — you can't manage products yet",
          });
          return;
        }
      } else {
        // Public viewer rules: only show active products on shops that
        // pass the Phase 5 visibility check (approved + valid subscription
        // window, OR admin-owned per Task #246). Hidden shops 404 — same
        // response shape as a non-existent product so we never leak that
        // the shop exists but is hidden.
        if (
          !getEffectiveShopVisibility(shop, new Date(), ownerIsAdmin).visible ||
          product.status !== "active"
        ) {
          res.status(404).json({ error: "Product not found" });
          return;
        }
      }

      // Hydrate the embedded shop summary with owner-derived rating + review
      // count so the public detail screen can render the parent shop chrome.
      const [owner] = await db
        .select({
          id: usersTable.id,
          name: usersTable.name,
          isVerified: usersTable.isVerified,
          rating: usersTable.rating,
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
        ...formatShopProduct(product),
        shop: {
          id: shop.id,
          name: shop.name,
          slug: shop.slug,
          logoUrl: shop.logoUrl,
          bannerUrl: shop.bannerUrl,
          city: shop.city,
          status: shop.status,
          ownerId: shop.ownerId,
          rating: owner?.rating ?? null,
          reviewCount: Number(reviewCount),
          productCount: Number(productCount),
          ownerName: owner?.name ?? null,
          ownerVerified: !!owner?.isVerified,
        },
      });
    } catch (err) {
      console.error("getShopProductById error:", err);
      res.status(500).json({ error: "Failed to load product" });
    }
  },
);

/**
 * PATCH /api/shop-products/:id
 * Owner-only partial update. `status` may be transitioned freely between
 * draft/active/paused/sold_out — there is no Phase 3 workflow that needs
 * tighter rules.
 */
router.patch("/shop-products/:id", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: "Invalid product id" });
      return;
    }

    const loaded = await loadOwnerProductWithApprovedShop(id, req.userId!, res);
    if (!loaded) return;

    const input = validateProductInput(
      req.body as Record<string, unknown> | null,
      res,
      false,
    );
    if (!input) return;

    if (input.categoryId !== undefined) {
      const [cat] = await db
        .select({ id: categoriesTable.id })
        .from(categoriesTable)
        .where(eq(categoriesTable.id, input.categoryId))
        .limit(1);
      if (!cat) {
        res.status(400).json({ error: "Unknown categoryId" });
        return;
      }
    }

    const updateData: Record<string, unknown> = { updatedAt: new Date() };
    for (const key of Object.keys(input) as (keyof NormalizedProductInput)[]) {
      updateData[key] = input[key];
    }

    const [updated] = await db
      .update(shopProductsTable)
      .set(updateData)
      .where(eq(shopProductsTable.id, id))
      .returning();

    res.json(formatShopProduct(updated));
  } catch (err) {
    console.error("updateShopProduct error:", err);
    res.status(500).json({ error: "Failed to update shop product" });
  }
});

/**
 * DELETE /api/shop-products/:id
 * Hard delete. Shop products are not part of the marketplace's review/saved
 * graph, so there's nothing to soft-delete around.
 */
router.delete("/shop-products/:id", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: "Invalid product id" });
      return;
    }

    const loaded = await loadOwnerProductWithApprovedShop(id, req.userId!, res);
    if (!loaded) return;

    await db.delete(shopProductsTable).where(eq(shopProductsTable.id, id));
    res.json({ message: "Product deleted" });
  } catch (err) {
    console.error("deleteShopProduct error:", err);
    res.status(500).json({ error: "Failed to delete shop product" });
  }
});

export default router;
