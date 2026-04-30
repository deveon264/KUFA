import { db } from "@workspace/db";
import { pushPreferencesTable, type PushCategory } from "@workspace/db/schema";
import { eq, inArray } from "drizzle-orm";

export type { PushCategory } from "@workspace/db/schema";
export { PUSH_CATEGORIES } from "@workspace/db/schema";

/**
 * Map an in-app notification `type` to the user-facing push category that
 * gates it. Returns null when the type isn't gated (account/security
 * notifications such as `system` are always delivered).
 */
export function getCategoryForNotificationType(type: string): PushCategory | null {
  switch (type) {
    case "message:new":
      return "chat";
    case "rating":
      return "ratings";
    case "safety":
      return "safety";
    case "recommendation":
      return "recommendations";
    default:
      return null;
  }
}

/**
 * Default preferences applied when a user has no row yet (newly registered).
 */
export const DEFAULT_PUSH_PREFERENCES: Record<PushCategory, boolean> = {
  chat: true,
  ratings: true,
  safety: true,
  recommendations: true,
  admin: true,
};

export async function getPushPreferencesForUser(
  userId: number,
): Promise<Record<PushCategory, boolean>> {
  const [row] = await db
    .select()
    .from(pushPreferencesTable)
    .where(eq(pushPreferencesTable.userId, userId))
    .limit(1);
  if (!row) return { ...DEFAULT_PUSH_PREFERENCES };
  return {
    chat: row.chat,
    ratings: row.ratings,
    safety: row.safety,
    recommendations: row.recommendations,
    admin: row.admin,
  };
}

/**
 * Cheap check used before sending a push: returns true unless the user has
 * explicitly muted the given category.
 */
export async function isPushCategoryEnabled(
  userId: number,
  category: PushCategory,
): Promise<boolean> {
  const [row] = await db
    .select({ value: pushPreferencesTable[category] })
    .from(pushPreferencesTable)
    .where(eq(pushPreferencesTable.userId, userId))
    .limit(1);
  if (!row) return true;
  return row.value;
}

/**
 * Filter a list of user ids down to those who have NOT muted the given
 * category. Used for fan-out (admin broadcasts, scheduled batches).
 */
export async function filterUsersByPushCategory(
  userIds: number[],
  category: PushCategory,
): Promise<number[]> {
  if (userIds.length === 0) return [];
  const rows = await db
    .select({
      userId: pushPreferencesTable.userId,
      value: pushPreferencesTable[category],
    })
    .from(pushPreferencesTable)
    .where(inArray(pushPreferencesTable.userId, userIds));
  const muted = new Set<number>();
  for (const r of rows) {
    if (r.value === false) muted.add(r.userId);
  }
  return userIds.filter((id) => !muted.has(id));
}
