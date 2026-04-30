import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import request from "supertest";

// Mock the realtime module BEFORE importing the app so the route handler
// receives our spy versions of `publishToUser` / `publishToUsers` /
// `hasActiveSocket`. We keep `hasActiveSocket` returning true so the
// `broadcastNewMessage` path skips the (non-existent in tests) Expo push
// pipeline entirely.
const realtimeMock = vi.hoisted(() => ({
  publishToUser: vi.fn(),
  publishToUsers: vi.fn(),
  hasActiveSocket: vi.fn(() => true),
}));

vi.mock("../lib/realtime", () => realtimeMock);

// Avoid pulling Expo push when send-flow tests run; harmless for the
// read-state tests but keeps the mock surface small and obvious.
vi.mock("../lib/push", () => ({
  getPushTokensForUser: vi.fn(async () => []),
  sendExpoPush: vi.fn(async () => undefined),
}));

vi.mock("../lib/push-preferences", () => ({
  isPushCategoryEnabled: vi.fn(async () => false),
}));

// Importing the app (and thus the messages router) AFTER the mocks above
// is critical — the router captures the realtime helpers at import time.
const { default: app } = await import("../app");
const helpers = await import("./helpers");

const {
  resetMessagingTables,
  createUser,
  createListing,
  createConversation,
  insertMessage,
  getReadPointer,
} = helpers;

beforeAll(() => {
  // Sanity check: a misconfigured environment would silently target the
  // dev DB and trash user data. Refuse to run if that ever happens.
  if (!process.env.DATABASE_URL?.includes("kufa_messages_test")) {
    throw new Error(
      `Test suite refused to start because DATABASE_URL is not the test database: ${process.env.DATABASE_URL}`,
    );
  }
});

beforeEach(async () => {
  realtimeMock.publishToUser.mockClear();
  realtimeMock.publishToUsers.mockClear();
  realtimeMock.hasActiveSocket.mockClear();
  realtimeMock.hasActiveSocket.mockImplementation(() => true);
  await resetMessagingTables();
});

describe("GET /api/messages/:conversationId", () => {
  it("advances the persisted read pointer to the highest message from the other party", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const m1 = await insertMessage(convId, seller.id, "hello buyer");
    await insertMessage(convId, buyer.id, "hello seller"); // own message — should NOT count
    const m3 = await insertMessage(convId, seller.id, "still here");

    expect(await getReadPointer(convId, buyer.id)).toBeNull();

    const res = await request(app)
      .get(`/api/messages/${convId}`)
      .set("Authorization", `Bearer ${buyer.token}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(3);
    // Pointer should land on the highest seller-authored id.
    expect(await getReadPointer(convId, buyer.id)).toBe(m3);
    expect(m3).toBeGreaterThan(m1);
  });

  it("emits message:read to the other party when the pointer actually advances, and stays silent on a no-op replay", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const m1 = await insertMessage(convId, seller.id, "ping");

    await request(app)
      .get(`/api/messages/${convId}`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    expect(realtimeMock.publishToUser).toHaveBeenCalledWith(seller.id, {
      type: "message:read",
      conversationId: convId,
      readerId: buyer.id,
      lastReadMessageId: m1,
    });

    // Replaying the GET shouldn't re-broadcast — the pointer is already at m1.
    realtimeMock.publishToUser.mockClear();
    await request(app)
      .get(`/api/messages/${convId}`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    const reads = realtimeMock.publishToUser.mock.calls.filter(
      ([, ev]) => (ev as { type: string }).type === "message:read",
    );
    expect(reads).toHaveLength(0);
    // No self-broadcast on a no-op either — nothing changed for the
    // reader's other devices to react to.
    const selfUpdates = realtimeMock.publishToUser.mock.calls.filter(
      ([uid, ev]) =>
        uid === buyer.id &&
        (ev as { type: string }).type === "conversation:updated",
    );
    expect(selfUpdates).toHaveLength(0);
  });

  it("also fans out conversation:updated to the reader's own user id so other signed-in devices update their unread badge instantly", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    await insertMessage(convId, seller.id, "ping");

    await request(app)
      .get(`/api/messages/${convId}`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    // Self-targeted broadcast lets the reader's other sessions invalidate
    // their conversations list + unread-count query → badge resyncs.
    expect(realtimeMock.publishToUser).toHaveBeenCalledWith(buyer.id, {
      type: "conversation:updated",
      conversationId: convId,
    });
    // And critically, the reader is NEVER the recipient of message:read —
    // that event is for the OTHER party's Seen tick. Mixing them up would
    // either double-count or cause the reader's UI to misread its own
    // pointer as someone else's.
    const selfReads = realtimeMock.publishToUser.mock.calls.filter(
      ([uid, ev]) =>
        uid === buyer.id && (ev as { type: string }).type === "message:read",
    );
    expect(selfReads).toHaveLength(0);
  });

  it("returns 404 for a conversation the caller is not a participant of", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const stranger = await createUser("Stranger");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const res = await request(app)
      .get(`/api/messages/${convId}`)
      .set("Authorization", `Bearer ${stranger.token}`);

    expect(res.status).toBe(404);
  });
});

describe("POST /api/messages/conversations/:id/read", () => {
  it("upserts the read pointer and broadcasts message:read + conversation:updated", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const m1 = await insertMessage(convId, seller.id);
    const m2 = await insertMessage(convId, seller.id);

    const res = await request(app)
      .post(`/api/messages/conversations/${convId}/read`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ lastReadMessageId: m2 });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, lastReadMessageId: m2 });
    expect(await getReadPointer(convId, buyer.id)).toBe(m2);

    // The seller is the one whose Seen tick should advance.
    expect(realtimeMock.publishToUser).toHaveBeenCalledWith(seller.id, {
      type: "message:read",
      conversationId: convId,
      readerId: buyer.id,
      lastReadMessageId: m2,
    });
    // The reader's own conversation list / badge gets a refresh signal.
    expect(realtimeMock.publishToUser).toHaveBeenCalledWith(buyer.id, {
      type: "conversation:updated",
      conversationId: convId,
    });
    expect(m1).toBeGreaterThan(0);
  });

  it("clamps a runaway lastReadMessageId to the highest message actually sent by the other party", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const m1 = await insertMessage(convId, seller.id);

    const res = await request(app)
      .post(`/api/messages/conversations/${convId}/read`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ lastReadMessageId: m1 + 999 });

    expect(res.status).toBe(200);
    expect(res.body.lastReadMessageId).toBe(m1);
    expect(await getReadPointer(convId, buyer.id)).toBe(m1);
  });

  it("never rolls the pointer backwards on a stale request (idempotency / monotonic guarantee)", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const m1 = await insertMessage(convId, seller.id);
    const m2 = await insertMessage(convId, seller.id);

    await request(app)
      .post(`/api/messages/conversations/${convId}/read`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ lastReadMessageId: m2 })
      .expect(200);

    realtimeMock.publishToUser.mockClear();

    // Second call with a stale (lower) id is a no-op.
    const stale = await request(app)
      .post(`/api/messages/conversations/${convId}/read`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ lastReadMessageId: m1 });

    expect(stale.status).toBe(200);
    expect(stale.body).toEqual({ success: true, lastReadMessageId: m2 });
    expect(await getReadPointer(convId, buyer.id)).toBe(m2);

    // No new message:read event should fire on the no-op.
    const reads = realtimeMock.publishToUser.mock.calls.filter(
      ([, ev]) => (ev as { type: string }).type === "message:read",
    );
    expect(reads).toHaveLength(0);
  });

  it("rejects an invalid payload with a 400", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);
    await insertMessage(convId, seller.id);

    await request(app)
      .post(`/api/messages/conversations/${convId}/read`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ lastReadMessageId: "abc" })
      .expect(400);

    await request(app)
      .post(`/api/messages/conversations/${convId}/read`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ lastReadMessageId: 0 })
      .expect(400);

    await request(app)
      .post(`/api/messages/conversations/${convId}/read`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({})
      .expect(400);
  });

  it("returns 404 when the caller is not a participant", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const stranger = await createUser("Stranger");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);
    const m1 = await insertMessage(convId, seller.id);

    await request(app)
      .post(`/api/messages/conversations/${convId}/read`)
      .set("Authorization", `Bearer ${stranger.token}`)
      .send({ lastReadMessageId: m1 })
      .expect(404);
  });

  it("only counts messages from the OTHER party — own messages do not advance the clamp ceiling", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    // Buyer-authored messages only — there is nothing for the buyer to "read".
    const ownMsgId = await insertMessage(convId, buyer.id, "self note");

    const res = await request(app)
      .post(`/api/messages/conversations/${convId}/read`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ lastReadMessageId: ownMsgId });

    // Clamp ceiling is 0 (no other-party messages exist), so the request
    // is treated as "already at 0 — nothing to do".
    expect(res.status).toBe(200);
    expect(res.body.lastReadMessageId).toBe(0);
    expect(await getReadPointer(convId, buyer.id)).toBeNull();
  });
});

describe("GET /api/messages/unread-count", () => {
  it("returns 0 for a user with no conversations", async () => {
    const user = await createUser("Solo");
    const res = await request(app)
      .get("/api/messages/unread-count")
      .set("Authorization", `Bearer ${user.token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ unreadCount: 0 });
  });

  it("counts only messages from the other party that come AFTER the user's read pointer, summed across conversations", async () => {
    const me = await createUser("Me");
    const sellerA = await createUser("Seller A");
    const sellerB = await createUser("Seller B");
    const listingA = await createListing(sellerA.id);
    const listingB = await createListing(sellerB.id);
    const convA = await createConversation(me.id, sellerA.id, listingA);
    const convB = await createConversation(me.id, sellerB.id, listingB);

    // Conv A: 2 from seller, 1 from me. Pointer not set => 2 unread.
    await insertMessage(convA, sellerA.id);
    await insertMessage(convA, me.id);
    await insertMessage(convA, sellerA.id);

    // Conv B: 3 from seller. Mark first as read, 2 should remain unread.
    const b1 = await insertMessage(convB, sellerB.id);
    await insertMessage(convB, sellerB.id);
    await insertMessage(convB, sellerB.id);
    await request(app)
      .post(`/api/messages/conversations/${convB}/read`)
      .set("Authorization", `Bearer ${me.token}`)
      .send({ lastReadMessageId: b1 })
      .expect(200);

    const res = await request(app)
      .get("/api/messages/unread-count")
      .set("Authorization", `Bearer ${me.token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ unreadCount: 4 });
  });

  it("returns the correct count from the OTHER side of the conversation independently", async () => {
    const me = await createUser("Me");
    const them = await createUser("Them");
    const listingId = await createListing(them.id);
    const convId = await createConversation(me.id, them.id, listingId);

    await insertMessage(convId, me.id);
    await insertMessage(convId, me.id);

    const myCount = await request(app)
      .get("/api/messages/unread-count")
      .set("Authorization", `Bearer ${me.token}`);
    expect(myCount.body).toEqual({ unreadCount: 0 });

    const theirCount = await request(app)
      .get("/api/messages/unread-count")
      .set("Authorization", `Bearer ${them.token}`);
    expect(theirCount.body).toEqual({ unreadCount: 2 });
  });

  it("drops to 0 once the conversation has been fully read", async () => {
    const me = await createUser("Me");
    const them = await createUser("Them");
    const listingId = await createListing(them.id);
    const convId = await createConversation(me.id, them.id, listingId);

    await insertMessage(convId, them.id);
    const last = await insertMessage(convId, them.id);

    const before = await request(app)
      .get("/api/messages/unread-count")
      .set("Authorization", `Bearer ${me.token}`);
    expect(before.body).toEqual({ unreadCount: 2 });

    await request(app)
      .post(`/api/messages/conversations/${convId}/read`)
      .set("Authorization", `Bearer ${me.token}`)
      .send({ lastReadMessageId: last })
      .expect(200);

    const after = await request(app)
      .get("/api/messages/unread-count")
      .set("Authorization", `Bearer ${me.token}`);
    expect(after.body).toEqual({ unreadCount: 0 });
  });
});

describe("per-user conversation actions fan out to the caller's other devices", () => {
  it("POST /messages/conversations/:id/pin publishes conversation:updated to the caller's own user id", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    await request(app)
      .post(`/api/messages/conversations/${convId}/pin`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    expect(realtimeMock.publishToUser).toHaveBeenCalledWith(buyer.id, {
      type: "conversation:updated",
      conversationId: convId,
    });
  });

  it("POST /messages/conversations/:id/pin stays silent when the conversation is already pinned (no-op replay)", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    await request(app)
      .post(`/api/messages/conversations/${convId}/pin`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    realtimeMock.publishToUser.mockClear();

    await request(app)
      .post(`/api/messages/conversations/${convId}/pin`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    const selfUpdates = realtimeMock.publishToUser.mock.calls.filter(
      ([uid, ev]) =>
        uid === buyer.id &&
        (ev as { type: string }).type === "conversation:updated",
    );
    expect(selfUpdates).toHaveLength(0);
  });

  it("DELETE /messages/conversations/:id/pin publishes conversation:updated to the caller, but stays silent if no pin existed", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    // Unpin with no existing pin → no broadcast.
    await request(app)
      .delete(`/api/messages/conversations/${convId}/pin`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    let selfUpdates = realtimeMock.publishToUser.mock.calls.filter(
      ([uid, ev]) =>
        uid === buyer.id &&
        (ev as { type: string }).type === "conversation:updated",
    );
    expect(selfUpdates).toHaveLength(0);

    // Pin first, then unpin → unpin should broadcast.
    await request(app)
      .post(`/api/messages/conversations/${convId}/pin`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    realtimeMock.publishToUser.mockClear();

    await request(app)
      .delete(`/api/messages/conversations/${convId}/pin`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    expect(realtimeMock.publishToUser).toHaveBeenCalledWith(buyer.id, {
      type: "conversation:updated",
      conversationId: convId,
    });
  });

  it("POST /messages/conversations/:id/soft-delete publishes conversation:updated to the caller's own user id, and stays silent on replay", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    await request(app)
      .post(`/api/messages/conversations/${convId}/soft-delete`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    expect(realtimeMock.publishToUser).toHaveBeenCalledWith(buyer.id, {
      type: "conversation:updated",
      conversationId: convId,
    });

    realtimeMock.publishToUser.mockClear();

    await request(app)
      .post(`/api/messages/conversations/${convId}/soft-delete`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    const selfUpdates = realtimeMock.publishToUser.mock.calls.filter(
      ([uid, ev]) =>
        uid === buyer.id &&
        (ev as { type: string }).type === "conversation:updated",
    );
    expect(selfUpdates).toHaveLength(0);
  });

  it("DELETE /messages/conversations/:id/soft-delete publishes conversation:updated to the caller when restoring, but not when nothing was deleted", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    // Restore with no soft-delete in place → no broadcast.
    await request(app)
      .delete(`/api/messages/conversations/${convId}/soft-delete`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    let selfUpdates = realtimeMock.publishToUser.mock.calls.filter(
      ([uid, ev]) =>
        uid === buyer.id &&
        (ev as { type: string }).type === "conversation:updated",
    );
    expect(selfUpdates).toHaveLength(0);

    // Soft-delete then restore → restore should broadcast.
    await request(app)
      .post(`/api/messages/conversations/${convId}/soft-delete`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    realtimeMock.publishToUser.mockClear();

    await request(app)
      .delete(`/api/messages/conversations/${convId}/soft-delete`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    expect(realtimeMock.publishToUser).toHaveBeenCalledWith(buyer.id, {
      type: "conversation:updated",
      conversationId: convId,
    });
  });
});

describe("realtime broadcasts on each read path", () => {
  it("GET /messages/:id and POST /messages/conversations/:id/read both fire message:read with the matching pointer", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const m1 = await insertMessage(convId, seller.id);
    const m2 = await insertMessage(convId, seller.id);

    // Path 1 — viewability-driven mark-read advances by ONE message.
    await request(app)
      .post(`/api/messages/conversations/${convId}/read`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ lastReadMessageId: m1 })
      .expect(200);

    expect(realtimeMock.publishToUser).toHaveBeenCalledWith(seller.id, {
      type: "message:read",
      conversationId: convId,
      readerId: buyer.id,
      lastReadMessageId: m1,
    });

    realtimeMock.publishToUser.mockClear();

    // Path 2 — opening the conversation jumps the pointer to the latest.
    await request(app)
      .get(`/api/messages/${convId}`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    expect(realtimeMock.publishToUser).toHaveBeenCalledWith(seller.id, {
      type: "message:read",
      conversationId: convId,
      readerId: buyer.id,
      lastReadMessageId: m2,
    });
  });
});
