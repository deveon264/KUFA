import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { Readable } from "node:stream";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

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

describe("POST /api/shops/upload-image", () => {
  // The shop apply form uploads its logo + banner BEFORE the shop row exists,
  // so this endpoint deliberately requires only auth (no approved shop). The
  // tests below pin that behaviour so a future "must own a shop" guard
  // doesn't get added by accident.
  it("stores the upload and returns a public serve URL pointing at /api/storage/objects/uploads/<uuid>", async () => {
    const user = await createUser("Shop owner");

    const res = await request(app)
      .post("/api/shops/upload-image")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", TINY_PNG, {
        filename: "logo.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(200);
    expect(res.body.fileName).toBe("logo.png");
    expect(typeof res.body.url).toBe("string");
    expect(res.body.url).toMatch(URL_RE);

    expect(fakeStorage.files.size).toBe(1);
    const [stored] = Array.from(fakeStorage.files.values());
    expect(stored.contentType).toBe("image/png");
    expect(stored.buffer.equals(TINY_PNG)).toBe(true);
  });

  it("requires authentication", async () => {
    const res = await request(app)
      .post("/api/shops/upload-image")
      .attach("image", TINY_PNG, {
        filename: "logo.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(401);
    expect(fakeStorage.files.size).toBe(0);
  });

  it("rejects requests with no `image` field", async () => {
    const user = await createUser("Shop owner");

    const res = await request(app)
      .post("/api/shops/upload-image")
      .set("Authorization", `Bearer ${user.token}`);

    expect(res.status).toBe(400);
    expect(fakeStorage.files.size).toBe(0);
  });

  it("rejects a non-image upload (text disguised as a PNG) before writing to storage", async () => {
    const user = await createUser("Shop owner");

    const FAKE_PNG = Buffer.from("nope, just text masquerading as a png", "ascii");

    const res = await request(app)
      .post("/api/shops/upload-image")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", FAKE_PNG, {
        filename: "logo.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unsupported image type/i);
    expect(fakeStorage.files.size).toBe(0);
  });

  it("works for users without an existing shop (apply-form uploads logo before the shop row exists)", async () => {
    // No shop is created here on purpose. If a future change accidentally
    // requires `loadOwnerApprovedShop`, this would flip to 403 and the
    // apply form would silently break.
    const user = await createUser("Pre-shop");

    const res = await request(app)
      .post("/api/shops/upload-image")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", TINY_PNG, {
        filename: "banner.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(200);
    expect(res.body.url).toMatch(URL_RE);
  });

  it("rejects an oversized upload with HTTP 413 before writing to storage", async () => {
    // Task #238 tightened the cap on this route from 25 MB to 2 MB
    // (vendor head-shots / logos / banners are decorative). We send 3 MB
    // so multer's `LIMIT_FILE_SIZE` triggers; the route's wrapper
    // middleware must translate that into a deterministic 413 with a
    // human-readable message instead of letting it bubble up as a
    // generic 500. The bytes start with a real PNG signature so a future
    // "sniff first" change would still hit the size guard before reading
    // the magic bytes.
    const user = await createUser("Oversize");

    const oversize = Buffer.alloc(3 * 1024 * 1024, 0x00);
    // Real PNG signature so the rejection is unambiguously about size,
    // not about MIME sniffing.
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(
      oversize,
      0,
    );

    const res = await request(app)
      .post("/api/shops/upload-image")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", oversize, {
        filename: "huge.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(413);
    expect(res.body.error).toMatch(/too large/i);
    // Critical: nothing got persisted. If multer ever switches to disk
    // storage or the wrapper forgets to short-circuit, this would flip.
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

  it("removes EXIF + GPS bytes from a shop branding upload (logo / banner)", async () => {
    // Mirrors the listing-image case: a seller's phone often embeds GPS
    // coordinates in the EXIF segment. The shop upload route must scrub
    // that before bytes reach Object Storage so the seller's home address
    // never ships to the public storefront.
    const user = await createUser("ExifShop");

    const jpegWithGps = buildJpegWithGpsExif();
    expect(jpegWithGps.includes(Buffer.from("Exif\0\0", "ascii"))).toBe(true);
    expect(
      jpegWithGps.includes(Buffer.from([0x25, 0x88, 0x04, 0x00])),
    ).toBe(true);
    expect(jpegWithGps.includes(Buffer.from([0xfb, 0x07, 0x00, 0x00]))).toBe(
      true,
    );

    const res = await request(app)
      .post("/api/shops/upload-image")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", jpegWithGps, {
        filename: "banner.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(200);
    expect(fakeStorage.files.size).toBe(1);

    const [stored] = Array.from(fakeStorage.files.values());
    expect(stored.contentType).toBe("image/jpeg");
    // Still a JPEG (SOI…EOI), just without the APP1 segment.
    expect(stored.buffer[0]).toBe(0xff);
    expect(stored.buffer[1]).toBe(0xd8);
    expect(stored.buffer[stored.buffer.length - 2]).toBe(0xff);
    expect(stored.buffer[stored.buffer.length - 1]).toBe(0xd9);
    // No EXIF header, no GPS IFD pointer, no GPS payload bytes,
    // no surviving APP1 marker.
    expect(stored.buffer.includes(Buffer.from("Exif\0\0", "ascii"))).toBe(
      false,
    );
    expect(stored.buffer.includes(Buffer.from([0x25, 0x88, 0x04, 0x00]))).toBe(
      false,
    );
    expect(stored.buffer.includes(Buffer.from([0xfb, 0x07, 0x00, 0x00]))).toBe(
      false,
    );
    expect(stored.buffer.includes(Buffer.from([0xff, 0xe1]))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// PNG: eXIf + iTXt chunks must be dropped
// ---------------------------------------------------------------------------
//
// PNG embeds GPS-bearing metadata in two distinct places: the binary `eXIf`
// chunk (a TIFF blob just like JPEG's APP1) and the textual `iTXt` chunk
// (where Adobe's XMP packets land, often containing exif:GPSLatitude /
// exif:GPSLongitude). The PNG path in `imageMetadata.ts` walks the chunk
// stream and drops both — this test wires that contract end-to-end through
// the upload route.
function buildPngWithExifAndItxt() {
  const SIGNATURE = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);

  // Build a chunk: 4-byte big-endian length (data only) + 4-byte ASCII type
  // + data + 4-byte CRC. The stripper does not validate CRCs, so a zero
  // placeholder is fine.
  function chunk(type: string, data: Buffer): Buffer {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    return Buffer.concat([
      len,
      Buffer.from(type, "ascii"),
      data,
      Buffer.from([0x00, 0x00, 0x00, 0x00]),
    ]);
  }

  // IHDR: 1x1, 8-bit grayscale. Required so the file looks like a PNG to
  // any chunk-walker, even though we never decode the pixels.
  const ihdrData = Buffer.from([
    0x00, 0x00, 0x00, 0x01, // width
    0x00, 0x00, 0x00, 0x01, // height
    0x08, // bit depth
    0x00, // color type (grayscale)
    0x00, // compression
    0x00, // filter
    0x00, // interlace
  ]);

  // eXIf payload: a TIFF (little-endian) with a GPS IFD whose values use
  // the same recognisable byte patterns as the JPEG fixture, so the
  // assertions below can pin down whether the bytes survived.
  const exifGpsPayload = Buffer.from([
    // TIFF header (LE), IFD0 at offset 8
    0x49, 0x49, 0x2a, 0x00,
    0x08, 0x00, 0x00, 0x00,
    // IFD0: 1 entry (GPSInfo pointer = 0x8825) -> offset 0x1a (26)
    0x01, 0x00,
    0x25, 0x88, 0x04, 0x00, 0x01, 0x00, 0x00, 0x00, 0x1a, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, // next IFD = 0
    // GPS IFD: 1 entry, GPSLatitude (RATIONAL[3]) -> data at offset 0x2c (44)
    0x01, 0x00,
    0x02, 0x00, 0x05, 0x00, 0x03, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, // next IFD = 0
    // GPSLatitude rationals: 37/1, 25/1, 2043/100. The seconds numerator
    // (2043 = 0x07FB, little-endian -> FB 07 00 00) is what we sniff for.
    0x25, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00,
    0x19, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00,
    0xfb, 0x07, 0x00, 0x00, 0x64, 0x00, 0x00, 0x00,
  ]);

  // iTXt payload: keyword "XML:com.adobe.xmp" (uncompressed) carrying a
  // tiny XMP packet with a GPS coordinate string. The marker substring
  // "GPSLatitude>37.4" is what we sniff for after upload.
  const itxtData = Buffer.concat([
    Buffer.from("XML:com.adobe.xmp\0", "ascii"),
    Buffer.from([0x00, 0x00]), // compression flag = 0, compression method = 0
    Buffer.from("\0", "ascii"), // language tag (empty)
    Buffer.from("\0", "ascii"), // translated keyword (empty)
    Buffer.from(
      '<x:xmpmeta xmlns:exif="http://ns.adobe.com/exif/1.0/">' +
        "<exif:GPSLatitude>37.4</exif:GPSLatitude>" +
        "<exif:GPSLongitude>-122.1</exif:GPSLongitude>" +
        "</x:xmpmeta>",
      "utf8",
    ),
  ]);

  // Minimal IDAT — bytes are arbitrary because the test never decodes
  // the pixels. Chosen so it does not coincidentally contain any of the
  // GPS marker byte sequences we look for below.
  const idatData = Buffer.from([
    0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01,
  ]);

  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", ihdrData),
    chunk("eXIf", exifGpsPayload),
    chunk("iTXt", itxtData),
    chunk("IDAT", idatData),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("EXIF / GPS metadata is stripped from PNG uploads", () => {
  it("drops both the eXIf chunk and the iTXt (XMP) chunk from a listing image", async () => {
    const user = await createUser("PngExifUploader");

    const pngWithMetadata = buildPngWithExifAndItxt();

    // Sanity-check the fixture: if the GPS markers / chunk type bytes are
    // not present in the upload, the post-upload assertions are trivially
    // true and the test proves nothing.
    expect(pngWithMetadata.includes(Buffer.from("eXIf", "ascii"))).toBe(true);
    expect(pngWithMetadata.includes(Buffer.from("iTXt", "ascii"))).toBe(true);
    expect(
      pngWithMetadata.includes(Buffer.from([0x25, 0x88, 0x04, 0x00])),
    ).toBe(true);
    expect(pngWithMetadata.includes(Buffer.from([0xfb, 0x07, 0x00, 0x00]))).toBe(
      true,
    );
    expect(pngWithMetadata.includes(Buffer.from("GPSLatitude", "ascii"))).toBe(
      true,
    );
    expect(pngWithMetadata.includes(Buffer.from("XML:com.adobe.xmp", "ascii"))).toBe(
      true,
    );

    const res = await request(app)
      .post("/api/listings/upload-image")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", pngWithMetadata, {
        filename: "vacation.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(200);
    expect(fakeStorage.files.size).toBe(1);

    const [stored] = Array.from(fakeStorage.files.values());
    expect(stored.contentType).toBe("image/png");

    // Still a valid PNG (signature preserved, IEND chunk preserved).
    expect(
      stored.buffer.slice(0, 8).equals(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ),
    ).toBe(true);
    expect(stored.buffer.includes(Buffer.from("IEND", "ascii"))).toBe(true);

    // Both metadata chunks must be gone — checking the raw 4-byte type
    // strings is sufficient because they are not present in the IDAT
    // payload of our minimal fixture.
    expect(stored.buffer.includes(Buffer.from("eXIf", "ascii"))).toBe(false);
    expect(stored.buffer.includes(Buffer.from("iTXt", "ascii"))).toBe(false);

    // And the GPS payload bytes themselves — both the binary EXIF
    // markers and the XMP text — must not survive anywhere in the stored
    // bytes.
    expect(stored.buffer.includes(Buffer.from([0x25, 0x88, 0x04, 0x00]))).toBe(
      false,
    );
    expect(stored.buffer.includes(Buffer.from([0xfb, 0x07, 0x00, 0x00]))).toBe(
      false,
    );
    expect(stored.buffer.includes(Buffer.from("GPSLatitude", "ascii"))).toBe(
      false,
    );
    expect(stored.buffer.includes(Buffer.from("XML:com.adobe.xmp", "ascii"))).toBe(
      false,
    );
  });
});

// ---------------------------------------------------------------------------
// HEIC: GPS bytes inside the EXIF item must be zeroed
// ---------------------------------------------------------------------------
//
// HEIC stores EXIF as an "item" referenced from the meta box: an `infe`
// entry inside `iinf` declares the item type ("Exif"), and a matching
// entry inside `iloc` points at the byte range living in `mdat`. The
// stripper zeroes those bytes in place rather than rewriting the offset
// tables, so the assertion is "the GPS bytes that used to be in `mdat`
// are now zero" — which is exactly what shoppers downloading the photo
// would (not) see.
function buildHeicWithGpsExif(): {
  buffer: Buffer;
  exifOffset: number;
  exifLength: number;
} {
  // ftyp box: size=16, type=ftyp, major_brand=heic, minor_version=0.
  // `sniffImageMimeType` only inspects bytes 4..12, so this minimum
  // structure is enough to be accepted as image/heic by the route.
  const ftyp = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x10]), // size = 16
    Buffer.from("ftyp", "ascii"),
    Buffer.from("heic", "ascii"), // major brand
    Buffer.from([0x00, 0x00, 0x00, 0x00]), // minor version
  ]);

  // EXIF payload that will live inside `mdat`.
  // Per HEIF, an Exif item starts with a 4-byte big-endian
  // `exif_tiff_header_offset`, followed by the TIFF blob itself. The
  // stripper zeroes the entire extent (header + TIFF), but the contract
  // we care about is "the GPS bytes are gone" — so the recognisable
  // markers below land inside the TIFF region.
  const exifPayload = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x00]), // exif_tiff_header_offset = 0
    // TIFF header (LE), IFD0 at offset 8.
    Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]),
    // IFD0: 1 entry (GPSInfo pointer = 0x8825) -> offset 26.
    Buffer.from([
      0x01, 0x00,
      0x25, 0x88, 0x04, 0x00, 0x01, 0x00, 0x00, 0x00, 0x1a, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00,
    ]),
    // GPS IFD: 1 entry, GPSLatitude (RATIONAL[3]) -> data at offset 44.
    Buffer.from([
      0x01, 0x00,
      0x02, 0x00, 0x05, 0x00, 0x03, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00,
    ]),
    // GPSLatitude rationals: 37/1, 25/1, 2043/100 — same seconds numerator
    // (0xFB 0x07) as the JPEG fixture so the assertions read identically.
    Buffer.from([
      0x25, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00,
      0x19, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00,
      0xfb, 0x07, 0x00, 0x00, 0x64, 0x00, 0x00, 0x00,
    ]),
  ]);

  // infe box describing item_id=1, item_type="Exif".
  const infeBody = Buffer.concat([
    Buffer.from([0x02, 0x00, 0x00, 0x00]), // version=2, flags=0
    Buffer.from([0x00, 0x01]), // item_id = 1
    Buffer.from([0x00, 0x00]), // item_protection_index = 0
    Buffer.from("Exif", "ascii"), // item_type
    Buffer.from([0x00]), // item_name = "" (null-terminated)
  ]);
  const infe = Buffer.concat([
    (() => {
      const sz = Buffer.alloc(4);
      sz.writeUInt32BE(8 + infeBody.length, 0);
      return sz;
    })(),
    Buffer.from("infe", "ascii"),
    infeBody,
  ]);

  // iinf box wrapping the single infe child. Version 0 means count is
  // a 16-bit field.
  const iinfBody = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x00]), // version=0, flags=0
    Buffer.from([0x00, 0x01]), // entry_count = 1
    infe,
  ]);
  const iinf = Buffer.concat([
    (() => {
      const sz = Buffer.alloc(4);
      sz.writeUInt32BE(8 + iinfBody.length, 0);
      return sz;
    })(),
    Buffer.from("iinf", "ascii"),
    iinfBody,
  ]);

  // iloc body: version=0, offsetSize=4, lengthSize=4, baseOffsetSize=0,
  // 1 item, 1 extent. We patch the extent_offset / extent_length in a
  // moment once we know the absolute file position of the EXIF payload.
  const ilocBody = Buffer.alloc(4 + 2 + 2 + 2 + 2 + 2 + 4 + 4);
  ilocBody.writeUInt32BE(0x00000000, 0); // version=0, flags=0
  ilocBody.writeUInt8(0x44, 4); // offsetSize=4 (high), lengthSize=4 (low)
  ilocBody.writeUInt8(0x00, 5); // baseOffsetSize=0, reserved=0
  ilocBody.writeUInt16BE(1, 6); // item_count = 1
  ilocBody.writeUInt16BE(1, 8); // item_id = 1
  ilocBody.writeUInt16BE(0, 10); // data_reference_index = 0
  // baseOffset is zero-width because baseOffsetSize=0, so extentCount is next.
  ilocBody.writeUInt16BE(1, 12); // extent_count = 1
  // extent_offset @14 and extent_length @18 are filled in below.
  const iloc = Buffer.concat([
    (() => {
      const sz = Buffer.alloc(4);
      sz.writeUInt32BE(8 + ilocBody.length, 0);
      return sz;
    })(),
    Buffer.from("iloc", "ascii"),
    ilocBody,
  ]);

  // meta box: 4-byte version+flags header, then iinf and iloc children.
  const metaBody = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x00]), // version+flags
    iinf,
    iloc,
  ]);
  const meta = Buffer.concat([
    (() => {
      const sz = Buffer.alloc(4);
      sz.writeUInt32BE(8 + metaBody.length, 0);
      return sz;
    })(),
    Buffer.from("meta", "ascii"),
    metaBody,
  ]);

  // mdat box: header + EXIF payload.
  const mdat = Buffer.concat([
    (() => {
      const sz = Buffer.alloc(4);
      sz.writeUInt32BE(8 + exifPayload.length, 0);
      return sz;
    })(),
    Buffer.from("mdat", "ascii"),
    exifPayload,
  ]);

  // Compute the absolute file offset where the EXIF payload bytes begin
  // (i.e. just past the mdat header), then patch it into the iloc extent
  // so the stripper can find them.
  const exifAbsoluteOffset = ftyp.length + meta.length + 8;
  const ilocExtentOffsetWithinIloc =
    8 /* header */ + 4 /* version+flags */ + 1 + 1 + 2 + 2 + 2 + 2;
  iloc.writeUInt32BE(exifAbsoluteOffset, ilocExtentOffsetWithinIloc);
  iloc.writeUInt32BE(exifPayload.length, ilocExtentOffsetWithinIloc + 4);

  // The iloc inside `meta` is a copy. Rebuild meta and the file with the
  // patched iloc so the on-wire bytes are consistent.
  const metaBodyPatched = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x00]),
    iinf,
    iloc,
  ]);
  const metaPatched = Buffer.concat([
    (() => {
      const sz = Buffer.alloc(4);
      sz.writeUInt32BE(8 + metaBodyPatched.length, 0);
      return sz;
    })(),
    Buffer.from("meta", "ascii"),
    metaBodyPatched,
  ]);

  const buffer = Buffer.concat([ftyp, metaPatched, mdat]);

  return {
    buffer,
    exifOffset: exifAbsoluteOffset,
    exifLength: exifPayload.length,
  };
}

describe("EXIF / GPS metadata is stripped from HEIC uploads", () => {
  it("zeroes the GPS bytes inside the HEIC EXIF item for a listing image", async () => {
    const user = await createUser("HeicExifUploader");

    const { buffer: heicWithGps, exifOffset, exifLength } =
      buildHeicWithGpsExif();

    // Sanity-check the fixture: the GPS markers and a non-zero EXIF item
    // payload must actually be present in the upload bytes, otherwise the
    // post-upload assertions prove nothing.
    expect(
      heicWithGps.includes(Buffer.from([0x25, 0x88, 0x04, 0x00])),
    ).toBe(true);
    expect(heicWithGps.includes(Buffer.from([0xfb, 0x07, 0x00, 0x00]))).toBe(
      true,
    );
    const exifSliceBefore = heicWithGps.slice(exifOffset, exifOffset + exifLength);
    expect(exifSliceBefore.some((b) => b !== 0)).toBe(true);

    const res = await request(app)
      .post("/api/listings/upload-image")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", heicWithGps, {
        filename: "vacation.heic",
        contentType: "image/heic",
      });

    expect(res.status).toBe(200);
    expect(fakeStorage.files.size).toBe(1);

    const [stored] = Array.from(fakeStorage.files.values());
    expect(stored.contentType).toBe("image/heic");

    // The file is the same length as the upload (the HEIC stripper zeroes
    // bytes in place rather than rewriting offsets), so the EXIF item
    // sits at the same absolute offset.
    expect(stored.buffer.length).toBe(heicWithGps.length);

    // The entire EXIF extent must be zeroed.
    const exifSliceAfter = stored.buffer.slice(exifOffset, exifOffset + exifLength);
    expect(exifSliceAfter.every((b) => b === 0)).toBe(true);

    // And those GPS marker bytes must not appear anywhere else in the
    // file either — if the stripper missed the extent and re-emitted the
    // payload elsewhere, this would fail.
    expect(stored.buffer.includes(Buffer.from([0x25, 0x88, 0x04, 0x00]))).toBe(
      false,
    );
    expect(stored.buffer.includes(Buffer.from([0xfb, 0x07, 0x00, 0x00]))).toBe(
      false,
    );

    // Container is still recognisably HEIC (ftyp box and heic brand at
    // their original offsets).
    expect(stored.buffer.slice(4, 8).toString("ascii")).toBe("ftyp");
    expect(stored.buffer.slice(8, 12).toString("ascii")).toBe("heic");
  });

  it("zeroes the EXIF item bytes inside a real-world HEIC produced by libheif", async () => {
    // The synthetic HEIC above only exercises the bare-minimum container
    // shape (ftyp + meta{iinf,iloc} + mdat). Real photos carry a much
    // richer meta box — `hdlr`, `pitm`, `iprp`/`ipco`, `ipma`, `iref` —
    // and a multi-item iloc that mixes the picture and the EXIF item.
    // This fixture is a 652-byte HEIC produced by libheif (via
    // ImageMagick) from a JPEG with embedded GPS EXIF, so the on-disk
    // structure is what an iPhone-style upload would actually look like.
    // Provenance: see `fixtures/README.md`.
    const fixturePath = join(
      dirname(fileURLToPath(import.meta.url)),
      "fixtures",
      "sample-with-gps.heic",
    );
    const realHeic = readFileSync(fixturePath);

    // Sanity-check the fixture: brand, EXIF marker presence, and the
    // recognisable GPS bytes must all be there before we upload.
    expect(realHeic.slice(4, 8).toString("ascii")).toBe("ftyp");
    expect(realHeic.slice(8, 12).toString("ascii")).toBe("heic");
    expect(realHeic.includes(Buffer.from("Exif\0\0", "ascii"))).toBe(true);
    expect(realHeic.includes(Buffer.from([0x25, 0x88, 0x04, 0x00]))).toBe(true);
    expect(realHeic.includes(Buffer.from([0xfb, 0x07, 0x00, 0x00]))).toBe(true);

    // Read the EXIF item's byte range out of the HEIC's iloc table so
    // the test pins the contract "those exact bytes are zero after
    // upload" rather than relying on hard-coded offsets that would
    // silently rot if the fixture is ever regenerated.
    const exifExtent = readExifExtentFromHeic(realHeic);
    expect(exifExtent).not.toBeNull();
    const { absoluteOffset, length } = exifExtent!;
    const exifSliceBefore = realHeic.slice(
      absoluteOffset,
      absoluteOffset + length,
    );
    expect(exifSliceBefore.some((b) => b !== 0)).toBe(true);
    expect(
      exifSliceBefore.includes(Buffer.from([0x25, 0x88, 0x04, 0x00])),
    ).toBe(true);

    const user = await createUser("HeicRealWorldUploader");
    const res = await request(app)
      .post("/api/listings/upload-image")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", realHeic, {
        filename: "iphone-photo.heic",
        contentType: "image/heic",
      });

    expect(res.status).toBe(200);
    expect(fakeStorage.files.size).toBe(1);

    const [stored] = Array.from(fakeStorage.files.values());
    expect(stored.contentType).toBe("image/heic");

    // The HEIC stripper zeroes bytes in place rather than rewriting
    // offsets, so the file length and the EXIF extent's absolute
    // position are unchanged — and the entire extent must now be zero.
    expect(stored.buffer.length).toBe(realHeic.length);
    const exifSliceAfter = stored.buffer.slice(
      absoluteOffset,
      absoluteOffset + length,
    );
    expect(exifSliceAfter.every((b) => b === 0)).toBe(true);

    // The recognisable GPS marker bytes must not appear anywhere else
    // in the stored file either — these are PII and would otherwise
    // re-leak the seller's coordinates to anyone who downloads the
    // photo.
    expect(stored.buffer.includes(Buffer.from([0x25, 0x88, 0x04, 0x00]))).toBe(
      false,
    );
    expect(stored.buffer.includes(Buffer.from([0xfb, 0x07, 0x00, 0x00]))).toBe(
      false,
    );

    // The actual EXIF block (TIFF magic "II*\0" or "MM\0*") inside the
    // EXIF item payload must be gone, which is the meaningful PII test.
    // Note: we deliberately do NOT assert that the literal "Exif"
    // identifier is gone — the stripper preserves the `infe` entry in
    // `iinf` (which contains the 4-byte item_type "Exif" as a label) so
    // the container stays structurally valid, and only zeroes the
    // payload bytes that actually carry GPS / camera data.
    expect(stored.buffer.includes(Buffer.from([0x49, 0x49, 0x2a, 0x00]))).toBe(
      false,
    );
    expect(stored.buffer.includes(Buffer.from([0x4d, 0x4d, 0x00, 0x2a]))).toBe(
      false,
    );

    // ftyp + heic brand still present, so the container is still
    // structurally a HEIC — just one whose EXIF item decodes to zeros.
    expect(stored.buffer.slice(4, 8).toString("ascii")).toBe("ftyp");
    expect(stored.buffer.slice(8, 12).toString("ascii")).toBe("heic");
  });
});

// Helper for the real-world HEIC test above: walk the HEIC's box tree
// to find the absolute file byte range of the `Exif` item declared in
// the meta/iinf/iloc tables. Mirrors the logic in
// `imageMetadata.ts#stripHeic` so the test reads the same offsets the
// stripper would zero.
function readExifExtentFromHeic(
  buf: Buffer,
): { absoluteOffset: number; length: number } | null {
  function readBoxes(start: number, end: number) {
    const boxes: { type: string; start: number; headerEnd: number; end: number }[] =
      [];
    let i = start;
    while (i + 8 <= end) {
      let size = buf.readUInt32BE(i);
      const type = buf.slice(i + 4, i + 8).toString("ascii");
      let headerEnd = i + 8;
      if (size === 1) {
        const hi = buf.readUInt32BE(i + 8);
        const lo = buf.readUInt32BE(i + 12);
        size = hi * 0x100000000 + lo;
        headerEnd = i + 16;
      } else if (size === 0) {
        size = end - i;
      }
      boxes.push({ type, start: i, headerEnd, end: i + size });
      i += size;
    }
    return boxes;
  }

  function readUInt(off: number, sz: number): number {
    if (sz === 0) return 0;
    if (sz === 1) return buf.readUInt8(off);
    if (sz === 2) return buf.readUInt16BE(off);
    if (sz === 4) return buf.readUInt32BE(off);
    if (sz === 8) {
      return buf.readUInt32BE(off) * 0x100000000 + buf.readUInt32BE(off + 4);
    }
    return 0;
  }

  const top = readBoxes(0, buf.length);
  const meta = top.find((b) => b.type === "meta");
  if (!meta) return null;

  const metaChildren = readBoxes(meta.headerEnd + 4, meta.end);
  const iinf = metaChildren.find((b) => b.type === "iinf");
  const iloc = metaChildren.find((b) => b.type === "iloc");
  if (!iinf || !iloc) return null;

  // Find the item_id whose item_type is "Exif" inside iinf.
  let p = iinf.headerEnd;
  const fullVersion = buf[p];
  p += 4;
  if (fullVersion === 0) p += 2;
  else p += 4;
  const infes = readBoxes(p, iinf.end);
  let exifItemId: number | null = null;
  for (const child of infes) {
    if (child.type !== "infe") continue;
    let q = child.headerEnd;
    const v = buf[q];
    q += 4;
    if (v < 2) continue;
    const id = v === 2 ? buf.readUInt16BE(q) : buf.readUInt32BE(q);
    q += v === 2 ? 2 : 4;
    q += 2;
    const itemType = buf.slice(q, q + 4).toString("ascii");
    if (itemType === "Exif") {
      exifItemId = id;
      break;
    }
  }
  if (exifItemId == null) return null;

  // Walk iloc to find the matching item_id and its first extent.
  let q = iloc.headerEnd;
  const ver = buf[q];
  q += 4;
  const sizeNibble = buf[q];
  const size2 = buf[q + 1];
  const offsetSize = (sizeNibble >> 4) & 0x0f;
  const lengthSize = sizeNibble & 0x0f;
  const baseOffsetSize = (size2 >> 4) & 0x0f;
  const indexSize = ver >= 1 ? size2 & 0x0f : 0;
  q += 2;
  const itemCount = ver < 2 ? buf.readUInt16BE(q) : buf.readUInt32BE(q);
  q += ver < 2 ? 2 : 4;

  for (let it = 0; it < itemCount; it++) {
    const itemId = ver < 2 ? buf.readUInt16BE(q) : buf.readUInt32BE(q);
    q += ver < 2 ? 2 : 4;
    if (ver >= 1) q += 2;
    q += 2;
    const baseOffset = readUInt(q, baseOffsetSize);
    q += baseOffsetSize;
    const extentCount = buf.readUInt16BE(q);
    q += 2;
    for (let e = 0; e < extentCount; e++) {
      if (ver >= 1) q += indexSize;
      const extOffset = readUInt(q, offsetSize);
      q += offsetSize;
      const extLength = readUInt(q, lengthSize);
      q += lengthSize;
      if (itemId === exifItemId) {
        return { absoluteOffset: baseOffset + extOffset, length: extLength };
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// WebP: EXIF + XMP chunks must be dropped, RIFF size patched, VP8X flags cleared
// ---------------------------------------------------------------------------
//
// WebP is a RIFF container. EXIF lives in an "EXIF" chunk and XMP lives in
// an "XMP " chunk (note the trailing space — chunk types are always 4
// ASCII bytes). The stripper must:
//   1. drop both chunks,
//   2. patch the RIFF size header (offset 4, little-endian uint32) to
//      reflect the new payload length, and
//   3. if a VP8X header is present, clear the EXIF (bit 3) and XMP
//      (bit 2) feature-flag bits in its first payload byte so decoders
//      don't go looking for chunks we just removed.
//
// A regression in any of those three steps would silently re-leak GPS
// data or produce a malformed file, so the test pins all three.
function buildWebpWithExifAndXmp() {
  function chunk(type: string, data: Buffer): Buffer {
    const header = Buffer.alloc(8);
    header.write(type, 0, 4, "ascii");
    header.writeUInt32LE(data.length, 4);
    // RIFF chunks are padded to even length; the size field reports the
    // unpadded length, so the parser knows whether to skip the pad byte.
    if (data.length % 2 === 1) {
      return Buffer.concat([header, data, Buffer.from([0x00])]);
    }
    return Buffer.concat([header, data]);
  }

  // VP8X: 10-byte payload. First byte is the feature-flag byte. Set
  // EXIF (bit 3, 0x08), XMP (bit 2, 0x04), and Alpha (bit 4, 0x10) — the
  // Alpha bit is unrelated to metadata and must survive the strip,
  // proving we cleared *only* the metadata bits.
  const vp8xPayload = Buffer.alloc(10);
  vp8xPayload[0] = 0b00011100;
  // bytes 1..3 reserved (zero), bytes 4..6 canvas width-1 (24-bit LE),
  // bytes 7..9 canvas height-1 (24-bit LE). 1x1 -> zero/zero.

  // VP8L bitstream — minimal, never decoded. Chosen so it does not
  // coincidentally contain any of the GPS / chunk-type byte sequences
  // we look for below.
  const vp8lPayload = Buffer.from([
    0x2f, 0x00, 0x00, 0x00, 0x00, 0x88, 0x88, 0x08,
  ]);

  // EXIF payload — TIFF (LE) with a GPSInfo IFD pointer. Same
  // recognisable marker bytes as the JPEG/PNG/HEIC fixtures so the
  // assertions read identically.
  const exifPayload = Buffer.from([
    // TIFF header (LE), IFD0 at offset 8
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    // IFD0: 1 entry (GPSInfo pointer = 0x8825) -> offset 26
    0x01, 0x00,
    0x25, 0x88, 0x04, 0x00, 0x01, 0x00, 0x00, 0x00, 0x1a, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, // next IFD = 0
    // GPS IFD: 1 entry, GPSLatitude RATIONAL[3] -> data at offset 44
    0x01, 0x00,
    0x02, 0x00, 0x05, 0x00, 0x03, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, // next IFD = 0
    // GPSLatitude rationals: 37/1, 25/1, 2043/100. The seconds numerator
    // (2043 = 0x07FB, little-endian -> FB 07 00 00) is the marker we
    // sniff for after the round-trip.
    0x25, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00,
    0x19, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00,
    0xfb, 0x07, 0x00, 0x00, 0x64, 0x00, 0x00, 0x00,
  ]);

  // XMP packet with a recognisable GPSLatitude string. Crafted to be an
  // odd number of bytes (153) so chunk() has to emit a RIFF pad byte —
  // exercising the stripper's handling of padded chunks rather than just
  // even-aligned ones.
  const xmpPayload = Buffer.from(
    '<x:xmpmeta xmlns:exif="http://ns.adobe.com/exif/1.0/"> ' +
      "<exif:GPSLatitude>37.4</exif:GPSLatitude>" +
      "<exif:GPSLongitude>-122.1</exif:GPSLongitude>" +
      "</x:xmpmeta>",
    "utf8",
  );

  const body = Buffer.concat([
    chunk("VP8X", vp8xPayload),
    chunk("VP8L", vp8lPayload),
    chunk("EXIF", exifPayload),
    chunk("XMP ", xmpPayload),
  ]);

  // RIFF "size" field at offset 4 covers the "WEBP" tag plus all chunks
  // (i.e. file length minus 8).
  const riff = Buffer.alloc(12);
  riff.write("RIFF", 0, 4, "ascii");
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write("WEBP", 8, 4, "ascii");

  return Buffer.concat([riff, body]);
}

// Locate a top-level RIFF chunk by its 4-byte ASCII type and return the
// slice (header + payload + pad) so the assertions can pick it out of the
// stored bytes without hard-coding offsets that would break if the
// stripper ever reorders chunks.
function findWebpChunk(buf: Buffer, type: string): Buffer | null {
  let i = 12; // skip RIFF header
  while (i + 8 <= buf.length) {
    const t = buf.slice(i, i + 4).toString("ascii");
    const size = buf.readUInt32LE(i + 4);
    let end = i + 8 + size;
    if (size % 2 === 1) end++;
    if (end > buf.length) return null;
    if (t === type) return buf.slice(i, end);
    i = end;
  }
  return null;
}

describe("EXIF / GPS metadata is stripped from WebP uploads", () => {
  it("drops the EXIF and XMP chunks, patches the RIFF size, and clears the VP8X flag bits", async () => {
    const user = await createUser("WebpExifUploader");

    const webpWithMetadata = buildWebpWithExifAndXmp();

    // Sanity-check the fixture: if the chunk type bytes or GPS marker
    // bytes are not present in the upload, the post-upload assertions
    // are trivially true and the test proves nothing.
    expect(webpWithMetadata.slice(0, 4).toString("ascii")).toBe("RIFF");
    expect(webpWithMetadata.slice(8, 12).toString("ascii")).toBe("WEBP");
    expect(webpWithMetadata.includes(Buffer.from("EXIF", "ascii"))).toBe(true);
    expect(webpWithMetadata.includes(Buffer.from("XMP ", "ascii"))).toBe(true);
    expect(
      webpWithMetadata.includes(Buffer.from([0x25, 0x88, 0x04, 0x00])),
    ).toBe(true);
    expect(
      webpWithMetadata.includes(Buffer.from([0xfb, 0x07, 0x00, 0x00])),
    ).toBe(true);
    expect(
      webpWithMetadata.includes(Buffer.from("GPSLatitude", "ascii")),
    ).toBe(true);

    // VP8X feature byte starts out with EXIF (bit 3) + XMP (bit 2) +
    // Alpha (bit 4) set.
    const vp8xBefore = findWebpChunk(webpWithMetadata, "VP8X");
    expect(vp8xBefore).not.toBeNull();
    expect(vp8xBefore![8]).toBe(0b00011100);

    const res = await request(app)
      .post("/api/listings/upload-image")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("image", webpWithMetadata, {
        filename: "vacation.webp",
        contentType: "image/webp",
      });

    expect(res.status).toBe(200);
    expect(fakeStorage.files.size).toBe(1);

    const [stored] = Array.from(fakeStorage.files.values());
    expect(stored.contentType).toBe("image/webp");

    // Still a valid WebP (RIFF / WEBP magic preserved at the head).
    expect(stored.buffer.slice(0, 4).toString("ascii")).toBe("RIFF");
    expect(stored.buffer.slice(8, 12).toString("ascii")).toBe("WEBP");

    // The EXIF and XMP chunks must be gone — checking the raw 4-byte
    // chunk-type strings is sufficient because they are not present
    // anywhere in the VP8X / VP8L payloads of this fixture.
    expect(stored.buffer.includes(Buffer.from("EXIF", "ascii"))).toBe(false);
    expect(stored.buffer.includes(Buffer.from("XMP ", "ascii"))).toBe(false);

    // And the GPS payload bytes themselves — both the binary EXIF
    // markers and the XMP text — must not survive anywhere in the
    // stored bytes.
    expect(
      stored.buffer.includes(Buffer.from([0x25, 0x88, 0x04, 0x00])),
    ).toBe(false);
    expect(
      stored.buffer.includes(Buffer.from([0xfb, 0x07, 0x00, 0x00])),
    ).toBe(false);
    expect(stored.buffer.includes(Buffer.from("GPSLatitude", "ascii"))).toBe(
      false,
    );

    // The RIFF top-level size header must be recomputed to match the
    // stripped payload. RIFF size = file length - 8 (the "RIFF" tag
    // and the size field itself are not counted).
    const riffSize = stored.buffer.readUInt32LE(4);
    expect(riffSize).toBe(stored.buffer.length - 8);

    // VP8X is still present, but its feature byte must have the EXIF
    // (bit 3) and XMP (bit 2) bits cleared. Unrelated bits — here the
    // Alpha bit (bit 4, 0x10) — must survive untouched, otherwise the
    // stripper is over-reaching and would corrupt real photos.
    const vp8xAfter = findWebpChunk(stored.buffer, "VP8X");
    expect(vp8xAfter).not.toBeNull();
    expect(vp8xAfter![8] & 0b00001100).toBe(0);
    expect(vp8xAfter![8] & 0b00010000).toBe(0b00010000);

    // VP8L bitstream chunk must survive — the stripper only touches
    // metadata chunks.
    expect(findWebpChunk(stored.buffer, "VP8L")).not.toBeNull();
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

// ─── Task #238 — POST /api/shops/upload-document ──────────────────────────────
//
// The vendor-registration flow needs to upload a TIN compliance certificate
// (PDF/DOC/DOCX or photo of the cert). It funnels through a separate route
// from listing/profile photos because:
//  - the size cap is larger (2MB vs the 1MB image cap), and
//  - the allowed MIME set is wider (PDF / Word docs in addition to images).
// We exercise happy path, oversize, mime-sniff failure, and auth here so the
// route stays honest about what it stores.

const TINY_PDF = Buffer.concat([
  // %PDF-1.4 magic header — the sniffer recognises this as application/pdf
  // regardless of what filename/content-type the client claims.
  Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1"),
  Buffer.alloc(64, 0),
]);

describe("POST /api/shops/upload-document (Task #238 — TIN compliance docs)", () => {
  it("stores a PDF upload and returns a public serve URL pointing at /api/storage/objects/uploads/<uuid>", async () => {
    const user = await createUser("VendorPdf");

    const res = await request(app)
      .post("/api/shops/upload-document")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("file", TINY_PDF, {
        filename: "tin-cert.pdf",
        contentType: "application/pdf",
      });

    expect(res.status).toBe(200);
    expect(res.body.fileName).toBe("tin-cert.pdf");
    expect(res.body.mime).toBe("application/pdf");
    expect(typeof res.body.url).toBe("string");
    expect(res.body.url).toMatch(URL_RE);

    expect(fakeStorage.files.size).toBe(1);
    const [stored] = Array.from(fakeStorage.files.values());
    expect(stored.contentType).toBe("application/pdf");
    expect(stored.buffer.equals(TINY_PDF)).toBe(true);
  });

  it("accepts an image (PNG) of the certificate as well", async () => {
    const user = await createUser("VendorImg");

    const res = await request(app)
      .post("/api/shops/upload-document")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("file", TINY_PNG, {
        filename: "tin-cert.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(200);
    expect(res.body.mime).toBe("image/png");
    expect(res.body.url).toMatch(URL_RE);
  });

  it("rejects a payload over the 2MB cap with 413 (and does not write to storage)", async () => {
    const user = await createUser("VendorBig");
    // 2.5MB of zeros prefixed with the PDF magic so the sniff would otherwise
    // succeed — multer must trip on size BEFORE the sniff is reached.
    const HUGE = Buffer.concat([TINY_PDF, Buffer.alloc(2.5 * 1024 * 1024, 0)]);

    const res = await request(app)
      .post("/api/shops/upload-document")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("file", HUGE, {
        filename: "huge.pdf",
        contentType: "application/pdf",
      });

    expect(res.status).toBe(413);
    expect(fakeStorage.files.size).toBe(0);
  });

  it("rejects an unsupported mime (text disguised as PDF) before writing to storage", async () => {
    const user = await createUser("VendorBad");
    const FAKE = Buffer.from("hello world, definitely not a real document", "ascii");

    const res = await request(app)
      .post("/api/shops/upload-document")
      .set("Authorization", `Bearer ${user.token}`)
      .attach("file", FAKE, {
        filename: "fake.pdf",
        contentType: "application/pdf",
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unsupported document/i);
    expect(fakeStorage.files.size).toBe(0);
  });

  it("rejects requests with no `file` field with 400", async () => {
    const user = await createUser("VendorNo");
    const res = await request(app)
      .post("/api/shops/upload-document")
      .set("Authorization", `Bearer ${user.token}`);
    expect(res.status).toBe(400);
    expect(fakeStorage.files.size).toBe(0);
  });

  it("requires authentication (401 when no Bearer token)", async () => {
    const res = await request(app)
      .post("/api/shops/upload-document")
      .attach("file", TINY_PDF, {
        filename: "tin-cert.pdf",
        contentType: "application/pdf",
      });
    expect(res.status).toBe(401);
    expect(fakeStorage.files.size).toBe(0);
  });
});
