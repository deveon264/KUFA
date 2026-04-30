import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import request from "supertest";

// Mock side-effect modules BEFORE importing the app/router so the route
// handlers pick up our spies. The realtime mock lets us assert which
// `message:read` / `conversation:updated` events get broadcast; the push
// mocks ensure tests don't reach out to Expo or read push preferences.
const realtimeMocks = vi.hoisted(() => ({
  publishToUser: vi.fn(),
  publishToUsers: vi.fn(),
  hasActiveSocket: vi.fn(() => false),
  setupRealtime: vi.fn(),
}));

vi.mock("../lib/realtime", () => realtimeMocks);

vi.mock("../lib/push", () => ({
  getPushTokensForUser: vi.fn(async () => []),
  sendExpoPush: vi.fn(async () => undefined),
}));

vi.mock("../lib/push-preferences", () => ({
  isPushCategoryEnabled: vi.fn(async () => false),
}));

import express from "express";
import { db } from "@workspace/db";
import {
  conversationsTable,
  messagesTable,
  conversationReadsTable,
  conversationPinsTable,
  conversationSoftDeletesTable,
  usersTable,
  listingsTable,
  categoriesTable,
} from "@workspace/db/schema";
import { eq, and, inArray } from "drizzle-orm";
import messagesRouter from "./messages";
import { generateToken } from "../middlewares/auth";

const app = express();
app.use(express.json());
app.use(messagesRouter);

interface TestUser {
  id: number;
  token: string;
}

const createdUserIds: number[] = [];
const createdListingIds: number[] = [];
const createdConvIds: number[] = [];
let testCategoryId: number;

function uniqueSuffix() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function makeUser(label: string): Promise<TestUser> {
  const [u] = await db
    .insert(usersTable)
    .values({
      name: `test-${label}-${uniqueSuffix()}`,
      email: `test-${label}-${uniqueSuffix()}@kufa.test`,
      passwordHash: "x",
      phone: "+264000000000",
    })
    .returning();
  createdUserIds.push(u.id);
  return { id: u.id, token: generateToken(u.id) };
}

async function makeListing(sellerId: number): Promise<number> {
  const [l] = await db
    .insert(listingsTable)
    .values({
      title: `test listing ${uniqueSuffix()}`,
      description: "for test",
      price: 1,
      categoryId: testCategoryId,
      city: "Windhoek",
      contactPhone: "+264000000000",
      userId: sellerId,
    })
    .returning();
  createdListingIds.push(l.id);
  return l.id;
}

async function makeConversation(
  buyerId: number,
  sellerId: number,
  listingId: number,
): Promise<number> {
  const [c] = await db
    .insert(conversationsTable)
    .values({ buyerId, sellerId, listingId })
    .returning();
  createdConvIds.push(c.id);
  return c.id;
}

async function makeMessage(
  conversationId: number,
  senderId: number,
  text: string,
): Promise<number> {
  const [m] = await db
    .insert(messagesTable)
    .values({ conversationId, senderId, text })
    .returning();
  return m.id;
}

async function getReadPointer(
  conversationId: number,
  userId: number,
): Promise<number> {
  const [row] = await db
    .select()
    .from(conversationReadsTable)
    .where(
      and(
        eq(conversationReadsTable.conversationId, conversationId),
        eq(conversationReadsTable.userId, userId),
      ),
    )
    .limit(1);
  return row?.lastReadMessageId ?? 0;
}

beforeAll(async () => {
  // Tests rely on a category existing for listings. Find or create one.
  const existing = await db.select().from(categoriesTable).limit(1);
  if (existing.length > 0) {
    testCategoryId = existing[0].id;
  } else {
    const [cat] = await db
      .insert(categoriesTable)
      .values({ name: `test-cat-${uniqueSuffix()}`, icon: "tag" })
      .returning();
    testCategoryId = cat.id;
  }
});

beforeEach(() => {
  realtimeMocks.publishToUser.mockClear();
  realtimeMocks.publishToUsers.mockClear();
  realtimeMocks.hasActiveSocket.mockClear();
});

afterAll(async () => {
  // Clean up everything we created, in dependency order.
  if (createdConvIds.length > 0) {
    await db
      .delete(messagesTable)
      .where(inArray(messagesTable.conversationId, createdConvIds));
    await db
      .delete(conversationReadsTable)
      .where(inArray(conversationReadsTable.conversationId, createdConvIds));
    await db
      .delete(conversationPinsTable)
      .where(inArray(conversationPinsTable.conversationId, createdConvIds));
    await db
      .delete(conversationSoftDeletesTable)
      .where(
        inArray(conversationSoftDeletesTable.conversationId, createdConvIds),
      );
    await db
      .delete(conversationsTable)
      .where(inArray(conversationsTable.id, createdConvIds));
  }
  if (createdListingIds.length > 0) {
    await db
      .delete(listingsTable)
      .where(inArray(listingsTable.id, createdListingIds));
  }
  if (createdUserIds.length > 0) {
    await db.delete(usersTable).where(inArray(usersTable.id, createdUserIds));
  }
});

describe("GET /messages/:conversationId pointer behaviour", () => {
  let buyer: TestUser;
  let seller: TestUser;
  let convId: number;

  beforeEach(async () => {
    buyer = await makeUser("buyer");
    seller = await makeUser("seller");
    const listingId = await makeListing(seller.id);
    convId = await makeConversation(buyer.id, seller.id, listingId);
  });

  it("upserts the pointer to the highest other-party message id", async () => {
    // Seller (the other party from the buyer's POV) sends three messages.
    const m1 = await makeMessage(convId, seller.id, "hi");
    const m2 = await makeMessage(convId, seller.id, "you there?");
    // Interleave a buyer message that should NOT advance the buyer's pointer.
    await makeMessage(convId, buyer.id, "yes");
    const m3 = await makeMessage(convId, seller.id, "great");

    const res = await request(app)
      .get(`/messages/${convId}`)
      .set("Authorization", `Bearer ${buyer.token}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(4);

    const pointer = await getReadPointer(convId, buyer.id);
    expect(pointer).toBe(m3);
    // Sanity-check: the lower ids exist but the pointer pinned to the max.
    expect(m1).toBeLessThan(m3);
    expect(m2).toBeLessThan(m3);
  });

  it("never rolls the pointer backward when called again", async () => {
    const m1 = await makeMessage(convId, seller.id, "first");
    const m2 = await makeMessage(convId, seller.id, "second");

    // First read advances pointer to m2.
    await request(app)
      .get(`/messages/${convId}`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);
    expect(await getReadPointer(convId, buyer.id)).toBe(m2);

    // Manually rewrite the pointer to a higher value than the highest message
    // (simulating a future state) and confirm a re-fetch does not overwrite
    // it with the lower current max — the GREATEST clause must protect us.
    const fakeFutureId = m2 + 1000;
    await db
      .update(conversationReadsTable)
      .set({ lastReadMessageId: fakeFutureId })
      .where(
        and(
          eq(conversationReadsTable.conversationId, convId),
          eq(conversationReadsTable.userId, buyer.id),
        ),
      );

    await request(app)
      .get(`/messages/${convId}`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    expect(await getReadPointer(convId, buyer.id)).toBe(fakeFutureId);
    // m1 is unused at the assertion site but proves both messages exist.
    expect(m1).toBeLessThan(m2);
  });

  it("does NOT broadcast message:read when the pointer doesn't advance", async () => {
    await makeMessage(convId, seller.id, "hi");
    await makeMessage(convId, seller.id, "again");

    // Cold open: pointer goes from 0 → max, so a read event MUST fire.
    await request(app)
      .get(`/messages/${convId}`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);
    const readEventsAfterFirst = realtimeMocks.publishToUser.mock.calls.filter(
      ([, payload]) => payload?.type === "message:read",
    );
    expect(readEventsAfterFirst.length).toBe(1);

    realtimeMocks.publishToUser.mockClear();

    // Re-open: nothing new from the other party, so NO read event should fire.
    await request(app)
      .get(`/messages/${convId}`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);
    const readEventsAfterSecond = realtimeMocks.publishToUser.mock.calls.filter(
      ([, payload]) => payload?.type === "message:read",
    );
    expect(readEventsAfterSecond.length).toBe(0);
  });

  it("broadcasts message:read with the new pointer when the pointer advances", async () => {
    const m1 = await makeMessage(convId, seller.id, "hi");

    await request(app)
      .get(`/messages/${convId}`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    const calls = realtimeMocks.publishToUser.mock.calls.filter(
      ([, payload]) => payload?.type === "message:read",
    );
    expect(calls.length).toBe(1);
    const [recipient, payload] = calls[0];
    // The event must be sent to the original sender (seller), not back to
    // the reader, otherwise the wrong client updates its Seen tick.
    expect(recipient).toBe(seller.id);
    expect(payload).toMatchObject({
      type: "message:read",
      conversationId: convId,
      readerId: buyer.id,
      lastReadMessageId: m1,
    });
  });
});

describe("GET /messages/conversations pointer-derived fields", () => {
  let buyer: TestUser;
  let seller: TestUser;
  let convId: number;

  beforeEach(async () => {
    buyer = await makeUser("buyer");
    seller = await makeUser("seller");
    const listingId = await makeListing(seller.id);
    convId = await makeConversation(buyer.id, seller.id, listingId);
  });

  it("counts every other-party message as unread when the pointer is at 0", async () => {
    await makeMessage(convId, seller.id, "a");
    await makeMessage(convId, seller.id, "b");
    await makeMessage(convId, seller.id, "c");
    // A message from the buyer should NOT count toward their own unread total.
    await makeMessage(convId, buyer.id, "self");

    const res = await request(app)
      .get(`/messages/conversations`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    const conv = res.body.find((c: { id: number }) => c.id === convId);
    expect(conv).toBeDefined();
    expect(conv.unreadCount).toBe(3);
    expect(conv.lastReadMessageId).toBe(0);
  });

  it("reflects an advanced pointer in unreadCount and lastReadMessageId", async () => {
    const m1 = await makeMessage(convId, seller.id, "a");
    await makeMessage(convId, seller.id, "b");
    await makeMessage(convId, seller.id, "c");

    // Buyer marks up to m1 as read.
    await db
      .insert(conversationReadsTable)
      .values({
        conversationId: convId,
        userId: buyer.id,
        lastReadMessageId: m1,
        updatedAt: new Date(),
      });

    const res = await request(app)
      .get(`/messages/conversations`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    const conv = res.body.find((c: { id: number }) => c.id === convId);
    expect(conv.unreadCount).toBe(2);
    expect(conv.lastReadMessageId).toBe(m1);
  });

  it("exposes otherLastReadMessageId so the sender's Seen tick can render", async () => {
    const m1 = await makeMessage(convId, buyer.id, "hello seller");
    const m2 = await makeMessage(convId, buyer.id, "are you there?");

    // Seller (the other party for the buyer) opens the chat — this should
    // populate the persisted pointer for the seller. We trigger it via the
    // GET handler instead of writing the row directly so we exercise the
    // real upsert path.
    await request(app)
      .get(`/messages/${convId}`)
      .set("Authorization", `Bearer ${seller.token}`)
      .expect(200);

    // Now the buyer fetches their conversations list. The buyer's Seen tick
    // depends on `otherLastReadMessageId` matching the seller's pointer.
    const res = await request(app)
      .get(`/messages/conversations`)
      .set("Authorization", `Bearer ${buyer.token}`)
      .expect(200);

    const conv = res.body.find((c: { id: number }) => c.id === convId);
    expect(conv.otherLastReadMessageId).toBe(m2);
    expect(m1).toBeLessThan(m2);
    // The buyer's own pointer should remain at 0 — they haven't read any
    // seller messages because there are none in this conversation.
    expect(conv.lastReadMessageId).toBe(0);
    expect(conv.unreadCount).toBe(0);
  });
});
