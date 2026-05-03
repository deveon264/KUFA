import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { Readable } from "node:stream";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

// Mirror the in-memory `@google-cloud/storage` fake from messages-send.test.ts
// so the send-video upload path (which constructs a real GCS client via
// ObjectStorageService → Storage()) doesn't try to talk to the Replit
// sidecar at module load.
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
        opts?: { contentType?: string; metadata?: { cacheControl?: string } },
      ) {
        files.set(key, {
          buffer,
          contentType: opts?.contentType ?? "application/octet-stream",
          cacheControl: opts?.metadata?.cacheControl,
        });
      },
      async getMetadata() {
        const f = files.get(key);
        if (!f) return [{}];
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
      return { file: (objectName: string) => makeFile(bucketName, objectName) };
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

// Realtime / push mocks so the fire-and-forget broadcast that runs after the
// 201 response doesn't try to talk to a real socket / Expo push pipeline.
const realtimeMock = vi.hoisted(() => ({
  publishToUser: vi.fn(),
  publishToUsers: vi.fn(),
  hasActiveSocket: vi.fn(() => true),
}));
const pushMock = vi.hoisted(() => ({
  getRecipientTokensForUser: vi.fn(
    async () => [] as Array<{ pushTokenId: number; userId: number; token: string }>,
  ),
  sendExpoPush: vi.fn(async () => undefined),
}));
const prefsMock = vi.hoisted(() => ({
  filterTokensAllowingPush: vi.fn(async (t: unknown[]) => t),
}));

// In-memory ObjectStorageService stand-in. Records every uploadBuffer call
// so the "no orphan blob on 404" assertion can simply check the size of
// the captured map.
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
const dbMod = await import("@workspace/db");
const drizzleOrm = await import("drizzle-orm");

const { resetMessagingTables, createUser, createShopProduct, conversationsTable } =
  helpers;
const { db } = dbMod;
const { eq } = drizzleOrm;

const OBJECT_PATH_RE =
  /^\/api\/storage\/objects\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VIDEO_URL_RE =
  /^\/api\/storage\/objects\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}#video$/;

// Smallest byte sequence that satisfies the JPEG magic-byte sniffer
// (SOI 0xFFD8 + JFIF APP0 + EOI). Same fixture the send-image tests use.
function tinyJpeg(): Buffer {
  return Buffer.from([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00,
    0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xd9,
  ]);
}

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
  // one. Drain pending microtasks/timers before clearing spies.
  await new Promise((r) => setTimeout(r, 100));
  realtimeMock.publishToUser.mockClear();
  realtimeMock.publishToUsers.mockClear();
  realtimeMock.hasActiveSocket.mockClear();
  realtimeMock.hasActiveSocket.mockImplementation(() => true);
  pushMock.getRecipientTokensForUser.mockClear();
  pushMock.getRecipientTokensForUser.mockImplementation(async () => []);
  pushMock.sendExpoPush.mockClear();
  prefsMock.filterTokensAllowingPush.mockClear();
  prefsMock.filterTokensAllowingPush.mockImplementation(async (t) => t);
  objectStorageMock.reset();
  fakeStorage.reset();
  await resetMessagingTables();
});

describe("POST /api/messages/send-image (shop_product subject)", () => {
  it("creates a shop_product conversation and persists the photo serve URL when shopProductId is supplied", async () => {
    const owner = await createUser("Shop Owner");
    const buyer = await createUser("Shopper");
    const { productId } = await createShopProduct(owner.id);

    const res = await request(app)
      .post("/api/messages/send-image")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(owner.id))
      .field("shopProductId", String(productId))
      .attach("image", tinyJpeg(), {
        filename: "snap.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ senderId: buyer.id, text: "📷 Photo" });
    expect(res.body.imageUrl).toMatch(OBJECT_PATH_RE);
    expect(objectStorageMock.uploadedBuffers.size).toBe(1);

    const [conv] = await db
      .select()
      .from(conversationsTable)
      .where(eq(conversationsTable.id, res.body.conversationId))
      .limit(1);
    expect(conv.shopProductId).toBe(productId);
    expect(conv.listingId).toBeNull();
    expect(conv.buyerId).toBe(buyer.id);
    expect(conv.sellerId).toBe(owner.id);
  });

  it("reuses the existing shop_product conversation on a second image send instead of creating a duplicate", async () => {
    const owner = await createUser("Shop Owner");
    const buyer = await createUser("Shopper");
    const { productId } = await createShopProduct(owner.id);

    const first = await request(app)
      .post("/api/messages/send-image")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(owner.id))
      .field("shopProductId", String(productId))
      .attach("image", tinyJpeg(), {
        filename: "snap.jpg",
        contentType: "image/jpeg",
      });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post("/api/messages/send-image")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(owner.id))
      .field("shopProductId", String(productId))
      .attach("image", tinyJpeg(), {
        filename: "snap2.jpg",
        contentType: "image/jpeg",
      });
    expect(second.status).toBe(201);
    expect(second.body.conversationId).toBe(first.body.conversationId);
  });

  it("returns 404 (not 500) when shopProductId references a non-existent product, without leaving an orphan blob in object storage", async () => {
    const owner = await createUser("Shop Owner");
    const buyer = await createUser("Shopper");

    const res = await request(app)
      .post("/api/messages/send-image")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(owner.id))
      .field("shopProductId", "999999999")
      .attach("image", tinyJpeg(), {
        filename: "snap.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/shop product/i);
    // Subject lookup runs BEFORE the upload, so the bucket stays empty.
    expect(objectStorageMock.uploadedBuffers.size).toBe(0);
  });
});

describe("POST /api/messages/send-video (shop_product subject)", () => {
  it("creates a shop_product conversation and stores the uploaded video bytes when shopProductId is supplied", async () => {
    const owner = await createUser("Shop Owner");
    const buyer = await createUser("Shopper");
    const { productId } = await createShopProduct(owner.id);

    const videoBytes = Buffer.from("fake-mp4-bytes");
    const res = await request(app)
      .post("/api/messages/send-video")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(owner.id))
      .field("shopProductId", String(productId))
      .attach("video", videoBytes, {
        filename: "clip.mp4",
        contentType: "video/mp4",
      });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ senderId: buyer.id, text: "🎥 Video" });
    expect(res.body.imageUrl).toMatch(VIDEO_URL_RE);
    expect(objectStorageMock.uploadedBuffers.size).toBe(1);
    const [stored] = Array.from(objectStorageMock.uploadedBuffers.values());
    expect(stored.contentType).toBe("video/mp4");
    expect(stored.buffer.equals(videoBytes)).toBe(true);

    const [conv] = await db
      .select()
      .from(conversationsTable)
      .where(eq(conversationsTable.id, res.body.conversationId))
      .limit(1);
    expect(conv.shopProductId).toBe(productId);
    expect(conv.listingId).toBeNull();
    expect(conv.buyerId).toBe(buyer.id);
    expect(conv.sellerId).toBe(owner.id);
  });

  it("reuses the existing shop_product conversation on a second video send instead of creating a duplicate", async () => {
    const owner = await createUser("Shop Owner");
    const buyer = await createUser("Shopper");
    const { productId } = await createShopProduct(owner.id);

    const first = await request(app)
      .post("/api/messages/send-video")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(owner.id))
      .field("shopProductId", String(productId))
      .attach("video", Buffer.from("first"), {
        filename: "a.mp4",
        contentType: "video/mp4",
      });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post("/api/messages/send-video")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(owner.id))
      .field("shopProductId", String(productId))
      .attach("video", Buffer.from("second"), {
        filename: "b.mp4",
        contentType: "video/mp4",
      });
    expect(second.status).toBe(201);
    expect(second.body.conversationId).toBe(first.body.conversationId);
  });

  it("returns 404 when shopProductId references a non-existent product, without leaving an orphan blob in object storage", async () => {
    const owner = await createUser("Shop Owner");
    const buyer = await createUser("Shopper");

    const res = await request(app)
      .post("/api/messages/send-video")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(owner.id))
      .field("shopProductId", "999999999")
      .attach("video", Buffer.from("payload"), {
        filename: "ghost.mp4",
        contentType: "video/mp4",
      });

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/shop product/i);
    // The recently reordered video upload flow resolves the subject ->
    // conversation BEFORE streaming bytes to object storage, so a missing
    // shop product must not leave an orphan blob behind.
    expect(objectStorageMock.uploadedBuffers.size).toBe(0);
  });
});

describe("POST /api/messages/send-file (shop_product subject)", () => {
  it("creates a shop_product conversation and persists the document serve URL when shopProductId is supplied", async () => {
    const owner = await createUser("Shop Owner");
    const buyer = await createUser("Shopper");
    const { productId } = await createShopProduct(owner.id);

    const res = await request(app)
      .post("/api/messages/send-file")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(owner.id))
      .field("shopProductId", String(productId))
      .field("fileName", "spec.pdf")
      .attach("file", Buffer.from("%PDF-1.4 fake bytes"), {
        filename: "spec.pdf",
        contentType: "application/pdf",
      });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      senderId: buyer.id,
      text: "📎 File: spec.pdf",
    });
    expect(res.body.imageUrl).toMatch(OBJECT_PATH_RE);
    expect(objectStorageMock.uploadedBuffers.size).toBe(1);
    const [stored] = Array.from(objectStorageMock.uploadedBuffers.values());
    expect(stored.contentType).toBe("application/pdf");

    const [conv] = await db
      .select()
      .from(conversationsTable)
      .where(eq(conversationsTable.id, res.body.conversationId))
      .limit(1);
    expect(conv.shopProductId).toBe(productId);
    expect(conv.listingId).toBeNull();
    expect(conv.buyerId).toBe(buyer.id);
    expect(conv.sellerId).toBe(owner.id);
  });

  it("reuses the existing shop_product conversation on a second file send instead of creating a duplicate", async () => {
    const owner = await createUser("Shop Owner");
    const buyer = await createUser("Shopper");
    const { productId } = await createShopProduct(owner.id);

    const first = await request(app)
      .post("/api/messages/send-file")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(owner.id))
      .field("shopProductId", String(productId))
      .attach("file", Buffer.from("hello"), {
        filename: "notes.txt",
        contentType: "text/plain",
      });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post("/api/messages/send-file")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(owner.id))
      .field("shopProductId", String(productId))
      .attach("file", Buffer.from("world"), {
        filename: "more.txt",
        contentType: "text/plain",
      });
    expect(second.status).toBe(201);
    expect(second.body.conversationId).toBe(first.body.conversationId);
  });

  it("returns 404 when shopProductId references a non-existent product, without leaving an orphan blob in object storage", async () => {
    const owner = await createUser("Shop Owner");
    const buyer = await createUser("Shopper");

    const res = await request(app)
      .post("/api/messages/send-file")
      .set("Authorization", `Bearer ${buyer.token}`)
      .field("receiverId", String(owner.id))
      .field("shopProductId", "999999999")
      .attach("file", Buffer.from("payload"), {
        filename: "ghost.pdf",
        contentType: "application/pdf",
      });

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/shop product/i);
    // Subject lookup runs BEFORE the upload, so the bucket stays empty.
    expect(objectStorageMock.uploadedBuffers.size).toBe(0);
  });
});
