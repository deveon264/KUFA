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
  shopsTable,
  shopSubscriptionWarningsTable,
  shopTinWarningsTable,
} from "@workspace/db/schema";
import { eq, and, gt, lt, lte, inArray, ne, isNull, sql, desc } from "drizzle-orm";
import { recomputeSellerRating } from "./lib/seller-rating";
import { sendPushesForNotifications } from "./routes/notifications";
import { getUserIdsWithPushTokens, yieldToEventLoop } from "./lib/push";
import {
  pickPendingExpiryWarning,
  pickPendingTinExpiryWarning,
  SHOP_EXPIRY_WARNING_DAYS,
  SHOP_EXPIRY_WARNING_DAYS_RANGE,
  SHOP_TIN_EXPIRY_WARNING_DAYS,
  SHOP_TIN_EXPIRY_WARNING_DAYS_RANGE,
  type ShopExpiryWarningDay,
  type ShopTinExpiryWarningDay,
} from "./lib/shop-launch-window";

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

export async function sendRecommendations() {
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
        body:
          listing.price != null
            ? `"${listing.title}" was just posted for N$${listing.price.toLocaleString()}. Check it out!`
            : `"${listing.title}" was just posted. Check it out!`,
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

/**
 * Phase 5+ — proactive subscription-expiry notifications. Without these,
 * an owner only finds out their shop has gone dark when they open the
 * dashboard or a buyer tells them they can't be found. The job runs on
 * the same scheduler tick as the others; the per-(shop, endsAt, window)
 * row in `shop_subscription_warnings` provides idempotency so re-running
 * (every 6h) does NOT spam owners. Only one warning is fired per shop
 * per tick — the most urgent unfired window — so a shop racing through
 * multiple zones still gets a single push at a time.
 */
function expiryWarningPushPayload(
  daysBefore: ShopExpiryWarningDay,
  shopName: string,
): { title: string; body: string } {
  // Copy is intentionally action-oriented so the OS-level push preview
  // (which truncates aggressively) still communicates urgency.
  if (daysBefore === 14) {
    return {
      title: "Your shop subscription ends in 2 weeks",
      body: `${shopName} will be hidden from buyers in 14 days. Renew to keep selling.`,
    };
  }
  if (daysBefore === 7) {
    return {
      title: "Your shop subscription ends in 1 week",
      body: `${shopName} will be hidden from buyers in 7 days. Tap to renew.`,
    };
  }
  if (daysBefore === 1) {
    return {
      title: "Your shop subscription ends tomorrow",
      body: `${shopName} will be hidden from buyers within 24 hours. Renew now to avoid downtime.`,
    };
  }
  return {
    title: "Your shop is no longer visible to buyers",
    body: `${shopName}'s subscription has expired and the shop is hidden. Tap to renew.`,
  };
}

async function sendSubscriptionExpiryWarnings(): Promise<void> {
  const now = new Date();

  // Bound the candidate set with a SQL WHERE clause so a future shop
  // table with tens of thousands of rows doesn't get pulled in full
  // every tick. The bounds derive from
  // `SHOP_EXPIRY_WARNING_DAYS_RANGE` so adding a new window in the
  // api-zod constant automatically widens the candidate set without
  // touching this scheduler. With the default windows that's
  // `(now - 1 day, now + 14 days]`. We use `gt` on the lower side to
  // match the half-open semantics of the zone definitions, and `lte`
  // (rather than `lt`) on the upper side so a shop sitting exactly
  // at the widest boundary isn't silently excluded.
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  const earliest = new Date(
    now.getTime() + SHOP_EXPIRY_WARNING_DAYS_RANGE.earliestDays * ONE_DAY_MS,
  );
  const latest = new Date(
    now.getTime() + SHOP_EXPIRY_WARNING_DAYS_RANGE.latestDays * ONE_DAY_MS,
  );

  const candidates = await db
    .select({
      id: shopsTable.id,
      ownerId: shopsTable.ownerId,
      name: shopsTable.name,
      slug: shopsTable.slug,
      bio: shopsTable.bio,
      logoUrl: shopsTable.logoUrl,
      bannerUrl: shopsTable.bannerUrl,
      city: shopsTable.city,
      status: shopsTable.status,
      rejectionReason: shopsTable.rejectionReason,
      subscriptionStatus: shopsTable.subscriptionStatus,
      subscriptionStartsAt: shopsTable.subscriptionStartsAt,
      subscriptionEndsAt: shopsTable.subscriptionEndsAt,
      approvedAt: shopsTable.approvedAt,
      createdAt: shopsTable.createdAt,
      updatedAt: shopsTable.updatedAt,
      // Task #246 — pulled into the projection so the picker can short-circuit
      // for admin-owned shops; we never want to nag the platform's own
      // first-party shop owner about renewing a subscription they bypass.
      ownerIsAdmin: usersTable.isAdmin,
    })
    .from(shopsTable)
    .innerJoin(usersTable, eq(usersTable.id, shopsTable.ownerId))
    .where(
      and(
        eq(shopsTable.status, "approved"),
        inArray(shopsTable.subscriptionStatus, ["launch_free", "active"]),
        gt(shopsTable.subscriptionEndsAt, earliest),
        lte(shopsTable.subscriptionEndsAt, latest),
        // Skip shops whose owner has been deleted — there's nobody to
        // notify and the in-app row would FK-fail anyway.
        isNull(usersTable.deletedAt),
      ),
    );

  if (candidates.length === 0) return;

  // One bulk lookup of every existing warning row for this candidate
  // set, indexed by (shopId, endsAtMs) so the helper's `alreadySent`
  // check is O(1) per shop.
  const shopIds = candidates.map((c) => c.id);
  const existing = await db
    .select({
      shopId: shopSubscriptionWarningsTable.shopId,
      subscriptionEndsAt: shopSubscriptionWarningsTable.subscriptionEndsAt,
      daysBefore: shopSubscriptionWarningsTable.daysBefore,
    })
    .from(shopSubscriptionWarningsTable)
    .where(inArray(shopSubscriptionWarningsTable.shopId, shopIds));

  const sentByKey = new Map<string, Set<number>>();
  const sentKey = (shopId: number, endsAtMs: number) => `${shopId}:${endsAtMs}`;
  for (const row of existing) {
    const key = sentKey(row.shopId, row.subscriptionEndsAt.getTime());
    let bucket = sentByKey.get(key);
    if (!bucket) {
      bucket = new Set();
      sentByKey.set(key, bucket);
    }
    bucket.add(row.daysBefore);
  }

  type Pending = {
    shopId: number;
    ownerId: number;
    shopName: string;
    daysBefore: ShopExpiryWarningDay;
    subscriptionEndsAt: Date;
  };
  const pending: Pending[] = [];
  for (const shop of candidates) {
    const endsAt = shop.subscriptionEndsAt;
    if (!endsAt) continue;
    const alreadySent =
      sentByKey.get(sentKey(shop.id, endsAt.getTime())) ?? new Set<number>();
    const window = pickPendingExpiryWarning(
      shop,
      now,
      alreadySent,
      !!shop.ownerIsAdmin,
    );
    if (window === null) continue;
    pending.push({
      shopId: shop.id,
      ownerId: shop.ownerId,
      shopName: shop.name,
      daysBefore: window,
      subscriptionEndsAt: endsAt,
    });
  }

  if (pending.length === 0) return;

  // Stamp the warning rows BEFORE delivery so a crash mid-fan-out
  // can't cause a re-notification on the next tick. The unique index
  // on `(shopId, subscriptionEndsAt, daysBefore)` keeps us safe even
  // if two scheduler instances race (e.g. during a deploy overlap):
  // one INSERT wins, the other surfaces a duplicate-key error which
  // we swallow so the tick can continue with the rest of the batch.
  const inserted: Pending[] = [];
  for (const p of pending) {
    try {
      await db.insert(shopSubscriptionWarningsTable).values({
        shopId: p.shopId,
        subscriptionEndsAt: p.subscriptionEndsAt,
        daysBefore: p.daysBefore,
      });
      inserted.push(p);
    } catch (err) {
      // Duplicate-key on the unique index means another tick already
      // claimed this window — silently move on. Anything else is
      // surfaced so we don't lose visibility into real failures.
      const code = (err as { code?: string } | null)?.code;
      if (code === "23505") {
        continue;
      }
      console.error(
        "[Scheduler] Failed to stamp shop_subscription_warnings row:",
        err,
      );
    }
  }

  if (inserted.length === 0) return;

  // Build the in-app + push notifications. We pipe through
  // `sendPushesForNotifications` so the warnings benefit from the same
  // batched fan-out, per-device preferences, and quiet-hours filtering
  // as the rest of the notification surface — though the `account`
  // category is non-mutable so the only behavioural difference is
  // batching.
  const notifications: ScheduledNotification[] = inserted.map((p) => {
    const { title, body } = expiryWarningPushPayload(p.daysBefore, p.shopName);
    return {
      userId: p.ownerId,
      type: "shop:subscription_expiry",
      title,
      body,
      metadata: {
        shopId: p.shopId,
        daysBefore: p.daysBefore,
        subscriptionEndsAt: p.subscriptionEndsAt.toISOString(),
      },
    };
  });

  await insertNotificationsBatched(notifications);
  await sendPushesForNotifications(notifications);

  console.log(
    `[Scheduler] Sent ${inserted.length} shop subscription expiry warning(s) (windows: ${SHOP_EXPIRY_WARNING_DAYS.join("/")})`,
  );
}

/**
 * Task #244 — proactive TIN-certificate expiry notifications. Without
 * these, a vendor only finds out their TIN is about to expire when an
 * admin notices and threatens suspension. The job runs on the same
 * scheduler tick as the others; the per-(shop, tinExpiresAt, window)
 * row in `shop_tin_warnings` provides idempotency so re-running (every
 * 6h) does NOT spam owners. Only one warning is fired per shop per
 * tick — the most urgent unfired window — so a shop racing through
 * multiple zones still gets a single push at a time.
 */
function tinExpiryWarningPushPayload(
  daysBefore: ShopTinExpiryWarningDay,
  shopName: string,
): { title: string; body: string } {
  // Copy is intentionally action-oriented so the OS-level push preview
  // (which truncates aggressively) still communicates urgency, and
  // names the document so the vendor knows exactly what to renew.
  if (daysBefore === 30) {
    return {
      title: "Your TIN certificate expires in 30 days",
      body: `${shopName}'s TIN certificate expires in a month. Upload a renewed certificate before it lapses.`,
    };
  }
  if (daysBefore === 14) {
    return {
      title: "Your TIN certificate expires in 2 weeks",
      body: `${shopName}'s TIN certificate expires in 14 days. Renew now to avoid losing your shop.`,
    };
  }
  return {
    title: "Your TIN certificate expires in 3 days",
    body: `${shopName}'s TIN certificate expires in 3 days. Upload a renewed certificate immediately.`,
  };
}

async function sendTinExpiryWarnings(): Promise<void> {
  const now = new Date();

  // Bound the candidate set with a SQL WHERE clause so a future shop
  // table with tens of thousands of rows doesn't get pulled in full
  // every tick. The bounds derive from
  // `SHOP_TIN_EXPIRY_WARNING_DAYS_RANGE` so adding a new window in
  // the api-zod constant automatically widens the candidate set
  // without touching this scheduler. With the default windows that's
  // `(now + 0 days, now + 30 days]`. We use `gt` on the lower side
  // to match the half-open semantics of the zone definitions, and
  // `lte` (rather than `lt`) on the upper side so a shop sitting
  // exactly at the widest boundary isn't silently excluded.
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  const earliest = new Date(
    now.getTime() + SHOP_TIN_EXPIRY_WARNING_DAYS_RANGE.earliestDays * ONE_DAY_MS,
  );
  const latest = new Date(
    now.getTime() + SHOP_TIN_EXPIRY_WARNING_DAYS_RANGE.latestDays * ONE_DAY_MS,
  );

  const candidates = await db
    .select({
      id: shopsTable.id,
      ownerId: shopsTable.ownerId,
      name: shopsTable.name,
      status: shopsTable.status,
      tinExpiresAt: shopsTable.tinExpiresAt,
      // Task #246 — admin-owned shops don't go through the vendor TIN
      // compliance flow, so the picker uses this flag to skip the
      // notification entirely (the platform's own shop has no TIN to
      // renew on the same legal frame as third-party vendors).
      ownerIsAdmin: usersTable.isAdmin,
    })
    .from(shopsTable)
    .innerJoin(usersTable, eq(usersTable.id, shopsTable.ownerId))
    .where(
      and(
        eq(shopsTable.status, "approved"),
        gt(shopsTable.tinExpiresAt, earliest),
        lte(shopsTable.tinExpiresAt, latest),
        // Skip shops whose owner has been deleted — there's nobody
        // to notify and the in-app row would FK-fail anyway.
        isNull(usersTable.deletedAt),
      ),
    );

  if (candidates.length === 0) return;

  // One bulk lookup of every existing warning row for this candidate
  // set, indexed by (shopId, tinExpiresAtMs) so the helper's
  // `alreadySent` check is O(1) per shop.
  const shopIds = candidates.map((c) => c.id);
  const existing = await db
    .select({
      shopId: shopTinWarningsTable.shopId,
      tinExpiresAt: shopTinWarningsTable.tinExpiresAt,
      daysBefore: shopTinWarningsTable.daysBefore,
    })
    .from(shopTinWarningsTable)
    .where(inArray(shopTinWarningsTable.shopId, shopIds));

  const sentByKey = new Map<string, Set<number>>();
  const sentKey = (shopId: number, expiresAtMs: number) =>
    `${shopId}:${expiresAtMs}`;
  for (const row of existing) {
    const key = sentKey(row.shopId, row.tinExpiresAt.getTime());
    let bucket = sentByKey.get(key);
    if (!bucket) {
      bucket = new Set();
      sentByKey.set(key, bucket);
    }
    bucket.add(row.daysBefore);
  }

  type Pending = {
    shopId: number;
    ownerId: number;
    shopName: string;
    daysBefore: ShopTinExpiryWarningDay;
    tinExpiresAt: Date;
  };
  const pending: Pending[] = [];
  for (const shop of candidates) {
    const expiresAt = shop.tinExpiresAt;
    if (!expiresAt) continue;
    const alreadySent =
      sentByKey.get(sentKey(shop.id, expiresAt.getTime())) ??
      new Set<number>();
    const window = pickPendingTinExpiryWarning(
      shop,
      now,
      alreadySent,
      !!shop.ownerIsAdmin,
    );
    if (window === null) continue;
    pending.push({
      shopId: shop.id,
      ownerId: shop.ownerId,
      shopName: shop.name,
      daysBefore: window,
      tinExpiresAt: expiresAt,
    });
  }

  if (pending.length === 0) return;

  // Stamp the warning rows BEFORE delivery so a crash mid-fan-out
  // can't cause a re-notification on the next tick. The unique index
  // on `(shopId, tinExpiresAt, daysBefore)` keeps us safe even if
  // two scheduler instances race (e.g. during a deploy overlap):
  // one INSERT wins, the other surfaces a duplicate-key error which
  // we swallow so the tick can continue with the rest of the batch.
  const inserted: Pending[] = [];
  for (const p of pending) {
    try {
      await db.insert(shopTinWarningsTable).values({
        shopId: p.shopId,
        tinExpiresAt: p.tinExpiresAt,
        daysBefore: p.daysBefore,
      });
      inserted.push(p);
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === "23505") {
        continue;
      }
      console.error(
        "[Scheduler] Failed to stamp shop_tin_warnings row:",
        err,
      );
    }
  }

  if (inserted.length === 0) return;

  // Build the in-app + push notifications. We pipe through
  // `sendPushesForNotifications` so the warnings benefit from the
  // same batched fan-out, per-device preferences, and quiet-hours
  // filtering as the rest of the notification surface — though the
  // `account` category is non-mutable so the only behavioural
  // difference is batching.
  const notifications: ScheduledNotification[] = inserted.map((p) => {
    const { title, body } = tinExpiryWarningPushPayload(
      p.daysBefore,
      p.shopName,
    );
    return {
      userId: p.ownerId,
      type: "shop:tin_expiry",
      title,
      body,
      metadata: {
        shopId: p.shopId,
        daysBefore: p.daysBefore,
        tinExpiresAt: p.tinExpiresAt.toISOString(),
      },
    };
  });

  await insertNotificationsBatched(notifications);
  await sendPushesForNotifications(notifications);

  console.log(
    `[Scheduler] Sent ${inserted.length} shop TIN expiry warning(s) (windows: ${SHOP_TIN_EXPIRY_WARNING_DAYS.join("/")})`,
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
    await sendSubscriptionExpiryWarnings();
  } catch (error) {
    console.error("[Scheduler] Subscription expiry warning error:", error);
  }

  try {
    await sendTinExpiryWarnings();
  } catch (error) {
    console.error("[Scheduler] TIN expiry warning error:", error);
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
