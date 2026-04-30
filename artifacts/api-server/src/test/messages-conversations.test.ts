import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { db } from "@workspace/db";
import { conversationPinsTable, conversationSoftDeletesTable } from "@workspace/db/schema";
import { and, eq } from "drizzle-orm";

// The conversation-list endpoint never broadcasts, but the pin / unpin /
// soft-delete / restore endpoints share the route file with send-message,
// which DOES broadcast on import-time captured helpers. Keep the same mock
// shape as the other suites so import order doesn't bite us.
const realtimeMock = vi.hoisted(() => ({
  publishToUser: vi.fn(),
  publishToUsers: vi.fn(),
  hasActiveSocket: vi.fn(() => true),
}));
vi.mock("../lib/realtime", () => realtimeMock);
vi.mock("../lib/push", () => ({
  getRecipientTokensForUser: vi.fn(async () => []),
  sendExpoPush: vi.fn(async () => undefined),
}));
vi.mock("../lib/notification-preferences", () => ({
  filterTokensAllowingPush: vi.fn(async (t) => t),
}));

const { default: app } = await import("../app");
const helpers = await import("./helpers");

const {
  resetMessagingTables,
  createUser,
  createListing,
  createConversation,
  insertMessage,
} = helpers;

beforeAll(() => {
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

describe("GET /api/messages/conversations", () => {
  it("returns the list of conversations the caller participates in with the correct unread / read pointer fields", async () => {
    const me = await createUser("Me");
    const them = await createUser("Them");
    const listingId = await createListing(them.id);
    const convId = await createConversation(me.id, them.id, listingId);

    // Two messages from the other party, one from me.
    const t1 = await insertMessage(convId, them.id, "hi");
    await insertMessage(convId, me.id, "hey");
    const t2 = await insertMessage(convId, them.id, "still here");

    // Mark only the first other-party message as read so unreadCount is 1.
    await request(app)
      .post(`/api/messages/conversations/${convId}/read`)
      .set("Authorization", `Bearer ${me.token}`)
      .send({ lastReadMessageId: t1 })
      .expect(200);

    const res = await request(app)
      .get("/api/messages/conversations")
      .set("Authorization", `Bearer ${me.token}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    const row = res.body[0];
    expect(row).toMatchObject({
      id: convId,
      listingId,
      isBuyer: true,
      lastMessage: "still here",
      unreadCount: 1,
      lastReadMessageId: t1,
      otherLastReadMessageId: 0,
      isPinned: false,
      isDeleted: false,
      deletedAt: null,
    });
    expect(row.otherUser).toMatchObject({ id: them.id, name: "Them" });
    expect(typeof row.lastMessageAt).toBe("string");
    // Sanity check: `t2` is the latest other-party message.
    expect(t2).toBeGreaterThan(t1);
  });

  it("surfaces `otherLastReadMessageId` so the caller can render the OTHER party's Seen tick", async () => {
    const me = await createUser("Me");
    const them = await createUser("Them");
    const listingId = await createListing(them.id);
    const convId = await createConversation(me.id, them.id, listingId);

    const myMsg = await insertMessage(convId, me.id, "hey");
    // The OTHER party reads my message.
    await request(app)
      .post(`/api/messages/conversations/${convId}/read`)
      .set("Authorization", `Bearer ${them.token}`)
      .send({ lastReadMessageId: myMsg })
      .expect(200);

    const res = await request(app)
      .get("/api/messages/conversations")
      .set("Authorization", `Bearer ${me.token}`);

    expect(res.status).toBe(200);
    const row = res.body[0];
    expect(row.otherLastReadMessageId).toBe(myMsg);
    // I haven't read anything from them yet — they sent nothing.
    expect(row.lastReadMessageId).toBe(0);
  });

  it("sorts pinned conversations first, then by latest message timestamp descending", async () => {
    const me = await createUser("Me");
    const a = await createUser("A");
    const b = await createUser("B");
    const c = await createUser("C");
    const listA = await createListing(a.id);
    const listB = await createListing(b.id);
    const listC = await createListing(c.id);
    const convA = await createConversation(me.id, a.id, listA);
    const convB = await createConversation(me.id, b.id, listB);
    const convC = await createConversation(me.id, c.id, listC);

    // Insert messages so each conversation has a distinct lastMessageAt.
    await insertMessage(convA, a.id, "oldest");
    await new Promise((r) => setTimeout(r, 5));
    await insertMessage(convB, b.id, "middle");
    await new Promise((r) => setTimeout(r, 5));
    await insertMessage(convC, c.id, "newest");

    // Pin convA — even though it's the oldest, it should appear first.
    await request(app)
      .post(`/api/messages/conversations/${convA}/pin`)
      .set("Authorization", `Bearer ${me.token}`)
      .expect(200);

    const res = await request(app)
      .get("/api/messages/conversations")
      .set("Authorization", `Bearer ${me.token}`);

    expect(res.status).toBe(200);
    expect(res.body.map((r: { id: number }) => r.id)).toEqual([
      convA, // pinned wins regardless of recency
      convC, // newest among the rest
      convB,
    ]);
    expect(res.body[0].isPinned).toBe(true);
    expect(res.body[1].isPinned).toBe(false);
  });

  it("hides soft-deleted conversations by default and only includes them when ?deleted=true", async () => {
    const me = await createUser("Me");
    const them = await createUser("Them");
    const listingId = await createListing(them.id);
    const liveConv = await createConversation(me.id, them.id, listingId);
    const otherListingId = await createListing(them.id);
    const trashedConv = await createConversation(me.id, them.id, otherListingId);

    await insertMessage(liveConv, them.id, "still here");
    await insertMessage(trashedConv, them.id, "trashed");

    await request(app)
      .post(`/api/messages/conversations/${trashedConv}/soft-delete`)
      .set("Authorization", `Bearer ${me.token}`)
      .expect(200);

    // Default list excludes the soft-deleted conversation entirely.
    const visible = await request(app)
      .get("/api/messages/conversations")
      .set("Authorization", `Bearer ${me.token}`);
    expect(visible.body.map((r: { id: number }) => r.id)).toEqual([liveConv]);

    // ?deleted=true returns ONLY the soft-deleted conversations (the live
    // ones disappear in this view — it's the "trash" tab, not "everything").
    const trash = await request(app)
      .get("/api/messages/conversations?deleted=true")
      .set("Authorization", `Bearer ${me.token}`);
    expect(trash.body.map((r: { id: number }) => r.id)).toEqual([trashedConv]);
    expect(trash.body[0].isDeleted).toBe(true);
    expect(typeof trash.body[0].deletedAt).toBe("string");
  });

  it("does not leak conversations belonging to other users", async () => {
    const me = await createUser("Me");
    const stranger = await createUser("Stranger");
    const them = await createUser("Them");
    const listingId = await createListing(them.id);
    await createConversation(stranger.id, them.id, listingId);

    const res = await request(app)
      .get("/api/messages/conversations")
      .set("Authorization", `Bearer ${me.token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });
});

describe("POST /api/messages/conversations/:id/pin and DELETE .../pin", () => {
  it("is idempotent — pinning twice yields a single underlying row", async () => {
    const me = await createUser("Me");
    const them = await createUser("Them");
    const listingId = await createListing(them.id);
    const convId = await createConversation(me.id, them.id, listingId);

    await request(app)
      .post(`/api/messages/conversations/${convId}/pin`)
      .set("Authorization", `Bearer ${me.token}`)
      .expect(200);
    await request(app)
      .post(`/api/messages/conversations/${convId}/pin`)
      .set("Authorization", `Bearer ${me.token}`)
      .expect(200);

    const rows = await db
      .select()
      .from(conversationPinsTable)
      .where(
        and(
          eq(conversationPinsTable.conversationId, convId),
          eq(conversationPinsTable.userId, me.id),
        ),
      );
    expect(rows).toHaveLength(1);
  });

  it("unpins cleanly and is a no-op when called again", async () => {
    const me = await createUser("Me");
    const them = await createUser("Them");
    const listingId = await createListing(them.id);
    const convId = await createConversation(me.id, them.id, listingId);

    await request(app)
      .post(`/api/messages/conversations/${convId}/pin`)
      .set("Authorization", `Bearer ${me.token}`)
      .expect(200);
    await request(app)
      .delete(`/api/messages/conversations/${convId}/pin`)
      .set("Authorization", `Bearer ${me.token}`)
      .expect(200);
    // Second delete is a no-op rather than a 404 — the pin row simply isn't
    // there anymore. This matches the route's "best-effort" semantics.
    await request(app)
      .delete(`/api/messages/conversations/${convId}/pin`)
      .set("Authorization", `Bearer ${me.token}`)
      .expect(200);

    const rows = await db
      .select()
      .from(conversationPinsTable)
      .where(eq(conversationPinsTable.conversationId, convId));
    expect(rows).toHaveLength(0);
  });

  it("returns 404 when a non-participant tries to pin", async () => {
    const me = await createUser("Me");
    const them = await createUser("Them");
    const stranger = await createUser("Stranger");
    const listingId = await createListing(them.id);
    const convId = await createConversation(me.id, them.id, listingId);

    await request(app)
      .post(`/api/messages/conversations/${convId}/pin`)
      .set("Authorization", `Bearer ${stranger.token}`)
      .expect(404);
  });

  it("returns 400 for an invalid conversation id", async () => {
    const me = await createUser("Me");
    await request(app)
      .post(`/api/messages/conversations/abc/pin`)
      .set("Authorization", `Bearer ${me.token}`)
      .expect(400);
  });
});

describe("POST /api/messages/conversations/:id/soft-delete and DELETE .../soft-delete (restore)", () => {
  it("is idempotent — soft-deleting twice yields a single underlying row", async () => {
    const me = await createUser("Me");
    const them = await createUser("Them");
    const listingId = await createListing(them.id);
    const convId = await createConversation(me.id, them.id, listingId);

    await request(app)
      .post(`/api/messages/conversations/${convId}/soft-delete`)
      .set("Authorization", `Bearer ${me.token}`)
      .expect(200);
    await request(app)
      .post(`/api/messages/conversations/${convId}/soft-delete`)
      .set("Authorization", `Bearer ${me.token}`)
      .expect(200);

    const rows = await db
      .select()
      .from(conversationSoftDeletesTable)
      .where(
        and(
          eq(conversationSoftDeletesTable.conversationId, convId),
          eq(conversationSoftDeletesTable.userId, me.id),
        ),
      );
    expect(rows).toHaveLength(1);
  });

  it("restores cleanly and is a no-op when called again", async () => {
    const me = await createUser("Me");
    const them = await createUser("Them");
    const listingId = await createListing(them.id);
    const convId = await createConversation(me.id, them.id, listingId);

    await request(app)
      .post(`/api/messages/conversations/${convId}/soft-delete`)
      .set("Authorization", `Bearer ${me.token}`)
      .expect(200);
    await request(app)
      .delete(`/api/messages/conversations/${convId}/soft-delete`)
      .set("Authorization", `Bearer ${me.token}`)
      .expect(200);
    await request(app)
      .delete(`/api/messages/conversations/${convId}/soft-delete`)
      .set("Authorization", `Bearer ${me.token}`)
      .expect(200);

    const rows = await db
      .select()
      .from(conversationSoftDeletesTable)
      .where(eq(conversationSoftDeletesTable.conversationId, convId));
    expect(rows).toHaveLength(0);

    // After restore the conversation should be visible in the default list
    // again.
    await insertMessage(convId, them.id, "back");
    const list = await request(app)
      .get("/api/messages/conversations")
      .set("Authorization", `Bearer ${me.token}`);
    expect(list.body.map((r: { id: number }) => r.id)).toContain(convId);
  });

  it("soft-delete is per-user — the OTHER participant still sees the conversation", async () => {
    const me = await createUser("Me");
    const them = await createUser("Them");
    const listingId = await createListing(them.id);
    const convId = await createConversation(me.id, them.id, listingId);
    await insertMessage(convId, them.id, "hi");

    await request(app)
      .post(`/api/messages/conversations/${convId}/soft-delete`)
      .set("Authorization", `Bearer ${me.token}`)
      .expect(200);

    const mine = await request(app)
      .get("/api/messages/conversations")
      .set("Authorization", `Bearer ${me.token}`);
    expect(mine.body.map((r: { id: number }) => r.id)).not.toContain(convId);

    const theirs = await request(app)
      .get("/api/messages/conversations")
      .set("Authorization", `Bearer ${them.token}`);
    expect(theirs.body.map((r: { id: number }) => r.id)).toContain(convId);
  });

  it("returns 404 when a non-participant tries to soft-delete", async () => {
    const me = await createUser("Me");
    const them = await createUser("Them");
    const stranger = await createUser("Stranger");
    const listingId = await createListing(them.id);
    const convId = await createConversation(me.id, them.id, listingId);

    await request(app)
      .post(`/api/messages/conversations/${convId}/soft-delete`)
      .set("Authorization", `Bearer ${stranger.token}`)
      .expect(404);
  });

  it("returns 400 for an invalid conversation id", async () => {
    const me = await createUser("Me");
    await request(app)
      .post(`/api/messages/conversations/abc/soft-delete`)
      .set("Authorization", `Bearer ${me.token}`)
      .expect(400);
  });
});
