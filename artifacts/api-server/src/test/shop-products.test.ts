import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

// Mirror the shops.test.ts mocks so the route-module import graph matches the
// production server (messages routes pull these in transitively).
const realtimeMock = vi.hoisted(() => ({
  publishToUser: vi.fn(),
  publishToUsers: vi.fn(),
  hasActiveSocket: vi.fn(() => true),
}));
vi.mock("../lib/realtime", () => realtimeMock);
vi.mock("../lib/push", () => ({
  getPushTokensForUser: vi.fn(async () => []),
  sendExpoPush: vi.fn(async () => undefined),
}));
vi.mock("../lib/push-preferences", () => ({
  isPushCategoryEnabled: vi.fn(async () => false),
}));

const { default: app } = await import("../app");
const { db } = await import("@workspace/db");
const { shopsTable, shopProductsTable } = await import("@workspace/db/schema");
const { eq } = await import("drizzle-orm");
const {
  resetMessagingTables,
  createUser,
  seedApprovedShop,
  ensureCategory,
  createListing,
} = await import("./helpers");

beforeEach(async () => {
  await resetMessagingTables();
});

/**
 * Convenience: spin up an authenticated user, an approved shop, and a
 * category in one go. Most tests start from this state.
 */
async function setupApprovedShopOwner() {
  const owner = await createUser("Owner");
  const shopId = await seedApprovedShop(owner.id);
  const categoryId = await ensureCategory();
  return { owner, shopId, categoryId };
}

function basePayload(categoryId: number) {
  return {
    title: "Wax Print Skirt",
    description: "Hand-sewn cotton wax print, midi length.",
    price: 350,
    categoryId,
    condition: "new",
    city: "Windhoek",
    images: ["/api/storage/objects/uploads/test-image-1"],
    contactPhone: "+264811234567",
    priceType: null,
  };
}

describe("POST /api/shop-products", () => {
  it("creates a draft product when status is omitted, deriving shopId from the caller", async () => {
    const { owner, shopId, categoryId } = await setupApprovedShopOwner();

    const res = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));

    expect(res.status).toBe(201);
    expect(res.body.shopId).toBe(shopId);
    expect(res.body.title).toBe("Wax Print Skirt");
    expect(res.body.status).toBe("draft");
    expect(res.body.images).toEqual(["/api/storage/objects/uploads/test-image-1"]);
    expect(typeof res.body.createdAt).toBe("string");
  });

  it("accepts an explicit status of `active` and persists it", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();

    const res = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), status: "active" });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe("active");
  });

  it("ignores any client-supplied shopId — it always uses the caller's shop", async () => {
    const { owner, shopId, categoryId } = await setupApprovedShopOwner();
    const stranger = await createUser("Stranger");
    const otherShopId = await seedApprovedShop(stranger.id, {
      slug: `other-${Date.now()}`,
    });

    const res = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), shopId: otherShopId });

    expect(res.status).toBe(201);
    expect(res.body.shopId).toBe(shopId);
    expect(res.body.shopId).not.toBe(otherShopId);
  });

  it("attaches the product to the shop named by ?shopId= for a multi-shop owner", async () => {
    // An admin/owner with two approved shops. The default (no shopId) resolves
    // to the most-recently created shop, so to prove scoping works we target
    // the OLDER shop explicitly via ?shopId=.
    const owner = await createUser("MultiShop");
    const categoryId = await ensureCategory();
    const olderShopId = await seedApprovedShop(owner.id, {
      slug: `older-${Date.now()}`,
    });
    const newerShopId = await seedApprovedShop(owner.id, {
      slug: `newer-${Date.now()}`,
    });
    expect(newerShopId).not.toBe(olderShopId);

    const res = await request(app)
      .post(`/api/shop-products?shopId=${olderShopId}`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));

    expect(res.status).toBe(201);
    expect(res.body.shopId).toBe(olderShopId);
    expect(res.body.shopId).not.toBe(newerShopId);
  });

  it("defaults to the most-recently created shop when ?shopId= is omitted", async () => {
    const owner = await createUser("MultiShopDefault");
    const categoryId = await ensureCategory();
    await seedApprovedShop(owner.id, { slug: `old-${Date.now()}` });
    const newerShopId = await seedApprovedShop(owner.id, {
      slug: `new-${Date.now()}`,
    });

    const res = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));

    expect(res.status).toBe(201);
    expect(res.body.shopId).toBe(newerShopId);
  });

  it("returns 404 when ?shopId= names a shop the caller doesn't own", async () => {
    const { owner } = await setupApprovedShopOwner();
    const stranger = await createUser("Stranger2");
    const otherShopId = await seedApprovedShop(stranger.id, {
      slug: `stranger-${Date.now()}`,
    });
    const categoryId = await ensureCategory();

    const res = await request(app)
      .post(`/api/shop-products?shopId=${otherShopId}`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));

    expect(res.status).toBe(404);
  });

  it("rejects an unauthenticated request with 401", async () => {
    const categoryId = await ensureCategory();
    const res = await request(app).post("/api/shop-products").send(basePayload(categoryId));
    expect(res.status).toBe(401);
  });

  it("returns 404 when the caller has no shop yet", async () => {
    const user = await createUser("Drifter");
    const categoryId = await ensureCategory();
    const res = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${user.token}`)
      .send(basePayload(categoryId));
    expect(res.status).toBe(404);
  });

  it("returns 403 when the caller's shop is still pending", async () => {
    const owner = await createUser("Pending");
    await db
      .insert(shopsTable)
      .values({
        ownerId: owner.id,
        name: "Pending Shop",
        slug: `pending-${Date.now()}`,
        status: "pending",
        subscriptionStatus: "none",
      });
    const categoryId = await ensureCategory();

    const res = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));
    expect(res.status).toBe(403);
  });

  it("rejects an empty title with 400", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const res = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), title: "   " });
    expect(res.status).toBe(400);
  });

  it("rejects a negative price with 400", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const res = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), price: -10 });
    expect(res.status).toBe(400);
  });

  it("rejects an unknown categoryId with 400", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const res = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), categoryId: 99999 });
    expect(res.status).toBe(400);
  });

  it("rejects more than 5 images with 400", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const tooMany = Array.from({ length: 6 }, (_, i) => `/img/${i}`);
    const res = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), images: tooMany });
    expect(res.status).toBe(400);
  });

  it("rejects an invalid status value with 400", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const res = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), status: "frozen" });
    expect(res.status).toBe(400);
  });

  // Conditions are documented in the OpenAPI spec as a 9-value enum:
  // the original five (new/good/used/fair/poor) plus the four
  // temperature options (fresh/frozen/warm/cold) used for food and
  // livestock SKUs. The mobile UI exposes all nine — the server must
  // accept and round-trip every one of them.
  it.each(["fresh", "frozen", "warm", "cold"] as const)(
    "accepts and round-trips condition=%s end-to-end",
    async (cond) => {
      const { owner, categoryId } = await setupApprovedShopOwner();
      const create = await request(app)
        .post("/api/shop-products")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ ...basePayload(categoryId), condition: cond });
      expect(create.status).toBe(201);
      expect(create.body.condition).toBe(cond);

      const fetched = await request(app)
        .get(`/api/shop-products/${create.body.id}`)
        .set("Authorization", `Bearer ${owner.token}`);
      expect(fetched.status).toBe(200);
      expect(fetched.body.condition).toBe(cond);
    },
  );

  it("rejects a truly unknown condition with 400 listing all 9 valid values", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const res = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), condition: "garbage" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/condition must be one of/);
    for (const v of ["new", "good", "used", "fair", "poor", "fresh", "frozen", "warm", "cold"]) {
      expect(res.body.error).toContain(v);
    }
  });
});

describe("GET /api/shop-products", () => {
  it("returns only the caller's shop products, never another owner's", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const stranger = await createUser("Stranger");
    await seedApprovedShop(stranger.id, { slug: `stranger-${Date.now()}` });

    // Owner creates two products; stranger creates one. The owner must see
    // exactly their two and never the third.
    await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), title: "Mine A" });
    await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), title: "Mine B" });
    await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${stranger.token}`)
      .send({ ...basePayload(categoryId), title: "Stranger's only" });

    const res = await request(app)
      .get("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    const titles = (res.body.products as { title: string }[])
      .map((p) => p.title)
      .sort();
    expect(titles).toEqual(["Mine A", "Mine B"]);
  });

  it("filters by status when ?status= is supplied", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), title: "Drafted", status: "draft" });
    await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), title: "Live", status: "active" });

    const res = await request(app)
      .get("/api/shop-products?status=active")
      .set("Authorization", `Bearer ${owner.token}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.products[0].title).toBe("Live");
  });

  it("returns 400 when ?status= is not one of the documented enum values (no silent ignore)", async () => {
    const { owner } = await setupApprovedShopOwner();
    const res = await request(app)
      .get("/api/shop-products?status=banana")
      .set("Authorization", `Bearer ${owner.token}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/status must be one of/i);
  });

  it("filters by search title fragment (case-insensitive) when ?search= is supplied", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), title: "Cotton Skirt" });
    await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), title: "Leather Belt" });

    const res = await request(app)
      .get("/api/shop-products?search=skirt")
      .set("Authorization", `Bearer ${owner.token}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.products[0].title).toBe("Cotton Skirt");
  });

  it("paginates correctly", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    for (let i = 0; i < 3; i += 1) {
      await request(app)
        .post("/api/shop-products")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ ...basePayload(categoryId), title: `P${i}` });
    }
    const res = await request(app)
      .get("/api/shop-products?page=1&limit=2")
      .set("Authorization", `Bearer ${owner.token}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(res.body.totalPages).toBe(2);
    expect(res.body.products.length).toBe(2);
  });

  it("returns 401 without an auth token", async () => {
    const res = await request(app).get("/api/shop-products");
    expect(res.status).toBe(401);
  });

  it("returns 404 when the caller has no shop", async () => {
    const user = await createUser("NoShop");
    const res = await request(app)
      .get("/api/shop-products")
      .set("Authorization", `Bearer ${user.token}`);
    expect(res.status).toBe(404);
  });

  it("accepts ?shopId=me as equivalent to omitting shopId", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), title: "MeFilter" });

    const res = await request(app)
      .get("/api/shop-products?shopId=me")
      .set("Authorization", `Bearer ${owner.token}`);

    expect(res.status).toBe(200);
    expect(res.body.products.some((p: { title: string }) => p.title === "MeFilter")).toBe(true);
  });

  it("accepts ?shopId=<own shop id> and behaves identically to owner-scoped", async () => {
    const { owner, shopId, categoryId } = await setupApprovedShopOwner();
    await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), title: "ExplicitId" });

    const res = await request(app)
      .get(`/api/shop-products?shopId=${shopId}`)
      .set("Authorization", `Bearer ${owner.token}`);

    expect(res.status).toBe(200);
    expect(
      res.body.products.some((p: { title: string }) => p.title === "ExplicitId"),
    ).toBe(true);
  });

  it("returns 404 when ?shopId= points at someone else's shop (no leak of another owner's catalog)", async () => {
    const { owner: ownerA } = await setupApprovedShopOwner();
    const ownerB = await createUser("OtherOwner");
    const otherShopId = await seedApprovedShop(ownerB.id, {
      slug: `other-shop-${Date.now()}`,
      name: "Other Shop",
    });

    const res = await request(app)
      .get(`/api/shop-products?shopId=${otherShopId}`)
      .set("Authorization", `Bearer ${ownerA.token}`);

    expect(res.status).toBe(404);
  });

  it("returns 400 when ?shopId= is not 'me' or a positive integer", async () => {
    const { owner } = await setupApprovedShopOwner();
    const res = await request(app)
      .get("/api/shop-products?shopId=banana")
      .set("Authorization", `Bearer ${owner.token}`);
    expect(res.status).toBe(400);
  });

  it("lists only the named shop's products for a multi-shop owner", async () => {
    const owner = await createUser("MultiList");
    const categoryId = await ensureCategory();
    const shopA = await seedApprovedShop(owner.id, { slug: `a-${Date.now()}` });
    const shopB = await seedApprovedShop(owner.id, { slug: `b-${Date.now()}` });

    await request(app)
      .post(`/api/shop-products?shopId=${shopA}`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), title: "OnlyOnA" });
    await request(app)
      .post(`/api/shop-products?shopId=${shopB}`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), title: "OnlyOnB" });

    const resA = await request(app)
      .get(`/api/shop-products?shopId=${shopA}`)
      .set("Authorization", `Bearer ${owner.token}`);
    expect(resA.status).toBe(200);
    const titlesA = resA.body.products.map((p: { title: string }) => p.title);
    expect(titlesA).toContain("OnlyOnA");
    expect(titlesA).not.toContain("OnlyOnB");

    const resB = await request(app)
      .get(`/api/shop-products?shopId=${shopB}`)
      .set("Authorization", `Bearer ${owner.token}`);
    expect(resB.status).toBe(200);
    const titlesB = resB.body.products.map((p: { title: string }) => p.title);
    expect(titlesB).toContain("OnlyOnB");
    expect(titlesB).not.toContain("OnlyOnA");
  });
});

describe("GET /api/shop-products/:id", () => {
  it("returns the caller's own product", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));

    const res = await request(app)
      .get(`/api/shop-products/${created.body.id}`)
      .set("Authorization", `Bearer ${owner.token}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(created.body.id);
  });

  it("returns 404 when another owner asks for the product (no existence leak)", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));

    const stranger = await createUser("Snooper");
    await seedApprovedShop(stranger.id, { slug: `snoop-${Date.now()}` });

    const res = await request(app)
      .get(`/api/shop-products/${created.body.id}`)
      .set("Authorization", `Bearer ${stranger.token}`);
    expect(res.status).toBe(404);
  });

  it("returns 404 to anonymous callers when the product is a draft (Phase 4 hides non-active)", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));

    // The product is a draft by default — public callers must not see it,
    // and the response must collapse to 404 (no existence leak).
    const res = await request(app).get(`/api/shop-products/${created.body.id}`);
    expect(res.status).toBe(404);
  });

  it("returns 200 to anonymous callers when the product is active and embeds the parent shop", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), status: "active" });
    expect(created.status).toBe(201);

    const res = await request(app).get(`/api/shop-products/${created.body.id}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(created.body.id);
    expect(res.body.status).toBe("active");
    // The public detail must embed enough shop chrome for the storefront link.
    expect(res.body.shop).toBeDefined();
    expect(typeof res.body.shop.id).toBe("number");
    expect(typeof res.body.shop.name).toBe("string");
    expect(res.body.shop.status).toBe("approved");
  });

  it("hides active products on non-approved shops from anonymous callers", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), status: "active" });

    // Suspend the shop. The active product must now disappear from public view.
    await db
      .update(shopsTable)
      .set({ status: "suspended" })
      .where(eq(shopsTable.ownerId, owner.id));

    const res = await request(app).get(`/api/shop-products/${created.body.id}`);
    expect(res.status).toBe(404);
  });

  it("returns 404 for a non-existent id", async () => {
    const owner = await createUser("Owner");
    await seedApprovedShop(owner.id);
    const res = await request(app)
      .get("/api/shop-products/9999999")
      .set("Authorization", `Bearer ${owner.token}`);
    expect(res.status).toBe(404);
  });

  it("returns 403 when the owner's shop is no longer approved (consistent with list/create)", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));
    expect(created.status).toBe(201);

    // Flip the shop back to pending — e.g. an admin suspended it. The owner
    // is the same person and still owns the product, but they shouldn't be
    // able to manage it while the shop isn't approved.
    await db
      .update(shopsTable)
      .set({ status: "pending" })
      .where(eq(shopsTable.ownerId, owner.id));

    const res = await request(app)
      .get(`/api/shop-products/${created.body.id}`)
      .set("Authorization", `Bearer ${owner.token}`);
    expect(res.status).toBe(403);
  });
});

describe("PATCH /api/shop-products/:id", () => {
  it("updates only the supplied fields and refreshes updatedAt", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));
    const originalUpdatedAt = created.body.updatedAt;

    // Wait 1ms to make sure the timestamp can advance even on fast machines.
    await new Promise((r) => setTimeout(r, 5));

    const res = await request(app)
      .patch(`/api/shop-products/${created.body.id}`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ title: "New Title" });
    expect(res.status).toBe(200);
    expect(res.body.title).toBe("New Title");
    // Other fields untouched.
    expect(res.body.description).toBe(created.body.description);
    expect(res.body.price).toBe(created.body.price);
    expect(new Date(res.body.updatedAt).getTime()).toBeGreaterThanOrEqual(
      new Date(originalUpdatedAt).getTime(),
    );
  });

  it("transitions status from draft → active → paused → sold_out", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));
    expect(created.body.status).toBe("draft");

    for (const next of ["active", "paused", "sold_out"] as const) {
      const res = await request(app)
        .patch(`/api/shop-products/${created.body.id}`)
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ status: next });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe(next);
    }
  });

  it("returns 404 when another owner tries to update", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));

    const stranger = await createUser("Stranger");
    await seedApprovedShop(stranger.id, { slug: `s-${Date.now()}` });
    const res = await request(app)
      .patch(`/api/shop-products/${created.body.id}`)
      .set("Authorization", `Bearer ${stranger.token}`)
      .send({ title: "Hacked" });
    expect(res.status).toBe(404);

    // Sanity-check the row didn't change in the database.
    const [row] = await db
      .select()
      .from(shopProductsTable)
      .where(eq(shopProductsTable.id, created.body.id))
      .limit(1);
    expect(row.title).toBe(created.body.title);
  });

  it("rejects an invalid status with 400", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));
    const res = await request(app)
      .patch(`/api/shop-products/${created.body.id}`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ status: "in_progress" });
    expect(res.status).toBe(400);
  });

  // PATCH must accept the new temperature conditions too, not just POST.
  // Sellers commonly create a draft as `new` then update to e.g. `fresh`
  // after photographing the item.
  it("PATCH updates condition from `new` to `fresh` and persists", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));
    expect(created.body.condition).toBe("new");

    const res = await request(app)
      .patch(`/api/shop-products/${created.body.id}`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ condition: "fresh" });
    expect(res.status).toBe(200);
    expect(res.body.condition).toBe("fresh");

    const refetched = await request(app)
      .get(`/api/shop-products/${created.body.id}`)
      .set("Authorization", `Bearer ${owner.token}`);
    expect(refetched.body.condition).toBe("fresh");
  });

  it("PATCH rejects an unknown condition with 400", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));
    const res = await request(app)
      .patch(`/api/shop-products/${created.body.id}`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ condition: "lukewarm" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/condition must be one of/);
  });

  it("returns 403 when the owner's shop is no longer approved (cannot edit while suspended)", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));

    await db
      .update(shopsTable)
      .set({ status: "pending" })
      .where(eq(shopsTable.ownerId, owner.id));

    const res = await request(app)
      .patch(`/api/shop-products/${created.body.id}`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ title: "Should be blocked" });
    expect(res.status).toBe(403);

    // Title was NOT updated — confirm the policy actually held.
    const [row] = await db
      .select()
      .from(shopProductsTable)
      .where(eq(shopProductsTable.id, created.body.id))
      .limit(1);
    expect(row.title).toBe(created.body.title);
  });
});

describe("DELETE /api/shop-products/:id", () => {
  it("hard-deletes the row", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));

    const del = await request(app)
      .delete(`/api/shop-products/${created.body.id}`)
      .set("Authorization", `Bearer ${owner.token}`);
    expect(del.status).toBe(200);

    const rows = await db
      .select()
      .from(shopProductsTable)
      .where(eq(shopProductsTable.id, created.body.id));
    expect(rows.length).toBe(0);
  });

  it("returns 404 when another owner tries to delete (and leaves the row intact)", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));

    const stranger = await createUser("Stranger");
    await seedApprovedShop(stranger.id, { slug: `del-${Date.now()}` });
    const del = await request(app)
      .delete(`/api/shop-products/${created.body.id}`)
      .set("Authorization", `Bearer ${stranger.token}`);
    expect(del.status).toBe(404);

    const rows = await db
      .select()
      .from(shopProductsTable)
      .where(eq(shopProductsTable.id, created.body.id));
    expect(rows.length).toBe(1);
  });

  it("returns 403 when the owner's shop is no longer approved (cannot delete while suspended)", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(basePayload(categoryId));

    await db
      .update(shopsTable)
      .set({ status: "pending" })
      .where(eq(shopsTable.ownerId, owner.id));

    const del = await request(app)
      .delete(`/api/shop-products/${created.body.id}`)
      .set("Authorization", `Bearer ${owner.token}`);
    expect(del.status).toBe(403);

    // Row was not deleted — confirms the gate held.
    const rows = await db
      .select()
      .from(shopProductsTable)
      .where(eq(shopProductsTable.id, created.body.id));
    expect(rows.length).toBe(1);
  });
});

// ──────────────────────────────────────────────────────────────────────────
// Strict separation: shop products MUST NOT bleed into the marketplace.
// These tests guard the seam by inserting both a marketplace listing and a
// shop product (in every status, including `active`) and asserting the
// marketplace endpoints only ever surface the listing.
// ──────────────────────────────────────────────────────────────────────────
describe("Isolation: shop products never appear in marketplace endpoints", () => {
  it("GET /api/listings returns only marketplace listings, never shop products — even active ones", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();

    // One marketplace listing (the shop owner is also a regular seller).
    const listingId = await createListing(owner.id);

    // One shop product per status. Even `active` must stay out of /listings.
    for (const status of ["draft", "active", "paused", "sold_out"] as const) {
      await request(app)
        .post("/api/shop-products")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ ...basePayload(categoryId), title: `Shop ${status}`, status });
    }

    // Default feed
    const feed = await request(app).get("/api/listings");
    expect(feed.status).toBe(200);
    expect(feed.body.total).toBe(1);
    expect(feed.body.listings.length).toBe(1);
    expect(feed.body.listings[0].id).toBe(listingId);
    const titles = (feed.body.listings as { title: string }[]).map(
      (l) => l.title,
    );
    expect(titles.every((t) => !t.startsWith("Shop "))).toBe(true);

    // Per-user feed (used by my-listings and seller pages) — same isolation.
    const mine = await request(app).get(`/api/listings?userId=${owner.id}`);
    expect(mine.status).toBe(200);
    expect(mine.body.total).toBe(1);
    expect(mine.body.listings[0].id).toBe(listingId);
  });

  it("GET /api/listings?search= matches listings by title but never shop-product titles", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();

    // Create one marketplace listing whose title we'll search for…
    await createListing(owner.id); // title: "Test Item"
    // …and a shop product with the SAME word in its title. Search should
    // only ever return the listing.
    await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), title: "Test Shop Product", status: "active" });

    const res = await request(app).get("/api/listings?search=Test");
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.listings[0].title).toBe("Test Item");
  });

  it("GET /api/listings?featured=true returns only featured listings, never shop products", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    await createListing(owner.id);
    await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), title: "Active Shop Product", status: "active" });

    const res = await request(app).get("/api/listings?featured=true");
    expect(res.status).toBe(200);
    // No featured listings in this test, but the key assertion is "no shop product appeared":
    for (const item of res.body.listings as { title: string }[]) {
      expect(item.title).not.toBe("Active Shop Product");
    }
  });

  it("GET /api/saved (the user's saved marketplace items) cannot be populated by shop products", async () => {
    const { owner, categoryId } = await setupApprovedShopOwner();
    const created = await request(app)
      .post("/api/shop-products")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ ...basePayload(categoryId), status: "active" });

    // Even if a client tries to save a shop-product id via the marketplace
    // saved endpoint (POST /api/saved/:id only inserts a join row, it does
    // not validate the id), the GET feed must remain empty because the
    // resolver only joins back to `listings` — shop products live elsewhere.
    await request(app)
      .post(`/api/saved/${created.body.id}`)
      .set("Authorization", `Bearer ${owner.token}`);

    const saved = await request(app)
      .get("/api/saved")
      .set("Authorization", `Bearer ${owner.token}`);
    expect(saved.status).toBe(200);
    expect(Array.isArray(saved.body)).toBe(true);
    expect(saved.body.length).toBe(0);
  });
});
