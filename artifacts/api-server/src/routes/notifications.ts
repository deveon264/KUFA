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
} from "../lib/push";
import { filterTokensAllowingPush } from "../lib/notification-preferences";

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
  // Layer metadata first so canonical keys (`type`, `recipientId`) cannot
  // be clobbered by a caller passing them in metadata.
  const data: Record<string, unknown> = {};
  if (metadata && typeof metadata === "object") {
    Object.assign(data, metadata);
  }
  data.type = type;
  if (options.recipientId != null) {
    data.recipientId = options.recipientId;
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

    await db
      .update(notificationsTable)
      .set({ isRead: true })
      .where(eq(notificationsTable.userId, userId));

    res.json({ success: true });
  } catch (error) {
    console.error("Mark all read error:", error);
    res.status(500).json({ error: "Failed to mark all as read" });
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
  // sendPushForNotification consults the per-user preference for the given
  // notification type, so muted users are skipped automatically here.
  await Promise.all(
    notifications.map((n) =>
      sendPushForNotification(n.userId, n.type, n.title, n.body, n.metadata ?? null),
    ),
  );
}
