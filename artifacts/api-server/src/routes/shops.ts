import { Router, type IRouter, type Response } from "express";
import multer from "multer";
import { db } from "@workspace/db";
import {
  shopsTable,
  shopProductsTable,
  shopBoostsTable,
  shopReviewEventsTable,
  usersTable,
  reviewsTable,
  conversationsTable,
  messagesTable,
  type Shop,
  type ShopProduct,
  type ShopReviewAction,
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
  isNull,
  lte,
  or,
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
import { createNotification } from "./notifications";

const router: IRouter = Router();

const objectStorageService = new ObjectStorageService();

function buildPublicObjectPath(objectId: string): string {
  return `/api/storage/objects/uploads/${objectId}`;
}

// Task #238 tightened the shop image cap from 25 MB to 2 MB. Vendor
// head-shots, logos, and storefront banners are decorative — a 2 MB cap is
// plenty for a high-quality JPEG/PNG and prevents a careless camera-roll
// upload from blowing through the seller's data plan and our Object
// Storage bill. Listing / message image caps live in their own routes and
// are NOT changed here.
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
// Vendor compliance documents (TIN cert, etc.) share the same 2 MB cap —
// these are PDFs / scans, not full-resolution product photography.
const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES },
});

const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_DOCUMENT_BYTES },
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

/**
 * Mirror of {@link uploadShopImageMiddleware} for the doc-upload endpoint.
 * The contract is the same — turn `LIMIT_FILE_SIZE` into a 413 with a
 * helpful, mobile-renderable message — but the field name is `file` (not
 * `image`) and the cap is the much smaller {@link MAX_DOCUMENT_BYTES}
 * because TIN certificates / business registrations are PDF-sized.
 */
function uploadShopDocumentMiddleware(
  req: AuthRequest,
  res: import("express").Response,
  next: import("express").NextFunction,
) {
  documentUpload.single("file")(req, res, (err: unknown) => {
    // OpenAPI declares the multipart field as `file` (see
    // `UploadShopDocumentBody` in lib/api-spec/openapi.yaml). The orval-
    // generated client mirrors that. Tests + mobile MUST stay aligned
    // with the spec — `multer` answers a mismatched field name with
    // "Unexpected field" / 400 from this same callback, which is the
    // first symptom of drift.
    if (err && err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: `Document too large. Maximum size is ${Math.round(
            MAX_DOCUMENT_BYTES / (1024 * 1024),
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
// Task #238 — bounds on the new vendor / compliance string fields. Kept
// modest so a typo doesn't write a megabyte of text into the row.
const VENDOR_NAME_MIN = 1;
const VENDOR_NAME_MAX = 80;
const SHOP_ADDRESS_MIN = 2;
const SHOP_ADDRESS_MAX = 500;
const TIN_NUMBER_MIN = 1;
const TIN_NUMBER_MAX = 64;

// Allow-list of mime types accepted by `POST /shops/upload-document`.
// The bytes are sniffed independently — this set is the post-sniff
// allow-list so the route can reject unknown formats with a clear
// 400 instead of silently storing garbage.
const ALLOWED_DOCUMENT_MIMES: ReadonlySet<string> = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const IMAGE_DOC_MIMES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

/**
 * Sniff the magic bytes of an uploaded compliance document and return
 * the matching mime, or `null` if the bytes do not match the
 * {@link ALLOWED_DOCUMENT_MIMES} allow-list.
 *
 * For images we delegate to `sniffImageMimeType` so the rules stay in
 * lock-step with the existing image upload routes (and the EXIF
 * stripper). For PDF / DOC / DOCX we sniff inline because those are not
 * images; DOCX is detected via the leading `PK\x03\x04` ZIP magic plus
 * a substring match for `word/` inside the central directory headers.
 */
function sniffDocumentMimeType(buf: Buffer): string | null {
  if (!buf || buf.length < 4) return null;

  // PDF: "%PDF-" anywhere in the first 1KB (the spec allows up to 1024
  // bytes of garbage before the header per section 7.5.2). Most real
  // PDFs put it at offset 0; tolerate the rare exporter that prefixes
  // with a BOM or whitespace.
  const head = buf.slice(0, Math.min(buf.length, 1024));
  if (head.includes(Buffer.from("%PDF-", "ascii"))) {
    return "application/pdf";
  }

  // DOC (legacy CFB / OLE2): D0 CF 11 E0 A1 B1 1A E1.
  if (
    buf.length >= 8 &&
    buf[0] === 0xd0 &&
    buf[1] === 0xcf &&
    buf[2] === 0x11 &&
    buf[3] === 0xe0 &&
    buf[4] === 0xa1 &&
    buf[5] === 0xb1 &&
    buf[6] === 0x1a &&
    buf[7] === 0xe1
  ) {
    return "application/msword";
  }

  // DOCX: ZIP container ("PK\x03\x04") whose central directory mentions
  // a `word/` entry. Reading the entire central directory is overkill;
  // a substring search across the buffer is good enough for our
  // 2-MB-capped uploads.
  if (
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    buf[2] === 0x03 &&
    buf[3] === 0x04
  ) {
    if (buf.includes(Buffer.from("word/", "ascii"))) {
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    }
    return null;
  }

  // Fall back to the image sniffer for the JPEG / PNG / WebP cases.
  const imageMime = sniffImageMimeType(buf);
  if (imageMime && ALLOWED_DOCUMENT_MIMES.has(imageMime)) {
    return imageMime;
  }
  return null;
}

function formatShop(
  shop: Shop,
  ownerIsAdmin: boolean,
  ownerName?: string | null,
) {
  return {
    id: shop.id,
    ownerId: shop.ownerId,
    name: shop.name,
    slug: shop.slug,
    // Only the admin shops list passes `ownerName` so the review row
    // can show the applicant's display name without a second request.
    // Public endpoints omit it (PII not needed there); the field is
    // optional + nullable on the OpenAPI Shop schema.
    ownerName: ownerName ?? null,
    bio: shop.bio,
    logoUrl: shop.logoUrl,
    bannerUrl: shop.bannerUrl,
    city: shop.city,
    // Task #238 — vendor / compliance fields. All optional on the wire so
    // legacy rows (which were created before these columns existed) still
    // round-trip cleanly through the OpenAPI Shop schema.
    vendorFirstName: shop.vendorFirstName,
    vendorLastName: shop.vendorLastName,
    vendorImageUrl: shop.vendorImageUrl,
    shopAddress: shop.shopAddress,
    tinNumber: shop.tinNumber,
    tinExpiresAt: shop.tinExpiresAt ? shop.tinExpiresAt.toISOString() : null,
    tinCertUrl: shop.tinCertUrl,
    tinCertMime: shop.tinCertMime,
    termsAcceptedAt: shop.termsAcceptedAt
      ? shop.termsAcceptedAt.toISOString()
      : null,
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
    // Task #5 — the most recent admin moderation warning, surfaced on the
    // owner's shop status screen. Null when the shop has never been warned.
    lastWarningMessage: shop.lastWarningMessage,
    lastWarningAt: shop.lastWarningAt ? shop.lastWarningAt.toISOString() : null,
    // Task #246 — surfaces the admin-bypass flag on the wire so the mobile
    // dashboard can swap "No active subscription" for "Always visible"
    // without making a second round-trip to look up the owner.
    ownerIsAdmin,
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
function validateShopFields(
  input: {
    name?: unknown;
    bio?: unknown;
    city?: unknown;
    logoUrl?: unknown;
    bannerUrl?: unknown;
    vendorFirstName?: unknown;
    vendorLastName?: unknown;
    vendorImageUrl?: unknown;
    shopAddress?: unknown;
    tinNumber?: unknown;
    tinExpiresAt?: unknown;
    tinCertUrl?: unknown;
    tinCertMime?: unknown;
    agreedToTerms?: unknown;
  },
  options: { now?: Date } = {},
): string | null {
  const now = options.now ?? new Date();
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

  // Vendor identity (Task #238). Names are bounded so a typo doesn't write
  // a megabyte into the row but otherwise unconstrained — this is a Namibian
  // marketplace and we do not want to outlaw long, hyphenated, or
  // non-Latin names.
  if (input.vendorFirstName !== undefined && input.vendorFirstName !== null) {
    if (typeof input.vendorFirstName !== "string") {
      return "vendorFirstName must be a string";
    }
    const trimmed = input.vendorFirstName.trim();
    if (trimmed.length < VENDOR_NAME_MIN) {
      return `vendorFirstName must be at least ${VENDOR_NAME_MIN} characters`;
    }
    if (trimmed.length > VENDOR_NAME_MAX) {
      return `vendorFirstName must be at most ${VENDOR_NAME_MAX} characters`;
    }
  }
  if (input.vendorLastName !== undefined && input.vendorLastName !== null) {
    if (typeof input.vendorLastName !== "string") {
      return "vendorLastName must be a string";
    }
    const trimmed = input.vendorLastName.trim();
    if (trimmed.length < VENDOR_NAME_MIN) {
      return `vendorLastName must be at least ${VENDOR_NAME_MIN} characters`;
    }
    if (trimmed.length > VENDOR_NAME_MAX) {
      return `vendorLastName must be at most ${VENDOR_NAME_MAX} characters`;
    }
  }
  if (input.vendorImageUrl !== undefined && input.vendorImageUrl !== null) {
    if (typeof input.vendorImageUrl !== "string") {
      return "vendorImageUrl must be a string";
    }
  }
  if (input.shopAddress !== undefined && input.shopAddress !== null) {
    if (typeof input.shopAddress !== "string") {
      return "shopAddress must be a string";
    }
    const trimmed = input.shopAddress.trim();
    if (trimmed.length < SHOP_ADDRESS_MIN) {
      return `shopAddress must be at least ${SHOP_ADDRESS_MIN} characters`;
    }
    if (trimmed.length > SHOP_ADDRESS_MAX) {
      return `shopAddress must be at most ${SHOP_ADDRESS_MAX} characters`;
    }
  }
  if (input.tinNumber !== undefined && input.tinNumber !== null) {
    if (typeof input.tinNumber !== "string") {
      return "tinNumber must be a string";
    }
    const trimmed = input.tinNumber.trim();
    if (trimmed.length < TIN_NUMBER_MIN) {
      return `tinNumber must be at least ${TIN_NUMBER_MIN} characters`;
    }
    if (trimmed.length > TIN_NUMBER_MAX) {
      return `tinNumber must be at most ${TIN_NUMBER_MAX} characters`;
    }
  }
  if (input.tinExpiresAt !== undefined && input.tinExpiresAt !== null) {
    if (typeof input.tinExpiresAt !== "string") {
      return "tinExpiresAt must be an ISO date string";
    }
    const parsed = new Date(input.tinExpiresAt);
    if (Number.isNaN(parsed.getTime())) {
      return "tinExpiresAt must be a valid ISO date string";
    }
    if (parsed.getTime() <= now.getTime()) {
      return "tinExpiresAt must be a future date";
    }
  }
  if (input.tinCertUrl !== undefined && input.tinCertUrl !== null) {
    if (typeof input.tinCertUrl !== "string") {
      return "tinCertUrl must be a string";
    }
  }
  if (input.tinCertMime !== undefined && input.tinCertMime !== null) {
    if (typeof input.tinCertMime !== "string") {
      return "tinCertMime must be a string";
    }
  }
  if (input.agreedToTerms !== undefined && input.agreedToTerms !== null) {
    if (typeof input.agreedToTerms !== "boolean") {
      return "agreedToTerms must be a boolean";
    }
  }
  return null;
}

/**
 * Task #246 — every owner-side / admin shop loader returns the shop AND
 * the owner's admin flag in a single round-trip, so the route handlers
 * can pass `ownerIsAdmin` straight into `getEffectiveShopVisibility` /
 * `formatShop` without a second SELECT. Co-locating the join here keeps
 * the "did you remember to load isAdmin?" check in one place — leaving
 * it out at a call site would surface a TypeScript error on the
 * destructure rather than a silent visibility regression.
 */
type ShopWithOwnerAdmin = { shop: Shop; ownerIsAdmin: boolean };

async function findShopByOwner(
  ownerId: number,
  shopId?: number,
): Promise<ShopWithOwnerAdmin | null> {
  // Order by createdAt DESC so admins (who can own multiple shops — Task
  // #256) get their MOST RECENT shop back from /shops/me deterministically.
  // For non-admins this is a no-op (one row at most) but keeping the order
  // unconditional means a future "promote user → admin → migrate existing
  // shops" path can't introduce a non-deterministic pick later.
  //
  // Task #264 — Manage flow now passes an explicit `shopId` so an admin
  // who taps "Manage shop" on storefront A doesn't get routed into the
  // dashboard of storefront B (the most recently created one). When
  // `shopId` is provided we restrict the lookup to that owned row; if
  // it does not belong to the caller, we return null (don't fall back
  // to the latest shop — that would re-introduce the original bug).
  const conditions = [
    eq(shopsTable.ownerId, ownerId),
    // Task #5 — never resurrect a soft-deleted shop through the owner's
    // own /shops/me lookups.
    isNull(shopsTable.deletedAt),
  ];
  if (shopId !== undefined) {
    conditions.push(eq(shopsTable.id, shopId));
  }
  const [row] = await db
    .select({ shop: shopsTable, ownerIsAdmin: usersTable.isAdmin })
    .from(shopsTable)
    .innerJoin(usersTable, eq(usersTable.id, shopsTable.ownerId))
    .where(and(...conditions))
    .orderBy(desc(shopsTable.createdAt))
    .limit(1);
  return row ? { shop: row.shop, ownerIsAdmin: !!row.ownerIsAdmin } : null;
}

/**
 * Parses an optional `shopId` query parameter for the owner-facing
 * /shops/me endpoints. Returns the parsed integer, `undefined` when the
 * caller did not supply one, or a sentinel `"invalid"` when the value
 * is present but not a positive integer — handlers translate that into
 * a 400. Centralised so GET and PATCH agree on the contract.
 */
function parseShopIdQuery(raw: unknown): number | undefined | "invalid" {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "string" && typeof raw !== "number") return "invalid";
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isInteger(n) || n <= 0) return "invalid";
  return n;
}

async function loadShopOr404(
  id: number,
  res: Response,
): Promise<ShopWithOwnerAdmin | null> {
  const [row] = await db
    .select({ shop: shopsTable, ownerIsAdmin: usersTable.isAdmin })
    .from(shopsTable)
    .innerJoin(usersTable, eq(usersTable.id, shopsTable.ownerId))
    .where(and(eq(shopsTable.id, id), isNull(shopsTable.deletedAt)))
    .limit(1);
  if (!row) {
    res.status(404).json({ error: "Shop not found" });
    return null;
  }
  return { shop: row.shop, ownerIsAdmin: !!row.ownerIsAdmin };
}

// ─── Owner-facing endpoints ──────────────────────────────────────────────────

/**
 * Task #265 — Profile-tab "Switch to Shop" picker. Admins (Task #256)
 * can own multiple storefronts; without an owned-list endpoint the
 * mobile client has no way to render a chooser before the Manage flow
 * (which expects a pinned `shopId` — Task #264) starts. Always returns
 * an array, newest first, so the client can branch on `length` (1 →
 * skip the picker entirely, ≥2 → render the chooser). The owner's
 * `isAdmin` flag is loaded once and stamped on every row so the
 * mobile client can reuse the existing visibility / "Always visible"
 * badge logic without a second round-trip.
 */
router.get("/shops/me/all", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select({ shop: shopsTable, ownerIsAdmin: usersTable.isAdmin })
      .from(shopsTable)
      .innerJoin(usersTable, eq(usersTable.id, shopsTable.ownerId))
      .where(
        and(
          eq(shopsTable.ownerId, req.userId!),
          isNull(shopsTable.deletedAt),
        ),
      )
      .orderBy(desc(shopsTable.createdAt));
    res.json({
      shops: rows.map((row) => formatShop(row.shop, !!row.ownerIsAdmin)),
    });
  } catch (err) {
    console.error("getMyOwnedShops error:", err);
    res.status(500).json({ error: "Failed to load shops" });
  }
});

router.get("/shops/me", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const parsed = parseShopIdQuery(req.query.shopId);
    if (parsed === "invalid") {
      res.status(400).json({ error: "shopId must be a positive integer" });
      return;
    }
    const found = await findShopByOwner(req.userId!, parsed);
    res.json({
      shop: found ? formatShop(found.shop, found.ownerIsAdmin) : null,
    });
  } catch (err) {
    console.error("getMyShop error:", err);
    res.status(500).json({ error: "Failed to load shop" });
  }
});

router.post("/shops/apply", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const now = new Date();
    const validationError = validateShopFields(req.body ?? {}, { now });
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }
    if (!req.body?.name) {
      res.status(400).json({ error: "name is required" });
      return;
    }

    // Task #238 — required vendor / compliance fields. We enforce these on
    // top of the bounds validator so existing call-sites that only sent
    // `{ name }` get a clear "you must include vendor identity" error
    // instead of silently writing NULLs.
    const requiredVendorFields: Array<{
      field:
        | "vendorFirstName"
        | "vendorLastName"
        | "shopAddress"
        | "tinNumber"
        | "tinExpiresAt"
        | "tinCertUrl";
      label: string;
    }> = [
      { field: "vendorFirstName", label: "vendorFirstName" },
      { field: "vendorLastName", label: "vendorLastName" },
      { field: "shopAddress", label: "shopAddress" },
      { field: "tinNumber", label: "tinNumber" },
      { field: "tinExpiresAt", label: "tinExpiresAt" },
      { field: "tinCertUrl", label: "tinCertUrl" },
    ];
    for (const { field, label } of requiredVendorFields) {
      const value = req.body?.[field];
      if (
        value === undefined ||
        value === null ||
        (typeof value === "string" && value.trim() === "")
      ) {
        res.status(400).json({ error: `${label} is required` });
        return;
      }
    }
    if (req.body?.agreedToTerms !== true) {
      res
        .status(400)
        .json({ error: "agreedToTerms must be true to submit an application" });
      return;
    }

    // Look up the owner's admin flag once so we can both (a) decide whether
    // to enforce the one-shop-per-user cap and (b) stamp `ownerIsAdmin` on
    // the response without a second round-trip after the insert.
    const [ownerRow] = await db
      .select({ isAdmin: usersTable.isAdmin })
      .from(usersTable)
      .where(eq(usersTable.id, req.userId!))
      .limit(1);
    const ownerIsAdmin = !!ownerRow?.isAdmin;

    // Task #256 — admins are allowed to own multiple shops (they moderate
    // the marketplace and may run several brands themselves), so the
    // one-shop-per-user cap is bypassed for them. Non-admins still get the
    // friendly 409 instead of an opaque unique-violation, in case ownerId
    // is later made unique at the DB level for non-admin owners.
    if (!ownerIsAdmin) {
      const existing = await findShopByOwner(req.userId!);
      if (existing) {
        res.status(409).json({ error: "You already have a shop application" });
        return;
      }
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
    const vendorFirstName = (req.body.vendorFirstName as string).trim();
    const vendorLastName = (req.body.vendorLastName as string).trim();
    const vendorImageUrl =
      typeof req.body.vendorImageUrl === "string"
        ? req.body.vendorImageUrl || null
        : null;
    const shopAddress = (req.body.shopAddress as string).trim();
    const tinNumber = (req.body.tinNumber as string).trim();
    const tinExpiresAt = new Date(req.body.tinExpiresAt as string);
    const tinCertUrl = (req.body.tinCertUrl as string).trim();
    const tinCertMime =
      typeof req.body.tinCertMime === "string"
        ? req.body.tinCertMime || null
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
        vendorFirstName,
        vendorLastName,
        vendorImageUrl,
        shopAddress,
        tinNumber,
        tinExpiresAt,
        tinCertUrl,
        tinCertMime,
        termsAcceptedAt: now,
        status: "pending",
        subscriptionStatus: "none",
      })
      .returning();

    res.status(201).json(formatShop(shop, ownerIsAdmin));
  } catch (err) {
    console.error("applyForShop error:", err);
    res.status(500).json({ error: "Failed to submit shop application" });
  }
});

/**
 * GET /api/shops/me/insights — Task #257
 *
 * Lightweight analytics for the calling owner's MOST RECENT shop. Returns
 * inventory counts, conversation volume across the shop's products, and a
 * top-5 product list ranked by inbound message count. The mobile dashboard
 * hangs the "Insights" tile off this endpoint; everything is computed on
 * demand from existing tables (no new analytics store) so the response
 * always reflects live data.
 */
router.get(
  "/shops/me/insights",
  authMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const found = await findShopByOwner(req.userId!);
      if (!found) {
        res.status(404).json({ error: "You have no shop yet" });
        return;
      }
      const shopId = found.shop.id;

      // Per-status product counts. We issue 5 small grouped counts in
      // parallel rather than a single GROUP BY because the route only ever
      // returns 5 buckets and parallel SELECTs let Postgres reuse the
      // (shop_id, status) index without composing a window query.
      const [{ count: total } = { count: 0 }] = await db
        .select({ count: count() })
        .from(shopProductsTable)
        .where(eq(shopProductsTable.shopId, shopId));
      const [{ count: active } = { count: 0 }] = await db
        .select({ count: count() })
        .from(shopProductsTable)
        .where(
          and(
            eq(shopProductsTable.shopId, shopId),
            eq(shopProductsTable.status, "active"),
          ),
        );
      const [{ count: draft } = { count: 0 }] = await db
        .select({ count: count() })
        .from(shopProductsTable)
        .where(
          and(
            eq(shopProductsTable.shopId, shopId),
            eq(shopProductsTable.status, "draft"),
          ),
        );
      const [{ count: paused } = { count: 0 }] = await db
        .select({ count: count() })
        .from(shopProductsTable)
        .where(
          and(
            eq(shopProductsTable.shopId, shopId),
            eq(shopProductsTable.status, "paused"),
          ),
        );
      const [{ count: soldOut } = { count: 0 }] = await db
        .select({ count: count() })
        .from(shopProductsTable)
        .where(
          and(
            eq(shopProductsTable.shopId, shopId),
            eq(shopProductsTable.status, "sold_out"),
          ),
        );

      // Conversations against this shop's products. We join messages →
      // conversations → shop_products and filter to messages from the
      // OTHER party (i.e. NOT the shop owner) so the "messages received"
      // count reflects buyer-initiated traffic rather than the seller's
      // own outbound replies.
      const ownerId = found.shop.ownerId;
      const convoRows = await db
        .select({
          conversationId: conversationsTable.id,
          buyerId: conversationsTable.buyerId,
        })
        .from(conversationsTable)
        .innerJoin(
          shopProductsTable,
          eq(shopProductsTable.id, conversationsTable.shopProductId),
        )
        .where(eq(shopProductsTable.shopId, shopId));

      const totalConversations = convoRows.length;
      const uniqueBuyers = new Set(convoRows.map((r) => r.buyerId)).size;

      const conversationIds = convoRows.map((r) => r.conversationId);
      let totalMessagesReceived = 0;
      let topProducts: Array<{
        id: number;
        title: string;
        messageCount: number;
      }> = [];
      if (conversationIds.length > 0) {
        const [{ count: msgCount } = { count: 0 }] = await db
          .select({ count: count() })
          .from(messagesTable)
          .where(
            and(
              inArray(messagesTable.conversationId, conversationIds),
              sql`${messagesTable.senderId} <> ${ownerId}`,
            ),
          );
        totalMessagesReceived = Number(msgCount) || 0;

        // Group inbound messages by product, then take the top 5. We do
        // the join + group in a single query so this stays a single
        // round-trip even for shops with hundreds of products.
        const grouped = await db
          .select({
            productId: shopProductsTable.id,
            title: shopProductsTable.title,
            messageCount: count(messagesTable.id),
          })
          .from(messagesTable)
          .innerJoin(
            conversationsTable,
            eq(conversationsTable.id, messagesTable.conversationId),
          )
          .innerJoin(
            shopProductsTable,
            eq(shopProductsTable.id, conversationsTable.shopProductId),
          )
          .where(
            and(
              eq(shopProductsTable.shopId, shopId),
              sql`${messagesTable.senderId} <> ${ownerId}`,
            ),
          )
          .groupBy(shopProductsTable.id, shopProductsTable.title)
          .orderBy(desc(count(messagesTable.id)))
          .limit(5);

        topProducts = grouped.map((g) => ({
          id: g.productId,
          title: g.title,
          messageCount: Number(g.messageCount) || 0,
        }));
      }

      res.json({
        shopId,
        productCounts: {
          total: Number(total) || 0,
          active: Number(active) || 0,
          draft: Number(draft) || 0,
          paused: Number(paused) || 0,
          soldOut: Number(soldOut) || 0,
        },
        conversations: {
          total: totalConversations,
          uniqueBuyers,
          totalMessagesReceived,
        },
        topProducts,
      });
    } catch (err) {
      console.error("getMyShopInsights error:", err);
      res.status(500).json({ error: "Failed to load shop insights" });
    }
  },
);

router.patch("/shops/me", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const now = new Date();
    const parsedShopId = parseShopIdQuery(req.query.shopId);
    if (parsedShopId === "invalid") {
      res.status(400).json({ error: "shopId must be a positive integer" });
      return;
    }
    const validationError = validateShopFields(req.body ?? {}, { now });
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }

    const existing = await findShopByOwner(req.userId!, parsedShopId);
    if (!existing) {
      res.status(404).json({ error: "You have no shop yet" });
      return;
    }
    if (existing.shop.status === "approved") {
      // Approved shops can self-edit a curated subset: bio, branding
      // (logo + banner), and the vendor identity block (first/last name +
      // headshot + shop address). Name + city + slug + TIN compliance
      // fields stay locked because they affect either marketplace
      // routing (slug/city) or compliance (TIN) — those have to go
      // through admin re-review. `updatedAt` is permitted because the
      // server stamps it on every PATCH. Task #257.
      const allowed = new Set([
        "bio",
        "logoUrl",
        "bannerUrl",
        "vendorFirstName",
        "vendorLastName",
        "vendorImageUrl",
        "shopAddress",
        "updatedAt",
      ]);
      const submittedKeys = Object.keys(req.body ?? {});
      const disallowed = submittedKeys.filter((k) => !allowed.has(k));
      if (disallowed.length > 0) {
        res
          .status(403)
          .json({ error: "Shop is not in an editable state" });
        return;
      }
    } else if (
      existing.shop.status !== "pending" &&
      existing.shop.status !== "rejected"
    ) {
      // Suspended shops are fully locked, including the bio path.
      res
        .status(403)
        .json({ error: "Shop is not in an editable state" });
      return;
    }

    const updateData: Record<string, unknown> = { updatedAt: now };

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

    // Task #238 — vendor / compliance fields. PATCH semantics: send `null` to
    // clear, omit to leave untouched, send a string to overwrite. Strings
    // are trimmed and empty strings are normalised to `null` so the wire
    // format stays uniform with the existing logo/banner handling.
    if (req.body.vendorFirstName !== undefined) {
      updateData.vendorFirstName =
        typeof req.body.vendorFirstName === "string"
          ? req.body.vendorFirstName.trim() || null
          : null;
    }
    if (req.body.vendorLastName !== undefined) {
      updateData.vendorLastName =
        typeof req.body.vendorLastName === "string"
          ? req.body.vendorLastName.trim() || null
          : null;
    }
    if (req.body.vendorImageUrl !== undefined) {
      updateData.vendorImageUrl =
        typeof req.body.vendorImageUrl === "string"
          ? req.body.vendorImageUrl || null
          : null;
    }
    if (req.body.shopAddress !== undefined) {
      updateData.shopAddress =
        typeof req.body.shopAddress === "string"
          ? req.body.shopAddress.trim() || null
          : null;
    }
    if (req.body.tinNumber !== undefined) {
      updateData.tinNumber =
        typeof req.body.tinNumber === "string"
          ? req.body.tinNumber.trim() || null
          : null;
    }
    if (req.body.tinExpiresAt !== undefined) {
      updateData.tinExpiresAt =
        typeof req.body.tinExpiresAt === "string" && req.body.tinExpiresAt
          ? new Date(req.body.tinExpiresAt)
          : null;
    }
    if (req.body.tinCertUrl !== undefined) {
      updateData.tinCertUrl =
        typeof req.body.tinCertUrl === "string"
          ? req.body.tinCertUrl || null
          : null;
    }
    if (req.body.tinCertMime !== undefined) {
      updateData.tinCertMime =
        typeof req.body.tinCertMime === "string"
          ? req.body.tinCertMime || null
          : null;
    }
    // Re-stamp `termsAcceptedAt` whenever the caller explicitly re-confirms
    // the T&C (resubmits send `agreedToTerms: true` from the Review step).
    // Sending `false` is a no-op — we never silently revoke an existing
    // acceptance from a PATCH.
    if (req.body.agreedToTerms === true) {
      updateData.termsAcceptedAt = now;
    }

    // Resubmission loop: editing a rejected shop flips it back to pending so
    // an admin sees it in the queue again. We also clear the previous
    // rejection reason so the user does not keep seeing the old admin note
    // after they've addressed it.
    if (existing.shop.status === "rejected") {
      updateData.status = "pending";
      updateData.rejectionReason = null;
    }

    const [shop] = await db
      .update(shopsTable)
      .set(updateData)
      .where(eq(shopsTable.id, existing.shop.id))
      .returning();

    res.json(formatShop(shop, existing.ownerIsAdmin));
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

/**
 * POST /api/shops/upload-document — Task #238
 *
 * Auth-only multipart upload for vendor compliance documents (currently the
 * TIN certificate). Accepts PDF / DOC / DOCX / JPEG / PNG / WebP. The bytes
 * are sniffed for magic-byte authenticity (the client-supplied content-type
 * is advisory) and rejected with `400` when they do not match the
 * allow-list. Image uploads are EXIF-scrubbed before storage so phone GPS
 * data never ships to Object Storage. Cap is enforced at 2 MB by
 * {@link uploadShopDocumentMiddleware}; over-cap requests come back as
 * `413`.
 *
 * Deliberately does NOT require an existing shop, mirroring
 * `/shops/upload-image`: the apply form posts the document before the shop
 * row exists, then includes `tinCertUrl` + `tinCertMime` on `POST
 * /shops/apply`.
 */
router.post(
  "/shops/upload-document",
  authMiddleware,
  uploadShopDocumentMiddleware,
  async (req: AuthRequest, res) => {
    try {
      if (!req.file?.buffer) {
        res.status(400).json({ error: "Document file is required" });
        return;
      }

      const sniffedMime = sniffDocumentMimeType(req.file.buffer);
      if (!sniffedMime) {
        res.status(400).json({
          error:
            "Unsupported document type. Allowed: PDF, DOC, DOCX, JPEG, PNG, WebP.",
        });
        return;
      }

      const fileName =
        (req.body?.fileName as string | undefined) ||
        req.file.originalname ||
        "document";

      // EXIF-scrub image-typed certificates before they leave the process,
      // mirroring the image-upload route. PDF / DOC / DOCX bytes are
      // stored as-is.
      const buffer = IMAGE_DOC_MIMES.has(sniffedMime)
        ? stripImageMetadata(req.file.buffer, sniffedMime as "image/jpeg")
        : req.file.buffer;

      const { objectId } = await objectStorageService.uploadBuffer({
        buffer,
        contentType: sniffedMime,
      });

      res.json({
        url: buildPublicObjectPath(objectId),
        mime: sniffedMime,
        fileName,
      });
    } catch (err) {
      console.error("uploadShopDocument error:", err);
      res.status(500).json({ error: "Failed to upload document" });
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
  // Task #246 — admin-owned approved shops are always visible regardless of
  // subscription state, so the SQL filter ORs an `ownerId IN (admins)`
  // subquery alongside the standard subscription-window predicate. The
  // subquery is small (admins are a tiny slice of `users`) and lets us
  // avoid restructuring every caller into a JOIN.
  const adminOwned = sql`${shopsTable.ownerId} IN (SELECT ${usersTable.id} FROM ${usersTable} WHERE ${usersTable.isAdmin} = true)`;
  const inSubscriptionWindow = and(
    inArray(shopsTable.subscriptionStatus, [
      "launch_free" as const,
      "active" as const,
    ]),
    gte(shopsTable.subscriptionEndsAt, now),
  );
  return [
    eq(shopsTable.status, "approved" as const),
    or(adminOwned, inSubscriptionWindow),
    // Task #5 — soft-deleted shops drop off every public surface.
    isNull(shopsTable.deletedAt),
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
  shopAddress: string | null;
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
    shopAddress: shop.shopAddress,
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
    const [row] = await db
      .select({ shop: shopsTable, ownerIsAdmin: usersTable.isAdmin })
      .from(shopsTable)
      .innerJoin(usersTable, eq(usersTable.id, shopsTable.ownerId))
      .where(eq(shopsTable.id, id))
      .limit(1);
    if (
      !row ||
      !getEffectiveShopVisibility(row.shop, new Date(), !!row.ownerIsAdmin)
        .visible
    ) {
      // Don't leak existence of pending / rejected / suspended shops, or
      // approved shops whose subscription window has lapsed (Task #246:
      // admin-owned approved shops always pass the visibility check).
      res.status(404).json({ error: "Shop not found" });
      return;
    }
    const shop = row.shop;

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
      shopAddress: shop.shopAddress,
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
      const [row] = await db
        .select({ shop: shopsTable, ownerIsAdmin: usersTable.isAdmin })
        .from(shopsTable)
        .innerJoin(usersTable, eq(usersTable.id, shopsTable.ownerId))
        .where(eq(shopsTable.id, id))
        .limit(1);
      if (
        !row ||
        !getEffectiveShopVisibility(row.shop, new Date(), !!row.ownerIsAdmin)
          .visible
      ) {
        res.status(404).json({ error: "Shop not found" });
        return;
      }
      const shop = row.shop;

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

      // Task #5 — soft-deleted shops are gone from the admin console too
      // (recovery is DB-only), so every count/select branch filters them out.
      const totalRow = statusFilter
        ? await db
            .select({ value: count() })
            .from(shopsTable)
            .where(
              and(
                eq(shopsTable.status, statusFilter),
                isNull(shopsTable.deletedAt),
              ),
            )
        : await db
            .select({ value: count() })
            .from(shopsTable)
            .where(isNull(shopsTable.deletedAt));
      const total = totalRow[0].value;

      // Task #246 — carry `ownerIsAdmin` so admin-owned rows still render
      // the right subscription badges. Task #239 — also surface the owner's
      // display name so the admin review row can show "<applicant> — <city>"
      // without a follow-up request. Use leftJoin defensively: a hard-deleted
      // owner shouldn't make the whole list disappear (ownerIsAdmin then
      // collapses to false, which is the safe default).
      const baseSelect = db
        .select({
          shop: shopsTable,
          ownerIsAdmin: usersTable.isAdmin,
          ownerName: usersTable.name,
        })
        .from(shopsTable)
        .leftJoin(usersTable, eq(usersTable.id, shopsTable.ownerId));

      const joined = statusFilter
        ? await baseSelect
            .where(
              and(
                eq(shopsTable.status, statusFilter),
                isNull(shopsTable.deletedAt),
              ),
            )
            .orderBy(desc(shopsTable.createdAt))
            .limit(limitNum)
            .offset(offset)
        : await baseSelect
            .where(isNull(shopsTable.deletedAt))
            .orderBy(desc(shopsTable.createdAt))
            .limit(limitNum)
            .offset(offset);

      res.json({
        shops: joined.map(({ shop, ownerIsAdmin, ownerName }) =>
          formatShop(shop, !!ownerIsAdmin, ownerName),
        ),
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

router.get(
  "/admin/shops/:id",
  authMiddleware,
  adminMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      if (!Number.isFinite(id)) {
        res.status(400).json({ error: "Invalid shop id" });
        return;
      }
      const wrapper = await loadShopOr404(id, res);
      if (!wrapper) return;
      const { shop } = wrapper;

      // Pull the owner's PII slice the admin reviewer needs (Task #239):
      // display name + email so they can contact the applicant, profile
      // photo so the reviewer can sanity-check identity, and createdAt
      // so they can see how new the account is. Anything else stays out
      // of the response — admins don't need the password hash, the full
      // address, etc., and the smaller payload keeps the wire format
      // tight.
      const [owner] = await db
        .select({
          id: usersTable.id,
          name: usersTable.name,
          email: usersTable.email,
          profilePhoto: usersTable.profilePhoto,
          createdAt: usersTable.createdAt,
          isAdmin: usersTable.isAdmin,
        })
        .from(usersTable)
        .where(eq(usersTable.id, shop.ownerId))
        .limit(1);

      if (!owner) {
        // Defensive: shop rows have a FK to users so this should be
        // impossible, but if the owner row is missing for any reason
        // (e.g. a hard-delete that bypassed cascades) we'd rather 404
        // than return half a payload that breaks the client.
        res.status(404).json({ error: "Shop owner not found" });
        return;
      }

      // Task #248 — pull the moderation audit trail (newest first) so the
      // admin detail screen can show "who approved/rejected this shop and
      // when". Left-join the actor so we still surface an entry even if
      // the admin's user row was later deleted (FK is `set null`).
      const events = await db
        .select({
          id: shopReviewEventsTable.id,
          action: shopReviewEventsTable.action,
          reason: shopReviewEventsTable.reason,
          createdAt: shopReviewEventsTable.createdAt,
          actorId: shopReviewEventsTable.actorUserId,
          actorName: usersTable.name,
        })
        .from(shopReviewEventsTable)
        .leftJoin(
          usersTable,
          eq(usersTable.id, shopReviewEventsTable.actorUserId),
        )
        .where(eq(shopReviewEventsTable.shopId, id))
        .orderBy(desc(shopReviewEventsTable.createdAt));

      res.json({
        // Task #246: stamp ownerIsAdmin so admin-side badges stay
        // consistent with the list view. Task #239: also pass the
        // owner display name so the detail row shows "<applicant>".
        shop: formatShop(shop, !!owner.isAdmin, owner.name),
        owner: {
          id: owner.id,
          name: owner.name,
          email: owner.email,
          profilePhoto: owner.profilePhoto,
          createdAt: owner.createdAt.toISOString(),
        },
        events: events.map((e) => ({
          id: e.id,
          action: e.action,
          reason: e.reason,
          actorId: e.actorId,
          actorName: e.actorName,
          createdAt: e.createdAt.toISOString(),
        })),
      });
    } catch (err) {
      console.error("adminGetShopById error:", err);
      res.status(500).json({ error: "Failed to load shop" });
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
      const found = await loadShopOr404(id, res);
      if (!found) return;
      const { shop, ownerIsAdmin } = found;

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

      // Task #248 — append an audit row. If the shop was previously
      // `suspended`, model this as `unsuspend` so the history line reads
      // naturally; otherwise it's a normal `approve`.
      const action: ShopReviewAction =
        shop.status === "suspended" ? "unsuspend" : "approve";
      await db.insert(shopReviewEventsTable).values({
        shopId: id,
        actorUserId: req.userId ?? null,
        action,
        reason: null,
      });

      res.json(formatShop(updated, ownerIsAdmin));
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

      const found = await loadShopOr404(id, res);
      if (!found) return;
      const { ownerIsAdmin } = found;

      const [updated] = await db
        .update(shopsTable)
        .set({
          status: "rejected",
          rejectionReason: reason,
          updatedAt: new Date(),
        })
        .where(eq(shopsTable.id, id))
        .returning();

      // Task #248 — audit row for the rejection, capturing the reason
      // verbatim so the history shows the exact note the seller saw.
      await db.insert(shopReviewEventsTable).values({
        shopId: id,
        actorUserId: req.userId ?? null,
        action: "reject",
        reason,
      });

      res.json(formatShop(updated, ownerIsAdmin));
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

      const found = await loadShopOr404(id, res);
      if (!found) return;
      const { shop, ownerIsAdmin } = found;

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

      res.json(formatShop(updated, ownerIsAdmin));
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
      const found = await loadShopOr404(id, res);
      if (!found) return;
      const { ownerIsAdmin } = found;

      const [updated] = await db
        .update(shopsTable)
        .set({
          status: "suspended",
          updatedAt: new Date(),
        })
        .where(eq(shopsTable.id, id))
        .returning();

      // Task #248 — audit row. Suspend currently has no body / reason,
      // but the schema leaves room for one if we add a "reason" field.
      await db.insert(shopReviewEventsTable).values({
        shopId: id,
        actorUserId: req.userId ?? null,
        action: "suspend",
        reason: null,
      });

      res.json(formatShop(updated, ownerIsAdmin));
    } catch (err) {
      console.error("adminSuspendShop error:", err);
      res.status(500).json({ error: "Failed to suspend shop" });
    }
  },
);

/**
 * POST /api/admin/shops/:id/warn
 *
 * Task #5 — admins send a vendor a formal warning. The message is:
 *   1. recorded as a `warn` row in the moderation audit log (admin-only),
 *   2. mirrored onto the shop (`lastWarningMessage` / `lastWarningAt`) so the
 *      owner's status screen can surface it without the admin audit endpoint,
 *   3. pushed to the owner as a `shop:warning` notification.
 * The shop's status / visibility are untouched — a warning is a heads-up,
 * not a takedown. Mirrors the reject-reason validation (1..1000 chars).
 */
router.post(
  "/admin/shops/:id/warn",
  authMiddleware,
  adminMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      if (!Number.isFinite(id)) {
        res.status(400).json({ error: "Invalid shop id" });
        return;
      }
      const message =
        typeof req.body?.message === "string" ? req.body.message.trim() : "";
      if (!message) {
        res.status(400).json({ error: "message is required" });
        return;
      }
      if (message.length > 1000) {
        res
          .status(400)
          .json({ error: "message must be at most 1000 characters" });
        return;
      }

      const found = await loadShopOr404(id, res);
      if (!found) return;
      const { shop, ownerIsAdmin } = found;

      const now = new Date();
      const [updated] = await db
        .update(shopsTable)
        .set({
          lastWarningMessage: message,
          lastWarningAt: now,
          updatedAt: now,
        })
        .where(eq(shopsTable.id, id))
        .returning();

      await db.insert(shopReviewEventsTable).values({
        shopId: id,
        actorUserId: req.userId ?? null,
        action: "warn",
        reason: message,
      });

      // Deliver the warning to the vendor. The `shop:warning` type rides the
      // always-on `account` category (see notification-categories.ts) so a
      // vendor can never accidentally mute it.
      await createNotification(
        shop.ownerId,
        "shop:warning",
        "Warning from KUFA",
        message,
        { shopId: id },
      );

      res.json(formatShop(updated, ownerIsAdmin));
    } catch (err) {
      console.error("adminWarnShop error:", err);
      res.status(500).json({ error: "Failed to warn shop" });
    }
  },
);

/**
 * POST /api/admin/shops/:id/delete
 *
 * Task #5 — soft-delete a shop. We stamp `deletedAt` rather than hard-
 * deleting so the row (and its products / audit trail) survives for
 * recovery; every owner / public / admin read filters on
 * `deletedAt IS NULL`, so the shop vanishes from all surfaces immediately.
 * Recovery is intentionally DB-only — there is no restore endpoint or UI.
 */
router.post(
  "/admin/shops/:id/delete",
  authMiddleware,
  adminMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      if (!Number.isFinite(id)) {
        res.status(400).json({ error: "Invalid shop id" });
        return;
      }
      const found = await loadShopOr404(id, res);
      if (!found) return;

      const now = new Date();
      await db
        .update(shopsTable)
        .set({ deletedAt: now, updatedAt: now })
        .where(eq(shopsTable.id, id));

      await db.insert(shopReviewEventsTable).values({
        shopId: id,
        actorUserId: req.userId ?? null,
        action: "delete",
        reason: null,
      });

      res.json({ message: "Shop deleted" });
    } catch (err) {
      console.error("adminDeleteShop error:", err);
      res.status(500).json({ error: "Failed to delete shop" });
    }
  },
);

export { formatShop, formatShopSummary };
export default router;
