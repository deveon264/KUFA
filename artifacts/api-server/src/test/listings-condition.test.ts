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
const {
  resetMessagingTables,
  createUser,
  ensureCategory,
} = await import("./helpers");

beforeEach(async () => {
  await resetMessagingTables();
});

function basePayload(categoryId: number) {
  return {
    title: "Backyard Chickens",
    description: "Healthy free-range hens, ready for the pot.",
    price: 250,
    categoryId,
    city: "Windhoek",
    images: ["/api/storage/objects/uploads/test-image-1"],
    contactPhone: "+264811234567",
  };
}

describe("POST /api/listings — condition enum", () => {
  // The OpenAPI spec documents the same 9-value enum for listings as
  // for shop products: the original five (new/good/used/fair/poor)
  // plus the four temperature options (fresh/frozen/warm/cold) the
  // mobile UI surfaces for food and livestock listings.
  it.each(["fresh", "frozen", "warm", "cold"] as const)(
    "accepts and round-trips condition=%s end-to-end",
    async (cond) => {
      const user = await createUser("Seller");
      const categoryId = await ensureCategory();

      const create = await request(app)
        .post("/api/listings")
        .set("Authorization", `Bearer ${user.token}`)
        .send({ ...basePayload(categoryId), condition: cond });
      expect(create.status).toBe(201);
      expect(create.body.condition).toBe(cond);

      const fetched = await request(app).get(`/api/listings/${create.body.id}`);
      expect(fetched.status).toBe(200);
      expect(fetched.body.condition).toBe(cond);
    },
  );

  it("rejects a truly unknown condition with 400 listing all 9 valid values", async () => {
    const user = await createUser("Seller");
    const categoryId = await ensureCategory();
    const res = await request(app)
      .post("/api/listings")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ ...basePayload(categoryId), condition: "garbage" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/condition must be one of/);
    for (const v of ["new", "good", "used", "fair", "poor", "fresh", "frozen", "warm", "cold"]) {
      expect(res.body.error).toContain(v);
    }
  });
});

describe("PUT /api/listings/:id — condition enum", () => {
  it("updates condition from `new` to `frozen` and persists", async () => {
    const user = await createUser("Seller");
    const categoryId = await ensureCategory();
    const created = await request(app)
      .post("/api/listings")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ ...basePayload(categoryId), condition: "new" });
    expect(created.status).toBe(201);

    const res = await request(app)
      .put(`/api/listings/${created.body.id}`)
      .set("Authorization", `Bearer ${user.token}`)
      .send({ condition: "frozen" });
    expect(res.status).toBe(200);
    expect(res.body.condition).toBe("frozen");

    const refetched = await request(app).get(`/api/listings/${created.body.id}`);
    expect(refetched.body.condition).toBe("frozen");
  });

  it("rejects an unknown condition on update with 400", async () => {
    const user = await createUser("Seller");
    const categoryId = await ensureCategory();
    const created = await request(app)
      .post("/api/listings")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ ...basePayload(categoryId), condition: "good" });

    const res = await request(app)
      .put(`/api/listings/${created.body.id}`)
      .set("Authorization", `Bearer ${user.token}`)
      .send({ condition: "lukewarm" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/condition must be one of/);
  });
});

describe("GET /api/listings ?condition= — query enum", () => {
  it("filters listings by a temperature condition", async () => {
    const user = await createUser("Seller");
    const categoryId = await ensureCategory();
    await request(app)
      .post("/api/listings")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ ...basePayload(categoryId), title: "Cold cuts", condition: "cold" });
    await request(app)
      .post("/api/listings")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ ...basePayload(categoryId), title: "New helmet", condition: "new" });

    const res = await request(app).get("/api/listings?condition=cold");
    expect(res.status).toBe(200);
    const titles = (res.body.listings as { title: string }[]).map((l) => l.title);
    expect(titles).toContain("Cold cuts");
    expect(titles).not.toContain("New helmet");
  });

  it("rejects an unknown ?condition= value with 400", async () => {
    const res = await request(app).get("/api/listings?condition=garbage");
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/condition must be one of/);
  });
});
