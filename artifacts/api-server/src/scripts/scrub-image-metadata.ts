import { db } from "@workspace/db";
import { listingsTable, usersTable } from "@workspace/db/schema";
import { isNotNull } from "drizzle-orm";
import {
  ObjectStorageService,
  ObjectNotFoundError,
} from "../lib/objectStorage";
import { sniffImageMimeType } from "../lib/imageType";
import { stripImageMetadata } from "../lib/imageMetadata";

const objectStorageService = new ObjectStorageService();

const OBJECT_PATH_RE = /\/objects\/uploads\/([0-9a-fA-F-]{8,})/;

function extractObjectPath(url: string): string | null {
  const match = url.match(OBJECT_PATH_RE);
  if (!match) return null;
  return `/objects/uploads/${match[1]}`;
}

async function collectObjectPaths(): Promise<Set<string>> {
  const paths = new Set<string>();

  const userRows = await db
    .select({ profilePhoto: usersTable.profilePhoto })
    .from(usersTable)
    .where(isNotNull(usersTable.profilePhoto));
  for (const row of userRows) {
    if (!row.profilePhoto) continue;
    const objectPath = extractObjectPath(row.profilePhoto);
    if (objectPath) paths.add(objectPath);
  }

  const listingRows = await db
    .select({ images: listingsTable.images })
    .from(listingsTable);
  for (const row of listingRows) {
    for (const img of row.images ?? []) {
      const objectPath = extractObjectPath(img);
      if (objectPath) paths.add(objectPath);
    }
  }

  return paths;
}

async function streamToBuffer(
  stream: NodeJS.ReadableStream,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

type ScrubOutcome = "rewritten" | "unchanged" | "skipped" | "missing";

async function scrubObject(objectPath: string): Promise<ScrubOutcome> {
  let file;
  try {
    file = await objectStorageService.getObjectEntityFile(objectPath);
  } catch (err) {
    if (err instanceof ObjectNotFoundError) return "missing";
    throw err;
  }

  const [metadata] = await file.getMetadata();
  const contentType =
    (metadata.contentType as string | undefined) ??
    "application/octet-stream";
  const cacheControl =
    (metadata.cacheControl as string | undefined) ??
    "public, max-age=31536000, immutable";

  const original = await streamToBuffer(file.createReadStream());

  const sniffed = sniffImageMimeType(original);
  if (!sniffed) return "skipped";

  const scrubbed = stripImageMetadata(original, sniffed);
  if (scrubbed.equals(original)) return "unchanged";

  await file.save(scrubbed, {
    contentType,
    resumable: false,
    metadata: { cacheControl },
  });
  return "rewritten";
}

const paths = await collectObjectPaths();
console.log(`Scanning ${paths.size} unique image object(s)...`);

let rewritten = 0;
let unchanged = 0;
let skipped = 0;
let missing = 0;
let failed = 0;

for (const objectPath of paths) {
  try {
    const outcome = await scrubObject(objectPath);
    if (outcome === "rewritten") {
      rewritten++;
      console.log(`Rewrote ${objectPath}`);
    } else if (outcome === "unchanged") {
      unchanged++;
    } else if (outcome === "skipped") {
      skipped++;
      console.log(`Skipped ${objectPath} (unsupported / unknown image type)`);
    } else {
      missing++;
      console.log(`Missing ${objectPath} (referenced in DB but not in Object Storage)`);
    }
  } catch (err) {
    failed++;
    console.error(`Failed to scrub ${objectPath}:`, err);
  }
}

console.log("");
console.log("Backfill complete:");
console.log(`  scanned:   ${paths.size}`);
console.log(`  rewritten: ${rewritten}`);
console.log(`  unchanged: ${unchanged}`);
console.log(`  skipped:   ${skipped}`);
console.log(`  missing:   ${missing}`);
console.log(`  failed:    ${failed}`);

process.exit(failed > 0 ? 1 : 0);
