import { db } from "@workspace/db";
import { messagesTable } from "@workspace/db/schema";
import { and, eq, or, like, sql } from "drizzle-orm";
import { ObjectStorageService } from "../lib/objectStorage";

const objectStorageService = new ObjectStorageService();

// Same shape `messages.ts` writes to brand-new send-file rows; keeping
// these in lockstep is what lets the mobile renderer treat migrated rows
// indistinguishably from freshly-uploaded ones.
function buildPublicObjectPath(objectId: string): string {
  return `/api/storage/objects/uploads/${objectId}`;
}

// The send-file route stamps every document attachment's text with this
// prefix; using it in the SQL filter (alongside the data-URI shape) keeps
// the migration scoped strictly to file attachments and avoids touching
// any non-document message that happens to carry a text/* or
// application/* data URI in image_url.
const FILE_TEXT_PREFIX = "📎 File: ";

type DataUriParts = {
  contentType: string;
  buffer: Buffer;
};

function parseDataUri(value: string): DataUriParts | null {
  if (!value.startsWith("data:")) return null;
  const commaIdx = value.indexOf(",");
  if (commaIdx < 0) return null;

  const meta = value.slice(5, commaIdx);
  const payload = value.slice(commaIdx + 1);
  const semiIdx = meta.indexOf(";");
  const contentType =
    (semiIdx >= 0 ? meta.slice(0, semiIdx) : meta).trim() ||
    "application/octet-stream";
  const isBase64 =
    semiIdx >= 0 && meta.slice(semiIdx + 1).split(";").includes("base64");

  let buffer: Buffer;
  try {
    buffer = isBase64
      ? Buffer.from(payload, "base64")
      : Buffer.from(decodeURIComponent(payload), "utf8");
  } catch {
    return null;
  }
  if (buffer.length === 0) return null;
  return { contentType, buffer };
}

type Outcome =
  | "migrated"
  | "skipped_unparseable"
  | "skipped_empty"
  | "skipped_image_or_video";

async function migrateRow(id: number, imageUrl: string): Promise<Outcome> {
  const parts = parseDataUri(imageUrl);
  if (!parts) return "skipped_unparseable";
  if (parts.buffer.length === 0) return "skipped_empty";

  // Defense in depth: even though the SQL filter only selects
  // `data:application/%` and `data:text/%` rows, double-check the
  // decoded content type so a future caller of `migrateRow` can't
  // accidentally rewrite an image or video data URI through this
  // script.
  const ct = parts.contentType.toLowerCase();
  if (ct.startsWith("image/") || ct.startsWith("video/")) {
    return "skipped_image_or_video";
  }

  const { objectId } = await objectStorageService.uploadBuffer({
    buffer: parts.buffer,
    contentType: parts.contentType,
  });
  const newUrl = buildPublicObjectPath(objectId);

  await db
    .update(messagesTable)
    .set({ imageUrl: newUrl })
    .where(eq(messagesTable.id, id));

  return "migrated";
}

async function countRemaining(): Promise<number> {
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(messagesTable)
    .where(
      or(
        like(messagesTable.imageUrl, "data:application/%"),
        like(messagesTable.imageUrl, "data:text/%"),
      ),
    );
  return Number(count ?? 0);
}

const rows = await db
  .select({ id: messagesTable.id, imageUrl: messagesTable.imageUrl })
  .from(messagesTable)
  .where(
    and(
      like(messagesTable.text, `${FILE_TEXT_PREFIX}%`),
      or(
        like(messagesTable.imageUrl, "data:application/%"),
        like(messagesTable.imageUrl, "data:text/%"),
      ),
    ),
  );

console.log(`Scanning ${rows.length} base64 document message(s)...`);

let migrated = 0;
let skippedUnparseable = 0;
let skippedEmpty = 0;
let skippedImageOrVideo = 0;
let skippedNullUrl = 0;
let failed = 0;

for (const row of rows) {
  if (!row.imageUrl) {
    skippedNullUrl++;
    continue;
  }
  try {
    const outcome = await migrateRow(row.id, row.imageUrl);
    if (outcome === "migrated") {
      migrated++;
      console.log(`Migrated message ${row.id}`);
    } else if (outcome === "skipped_unparseable") {
      skippedUnparseable++;
      console.log(`Skipped message ${row.id} (unparseable data URI)`);
    } else if (outcome === "skipped_empty") {
      skippedEmpty++;
      console.log(`Skipped message ${row.id} (empty payload)`);
    } else {
      skippedImageOrVideo++;
      console.log(`Skipped message ${row.id} (image/video content type)`);
    }
  } catch (err) {
    failed++;
    console.error(`Failed to migrate message ${row.id}:`, err);
  }
}

const remaining = await countRemaining();

console.log("");
console.log("Migration complete:");
console.log(`  scanned:                ${rows.length}`);
console.log(`  migrated:               ${migrated}`);
console.log(`  skipped (null url):     ${skippedNullUrl}`);
console.log(`  skipped (unparseable):  ${skippedUnparseable}`);
console.log(`  skipped (empty):        ${skippedEmpty}`);
console.log(`  skipped (img/video):    ${skippedImageOrVideo}`);
console.log(`  failed:                 ${failed}`);
console.log(`  remaining base64 rows:  ${remaining}`);

// Enforce the task's "Done looks like": after the script runs, no row
// should still hold a `data:application/%` or `data:text/%` payload in
// `messages.image_url`. If any remain (for example because they are
// unparseable, or because more rows landed mid-run), exit non-zero so
// the operator knows another pass / manual cleanup is required.
process.exit(failed > 0 || remaining > 0 ? 1 : 0);
