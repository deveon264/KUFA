import { db } from "@workspace/db";
import {
  notificationsTable,
  usersTable,
  listingsTable,
  savedListingsTable,
  categoriesTable,
  conversationSoftDeletesTable,
  conversationsTable,
  messagesTable,
  conversationPinsTable,
  reviewsTable,
} from "@workspace/db/schema";
import { eq, and, gt, lt, inArray, ne, isNull, sql, desc } from "drizzle-orm";
import { recomputeSellerRating } from "./lib/seller-rating";
import { sendPushesForNotifications } from "./routes/notifications";
import { getUserIdsWithPushTokens, yieldToEventLoop } from "./lib/push";

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const BATCH_SIZE = 100;

let isRunning = false;

const SAFETY_TIPS = [
  {
    title: "Safety reminder: Meet in public",
    body: "When meeting a buyer or seller in person, always choose a busy public place — a shopping centre, petrol station forecourt, or police station parking area. Never invite strangers to your home.",
  },
  {
    title: "Safety reminder: Keep chats in-app",
    body: "Keep all conversations inside the KUFA app for as long as possible. Avoid giving out your personal phone number to strangers. If something goes wrong, in-app messages can serve as evidence.",
  },
  {
    title: "Safety reminder: Trust your instincts",
    body: "If a deal seems too good to be true, it probably is. Watch out for unusually low prices, pressure to pay upfront, or requests to communicate outside the app.",
  },
  {
    title: "Safety reminder: Verify before you pay",
    body: "Always inspect items in person before paying. For high-value items, consider meeting at a bank for secure payment. Never transfer money to someone you haven't met.",
  },
];

type ScheduledNotification = {
  userId: number;
  type: string;
  title: string;
  body: string;
  metadata?: Record<string, unknown> | null;
};

async function insertNotificationsBatched(values: ScheduledNotification[]) {
  for (let i = 0; i < values.length; i += BATCH_SIZE) {
    // Yield before every batch (after the first) so a fan-out covering
    // tens of thousands of users doesn't hold the event loop in
    // back-to-back INSERT continuations and starve concurrent API
    // requests served by the same Node process.
    if (i > 0) await yieldToEventLoop();
    const chunk = values.slice(i, i + BATCH_SIZE);
    await db.insert(notificationsTable).values(
      chunk.map((v) => ({
        userId: v.userId,
        type: v.type,
        title: v.title,
        body: v.body,
        metadata: v.metadata ?? null,
      })),
    );
  }
}

async function sendRecommendations() {
  const sixHoursAgo = new Date(Date.now() - SIX_HOURS_MS);

  const userInterests = await db
    .select({
      userId: savedListingsTable.userId,
      categoryId: listingsTable.categoryId,
    })
    .from(savedListingsTable)
    .innerJoin(listingsTable, eq(savedListingsTable.listingId, listingsTable.id))
    .innerJoin(usersTable, eq(savedListingsTable.userId, usersTable.id))
    .where(isNull(usersTable.deletedAt));

  if (userInterests.length === 0) return;

  const interestMap = new Map<number, Set<number>>();
  for (const row of userInterests) {
    if (!interestMap.has(row.userId)) {
      interestMap.set(row.userId, new Set());
    }
    interestMap.get(row.userId)!.add(row.categoryId);
  }

  const allCategoryIds = [...new Set(userInterests.map((r) => r.categoryId))];

  const newListings = await db
    .select({
      id: listingsTable.id,
      title: listingsTable.title,
      price: listingsTable.price,
      categoryId: listingsTable.categoryId,
      categoryName: categoriesTable.name,
      userId: listingsTable.userId,
    })
    .from(listingsTable)
    .innerJoin(categoriesTable, eq(listingsTable.categoryId, categoriesTable.id))
    .where(
      and(
        inArray(listingsTable.categoryId, allCategoryIds),
        gt(listingsTable.createdAt, sixHoursAgo),
        eq(listingsTable.isActive, true),
      ),
    )
    .orderBy(desc(listingsTable.createdAt));

  if (newListings.length === 0) return;

  const userIds = [...interestMap.keys()];
  const recentNotifications = await db
    .select({
      userId: notificationsTable.userId,
    })
    .from(notificationsTable)
    .where(
      and(
        inArray(notificationsTable.userId, userIds),
        eq(notificationsTable.type, "recommendation"),
        gt(notificationsTable.createdAt, sixHoursAgo),
      ),
    );

  const alreadyNotified = new Set(recentNotifications.map((r) => r.userId));

  // Recommendations are a push-only campaign: writing an in-app row for a
  // user with no registered device just creates a notification they will
  // (statistically) never see. Pre-filter the candidate set against the
  // push_tokens table so the insert below — and `sendPushesForNotifications`
  // afterwards — only touch users who can actually receive a push.
  const usersWithPush = await getUserIdsWithPushTokens(userIds);
  let skippedNoToken = 0;

  const toInsert: ScheduledNotification[] = [];

  for (const [userId, categories] of interestMap) {
    if (alreadyNotified.has(userId)) continue;
    if (!usersWithPush.has(userId)) {
      skippedNoToken += 1;
      continue;
    }

    const matchedListings = newListings.filter(
      (l) => categories.has(l.categoryId) && l.userId !== userId,
    );

    if (matchedListings.length === 0) continue;

    if (matchedListings.length === 1) {
      const listing = matchedListings[0];
      toInsert.push({
        userId,
        type: "recommendation",
        title: `New in ${listing.categoryName}`,
        body: `"${listing.title}" was just posted for N$${listing.price.toLocaleString()}. Check it out!`,
        metadata: { listingId: listing.id },
      });
    } else {
      const categoryNames = [...new Set(matchedListings.map((l) => l.categoryName))];
      const categoryText = categoryNames.slice(0, 2).join(" & ");
      toInsert.push({
        userId,
        type: "recommendation",
        title: `${matchedListings.length} new listings you might like`,
        body: `New items in ${categoryText} matching your interests were just posted. Browse them now!`,
        metadata: { listingIds: matchedListings.slice(0, 5).map((l) => l.id) },
      });
    }
  }

  if (toInsert.length > 0) {
    await insertNotificationsBatched(toInsert);
    await sendPushesForNotifications(toInsert);
  }

  console.log(
    `[Scheduler] Sent ${toInsert.length} recommendation notifications (skipped ${skippedNoToken} user(s) with no push tokens)`,
  );
}

async function sendSafetyReminders() {
  const sevenDaysAgo = new Date(Date.now() - SEVEN_DAYS_MS);

  const activeUsers = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(isNull(usersTable.deletedAt));

  if (activeUsers.length === 0) return;

  const userIds = activeUsers.map((u) => u.id);

  const recentSafety = await db
    .select({ userId: notificationsTable.userId })
    .from(notificationsTable)
    .where(
      and(
        inArray(notificationsTable.userId, userIds),
        eq(notificationsTable.type, "safety"),
        gt(notificationsTable.createdAt, sevenDaysAgo),
      ),
    );

  const alreadyNotified = new Set(recentSafety.map((r) => r.userId));

  // Safety reminders are a push-only campaign (same reasoning as
  // recommendations). Skip users who can't receive a push so we don't
  // bloat the notifications table with rows nobody will ever see.
  const usersWithPush = await getUserIdsWithPushTokens(userIds);
  let skippedNoToken = 0;

  const toInsert: ScheduledNotification[] = [];

  for (const user of activeUsers) {
    if (alreadyNotified.has(user.id)) continue;
    if (!usersWithPush.has(user.id)) {
      skippedNoToken += 1;
      continue;
    }

    const tipIndex = Math.floor(Math.random() * SAFETY_TIPS.length);
    const tip = SAFETY_TIPS[tipIndex];

    toInsert.push({
      userId: user.id,
      type: "safety",
      title: tip.title,
      body: tip.body,
    });
  }

  if (toInsert.length > 0) {
    await insertNotificationsBatched(toInsert);
    await sendPushesForNotifications(toInsert);
  }

  console.log(
    `[Scheduler] Sent ${toInsert.length} safety reminders (skipped ${skippedNoToken} user(s) with no push tokens)`,
  );
}

async function runScheduledTasks() {
  if (isRunning) {
    console.log("[Scheduler] Previous run still in progress, skipping");
    return;
  }

  isRunning = true;
  console.log("[Scheduler] Running scheduled notification tasks...");

  try {
    await sendRecommendations();
  } catch (error) {
    console.error("[Scheduler] Recommendation error:", error);
  }

  try {
    await sendSafetyReminders();
  } catch (error) {
    console.error("[Scheduler] Safety reminder error:", error);
  }

  try {
    const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const expiredDeletes = await db
      .select()
      .from(conversationSoftDeletesTable)
      .where(lt(conversationSoftDeletesTable.deletedAt, ninetyDaysAgo));

    const processedConvIds = new Set<number>();
    let purgedCount = 0;

    for (const del of expiredDeletes) {
      if (processedConvIds.has(del.conversationId)) continue;
      processedConvIds.add(del.conversationId);

      const allDeletesForConv = await db
        .select()
        .from(conversationSoftDeletesTable)
        .where(eq(conversationSoftDeletesTable.conversationId, del.conversationId));

      const [conv] = await db.select().from(conversationsTable)
        .where(eq(conversationsTable.id, del.conversationId)).limit(1);
      if (!conv) {
        await db.delete(conversationSoftDeletesTable)
          .where(eq(conversationSoftDeletesTable.conversationId, del.conversationId));
        continue;
      }

      const bothDeleted = allDeletesForConv.length >= 2;
      const allExpired = allDeletesForConv.every(d => d.deletedAt < ninetyDaysAgo);

      if (bothDeleted && allExpired) {
        const affectedSellers = await db
          .selectDistinct({ sellerId: reviewsTable.sellerId })
          .from(reviewsTable)
          .where(eq(reviewsTable.conversationId, del.conversationId));

        await db.delete(messagesTable).where(eq(messagesTable.conversationId, del.conversationId));
        await db.delete(conversationPinsTable).where(eq(conversationPinsTable.conversationId, del.conversationId));
        await db.delete(conversationSoftDeletesTable).where(eq(conversationSoftDeletesTable.conversationId, del.conversationId));
        await db.delete(reviewsTable).where(eq(reviewsTable.conversationId, del.conversationId));
        await db.delete(conversationsTable).where(eq(conversationsTable.id, del.conversationId));

        for (const { sellerId } of affectedSellers) {
          await recomputeSellerRating(sellerId);
        }

        purgedCount++;
      }
    }
    if (purgedCount > 0) {
      console.log(`[Scheduler] Purged ${purgedCount} expired soft-deleted conversations (both users deleted 90+ days ago)`);
    }
  } catch (e) {
    console.error("[Scheduler] Purge soft-deleted conversations error:", e);
  }

  isRunning = false;
  console.log("[Scheduler] Scheduled tasks complete");
}

export function startNotificationScheduler() {
  console.log("[Scheduler] Notification scheduler started (runs every 6 hours)");

  setTimeout(() => {
    runScheduledTasks();
  }, 30000);

  setInterval(runScheduledTasks, SIX_HOURS_MS);
}
