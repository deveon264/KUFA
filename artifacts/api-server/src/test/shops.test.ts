import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";

// No realtime mocks needed: shops endpoints don't broadcast, but importing
// these mocks once keeps the route module's import graph identical to the
// production server (it pulls in messages too) and avoids surprises when
// shop-product Phase 3 starts firing notifications.
import { vi } from "vitest";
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
  makeAdmin,
  seedApprovedShop,
} = await import("./helpers");

beforeAll(() => {
  // app is loaded once
});

beforeEach(async () => {
  await resetMessagingTables();
});

describe("GET /api/shops/me", () => {
  it("returns { shop: null } for an authenticated user with no shop", async () => {
    const user = await createUser("Alice");
    const res = await request(app)
      .get("/api/shops/me")
      .set("Authorization", `Bearer ${user.token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ shop: null });
  });

  it("returns 401 when no auth header is provided", async () => {
    const res = await request(app).get("/api/shops/me");
    expect(res.status).toBe(401);
  });

  it("returns the caller's shop after they apply", async () => {
    const user = await createUser("Alice");
    await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ name: "Alice's Antiques", bio: "Vintage finds", city: "Windhoek" });

    const res = await request(app)
      .get("/api/shops/me")
      .set("Authorization", `Bearer ${user.token}`);
    expect(res.status).toBe(200);
    expect(res.body.shop).toMatchObject({
      ownerId: user.id,
      name: "Alice's Antiques",
      status: "pending",
      subscriptionStatus: "none",
    });
    expect(res.body.shop.slug).toMatch(/^alice-s-antiques/);
  });
});

describe("POST /api/shops/apply", () => {
  it("creates a pending shop with a unique slug derived from the name", async () => {
    const u1 = await createUser("Alice");
    const u2 = await createUser("Bob");

    const r1 = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${u1.token}`)
      .send({ name: "Curio Box" });
    expect(r1.status).toBe(201);
    expect(r1.body.slug).toBe("curio-box");
    expect(r1.body.status).toBe("pending");

    // Same display name from a different user must collide-resolve, not 500.
    const r2 = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${u2.token}`)
      .send({ name: "Curio Box" });
    expect(r2.status).toBe(201);
    expect(r2.body.slug).toBe("curio-box-2");
  });

  it("rejects a second application from the same user with 409", async () => {
    const user = await createUser("Alice");
    const ok = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ name: "First Try" });
    expect(ok.status).toBe(201);

    const dup = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ name: "Second Try" });
    expect(dup.status).toBe(409);
  });

  it("rejects names shorter than 2 chars or longer than 80 chars with 400", async () => {
    const user = await createUser("Alice");
    const tooShort = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ name: "A" });
    expect(tooShort.status).toBe(400);

    const tooLong = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ name: "x".repeat(81) });
    expect(tooLong.status).toBe(400);
  });
});

describe("PATCH /api/shops/me — resubmission loop", () => {
  it("flips a rejected shop back to pending and clears the rejection reason", async () => {
    const user = await createUser("Alice");
    const admin = await createUser("Admin");
    await makeAdmin(admin.id);

    const apply = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ name: "Alice's Antiques" });
    const shopId = apply.body.id;

    await request(app)
      .post(`/api/admin/shops/${shopId}/reject`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ reason: "Logo is too low-resolution." })
      .expect(200);

    // Sanity: the user sees the rejection note.
    const beforeEdit = await request(app)
      .get("/api/shops/me")
      .set("Authorization", `Bearer ${user.token}`);
    expect(beforeEdit.body.shop.status).toBe("rejected");
    expect(beforeEdit.body.shop.rejectionReason).toBe(
      "Logo is too low-resolution.",
    );

    const edit = await request(app)
      .patch("/api/shops/me")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ logoUrl: "https://example.com/new-logo.png" });
    expect(edit.status).toBe(200);
    expect(edit.body.status).toBe("pending");
    expect(edit.body.rejectionReason).toBeNull();
    expect(edit.body.logoUrl).toBe("https://example.com/new-logo.png");
  });

  it("returns 403 when trying to edit an approved shop", async () => {
    const user = await createUser("Alice");
    await seedApprovedShop(user.id);
    const res = await request(app)
      .patch("/api/shops/me")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ bio: "new bio" });
    expect(res.status).toBe(403);
  });
});

describe("Admin endpoints", () => {
  it("requires an admin: a regular user gets 403 from /admin/shops", async () => {
    const user = await createUser("Alice");
    const res = await request(app)
      .get("/api/admin/shops")
      .set("Authorization", `Bearer ${user.token}`);
    expect(res.status).toBe(403);
  });

  it("admin can list pending shops, approve, and the approved shop receives launch_free when fewer than 6 are approved", async () => {
    const admin = await createUser("Admin");
    await makeAdmin(admin.id);

    // Seed 3 already-approved shops so this shop becomes the 4th — still
    // inside the 6-shop launch window per `LAUNCH_FREE_SHOP_LIMIT`.
    for (let i = 0; i < 3; i++) {
      const owner = await createUser(`Existing ${i}`);
      await seedApprovedShop(owner.id, {
        name: `Existing ${i}`,
        slug: `existing-${i}`,
      });
    }

    const applicant = await createUser("Newcomer");
    const apply = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${applicant.token}`)
      .send({ name: "Newcomer Goods" });
    const shopId = apply.body.id;

    const list = await request(app)
      .get("/api/admin/shops?status=pending")
      .set("Authorization", `Bearer ${admin.token}`);
    expect(list.status).toBe(200);
    expect(list.body.shops).toHaveLength(1);
    expect(list.body.shops[0].id).toBe(shopId);

    const approve = await request(app)
      .post(`/api/admin/shops/${shopId}/approve`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send();
    expect(approve.status).toBe(200);
    expect(approve.body.status).toBe("approved");
    expect(approve.body.subscriptionStatus).toBe("launch_free");
    expect(approve.body.subscriptionStartsAt).toBeTruthy();
    expect(approve.body.subscriptionEndsAt).toBeTruthy();
    // 90-day window → end - start should be ~90 days.
    const start = new Date(approve.body.subscriptionStartsAt).getTime();
    const end = new Date(approve.body.subscriptionEndsAt).getTime();
    const days = (end - start) / (1000 * 60 * 60 * 24);
    expect(days).toBeGreaterThan(89);
    expect(days).toBeLessThan(91);
  });

  it("does NOT stamp launch_free on the 7th approved shop", async () => {
    const admin = await createUser("Admin");
    await makeAdmin(admin.id);

    // Seed 6 already-approved shops, exhausting the launch window.
    for (let i = 0; i < 6; i++) {
      const owner = await createUser(`Founder ${i}`);
      await seedApprovedShop(owner.id, {
        name: `Founder ${i}`,
        slug: `founder-${i}`,
      });
    }

    const applicant = await createUser("Latecomer");
    const apply = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${applicant.token}`)
      .send({ name: "Latecomer Goods" });
    const approve = await request(app)
      .post(`/api/admin/shops/${apply.body.id}/approve`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send();
    expect(approve.status).toBe(200);
    expect(approve.body.status).toBe("approved");
    expect(approve.body.subscriptionStatus).toBe("none");
    expect(approve.body.subscriptionStartsAt).toBeNull();
  });

  it("rejects a shop with a reason and returns 400 when the reason is missing", async () => {
    const admin = await createUser("Admin");
    await makeAdmin(admin.id);
    const applicant = await createUser("Alice");
    const apply = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${applicant.token}`)
      .send({ name: "Alice's Antiques" });

    const noReason = await request(app)
      .post(`/api/admin/shops/${apply.body.id}/reject`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({});
    expect(noReason.status).toBe(400);

    const ok = await request(app)
      .post(`/api/admin/shops/${apply.body.id}/reject`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ reason: "Bio is too short." });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe("rejected");
    expect(ok.body.rejectionReason).toBe("Bio is too short.");
  });

  it("suspends an approved shop", async () => {
    const admin = await createUser("Admin");
    await makeAdmin(admin.id);
    const owner = await createUser("Alice");
    const shopId = await seedApprovedShop(owner.id);

    const res = await request(app)
      .post(`/api/admin/shops/${shopId}/suspend`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send();
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("suspended");
  });
});

describe("Admin subscription override (Phase 5)", () => {
  it("rejects non-admin callers with 403", async () => {
    const owner = await createUser("Owner");
    const shopId = await seedApprovedShop(owner.id);
    const res = await request(app)
      .post(`/api/admin/shops/${shopId}/subscription`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ status: "active" });
    expect(res.status).toBe(403);
  });

  it("returns 404 for an unknown shop id", async () => {
    const admin = await createUser("Admin");
    await makeAdmin(admin.id);
    const res = await request(app)
      .post(`/api/admin/shops/9999999/subscription`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ status: "active" });
    expect(res.status).toBe(404);
  });

  it("validates the body — missing/invalid status returns 400", async () => {
    const admin = await createUser("Admin");
    await makeAdmin(admin.id);
    const owner = await createUser("Owner");
    const shopId = await seedApprovedShop(owner.id);
    const bad = await request(app)
      .post(`/api/admin/shops/${shopId}/subscription`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ status: "lol_not_real" });
    expect(bad.status).toBe(400);
  });

  it("sets status='active' with a +30-day default window", async () => {
    const admin = await createUser("Admin");
    await makeAdmin(admin.id);
    const owner = await createUser("Owner");
    const shopId = await seedApprovedShop(owner.id);

    const res = await request(app)
      .post(`/api/admin/shops/${shopId}/subscription`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ status: "active" });
    expect(res.status).toBe(200);
    expect(res.body.subscriptionStatus).toBe("active");
    const start = new Date(res.body.subscriptionStartsAt).getTime();
    const end = new Date(res.body.subscriptionEndsAt).getTime();
    const days = (end - start) / (1000 * 60 * 60 * 24);
    expect(days).toBeGreaterThan(29.5);
    expect(days).toBeLessThan(30.5);
  });

  it("sets status='launch_free' with a +90-day default window", async () => {
    const admin = await createUser("Admin");
    await makeAdmin(admin.id);
    const owner = await createUser("Owner");
    const shopId = await seedApprovedShop(owner.id, {
      subscriptionStatus: "none",
      subscriptionStartsAt: null,
      subscriptionEndsAt: null,
    });

    const res = await request(app)
      .post(`/api/admin/shops/${shopId}/subscription`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ status: "launch_free" });
    expect(res.status).toBe(200);
    expect(res.body.subscriptionStatus).toBe("launch_free");
    const start = new Date(res.body.subscriptionStartsAt).getTime();
    const end = new Date(res.body.subscriptionEndsAt).getTime();
    const days = (end - start) / (1000 * 60 * 60 * 24);
    expect(days).toBeGreaterThan(89.5);
    expect(days).toBeLessThan(90.5);
  });

  it("status='none' clears both timestamps", async () => {
    const admin = await createUser("Admin");
    await makeAdmin(admin.id);
    const owner = await createUser("Owner");
    const shopId = await seedApprovedShop(owner.id);

    const res = await request(app)
      .post(`/api/admin/shops/${shopId}/subscription`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ status: "none" });
    expect(res.status).toBe(200);
    expect(res.body.subscriptionStatus).toBe("none");
    expect(res.body.subscriptionStartsAt).toBeNull();
    expect(res.body.subscriptionEndsAt).toBeNull();
  });

  it("respects explicit startsAt / endsAt overrides", async () => {
    const admin = await createUser("Admin");
    await makeAdmin(admin.id);
    const owner = await createUser("Owner");
    const shopId = await seedApprovedShop(owner.id);

    const startsAt = new Date("2026-01-01T00:00:00Z").toISOString();
    const endsAt = new Date("2026-02-01T00:00:00Z").toISOString();
    const res = await request(app)
      .post(`/api/admin/shops/${shopId}/subscription`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ status: "active", startsAt, endsAt });
    expect(res.status).toBe(200);
    expect(new Date(res.body.subscriptionStartsAt).toISOString()).toBe(startsAt);
    expect(new Date(res.body.subscriptionEndsAt).toISOString()).toBe(endsAt);
  });

  it("setting status='past_due' makes the shop disappear from the public directory", async () => {
    const admin = await createUser("Admin");
    await makeAdmin(admin.id);
    const owner = await createUser("Owner");
    const shopId = await seedApprovedShop(owner.id);

    const before = await request(app).get("/api/shops");
    expect(before.body.shops.map((s: { id: number }) => s.id)).toContain(
      shopId,
    );

    await request(app)
      .post(`/api/admin/shops/${shopId}/subscription`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ status: "past_due" });

    const after = await request(app).get("/api/shops");
    expect(after.body.shops.map((s: { id: number }) => s.id)).not.toContain(
      shopId,
    );
  });
});
