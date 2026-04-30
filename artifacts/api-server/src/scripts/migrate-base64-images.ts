import { db } from "@workspace/db";
import { usersTable, listingsTable } from "@workspace/db/schema";
import { eq, like, sql } from "drizzle-orm";
import { ObjectStorageService } from "../lib/objectStorage";

const objectStorageService = new ObjectStorageService();

const DATA_URI_RE = /^data:([^;]+);base64,(.+)$/;

function parseDataUri(value: string): { contentType: string; buffer: Buffer } | null {
  const match = value.match(DATA_URI_RE);
  if (!match) return null;
  const contentType = match[1] || "application/octet-stream";
  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length === 0) return null;
  return { contentType, buffer };
}

async function uploadDataUri(value: string): Promise<string> {
  const parsed = parseDataUri(value);
  if (!parsed) {
    throw new Error("value does not match data:<mime>;base64,<payload> or has empty payload");
  }
  const { objectId } = await objectStorageService.uploadBuffer({
    buffer: parsed.buffer,
    contentType: parsed.contentType,
  });
  return `/api/storage/objects/uploads/${objectId}`;
}

async function migrateUsers(): Promise<{ scanned: number; updated: number; failed: number }> {
  const rows = await db
    .select({ id: usersTable.id, profilePhoto: usersTable.profilePhoto })
    .from(usersTable)
    .where(like(usersTable.profilePhoto, "data:%"));

  let updated = 0;
  let failed = 0;
  for (const row of rows) {
    if (!row.profilePhoto || !row.profilePhoto.startsWith("data:")) continue;
    try {
      const newUrl = await uploadDataUri(row.profilePhoto);
      await db
        .update(usersTable)
        .set({ profilePhoto: newUrl })
        .where(eq(usersTable.id, row.id));
      console.log(`User ${row.id}: profile_photo -> ${newUrl}`);
      updated++;
    } catch (err) {
      console.error(`User ${row.id}: failed to migrate profile_photo:`, err);
      failed++;
    }
  }
  return { scanned: rows.length, updated, failed };
}

async function migrateListings(): Promise<{ scanned: number; updated: number; failed: number }> {
  const rows = await db
    .select({ id: listingsTable.id, images: listingsTable.images })
    .from(listingsTable)
    .where(sql`${listingsTable.images}::text LIKE '%"data:%'`);

  let updated = 0;
  let failed = 0;
  for (const row of rows) {
    const images = row.images ?? [];
    if (!images.some((img) => img.startsWith("data:"))) {
      continue;
    }

    try {
      const next: string[] = [];
      let changed = false;
      for (const img of images) {
        if (!img.startsWith("data:")) {
          next.push(img);
          continue;
        }
        const newUrl = await uploadDataUri(img);
        next.push(newUrl);
        changed = true;
      }

      if (!changed) continue;

      await db
        .update(listingsTable)
        .set({ images: next })
        .where(eq(listingsTable.id, row.id));
      console.log(`Listing ${row.id}: migrated ${next.length} image(s)`);
      updated++;
    } catch (err) {
      console.error(`Listing ${row.id}: failed to migrate images:`, err);
      failed++;
    }
  }
  return { scanned: rows.length, updated, failed };
}

async function countRemaining(): Promise<{ users: number; listings: number }> {
  const [usersResult] = (
    await db.execute(
      sql`SELECT COUNT(*)::int AS c FROM users WHERE profile_photo LIKE 'data:%'`,
    )
  ).rows as Array<{ c: number }>;
  const [listingsResult] = (
    await db.execute(
      sql`SELECT COUNT(*)::int AS c FROM listings WHERE images::text LIKE '%"data:%'`,
    )
  ).rows as Array<{ c: number }>;
  return { users: usersResult?.c ?? 0, listings: listingsResult?.c ?? 0 };
}

const userStats = await migrateUsers();
const listingStats = await migrateListings();
const remaining = await countRemaining();

console.log("");
console.log("Migration complete:");
console.log(
  `  users:    scanned=${userStats.scanned} updated=${userStats.updated} failed=${userStats.failed}`,
);
console.log(
  `  listings: scanned=${listingStats.scanned} updated=${listingStats.updated} failed=${listingStats.failed}`,
);
console.log(
  `  remaining data: rows -> users=${remaining.users} listings=${remaining.listings}`,
);

const totalFailed = userStats.failed + listingStats.failed;
const totalRemaining = remaining.users + remaining.listings;

if (totalFailed > 0) {
  console.error(`Migration finished with ${totalFailed} row failure(s).`);
}
if (totalRemaining > 0) {
  console.error(
    `Migration left ${totalRemaining} row(s) with data: URIs still present; re-run after fixing the cause.`,
  );
}

process.exit(totalFailed + totalRemaining > 0 ? 1 : 0);
