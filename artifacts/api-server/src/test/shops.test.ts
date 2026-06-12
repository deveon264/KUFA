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

/**
 * Task #238 — Building the full vendor-registration payload by hand at every
 * call site would drown the suite in noise, and getting one field wrong
 * silently turns "this test asserts the route's business logic" into "this
 * test asserts the validator." Funnel everything through this helper so a
 * future schema tweak (e.g. add a `vendorPhone` requirement) only updates
 * the helper.
 */
function validApplyPayload(
  name: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  // Use a date well inside the future so this helper survives the suite
  // running on a slow CI box where the +1y could otherwise straddle a
  // leap-second boundary.
  const tinExpiresAt = new Date(
    Date.now() + 365 * 24 * 60 * 60 * 1000,
  ).toISOString();
  return {
    name,
    vendorFirstName: "Vendor",
    vendorLastName: "Tester",
    shopAddress: "1 Test Street, Windhoek",
    tinNumber: "TIN-12345",
    tinExpiresAt,
    tinCertUrl: "/api/storage/objects/uploads/test-cert",
    tinCertMime: "application/pdf",
    agreedToTerms: true,
    ...overrides,
  };
}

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
      .send(
        validApplyPayload("Alice's Antiques", {
          bio: "Vintage finds",
          city: "Windhoek",
        }),
      );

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

// Task #265 — the Profile-tab picker needs a deterministic owned-list
// endpoint. Pin the contract here so a future refactor can't reduce it
// back to the legacy "latest only" behaviour and silently break the
// multi-shop chooser for admins.
describe("GET /api/shops/me/all", () => {
  it("requires authentication", async () => {
    const res = await request(app).get("/api/shops/me/all");
    expect(res.status).toBe(401);
  });

  it("returns an empty array for a user with no shops", async () => {
    const user = await createUser("Alice");
    const res = await request(app)
      .get("/api/shops/me/all")
      .set("Authorization", `Bearer ${user.token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ shops: [] });
  });

  it("returns the single owned shop for non-admin owners", async () => {
    const user = await createUser("Owner");
    const apply = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${user.token}`)
      .send(validApplyPayload("Solo Shop"));
    expect(apply.status).toBe(201);

    const res = await request(app)
      .get("/api/shops/me/all")
      .set("Authorization", `Bearer ${user.token}`);
    expect(res.status).toBe(200);
    expect(res.body.shops).toHaveLength(1);
    expect(res.body.shops[0]).toMatchObject({
      id: apply.body.id,
      name: "Solo Shop",
      ownerId: user.id,
    });
  });

  it("returns every owned shop for an admin, newest first", async () => {
    const adminUser = await createUser("Admin");
    await makeAdmin(adminUser.id);

    const first = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${adminUser.token}`)
      .send(validApplyPayload("Brand One"));
    const second = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${adminUser.token}`)
      .send(validApplyPayload("Brand Two"));
    const third = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${adminUser.token}`)
      .send(validApplyPayload("Brand Three"));
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(third.status).toBe(201);

    const res = await request(app)
      .get("/api/shops/me/all")
      .set("Authorization", `Bearer ${adminUser.token}`);
    expect(res.status).toBe(200);
    expect(res.body.shops).toHaveLength(3);
    // Newest first — picker shows "Brand Three" at the top.
    expect(res.body.shops.map((s: { name: string }) => s.name)).toEqual([
      "Brand Three",
      "Brand Two",
      "Brand One",
    ]);
    // ownerIsAdmin is stamped on every row so the mobile client can
    // reuse the existing visibility badge logic without a re-fetch.
    for (const shop of res.body.shops) {
      expect(shop.ownerIsAdmin).toBe(true);
      expect(shop.ownerId).toBe(adminUser.id);
    }
  });

  it("never leaks shops owned by other users", async () => {
    const owner = await createUser("Owner");
    await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(validApplyPayload("Owner Shop"))
      .expect(201);

    const stranger = await createUser("Stranger");
    const res = await request(app)
      .get("/api/shops/me/all")
      .set("Authorization", `Bearer ${stranger.token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ shops: [] });
  });
});

describe("POST /api/shops/apply", () => {
  it("creates a pending shop with a unique slug derived from the name", async () => {
    const u1 = await createUser("Alice");
    const u2 = await createUser("Bob");

    const r1 = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${u1.token}`)
      .send(validApplyPayload("Curio Box"));
    expect(r1.status).toBe(201);
    expect(r1.body.slug).toBe("curio-box");
    expect(r1.body.status).toBe("pending");

    // Same display name from a different user must collide-resolve, not 500.
    const r2 = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${u2.token}`)
      .send(validApplyPayload("Curio Box"));
    expect(r2.status).toBe(201);
    expect(r2.body.slug).toBe("curio-box-2");
  });

  it("rejects a second application from the same user with 409", async () => {
    const user = await createUser("Alice");
    const ok = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${user.token}`)
      .send(validApplyPayload("First Try"));
    expect(ok.status).toBe(201);

    const dup = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${user.token}`)
      .send(validApplyPayload("Second Try"));
    expect(dup.status).toBe(409);
  });

  // Task #256 — admins are exempt from the one-shop-per-user cap so they
  // can run several brands themselves. Both applications must succeed,
  // each must produce a distinct shop row owned by the admin, and
  // GET /shops/me must deterministically return the MOST RECENT one (so
  // the mobile dashboard doesn't flap between shops on every load).
  it("lets an admin submit multiple applications and returns their most recent shop from /shops/me", async () => {
    const adminUser = await createUser("Admin");
    await makeAdmin(adminUser.id);

    const first = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${adminUser.token}`)
      .send(validApplyPayload("Admin Brand One"));
    expect(first.status).toBe(201);

    const second = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${adminUser.token}`)
      .send(validApplyPayload("Admin Brand Two"));
    expect(second.status).toBe(201);

    expect(second.body.id).not.toBe(first.body.id);
    expect(second.body.ownerId).toBe(adminUser.id);
    expect(first.body.ownerId).toBe(adminUser.id);

    const me = await request(app)
      .get("/api/shops/me")
      .set("Authorization", `Bearer ${adminUser.token}`);
    expect(me.status).toBe(200);
    expect(me.body.shop?.id).toBe(second.body.id);
    expect(me.body.shop?.name).toBe("Admin Brand Two");
  });

  it("rejects names shorter than 2 chars or longer than 80 chars with 400", async () => {
    const user = await createUser("Alice");
    const tooShort = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${user.token}`)
      .send(validApplyPayload("A"));
    expect(tooShort.status).toBe(400);

    const tooLong = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${user.token}`)
      .send(validApplyPayload("x".repeat(81)));
    expect(tooLong.status).toBe(400);
  });

  // ─── Task #238 — vendor / TIN compliance fields ────────────────────────────

  it("persists the full vendor identity + TIN fields on apply, and stamps termsAcceptedAt", async () => {
    const user = await createUser("Alice");
    const tinExpiresAt = new Date(
      Date.now() + 365 * 24 * 60 * 60 * 1000,
    ).toISOString();
    const res = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${user.token}`)
      .send(
        validApplyPayload("Alice's Antiques", {
          vendorFirstName: "Alice",
          vendorLastName: "Mwananyemba",
          vendorImageUrl: "/api/storage/objects/uploads/vendor-headshot",
          shopAddress: "5 Independence Ave, Windhoek",
          tinNumber: "TIN-77-2026",
          tinExpiresAt,
          tinCertUrl: "/api/storage/objects/uploads/cert-12345",
          tinCertMime: "application/pdf",
        }),
      );
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      vendorFirstName: "Alice",
      vendorLastName: "Mwananyemba",
      vendorImageUrl: "/api/storage/objects/uploads/vendor-headshot",
      shopAddress: "5 Independence Ave, Windhoek",
      tinNumber: "TIN-77-2026",
      tinCertUrl: "/api/storage/objects/uploads/cert-12345",
      tinCertMime: "application/pdf",
    });
    expect(new Date(res.body.tinExpiresAt).toISOString()).toBe(tinExpiresAt);
    expect(res.body.termsAcceptedAt).toBeTruthy();
    expect(
      Date.now() - new Date(res.body.termsAcceptedAt).getTime(),
    ).toBeLessThan(60_000);
  });

  it("rejects a missing required vendor field with 400 (no shop is created)", async () => {
    const user = await createUser("Alice");
    const payload = validApplyPayload("Alice's Antiques");
    delete (payload as Record<string, unknown>).vendorFirstName;
    const res = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${user.token}`)
      .send(payload);
    expect(res.status).toBe(400);
    expect(typeof res.body.error).toBe("string");
    expect(res.body.error.toLowerCase()).toContain("vendorfirstname");

    // Verify no row was inserted as a side-effect of the failed validation.
    const me = await request(app)
      .get("/api/shops/me")
      .set("Authorization", `Bearer ${user.token}`);
    expect(me.body).toEqual({ shop: null });
  });

  it("rejects agreedToTerms !== true with 400", async () => {
    const user = await createUser("Alice");
    const res = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${user.token}`)
      .send(validApplyPayload("Alice's Antiques", { agreedToTerms: false }));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/agreedToTerms/i);
  });

  it("rejects a tinExpiresAt in the past with 400", async () => {
    const user = await createUser("Alice");
    const past = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const res = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${user.token}`)
      .send(validApplyPayload("Alice's Antiques", { tinExpiresAt: past }));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/tinExpiresAt/);
  });
});

// Task #264 — admins own multiple shops (Task #256). Tapping "Manage shop"
// on a specific storefront must open THAT shop's dashboard, not the most
// recently created one. The fix wires an optional `?shopId=` through
// GET /shops/me and PATCH /shops/me; these tests pin down the new
// contract end-to-end so a future refactor can't silently regress to
// the "always latest" behaviour.
describe("Owner-scoped shopId on /shops/me (Task #264)", () => {
  it("GET /shops/me?shopId=N returns the requested owned shop, not the latest", async () => {
    const adminUser = await createUser("Admin");
    await makeAdmin(adminUser.id);

    const first = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${adminUser.token}`)
      .send(validApplyPayload("Brand One"));
    expect(first.status).toBe(201);

    const second = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${adminUser.token}`)
      .send(validApplyPayload("Brand Two"));
    expect(second.status).toBe(201);
    expect(second.body.id).not.toBe(first.body.id);

    // No shopId → most recent (existing behaviour preserved).
    const latest = await request(app)
      .get("/api/shops/me")
      .set("Authorization", `Bearer ${adminUser.token}`);
    expect(latest.status).toBe(200);
    expect(latest.body.shop?.id).toBe(second.body.id);

    // shopId=first.id → the EARLIER shop, not the latest.
    const pinnedFirst = await request(app)
      .get(`/api/shops/me?shopId=${first.body.id}`)
      .set("Authorization", `Bearer ${adminUser.token}`);
    expect(pinnedFirst.status).toBe(200);
    expect(pinnedFirst.body.shop?.id).toBe(first.body.id);
    expect(pinnedFirst.body.shop?.name).toBe("Brand One");

    // shopId=second.id round-trips too.
    const pinnedSecond = await request(app)
      .get(`/api/shops/me?shopId=${second.body.id}`)
      .set("Authorization", `Bearer ${adminUser.token}`);
    expect(pinnedSecond.status).toBe(200);
    expect(pinnedSecond.body.shop?.id).toBe(second.body.id);
  });

  it("GET /shops/me?shopId=N returns null when the caller does not own that shop (no fallback)", async () => {
    // Falling back to "the caller's latest shop" when the id doesn't
    // match would re-introduce the original Task #264 bug — assert
    // the strict null contract spelled out in the OpenAPI docs.
    const owner = await createUser("Owner");
    const apply = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(validApplyPayload("Owner Shop"));
    expect(apply.status).toBe(201);

    const stranger = await createUser("Stranger");
    const strangerApply = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${stranger.token}`)
      .send(validApplyPayload("Stranger Shop"));
    expect(strangerApply.status).toBe(201);

    const res = await request(app)
      .get(`/api/shops/me?shopId=${apply.body.id}`)
      .set("Authorization", `Bearer ${stranger.token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ shop: null });
  });

  it("GET /shops/me?shopId=bogus returns 400", async () => {
    const user = await createUser("Alice");
    const res = await request(app)
      .get("/api/shops/me?shopId=not-a-number")
      .set("Authorization", `Bearer ${user.token}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/shopId/);
  });

  it("PATCH /shops/me?shopId=N edits the requested shop, not the latest", async () => {
    const adminUser = await createUser("Admin");
    await makeAdmin(adminUser.id);

    const first = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${adminUser.token}`)
      .send(validApplyPayload("Brand One"));
    const second = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${adminUser.token}`)
      .send(validApplyPayload("Brand Two"));
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    // Both are pending → name is in the editable allow-list.
    const edit = await request(app)
      .patch(`/api/shops/me?shopId=${first.body.id}`)
      .set("Authorization", `Bearer ${adminUser.token}`)
      .send({ name: "Brand One Renamed" });
    expect(edit.status).toBe(200);
    expect(edit.body.id).toBe(first.body.id);
    expect(edit.body.name).toBe("Brand One Renamed");

    // Verify storefront B is untouched.
    const checkSecond = await request(app)
      .get(`/api/shops/me?shopId=${second.body.id}`)
      .set("Authorization", `Bearer ${adminUser.token}`);
    expect(checkSecond.body.shop?.name).toBe("Brand Two");
  });

  it("PATCH /shops/me?shopId=N for a shop the caller does not own returns 404", async () => {
    const owner = await createUser("Owner");
    const apply = await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(validApplyPayload("Owner Shop"));
    expect(apply.status).toBe(201);

    const stranger = await createUser("Stranger");
    await request(app)
      .post("/api/shops/apply")
      .set("Authorization", `Bearer ${stranger.token}`)
      .send(validApplyPayload("Stranger Shop"))
      .expect(201);

    const res = await request(app)
      .patch(`/api/shops/me?shopId=${apply.body.id}`)
      .set("Authorization", `Bearer ${stranger.token}`)
      .send({ name: "Hijacked" });
    expect(res.status).toBe(404);

    // And the original shop name is unchanged.
    const check = await request(app)
      .get(`/api/shops/me?shopId=${apply.body.id}`)
      .set("Authorization", `Bearer ${owner.token}`);
    expect(check.body.shop?.name).toBe("Owner Shop");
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
      .send(validApplyPayload("Alice's Antiques"));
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

  it("returns 403 when an approved shop tries to edit a non-bio field", async () => {
    // Approved shops can only PATCH bio; non-bio mutations still 403.
    const user = await createUser("Alice");
    await seedApprovedShop(user.id);
    const res = await request(app)
      .patch("/api/shops/me")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ name: "Renamed Shop" });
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

  // Task #243 — the admin shop review detail screen calls
  // GET /api/admin/shops/:id to get the freshest projection of a single
  // application (queue rows can go stale between fetch and tap). These
  // tests pin down the auth gate, 404 behaviour, and that every Task #238
  // vendor / TIN field flows through `formatShop` to the response.
  describe("GET /admin/shops/:id", () => {
    it("returns 401 when no auth header is provided", async () => {
      const res = await request(app).get("/api/admin/shops/1");
      expect(res.status).toBe(401);
    });

    it("returns 403 for a non-admin user", async () => {
      const admin = await createUser("Admin");
      await makeAdmin(admin.id);
      const applicant = await createUser("Alice");
      const apply = await request(app)
        .post("/api/shops/apply")
        .set("Authorization", `Bearer ${applicant.token}`)
        .send(validApplyPayload("Alice's Antiques"));
      const shopId = apply.body.id;

      const intruder = await createUser("Mallory");
      const res = await request(app)
        .get(`/api/admin/shops/${shopId}`)
        .set("Authorization", `Bearer ${intruder.token}`);
      expect(res.status).toBe(403);
    });

    it("returns 404 for an unknown shop id", async () => {
      const admin = await createUser("Admin");
      await makeAdmin(admin.id);
      const res = await request(app)
        .get("/api/admin/shops/9999999")
        .set("Authorization", `Bearer ${admin.token}`);
      expect(res.status).toBe(404);
    });

    it("returns the full vendor + TIN projection for an admin", async () => {
      const admin = await createUser("Admin");
      await makeAdmin(admin.id);

      const applicant = await createUser("Alice");
      const tinExpiresAt = new Date(
        Date.now() + 365 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const apply = await request(app)
        .post("/api/shops/apply")
        .set("Authorization", `Bearer ${applicant.token}`)
        .send(
          validApplyPayload("Alice's Antiques", {
            vendorFirstName: "Alice",
            vendorLastName: "Quinn",
            shopAddress: "42 Curio Lane, Windhoek",
            tinNumber: "TIN-A-42",
            tinExpiresAt,
            tinCertUrl: "/api/storage/objects/uploads/cert-a-42",
            tinCertMime: "application/pdf",
          }),
        );
      const shopId = apply.body.id;

      const res = await request(app)
        .get(`/api/admin/shops/${shopId}`)
        .set("Authorization", `Bearer ${admin.token}`);
      expect(res.status).toBe(200);
      // Main's `adminGetShopById` (Task #239) wraps the row in
      // `{ shop, owner }` rather than returning the raw shop projection.
      // Assert the Task #238 vendor + TIN fields land on `shop.*`.
      expect(res.body.shop).toMatchObject({
        id: shopId,
        ownerId: applicant.id,
        name: "Alice's Antiques",
        status: "pending",
        vendorFirstName: "Alice",
        vendorLastName: "Quinn",
        shopAddress: "42 Curio Lane, Windhoek",
        tinNumber: "TIN-A-42",
        tinCertUrl: "/api/storage/objects/uploads/cert-a-42",
        tinCertMime: "application/pdf",
      });
      expect(res.body.shop.tinExpiresAt).toBeTruthy();
      expect(typeof res.body.shop.termsAcceptedAt).toBe("string");
      // The owner side-channel (Task #239) carries the PII the admin
      // needs to contact the applicant; sanity-check it's populated.
      expect(res.body.owner).toMatchObject({
        id: applicant.id,
        name: "Alice",
      });
      expect(typeof res.body.owner.email).toBe("string");
    });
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
      .send(validApplyPayload("Newcomer Goods"));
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
      .send(validApplyPayload("Latecomer Goods"));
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
      .send(validApplyPayload("Alice's Antiques"));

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

  // Task #248 — every approve/reject/suspend writes a row to
  // `shop_review_events`, and `GET /admin/shops/:id` returns those rows
  // newest-first with the actor's display name and (for reject) the
  // reason. This block covers the happy path end-to-end.
  describe("Review history audit trail (Task #248)", () => {
    it("records reject + approve actions with actor and reason, returned newest-first", async () => {
      const admin = await createUser("Admin");
      await makeAdmin(admin.id);
      const applicant = await createUser("Alice");
      const apply = await request(app)
        .post("/api/shops/apply")
        .set("Authorization", `Bearer ${applicant.token}`)
        .send(validApplyPayload("Alice's Antiques"));
      const shopId = apply.body.id;

      await request(app)
        .post(`/api/admin/shops/${shopId}/reject`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send({ reason: "Logo too small." })
        .expect(200);

      // Bring the shop back to pending and approve it so the trail has
      // two rows in a known order.
      await request(app)
        .patch("/api/shops/me")
        .set("Authorization", `Bearer ${applicant.token}`)
        .send({ logoUrl: "https://example.com/new-logo.png" })
        .expect(200);
      await request(app)
        .post(`/api/admin/shops/${shopId}/approve`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send()
        .expect(200);

      const detail = await request(app)
        .get(`/api/admin/shops/${shopId}`)
        .set("Authorization", `Bearer ${admin.token}`);
      expect(detail.status).toBe(200);
      expect(Array.isArray(detail.body.events)).toBe(true);
      expect(detail.body.events).toHaveLength(2);
      // Newest-first: approve sits at index 0.
      expect(detail.body.events[0]).toMatchObject({
        action: "approve",
        actorId: admin.id,
        actorName: "Admin",
        reason: null,
      });
      expect(detail.body.events[1]).toMatchObject({
        action: "reject",
        actorId: admin.id,
        actorName: "Admin",
        reason: "Logo too small.",
      });
      expect(typeof detail.body.events[0].createdAt).toBe("string");
    });

    it("records suspend as 'suspend' and a follow-up approve as 'unsuspend'", async () => {
      const admin = await createUser("Admin");
      await makeAdmin(admin.id);
      const owner = await createUser("Alice");
      const shopId = await seedApprovedShop(owner.id);

      await request(app)
        .post(`/api/admin/shops/${shopId}/suspend`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send()
        .expect(200);
      await request(app)
        .post(`/api/admin/shops/${shopId}/approve`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send()
        .expect(200);

      const detail = await request(app)
        .get(`/api/admin/shops/${shopId}`)
        .set("Authorization", `Bearer ${admin.token}`);
      expect(detail.body.events.map((e: { action: string }) => e.action)).toEqual([
        "unsuspend",
        "suspend",
      ]);
    });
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

  it("public directory list exposes shopAddress when present and null otherwise", async () => {
    const withAddress = await createUser("AddrOwner");
    const withAddressShopId = await seedApprovedShop(withAddress.id, {
      shopAddress: "12 Independence Ave, Windhoek",
    });
    const noAddress = await createUser("NoAddrOwner");
    const noAddressShopId = await seedApprovedShop(noAddress.id);

    const res = await request(app).get("/api/shops");
    expect(res.status).toBe(200);

    const rows = res.body.shops as Array<{
      id: number;
      shopAddress: string | null;
    }>;
    const withAddrRow = rows.find((s) => s.id === withAddressShopId);
    const noAddrRow = rows.find((s) => s.id === noAddressShopId);
    expect(withAddrRow?.shopAddress).toBe("12 Independence Ave, Windhoek");
    expect(noAddrRow?.shopAddress).toBeNull();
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

describe("PATCH /api/shops/me — bio editing for approved shops", () => {
  it("allows an approved owner to PATCH bio-only and persists it", async () => {
    const owner = await createUser("Owner");
    const shopId = await seedApprovedShop(owner.id);

    const res = await request(app)
      .patch("/api/shops/me")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ bio: "Now serving fresh kapana every Friday." });
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(shopId);
    expect(res.body.bio).toBe("Now serving fresh kapana every Friday.");
    expect(res.body.status).toBe("approved");

    const verify = await request(app)
      .get("/api/shops/me")
      .set("Authorization", `Bearer ${owner.token}`);
    expect(verify.body.shop.bio).toBe(
      "Now serving fresh kapana every Friday.",
    );
  });

  it("normalises an empty-string bio to null on an approved shop", async () => {
    const owner = await createUser("Owner");
    await seedApprovedShop(owner.id);

    const res = await request(app)
      .patch("/api/shops/me")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ bio: "   " });
    expect(res.status).toBe(200);
    expect(res.body.bio).toBeNull();
  });

  it("accepts an approved owner sending bio alongside an updatedAt no-op", async () => {
    const owner = await createUser("Owner");
    await seedApprovedShop(owner.id);

    const res = await request(app)
      .patch("/api/shops/me")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ bio: "fresh", updatedAt: new Date().toISOString() });
    expect(res.status).toBe(200);
    expect(res.body.bio).toBe("fresh");
  });

  it("returns 403 when an approved owner mixes bio with another field", async () => {
    const owner = await createUser("Owner");
    await seedApprovedShop(owner.id);

    const res = await request(app)
      .patch("/api/shops/me")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ bio: "new", name: "Renamed Shop" });
    expect(res.status).toBe(403);
  });

  it("returns 403 for a suspended shop even on bio-only", async () => {
    const { db } = await import("@workspace/db");
    const { shopsTable } = await import("@workspace/db/schema");
    const { eq } = await import("drizzle-orm");

    const owner = await createUser("Owner");
    const shopId = await seedApprovedShop(owner.id);
    await db
      .update(shopsTable)
      .set({ status: "suspended" })
      .where(eq(shopsTable.id, shopId));

    const res = await request(app)
      .patch("/api/shops/me")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ bio: "trying anyway" });
    expect(res.status).toBe(403);
  });

  it("returns 401 when no auth header is provided", async () => {
    const res = await request(app)
      .patch("/api/shops/me")
      .send({ bio: "anonymous edit" });
    expect(res.status).toBe(401);
  });

  it("rejects a bio over 1000 characters with 400", async () => {
    const owner = await createUser("Owner");
    await seedApprovedShop(owner.id);

    const tooLong = "a".repeat(1001);
    const res = await request(app)
      .patch("/api/shops/me")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ bio: tooLong });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/bio/);
  });
});

// ─── Task #257: expanded approved-state PATCH allow-list ───────────────────
describe("PATCH /api/shops/me — expanded approved-state allow-list", () => {
  it("allows logoUrl, bannerUrl, vendorImageUrl, vendor names, and shopAddress", async () => {
    const owner = await createUser("Owner");
    await seedApprovedShop(owner.id);

    const res = await request(app)
      .patch("/api/shops/me")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({
        logoUrl: "/api/storage/objects/logo.png",
        bannerUrl: "/api/storage/objects/banner.png",
        vendorImageUrl: "/api/storage/objects/vendor.png",
        vendorFirstName: "Vendor",
        vendorLastName: "Updated",
        shopAddress: "42 New Street, Windhoek",
      });
    expect(res.status).toBe(200);
    expect(res.body.logoUrl).toBe("/api/storage/objects/logo.png");
    expect(res.body.bannerUrl).toBe("/api/storage/objects/banner.png");
    expect(res.body.vendorImageUrl).toBe("/api/storage/objects/vendor.png");
    expect(res.body.vendorFirstName).toBe("Vendor");
    expect(res.body.vendorLastName).toBe("Updated");
    expect(res.body.shopAddress).toBe("42 New Street, Windhoek");
  });

  it("still rejects name on an approved shop with 403", async () => {
    const owner = await createUser("Owner");
    await seedApprovedShop(owner.id);
    const res = await request(app)
      .patch("/api/shops/me")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ name: "Renamed Shop" });
    expect(res.status).toBe(403);
  });

  it("still rejects city on an approved shop with 403", async () => {
    const owner = await createUser("Owner");
    await seedApprovedShop(owner.id);
    const res = await request(app)
      .patch("/api/shops/me")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ city: "Swakopmund" });
    expect(res.status).toBe(403);
  });

  it("still rejects tinNumber on an approved shop with 403", async () => {
    const owner = await createUser("Owner");
    await seedApprovedShop(owner.id);
    const res = await request(app)
      .patch("/api/shops/me")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ tinNumber: "TIN-99999" });
    expect(res.status).toBe(403);
  });
});

// ─── Task #257: GET /api/shops/me/insights ─────────────────────────────────
describe("GET /api/shops/me/insights", () => {
  it("returns 401 without auth", async () => {
    const res = await request(app).get("/api/shops/me/insights");
    expect(res.status).toBe(401);
  });

  it("returns 404 when caller has no shop", async () => {
    const user = await createUser("NoShop");
    const res = await request(app)
      .get("/api/shops/me/insights")
      .set("Authorization", `Bearer ${user.token}`);
    expect(res.status).toBe(404);
  });

  it("returns counts, conversations, and top products with correct ranking", async () => {
    const { createShopProduct, createUser: createUser2 } = await import(
      "./helpers"
    );
    const { db } = await import("@workspace/db");
    const {
      shopProductsTable,
      conversationsTable,
      messagesTable,
    } = await import("@workspace/db/schema");

    const owner = await createUser2("Owner");
    const { productId: productA, shopId } = await createShopProduct(owner.id, {
      title: "Top Product",
    });
    const [productB] = await db
      .insert(shopProductsTable)
      .values({
        shopId,
        title: "Other Product",
        description: "x",
        price: 100,
        categoryId: (
          await db
            .select()
            .from((await import("@workspace/db/schema")).categoriesTable)
            .limit(1)
        )[0].id,
        city: "Windhoek",
        contactPhone: "0000000000",
        status: "draft",
      })
      .returning();

    // Two distinct buyers send 3 messages on productA, 1 on productB.
    const buyer1 = await createUser2("Buyer1");
    const buyer2 = await createUser2("Buyer2");

    const [conv1] = await db
      .insert(conversationsTable)
      .values({
        buyerId: buyer1.id,
        sellerId: owner.id,
        shopProductId: productA,
      })
      .returning();
    const [conv2] = await db
      .insert(conversationsTable)
      .values({
        buyerId: buyer2.id,
        sellerId: owner.id,
        shopProductId: productA,
      })
      .returning();
    const [conv3] = await db
      .insert(conversationsTable)
      .values({
        buyerId: buyer1.id,
        sellerId: owner.id,
        shopProductId: productB.id,
      })
      .returning();

    await db.insert(messagesTable).values([
      { conversationId: conv1.id, senderId: buyer1.id, text: "a1" },
      { conversationId: conv1.id, senderId: buyer1.id, text: "a2" },
      { conversationId: conv2.id, senderId: buyer2.id, text: "a3" },
      // Owner reply — should NOT count toward totalMessagesReceived.
      { conversationId: conv2.id, senderId: owner.id, text: "owner reply" },
      { conversationId: conv3.id, senderId: buyer1.id, text: "b1" },
    ]);

    const res = await request(app)
      .get("/api/shops/me/insights")
      .set("Authorization", `Bearer ${owner.token}`);
    expect(res.status).toBe(200);
    expect(res.body.shopId).toBe(shopId);
    expect(res.body.productCounts.total).toBe(2);
    expect(res.body.productCounts.active).toBe(1);
    expect(res.body.productCounts.draft).toBe(1);
    expect(res.body.conversations.total).toBe(3);
    expect(res.body.conversations.uniqueBuyers).toBe(2);
    expect(res.body.conversations.totalMessagesReceived).toBe(4);
    expect(res.body.topProducts).toHaveLength(2);
    expect(res.body.topProducts[0].id).toBe(productA);
    expect(res.body.topProducts[0].messageCount).toBe(3);
    expect(res.body.topProducts[1].id).toBe(productB.id);
    expect(res.body.topProducts[1].messageCount).toBe(1);
  });
});
