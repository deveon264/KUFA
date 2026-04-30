import { db } from "@workspace/db";
import { messagesTable } from "@workspace/db/schema";
import { eq, like, sql } from "drizzle-orm";
import { ObjectStorageService } from "../lib/objectStorage";

const objectStorageService = new ObjectStorageService();

const VIDEO_DATA_URI_RE = /^data:(video\/[^;]+);base64,(.+)$/;
const VIDEO_URL_MARKER = "#video";

function parseVideoDataUri(value: string): { contentType: string; buffer: Buffer } | null {
  const match = value.match(VIDEO_DATA_URI_RE);
  if (!match) return null;
  const contentType = match[1] || "video/mp4";
  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length === 0) return null;
  return { contentType, buffer };
}

async function uploadVideoDataUri(value: string): Promise<string> {
  const parsed = parseVideoDataUri(value);
  if (!parsed) {
    throw new Error("value does not match data:video/<mime>;base64,<payload> or has empty payload");
  }
  const { objectId } = await objectStorageService.uploadBuffer({
    buffer: parsed.buffer,
    contentType: parsed.contentType,
  });
  return `/api/storage/objects/uploads/${objectId}${VIDEO_URL_MARKER}`;
}

async function migrateVideoMessages(): Promise<{ scanned: number; updated: number; failed: number }> {
  const rows = await db
    .select({ id: messagesTable.id, imageUrl: messagesTable.imageUrl })
    .from(messagesTable)
    .where(like(messagesTable.imageUrl, "data:video/%"));

  let updated = 0;
  let failed = 0;
  for (const row of rows) {
    if (!row.imageUrl || !row.imageUrl.startsWith("data:video/")) continue;
    try {
      const newUrl = await uploadVideoDataUri(row.imageUrl);
      await db
        .update(messagesTable)
        .set({ imageUrl: newUrl })
        .where(eq(messagesTable.id, row.id));
      console.log(`Message ${row.id}: video -> ${newUrl}`);
      updated++;
    } catch (err) {
      console.error(`Message ${row.id}: failed to migrate video:`, err);
      failed++;
    }
  }
  return { scanned: rows.length, updated, failed };
}

async function countRemaining(): Promise<number> {
  const [remaining] = (
    await db.execute(
      sql`SELECT COUNT(*)::int AS c FROM messages WHERE image_url LIKE 'data:video/%'`,
    )
  ).rows as Array<{ c: number }>;
  return remaining?.c ?? 0;
}

const stats = await migrateVideoMessages();
const remaining = await countRemaining();

console.log("");
console.log("Video migration complete:");
console.log(
  `  messages: scanned=${stats.scanned} updated=${stats.updated} failed=${stats.failed}`,
);
console.log(`  remaining data:video/ rows -> ${remaining}`);

if (stats.failed > 0) {
  console.error(`Migration finished with ${stats.failed} row failure(s).`);
}
if (remaining > 0) {
  console.error(
    `Migration left ${remaining} row(s) with data:video/ URIs still present; re-run after fixing the cause.`,
  );
}

process.exit(stats.failed + remaining > 0 ? 1 : 0);
