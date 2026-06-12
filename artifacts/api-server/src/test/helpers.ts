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
  shopsTable,
  shopProductsTable,
} from "@workspace/db/schema";
import { eq, sql } from "drizzle-orm";
import jwt from "jsonwebtoken";

let categoryId: number | null = null;

/**
 * Wipe every table the messages routes touch back to a clean slate.
 * Restarts identity sequences so tests can rely on small, predictable
 * ids when asserting unread totals or pointer values.
 */
export async function resetMessagingTables(): Promise<void> {
  // `shops` is included so shop-route tests start from a clean slate too;
  // CASCADE handles the FK from shops → users without us having to order
  // the truncate manually.
  await db.execute(sql`
    TRUNCATE TABLE
      conversation_pins,
      conversation_soft_deletes,
      conversation_reads,
      messages,
      conversations,
      listings,
      categories,
      shops,
      users
    RESTART IDENTITY CASCADE
  `);
  categoryId = null;
}

/**
 * Promotes an existing user to admin by flipping the `is_admin` column.
 * Used by `shops.test.ts` so we don't need a separate `createAdmin` helper
 * with its own JWT-issuing duplication.
 */
export async function makeAdmin(userId: number): Promise<void> {
  await db
    .update(usersTable)
    .set({ isAdmin: true })
    .where(eq(usersTable.id, userId));
}

/**
 * Inserts an approved shop directly, bypassing the apply/approve flow.
 * Useful for tests that need a populated `shops` table to exercise the
 * launch-free count threshold without standing up six full apply→approve
 * round-trips.
 */
export async function seedApprovedShop(
  ownerId: number,
  overrides: Partial<{
    name: string;
    slug: string;
    shopAddress: string | null;
    subscriptionStatus: "none" | "launch_free" | "active" | "past_due" | "expired";
    subscriptionStartsAt: Date | null;
    subscriptionEndsAt: Date | null;
  }> = {},
): Promise<number> {
  const name = overrides.name ?? `Seeded Shop ${ownerId}`;
  const slug = overrides.slug ?? `seeded-shop-${ownerId}-${Date.now()}`;
  // Phase 5 default: shops surface to the public only when they're inside a
  // valid subscription window (launch_free or active). The vast majority of
  // tests want a publicly-visible shop, so the helper now stamps a 90-day
  // launch_free window by default. Pass `subscriptionStatus` (and optional
  // start/end overrides) to opt out — e.g. `"none"` for the visibility-rule
  // tests that explicitly verify hidden shops.
  const now = new Date();
  const inputStatus = overrides.subscriptionStatus ?? "launch_free";
  const defaultEnds = new Date(now.getTime());
  defaultEnds.setUTCDate(defaultEnds.getUTCDate() + 90);
  const subscriptionStartsAt =
    overrides.subscriptionStartsAt !== undefined
      ? overrides.subscriptionStartsAt
      : inputStatus === "none"
        ? null
        : now;
  const subscriptionEndsAt =
    overrides.subscriptionEndsAt !== undefined
      ? overrides.subscriptionEndsAt
      : inputStatus === "none"
        ? null
        : defaultEnds;
  const [row] = await db
    .insert(shopsTable)
    .values({
      ownerId,
      name,
      slug,
      shopAddress: overrides.shopAddress ?? null,
      status: "approved",
      subscriptionStatus: inputStatus,
      subscriptionStartsAt,
      subscriptionEndsAt,
      approvedAt: new Date(),
    })
    .returning();
  return row.id;
}

/**
 * Returns the id of a generic test category, creating one once per test
 * file. Cleared by `resetMessagingTables()` so it doesn't outlive a test.
 *
 * Exported so shop-product tests can reuse the same category insert path
 * without duplicating it.
 */
export async function ensureCategory(): Promise<number> {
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

/**
 * Inserts a shop product owned by `ownerId`. Auto-creates an approved shop
 * + ensures a category exists, mirroring `createListing` for the
 * shop-product chat-subject path.
 */
export async function createShopProduct(
  ownerId: number,
  overrides: Partial<{ shopId: number; title: string; status: "draft" | "active" | "paused" | "sold_out" }> = {},
): Promise<{ productId: number; shopId: number }> {
  const catId = await ensureCategory();
  const shopId = overrides.shopId ?? (await seedApprovedShop(ownerId));
  const [row] = await db
    .insert(shopProductsTable)
    .values({
      shopId,
      title: overrides.title ?? "Shop Product",
      description: "Test shop product",
      price: 250,
      categoryId: catId,
      city: "Windhoek",
      contactPhone: "0000000000",
      status: overrides.status ?? "active",
    })
    .returning();
  return { productId: row.id, shopId };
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
  shopsTable,
  shopProductsTable,
};
