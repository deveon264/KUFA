import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import {
  notificationPermissionEventsTable,
  usersTable,
} from "@workspace/db/schema";
import { count, desc, eq, gte, sql } from "drizzle-orm";
import { authMiddleware, optionalAuth, type AuthRequest } from "../middlewares/auth";

const router: IRouter = Router();

/**
 * Canonical event types fired by the in-app notification permission flow.
 * Keep this in sync with `artifacts/mobile/context/NotificationPermissionContext.tsx`.
 */
const ALLOWED_EVENT_TYPES = new Set([
  "explainer_shown",
  "explainer_accept",
  "explainer_decline",
  "os_granted",
  "os_denied",
  "os_undetermined",
]);

const ALLOWED_PLATFORMS = new Set(["ios", "android", "web"]);

router.post(
  "/notification-permission-events",
  optionalAuth,
  async (req: AuthRequest, res) => {
    try {
      const { eventType, platform, deviceName } = req.body ?? {};

      if (typeof eventType !== "string" || !ALLOWED_EVENT_TYPES.has(eventType)) {
        res.status(400).json({ error: "Invalid eventType" });
        return;
      }

      const safePlatform =
        typeof platform === "string" && ALLOWED_PLATFORMS.has(platform)
          ? platform
          : null;
      const safeDeviceName =
        typeof deviceName === "string" &&
        deviceName.length > 0 &&
        deviceName.length <= 200
          ? deviceName
          : null;

      await db.insert(notificationPermissionEventsTable).values({
        userId: req.userId ?? null,
        eventType,
        platform: safePlatform,
        deviceName: safeDeviceName,
      });

      res.status(201).json({ success: true });
    } catch (error) {
      console.error("Record notification permission event error:", error);
      res.status(500).json({ error: "Failed to record event" });
    }
  },
);

/**
 * Admin-only endpoint that returns a simple counter view of how many
 * users accept vs decline the new notifications prompt. Counts can be
 * filtered to the last N days via the `days` query param (default 30).
 */
router.get(
  "/notification-permission-events/stats",
  authMiddleware,
  async (req: AuthRequest, res) => {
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

      const daysRaw = Number(req.query.days);
      const days =
        Number.isFinite(daysRaw) && daysRaw > 0 && daysRaw <= 365
          ? Math.floor(daysRaw)
          : 30;
      const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

      const totalsByType = await db
        .select({
          eventType: notificationPermissionEventsTable.eventType,
          count: count(),
          uniqueUsers: sql<number>`count(distinct ${notificationPermissionEventsTable.userId})`,
        })
        .from(notificationPermissionEventsTable)
        .where(gte(notificationPermissionEventsTable.createdAt, since))
        .groupBy(notificationPermissionEventsTable.eventType)
        .orderBy(desc(count()));

      const counts: Record<string, number> = {};
      const uniqueUserCounts: Record<string, number> = {};
      for (const t of ALLOWED_EVENT_TYPES) {
        counts[t] = 0;
        uniqueUserCounts[t] = 0;
      }
      for (const row of totalsByType) {
        counts[row.eventType] = Number(row.count);
        uniqueUserCounts[row.eventType] = Number(row.uniqueUsers);
      }

      const explainerShown = counts.explainer_shown;
      const inAppAccepts = counts.explainer_accept;
      const inAppDeclines = counts.explainer_decline;
      const osGrants = counts.os_granted;
      const osDenies = counts.os_denied;

      const inAppDecisions = inAppAccepts + inAppDeclines;
      const osDecisions = osGrants + osDenies;

      const pct = (num: number, denom: number) =>
        denom > 0 ? Math.round((num / denom) * 1000) / 10 : null;

      // Daily breakdown so a non-engineer can scan the trend over time.
      const dailyRows = await db
        .select({
          day: sql<string>`to_char(date_trunc('day', ${notificationPermissionEventsTable.createdAt}), 'YYYY-MM-DD')`.as(
            "day",
          ),
          eventType: notificationPermissionEventsTable.eventType,
          count: count(),
        })
        .from(notificationPermissionEventsTable)
        .where(gte(notificationPermissionEventsTable.createdAt, since))
        .groupBy(
          sql`date_trunc('day', ${notificationPermissionEventsTable.createdAt})`,
          notificationPermissionEventsTable.eventType,
        )
        .orderBy(
          sql`date_trunc('day', ${notificationPermissionEventsTable.createdAt})`,
        );

      const dailyMap = new Map<string, Record<string, number>>();
      for (const r of dailyRows) {
        const bucket = dailyMap.get(r.day) ?? {};
        for (const t of ALLOWED_EVENT_TYPES) {
          if (!(t in bucket)) bucket[t] = 0;
        }
        bucket[r.eventType] = Number(r.count);
        dailyMap.set(r.day, bucket);
      }

      const daily = Array.from(dailyMap.entries()).map(([day, counts]) => ({
        day,
        explainerShown: counts.explainer_shown ?? 0,
        explainerAccept: counts.explainer_accept ?? 0,
        explainerDecline: counts.explainer_decline ?? 0,
        osGranted: counts.os_granted ?? 0,
        osDenied: counts.os_denied ?? 0,
      }));

      res.json({
        windowDays: days,
        totals: {
          explainerShown,
          explainerAccept: inAppAccepts,
          explainerDecline: inAppDeclines,
          osGranted: osGrants,
          osDenied: osDenies,
          osUndetermined: counts.os_undetermined,
        },
        // Distinct logged-in users (anonymous events are excluded by
        // count(distinct user_id)). Use these when you need the literal
        // "how many users accepted vs declined" number rather than raw
        // event counts.
        uniqueUsers: {
          explainerShown: uniqueUserCounts.explainer_shown,
          explainerAccept: uniqueUserCounts.explainer_accept,
          explainerDecline: uniqueUserCounts.explainer_decline,
          osGranted: uniqueUserCounts.os_granted,
          osDenied: uniqueUserCounts.os_denied,
          osUndetermined: uniqueUserCounts.os_undetermined,
        },
        rates: {
          inAppAcceptRatePct: pct(inAppAccepts, inAppDecisions),
          inAppDeclineRatePct: pct(inAppDeclines, inAppDecisions),
          osGrantRatePct: pct(osGrants, osDecisions),
          osDenyRatePct: pct(osDenies, osDecisions),
          // End-to-end: of every explainer shown, what fraction ended up
          // with the user actually granting OS permission?
          endToEndGrantRatePct: pct(osGrants, explainerShown),
        },
        daily,
      });
    } catch (error) {
      console.error("Notification permission stats error:", error);
      res.status(500).json({ error: "Failed to fetch stats" });
    }
  },
);

export default router;
