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

// ---------------------------------------------------------------------------
// EXIF stripping
// ---------------------------------------------------------------------------
//
// Build a synthetic JPEG that carries an APP1/EXIF segment with a GPS IFD
// pointing at recognisable lat/lng rationals. The bytes are not a decodable
// photo — they're just enough JPEG marker structure for the metadata
// stripper to walk and the upload route to accept (the route only sniffs
// the magic prefix `FF D8 FF`). The GPS tag id (0x8825) and the GPS
// payload values give us specific byte sequences to look for after the
// round-trip; if any survive the upload, EXIF stripping silently failed.
function buildJpegWithGpsExif() {
  const SOI = Buffer.from([0xff, 0xd8]);

  // TIFF header (little-endian, IFD0 at offset 8)
  const tiffHeader = Buffer.from([
    0x49, 0x49, 0x2a, 0x00,
    0x08, 0x00, 0x00, 0x00,
  ]);

  // IFD0: 1 entry pointing at the GPS IFD at offset 0x1a (26).
  // IFD0 size = 2 (count) + 12 (entry) + 4 (next-IFD) = 18, so GPS IFD
  // begins at TIFF offset 8 + 18 = 26.
  const ifd0 = Buffer.from([
    0x01, 0x00,
    0x25, 0x88, 0x04, 0x00, 0x01, 0x00, 0x00, 0x00, 0x1a, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  ]);

  // GPS IFD: 4 entries (LatRef, Lat, LngRef, Lng).
  // GPS IFD size = 2 + 4*12 + 4 = 54, so the rational data sits at
  // offset 26 + 54 = 80. Lat takes 24 bytes, so Lng starts at 104.
  const gpsIfd = Buffer.from([
    0x04, 0x00,
    // GPSLatitudeRef = "N"
    0x01, 0x00, 0x02, 0x00, 0x02, 0x00, 0x00, 0x00, 0x4e, 0x00, 0x00, 0x00,
    // GPSLatitude (RATIONAL[3]) -> offset 80
    0x02, 0x00, 0x05, 0x00, 0x03, 0x00, 0x00, 0x00, 0x50, 0x00, 0x00, 0x00,
    // GPSLongitudeRef = "W"
    0x03, 0x00, 0x02, 0x00, 0x02, 0x00, 0x00, 0x00, 0x57, 0x00, 0x00, 0x00,
    // GPSLongitude (RATIONAL[3]) -> offset 104
    0x04, 0x00, 0x05, 0x00, 0x03, 0x00, 0x00, 0x00, 0x68, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  ]);

  // GPSLatitude: 37/1, 25/1, 2043/100  (Mountain View, CA-ish)
  const gpsLatData = Buffer.from([
    0x25, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00,
    0x19, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00,
    0xfb, 0x07, 0x00, 0x00, 0x64, 0x00, 0x00, 0x00,
  ]);
  // GPSLongitude: 122/1, 5/1, 594/100
  const gpsLngData = Buffer.from([
    0x7a, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00,
    0x05, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00,
    0x52, 0x02, 0x00, 0x00, 0x64, 0x00, 0x00, 0x00,
  ]);

  const exifPayload = Buffer.concat([
    Buffer.from("Exif\0\0", "ascii"),
    tiffHeader,
    ifd0,
    gpsIfd,
    gpsLatData,
    gpsLngData,
  ]);

  // APP1 length covers itself (the 2-byte length field) plus the payload.
  const app1Length = exifPayload.length + 2;
  const app1Header = Buffer.from([
    0xff, 0xe1,
    (app1Length >> 8) & 0xff,
    app1Length & 0xff,
  ]);

  const EOI = Buffer.from([0xff, 0xd9]);

  return Buffer.concat([SOI, app1Header, exifPayload, EOI]);
}

describe("EXIF / GPS metadata is stripped from uploads", () => {
  it("removes EXIF, GPS coordinates, and the APP1 marker from a listing image", async () => {
    const user = await createUser("ExifUploader");

    const jpegWithGps = buildJpegWithGpsExif();
    // Sanity-check the test fixture itself: GPS payload bytes must
    // appear in the raw upload, otherwise the assertion below is
    // trivially true and the test proves nothing.
    expect(jpegWithGps.includes(Buffer.from("Exif\0\0", "ascii"))).toBe(true);
    // GPS IFD pointer tag (0x8825, little-endian -> 0x25 0x88).
    expect(
      jpegWithGps.includes(Buffer.from([0x25, 0x88, 0x04, 0x00])),
    ).toBe(true);
    // 2043 (= 0x07FB) appears as the latitude seconds numerator.
    expect(jpegWithGps.includes(Buffer.from([0xfb, 0x07, 0x00, 0x00]))).toBe(
      true,
    );

    const res = await request(app)
      .post("/api/listings/upload-image")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", jpegWithGps, {
        filename: "vacation.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(200);
    expect(fakeStorage.files.size).toBe(1);

    const [stored] = Array.from(fakeStorage.files.values());
    expect(stored.contentType).toBe("image/jpeg");

    // Still a JPEG (starts with SOI + a marker prefix, ends with EOI).
    expect(stored.buffer[0]).toBe(0xff);
    expect(stored.buffer[1]).toBe(0xd8);
    expect(stored.buffer[stored.buffer.length - 2]).toBe(0xff);
    expect(stored.buffer[stored.buffer.length - 1]).toBe(0xd9);

    // No APP1/APP* segments left, no "Exif\0\0" header, no GPS IFD
    // pointer tag, and none of the GPS payload byte runs.
    expect(stored.buffer.includes(Buffer.from("Exif\0\0", "ascii"))).toBe(
      false,
    );
    expect(stored.buffer.includes(Buffer.from([0x25, 0x88, 0x04, 0x00]))).toBe(
      false,
    );
    expect(stored.buffer.includes(Buffer.from([0xfb, 0x07, 0x00, 0x00]))).toBe(
      false,
    );

    // Spot-check: no FF E1 (APP1) marker remains. (FF E1 inside entropy
    // data would need a preceding non-stuffed marker context, which our
    // synthetic JPEG does not have, so a plain `includes` is safe here.)
    expect(stored.buffer.includes(Buffer.from([0xff, 0xe1]))).toBe(false);
  });

  it("removes EXIF metadata from a profile photo upload too", async () => {
    const user = await createUser("ExifProfile");

    const jpegWithGps = buildJpegWithGpsExif();

    const res = await request(app)
      .post("/api/users/me/profile-photo")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", jpegWithGps, {
        filename: "selfie.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(200);
    expect(fakeStorage.files.size).toBe(1);

    const [stored] = Array.from(fakeStorage.files.values());
    expect(stored.buffer.includes(Buffer.from("Exif\0\0", "ascii"))).toBe(
      false,
    );
    expect(stored.buffer.includes(Buffer.from([0x25, 0x88, 0x04, 0x00]))).toBe(
      false,
    );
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
