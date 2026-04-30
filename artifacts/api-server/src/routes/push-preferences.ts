import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { pushPreferencesTable, PUSH_CATEGORIES, type PushCategory } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import { authMiddleware, type AuthRequest } from "../middlewares/auth";
import {
  DEFAULT_PUSH_PREFERENCES,
  getPushPreferencesForUser,
} from "../lib/push-preferences";

const router: IRouter = Router();

router.get("/push-preferences", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const prefs = await getPushPreferencesForUser(req.userId!);
    res.json({ preferences: prefs });
  } catch (error) {
    console.error("Get push preferences error:", error);
    res.status(500).json({ error: "Failed to fetch push preferences" });
  }
});

router.put("/push-preferences", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const userId = req.userId!;
    const body = (req.body ?? {}) as Partial<Record<PushCategory, unknown>>;

    const update: Partial<Record<PushCategory, boolean>> = {};
    for (const cat of PUSH_CATEGORIES) {
      if (cat in body) {
        if (typeof body[cat] !== "boolean") {
          res.status(400).json({ error: `Field "${cat}" must be a boolean` });
          return;
        }
        update[cat] = body[cat] as boolean;
      }
    }

    if (Object.keys(update).length === 0) {
      res.status(400).json({ error: "No valid preference fields provided" });
      return;
    }

    await db
      .insert(pushPreferencesTable)
      .values({
        userId,
        ...DEFAULT_PUSH_PREFERENCES,
        ...update,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: pushPreferencesTable.userId,
        set: { ...update, updatedAt: new Date() },
      });

    const prefs = await getPushPreferencesForUser(userId);
    res.json({ preferences: prefs });
  } catch (error) {
    console.error("Update push preferences error:", error);
    res.status(500).json({ error: "Failed to update push preferences" });
  }
});

export default router;
