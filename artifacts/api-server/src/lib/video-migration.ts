import { db } from "@workspace/db";
import { messagesTable } from "@workspace/db/schema";
import { eq, like, sql } from "drizzle-orm";
import { ObjectStorageService } from "./objectStorage";

const VIDEO_DATA_URI_RE = /^data:(video\/[^;]+);base64,(.+)$/;
const VIDEO_URL_MARKER = "#video";

export type VideoMigrationStats = {
  scanned: number;
  updated: number;
  failed: number;
  remaining: number;
};

function parseVideoDataUri(
  value: string,
): { contentType: string; buffer: Buffer } | null {
  const match = value.match(VIDEO_DATA_URI_RE);
  if (!match) return null;
  const contentType = match[1] || "video/mp4";
  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length === 0) return null;
  return { contentType, buffer };
}

async function uploadVideoDataUri(
  objectStorageService: ObjectStorageService,
  value: string,
): Promise<string> {
  const parsed = parseVideoDataUri(value);
  if (!parsed) {
    throw new Error(
      "value does not match data:video/<mime>;base64,<payload> or has empty payload",
    );
  }
  const { objectId } = await objectStorageService.uploadBuffer({
    buffer: parsed.buffer,
    contentType: parsed.contentType,
  });
  return `/api/storage/objects/uploads/${objectId}${VIDEO_URL_MARKER}`;
}

async function countRemainingBase64Videos(): Promise<number> {
  const [remaining] = (
    await db.execute(
      sql`SELECT COUNT(*)::int AS c FROM messages WHERE image_url LIKE 'data:video/%'`,
    )
  ).rows as Array<{ c: number }>;
  return remaining?.c ?? 0;
}

/**
 * One-shot migration for legacy chat-video attachments stored as base64
 * `data:video/...` URIs on `messages.image_url`. Uploads the bytes to object
 * storage and rewrites the row to the new `/api/storage/objects/uploads/<id>#video`
 * URL.
 *
 * Idempotent: when there are no qualifying rows, this is a single COUNT query
 * that returns immediately. Safe to call on every server start.
 */
export async function migrateAllBase64Videos(): Promise<VideoMigrationStats> {
  const objectStorageService = new ObjectStorageService();

  const rows = await db
    .select({ id: messagesTable.id, imageUrl: messagesTable.imageUrl })
    .from(messagesTable)
    .where(like(messagesTable.imageUrl, "data:video/%"));

  let updated = 0;
  let failed = 0;
  for (const row of rows) {
    if (!row.imageUrl || !row.imageUrl.startsWith("data:video/")) continue;
    try {
      const newUrl = await uploadVideoDataUri(
        objectStorageService,
        row.imageUrl,
      );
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

  const remaining = await countRemainingBase64Videos();
  return { scanned: rows.length, updated, failed, remaining };
}
