import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import {
  notificationPreferencesTable,
  pushTokensTable,
} from "@workspace/db/schema";
import { and, eq } from "drizzle-orm";
import { authMiddleware, type AuthRequest } from "../middlewares/auth";

const router: IRouter = Router();

const ALLOWED_PLATFORMS = new Set(["ios", "android", "web"]);

function isExpoPushToken(token: unknown): token is string {
  return (
    typeof token === "string" &&
    (token.startsWith("ExponentPushToken[") || token.startsWith("ExpoPushToken["))
  );
}

router.post("/push-tokens", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { token, platform, deviceName } = req.body ?? {};

    if (!isExpoPushToken(token)) {
      res.status(400).json({ error: "Valid Expo push token is required" });
      return;
    }

    const safePlatform =
      typeof platform === "string" && ALLOWED_PLATFORMS.has(platform) ? platform : null;
    const safeDeviceName =
      typeof deviceName === "string" && deviceName.length > 0 && deviceName.length <= 200
        ? deviceName
        : null;

    const userId = req.userId!;
    const now = new Date();

    // Upsert by token: a single physical device should always belong to the
    // currently logged-in user, even if a different user signed in on it.
    const [existing] = await db
      .select()
      .from(pushTokensTable)
      .where(eq(pushTokensTable.token, token))
      .limit(1);

    if (existing) {
      // If the device is being reassigned to a different user (same
      // physical device, new sign-in), wipe any notification_preferences
      // rows tied to this push_token row. Those rows belonged to the
      // previous owner and must not affect the new owner's deliveries.
      if (existing.userId !== userId) {
        await db
          .delete(notificationPreferencesTable)
          .where(eq(notificationPreferencesTable.pushTokenId, existing.id));
      }
      await db
        .update(pushTokensTable)
        .set({
          userId,
          platform: safePlatform,
          deviceName: safeDeviceName,
          lastSeenAt: now,
        })
        .where(eq(pushTokensTable.id, existing.id));
    } else {
      await db.insert(pushTokensTable).values({
        userId,
        token,
        platform: safePlatform,
        deviceName: safeDeviceName,
        lastSeenAt: now,
      });
    }

    res.status(201).json({ success: true });
  } catch (error) {
    console.error("Register push token error:", error);
    res.status(500).json({ error: "Failed to register push token" });
  }
});

router.delete("/push-tokens", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { token } = req.body ?? {};
    if (typeof token !== "string" || token.length === 0) {
      res.status(400).json({ error: "token is required" });
      return;
    }
    await db
      .delete(pushTokensTable)
      .where(and(eq(pushTokensTable.token, token), eq(pushTokensTable.userId, req.userId!)));
    res.json({ success: true });
  } catch (error) {
    console.error("Unregister push token error:", error);
    res.status(500).json({ error: "Failed to unregister push token" });
  }
});

export default router;
