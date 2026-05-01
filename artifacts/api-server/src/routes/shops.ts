import { Router, type IRouter, type Response } from "express";
import { db } from "@workspace/db";
import { shopsTable, type Shop } from "@workspace/db/schema";
import { eq, count, desc } from "drizzle-orm";
import {
  authMiddleware,
  optionalAuth,
  adminMiddleware,
  type AuthRequest,
} from "../middlewares/auth";
import { generateUniqueShopSlug } from "../lib/shop-slug";
import {
  computeLaunchFreeEndsAt,
  qualifiesForLaunchFreeWindow,
} from "../lib/shop-launch-window";

const router: IRouter = Router();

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

// ─── Public endpoints (left as Phase 4 stubs) ────────────────────────────────

router.get("/shops", optionalAuth, (_req: AuthRequest, res) => {
  // Public listing of approved shops ships in Phase 4. Returning an empty
  // page keeps the OpenAPI contract stable for any callers that wired up
  // the Phase 1 stub.
  res.json({ shops: [], total: 0, page: 1, totalPages: 0 });
});

router.get("/shops/:id", optionalAuth, async (req: AuthRequest, res) => {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: "Invalid shop id" });
      return;
    }
    const shop = await loadShopOr404(id, res);
    if (!shop) return;
    if (shop.status !== "approved") {
      // Don't leak the existence of unapproved shops to the public.
      res.status(404).json({ error: "Shop not found" });
      return;
    }
    res.json(formatShop(shop));
  } catch (err) {
    console.error("getShopById error:", err);
    res.status(500).json({ error: "Failed to load shop" });
  }
});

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
