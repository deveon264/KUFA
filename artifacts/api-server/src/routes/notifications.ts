import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { notificationsTable, usersTable, savedListingsTable, listingsTable } from "@workspace/db/schema";
import { eq, and, desc, count, inArray, isNull } from "drizzle-orm";
import { authMiddleware, type AuthRequest } from "../middlewares/auth";
import {
  type ExpoPushMessage,
  getRecipientTokensForUser,
  getRecipientTokensForUsers,
  sendExpoPush,
  sendExpoPushMessages,
  yieldToEventLoop,
} from "../lib/push";
import { filterTokensAllowingPush } from "../lib/notification-preferences";
import { categoryForNotificationType } from "../lib/notification-categories";

/**
 * Build the deep-link path used by both the in-app "Manage in Settings"
 * card and the OS push payload's `data.url` field. Centralised so the
 * server emits the exact route — including query string — that the
 * mobile preferences screen reads via `useLocalSearchParams`. Anything
 * that drifts here would silently land users at the top of the screen
 * instead of on the highlighted row.
 */
export function notificationPreferenceDeepLinkPath(category: string): string {
  return `/notification-preferences?category=${encodeURIComponent(category)}`;
}

const router: IRouter = Router();

/**
 * Build the Expo push payload for a notification of the given type. The
 * `data` field carries deep-link hints that PushNotificationHandler in the
 * mobile app uses to route the user to the right screen when the push is
 * tapped.
 */
function buildNotificationPushPayload(
  type: string,
  title: string,
  body: string,
  metadata: Record<string, unknown> | null | undefined,
  options: { recipientId?: number } = {},
): Omit<ExpoPushMessage, "to"> {
  // Layer metadata first so canonical keys (`type`, `recipientId`,
  // `url`) cannot be clobbered by a caller passing them in metadata.
  const data: Record<string, unknown> = {};
  if (metadata && typeof metadata === "object") {
    Object.assign(data, metadata);
  }
  data.type = type;
  if (options.recipientId != null) {
    data.recipientId = options.recipientId;
  }

  // Attach a deep-link to the matching notification-preferences row so a
  // tap on the OS push (or an OS-level notification action that follows
  // `data.url`) can route the user straight to the toggle that controls
  // this kind of alert. The mobile push handler treats this as a
  // settings shortcut: types with their own meaningful destination
  // (chat, listing, seller) keep their existing routing, while types
  // without one route here instead of the generic Notifications screen.
  // Uses the same server-side type→category map exercised by the
  // cross-package contract test, so a new notification type that
  // forgets to register a category will surface there before it ships.
  const category = categoryForNotificationType(type);
  if (category) {
    data.url = notificationPreferenceDeepLinkPath(category);
  }

  let channelId = "default";
  if (type === "message:new") channelId = "messages";

  return { title, body, data, channelId };
}

/**
 * Send a push for a single in-app notification. Failures are swallowed so
 * push delivery never breaks the originating request.
 */
async function sendPushForNotification(
  userId: number,
  type: string,
  title: string,
  body: string,
  metadata?: Record<string, unknown> | null,
): Promise<void> {
  try {
    // Per-device preferences: each registered device decides for itself
    // whether to receive this category, so a user with two devices can
    // mute one without losing pushes on the other. The in-app
    // notification record has already been created by the caller; we
    // only gate the OS-level push delivery here.
    const recipients = await getRecipientTokensForUser(userId);
    if (recipients.length === 0) return;
    const allowed = await filterTokensAllowingPush(recipients, type);
    if (allowed.length === 0) return;
    const payload = buildNotificationPushPayload(type, title, body, metadata, {
      recipientId: userId,
    });
    await sendExpoPush(
      allowed.map((r) => r.token),
      payload,
    );
  } catch (err) {
    console.error("[notifications] push send failed:", err);
  }
}

router.get("/notifications", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const userId = req.userId!;
    const notifications = await db
      .select()
      .from(notificationsTable)
      .where(eq(notificationsTable.userId, userId))
      .orderBy(desc(notificationsTable.createdAt))
      .limit(50);

    res.json({ notifications });
  } catch (error) {
    console.error("Get notifications error:", error);
    res.status(500).json({ error: "Failed to fetch notifications" });
  }
});

router.get("/notifications/unread-count", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const userId = req.userId!;
    const [result] = await db
      .select({ count: count() })
      .from(notificationsTable)
      .where(and(eq(notificationsTable.userId, userId), eq(notificationsTable.isRead, false)));

    res.json({ unreadCount: result?.count ?? 0 });
  } catch (error) {
    console.error("Unread count error:", error);
    res.status(500).json({ error: "Failed to fetch unread count" });
  }
});

router.patch("/notifications/:id/read", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const userId = req.userId!;
    const id = parseInt(req.params.id as string);

    await db
      .update(notificationsTable)
      .set({ isRead: true })
      .where(and(eq(notificationsTable.id, id), eq(notificationsTable.userId, userId)));

    res.json({ success: true });
  } catch (error) {
    console.error("Mark read error:", error);
    res.status(500).json({ error: "Failed to mark notification as read" });
  }
});

router.post("/notifications/read-all", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const userId = req.userId!;

    // Constrain the UPDATE to currently-unread rows so `RETURNING` gives
    // back ONLY the ids this call actually transitioned. Items the user
    // had already read are excluded — undoing this op must not flip
    // them to unread, which would lie about the user's intent.
    const transitioned = await db
      .update(notificationsTable)
      .set({ isRead: true })
      .where(
        and(
          eq(notificationsTable.userId, userId),
          eq(notificationsTable.isRead, false),
        ),
      )
      .returning({ id: notificationsTable.id });

    res.json({
      success: true,
      affectedIds: transitioned.map((row) => row.id),
    });
  } catch (error) {
    console.error("Mark all read error:", error);
    res.status(500).json({ error: "Failed to mark all as read" });
  }
});

// Bulk-restore unread state for a known set of notification ids. Used by
// the mobile "Undo Mark all read" affordance. Scoping the update by
// `userId` ensures a leaked id from another account can never flip that
// account's read state. Ids that don't belong to the caller are silently
// skipped — the caller already optimistically restored its own state, so
// returning 200 keeps that state in place.
router.post("/notifications/mark-unread", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const userId = req.userId!;
    const rawIds = (req.body as { ids?: unknown } | undefined)?.ids;

    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      res.status(400).json({ error: "ids must be a non-empty array" });
      return;
    }

    // Coerce defensively — the spec types ids as integers, but the
    // request body is unvalidated by Express. Drop anything that isn't
    // a positive integer rather than letting the DB throw.
    const ids = Array.from(
      new Set(
        rawIds
          .map((v) => (typeof v === "number" ? v : Number(v)))
          .filter((n) => Number.isInteger(n) && n > 0),
      ),
    );

    if (ids.length === 0) {
      res.status(400).json({ error: "ids must contain at least one positive integer" });
      return;
    }

    // Cap the batch to match the spec's maxItems so a runaway client
    // can't issue an unbounded UPDATE. Sized to fit a worst-case
    // "Undo Mark all read" payload from `markAllNotificationsRead`.
    if (ids.length > 5000) {
      res.status(400).json({ error: "ids cannot contain more than 5000 entries" });
      return;
    }

    await db
      .update(notificationsTable)
      .set({ isRead: false })
      .where(
        and(
          eq(notificationsTable.userId, userId),
          inArray(notificationsTable.id, ids),
        ),
      );

    res.json({ success: true });
  } catch (error) {
    console.error("Mark notifications unread error:", error);
    res.status(500).json({ error: "Failed to mark notifications as unread" });
  }
});

router.post("/notifications/admin/send", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const adminId = req.userId!;

    const [admin] = await db
      .select({ isAdmin: usersTable.isAdmin })
      .from(usersTable)
      .where(eq(usersTable.id, adminId))
      .limit(1);

    if (!admin?.isAdmin) {
      res.status(403).json({ error: "Admin access required" });
      return;
    }

    const { target, userId, city, categoryId, type, title, body, metadata } = req.body;

    if (!target || !type || !title || !body) {
      res.status(400).json({ error: "target, type, title, and body are required" });
      return;
    }

    let targetUserIds: number[] = [];

    if (target === "all") {
      const users = await db
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(isNull(usersTable.deletedAt));
      targetUserIds = users.map((u) => u.id);
    } else if (target === "user") {
      const parsed = Number(userId);
      if (!userId || !Number.isInteger(parsed) || parsed <= 0) {
        res.status(400).json({ error: "Valid userId required for target 'user'" });
        return;
      }
      targetUserIds = [parsed];
    } else if (target === "city") {
      if (!city || typeof city !== "string") {
        res.status(400).json({ error: "city required for target 'city'" });
        return;
      }
      const users = await db
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(and(eq(usersTable.city, city), isNull(usersTable.deletedAt)));
      targetUserIds = users.map((u) => u.id);
    } else if (target === "category") {
      const parsed = Number(categoryId);
      if (!categoryId || !Number.isInteger(parsed) || parsed <= 0) {
        res.status(400).json({ error: "Valid categoryId required for target 'category'" });
        return;
      }
      const savedByUsers = await db
        .select({ userId: savedListingsTable.userId })
        .from(savedListingsTable)
        .innerJoin(listingsTable, eq(savedListingsTable.listingId, listingsTable.id))
        .innerJoin(usersTable, eq(savedListingsTable.userId, usersTable.id))
        .where(and(eq(listingsTable.categoryId, parsed), isNull(usersTable.deletedAt)));
      targetUserIds = [...new Set(savedByUsers.map((s) => s.userId))];
    } else {
      res.status(400).json({ error: "target must be 'all', 'user', 'city', or 'category'" });
      return;
    }

    if (targetUserIds.length === 0) {
      res.json({ sent: 0, message: "No users matched the target criteria" });
      return;
    }

    const values = targetUserIds.map((uid) => ({
      userId: uid,
      type,
      title,
      body,
      metadata: metadata ?? null,
    }));

    const BATCH_SIZE = 100;
    for (let i = 0; i < values.length; i += BATCH_SIZE) {
      await db.insert(notificationsTable).values(values.slice(i, i + BATCH_SIZE));
    }

    // Fire push to every recipient device that has not muted this
    // notification category. The in-app notification was still inserted
    // for everyone above so the audit trail is preserved even for
    // users who have pushes muted on every device.
    try {
      const recipients = await getRecipientTokensForUsers(targetUserIds);
      const allowed = await filterTokensAllowingPush(recipients, type);
      if (allowed.length > 0) {
        const normalizedMetadata: Record<string, unknown> | null =
          metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>) : null;
        const payload = buildNotificationPushPayload(type, title, body, normalizedMetadata);
        await sendExpoPush(
          allowed.map((r) => r.token),
          payload,
        );
      }
    } catch (err) {
      console.error("[notifications] admin broadcast push failed:", err);
    }

    res.json({ sent: targetUserIds.length, message: `Notification sent to ${targetUserIds.length} user(s)` });
  } catch (error) {
    console.error("Admin send notification error:", error);
    res.status(500).json({ error: "Failed to send notification" });
  }
});

export default router;

export async function createNotification(
  userId: number,
  type: string,
  title: string,
  body: string,
  metadata?: Record<string, unknown>,
) {
  try {
    await db.insert(notificationsTable).values({ userId, type, title, body, metadata: metadata ?? null });
  } catch (error) {
    console.error("Create notification error:", error);
    return;
  }

  await sendPushForNotification(userId, type, title, body, metadata);
}

/**
 * Send pushes for a list of already-inserted notifications. Used by the
 * scheduler so safety reminders and recommendations also reach the device
 * immediately (not just when the user reopens the app).
 */
export interface PushableNotification {
  userId: number;
  type: string;
  title: string;
  body: string;
  metadata?: Record<string, unknown> | null;
}

export async function sendPushesForNotifications(
  notifications: PushableNotification[],
): Promise<void> {
  if (notifications.length === 0) return;

  // Group notifications by their underlying `type`. `filterTokensAllowingPush`
  // operates per-type (it derives the user-facing category internally and
  // also applies quiet-hours), so issuing ONE call per distinct type is
  // enough — instead of one preference query per recipient as the old
  // sequential `sendPushForNotification` loop did.
  const byType = new Map<string, PushableNotification[]>();
  for (const n of notifications) {
    const bucket = byType.get(n.type);
    if (bucket) bucket.push(n);
    else byType.set(n.type, [n]);
  }

  // Bulk-fetch every recipient device in a single query, then index by
  // userId so each notification can pick out the right tokens cheaply.
  const allUserIds = Array.from(new Set(notifications.map((n) => n.userId)));
  const allRecipients = await getRecipientTokensForUsers(allUserIds);
  if (allRecipients.length === 0) return;
  const recipientsByUser = new Map<number, typeof allRecipients>();
  for (const r of allRecipients) {
    const existing = recipientsByUser.get(r.userId);
    if (existing) existing.push(r);
    else recipientsByUser.set(r.userId, [r]);
  }

  // For each type-group, ask the preferences layer once which (user,
  // device) pairs are allowed to receive a push of that type. The result
  // is a Set of "userId:pushTokenId" pair keys, used below to filter
  // tokens per notification while preserving per-recipient payloads.
  const allowedByType = new Map<string, Set<string>>();
  await Promise.all(
    Array.from(byType.entries()).map(async ([type, items]) => {
      const userIds = Array.from(new Set(items.map((n) => n.userId)));
      const recipients = userIds.flatMap((uid) => recipientsByUser.get(uid) ?? []);
      if (recipients.length === 0) {
        allowedByType.set(type, new Set());
        return;
      }
      const allowed = await filterTokensAllowingPush(recipients, type);
      allowedByType.set(
        type,
        new Set(allowed.map((r) => `${r.userId}:${r.pushTokenId}`)),
      );
    }),
  );

  // Build one Expo message per (allowed device, notification) pair so
  // each recipient still gets their own `recipientId` deep-link hint.
  // For huge fan-outs this loop is the heaviest synchronous block, so
  // we yield to the event loop every BUILD_YIELD_EVERY notifications
  // to keep concurrent API request latency stable.
  const BUILD_YIELD_EVERY = 500;
  const messages: ExpoPushMessage[] = [];
  for (let idx = 0; idx < notifications.length; idx++) {
    if (idx > 0 && idx % BUILD_YIELD_EVERY === 0) await yieldToEventLoop();
    const n = notifications[idx];
    const recipients = recipientsByUser.get(n.userId);
    if (!recipients || recipients.length === 0) continue;
    const allowedKeys = allowedByType.get(n.type);
    if (!allowedKeys || allowedKeys.size === 0) continue;
    const payload = buildNotificationPushPayload(n.type, n.title, n.body, n.metadata ?? null, {
      recipientId: n.userId,
    });
    for (const r of recipients) {
      if (!allowedKeys.has(`${r.userId}:${r.pushTokenId}`)) continue;
      messages.push({ to: r.token, ...payload });
    }
  }

  if (messages.length === 0) return;

  try {
    await sendExpoPushMessages(messages);
  } catch (err) {
    console.error("[notifications] bulk push send failed:", err);
  }
}
