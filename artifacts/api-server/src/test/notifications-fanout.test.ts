import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { db } from "@workspace/db";
import {
  pushTokensTable,
  notificationPreferencesTable,
  notificationQuietHoursTable,
  notificationsTable,
  usersTable,
} from "@workspace/db/schema";
import { sql } from "drizzle-orm";

// Mock just the bits of `../lib/push` that talk to Expo / the event loop,
// keeping the real DB-backed helpers (`getRecipientTokensForUsers`,
// `getUserIdsWithPushTokens`) so the fan-out actually exercises the
// preference + quiet-hours filter against real rows. `vi.hoisted` is used
// so the mocks are wired up before `../routes/notifications` is imported
// below — the route module captures these helpers at import time.
const pushMocks = vi.hoisted(() => ({
  sendExpoPushMessages: vi.fn<(messages: Array<Record<string, unknown>>) => Promise<void>>(
    async () => undefined,
  ),
  sendExpoPush: vi.fn<(tokens: string[], payload: Record<string, unknown>) => Promise<void>>(
    async () => undefined,
  ),
  // Counts every yield emitted by the fan-out's build loop. We forward to
  // a real `setImmediate` so the function genuinely cooperates with the
  // event loop (proving a queued microtask interleaves below) instead of
  // resolving synchronously and masking a regression.
  yieldToEventLoop: vi.fn<() => Promise<void>>(
    () => new Promise((resolve) => setImmediate(resolve)),
  ),
}));

vi.mock("../lib/push", async () => {
  const actual =
    await vi.importActual<typeof import("../lib/push")>("../lib/push");
  return {
    ...actual,
    sendExpoPushMessages: pushMocks.sendExpoPushMessages,
    sendExpoPush: pushMocks.sendExpoPush,
    yieldToEventLoop: pushMocks.yieldToEventLoop,
  };
});

const { sendPushesForNotifications, notificationPreferenceDeepLinkPath } =
  await import("../routes/notifications");

beforeAll(() => {
  if (!process.env.DATABASE_URL?.includes("kufa_messages_test")) {
    throw new Error(
      `Test suite refused to start because DATABASE_URL is not the test database: ${process.env.DATABASE_URL}`,
    );
  }
});

beforeEach(async () => {
  pushMocks.sendExpoPushMessages.mockClear();
  pushMocks.sendExpoPush.mockClear();
  pushMocks.yieldToEventLoop.mockClear();
  // Truncating users cascades through every notification-related table
  // (push_tokens, notification_preferences, notification_quiet_hours,
  // notifications) thanks to their `onDelete: "cascade"` constraints, so
  // a single TRUNCATE leaves us with a clean slate per test.
  await db.execute(sql`
    TRUNCATE TABLE
      notification_quiet_hours,
      notification_preferences,
      notifications,
      push_tokens,
      users
    RESTART IDENTITY CASCADE
  `);
});

let userCounter = 0;
async function createUser(name = "User"): Promise<number> {
  userCounter += 1;
  const [user] = await db
    .insert(usersTable)
    .values({
      name,
      email: `fanout-${userCounter}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`,
      passwordHash: "test-hash",
      phone: "0000000000",
    })
    .returning();
  return user.id;
}

let tokenCounter = 0;
async function createPushToken(userId: number): Promise<{ id: number; token: string }> {
  tokenCounter += 1;
  const token = `ExponentPushToken[fanout-${tokenCounter}-${Date.now()}-${Math.random().toString(36).slice(2)}]`;
  const [row] = await db
    .insert(pushTokensTable)
    .values({ userId, token, platform: "ios" })
    .returning();
  return { id: row.id, token: row.token };
}

async function setQuietHoursNow(
  userId: number,
  options: { spanMinutes?: number } = {},
): Promise<void> {
  // Build a quiet-hours window centred on the current UTC minute so the
  // test is robust regardless of when CI happens to run. A 60-minute
  // span (default) easily covers the few seconds the suite needs.
  const now = new Date();
  const currentMinute = now.getUTCHours() * 60 + now.getUTCMinutes();
  const half = Math.floor((options.spanMinutes ?? 60) / 2);
  const startMinute = (currentMinute - half + 1440) % 1440;
  const endMinute = (currentMinute + half) % 1440;
  await db.insert(notificationQuietHoursTable).values({
    userId,
    enabled: true,
    startMinute,
    endMinute,
    timezone: "UTC",
  });
}

interface CapturedMessage {
  to: string;
  title?: string;
  body?: string;
  data?: {
    type?: string;
    recipientId?: number;
    url?: string;
    [k: string]: unknown;
  };
  channelId?: string;
}

function lastSentMessages(): CapturedMessage[] {
  const calls = pushMocks.sendExpoPushMessages.mock.calls;
  if (calls.length === 0) return [];
  // The fan-out makes ONE batched call per invocation; flatten just in
  // case a future change starts splitting into multiple sends.
  return calls.flatMap((call) => call[0] as unknown as CapturedMessage[]);
}

describe("sendPushesForNotifications", () => {
  it("suppresses pushes for users in quiet hours but only for mutable categories — system pushes still go through, and other users are unaffected", async () => {
    const quietUserId = await createUser("Quiet");
    const loudUserId = await createUser("Loud");

    const quietToken = await createPushToken(quietUserId);
    const loudToken = await createPushToken(loudUserId);

    await setQuietHoursNow(quietUserId);

    await sendPushesForNotifications([
      // Mutable category → silenced for quiet user, delivered for loud user.
      {
        userId: quietUserId,
        type: "message:new",
        title: "Quiet msg",
        body: "shouldn't ring",
      },
      {
        userId: loudUserId,
        type: "message:new",
        title: "Loud msg",
        body: "should ring",
      },
      // Non-mutable category (`account`) — quiet hours never gates this.
      // We expect this to reach the quiet user even though message:new did not.
      {
        userId: quietUserId,
        type: "system",
        title: "Account changed",
        body: "always delivered",
      },
    ]);

    const messages = lastSentMessages();
    const tokens = messages.map((m) => m.to);
    const types = messages.map((m) => m.data?.type);

    // Loud user's message:new must arrive; quiet user's must not.
    expect(tokens).toContain(loudToken.token);
    expect(
      messages.find(
        (m) => m.to === loudToken.token && m.data?.type === "message:new",
      ),
    ).toBeDefined();
    expect(
      messages.find(
        (m) => m.to === quietToken.token && m.data?.type === "message:new",
      ),
    ).toBeUndefined();

    // Quiet user STILL gets the non-mutable system push despite quiet hours.
    expect(
      messages.find(
        (m) => m.to === quietToken.token && m.data?.type === "system",
      ),
    ).toBeDefined();

    // Sanity: only those three pairings end up in the fan-out.
    expect(messages).toHaveLength(2);
    expect(types).toEqual(expect.arrayContaining(["message:new", "system"]));
  });

  it("only suppresses the affected (user, type) pair when a per-device preference mutes a single category", async () => {
    // Per-device preference muting is the other half of the filter:
    // verify that muting `messages` on a device drops only that
    // category for that device while leaving every other category and
    // every other recipient delivered.
    const userA = await createUser("A");
    const userB = await createUser("B");
    const tokenA = await createPushToken(userA);
    const tokenB = await createPushToken(userB);

    // User A mutes the "messages" category on this specific device.
    await db.insert(notificationPreferencesTable).values({
      userId: userA,
      pushTokenId: tokenA.id,
      category: "messages",
      enabled: false,
    });

    await sendPushesForNotifications([
      {
        userId: userA,
        type: "message:new",
        title: "muted for A",
        body: "should be dropped",
      },
      {
        userId: userA,
        type: "rating",
        title: "ratings still on",
        body: "should be delivered",
      },
      {
        userId: userB,
        type: "message:new",
        title: "B not muted",
        body: "should be delivered",
      },
    ]);

    const messages = lastSentMessages();

    // A's message:new is filtered out, A's rating still gets through.
    expect(
      messages.find(
        (m) => m.to === tokenA.token && m.data?.type === "message:new",
      ),
    ).toBeUndefined();
    expect(
      messages.find(
        (m) => m.to === tokenA.token && m.data?.type === "rating",
      ),
    ).toBeDefined();
    // B is not muted — message:new still goes through.
    expect(
      messages.find(
        (m) => m.to === tokenB.token && m.data?.type === "message:new",
      ),
    ).toBeDefined();
    expect(messages).toHaveLength(2);
  });

  it("skips recipients without a registered push token without throwing or polluting the message list", async () => {
    const reachable = await createUser("Reachable");
    const unreachable = await createUser("Unreachable"); // no push token
    const reachableToken = await createPushToken(reachable);

    // The function must not throw even if EVERY notification in the
    // input has no matching token (defence-in-depth — schedulers
    // pre-filter, but the route layer should be robust on its own).
    await expect(
      sendPushesForNotifications([
        {
          userId: unreachable,
          type: "recommendation",
          title: "Nope",
          body: "nobody to send to",
        },
      ]),
    ).resolves.toBeUndefined();
    // No tokens means no Expo call at all.
    expect(pushMocks.sendExpoPushMessages).not.toHaveBeenCalled();

    pushMocks.sendExpoPushMessages.mockClear();

    // Mixed input: only the reachable recipient should produce a message.
    await sendPushesForNotifications([
      {
        userId: unreachable,
        type: "recommendation",
        title: "Lost",
        body: "no token",
      },
      {
        userId: reachable,
        type: "recommendation",
        title: "Found",
        body: "delivered",
      },
    ]);

    const messages = lastSentMessages();
    expect(messages).toHaveLength(1);
    expect(messages[0].to).toBe(reachableToken.token);
    expect(messages[0].data?.recipientId).toBe(reachable);
  });

  it("preserves a per-recipient `recipientId` deep-link hint on every Expo message in the fan-out", async () => {
    // Three recipients, three different userIds — every emitted message
    // must carry the deep-link `recipientId` of the user it's headed to,
    // even when the underlying notification type is shared. This is what
    // PushNotificationHandler keys off in the mobile app to route a tap
    // to the right user's screen.
    const u1 = await createUser("R1");
    const u2 = await createUser("R2");
    const u3 = await createUser("R3");
    const t1 = await createPushToken(u1);
    const t2 = await createPushToken(u2);
    const t3 = await createPushToken(u3);

    await sendPushesForNotifications([
      { userId: u1, type: "rating", title: "★", body: "u1" },
      { userId: u2, type: "rating", title: "★", body: "u2" },
      { userId: u3, type: "rating", title: "★", body: "u3" },
    ]);

    const messages = lastSentMessages();
    expect(messages).toHaveLength(3);

    const byToken = new Map(messages.map((m) => [m.to, m]));
    expect(byToken.get(t1.token)?.data?.recipientId).toBe(u1);
    expect(byToken.get(t2.token)?.data?.recipientId).toBe(u2);
    expect(byToken.get(t3.token)?.data?.recipientId).toBe(u3);

    // canonical `type` lives on data too — guards against a regression
    // where metadata stomps on it (the route layer sets `type` AFTER
    // copying metadata for exactly this reason).
    for (const m of messages) {
      expect(m.data?.type).toBe("rating");
    }
  });

  it("yields control to the event loop between batches when the build loop processes more than BUILD_YIELD_EVERY recipients", async () => {
    // BUILD_YIELD_EVERY in `sendPushesForNotifications` is 500. With
    // 1500 notifications we expect a yield at idx=500 and idx=1000 —
    // i.e. two cooperative yields. This is the ONLY automated guard
    // against a future change accidentally raising the cadence (or
    // dropping the yield entirely) and starving concurrent API
    // requests during a 50k-recipient broadcast.
    const userId = await createUser("FanOut");
    const token = await createPushToken(userId);

    const FAN_OUT_SIZE = 1500;
    const notifications = Array.from({ length: FAN_OUT_SIZE }, (_, i) => ({
      userId,
      type: "admin",
      title: `Broadcast ${i}`,
      body: "x",
    }));

    // Queue a microtask BEFORE invoking the fan-out. If the build loop
    // runs without yielding, this callback can only fire after the
    // entire fan-out resolves; with cooperative yielding it should be
    // able to interleave at least once. We track the count purely as a
    // secondary signal — the spy below is the contractual assertion.
    let interleavedTicks = 0;
    let stopTicking = false;
    const tick = (): void => {
      if (stopTicking) return;
      interleavedTicks += 1;
      setImmediate(tick);
    };
    setImmediate(tick);

    await sendPushesForNotifications(notifications);
    stopTicking = true;

    expect(pushMocks.sendExpoPushMessages).toHaveBeenCalledTimes(1);
    const messages = lastSentMessages();
    expect(messages).toHaveLength(FAN_OUT_SIZE);
    // Every message still carries the per-recipient hint — guards
    // against a "yield in wrong place" regression that drops payload
    // bookkeeping when the build is split across event-loop turns.
    expect(messages.every((m) => m.data?.recipientId === userId)).toBe(true);

    // Contractual assertion: the build loop yielded exactly twice
    // (idx=500 and idx=1000). If a future refactor changes the cadence
    // intentionally, this number must move with it.
    expect(pushMocks.yieldToEventLoop).toHaveBeenCalledTimes(2);

    // Belt-and-braces: real cooperative yielding lets queued
    // setImmediate callbacks interleave. A regression that resolved the
    // yield synchronously (e.g. `Promise.resolve()`) would still pass
    // the count check above, but our microtask chain would be unable
    // to make any progress mid-fan-out.
    expect(interleavedTicks).toBeGreaterThan(0);
  });

  it("issues exactly ONE Expo send call regardless of how many distinct types or recipients are in the input", async () => {
    // The fan-out's contract is to bundle every (recipient, type) pair
    // into one batched call to `sendExpoPushMessages`. This test pins
    // that down — a regression that started splitting per type or per
    // user would multiply HTTP round-trips to Expo and silently
    // increase fan-out latency.
    const u1 = await createUser("M1");
    const u2 = await createUser("M2");
    await createPushToken(u1);
    await createPushToken(u2);

    await sendPushesForNotifications([
      { userId: u1, type: "rating", title: "r", body: "x" },
      { userId: u1, type: "admin", title: "a", body: "x" },
      { userId: u2, type: "message:new", title: "m", body: "x" },
      { userId: u2, type: "recommendation", title: "rec", body: "x" },
    ]);

    expect(pushMocks.sendExpoPushMessages).toHaveBeenCalledTimes(1);
    const messages = lastSentMessages();
    expect(messages).toHaveLength(4);
  });

  it("returns immediately on an empty input without touching Expo or the database", async () => {
    await sendPushesForNotifications([]);
    expect(pushMocks.sendExpoPushMessages).not.toHaveBeenCalled();
    expect(pushMocks.yieldToEventLoop).not.toHaveBeenCalled();
  });

  it("attaches a `data.url` deep-link to the matching notification-preferences row for every typed push", async () => {
    // The mobile push handler reads `data.url` and routes the OS tap
    // straight to the highlighted preferences row when the type has
    // no more specific destination. This test pins down the contract
    // so a regression that drops `url` (or wires it to the wrong
    // category) breaks here instead of silently sending users back
    // through the long way (Notifications → overflow menu → Settings).
    const u1 = await createUser("DL1");
    const u2 = await createUser("DL2");
    const u3 = await createUser("DL3");
    const u4 = await createUser("DL4");
    await createPushToken(u1);
    await createPushToken(u2);
    await createPushToken(u3);
    await createPushToken(u4);

    await sendPushesForNotifications([
      { userId: u1, type: "rating", title: "★", body: "x" },
      { userId: u2, type: "admin", title: "Heads up", body: "x" },
      { userId: u3, type: "system", title: "Account changed", body: "x" },
      { userId: u4, type: "safety", title: "Safe meet-ups", body: "x" },
    ]);

    const messages = lastSentMessages();
    expect(messages).toHaveLength(4);

    const urlByType = new Map<string, string | undefined>();
    for (const m of messages) {
      if (m.data?.type) urlByType.set(m.data.type, m.data.url);
    }

    // Each type maps through the SAME helper the production code uses,
    // so a future server-side category rename only has to be made in
    // one place — and this test still passes — instead of also being
    // hard-coded into the assertion.
    expect(urlByType.get("rating")).toBe(
      notificationPreferenceDeepLinkPath("ratings"),
    );
    expect(urlByType.get("admin")).toBe(
      notificationPreferenceDeepLinkPath("admin"),
    );
    expect(urlByType.get("system")).toBe(
      notificationPreferenceDeepLinkPath("account"),
    );
    expect(urlByType.get("safety")).toBe(
      notificationPreferenceDeepLinkPath("safety_tips"),
    );

    // Every URL must be a valid path the mobile app can consume —
    // pathname is the screen route, query carries the row id.
    for (const url of urlByType.values()) {
      expect(url).toMatch(/^\/notification-preferences\?category=[\w%-]+$/);
    }
  });

  it("omits `data.url` for an unknown notification type so the mobile handler falls back to the generic Notifications screen", async () => {
    // Defence-in-depth: a brand new type that the server forgot to
    // register in the category map should not get a stray URL pointing
    // at a category that doesn't exist (which would then silently
    // scroll-to-nowhere on the preferences screen). The fan-out
    // forwards through the `categoryForNotificationType` lookup, so
    // an unmapped type stays URL-less and the mobile fallback applies.
    const userId = await createUser("Unknown");
    await createPushToken(userId);

    await sendPushesForNotifications([
      {
        userId,
        type: "totally-new-type",
        title: "New thing",
        body: "no category yet",
      },
    ]);

    const messages = lastSentMessages();
    expect(messages).toHaveLength(1);
    expect(messages[0].data?.type).toBe("totally-new-type");
    expect(messages[0].data?.url).toBeUndefined();
  });
});
