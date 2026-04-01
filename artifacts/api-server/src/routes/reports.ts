import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { reportsTable, userReportsTable, blockedUsersTable, conversationsTable, messagesTable, conversationArchivesTable, conversationSoftDeletesTable, reviewsTable } from "@workspace/db/schema";
import { authMiddleware, type AuthRequest } from "../middlewares/auth";
import { eq, and, or } from "drizzle-orm";

const router: IRouter = Router();

router.post("/reports", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { listingId, reason } = req.body;

    if (!listingId || !reason) {
      res.status(400).json({ error: "listingId and reason are required" });
      return;
    }

    await db.insert(reportsTable).values({
      listingId,
      userId: req.userId!,
      reason,
    });

    res.status(201).json({ message: "Report submitted" });
  } catch (error) {
    console.error("Create report error:", error);
    res.status(500).json({ error: "Failed to create report" });
  }
});

router.post("/users/:id/report", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const reportedUserId = parseInt(req.params.id as string);
    const { reason, description } = req.body;

    if (!reason) {
      res.status(400).json({ error: "Reason is required" });
      return;
    }
    if (reportedUserId === req.userId) {
      res.status(400).json({ error: "Cannot report yourself" });
      return;
    }

    await db.insert(userReportsTable).values({
      reporterId: req.userId!,
      reportedUserId,
      reason,
      description: description || null,
    });

    res.status(201).json({ message: "Report submitted" });
  } catch (error) {
    console.error("Report user error:", error);
    res.status(500).json({ error: "Failed to report user" });
  }
});

router.post("/users/:id/block", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const blockedId = parseInt(req.params.id as string);
    if (blockedId === req.userId) {
      res.status(400).json({ error: "Cannot block yourself" });
      return;
    }

    const existing = await db.select().from(blockedUsersTable).where(
      and(eq(blockedUsersTable.blockerId, req.userId!), eq(blockedUsersTable.blockedId, blockedId))
    );
    if (existing.length > 0) {
      res.json({ message: "User already blocked" });
      return;
    }

    await db.insert(blockedUsersTable).values({
      blockerId: req.userId!,
      blockedId,
    });

    res.status(201).json({ message: "User blocked" });
  } catch (error) {
    console.error("Block user error:", error);
    res.status(500).json({ error: "Failed to block user" });
  }
});

router.delete("/users/:id/block", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const blockedId = parseInt(req.params.id as string);
    await db.delete(blockedUsersTable).where(
      and(eq(blockedUsersTable.blockerId, req.userId!), eq(blockedUsersTable.blockedId, blockedId))
    );
    res.json({ message: "User unblocked" });
  } catch (error) {
    console.error("Unblock user error:", error);
    res.status(500).json({ error: "Failed to unblock user" });
  }
});

router.delete("/messages/conversations/:id", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const convId = parseInt(req.params.id as string);
    const conv = await db.select().from(conversationsTable).where(eq(conversationsTable.id, convId));
    if (conv.length === 0) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }
    const c = conv[0];
    if (c.buyerId !== req.userId && c.sellerId !== req.userId) {
      res.status(403).json({ error: "Not authorized" });
      return;
    }

    const [existing] = await db.select().from(conversationSoftDeletesTable)
      .where(and(eq(conversationSoftDeletesTable.conversationId, convId), eq(conversationSoftDeletesTable.userId, req.userId!)))
      .limit(1);
    if (!existing) {
      await db.insert(conversationSoftDeletesTable).values({ conversationId: convId, userId: req.userId! });
    }

    res.json({ message: "Conversation deleted" });
  } catch (error) {
    console.error("Delete conversation error:", error);
    res.status(500).json({ error: "Failed to delete conversation" });
  }
});

export default router;
