import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { reportsTable } from "@workspace/db/schema";
import { authMiddleware, type AuthRequest } from "../middlewares/auth";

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

export default router;
