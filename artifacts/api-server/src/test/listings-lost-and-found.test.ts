import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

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
const { resetMessagingTables, createUser, ensureCategory } = await import(
  "./helpers"
);
const { db, categoriesTable, LOST_AND_FOUND_CATEGORY_NAME } = await import(
  "@workspace/db"
);

beforeEach(async () => {
  await resetMessagingTables();
});

async function ensureLostAndFoundCategory(): Promise<number> {
  const [row] = await db
    .insert(categoriesTable)
    .values({
      name: LOST_AND_FOUND_CATEGORY_NAME,
      icon: "map-marker-question",
      iconSet: "mci",
    })
    .returning();
  return row.id;
}

function basePayload(categoryId: number) {
  return {
    title: "Lost wallet near the market",
    description: "Brown leather wallet, please return.",
    categoryId,
    city: "Windhoek",
    images: ["/api/storage/objects/uploads/test-image-1"],
    contactPhone: "+264811234567",
  };
}

describe("POST /api/listings — Lost & Found price is optional, required elsewhere", () => {
  it("creates a Lost & Found listing with no price and persists null", async () => {
    const user = await createUser("Finder");
    const categoryId = await ensureLostAndFoundCategory();

    const res = await request(app)
      .post("/api/listings")
      .set("Authorization", `Bearer ${user.token}`)
      .send(basePayload(categoryId));

    expect(res.status).toBe(201);
    expect(res.body.price).toBeNull();

    const fetched = await request(app).get(`/api/listings/${res.body.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.price).toBeNull();
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["empty string", ""],
    ["non-numeric", "abc"],
  ])(
    "rejects a non–Lost & Found listing with %s price (400)",
    async (_label, priceValue) => {
      const user = await createUser("Seller");
      const categoryId = await ensureCategory();

      const res = await request(app)
        .post("/api/listings")
        .set("Authorization", `Bearer ${user.token}`)
        .send({ ...basePayload(categoryId), price: priceValue });

      expect(res.status).toBe(400);
    },
  );

  it("still creates a normal priced listing for a regular category", async () => {
    const user = await createUser("Seller");
    const categoryId = await ensureCategory();

    const res = await request(app)
      .post("/api/listings")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ ...basePayload(categoryId), price: 250 });

    expect(res.status).toBe(201);
    expect(res.body.price).toBe(250);
  });
});

describe("PUT /api/listings/:id — Lost & Found price clearing", () => {
  it("clears the price to null on a Lost & Found listing when price:null is sent", async () => {
    const user = await createUser("Finder");
    const categoryId = await ensureLostAndFoundCategory();

    // Seed a row that happens to carry a price, then clear it.
    const created = await request(app)
      .post("/api/listings")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ ...basePayload(categoryId), price: 99 });
    expect(created.status).toBe(201);
    expect(created.body.price).toBe(99);

    const res = await request(app)
      .put(`/api/listings/${created.body.id}`)
      .set("Authorization", `Bearer ${user.token}`)
      .send({ price: null });

    expect(res.status).toBe(200);
    expect(res.body.price).toBeNull();

    const refetched = await request(app).get(`/api/listings/${created.body.id}`);
    expect(refetched.body.price).toBeNull();
  });

  it("rejects clearing the price on a non–Lost & Found listing (400)", async () => {
    const user = await createUser("Seller");
    const categoryId = await ensureCategory();

    const created = await request(app)
      .post("/api/listings")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ ...basePayload(categoryId), price: 250 });
    expect(created.status).toBe(201);

    const res = await request(app)
      .put(`/api/listings/${created.body.id}`)
      .set("Authorization", `Bearer ${user.token}`)
      .send({ price: null });

    expect(res.status).toBe(400);

    const refetched = await request(app).get(`/api/listings/${created.body.id}`);
    expect(refetched.body.price).toBe(250);
  });

  it("rejects a non-numeric price on update (400, no NaN persisted)", async () => {
    const user = await createUser("Seller");
    const categoryId = await ensureCategory();

    const created = await request(app)
      .post("/api/listings")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ ...basePayload(categoryId), price: 250 });
    expect(created.status).toBe(201);

    const res = await request(app)
      .put(`/api/listings/${created.body.id}`)
      .set("Authorization", `Bearer ${user.token}`)
      .send({ price: "not-a-number" });

    expect(res.status).toBe(400);

    const refetched = await request(app).get(`/api/listings/${created.body.id}`);
    expect(refetched.body.price).toBe(250);
  });
});

describe("GET /listing/:id — share/og-tag page renders sensible price text", () => {
  it('shows "Lost & Found" (escaped) and no currency for a null-price listing', async () => {
    const user = await createUser("Finder");
    const categoryId = await ensureLostAndFoundCategory();

    const created = await request(app)
      .post("/api/listings")
      .set("Authorization", `Bearer ${user.token}`)
      .send(basePayload(categoryId));
    expect(created.status).toBe(201);
    expect(created.body.price).toBeNull();

    const res = await request(app).get(`/listing/${created.body.id}`);

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/html/);
    // "Lost & Found" is HTML-escaped to "Lost &amp; Found".
    expect(res.text).toMatch(/Lost &amp; Found/);
    // No currency price should appear anywhere for a Lost & Found listing.
    expect(res.text).not.toMatch(/N\$/);
    // og:title combines the title with the Lost & Found label.
    expect(res.text).toContain(
      `<meta property="og:title" content="Lost wallet near the market — Lost &amp; Found" />`,
    );
  });

  it("shows the formatted currency price for a normally-priced listing", async () => {
    const user = await createUser("Seller");
    const categoryId = await ensureCategory();

    const created = await request(app)
      .post("/api/listings")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ ...basePayload(categoryId), price: 250 });
    expect(created.status).toBe(201);
    expect(created.body.price).toBe(250);

    const res = await request(app).get(`/listing/${created.body.id}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain("N$250");
    expect(res.text).not.toMatch(/Lost &amp; Found/);
  });
});
