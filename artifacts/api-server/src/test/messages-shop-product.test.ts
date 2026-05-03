import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import request from "supertest";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

// Mirror the realtime/push mocks from messages-send.test.ts so the
// fire-and-forget broadcast path doesn't try to talk to a real socket /
// Expo push pipeline mid-test.
const realtimeMock = vi.hoisted(() => ({
  publishToUser: vi.fn(),
  publishToUsers: vi.fn(),
  hasActiveSocket: vi.fn(() => true),
}));
const pushMock = vi.hoisted(() => ({
  getRecipientTokensForUser: vi.fn(async () => [] as Array<{ pushTokenId: number; userId: number; token: string }>),
  sendExpoPush: vi.fn(async () => undefined),
}));
const prefsMock = vi.hoisted(() => ({
  filterTokensAllowingPush: vi.fn(async (t: unknown[]) => t),
}));

vi.mock("../lib/realtime", () => realtimeMock);
vi.mock("../lib/push", () => pushMock);
vi.mock("../lib/notification-preferences", () => prefsMock);

const { default: app } = await import("../app");
const helpers = await import("./helpers");
const dbMod = await import("@workspace/db");
const drizzleOrm = await import("drizzle-orm");

const { resetMessagingTables, createUser, createShopProduct, conversationsTable } = helpers;
const { db } = dbMod;
const { eq } = drizzleOrm;

beforeAll(() => {
  if (!process.env.DATABASE_URL?.includes("kufa_messages_test")) {
    throw new Error(
      `Test suite refused to start because DATABASE_URL is not the test database: ${process.env.DATABASE_URL}`,
    );
  }
});

beforeEach(async () => {
  await new Promise((r) => setTimeout(r, 50));
  realtimeMock.publishToUser.mockClear();
  realtimeMock.publishToUsers.mockClear();
  realtimeMock.hasActiveSocket.mockClear();
  pushMock.getRecipientTokensForUser.mockClear();
  pushMock.sendExpoPush.mockClear();
  prefsMock.filterTokensAllowingPush.mockClear();
  await resetMessagingTables();
});

describe("POST /api/messages/send (shop_product subject)", () => {
  it("creates a shop_product conversation and message when shopProductId is supplied", async () => {
    const owner = await createUser("Shop Owner");
    const buyer = await createUser("Shopper");
    const { productId } = await createShopProduct(owner.id);

    const res = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({
        receiverId: owner.id,
        shopProductId: productId,
        text: "Is this still available?",
      });

    expect(res.status).toBe(201);
    expect(res.body.text).toBe("Is this still available?");

    const [conv] = await db
      .select()
      .from(conversationsTable)
      .where(eq(conversationsTable.id, res.body.conversationId))
      .limit(1);
    expect(conv.shopProductId).toBe(productId);
    expect(conv.listingId).toBeNull();
    expect(conv.buyerId).toBe(buyer.id);
    expect(conv.sellerId).toBe(owner.id);
  });

  it("reuses an existing shop_product conversation between the same two users for the same product", async () => {
    const owner = await createUser("Shop Owner");
    const buyer = await createUser("Shopper");
    const { productId } = await createShopProduct(owner.id);

    const first = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ receiverId: owner.id, shopProductId: productId, text: "hello" });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ receiverId: owner.id, shopProductId: productId, text: "still here" });
    expect(second.status).toBe(201);
    expect(second.body.conversationId).toBe(first.body.conversationId);
  });

  it("rejects payloads supplying both listingId and shopProductId", async () => {
    const owner = await createUser("Shop Owner");
    const buyer = await createUser("Shopper");
    const { productId } = await createShopProduct(owner.id);

    const res = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({
        receiverId: owner.id,
        listingId: 1,
        shopProductId: productId,
        text: "boom",
      });
    expect(res.status).toBe(400);
  });

  it("rejects payloads missing both subjects", async () => {
    const owner = await createUser("Shop Owner");
    const buyer = await createUser("Shopper");

    const res = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ receiverId: owner.id, text: "hi" });
    expect(res.status).toBe(400);
  });

  it("returns 404 (not 500) when shopProductId references a non-existent product", async () => {
    const owner = await createUser("Shop Owner");
    const buyer = await createUser("Shopper");

    const res = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({
        receiverId: owner.id,
        shopProductId: 999_999_999,
        text: "ghost product",
      });
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/shop product/i);
  });
});

describe("GET /api/messages/conversations (shop_product subject)", () => {
  it("returns shopProductId/title/image and null listing fields for shop_product conversations", async () => {
    const owner = await createUser("Shop Owner");
    const buyer = await createUser("Shopper");
    const { productId } = await createShopProduct(owner.id, {
      title: "Hand-stitched Bag",
    });

    const send = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ receiverId: owner.id, shopProductId: productId, text: "ping" });
    expect(send.status).toBe(201);

    const list = await request(app)
      .get("/api/messages/conversations")
      .set("Authorization", `Bearer ${buyer.token}`);
    expect(list.status).toBe(200);
    expect(Array.isArray(list.body)).toBe(true);
    const conv = list.body.find((c: { id: number }) => c.id === send.body.conversationId);
    expect(conv).toBeTruthy();
    expect(conv.shopProductId).toBe(productId);
    expect(conv.shopProductTitle).toBe("Hand-stitched Bag");
    expect(typeof conv.shopProductPrice).toBe("number");
    expect(typeof conv.shopProductShopName).toBe("string");
    expect((conv.shopProductShopName as string).length).toBeGreaterThan(0);
    expect(conv.listingId).toBeNull();
    expect(conv.listingTitle).toBeNull();
  });
});
