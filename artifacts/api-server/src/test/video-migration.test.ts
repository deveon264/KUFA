import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { db } from "@workspace/db";
import { messagesTable } from "@workspace/db/schema";
import { Readable } from "node:stream";

// `migrateAllBase64Videos` writes the migrated bytes through
// `ObjectStorageService`, which constructs a real `@google-cloud/storage`
// client wired to the Replit sidecar. We replace it with the same in-memory
// fake the upload tests use so this test exercises the full round-trip
// (parse data URI -> upload bytes -> rewrite messages.image_url) without
// touching real Object Storage.
const fakeStorage = vi.hoisted(() => {
  const files = new Map<
    string,
    { buffer: Buffer; contentType: string }
  >();

  function makeFile(bucketName: string, objectName: string) {
    const key = `${bucketName}/${objectName}`;
    return {
      name: objectName,
      bucket: { name: bucketName },
      async exists() {
        return [files.has(key)];
      },
      async save(buffer: Buffer, opts?: { contentType?: string }) {
        files.set(key, {
          buffer,
          contentType: opts?.contentType ?? "application/octet-stream",
        });
      },
      async getMetadata() {
        const f = files.get(key);
        return [f ? { contentType: f.contentType, size: f.buffer.length } : {}];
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

const { migrateAllBase64Videos } = await import("../lib/video-migration");
const helpers = await import("./helpers");
const { resetMessagingTables, createUser, createListing, createConversation } =
  helpers;

beforeAll(() => {
  if (!process.env.DATABASE_URL?.includes("kufa_messages_test")) {
    throw new Error(
      `Test suite refused to start because DATABASE_URL is not the test database: ${process.env.DATABASE_URL}`,
    );
  }
});

beforeEach(async () => {
  fakeStorage.reset();
  await resetMessagingTables();
});

const URL_RE =
  /^\/api\/storage\/objects\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}#video$/;

const TINY_VIDEO_BYTES = Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]);

async function seedConversation() {
  const seller = await createUser("Seller");
  const buyer = await createUser("Buyer");
  const listingId = await createListing(seller.id);
  const conversationId = await createConversation(buyer.id, seller.id, listingId);
  return { conversationId, senderId: buyer.id };
}

async function insertBase64VideoMessage(
  conversationId: number,
  senderId: number,
  contentType = "video/mp4",
  bytes: Buffer = TINY_VIDEO_BYTES,
): Promise<number> {
  const dataUri = `data:${contentType};base64,${bytes.toString("base64")}`;
  const [row] = await db
    .insert(messagesTable)
    .values({ conversationId, senderId, text: "", imageUrl: dataUri })
    .returning();
  return row.id;
}

describe("migrateAllBase64Videos", () => {
  it("uploads each base64 data:video/* message body to object storage and rewrites image_url to /api/storage/objects/uploads/<uuid>#video", async () => {
    const { conversationId, senderId } = await seedConversation();
    const id1 = await insertBase64VideoMessage(conversationId, senderId, "video/mp4");
    const id2 = await insertBase64VideoMessage(
      conversationId,
      senderId,
      "video/quicktime",
      Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05]),
    );

    const stats = await migrateAllBase64Videos();

    expect(stats).toEqual({ scanned: 2, updated: 2, failed: 0, remaining: 0 });

    // Both rows now point at object-storage URLs with the #video marker.
    const rows = await db
      .select({ id: messagesTable.id, imageUrl: messagesTable.imageUrl })
      .from(messagesTable);
    const byId = new Map(rows.map((r) => [r.id, r.imageUrl]));
    expect(byId.get(id1)).toMatch(URL_RE);
    expect(byId.get(id2)).toMatch(URL_RE);

    // Both blobs were actually uploaded with their original content-types
    // and bytes, so the mobile player can fetch them back.
    expect(fakeStorage.files.size).toBe(2);
    const stored = Array.from(fakeStorage.files.values());
    const types = stored.map((s) => s.contentType).sort();
    expect(types).toEqual(["video/mp4", "video/quicktime"]);
    const totalBytes = stored.reduce((acc, s) => acc + s.buffer.length, 0);
    expect(totalBytes).toBe(TINY_VIDEO_BYTES.length + 5);
  });

  it("is a no-op when no rows match (safe to run on every server start)", async () => {
    const { conversationId, senderId } = await seedConversation();
    // A non-video data URI must not be touched.
    await db.insert(messagesTable).values({
      conversationId,
      senderId,
      text: "",
      imageUrl: "data:image/png;base64,iVBORw0KGgo=",
    });

    const stats = await migrateAllBase64Videos();

    expect(stats).toEqual({ scanned: 0, updated: 0, failed: 0, remaining: 0 });
    expect(fakeStorage.files.size).toBe(0);

    const [row] = await db
      .select({ imageUrl: messagesTable.imageUrl })
      .from(messagesTable);
    expect(row.imageUrl).toBe("data:image/png;base64,iVBORw0KGgo=");
  });

  it("re-running after a successful migration does nothing (idempotent)", async () => {
    const { conversationId, senderId } = await seedConversation();
    await insertBase64VideoMessage(conversationId, senderId);

    const first = await migrateAllBase64Videos();
    expect(first.updated).toBe(1);
    expect(first.remaining).toBe(0);
    expect(fakeStorage.files.size).toBe(1);

    const second = await migrateAllBase64Videos();
    expect(second).toEqual({ scanned: 0, updated: 0, failed: 0, remaining: 0 });
    // No additional bytes uploaded on the second pass.
    expect(fakeStorage.files.size).toBe(1);
  });

  it("skips empty payloads and counts them as failures without touching the row", async () => {
    const { conversationId, senderId } = await seedConversation();
    await db.insert(messagesTable).values({
      conversationId,
      senderId,
      text: "",
      imageUrl: "data:video/mp4;base64,",
    });

    const stats = await migrateAllBase64Videos();
    expect(stats.scanned).toBe(1);
    expect(stats.updated).toBe(0);
    expect(stats.failed).toBe(1);
    // Row is left as-is so a follow-up run can decide what to do with it
    // (or an operator can delete it manually).
    expect(stats.remaining).toBe(1);

    const [unchanged] = await db
      .select({ imageUrl: messagesTable.imageUrl })
      .from(messagesTable);
    expect(unchanged.imageUrl).toBe("data:video/mp4;base64,");
    expect(fakeStorage.files.size).toBe(0);
  });
});
