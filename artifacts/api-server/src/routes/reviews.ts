import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { reviewsTable, usersTable, conversationsTable } from "@workspace/db/schema";
import { eq, and, avg, count } from "drizzle-orm";
import { authMiddleware, type AuthRequest } from "../middlewares/auth";
import { createNotification } from "./notifications";

const router: IRouter = Router();

router.post("/reviews", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { conversationId, rating, comment } = req.body;
    const reviewerId = req.userId!;

    if (!conversationId || !rating) {
      res.status(400).json({ error: "conversationId and rating are required" });
      return;
    }

    if (rating < 1 || rating > 5) {
      res.status(400).json({ error: "Rating must be between 1 and 5" });
      return;
    }

    const [conversation] = await db
      .select()
      .from(conversationsTable)
      .where(eq(conversationsTable.id, parseInt(conversationId)))
      .limit(1);

    if (!conversation) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }

    if (conversation.buyerId !== reviewerId) {
      res.status(403).json({ error: "Only the buyer can leave a review" });
      return;
    }

    const existing = await db
      .select()
      .from(reviewsTable)
      .where(
        and(
          eq(reviewsTable.conversationId, parseInt(conversationId)),
          eq(reviewsTable.reviewerId, reviewerId),
        )
      )
      .limit(1);

    if (existing.length > 0) {
      res.status(409).json({ error: "You have already reviewed this seller for this listing" });
      return;
    }

    const [review] = await db.insert(reviewsTable).values({
      reviewerId,
      sellerId: conversation.sellerId,
      listingId: conversation.listingId,
      conversationId: parseInt(conversationId),
      rating: parseFloat(rating),
      comment: comment || null,
    }).returning();

    const [agg] = await db
      .select({ avg: avg(reviewsTable.rating), count: count(reviewsTable.id) })
      .from(reviewsTable)
      .where(eq(reviewsTable.sellerId, conversation.sellerId));

    if (agg?.avg !== null && agg?.avg !== undefined && (agg?.count ?? 0) >= 3) {
      await db
        .update(usersTable)
        .set({ rating: parseFloat(parseFloat(agg.avg as unknown as string).toFixed(2)) })
        .where(eq(usersTable.id, conversation.sellerId));
    }

    const stars = "★".repeat(Math.round(rating)) + "☆".repeat(5 - Math.round(rating));
    const totalReviews = agg?.count ?? 1;
    const ratingBody = comment
      ? `They gave you ${rating} star${rating !== 1 ? "s" : ""} (${stars}) and said: "${comment.slice(0, 80)}${comment.length > 80 ? "…" : ""}"`
      : `They gave you ${rating} star${rating !== 1 ? "s" : ""} (${stars}).`;
    const thresholdNote = totalReviews < 3
      ? ` Your profile shows ratings after 3 reviews — you have ${totalReviews} so far.`
      : "";
    await createNotification(
      conversation.sellerId,
      "rating",
      "You received a new rating",
      ratingBody + thresholdNote,
      { reviewId: review.id, rating, reviewerId },
    );

    const [reviewer] = await db
      .select({ id: usersTable.id, name: usersTable.name, profilePhoto: usersTable.profilePhoto })
      .from(usersTable)
      .where(eq(usersTable.id, reviewerId))
      .limit(1);

    res.status(201).json({
      id: review.id,
      rating: review.rating,
      comment: review.comment,
      createdAt: review.createdAt.toISOString(),
      reviewer: { id: reviewer.id, name: reviewer.name, profilePhoto: reviewer.profilePhoto },
    });
  } catch (error) {
    console.error("Create review error:", error);
    res.status(500).json({ error: "Failed to submit review" });
  }
});

router.get("/reviews/seller/:id", async (req, res) => {
  try {
    const sellerId = parseInt(req.params.id as string);

    const reviews = await db
      .select({
        id: reviewsTable.id,
        rating: reviewsTable.rating,
        comment: reviewsTable.comment,
        createdAt: reviewsTable.createdAt,
        reviewerId: reviewsTable.reviewerId,
        listingId: reviewsTable.listingId,
        reviewerName: usersTable.name,
        reviewerPhoto: usersTable.profilePhoto,
      })
      .from(reviewsTable)
      .leftJoin(usersTable, eq(reviewsTable.reviewerId, usersTable.id))
      .where(eq(reviewsTable.sellerId, sellerId))
      .orderBy(reviewsTable.createdAt);

    const formatted = reviews.map((r) => ({
      id: r.id,
      rating: r.rating,
      comment: r.comment,
      createdAt: r.createdAt.toISOString(),
      listingId: r.listingId,
      reviewer: {
        id: r.reviewerId,
        name: r.reviewerName || "Anonymous",
        profilePhoto: r.reviewerPhoto || null,
      },
    }));

    res.json({ reviews: formatted, count: formatted.length });
  } catch (error) {
    console.error("Get reviews error:", error);
    res.status(500).json({ error: "Failed to fetch reviews" });
  }
});

router.get("/reviews/check/:conversationId", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const conversationId = parseInt(req.params.conversationId as string);
    const reviewerId = req.userId!;

    const [conversation] = await db
      .select()
      .from(conversationsTable)
      .where(eq(conversationsTable.id, conversationId))
      .limit(1);

    if (!conversation || conversation.buyerId !== reviewerId) {
      res.json({ canReview: false, alreadyReviewed: false });
      return;
    }

    const existing = await db
      .select()
      .from(reviewsTable)
      .where(
        and(
          eq(reviewsTable.conversationId, conversationId),
          eq(reviewsTable.reviewerId, reviewerId),
        )
      )
      .limit(1);

    const alreadyReviewed = existing.length > 0;
    res.json({ canReview: !alreadyReviewed, alreadyReviewed });
  } catch (error) {
    console.error("Check review error:", error);
    res.status(500).json({ error: "Failed to check review status" });
  }
});

export default router;
