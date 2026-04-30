import { db } from "@workspace/db";
import { pushTokensTable } from "@workspace/db/schema";
import { eq, inArray } from "drizzle-orm";

const EXPO_PUSH_ENDPOINT = "https://exp.host/--/api/v2/push/send";
const EXPO_RECEIPTS_ENDPOINT = "https://exp.host/--/api/v2/push/getReceipts";
const EXPO_BATCH_SIZE = 100;
const EXPO_RECEIPTS_BATCH_SIZE = 1000;
const RECEIPT_POLL_DELAY_MS = Number(process.env.PUSH_RECEIPT_POLL_DELAY_MS ?? 30_000);

/**
 * Yield to the event loop so other handlers (e.g. concurrent API requests)
 * get a chance to run between batches of CPU/IO work. Used by the bulk
 * push fan-out path so a single scheduled run building tens of thousands
 * of messages doesn't starve the API server.
 */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

const INVALID_TOKEN_ERROR_CODES = new Set([
  "DeviceNotRegistered",
  "InvalidCredentials",
  "MismatchSenderId",
]);

export interface ExpoPushMessage {
  to: string;
  title?: string;
  body?: string;
  data?: Record<string, unknown>;
  sound?: "default" | null;
  badge?: number;
  channelId?: string;
  priority?: "default" | "normal" | "high";
  ttl?: number;
}

interface ExpoPushTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
}

interface ExpoPushSendResponse {
  data?: ExpoPushTicket[];
  errors?: Array<{ code?: string; message: string }>;
}

interface ExpoPushReceipt {
  status: "ok" | "error";
  message?: string;
  details?: { error?: string };
}

interface ExpoPushReceiptsResponse {
  data?: Record<string, ExpoPushReceipt>;
  errors?: Array<{ code?: string; message: string }>;
}

const pendingTickets = new Map<string, string>();

function isExpoPushToken(token: string): boolean {
  return token.startsWith("ExponentPushToken[") || token.startsWith("ExpoPushToken[");
}

async function postJson<T>(url: string, body: unknown): Promise<T | null> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Accept": "application/json",
        "Accept-Encoding": "gzip, deflate",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.error(`[push] ${url} HTTP ${res.status}: ${text.slice(0, 500)}`);
      return null;
    }

    return (await res.json()) as T;
  } catch (err) {
    console.error(`[push] fetch failed for ${url}:`, err);
    return null;
  }
}

async function removeInvalidTokens(tokens: string[]): Promise<void> {
  const unique = Array.from(new Set(tokens));
  if (unique.length === 0) return;
  try {
    await db.delete(pushTokensTable).where(inArray(pushTokensTable.token, unique));
    console.log(`[push] removed ${unique.length} invalid push token(s)`);
  } catch (err) {
    console.error("[push] failed to remove invalid tokens:", err);
  }
}

/**
 * Poll Expo's getReceipts endpoint for the given ticket ids and remove any
 * tokens whose receipts indicate the device is no longer reachable.
 */
async function pollReceipts(ticketIds: string[]): Promise<void> {
  const ids = ticketIds.filter((id) => pendingTickets.has(id));
  if (ids.length === 0) return;

  const invalidTokens: string[] = [];
  const seenIds: string[] = [];

  for (let i = 0; i < ids.length; i += EXPO_RECEIPTS_BATCH_SIZE) {
    const chunk = ids.slice(i, i + EXPO_RECEIPTS_BATCH_SIZE);
    const response = await postJson<ExpoPushReceiptsResponse>(EXPO_RECEIPTS_ENDPOINT, {
      ids: chunk,
    });
    if (!response?.data) continue;

    for (const [ticketId, receipt] of Object.entries(response.data)) {
      seenIds.push(ticketId);
      if (receipt.status === "error") {
        const code = receipt.details?.error;
        const token = pendingTickets.get(ticketId);
        if (token && code && INVALID_TOKEN_ERROR_CODES.has(code)) {
          invalidTokens.push(token);
        } else {
          console.warn(
            `[push] receipt error ${code ?? "unknown"}: ${receipt.message ?? ""}`,
          );
        }
      }
    }
  }

  for (const id of seenIds) pendingTickets.delete(id);

  if (invalidTokens.length > 0) {
    await removeInvalidTokens(invalidTokens);
  }
}

function scheduleReceiptPoll(ticketIds: string[]): void {
  if (ticketIds.length === 0 || RECEIPT_POLL_DELAY_MS < 0) return;
  const timer = setTimeout(() => {
    void pollReceipts(ticketIds);
  }, RECEIPT_POLL_DELAY_MS);
  if (typeof timer.unref === "function") timer.unref();
}

/**
 * Send a batch of pre-built Expo push messages. Each message can carry its
 * own title/body/data — used by fan-outs (scheduled recommendations, safety
 * reminders) where every recipient gets a different `recipientId` (and
 * sometimes a different payload).
 *
 * Tokens reported as invalid by Expo are removed from the database. Some
 * invalid-token errors come back synchronously in the ticket response;
 * others (commonly DeviceNotRegistered) are only reported later via the
 * getReceipts endpoint, which we poll on a short delay.
 */
export async function sendExpoPushMessages(
  messages: ExpoPushMessage[],
): Promise<void> {
  const prepared = messages
    .filter((m) => isExpoPushToken(m.to))
    .map((m) => ({
      sound: "default" as const,
      priority: "high" as const,
      ...m,
    }));
  if (prepared.length === 0) return;

  const invalidTokens: string[] = [];
  const ticketIdsToPoll: string[] = [];

  for (let i = 0; i < prepared.length; i += EXPO_BATCH_SIZE) {
    // Yield before every batch (after the first) so concurrent API
    // requests interleave with the fan-out instead of waiting for the
    // whole run to drain. Each batch involves an HTTP round-trip plus
    // synchronous JSON parsing of up to 100 ticket entries; without
    // this yield, a 50k-message run would hold the event loop in
    // continuation work for many seconds.
    if (i > 0) await yieldToEventLoop();
    const batch = prepared.slice(i, i + EXPO_BATCH_SIZE);
    const response = await postJson<ExpoPushSendResponse>(EXPO_PUSH_ENDPOINT, batch);
    if (!response) continue;

    if (response.errors?.length) {
      for (const err of response.errors) {
        console.warn(`[push] top-level error ${err.code ?? "unknown"}: ${err.message}`);
      }
    }

    const tickets = response.data ?? [];
    tickets.forEach((ticket, idx) => {
      const tokenForTicket = batch[idx]?.to;
      if (ticket.status === "error") {
        const code = ticket.details?.error;
        if (tokenForTicket && code && INVALID_TOKEN_ERROR_CODES.has(code)) {
          invalidTokens.push(tokenForTicket);
        } else {
          console.warn(`[push] ticket error ${code ?? "unknown"}: ${ticket.message ?? ""}`);
        }
        return;
      }
      if (ticket.id && tokenForTicket) {
        pendingTickets.set(ticket.id, tokenForTicket);
        ticketIdsToPoll.push(ticket.id);
      }
    });
  }

  if (invalidTokens.length > 0) {
    await removeInvalidTokens(invalidTokens);
  }

  scheduleReceiptPoll(ticketIdsToPoll);
}

/**
 * Send a single push notification to all of `tokens` (same payload for
 * everyone). Convenience wrapper around `sendExpoPushMessages`.
 */
export async function sendExpoPush(
  tokens: string[],
  payload: Omit<ExpoPushMessage, "to">,
): Promise<void> {
  const valid = Array.from(new Set(tokens.filter(isExpoPushToken)));
  if (valid.length === 0) return;
  await sendExpoPushMessages(valid.map((to) => ({ ...payload, to })));
}

/**
 * One registered push device for a user. `pushTokenId` is the database id
 * of the row in `push_tokens` and is what callers need to look up
 * per-device notification preferences.
 */
export interface RecipientPushToken {
  pushTokenId: number;
  userId: number;
  token: string;
}

/**
 * Lookup all registered Expo push devices for the given user.
 */
export async function getRecipientTokensForUser(
  userId: number,
): Promise<RecipientPushToken[]> {
  const rows = await db
    .select({
      pushTokenId: pushTokensTable.id,
      userId: pushTokensTable.userId,
      token: pushTokensTable.token,
    })
    .from(pushTokensTable)
    .where(eq(pushTokensTable.userId, userId));
  return rows;
}

/**
 * Lookup all registered Expo push devices for the given users in a single
 * query. Use this for fan-outs (admin broadcasts, scheduled batches) so we
 * touch the push_tokens table once instead of once per recipient.
 */
export async function getRecipientTokensForUsers(
  userIds: number[],
): Promise<RecipientPushToken[]> {
  if (userIds.length === 0) return [];
  const rows = await db
    .select({
      pushTokenId: pushTokensTable.id,
      userId: pushTokensTable.userId,
      token: pushTokensTable.token,
    })
    .from(pushTokensTable)
    .where(inArray(pushTokensTable.userId, userIds));
  return rows;
}

/**
 * Return the subset of `userIds` that have at least one registered push
 * device. Cheaper than `getRecipientTokensForUsers` when the caller only
 * needs to filter (not enumerate) recipients — used by the scheduler to
 * skip writing in-app notification rows for push-only campaigns
 * (recommendations, safety reminders) when nobody on the other end can
 * receive a push anyway.
 */
export async function getUserIdsWithPushTokens(
  userIds: number[],
): Promise<Set<number>> {
  if (userIds.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ userId: pushTokensTable.userId })
    .from(pushTokensTable)
    .where(inArray(pushTokensTable.userId, userIds));
  return new Set(rows.map((r) => r.userId));
}
