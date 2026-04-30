import { Router, type IRouter } from "express";
import { authMiddleware, type AuthRequest } from "../middlewares/auth";
import {
  getPreferencesForDevice,
  getQuietHoursForUser,
  isKnownCategory,
  isMutableCategory,
  normaliseQuietHoursInput,
  resolvePushTokenId,
  setPreferenceForDevice,
  setQuietHoursForUser,
} from "../lib/notification-preferences";

const router: IRouter = Router();

/**
 * GET /api/notification-preferences?pushToken=...
 *
 * Returns the per-device preferences for the authenticated user. The
 * `pushToken` query parameter identifies which device's preferences are
 * being read; if it is omitted or does not correspond to a registered
 * device for this user, the response returns the defaults (all
 * categories enabled). Toggle UI on the client should disable the
 * mutable rows when no token is registered.
 *
 * The response also carries the user-level `quietHours` window so the
 * mobile screen can render and edit it in the same place. Quiet hours
 * are NOT scoped to a device — they apply to every device the user has.
 */
router.get(
  "/notification-preferences",
  authMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const userId = req.userId!;
      const rawToken = req.query.pushToken;
      const pushToken = typeof rawToken === "string" ? rawToken : "";

      const pushTokenId = pushToken
        ? await resolvePushTokenId(userId, pushToken)
        : null;
      const [categories, quietHours] = await Promise.all([
        getPreferencesForDevice(userId, pushTokenId),
        getQuietHoursForUser(userId),
      ]);
      res.json({
        categories,
        deviceRegistered: pushTokenId !== null,
        quietHours,
      });
    } catch (error) {
      console.error("Get notification preferences error:", error);
      res.status(500).json({ error: "Failed to fetch notification preferences" });
    }
  },
);

/**
 * PUT /api/notification-preferences
 *
 * Body: { pushToken, category, enabled }
 *
 * Mutates a single category for the device identified by `pushToken`.
 * Requires the token to be registered for the authenticated user; this
 * prevents one user from manipulating another user's device
 * preferences by guessing a token value.
 */
router.put(
  "/notification-preferences",
  authMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const userId = req.userId!;
      const { pushToken, category, enabled } = req.body ?? {};

      if (typeof pushToken !== "string" || pushToken.length === 0) {
        res.status(400).json({ error: "`pushToken` is required" });
        return;
      }
      if (typeof category !== "string" || !isKnownCategory(category)) {
        res.status(400).json({ error: "Unknown notification category" });
        return;
      }
      if (typeof enabled !== "boolean") {
        res.status(400).json({ error: "`enabled` must be a boolean" });
        return;
      }
      if (!isMutableCategory(category)) {
        res
          .status(400)
          .json({ error: "This notification category cannot be muted" });
        return;
      }

      const pushTokenId = await resolvePushTokenId(userId, pushToken);
      if (pushTokenId === null) {
        res
          .status(400)
          .json({ error: "Push token is not registered for this user" });
        return;
      }

      await setPreferenceForDevice(userId, pushTokenId, category, enabled);
      res.json({ success: true, category, enabled });
    } catch (error) {
      console.error("Update notification preference error:", error);
      res.status(500).json({ error: "Failed to update notification preference" });
    }
  },
);

/**
 * PUT /api/notification-preferences/quiet-hours
 *
 * Body: { enabled, startMinute, endMinute, timezone }
 *
 * Upsert the authenticated user's quiet-hours window. Stored per-user
 * (not per-device); applies to every device's push delivery. In-app
 * notification rows continue to be created during quiet hours so
 * unread counts and notification lists stay accurate — only the
 * OS-level push is suppressed.
 */
router.put(
  "/notification-preferences/quiet-hours",
  authMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const userId = req.userId!;
      let normalised;
      try {
        normalised = normaliseQuietHoursInput(req.body ?? {});
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Invalid quiet hours payload";
        res.status(400).json({ error: message });
        return;
      }
      const saved = await setQuietHoursForUser(userId, normalised);
      res.json({ success: true, quietHours: saved });
    } catch (error) {
      console.error("Update quiet hours error:", error);
      res.status(500).json({ error: "Failed to update quiet hours" });
    }
  },
);

export default router;
