import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { Readable } from "node:stream";

// `/messages/send-video` uploads to object storage via `ObjectStorageService`,
// which constructs a real `@google-cloud/storage` client wired to the Replit
// sidecar. Replace that client with an in-memory fake so the suite can
// exercise the upload path without touching real Object Storage. Mirrors the
// fake used by storage-upload.test.ts.
const fakeStorage = vi.hoisted(() => {
  const files = new Map<
    string,
    { buffer: Buffer; contentType: string; cacheControl?: string }
  >();

  function makeFile(bucketName: string, objectName: string) {
    const key = `${bucketName}/${objectName}`;
    return {
      name: objectName,
      bucket: { name: bucketName },
      async exists() {
        return [files.has(key)];
      },
      async save(
        buffer: Buffer,
        opts?: {
          contentType?: string;
          metadata?: { cacheControl?: string };
        },
      ) {
        files.set(key, {
          buffer,
          contentType: opts?.contentType ?? "application/octet-stream",
          cacheControl: opts?.metadata?.cacheControl,
        });
      },
      async getMetadata() {
        const f = files.get(key);
        if (!f) {
          return [{}];
        }
        return [
          {
            contentType: f.contentType,
            size: f.buffer.length,
            cacheControl: f.cacheControl,
            metadata: {},
          },
        ];
      },
      createReadStream() {
        const f = files.get(key);
        return Readable.from(f ? f.buffer : Buffer.alloc(0));
      },
      async setMetadata() {},
    };
  }

  class FakeStorage {
    bucket(bucketName: string) {
      return {
        file(objectName: string) {
          return makeFile(bucketName, objectName);
        },
      };
    }
  }

  return {
    files,
    Storage: FakeStorage,
    File: class FakeFile {},
    reset() {
      files.clear();
    },
  };
});

vi.mock("@google-cloud/storage", () => ({
  Storage: fakeStorage.Storage,
  File: fakeStorage.File,
}));

process.env.PRIVATE_OBJECT_DIR = "/test-bucket/private";
process.env.PUBLIC_OBJECT_SEARCH_PATHS = "/test-bucket/public";

// Mock realtime / push BEFORE importing the app so the route handler picks up
// our spies. `hasActiveSocket` defaults to true so the broadcast path skips
// the (test-mocked) push pipeline unless a specific test flips it to false.
const realtimeMock = vi.hoisted(() => ({
  publishToUser: vi.fn(),
  publishToUsers: vi.fn(),
  hasActiveSocket: vi.fn(() => true),
}));

const pushMock = vi.hoisted(() => ({
  getRecipientTokensForUser: vi.fn(async (_userId: number) =>
    [] as Array<{ pushTokenId: number; userId: number; token: string }>,
  ),
  sendExpoPush: vi.fn(async () => undefined),
}));

const prefsMock = vi.hoisted(() => ({
  filterTokensAllowingPush: vi.fn(
    async (
      tokens: Array<{ pushTokenId: number; userId: number; token: string }>,
    ) => tokens,
  ),
}));

// Document attachments now flow through object storage instead of being
// inlined as base64 data URIs on the message row. We don't need the real
// `@google-cloud/storage` client (or the Replit sidecar) for these tests, so
// stub `ObjectStorageService` to capture the upload calls in-memory and
// return deterministic object IDs that the assertions can pin against.
const objectStorageMock = vi.hoisted(() => {
  const uploadedBuffers = new Map<
    string,
    { buffer: Buffer; contentType: string }
  >();
  let counter = 0;
  return {
    uploadedBuffers,
    reset: () => {
      uploadedBuffers.clear();
      counter = 0;
    },
    nextId: () =>
      `00000000-0000-0000-0000-${String(++counter).padStart(12, "0")}`,
    ObjectStorageService: class {
      async uploadBuffer({
        buffer,
        contentType,
      }: {
        buffer: Buffer;
        contentType: string;
      }) {
        const objectId = objectStorageMock.nextId();
        uploadedBuffers.set(objectId, { buffer, contentType });
        return { objectId, objectPath: `/objects/uploads/${objectId}` };
      }
    },
  };
});

vi.mock("../lib/realtime", () => realtimeMock);
vi.mock("../lib/push", () => pushMock);
vi.mock("../lib/notification-preferences", () => prefsMock);
vi.mock("../lib/objectStorage", () => ({
  ObjectStorageService: objectStorageMock.ObjectStorageService,
  ObjectNotFoundError: class ObjectNotFoundError extends Error {},
}));

const { default: app } = await import("../app");
const helpers = await import("./helpers");

const {
  resetMessagingTables,
  createUser,
  createListing,
  createConversation,
  insertMessage,
} = helpers;

beforeAll(() => {
  if (!process.env.DATABASE_URL?.includes("kufa_messages_test")) {
    throw new Error(
      `Test suite refused to start because DATABASE_URL is not the test database: ${process.env.DATABASE_URL}`,
    );
  }
});

beforeEach(async () => {
  // The send routes fire `void broadcastNewMessage(...)` AFTER the response,
  // so a broadcast triggered by one test can land mid-way through the next
  // one. Drain pending microtasks/timers before clearing spies so leftover
  // calls don't pollute the next test's assertions.
  await new Promise((r) => setTimeout(r, 100));
  realtimeMock.publishToUser.mockClear();
  realtimeMock.publishToUsers.mockClear();
  realtimeMock.hasActiveSocket.mockClear();
  realtimeMock.hasActiveSocket.mockImplementation(() => true);
  pushMock.getRecipientTokensForUser.mockClear();
  pushMock.getRecipientTokensForUser.mockImplementation(async () => []);
  pushMock.sendExpoPush.mockClear();
  prefsMock.filterTokensAllowingPush.mockClear();
  prefsMock.filterTokensAllowingPush.mockImplementation(
    async (tokens) => tokens,
  );
  objectStorageMock.reset();
  fakeStorage.reset();
  await resetMessagingTables();
});

const OBJECT_PATH_RE =
  /^\/api\/storage\/objects\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Chat-video uploads land in object storage and the message row stores a
// host-independent serve URL pointing at /api/storage/objects/uploads/<uuid>
// suffixed with the `#video` discriminator fragment.
const VIDEO_URL_RE =
  /^\/api\/storage\/objects\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}#video$/;

// `broadcastNewMessage` is fire-and-forget (`void broadcastNewMessage(...)`),
// so the response returns before the realtime fan-out has run. Poll the spy
// until it has been touched, then return.
async function waitForBroadcast() {
  await expect
    .poll(() => realtimeMock.publishToUsers.mock.calls.length, {
      timeout: 2000,
      interval: 10,
    })
    .toBeGreaterThan(0);
}

describe("POST /api/messages/send", () => {
  it("creates a new conversation when none exists between the two users for that listing, then returns the created message", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    const res = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ receiverId: seller.id, listingId, text: "first ping" });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      senderId: buyer.id,
      text: "first ping",
      replyToId: null,
      replyTo: null,
    });
    expect(typeof res.body.id).toBe("number");
    expect(typeof res.body.conversationId).toBe("number");
    expect(typeof res.body.createdAt).toBe("string");
  });

  it("reuses the existing conversation between the same buyer/seller for the same listing instead of creating a duplicate", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const existingConvId = await createConversation(buyer.id, seller.id, listingId);

    const res = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ receiverId: seller.id, listingId, text: "second" });

    expect(res.status).toBe(201);
    expect(res.body.conversationId).toBe(existingConvId);
  });

  it("uses the explicit conversationId when supplied and the caller is a participant", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const res = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${seller.token}`)
      .send({
        conversationId: convId,
        receiverId: buyer.id,
        listingId,
        text: "from seller",
      });

    expect(res.status).toBe(201);
    expect(res.body.conversationId).toBe(convId);
    expect(res.body.senderId).toBe(seller.id);
  });

  it("returns 400 when receiverId, listingId, or text is missing", async () => {
    const user = await createUser("User");

    await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ listingId: 1, text: "hi" })
      .expect(400);

    await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ receiverId: 2, text: "hi" })
      .expect(400);

    await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ receiverId: 2, listingId: 1 })
      .expect(400);
  });

  it("returns 403 when caller passes a conversationId they are not a participant of", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const stranger = await createUser("Stranger");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const res = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${stranger.token}`)
      .send({
        conversationId: convId,
        receiverId: buyer.id,
        listingId,
        text: "sneaky",
      });

    expect(res.status).toBe(403);
  });

  it("broadcasts message:new to the receiver with receiverUnreadCount and conversation:updated to both participants", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    // Pre-existing unread message from seller -> buyer (conversation will be
    // reused). Receiver = seller in our send below, so we want to assert that
    // the seller's receiverUnreadCount stays 0 (no messages from buyer yet
    // before our send). After our send it'll be 1.
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const res = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({
        conversationId: convId,
        receiverId: seller.id,
        listingId,
        text: "hello",
      });
    expect(res.status).toBe(201);
    const messageId = res.body.id;

    await waitForBroadcast();

    // The receiver gets a `message:new` carrying their freshly-computed
    // unread total so the OS-level badge can stay in sync from the realtime
    // stream alone.
    expect(realtimeMock.publishToUser).toHaveBeenCalledWith(seller.id, {
      type: "message:new",
      conversationId: convId,
      senderId: buyer.id,
      receiverId: seller.id,
      messageId,
      receiverUnreadCount: 1,
    });
    // Both participants get a `conversation:updated` so any open conversation
    // list refetches its row (last message preview, ordering, unread badge).
    expect(realtimeMock.publishToUsers).toHaveBeenCalledWith(
      [buyer.id, seller.id],
      { type: "conversation:updated", conversationId: convId },
    );
  });

  it("skips Expo push entirely when the receiver has an active websocket (in-app realtime is enough)", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    // Even with push tokens registered, an active socket should keep us out
    // of the OS push pipeline.
    pushMock.getRecipientTokensForUser.mockImplementation(async () => [
      { pushTokenId: 1, userId: seller.id, token: "ExponentPushToken[ABC]" },
    ]);
    realtimeMock.hasActiveSocket.mockImplementation(() => true);

    await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ receiverId: seller.id, listingId, text: "online" })
      .expect(201);

    await waitForBroadcast();

    expect(realtimeMock.hasActiveSocket).toHaveBeenCalledWith(seller.id);
    expect(pushMock.getRecipientTokensForUser).not.toHaveBeenCalled();
    expect(pushMock.sendExpoPush).not.toHaveBeenCalled();
  });

  it("fires Expo push to the receiver's tokens when no active websocket exists", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    pushMock.getRecipientTokensForUser.mockImplementation(async () => [
      { pushTokenId: 1, userId: seller.id, token: "ExponentPushToken[ABC]" },
    ]);
    realtimeMock.hasActiveSocket.mockImplementation(() => false);

    await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({ receiverId: seller.id, listingId, text: "wake up" })
      .expect(201);

    // Push send is also fire-and-forget — wait until sendExpoPush has been
    // invoked before asserting.
    await expect
      .poll(() => pushMock.sendExpoPush.mock.calls.length, {
        timeout: 2000,
        interval: 10,
      })
      .toBeGreaterThan(0);

    expect(pushMock.getRecipientTokensForUser).toHaveBeenCalledWith(seller.id);
    const firstCall = pushMock.sendExpoPush.mock.calls[0] as unknown as [
      string[],
      Record<string, unknown>,
    ];
    const [tokens, payload] = firstCall;
    expect(tokens).toEqual(["ExponentPushToken[ABC]"]);
    expect(payload).toMatchObject({
      title: "Buyer",
      body: "wake up",
      channelId: "messages",
      badge: 1,
      data: expect.objectContaining({
        type: "message:new",
        senderId: buyer.id,
        receiverId: seller.id,
      }),
    });
  });

  it("plumbs replyToId through when the original message lives in the same conversation", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const originalId = await insertMessage(convId, seller.id, "original");

    const res = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({
        conversationId: convId,
        receiverId: seller.id,
        listingId,
        text: "responding",
        replyToId: originalId,
      });

    expect(res.status).toBe(201);
    expect(res.body.replyToId).toBe(originalId);
    expect(res.body.replyTo).toEqual({
      id: originalId,
      senderId: seller.id,
      text: "original",
    });
  });

  it("strips EXIF/GPS metadata from inline data:image base64 payloads before persisting messages.image_url", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    // Hand-rolled minimal JPEG: SOI + APP1/EXIF segment carrying a single
    // GPS tag + a tiny SOF0/SOS skeleton + EOI. The pixel data is junk —
    // the test only cares that the server-side scrubber drops the APP1
    // segment so the GPS bytes never land in messages.image_url.
    function buildJpegWithExif(): Buffer {
      const exifId = Buffer.from("Exif\x00\x00", "ascii");
      const tiff = Buffer.from([
        0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // big-endian, IFD0 at 0x08
        0x00, 0x01, // 1 IFD0 entry
        0x88, 0x25, 0x00, 0x04, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x1a, // GPSInfo IFD pointer at 0x1a
        0x00, 0x00, 0x00, 0x00, // next IFD = 0
        // GPS IFD at 0x1a (relative to TIFF header start)
        0x00, 0x01, // 1 GPS entry
        0x00, 0x02, 0x00, 0x05, 0x00, 0x00, 0x00, 0x03, 0x00, 0x00, 0x00, 0x2c, // GPSLatitude rationals @0x2c
        0x00, 0x00, 0x00, 0x00, // next IFD = 0
        // 3 rationals at 0x2c
        0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00, 0x01, // 22/1 deg
        0x00, 0x00, 0x00, 0x22, 0x00, 0x00, 0x00, 0x01, // 34/1 min
        0x00, 0x00, 0x00, 0x07, 0x00, 0x00, 0x00, 0x01, // 7/1 sec
      ]);
      const exifPayload = Buffer.concat([exifId, tiff]);
      const app1Len = exifPayload.length + 2;
      const app1 = Buffer.concat([
        Buffer.from([0xff, 0xe1, (app1Len >> 8) & 0xff, app1Len & 0xff]),
        exifPayload,
      ]);
      const sof0 = Buffer.from([
        0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00,
      ]);
      const sos = Buffer.from([
        0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
      ]);
      const entropy = Buffer.from([0x00]);
      const eoi = Buffer.from([0xff, 0xd9]);
      return Buffer.concat([
        Buffer.from([0xff, 0xd8]),
        app1,
        sof0,
        sos,
        entropy,
        eoi,
      ]);
    }

    const jpegWithExif = buildJpegWithExif();
    expect(jpegWithExif.toString("binary")).toContain("Exif\x00\x00");
    const dataUri = `data:image/jpeg;base64,${jpegWithExif.toString("base64")}`;

    const res = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({
        receiverId: seller.id,
        listingId,
        text: "📷 Photo",
        imageUrl: dataUri,
      });

    expect(res.status).toBe(201);
    expect(typeof res.body.imageUrl).toBe("string");
    expect(res.body.imageUrl.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(res.body.imageUrl).not.toBe(dataUri);

    // Decode the returned bytes and prove the EXIF marker is gone — that's
    // the bytes a recipient would download, so the GPS leak is closed.
    const returnedBase64 = (res.body.imageUrl as string).slice(
      "data:image/jpeg;base64,".length,
    );
    const returnedBytes = Buffer.from(returnedBase64, "base64");
    expect(returnedBytes.toString("binary")).not.toContain("Exif\x00\x00");
    expect(returnedBytes[0]).toBe(0xff);
    expect(returnedBytes[1]).toBe(0xd8);
  });

  it("leaves non-image data URIs and object-storage URLs untouched on /messages/send", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    const objectUrl = "/api/storage/objects/uploads/abc123";
    const res1 = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({
        receiverId: seller.id,
        listingId,
        text: "📎 File: doc.pdf",
        imageUrl: objectUrl,
      });
    expect(res1.status).toBe(201);
    expect(res1.body.imageUrl).toBe(objectUrl);

    const videoDataUri = `data:video/mp4;base64,${Buffer.from("fake-mp4").toString("base64")}`;
    const res2 = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({
        receiverId: seller.id,
        listingId,
        text: "🎥 Video",
        imageUrl: videoDataUri,
      });
    expect(res2.status).toBe(201);
    expect(res2.body.imageUrl).toBe(videoDataUri);
  });

  it("ignores replyToId when the referenced message belongs to a different conversation (silent strip, not a 4xx)", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convA = await createConversation(buyer.id, seller.id, listingId);

    const otherListingId = await createListing(seller.id);
    const convB = await createConversation(buyer.id, seller.id, otherListingId);
    const foreignReplyId = await insertMessage(convB, seller.id, "elsewhere");

    const res = await request(app)
      .post("/api/messages/send")
      .set("Authorization", `Bearer ${buyer.token}`)
      .send({
        conversationId: convA,
        receiverId: seller.id,
        listingId,
        text: "replying across",
        replyToId: foreignReplyId,
      });

    expect(res.status).toBe(201);
    expect(res.body.replyToId).toBeNull();
    expect(res.body.replyTo).toBeNull();
  });
});

describe("POST /api/messages/send-video", () => {
  it("uploads the video to object storage, persists only the serve URL on the message row, and broadcasts message:new + conversation:updated", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    const videoBytes = Buffer.from("fake-mp4-bytes");
    const res = await request(app)
      .post("/api/messages/send-video")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .attach("video", videoBytes, {
        filename: "clip.mp4",
        contentType: "video/mp4",
      });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      senderId: buyer.id,
      text: "🎥 Video",
    });
    expect(typeof res.body.imageUrl).toBe("string");
    // The row stores a short, host-independent URL — never the raw bytes
    // and never a base64 data URI — so the messages table doesn't bloat
    // by ~33% per video.
    expect(res.body.imageUrl).toMatch(VIDEO_URL_RE);
    expect(res.body.imageUrl.startsWith("data:")).toBe(false);

    // Bytes round-tripped to the (faked) object storage with the right
    // content type so the serve route can stream them back later.
    expect(objectStorageMock.uploadedBuffers.size).toBe(1);
    const [stored] = Array.from(objectStorageMock.uploadedBuffers.values());
    expect(stored.contentType).toBe("video/mp4");
    expect(stored.buffer.equals(videoBytes)).toBe(true);

    const convId = res.body.conversationId;

    await waitForBroadcast();

    expect(realtimeMock.publishToUser).toHaveBeenCalledWith(seller.id, {
      type: "message:new",
      conversationId: convId,
      senderId: buyer.id,
      receiverId: seller.id,
      messageId: res.body.id,
      receiverUnreadCount: 1,
    });
    expect(realtimeMock.publishToUsers).toHaveBeenCalledWith(
      [buyer.id, seller.id],
      { type: "conversation:updated", conversationId: convId },
    );
  });

  it("returns 400 when no video file is attached", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    await request(app)
      .post("/api/messages/send-video")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .expect(400);
  });

  it("rejects oversized video uploads with a 413 before they hit the database", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    // 50 MB cap + 1 byte — should be rejected by the multer size limit.
    const oversized = Buffer.alloc(50 * 1024 * 1024 + 1, 0x41);

    const res = await request(app)
      .post("/api/messages/send-video")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .attach("video", oversized, {
        filename: "huge.mp4",
        contentType: "video/mp4",
      });

    expect(res.status).toBe(413);
    expect(res.body).toMatchObject({
      error: expect.stringMatching(/too large/i),
    });
  });

  it("rejects unsupported video mime types with a 400 before they hit the database", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    const res = await request(app)
      .post("/api/messages/send-video")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .attach("video", Buffer.from("MZ\x90\x00 fake exe"), {
        filename: "evil.exe",
        contentType: "application/x-msdownload",
      });

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      error: expect.stringMatching(/unsupported video type/i),
    });
  });

  it("does not upload to object storage when the request is missing required IDs (no orphan blobs)", async () => {
    const buyer = await createUser("Buyer");

    const res = await request(app)
      .post("/api/messages/send-video")
      .set("Authorization", `Bearer ${buyer.token}`)
      // intentionally omit receiverId/listingId
      .attach("video", Buffer.from("payload"), {
        filename: "clip.mp4",
        contentType: "video/mp4",
      });

    expect(res.status).toBe(400);
    // The validation runs BEFORE the upload, so nothing landed in storage.
    expect(objectStorageMock.uploadedBuffers.size).toBe(0);
  });

  it("does not upload to object storage when caller is not a participant of the supplied conversation", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const stranger = await createUser("Stranger");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const res = await request(app)
      .post("/api/messages/send-video")
      .set("Authorization", `Bearer ${stranger.token}`)
      .field("conversationId", String(convId))
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .attach("video", Buffer.from("payload"), {
        filename: "clip.mp4",
        contentType: "video/mp4",
      });

    expect(res.status).toBe(403);
    // Authorization check runs BEFORE the upload, so the bucket stays empty.
    expect(objectStorageMock.uploadedBuffers.size).toBe(0);
  });

  it("accepts each whitelisted video mime type and stores it in object storage with the matching content type", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    const allowed: Array<{ filename: string; contentType: string }> = [
      { filename: "clip.mp4", contentType: "video/mp4" },
      { filename: "clip.mov", contentType: "video/quicktime" },
      { filename: "clip.webm", contentType: "video/webm" },
    ];

    const seenContentTypes = new Set<string>();
    for (const { filename, contentType } of allowed) {
      const res = await request(app)
        .post("/api/messages/send-video")
        .set("Authorization", `Bearer ${buyer.token}`)
        .field("receiverId", String(seller.id))
        .field("listingId", String(listingId))
        .attach("video", Buffer.from("payload"), { filename, contentType });

      expect(res.status, `expected 201 for ${contentType}`).toBe(201);
      expect(res.body.imageUrl).toMatch(VIDEO_URL_RE);

      // The matching object in storage must carry the same content type the
      // client uploaded, so the serve route hands it back with a usable
      // Content-Type header instead of falling back to octet-stream.
      const matching = Array.from(objectStorageMock.uploadedBuffers.values()).find(
        (f) => f.contentType === contentType,
      );
      expect(matching, `expected stored object for ${contentType}`).toBeDefined();
      seenContentTypes.add(contentType);
    }
    expect(seenContentTypes.size).toBe(allowed.length);
  });
});

describe("POST /api/messages/send-file", () => {
  it("uploads the document bytes to object storage, persists only the public serve URL on the message row, and returns it", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    const res = await request(app)
      .post("/api/messages/send-file")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .field("fileName", "spec.pdf")
      .attach("file", Buffer.from("%PDF-1.4 fake bytes"), {
        filename: "spec.pdf",
        contentType: "application/pdf",
      });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      senderId: buyer.id,
      text: "📎 File: spec.pdf",
      replyToId: null,
      replyTo: null,
    });
    expect(typeof res.body.id).toBe("number");
    expect(typeof res.body.conversationId).toBe("number");
    expect(typeof res.body.imageUrl).toBe("string");
    // Critical: the row should hold a small object-storage URL, NOT a
    // multi-MB base64 data URI like before.
    expect(res.body.imageUrl).toMatch(OBJECT_PATH_RE);
    expect(res.body.imageUrl.startsWith("data:")).toBe(false);

    // The bytes should have been uploaded to object storage with the
    // declared mime type, not silently dropped.
    expect(objectStorageMock.uploadedBuffers.size).toBe(1);
    const [uploaded] = Array.from(objectStorageMock.uploadedBuffers.values());
    expect(uploaded.contentType).toBe("application/pdf");
    expect(uploaded.buffer.toString("utf8")).toBe("%PDF-1.4 fake bytes");
  });

  it("reuses the existing conversation between the same buyer/seller for the same listing instead of creating a duplicate", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const existingConvId = await createConversation(
      buyer.id,
      seller.id,
      listingId,
    );

    const res = await request(app)
      .post("/api/messages/send-file")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .attach("file", Buffer.from("hello"), {
        filename: "notes.txt",
        contentType: "text/plain",
      });

    expect(res.status).toBe(201);
    expect(res.body.conversationId).toBe(existingConvId);
  });

  it("broadcasts message:new to the receiver and conversation:updated to both participants", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    const res = await request(app)
      .post("/api/messages/send-file")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .attach("file", Buffer.from("bytes"), {
        filename: "doc.pdf",
        contentType: "application/pdf",
      });

    expect(res.status).toBe(201);
    const convId = res.body.conversationId;

    await waitForBroadcast();

    expect(realtimeMock.publishToUser).toHaveBeenCalledWith(seller.id, {
      type: "message:new",
      conversationId: convId,
      senderId: buyer.id,
      receiverId: seller.id,
      messageId: res.body.id,
      receiverUnreadCount: 1,
    });
    expect(realtimeMock.publishToUsers).toHaveBeenCalledWith(
      [buyer.id, seller.id],
      { type: "conversation:updated", conversationId: convId },
    );
  });

  it("plumbs replyToId through when the original message lives in the same conversation", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const originalId = await insertMessage(convId, seller.id, "original");

    const res = await request(app)
      .post("/api/messages/send-file")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("conversationId", String(convId))
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .field("replyToId", String(originalId))
      .attach("file", Buffer.from("bytes"), {
        filename: "doc.pdf",
        contentType: "application/pdf",
      });

    expect(res.status).toBe(201);
    expect(res.body.replyToId).toBe(originalId);
  });

  it("returns 400 when no file is attached", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    await request(app)
      .post("/api/messages/send-file")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .expect(400);
  });

  it("returns 403 when caller passes a conversationId they are not a participant of", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const stranger = await createUser("Stranger");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const res = await request(app)
      .post("/api/messages/send-file")
      .set("Authorization", `Bearer ${stranger.token}`)
      .field("conversationId", String(convId))
      .field("receiverId", String(buyer.id))
      .field("listingId", String(listingId))
      .attach("file", Buffer.from("sneaky"), {
        filename: "bad.pdf",
        contentType: "application/pdf",
      });

    expect(res.status).toBe(403);
  });

  it("rejects oversized document uploads with a 413 before they hit the database", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    // 25 MB cap + 1 byte — should be rejected by the multer size limit.
    const oversized = Buffer.alloc(25 * 1024 * 1024 + 1, 0x41);

    const res = await request(app)
      .post("/api/messages/send-file")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .attach("file", oversized, {
        filename: "huge.pdf",
        contentType: "application/pdf",
      });

    expect(res.status).toBe(413);
    expect(res.body).toMatchObject({
      error: expect.stringMatching(/too large/i),
    });
  });

  it("rejects unsupported document mime types with a 400 before they hit the database", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    const res = await request(app)
      .post("/api/messages/send-file")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .attach("file", Buffer.from("MZ\x90\x00 fake exe"), {
        filename: "evil.exe",
        contentType: "application/x-msdownload",
      });

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      error: expect.stringMatching(/unsupported file type/i),
    });
  });

  it("accepts each whitelisted office/document mime type", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    const allowed: Array<{ filename: string; contentType: string }> = [
      { filename: "spec.pdf", contentType: "application/pdf" },
      { filename: "doc.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
      { filename: "sheet.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
      { filename: "deck.pptx", contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
      { filename: "notes.txt", contentType: "text/plain" },
      { filename: "rows.csv", contentType: "text/csv" },
    ];

    for (const { filename, contentType } of allowed) {
      const before = objectStorageMock.uploadedBuffers.size;
      const res = await request(app)
        .post("/api/messages/send-file")
        .set("Authorization", `Bearer ${buyer.token}`)
        .field("receiverId", String(seller.id))
        .field("listingId", String(listingId))
        .attach("file", Buffer.from("payload"), { filename, contentType });

      expect(res.status, `expected 201 for ${contentType}`).toBe(201);
      // Each accepted file lands in object storage and the row stores the
      // serve URL — never an inflated base64 data URI.
      expect(res.body.imageUrl).toMatch(OBJECT_PATH_RE);
      expect(res.body.imageUrl.startsWith("data:")).toBe(false);
      expect(objectStorageMock.uploadedBuffers.size).toBe(before + 1);
      const lastUpload = Array.from(
        objectStorageMock.uploadedBuffers.values(),
      ).at(-1)!;
      expect(lastUpload.contentType).toBe(contentType);
    }
  });
});

describe("POST /api/messages/send-image", () => {
  // Smallest possible byte sequence that satisfies the JPEG magic-byte
  // sniffer in `imageType.ts` (SOI 0xFFD8 + JFIF APP0 header). The
  // metadata stripper happily walks this even though the body lacks a
  // real DCT/SOS payload — the stripper just drops APPn segments and
  // copies the rest, so a minimal SOI+APP0+EOI is enough for the
  // upload-path tests that don't care about decoded pixels.
  function tinyJpeg(): Buffer {
    return Buffer.from([
      0xff, 0xd8,
      0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00,
      0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
      0xff, 0xd9,
    ]);
  }

  // JPEG carrying an APP1/EXIF segment with embedded fake GPS bytes.
  // The send-image route must scrub APP1 before the bytes reach object
  // storage so a recipient who downloads the file never sees the GPS.
  function jpegWithExif(): Buffer {
    const exifPayload = Buffer.concat([
      Buffer.from("Exif\x00\x00", "binary"),
      Buffer.from("II*\x00\x08\x00\x00\x00", "binary"),
      Buffer.from("FAKE-GPS-LAT-37.7749,LNG--122.4194", "ascii"),
    ]);
    const app1Len = exifPayload.length + 2;
    const app1 = Buffer.concat([
      Buffer.from([0xff, 0xe1, (app1Len >> 8) & 0xff, app1Len & 0xff]),
      exifPayload,
    ]);
    return Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      app1,
      Buffer.from([0xff, 0xd9]),
    ]);
  }

  it("uploads the photo bytes to object storage, persists only the short serve URL on the message row, and broadcasts message:new + conversation:updated", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    const photoBytes = tinyJpeg();
    const res = await request(app)
      .post("/api/messages/send-image")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .attach("image", photoBytes, {
        filename: "snap.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      senderId: buyer.id,
      text: "📷 Photo",
    });
    expect(typeof res.body.imageUrl).toBe("string");
    // The row stores a short, host-independent URL — never the raw bytes
    // and never a base64 data URI — which is the whole point of this
    // route (chat photos used to inflate `messages.image_url` by ~33%
    // every time someone sent a picture).
    expect(res.body.imageUrl).toMatch(OBJECT_PATH_RE);
    expect(res.body.imageUrl.startsWith("data:")).toBe(false);

    // Bytes round-tripped to the (faked) object storage with the
    // sniffed content type so the serve route can stream them back
    // later with a usable Content-Type header.
    expect(objectStorageMock.uploadedBuffers.size).toBe(1);
    const [stored] = Array.from(objectStorageMock.uploadedBuffers.values());
    expect(stored.contentType).toBe("image/jpeg");

    const convId = res.body.conversationId;

    await waitForBroadcast();

    expect(realtimeMock.publishToUser).toHaveBeenCalledWith(seller.id, {
      type: "message:new",
      conversationId: convId,
      senderId: buyer.id,
      receiverId: seller.id,
      messageId: res.body.id,
      receiverUnreadCount: 1,
    });
    expect(realtimeMock.publishToUsers).toHaveBeenCalledWith(
      [buyer.id, seller.id],
      { type: "conversation:updated", conversationId: convId },
    );
  });

  it("scrubs EXIF/GPS metadata from the JPEG before it lands in object storage", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    const dirty = jpegWithExif();
    // Sanity check — the fixture really does carry the EXIF marker the
    // stripper is supposed to remove.
    expect(dirty.toString("binary")).toContain("Exif\x00\x00");
    expect(dirty.toString("binary")).toContain("FAKE-GPS-LAT");

    const res = await request(app)
      .post("/api/messages/send-image")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .attach("image", dirty, {
        filename: "geo.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(201);
    expect(res.body.imageUrl).toMatch(OBJECT_PATH_RE);

    expect(objectStorageMock.uploadedBuffers.size).toBe(1);
    const [stored] = Array.from(objectStorageMock.uploadedBuffers.values());
    // The bytes a recipient would download must NOT carry the EXIF /
    // GPS payload anymore — that's the whole reason the route runs
    // `stripImageMetadata` before uploading.
    expect(stored.buffer.toString("binary")).not.toContain("Exif\x00\x00");
    expect(stored.buffer.toString("binary")).not.toContain("FAKE-GPS-LAT");
    // The stripped output is still a valid JPEG (SOI + EOI).
    expect(stored.buffer[0]).toBe(0xff);
    expect(stored.buffer[1]).toBe(0xd8);
    expect(stored.buffer[stored.buffer.length - 2]).toBe(0xff);
    expect(stored.buffer[stored.buffer.length - 1]).toBe(0xd9);
  });

  it("uses the supplied caption text instead of the default '📷 Photo' when one is provided", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    const res = await request(app)
      .post("/api/messages/send-image")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .field("text", "look at this!")
      .attach("image", tinyJpeg(), {
        filename: "snap.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(201);
    expect(res.body.text).toBe("look at this!");
    expect(res.body.imageUrl).toMatch(OBJECT_PATH_RE);
  });

  it("returns 400 when no image file is attached", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    await request(app)
      .post("/api/messages/send-image")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .expect(400);

    // No bytes touched object storage.
    expect(objectStorageMock.uploadedBuffers.size).toBe(0);
  });

  it("rejects oversized image uploads with a 413 before they hit the database", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    // 25 MB cap + 1 byte — should be rejected by the multer size limit.
    const oversized = Buffer.alloc(25 * 1024 * 1024 + 1, 0x41);

    const res = await request(app)
      .post("/api/messages/send-image")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .attach("image", oversized, {
        filename: "huge.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(413);
    expect(res.body).toMatchObject({
      error: expect.stringMatching(/too large/i),
    });
    expect(objectStorageMock.uploadedBuffers.size).toBe(0);
  });

  it("rejects unsupported image mime types (sniffed from the actual bytes) with a 400 before they hit object storage", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);

    // The route trusts the magic bytes, not the multipart Content-Type.
    // A renamed .exe declared as image/jpeg must still get bounced
    // because the byte sniffer recognizes the MZ header as non-image.
    const res = await request(app)
      .post("/api/messages/send-image")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .attach("image", Buffer.from("MZ\x90\x00 fake exe pretending to be a jpeg"), {
        filename: "evil.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      error: expect.stringMatching(/unsupported image type/i),
    });
    expect(objectStorageMock.uploadedBuffers.size).toBe(0);
  });

  it("does not upload to object storage when the request is missing required IDs (no orphan blobs)", async () => {
    const buyer = await createUser("Buyer");

    const res = await request(app)
      .post("/api/messages/send-image")
      .set("Authorization", `Bearer ${buyer.token}`)
      // intentionally omit receiverId/listingId
      .attach("image", tinyJpeg(), {
        filename: "snap.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(400);
    // Validation runs BEFORE the upload, so nothing landed in storage.
    expect(objectStorageMock.uploadedBuffers.size).toBe(0);
  });

  it("does not upload to object storage when caller is not a participant of the supplied conversation", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const stranger = await createUser("Stranger");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const res = await request(app)
      .post("/api/messages/send-image")
      .set("Authorization", `Bearer ${stranger.token}`)
      .field("conversationId", String(convId))
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .attach("image", tinyJpeg(), {
        filename: "snap.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(403);
    // Authorization check runs BEFORE the upload, so the bucket stays empty.
    expect(objectStorageMock.uploadedBuffers.size).toBe(0);
  });

  it("reuses the existing conversation between the same buyer/seller for the same listing instead of creating a duplicate", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const existingConvId = await createConversation(
      buyer.id,
      seller.id,
      listingId,
    );

    const res = await request(app)
      .post("/api/messages/send-image")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .attach("image", tinyJpeg(), {
        filename: "snap.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(201);
    expect(res.body.conversationId).toBe(existingConvId);
  });

  it("plumbs replyToId through when the original message lives in the same conversation", async () => {
    const buyer = await createUser("Buyer");
    const seller = await createUser("Seller");
    const listingId = await createListing(seller.id);
    const convId = await createConversation(buyer.id, seller.id, listingId);

    const originalId = await insertMessage(convId, seller.id, "original");

    const res = await request(app)
      .post("/api/messages/send-image")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("conversationId", String(convId))
      .field("receiverId", String(seller.id))
      .field("listingId", String(listingId))
      .field("replyToId", String(originalId))
      .attach("image", tinyJpeg(), {
        filename: "snap.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(201);
    expect(res.body.replyToId).toBe(originalId);
  });
});
