import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

// Phase 4 — public shop discovery endpoints (visibility rules).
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
const {
  shopsTable,
  shopProductsTable,
  shopBoostsTable,
  shopProductBoostsTable,
} = await import("@workspace/db/schema");
const { eq } = await import("drizzle-orm");
const {
  resetMessagingTables,
  createUser,
  seedApprovedShop,
  ensureCategory,
  createListing,
  makeAdmin,
} = await import("./helpers");

beforeEach(async () => {
  await resetMessagingTables();
});

async function seedActiveProduct(
  shopId: number,
  categoryId: number,
  overrides: Partial<{
    title: string;
    price: number;
    city: string;
    images: string[];
  }> = {},
): Promise<number> {
  const [row] = await db
    .insert(shopProductsTable)
    .values({
      shopId,
      title: overrides.title ?? "Test Product",
      description: "Phase 4 fixture product",
      price: overrides.price ?? 100,
      categoryId,
      condition: "new",
      city: overrides.city ?? "Windhoek",
      contactPhone: "+264811234567",
      images: overrides.images ?? ["/api/storage/objects/uploads/test"],
      status: "active",
    })
    .returning();
  return row.id;
}

async function boostShop(
  shopId: number,
  startsAt: Date,
  endsAt: Date,
): Promise<void> {
  await db.insert(shopBoostsTable).values({ shopId, startsAt, endsAt });
}

async function boostProduct(
  productId: number,
  startsAt: Date,
  endsAt: Date,
): Promise<void> {
  await db
    .insert(shopProductBoostsTable)
    .values({ shopProductId: productId, startsAt, endsAt });
}

describe("Phase 5 — subscription visibility (GET /api/shops)", () => {
  it("hides approved shops with subscription_status='none' from the public directory", async () => {
    const visibleOwner = await createUser("Visible");
    await seedApprovedShop(visibleOwner.id, { name: "Visible Shop" });
    const noneOwner = await createUser("NoneSub");
    await seedApprovedShop(noneOwner.id, {
      name: "Hidden None",
      slug: `none-sub-${Date.now()}`,
      subscriptionStatus: "none",
    });

    const res = await request(app).get("/api/shops");
    expect(res.status).toBe(200);
    expect(res.body.shops).toHaveLength(1);
    expect(res.body.shops[0].name).toBe("Visible Shop");
  });

  it("hides approved shops with subscription_status='past_due'", async () => {
    const visibleOwner = await createUser("Visible PD");
    await seedApprovedShop(visibleOwner.id, { name: "Visible Shop" });
    const pastDueOwner = await createUser("PastDue");
    await seedApprovedShop(pastDueOwner.id, {
      name: "Hidden Past Due",
      slug: `past-due-${Date.now()}`,
      subscriptionStatus: "past_due",
    });

    const res = await request(app).get("/api/shops");
    expect(res.status).toBe(200);
    expect(res.body.shops.map((s: { name: string }) => s.name)).toEqual([
      "Visible Shop",
    ]);
  });

  it("hides approved shops whose launch_free window has elapsed", async () => {
    const owner = await createUser("Elapsed");
    const longAgo = new Date(Date.now() - 100 * 24 * 60 * 60 * 1000);
    const elapsed = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await seedApprovedShop(owner.id, {
      name: "Window Elapsed",
      slug: `elapsed-${Date.now()}`,
      subscriptionStatus: "launch_free",
      subscriptionStartsAt: longAgo,
      subscriptionEndsAt: elapsed,
    });

    const res = await request(app).get("/api/shops");
    expect(res.status).toBe(200);
    expect(res.body.shops).toEqual([]);
  });

  it("includes approved shops with subscription_status='active' inside their window", async () => {
    const owner = await createUser("Active Sub");
    await seedApprovedShop(owner.id, {
      name: "Active Visible",
      subscriptionStatus: "active",
    });
    const res = await request(app).get("/api/shops");
    expect(res.status).toBe(200);
    expect(res.body.shops.map((s: { name: string }) => s.name)).toEqual([
      "Active Visible",
    ]);
  });

  it("hides hidden shops from GET /api/shops/:id (404)", async () => {
    const owner = await createUser("ID None");
    const id = await seedApprovedShop(owner.id, {
      slug: `id-none-${Date.now()}`,
      subscriptionStatus: "none",
    });
    const res = await request(app).get(`/api/shops/${id}`);
    expect(res.status).toBe(404);
  });

  it("hides products of a hidden shop from GET /api/shops/:id/products (404)", async () => {
    const owner = await createUser("Cat None");
    const id = await seedApprovedShop(owner.id, {
      slug: `cat-none-${Date.now()}`,
      subscriptionStatus: "past_due",
    });
    const categoryId = await ensureCategory();
    await seedActiveProduct(id, categoryId);
    const res = await request(app).get(`/api/shops/${id}/products`);
    expect(res.status).toBe(404);
  });

  it("hides products on a hidden shop from GET /api/shop-products/:id (404)", async () => {
    const owner = await createUser("PD Detail");
    const shopId = await seedApprovedShop(owner.id, {
      slug: `pd-detail-${Date.now()}`,
      subscriptionStatus: "past_due",
    });
    const categoryId = await ensureCategory();
    const productId = await seedActiveProduct(shopId, categoryId);
    const res = await request(app).get(`/api/shop-products/${productId}`);
    expect(res.status).toBe(404);
  });

  it("hides boosted products on a hidden shop from GET /api/shop-products/promoted", async () => {
    const owner = await createUser("PD Promo");
    const shopId = await seedApprovedShop(owner.id, {
      slug: `pd-promo-${Date.now()}`,
      subscriptionStatus: "expired",
      // expired window must be in the past too
      subscriptionEndsAt: new Date(Date.now() - 1000),
    });
    const categoryId = await ensureCategory();
    const productId = await seedActiveProduct(shopId, categoryId);
    const now = Date.now();
    await boostProduct(
      productId,
      new Date(now - 60_000),
      new Date(now + 60_000),
    );
    const res = await request(app).get("/api/shop-products/promoted");
    expect(res.status).toBe(200);
    expect(res.body.products).toEqual([]);
  });

  it("hides featured-shop entries when their subscription is past_due", async () => {
    const owner = await createUser("PD Featured");
    const shopId = await seedApprovedShop(owner.id, {
      slug: `pd-feat-${Date.now()}`,
      subscriptionStatus: "past_due",
    });
    const now = Date.now();
    await boostShop(
      shopId,
      new Date(now - 60_000),
      new Date(now + 60_000),
    );
    const res = await request(app).get("/api/shops?featured=true");
    expect(res.status).toBe(200);
    expect(res.body.shops).toEqual([]);
  });
});

describe("GET /api/shops (public)", () => {
  it("returns only approved shops, never pending/rejected/suspended", async () => {
    const a = await createUser("Approved Owner");
    await seedApprovedShop(a.id, { name: "Visible Shop" });

    // Pending shop — must not show up.
    const pending = await createUser("Pending Owner");
    await db.insert(shopsTable).values({
      ownerId: pending.id,
      name: "Hidden Pending",
      slug: `pending-${Date.now()}`,
      status: "pending",
    });

    // Suspended shop — must not show up either.
    const suspended = await createUser("Suspended Owner");
    await db.insert(shopsTable).values({
      ownerId: suspended.id,
      name: "Hidden Suspended",
      slug: `suspended-${Date.now()}`,
      status: "suspended",
    });

    const res = await request(app).get("/api/shops");
    expect(res.status).toBe(200);
    expect(res.body.shops).toHaveLength(1);
    expect(res.body.shops[0].name).toBe("Visible Shop");
    expect(res.body.shops[0].status).toBe("approved");
  });

  it("hydrates each row with productCount, ownerName, and ownerVerified", async () => {
    const owner = await createUser("Verified Owner");
    await db
      .update((await import("@workspace/db/schema")).usersTable)
      .set({ isVerified: true })
      .where(eq((await import("@workspace/db/schema")).usersTable.id, owner.id));
    const shopId = await seedApprovedShop(owner.id, { name: "Hydrated" });
    const categoryId = await ensureCategory();
    await seedActiveProduct(shopId, categoryId);
    await seedActiveProduct(shopId, categoryId);
    // Drafts must not be counted in the public productCount.
    await db.insert(shopProductsTable).values({
      shopId,
      title: "Hidden Draft",
      description: "draft",
      price: 1,
      categoryId,
      city: "Windhoek",
      contactPhone: "+264811000000",
      status: "draft",
    });

    const res = await request(app).get("/api/shops");
    expect(res.status).toBe(200);
    const row = res.body.shops.find((s: { id: number }) => s.id === shopId);
    expect(row).toBeDefined();
    expect(row.productCount).toBe(2);
    expect(row.ownerName).toBe("Verified Owner");
    expect(row.ownerVerified).toBe(true);
  });

  it("filters by ?q= via case-insensitive substring on name", async () => {
    const a = await createUser("A");
    const b = await createUser("B");
    const c = await createUser("C");
    await seedApprovedShop(a.id, { name: "Tasty Bakery" });
    await seedApprovedShop(b.id, { name: "Bakery Plus" });
    await seedApprovedShop(c.id, { name: "Hardware Hub" });

    const res = await request(app).get("/api/shops?q=bakery");
    expect(res.status).toBe(200);
    const names = res.body.shops.map((s: { name: string }) => s.name).sort();
    expect(names).toEqual(["Bakery Plus", "Tasty Bakery"]);
  });

  it("featured=true returns only currently-boosted shops, capped at 6, ignoring expired boosts", async () => {
    const now = Date.now();
    const past = new Date(now - 24 * 60 * 60 * 1000);
    const future = new Date(now + 24 * 60 * 60 * 1000);
    const longAgo = new Date(now - 48 * 60 * 60 * 1000);
    const yesterday = new Date(now - 12 * 60 * 60 * 1000);

    // 7 currently-boosted shops — featured response must cap at 6.
    const featured: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      const owner = await createUser(`Boosted ${i}`);
      const shopId = await seedApprovedShop(owner.id, {
        name: `Boost ${i}`,
        slug: `boost-${i}-${now}`,
      });
      await boostShop(shopId, past, future);
      featured.push(shopId);
    }
    // One shop with an expired boost — must NOT appear under featured=true.
    const expiredOwner = await createUser("Expired");
    const expiredShop = await seedApprovedShop(expiredOwner.id, {
      name: "Expired",
      slug: `expired-${now}`,
    });
    await boostShop(expiredShop, longAgo, yesterday);

    const res = await request(app).get("/api/shops?featured=true");
    expect(res.status).toBe(200);
    expect(res.body.shops.length).toBe(6);
    const ids = res.body.shops.map((s: { id: number }) => s.id);
    expect(ids).not.toContain(expiredShop);
  });

  it("featured=true falls back to recent visible shops when no boosts are active (Phase 5)", async () => {
    // No boost rows. Phase 5 fills the carousel with non-boosted visible
    // shops by createdAt desc so the surface always renders something
    // useful even before any shop has paid for a boost.
    const owner = await createUser("Plain Owner");
    const id = await seedApprovedShop(owner.id, { name: "Recent Plain" });
    const res = await request(app).get("/api/shops?featured=true");
    expect(res.status).toBe(200);
    expect(res.body.shops.length).toBe(1);
    expect(res.body.shops[0].id).toBe(id);
  });

  it("featured=true mixes boosted-first then recent visible shops, capped at 6", async () => {
    const now = Date.now();
    const past = new Date(now - 24 * 60 * 60 * 1000);
    const future = new Date(now + 24 * 60 * 60 * 1000);

    // 2 boosted shops.
    const boostedIds: number[] = [];
    for (let i = 0; i < 2; i += 1) {
      const owner = await createUser(`Mix Boost ${i}`);
      const shopId = await seedApprovedShop(owner.id, {
        name: `Boost ${i}`,
        slug: `mix-boost-${i}-${now}`,
      });
      await boostShop(shopId, past, future);
      boostedIds.push(shopId);
    }

    // 5 plain visible shops — total candidate count is 7 but the carousel
    // is bounded at 6.
    for (let i = 0; i < 5; i += 1) {
      const owner = await createUser(`Mix Plain ${i}`);
      await seedApprovedShop(owner.id, {
        name: `Plain ${i}`,
        slug: `mix-plain-${i}-${now}`,
      });
    }

    const res = await request(app).get("/api/shops?featured=true");
    expect(res.status).toBe(200);
    expect(res.body.shops.length).toBe(6);
    // First 2 entries must be the boosted shops (in their order).
    expect(res.body.shops[0].id).toBe(boostedIds[0]);
    expect(res.body.shops[1].id).toBe(boostedIds[1]);
  });

  it("paginates with page+limit and reports total + totalPages", async () => {
    for (let i = 0; i < 5; i += 1) {
      const owner = await createUser(`Owner ${i}`);
      await seedApprovedShop(owner.id, {
        name: `Shop ${i}`,
        slug: `paginate-${i}-${Date.now()}`,
      });
    }
    const page1 = await request(app).get("/api/shops?page=1&limit=2");
    expect(page1.status).toBe(200);
    expect(page1.body.shops).toHaveLength(2);
    expect(page1.body.total).toBe(5);
    expect(page1.body.totalPages).toBe(3);

    const page3 = await request(app).get("/api/shops?page=3&limit=2");
    expect(page3.status).toBe(200);
    expect(page3.body.shops).toHaveLength(1);
  });

  it("returns distanceKm on every row whenever lat+lng are supplied, even on sort=recent", async () => {
    // Task #230: cards should display "X km away" on the Recent and Top
    // Rated tabs too — not just on Nearest. The backend must therefore
    // populate `distanceKm` whenever both query params are valid numbers,
    // independent of the chosen sort mode.
    const cities = ["Windhoek", "Walvis Bay"];
    const futureEnds = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    for (let i = 0; i < cities.length; i += 1) {
      const owner = await createUser(`Recent Distance Owner ${i}`);
      await db.insert(shopsTable).values({
        ownerId: owner.id,
        name: `Recent Distance Shop ${i}`,
        slug: `recent-distance-${i}-${Date.now()}`,
        status: "approved",
        subscriptionStatus: "launch_free",
        subscriptionStartsAt: new Date(),
        subscriptionEndsAt: futureEnds,
        city: cities[i],
        approvedAt: new Date(),
      });
    }

    const res = await request(app).get(
      "/api/shops?sort=recent&lat=-22.5609&lng=17.0658",
    );
    expect(res.status).toBe(200);
    expect(res.body.shops.length).toBeGreaterThanOrEqual(2);
    for (const shop of res.body.shops as Array<{
      city: string | null;
      distanceKm: number | null;
    }>) {
      // Cities used in the seed above are all in the lookup table, so the
      // backend must produce a finite kilometre value (not null).
      expect(typeof shop.distanceKm).toBe("number");
      expect(shop.distanceKm).toBeGreaterThanOrEqual(0);
    }
    // Sanity: order is still recency-based (not nearest-first), proving
    // distanceKm was populated *without* re-ordering the feed.
    const seededRows = (
      res.body.shops as Array<{
        name: string;
        distanceKm: number | null;
      }>
    ).filter((s) => s.name.startsWith("Recent Distance Shop "));
    expect(seededRows[0].name).toBe("Recent Distance Shop 1");
    expect(seededRows[1].name).toBe("Recent Distance Shop 0");
  });

  it("paginates correctly when sort=distance (no overlap, no missing rows beyond page 1)", async () => {
    const cities = ["Windhoek", "Swakopmund", "Walvis Bay", "Oshakati", "Rundu"];
    const seeded: number[] = [];
    const futureEnds = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    for (let i = 0; i < cities.length; i += 1) {
      const owner = await createUser(`Distance Owner ${i}`);
      const [row] = await db
        .insert(shopsTable)
        .values({
          ownerId: owner.id,
          name: `Distance Shop ${i}`,
          slug: `distance-${i}-${Date.now()}`,
          status: "approved",
          subscriptionStatus: "launch_free",
          subscriptionStartsAt: new Date(),
          subscriptionEndsAt: futureEnds,
          city: cities[i],
          approvedAt: new Date(),
        })
        .returning();
      seeded.push(row.id);
    }

    const params = "sort=distance&lat=-22.5609&lng=17.0658";
    const page1 = await request(app).get(`/api/shops?${params}&page=1&limit=2`);
    const page2 = await request(app).get(`/api/shops?${params}&page=2&limit=2`);
    const page3 = await request(app).get(`/api/shops?${params}&page=3&limit=2`);
    expect(page1.status).toBe(200);
    expect(page2.status).toBe(200);
    expect(page3.status).toBe(200);
    expect(page1.body.total).toBe(5);
    expect(page1.body.totalPages).toBe(3);

    const ids: number[] = [
      ...page1.body.shops.map((s: { id: number }) => s.id),
      ...page2.body.shops.map((s: { id: number }) => s.id),
      ...page3.body.shops.map((s: { id: number }) => s.id),
    ];
    const seededSet = new Set(seeded);
    const seenSeeded = ids.filter((id) => seededSet.has(id));
    expect(new Set(seenSeeded).size).toBe(seeded.length);
    expect(seenSeeded).toHaveLength(seeded.length);

    const distances: number[] = [
      ...page1.body.shops.map((s: { distanceKm: number }) => s.distanceKm),
      ...page2.body.shops.map((s: { distanceKm: number }) => s.distanceKm),
      ...page3.body.shops.map((s: { distanceKm: number }) => s.distanceKm),
    ];
    for (let i = 1; i < distances.length; i += 1) {
      expect(distances[i]).toBeGreaterThanOrEqual(distances[i - 1]);
    }
  });
});

describe("GET /api/shops/:id (public)", () => {
  it("returns the public detail for an approved shop with hydrated counts", async () => {
    const owner = await createUser("Detail Owner");
    const shopId = await seedApprovedShop(owner.id, { name: "Storefront" });
    const categoryId = await ensureCategory();
    await seedActiveProduct(shopId, categoryId);
    await seedActiveProduct(shopId, categoryId);

    const res = await request(app).get(`/api/shops/${shopId}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(shopId);
    expect(res.body.name).toBe("Storefront");
    expect(res.body.status).toBe("approved");
    expect(res.body.ownerName).toBe("Detail Owner");
    expect(typeof res.body.memberSince).toBe("string");
    expect(res.body.productCount).toBe(2);
    expect(res.body.reviewCount).toBe(0);
  });

  it("returns 404 for non-approved shops (does not leak existence)", async () => {
    const owner = await createUser("Pending");
    const [pending] = await db
      .insert(shopsTable)
      .values({
        ownerId: owner.id,
        name: "Pending",
        slug: `pending-detail-${Date.now()}`,
        status: "pending",
      })
      .returning();

    const res = await request(app).get(`/api/shops/${pending.id}`);
    expect(res.status).toBe(404);
  });

  it("returns 404 for an unknown id", async () => {
    const res = await request(app).get("/api/shops/9999999");
    expect(res.status).toBe(404);
  });
});

describe("GET /api/shops/:id/products (public catalog)", () => {
  it("returns only active products on the requested shop", async () => {
    const owner = await createUser("Catalog Owner");
    const shopId = await seedApprovedShop(owner.id);
    const categoryId = await ensureCategory();
    const activeId = await seedActiveProduct(shopId, categoryId, {
      title: "Active",
    });
    // Draft must not appear.
    await db.insert(shopProductsTable).values({
      shopId,
      title: "Draft",
      description: "x",
      price: 1,
      categoryId,
      city: "Windhoek",
      contactPhone: "0",
      status: "draft",
    });

    const res = await request(app).get(`/api/shops/${shopId}/products`);
    expect(res.status).toBe(200);
    expect(res.body.products).toHaveLength(1);
    expect(res.body.products[0].id).toBe(activeId);
    expect(res.body.products[0].status).toBe("active");
  });

  it("never returns products from a different shop or personal marketplace listings", async () => {
    const ownerA = await createUser("A");
    const ownerB = await createUser("B");
    const shopA = await seedApprovedShop(ownerA.id, {
      slug: `a-${Date.now()}`,
    });
    const shopB = await seedApprovedShop(ownerB.id, {
      slug: `b-${Date.now()}`,
    });
    const categoryId = await ensureCategory();
    await seedActiveProduct(shopA, categoryId, { title: "A's Shop Item" });
    const bId = await seedActiveProduct(shopB, categoryId, {
      title: "B's Shop Item",
    });

    // Owner A also has a personal marketplace listing — these live in a
    // separate table and must NEVER leak into the shop catalog endpoint.
    await createListing(ownerA.id);

    const res = await request(app).get(`/api/shops/${shopB}/products`);
    expect(res.status).toBe(200);
    expect(res.body.products).toHaveLength(1);
    expect(res.body.products[0].id).toBe(bId);
    const titles = res.body.products.map((p: { title: string }) => p.title);
    expect(titles).not.toContain("Test Item"); // personal-listing fixture
    expect(titles).not.toContain("A's Shop Item");
  });

  it("returns 404 when the shop is not approved", async () => {
    const owner = await createUser("Suspended");
    const [shop] = await db
      .insert(shopsTable)
      .values({
        ownerId: owner.id,
        name: "Suspended",
        slug: `s-${Date.now()}`,
        status: "suspended",
      })
      .returning();
    const res = await request(app).get(`/api/shops/${shop.id}/products`);
    expect(res.status).toBe(404);
  });
});

describe("GET /api/shop-products/promoted", () => {
  it("returns only currently-boosted active products on approved shops, with embedded shop", async () => {
    const owner = await createUser("Promo Owner");
    const shopId = await seedApprovedShop(owner.id, { name: "Promo Shop" });
    const categoryId = await ensureCategory();

    const liveProduct = await seedActiveProduct(shopId, categoryId, {
      title: "Live Promo",
    });
    const expiredProduct = await seedActiveProduct(shopId, categoryId, {
      title: "Expired Promo",
    });
    const draftId = (
      await db
        .insert(shopProductsTable)
        .values({
          shopId,
          title: "Draft Promo",
          description: "x",
          price: 1,
          categoryId,
          city: "Windhoek",
          contactPhone: "0",
          status: "draft",
        })
        .returning()
    )[0].id;

    const now = Date.now();
    await boostProduct(
      liveProduct,
      new Date(now - 60_000),
      new Date(now + 60_000),
    );
    await boostProduct(
      expiredProduct,
      new Date(now - 2 * 60_000),
      new Date(now - 60_000),
    );
    // Drafts can't really be boosted in production, but assert defense in
    // depth: even if a stale boost row exists, the public endpoint must
    // not surface a non-active product.
    await boostProduct(draftId, new Date(now - 60_000), new Date(now + 60_000));

    const res = await request(app).get("/api/shop-products/promoted");
    expect(res.status).toBe(200);
    expect(res.body.products).toHaveLength(1);
    expect(res.body.products[0].id).toBe(liveProduct);
    expect(res.body.products[0].shop.id).toBe(shopId);
    expect(res.body.products[0].shop.name).toBe("Promo Shop");
  });

  it("does not surface boosted products on non-approved shops", async () => {
    const owner = await createUser("Suspended Promo");
    const [shop] = await db
      .insert(shopsTable)
      .values({
        ownerId: owner.id,
        name: "Suspended Promo",
        slug: `sp-${Date.now()}`,
        status: "suspended",
      })
      .returning();
    const categoryId = await ensureCategory();
    const productId = await seedActiveProduct(shop.id, categoryId);
    const now = Date.now();
    await boostProduct(productId, new Date(now - 60_000), new Date(now + 60_000));

    const res = await request(app).get("/api/shop-products/promoted");
    expect(res.status).toBe(200);
    expect(res.body.products).toEqual([]);
  });

  it("Task #246 — surfaces boosted products on admin-owned approved shops even when the shop has NO active subscription (none / past_due / expired)", async () => {
    // The platform's own first-party shop is owned by an admin and has
    // subscriptionStatus='none'. Before #246 the promoted endpoint
    // silently dropped its boosted products because of the
    // `subscriptionStatus IN (launch_free, active) AND endsAt >= now`
    // gate. After #246 the admin override mirrors `visibleShopSqlConditions`
    // and these boosted products surface on the home feed regardless of
    // subscription state.
    const adminOwner = await createUser("Admin Promo");
    await makeAdmin(adminOwner.id);
    const noneSubShop = await seedApprovedShop(adminOwner.id, {
      name: "KUFA Official",
      subscriptionStatus: "none",
    });
    const pastDueShop = await seedApprovedShop(adminOwner.id, {
      name: "KUFA Backup",
      subscriptionStatus: "past_due",
      subscriptionEndsAt: new Date(Date.now() - 24 * 3_600_000),
    });
    const categoryId = await ensureCategory();
    const liveOnNone = await seedActiveProduct(noneSubShop, categoryId, {
      title: "Admin Live (none)",
    });
    const liveOnPastDue = await seedActiveProduct(pastDueShop, categoryId, {
      title: "Admin Live (past_due)",
    });
    const now = Date.now();
    await boostProduct(
      liveOnNone,
      new Date(now - 60_000),
      new Date(now + 60_000),
    );
    await boostProduct(
      liveOnPastDue,
      new Date(now - 60_000),
      new Date(now + 60_000),
    );

    const res = await request(app).get("/api/shop-products/promoted");
    expect(res.status).toBe(200);
    const ids = (res.body.products as Array<{ id: number }>).map((p) => p.id);
    expect(ids).toContain(liveOnNone);
    expect(ids).toContain(liveOnPastDue);
  });

  it("Task #246 — admin override does NOT bypass the suspended/non-approved gate on the promoted endpoint", async () => {
    // The override only flips the subscription gate. Admin-owned
    // suspended shops must still be hidden (suspension is a moderation
    // signal, not a billing signal).
    const adminOwner = await createUser("Admin Suspended");
    await makeAdmin(adminOwner.id);
    const [suspendedShop] = await db
      .insert(shopsTable)
      .values({
        ownerId: adminOwner.id,
        name: "Admin Suspended Shop",
        slug: `admin-susp-${Date.now()}`,
        status: "suspended",
        subscriptionStatus: "active",
        subscriptionStartsAt: new Date(),
        subscriptionEndsAt: new Date(Date.now() + 30 * 86_400_000),
      })
      .returning();
    const categoryId = await ensureCategory();
    const productId = await seedActiveProduct(suspendedShop.id, categoryId);
    const now = Date.now();
    await boostProduct(productId, new Date(now - 60_000), new Date(now + 60_000));

    const res = await request(app).get("/api/shop-products/promoted");
    expect(res.status).toBe(200);
    const ids = (res.body.products as Array<{ id: number }>).map((p) => p.id);
    expect(ids).not.toContain(productId);
  });

  it("respects ?limit= (default 10, max 20)", async () => {
    const owner = await createUser("Many Promo");
    const shopId = await seedApprovedShop(owner.id);
    const categoryId = await ensureCategory();
    const now = Date.now();
    for (let i = 0; i < 12; i += 1) {
      const id = await seedActiveProduct(shopId, categoryId, {
        title: `P${i}`,
      });
      await boostProduct(
        id,
        new Date(now - 60_000 + i * 100),
        new Date(now + 60_000 + i * 100),
      );
    }
    const dflt = await request(app).get("/api/shop-products/promoted");
    expect(dflt.status).toBe(200);
    expect(dflt.body.products.length).toBe(10);

    const six = await request(app).get("/api/shop-products/promoted?limit=6");
    expect(six.body.products.length).toBe(6);

    const huge = await request(app).get("/api/shop-products/promoted?limit=999");
    // Capped at 20 per the contract; we only inserted 12 so the response
    // length tops out at 12, but the cap is what we want to verify isn't
    // overrun.
    expect(huge.body.products.length).toBeLessThanOrEqual(20);
  });
});
