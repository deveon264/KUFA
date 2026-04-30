import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { createServer, type Server as HttpServer } from "node:http";
import { AddressInfo } from "node:net";
import { WebSocket } from "ws";

// Mute the Expo push pipeline so the buyer's `POST /messages/send` doesn't
// try to reach exp.host. We deliberately do NOT mock `../lib/realtime` —
// this regression test exercises the real WebSocket server end-to-end so
// that a future change to the broadcast logic, the conversations payload,
// or the chat screen's hydration source actually trips the assertions.
vi.mock("../lib/push", () => ({
  getPushTokensForUser: vi.fn(async () => []),
  getRecipientTokensForUser: vi.fn(async () => []),
  sendExpoPush: vi.fn(async () => undefined),
}));
vi.mock("../lib/notification-preferences", () => ({
  filterTokensAllowingPush: vi.fn(async (tokens: unknown[]) => tokens),
  isPushCategoryEnabled: vi.fn(async () => false),
}));

const { default: app } = await import("../app");
const { setupRealtime } = await import("../lib/realtime");
const helpers = await import("./helpers");

const {
  resetMessagingTables,
  createUser,
  createListing,
  createConversation,
} = helpers;

interface CapturedEvent {
  type?: string;
  conversationId?: number;
  readerId?: number;
  lastReadMessageId?: number;
  receiverUnreadCount?: number;
  [key: string]: unknown;
}

/**
 * One "browser context" worth of state for a participant: an authenticated
 * supertest agent for HTTP calls and a live WebSocket that mirrors what the
 * mobile app's `RealtimeContext` listens on. Captures every parsed JSON
 * frame so tests can assert what the server pushed (live `message:read`
 * path) and when.
 */
class BrowserContext {
  readonly userId: number;
  readonly token: string;
  ws: WebSocket | null = null;
  readonly received: CapturedEvent[] = [];

  constructor(userId: number, token: string) {
    this.userId = userId;
    this.token = token;
  }

  async connect(port: number): Promise<void> {
    if (this.ws) await this.disconnect();
    this.received.length = 0;
    const url = `ws://127.0.0.1:${port}/api/messages/ws?token=${encodeURIComponent(this.token)}`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.on("message", (raw) => {
      let text: string;
      try {
        text = typeof raw === "string" ? raw : raw.toString("utf8");
      } catch {
        return;
      }
      if (text === "pong") return;
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === "object") {
          this.received.push(parsed as CapturedEvent);
        }
      } catch {
        // ignore non-JSON frames (e.g. transport-level pings)
      }
    });
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => reject(err);
      ws.once("error", onError);
      ws.once("open", () => {
        ws.off("error", onError);
        resolve();
      });
    });
    // Wait for the server's "hello" frame so we know the socket is fully
    // registered in the per-user bucket before we proceed. Without this,
    // a fast send-message could race the upgrade and miss the broadcast.
    await this.waitForEvent((e) => e.type === "hello", 2_000);
  }

  async disconnect(): Promise<void> {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    if (ws.readyState === ws.CLOSED) return;
    await new Promise<void>((resolve) => {
      ws.once("close", () => resolve());
      try {
        ws.close();
      } catch {
        resolve();
      }
    });
  }

  /**
   * Resolve once an event matching the predicate has been received, or
   * reject on timeout. Polls the captured-events array (cheap and
   * deterministic) so we can find an event that arrived just before the
   * call too.
   */
  async waitForEvent(
    predicate: (event: CapturedEvent) => boolean,
    timeoutMs = 5_000,
  ): Promise<CapturedEvent> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = this.received.find(predicate);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(
      `Timed out after ${timeoutMs}ms waiting for matching event. Received: ${JSON.stringify(this.received)}`,
    );
  }
}

let httpServer: HttpServer;
let port: number;

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes("kufa_messages_test")) {
    throw new Error(
      `Test suite refused to start because DATABASE_URL is not the test database: ${process.env.DATABASE_URL}`,
    );
  }
  httpServer = createServer(app);
  setupRealtime(httpServer);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const address = httpServer.address() as AddressInfo;
  port = address.port;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    httpServer.close((err) => (err ? reject(err) : resolve())),
  );
});

beforeEach(async () => {
  await resetMessagingTables();
});

describe("Seen-tick regression: end-to-end across two browser contexts", () => {
  it(
    "no Seen before seller reads → live WebSocket Seen → Seen persists across buyer reload",
    async () => {
      const buyerUser = await createUser("Buyer");
      const sellerUser = await createUser("Seller");
      const listingId = await createListing(sellerUser.id);
      const convId = await createConversation(
        buyerUser.id,
        sellerUser.id,
        listingId,
      );

      const buyer = new BrowserContext(buyerUser.id, buyerUser.token);
      const seller = new BrowserContext(sellerUser.id, sellerUser.token);

      try {
        await buyer.connect(port);
        await seller.connect(port);

        // ── 1. Buyer sends a message to the seller. ──────────────────────
        // This is the message whose "Seen" tick we're tracking.
        const sendRes = await request(app)
          .post("/api/messages/send")
          .set("Authorization", `Bearer ${buyer.token}`)
          .send({
            conversationId: convId,
            receiverId: sellerUser.id,
            listingId,
            text: "did you get this?",
          });
        expect(sendRes.status).toBe(201);
        const sentMessageId: number = sendRes.body.id;
        expect(sentMessageId).toBeGreaterThan(0);

        // The seller's UI should have been notified that a new message
        // arrived (proves the WebSocket plumbing for the OTHER side works).
        await seller.waitForEvent((e) => e.type === "message:new");

        // ── 2. BEFORE the seller reads: NO Seen tick. ────────────────────
        //    (a) the live channel must NOT have published any
        //        `message:read` event to the buyer yet, and
        //    (b) the conversations payload — which RealtimeContext seeds
        //        `lastReadByConversation` from on cold start — must report
        //        otherLastReadMessageId === 0 for this conversation.
        const buyerReadEventsBefore = buyer.received.filter(
          (e) => e.type === "message:read",
        );
        expect(buyerReadEventsBefore).toHaveLength(0);

        const convsBefore = await request(app)
          .get("/api/messages/conversations")
          .set("Authorization", `Bearer ${buyer.token}`)
          .expect(200);
        const convBefore = (convsBefore.body as Array<{
          id: number;
          otherLastReadMessageId: number;
        }>).find((c) => c.id === convId);
        expect(convBefore).toBeDefined();
        expect(convBefore!.otherLastReadMessageId).toBe(0);

        // ── 3. Seller opens the chat — this is the live Seen path. ───────
        // GET /messages/:id is what the seller's chat screen calls when it
        // mounts, and it both (a) advances the persisted read pointer and
        // (b) publishes `message:read` to the original sender (buyer).
        await request(app)
          .get(`/api/messages/${convId}`)
          .set("Authorization", `Bearer ${seller.token}`)
          .expect(200);

        // The buyer's WebSocket must receive a matching `message:read`
        // event within a few seconds. This is the contract that makes the
        // Seen tick light up live, without any user action on the buyer.
        const liveReadEvent = await buyer.waitForEvent(
          (e) => e.type === "message:read" && e.conversationId === convId,
          3_000,
        );
        expect(liveReadEvent).toMatchObject({
          type: "message:read",
          conversationId: convId,
          readerId: sellerUser.id,
          lastReadMessageId: sentMessageId,
        });

        // ── 4. Buyer "reloads" the app (cold-start hydration path). ──────
        // Tearing down the WebSocket and re-fetching the conversations list
        // mirrors what RealtimeContext does on app launch: the in-memory
        // `lastReadByConversation` map starts empty and gets seeded from
        // the conversations payload's `otherLastReadMessageId` field.
        await buyer.disconnect();

        const convsAfter = await request(app)
          .get("/api/messages/conversations")
          .set("Authorization", `Bearer ${buyer.token}`)
          .expect(200);
        const convAfter = (convsAfter.body as Array<{
          id: number;
          otherLastReadMessageId: number;
        }>).find((c) => c.id === convId);
        expect(convAfter).toBeDefined();
        // The persisted pointer is what powers `lastSentMessageRead` in the
        // chat screen on a cold open — without this field, the Seen tick
        // would silently disappear after every app restart.
        expect(convAfter!.otherLastReadMessageId).toBe(sentMessageId);

        // ── 5. Bonus: re-open the WebSocket and confirm we can still
        // receive a fresh live event afterwards (e.g. seller sends and
        // re-reads). This protects against a regression where the live
        // path silently breaks after a reconnect.
        await buyer.connect(port);
        const followUpRes = await request(app)
          .post("/api/messages/send")
          .set("Authorization", `Bearer ${buyer.token}`)
          .send({
            conversationId: convId,
            receiverId: sellerUser.id,
            listingId,
            text: "still there?",
          });
        expect(followUpRes.status).toBe(201);
        const followUpId: number = followUpRes.body.id;
        await request(app)
          .get(`/api/messages/${convId}`)
          .set("Authorization", `Bearer ${seller.token}`)
          .expect(200);
        const followUpRead = await buyer.waitForEvent(
          (e) =>
            e.type === "message:read" &&
            e.conversationId === convId &&
            (e.lastReadMessageId ?? 0) >= followUpId,
          3_000,
        );
        expect(followUpRead.lastReadMessageId).toBe(followUpId);
      } finally {
        await buyer.disconnect();
        await seller.disconnect();
      }
    },
    20_000,
  );

  it(
    "buyer who comes online AFTER the seller reads still gets the Seen state from cold-start hydration alone",
    async () => {
      // This locks in the hydration path in isolation: if the buyer was
      // offline when `message:read` was broadcast, the live event is gone
      // forever. The Seen tick must still render correctly on the next
      // launch, purely from the conversations payload.
      const buyerUser = await createUser("Buyer");
      const sellerUser = await createUser("Seller");
      const listingId = await createListing(sellerUser.id);
      const convId = await createConversation(
        buyerUser.id,
        sellerUser.id,
        listingId,
      );

      // Connect the seller first so the buyer's POST /send doesn't fall
      // back to push (which would fan out to the mocked Expo pipeline).
      const seller = new BrowserContext(sellerUser.id, sellerUser.token);
      await seller.connect(port);

      try {
        // Buyer sends offline (no WS). All the chat screen knows about its
        // own message id will come from the GET endpoints later.
        const sendRes = await request(app)
          .post("/api/messages/send")
          .set("Authorization", `Bearer ${buyerUser.token}`)
          .send({
            conversationId: convId,
            receiverId: sellerUser.id,
            listingId,
            text: "offline send",
          });
        expect(sendRes.status).toBe(201);
        const sentMessageId: number = sendRes.body.id;

        // Seller reads while buyer is fully offline — the live event fires
        // into the void from the buyer's perspective.
        await request(app)
          .get(`/api/messages/${convId}`)
          .set("Authorization", `Bearer ${seller.token}`)
          .expect(200);

        // Buyer launches the app. Cold-start hydration reads the
        // conversations payload — the Seen tick depends ENTIRELY on
        // `otherLastReadMessageId` being present and correct here.
        const convs = await request(app)
          .get("/api/messages/conversations")
          .set("Authorization", `Bearer ${buyerUser.token}`)
          .expect(200);
        const conv = (convs.body as Array<{
          id: number;
          otherLastReadMessageId: number;
        }>).find((c) => c.id === convId);
        expect(conv).toBeDefined();
        expect(conv!.otherLastReadMessageId).toBe(sentMessageId);
      } finally {
        await seller.disconnect();
      }
    },
    15_000,
  );
});
