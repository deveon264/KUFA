import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { notificationsTable, usersTable, savedListingsTable, listingsTable } from "@workspace/db/schema";
import { eq, and, desc, count, inArray, isNull } from "drizzle-orm";
import { authMiddleware, type AuthRequest } from "../middlewares/auth";

const router: IRouter = Router();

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
  metadata?: Record<string, any>,
) {
  try {
    await db.insert(notificationsTable).values({ userId, type, title, body, metadata: metadata ?? null });
  } catch (error) {
    console.error("Create notification error:", error);
  }
}
