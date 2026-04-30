import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { Readable } from "node:stream";

// The image upload routes (`POST /api/listings/upload-image` and
// `POST /api/users/me/profile-photo`) and the public serve route
// (`GET /api/storage/objects/*`) all funnel through `ObjectStorageService`,
// which constructs a real `@google-cloud/storage` client wired to the Replit
// sidecar. We replace that client with an in-memory fake here so the test
// suite can exercise the round-trip without touching real Object Storage.
//
// `objectStorageClient` is created at module-load time inside
// `lib/objectStorage.ts`, so the mock MUST be installed before that module
// (and therefore the routes / app) get imported.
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
            // No ACL metadata stored — getObjectAclPolicy will return null,
            // which downloadObject treats as private (still served, just
            // with `Cache-Control: private` instead of public).
            metadata: {},
          },
        ];
      },
      createReadStream() {
        const f = files.get(key);
        return Readable.from(f ? f.buffer : Buffer.alloc(0));
      },
      async setMetadata() {
        // Not exercised in these tests; ACL writes happen on a different path.
      },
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

// `ObjectStorageService` reads these env vars lazily on each call, so setting
// them here (before the app/routes import) is enough.
process.env.PRIVATE_OBJECT_DIR = "/test-bucket/private";
process.env.PUBLIC_OBJECT_SEARCH_PATHS = "/test-bucket/public";

const { default: app } = await import("../app");
const helpers = await import("./helpers");

const { resetMessagingTables, createUser } = helpers;

beforeAll(() => {
  // Sanity check: a misconfigured environment would silently target the
  // dev DB and trash user data. Refuse to run if that ever happens.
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

const TINY_PNG = Buffer.from(
  // 1x1 transparent PNG. Real bytes so the round-trip GET has something
  // recognisable to compare against.
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==",
  "base64",
);

// Upload endpoints return host-independent paths so that previously stored
// references don't 404 when the dev/preview/production domain changes.
// The mobile client resolves these against its configured API base.
const URL_RE =
  /^\/api\/storage\/objects\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("POST /api/listings/upload-image", () => {
  it("stores the upload and returns a public serve URL pointing at /api/storage/objects/uploads/<uuid>", async () => {
    const user = await createUser("Uploader");

    const res = await request(app)
      .post("/api/listings/upload-image")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", TINY_PNG, {
        filename: "photo.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(200);
    expect(res.body.fileName).toBe("photo.png");
    expect(typeof res.body.url).toBe("string");
    expect(res.body.url).toMatch(URL_RE);

    // Exactly one object was written, and its bytes match what we sent.
    expect(fakeStorage.files.size).toBe(1);
    const [stored] = Array.from(fakeStorage.files.values());
    expect(stored.contentType).toBe("image/png");
    expect(stored.buffer.equals(TINY_PNG)).toBe(true);
  });

  it("rejects requests with no `image` field", async () => {
    const user = await createUser("Uploader");

    const res = await request(app)
      .post("/api/listings/upload-image")
      .set("Authorization", `Bearer ${user.token}`);

    expect(res.status).toBe(400);
    expect(fakeStorage.files.size).toBe(0);
  });

  it("requires authentication", async () => {
    const res = await request(app)
      .post("/api/listings/upload-image")
      .attach("image", TINY_PNG, {
        filename: "photo.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(401);
    expect(fakeStorage.files.size).toBe(0);
  });

  it("rejects a PDF upload (disallowed MIME) before writing to storage", async () => {
    const user = await createUser("Uploader");

    // Real-ish PDF magic header. Even with a deceptive .png filename and
    // image/png content-type, the server should reject because the bytes
    // are not an image.
    const PDF_BYTES = Buffer.concat([
      Buffer.from("%PDF-1.4\n", "ascii"),
      Buffer.alloc(64, 0),
    ]);

    const res = await request(app)
      .post("/api/listings/upload-image")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", PDF_BYTES, {
        filename: "evil.pdf",
        contentType: "application/pdf",
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unsupported image type/i);
    expect(fakeStorage.files.size).toBe(0);
  });

  it("rejects when the client claims image/png but the bytes are not an image", async () => {
    const user = await createUser("Uploader");

    // Plain text bytes lying about being a PNG. The sniffer must look at
    // the bytes, not the client-supplied content-type.
    const FAKE_PNG = Buffer.from("not really a png, just text", "ascii");

    const res = await request(app)
      .post("/api/listings/upload-image")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", FAKE_PNG, {
        filename: "photo.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unsupported image type/i);
    expect(fakeStorage.files.size).toBe(0);
  });
});

describe("POST /api/users/me/profile-photo", () => {
  it("stores the upload and returns a public serve URL pointing at /api/storage/objects/uploads/<uuid>", async () => {
    const user = await createUser("Profile");

    const res = await request(app)
      .post("/api/users/me/profile-photo")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", TINY_PNG, {
        filename: "avatar.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(200);
    expect(res.body.fileName).toBe("avatar.png");
    expect(typeof res.body.url).toBe("string");
    expect(res.body.url).toMatch(URL_RE);

    expect(fakeStorage.files.size).toBe(1);
    const [stored] = Array.from(fakeStorage.files.values());
    expect(stored.contentType).toBe("image/png");
    expect(stored.buffer.equals(TINY_PNG)).toBe(true);
  });

  it("rejects requests with no `image` field", async () => {
    const user = await createUser("Profile");

    const res = await request(app)
      .post("/api/users/me/profile-photo")
      .set("Authorization", `Bearer ${user.token}`);

    expect(res.status).toBe(400);
    expect(fakeStorage.files.size).toBe(0);
  });

  it("requires authentication", async () => {
    const res = await request(app)
      .post("/api/users/me/profile-photo")
      .attach("image", TINY_PNG, {
        filename: "avatar.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(401);
    expect(fakeStorage.files.size).toBe(0);
  });

  it("rejects a non-image upload (text disguised as a JPEG) before writing to storage", async () => {
    const user = await createUser("Profile");

    const FAKE_JPEG = Buffer.from("hello world, definitely not a jpeg", "ascii");

    const res = await request(app)
      .post("/api/users/me/profile-photo")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", FAKE_JPEG, {
        filename: "avatar.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unsupported image type/i);
    expect(fakeStorage.files.size).toBe(0);
  });
});

describe("GET /api/storage/objects/uploads/:id round-trips the uploaded bytes", () => {
  it("serves back the same bytes and content-type that the listing-image upload returned", async () => {
    const user = await createUser("RoundTrip");

    const upload = await request(app)
      .post("/api/listings/upload-image")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", TINY_PNG, {
        filename: "photo.png",
        contentType: "image/png",
      });
    expect(upload.status).toBe(200);

    // Upload now returns a host-independent path (e.g.
    // `/api/storage/objects/uploads/<uuid>`), which supertest can hit directly.
    const path: string = upload.body.url;
    expect(path.startsWith("/api/storage/objects/uploads/")).toBe(true);

    const fetched = await request(app)
      .get(path)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => callback(null, Buffer.concat(chunks)));
      });

    expect(fetched.status).toBe(200);
    expect(fetched.headers["content-type"]).toBe("image/png");
    expect(Buffer.isBuffer(fetched.body)).toBe(true);
    expect((fetched.body as Buffer).equals(TINY_PNG)).toBe(true);
  });

  it("serves back the same bytes and content-type that the profile-photo upload returned", async () => {
    const user = await createUser("RoundTripProfile");

    const upload = await request(app)
      .post("/api/users/me/profile-photo")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", TINY_PNG, {
        filename: "avatar.png",
        contentType: "image/png",
      });
    expect(upload.status).toBe(200);

    const path: string = upload.body.url;
    expect(path.startsWith("/api/storage/objects/uploads/")).toBe(true);

    const fetched = await request(app)
      .get(path)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => callback(null, Buffer.concat(chunks)));
      });

    expect(fetched.status).toBe(200);
    expect(fetched.headers["content-type"]).toBe("image/png");
    expect((fetched.body as Buffer).equals(TINY_PNG)).toBe(true);
  });

  it("returns 404 for an object that was never uploaded", async () => {
    const res = await request(app).get(
      "/api/storage/objects/uploads/00000000-0000-0000-0000-000000000000",
    );

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Object not found" });
  });
});
