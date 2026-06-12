import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

// Recommendation push delivery is exercised elsewhere; here we only care that
// the in-app notification row carries sensible text. Keep `lib/push` real so
// the candidate filter still consults `push_tokens`, but stub the actual
// Expo network send so nothing leaves the test.
vi.mock("../routes/notifications", () => ({
  sendPushesForNotifications: vi.fn(async () => undefined),
}));

const { sendRecommendations } = await import("../notification-scheduler");
const { resetMessagingTables, createUser, ensureCategory } = await import(
  "./helpers"
);
const {
  db,
  categoriesTable,
  listingsTable,
  savedListingsTable,
  pushTokensTable,
  notificationsTable,
  LOST_AND_FOUND_CATEGORY_NAME,
} = await import("@workspace/db");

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

// Seeds: a seller posts a fresh listing in `categoryId`, an interested
// recipient (who has saved another listing in that category and owns a push
// token) becomes a recommendation candidate.
async function seedInterestAndListing(opts: {
  categoryId: number;
  price: number | null;
  title: string;
}) {
  const recipient = await createUser("Saver");
  const seller = await createUser("Poster");

  // The saved "interest" listing is intentionally older than the 6-hour
  // recommendation window so it is not itself treated as a fresh match —
  // leaving exactly one new listing to recommend.
  const eightHoursAgo = new Date(Date.now() - 8 * 60 * 60 * 1000);
  const [savedSeed] = await db
    .insert(listingsTable)
    .values({
      title: "Older item in the same category",
      description: "Seeds the recipient's interest in this category.",
      price: opts.price === null ? null : 10,
      categoryId: opts.categoryId,
      city: "Windhoek",
      contactPhone: "+264811234567",
      userId: seller.id,
      isActive: true,
      createdAt: eightHoursAgo,
    })
    .returning();

  await db
    .insert(savedListingsTable)
    .values({ userId: recipient.id, listingId: savedSeed.id });

  await db.insert(pushTokensTable).values({
    userId: recipient.id,
    token: `ExponentPushToken[${recipient.id}-test]`,
    platform: "ios",
  });

  const [fresh] = await db
    .insert(listingsTable)
    .values({
      title: opts.title,
      description: "A brand new listing the recipient should hear about.",
      price: opts.price,
      categoryId: opts.categoryId,
      city: "Windhoek",
      contactPhone: "+264811234567",
      userId: seller.id,
      isActive: true,
    })
    .returning();

  return { recipient, fresh };
}

describe("sendRecommendations — notification text for null-price listings", () => {
  it("omits the price from the body for a Lost & Found (null-price) listing", async () => {
    const categoryId = await ensureLostAndFoundCategory();
    const { recipient, fresh } = await seedInterestAndListing({
      categoryId,
      price: null,
      title: "Found house keys near Maerua",
    });

    await sendRecommendations();

    const notifs = await db
      .select()
      .from(notificationsTable)
      .where(eq(notificationsTable.userId, recipient.id));

    expect(notifs).toHaveLength(1);
    expect(notifs[0].type).toBe("recommendation");
    expect(notifs[0].body).toBe(
      `"${fresh.title}" was just posted. Check it out!`,
    );
    expect(notifs[0].body).not.toContain("N$");
  });

  it("includes the formatted currency price for a normally-priced listing", async () => {
    const categoryId = await ensureCategory();
    const { recipient, fresh } = await seedInterestAndListing({
      categoryId,
      price: 250,
      title: "Mountain bike in great condition",
    });

    await sendRecommendations();

    const notifs = await db
      .select()
      .from(notificationsTable)
      .where(eq(notificationsTable.userId, recipient.id));

    expect(notifs).toHaveLength(1);
    expect(notifs[0].type).toBe("recommendation");
    expect(notifs[0].body).toBe(
      `"${fresh.title}" was just posted for N$250. Check it out!`,
    );
  });
});
