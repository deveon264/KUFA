import { db } from "@workspace/db";
import {
  notificationPreferencesTable,
  notificationQuietHoursTable,
  pushTokensTable,
} from "@workspace/db/schema";
import { and, eq, inArray } from "drizzle-orm";

/**
 * Canonical, user-facing notification categories.
 *
 * Each category maps from one or more underlying notification `type` values
 * used in the `notifications` table / push payload. The category ID is what
 * we persist in the `notification_preferences` table; the label/description
 * are surfaced to the user in the mobile preferences screen.
 *
 * Preferences are stored per (user, device) pair: each push token row
 * represents one device, and each device can mute categories
 * independently (e.g. a user might want safety tips on their phone but
 * not on their tablet). `account` (security/system messages) is
 * intentionally NOT user-mutable on any device.
 */
export interface NotificationCategoryDef {
  id: string;
  label: string;
  description: string;
  /** If false, the user cannot toggle this category off. */
  mutable: boolean;
}

export const NOTIFICATION_CATEGORIES: NotificationCategoryDef[] = [
  {
    id: "messages",
    label: "Messages",
    description: "When a buyer or seller sends you a new chat message.",
    mutable: true,
  },
  {
    id: "ratings",
    label: "Ratings & reviews",
    description: "When a buyer leaves you a new star rating or review.",
    mutable: true,
  },
  {
    id: "recommendations",
    label: "Recommendations",
    description:
      "New listings in categories you've saved items from. Sent at most every 6 hours.",
    mutable: true,
  },
  {
    id: "safety_tips",
    label: "Safety tips",
    description: "Periodic reminders about safe meet-ups and trading practices.",
    mutable: true,
  },
  {
    id: "admin",
    label: "Announcements from KUFA",
    description: "Broadcasts from the KUFA team about features, events, and updates.",
    mutable: true,
  },
  {
    id: "account",
    label: "Account & security",
    description:
      "Important updates about your account such as password and email changes. Always on.",
    mutable: false,
  },
];

const MUTABLE_CATEGORY_IDS = new Set(
  NOTIFICATION_CATEGORIES.filter((c) => c.mutable).map((c) => c.id),
);

const ALL_CATEGORY_IDS = new Set(NOTIFICATION_CATEGORIES.map((c) => c.id));

/**
 * Map an underlying notification `type` to one of our user-facing categories.
 * Returns null if the type does not map to any known category, in which
 * case the push is always delivered (fail-open: a new notification type
 * shouldn't accidentally be silenced because we forgot to wire it up).
 */
export function categoryForNotificationType(type: string): string | null {
  switch (type) {
    case "message:new":
      return "messages";
    case "rating":
      return "ratings";
    case "recommendation":
      return "recommendations";
    case "safety":
      return "safety_tips";
    case "admin":
      return "admin";
    case "system":
      return "account";
    default:
      return null;
  }
}

export function isMutableCategory(category: string): boolean {
  return MUTABLE_CATEGORY_IDS.has(category);
}

export function isKnownCategory(category: string): boolean {
  return ALL_CATEGORY_IDS.has(category);
}

/**
 * Resolve the push_tokens.id for a (userId, token) pair, or null if the
 * token is not registered for that user. Tokens are unique system-wide,
 * but we still scope by userId to prevent a user from manipulating
 * another user's preferences by guessing a token.
 */
export async function resolvePushTokenId(
  userId: number,
  token: string,
): Promise<number | null> {
  if (!token) return null;
  const [row] = await db
    .select({ id: pushTokensTable.id })
    .from(pushTokensTable)
    .where(
      and(eq(pushTokensTable.userId, userId), eq(pushTokensTable.token, token)),
    )
    .limit(1);
  return row?.id ?? null;
}

/**
 * Load all preference rows for a (user, device) pair, returned as a Map
 * of category->enabled. Categories with no row default to enabled.
 */
async function loadPreferenceMapForToken(
  userId: number,
  pushTokenId: number,
): Promise<Map<string, boolean>> {
  const rows = await db
    .select({
      category: notificationPreferencesTable.category,
      enabled: notificationPreferencesTable.enabled,
    })
    .from(notificationPreferencesTable)
    .where(
      and(
        eq(notificationPreferencesTable.userId, userId),
        eq(notificationPreferencesTable.pushTokenId, pushTokenId),
      ),
    );

  const map = new Map<string, boolean>();
  for (const row of rows) map.set(row.category, row.enabled);
  return map;
}

/**
 * Build the preference list for a specific device. If `pushTokenId` is
 * null (e.g. the caller has no registered device), all mutable
 * categories return their default of `enabled = true`.
 */
export async function getPreferencesForDevice(
  userId: number,
  pushTokenId: number | null,
): Promise<Array<NotificationCategoryDef & { enabled: boolean }>> {
  const stored = pushTokenId
    ? await loadPreferenceMapForToken(userId, pushTokenId)
    : new Map<string, boolean>();
  return NOTIFICATION_CATEGORIES.map((cat) => ({
    ...cat,
    enabled: cat.mutable ? stored.get(cat.id) ?? true : true,
  }));
}

/**
 * Upsert a single preference for a specific device. Returns the resulting
 * enabled value. Throws if the category is unknown or non-mutable.
 */
export async function setPreferenceForDevice(
  userId: number,
  pushTokenId: number,
  category: string,
  enabled: boolean,
): Promise<boolean> {
  if (!isKnownCategory(category)) {
    throw new Error(`Unknown notification category: ${category}`);
  }
  if (!isMutableCategory(category)) {
    throw new Error(`Notification category '${category}' cannot be muted`);
  }

  const [existing] = await db
    .select({ id: notificationPreferencesTable.id })
    .from(notificationPreferencesTable)
    .where(
      and(
        eq(notificationPreferencesTable.userId, userId),
        eq(notificationPreferencesTable.pushTokenId, pushTokenId),
        eq(notificationPreferencesTable.category, category),
      ),
    )
    .limit(1);

  const now = new Date();
  if (existing) {
    await db
      .update(notificationPreferencesTable)
      .set({ enabled, updatedAt: now })
      .where(eq(notificationPreferencesTable.id, existing.id));
  } else {
    await db.insert(notificationPreferencesTable).values({
      userId,
      pushTokenId,
      category,
      enabled,
      createdAt: now,
      updatedAt: now,
    });
  }
  return enabled;
}

/**
 * One device's recipient row, used by the push pipeline so we can filter
 * out muted devices without losing track of which token to send to.
 */
export interface RecipientToken {
  pushTokenId: number;
  userId: number;
  token: string;
}

function recipientKey(userId: number, pushTokenId: number): string {
  return `${userId}:${pushTokenId}`;
}

/**
 * Filter a list of recipient tokens down to those whose owning device
 * allows pushes for the given notification `type`. Used by every push
 * fan-out path. A device with no explicit row defaults to enabled.
 *
 * Muted rows are matched by BOTH `userId` and `pushTokenId` to prevent a
 * cross-user bleed: push tokens can be reassigned (the same physical
 * device signs in as a new user, see `POST /push-tokens`), so a row
 * left over from a previous owner must never be allowed to suppress
 * the new owner's pushes.
 *
 * On top of the per-device category check, we also drop recipients
 * whose owning user is currently inside their personal quiet-hours
 * window. Quiet hours are user-level (not device-level), and apply to
 * EVERY mutable category — security/system pushes are not gated by
 * quiet hours since `categoryForNotificationType("system")` returns
 * the non-mutable `account` category and we early-out above.
 */
export async function filterTokensAllowingPush(
  recipients: RecipientToken[],
  type: string,
  now: Date = new Date(),
): Promise<RecipientToken[]> {
  if (recipients.length === 0) return [];
  const category = categoryForNotificationType(type);
  if (!category || !isMutableCategory(category)) return recipients;

  const userIds = Array.from(new Set(recipients.map((r) => r.userId)));
  const tokenIds = Array.from(new Set(recipients.map((r) => r.pushTokenId)));

  const [candidateMuted, quietConfigs] = await Promise.all([
    db
      .select({
        userId: notificationPreferencesTable.userId,
        pushTokenId: notificationPreferencesTable.pushTokenId,
      })
      .from(notificationPreferencesTable)
      .where(
        and(
          inArray(notificationPreferencesTable.userId, userIds),
          inArray(notificationPreferencesTable.pushTokenId, tokenIds),
          eq(notificationPreferencesTable.category, category),
          eq(notificationPreferencesTable.enabled, false),
        ),
      ),
    db
      .select({
        userId: notificationQuietHoursTable.userId,
        enabled: notificationQuietHoursTable.enabled,
        startMinute: notificationQuietHoursTable.startMinute,
        endMinute: notificationQuietHoursTable.endMinute,
        timezone: notificationQuietHoursTable.timezone,
      })
      .from(notificationQuietHoursTable)
      .where(
        and(
          inArray(notificationQuietHoursTable.userId, userIds),
          eq(notificationQuietHoursTable.enabled, true),
        ),
      ),
  ]);

  // Pair-based check: only treat a row as muting THIS recipient when
  // its (userId, pushTokenId) exactly matches the recipient's pair.
  const recipientPairs = new Set(
    recipients.map((r) => recipientKey(r.userId, r.pushTokenId)),
  );
  const mutedSet = new Set<string>();
  for (const row of candidateMuted) {
    const key = recipientKey(row.userId, row.pushTokenId);
    if (recipientPairs.has(key)) mutedSet.add(key);
  }

  // User-level quiet-hours: collect the userIds for which the current
  // moment lies inside the configured window.
  const quietUsers = new Set<number>();
  for (const cfg of quietConfigs) {
    if (
      isInQuietHoursWindow(now, {
        startMinute: cfg.startMinute,
        endMinute: cfg.endMinute,
        timezone: cfg.timezone,
      })
    ) {
      quietUsers.add(cfg.userId);
    }
  }

  if (mutedSet.size === 0 && quietUsers.size === 0) return recipients;
  return recipients.filter(
    (r) =>
      !mutedSet.has(recipientKey(r.userId, r.pushTokenId)) &&
      !quietUsers.has(r.userId),
  );
}

/**
 * Quiet-hours window stored per user. `startMinute`/`endMinute` are
 * minute-of-day values in `timezone`. The window may wrap around
 * midnight (e.g. 22:00 -> 07:00). When start === end the window is
 * treated as empty so we don't accidentally silence the user 24/7.
 */
export interface QuietHoursWindow {
  startMinute: number;
  endMinute: number;
  timezone: string;
}

/**
 * Compute minute-of-day (0..1439) for the given instant in the given
 * IANA timezone. Falls back to UTC if the timezone is unknown — better
 * to send a push at the wrong second than to crash the push pipeline
 * because the user typed in something weird.
 */
function minuteOfDayInTimezone(now: Date, timezone: string): number {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(now);
  } catch {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC",
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(now);
  }
  let hour = 0;
  let minute = 0;
  for (const part of parts) {
    if (part.type === "hour") hour = parseInt(part.value, 10) || 0;
    else if (part.type === "minute") minute = parseInt(part.value, 10) || 0;
  }
  // Intl returns "24" for midnight in some locales; normalise back to 0.
  if (hour === 24) hour = 0;
  return hour * 60 + minute;
}

export function isInQuietHoursWindow(
  now: Date,
  window: QuietHoursWindow,
): boolean {
  const { startMinute, endMinute, timezone } = window;
  if (startMinute === endMinute) return false;
  const clamp = (m: number) => {
    if (!Number.isFinite(m)) return 0;
    if (m < 0) return 0;
    if (m > 1439) return 1439;
    return Math.floor(m);
  };
  const start = clamp(startMinute);
  const end = clamp(endMinute);
  const current = minuteOfDayInTimezone(now, timezone);
  if (start < end) {
    // Same-day window, e.g. 13:00 -> 15:00.
    return current >= start && current < end;
  }
  // Wraps past midnight, e.g. 22:00 -> 07:00.
  return current >= start || current < end;
}

/**
 * Default quiet-hours configuration used when the user has never
 * touched the setting. Mirrors the column defaults of
 * `notificationQuietHoursTable`. Exported so the API can return a
 * predictable shape even before the row is created.
 */
export const DEFAULT_QUIET_HOURS = {
  enabled: false,
  startMinute: 22 * 60,
  endMinute: 7 * 60,
  timezone: "UTC",
};

export interface QuietHoursConfig {
  enabled: boolean;
  startMinute: number;
  endMinute: number;
  timezone: string;
}

export async function getQuietHoursForUser(
  userId: number,
): Promise<QuietHoursConfig> {
  const [row] = await db
    .select({
      enabled: notificationQuietHoursTable.enabled,
      startMinute: notificationQuietHoursTable.startMinute,
      endMinute: notificationQuietHoursTable.endMinute,
      timezone: notificationQuietHoursTable.timezone,
    })
    .from(notificationQuietHoursTable)
    .where(eq(notificationQuietHoursTable.userId, userId))
    .limit(1);
  if (!row) return { ...DEFAULT_QUIET_HOURS };
  return {
    enabled: row.enabled,
    startMinute: row.startMinute,
    endMinute: row.endMinute,
    timezone: row.timezone,
  };
}

/**
 * Validate a quiet-hours payload before writing it. Returns a normalised
 * config or throws with a user-actionable message.
 */
export function normaliseQuietHoursInput(input: {
  enabled: unknown;
  startMinute: unknown;
  endMinute: unknown;
  timezone: unknown;
}): QuietHoursConfig {
  if (typeof input.enabled !== "boolean") {
    throw new Error("`enabled` must be a boolean");
  }
  const startMinute = Number(input.startMinute);
  const endMinute = Number(input.endMinute);
  if (
    !Number.isInteger(startMinute) ||
    startMinute < 0 ||
    startMinute > 1439
  ) {
    throw new Error("`startMinute` must be an integer in [0, 1439]");
  }
  if (!Number.isInteger(endMinute) || endMinute < 0 || endMinute > 1439) {
    throw new Error("`endMinute` must be an integer in [0, 1439]");
  }
  if (typeof input.timezone !== "string" || input.timezone.length === 0) {
    throw new Error("`timezone` is required");
  }
  if (input.timezone.length > 64) {
    throw new Error("`timezone` is too long");
  }
  // Validate the timezone is one Intl recognises. Anything else would
  // silently fall back to UTC at evaluation time, which is confusing.
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: input.timezone });
  } catch {
    throw new Error(`Unknown IANA timezone: ${input.timezone}`);
  }
  return {
    enabled: input.enabled,
    startMinute,
    endMinute,
    timezone: input.timezone,
  };
}

export async function setQuietHoursForUser(
  userId: number,
  config: QuietHoursConfig,
): Promise<QuietHoursConfig> {
  const [existing] = await db
    .select({ id: notificationQuietHoursTable.id })
    .from(notificationQuietHoursTable)
    .where(eq(notificationQuietHoursTable.userId, userId))
    .limit(1);

  const now = new Date();
  if (existing) {
    await db
      .update(notificationQuietHoursTable)
      .set({
        enabled: config.enabled,
        startMinute: config.startMinute,
        endMinute: config.endMinute,
        timezone: config.timezone,
        updatedAt: now,
      })
      .where(eq(notificationQuietHoursTable.id, existing.id));
  } else {
    await db.insert(notificationQuietHoursTable).values({
      userId,
      enabled: config.enabled,
      startMinute: config.startMinute,
      endMinute: config.endMinute,
      timezone: config.timezone,
      createdAt: now,
      updatedAt: now,
    });
  }
  return config;
}
