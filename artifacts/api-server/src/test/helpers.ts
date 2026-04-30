import { db } from "@workspace/db";
import {
  usersTable,
  categoriesTable,
  listingsTable,
  conversationsTable,
  messagesTable,
  conversationReadsTable,
  conversationPinsTable,
  conversationSoftDeletesTable,
} from "@workspace/db/schema";
import { sql } from "drizzle-orm";
import jwt from "jsonwebtoken";

let categoryId: number | null = null;

/**
 * Wipe every table the messages routes touch back to a clean slate.
 * Restarts identity sequences so tests can rely on small, predictable
 * ids when asserting unread totals or pointer values.
 */
export async function resetMessagingTables(): Promise<void> {
  await db.execute(sql`
    TRUNCATE TABLE
      conversation_pins,
      conversation_soft_deletes,
      conversation_reads,
      messages,
      conversations,
      listings,
      categories,
      users
    RESTART IDENTITY CASCADE
  `);
  categoryId = null;
}

async function ensureCategory(): Promise<number> {
  if (categoryId !== null) return categoryId;
  const [row] = await db
    .insert(categoriesTable)
    .values({ name: "Test Category", icon: "tag", iconSet: "feather" })
    .returning();
  categoryId = row.id;
  return categoryId;
}

let userCounter = 0;
export async function createUser(name = "User"): Promise<{
  id: number;
  name: string;
  token: string;
}> {
  userCounter += 1;
  const [user] = await db
    .insert(usersTable)
    .values({
      name,
      email: `user${userCounter}-${Date.now()}@test.local`,
      passwordHash: "test-hash",
      phone: "0000000000",
    })
    .returning();
  const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET!, {
    expiresIn: "30d",
  });
  return { id: user.id, name: user.name, token };
}

export async function createListing(ownerId: number): Promise<number> {
  const catId = await ensureCategory();
  const [row] = await db
    .insert(listingsTable)
    .values({
      title: "Test Item",
      description: "Test description",
      price: 100,
      categoryId: catId,
      city: "Windhoek",
      contactPhone: "0000000000",
      userId: ownerId,
    })
    .returning();
  return row.id;
}

export async function createConversation(
  buyerId: number,
  sellerId: number,
  listingId: number,
): Promise<number> {
  const [row] = await db
    .insert(conversationsTable)
    .values({ buyerId, sellerId, listingId })
    .returning();
  return row.id;
}

export async function insertMessage(
  conversationId: number,
  senderId: number,
  text = "hi",
): Promise<number> {
  const [row] = await db
    .insert(messagesTable)
    .values({ conversationId, senderId, text })
    .returning();
  return row.id;
}

export async function getReadPointer(
  conversationId: number,
  userId: number,
): Promise<number | null> {
  const [row] = await db
    .select()
    .from(conversationReadsTable)
    .where(sql`${conversationReadsTable.conversationId} = ${conversationId} AND ${conversationReadsTable.userId} = ${userId}`)
    .limit(1);
  return row ? row.lastReadMessageId : null;
}

// Re-export touched tables in case a test needs raw access.
export {
  conversationPinsTable,
  conversationSoftDeletesTable,
  conversationReadsTable,
  conversationsTable,
  messagesTable,
  usersTable,
  listingsTable,
  categoriesTable,
};
