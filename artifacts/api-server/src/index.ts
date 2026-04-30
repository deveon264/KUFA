import app from "./app";
import { seedCategories } from "./seed-categories";
import { startNotificationScheduler } from "./notification-scheduler";
import { backfillAllSellerRatings } from "./lib/seller-rating";
import { migrateAllBase64Videos } from "./lib/video-migration";
import { setupRealtime } from "./lib/realtime";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

async function start() {
  await seedCategories();
  try {
    const updated = await backfillAllSellerRatings();
    if (updated > 0) {
      console.log(`Seller rating backfill: synced ${updated} stale row(s).`);
    }
  } catch (err) {
    console.error("Seller rating backfill failed at startup:", err);
  }

  // One-shot migration of legacy base64 chat-video attachments out of the
  // messages table and into object storage. Idempotent — when there are no
  // qualifying rows this is a single COUNT query. Logs but does not crash
  // the server on failure so a stuck object-storage sidecar cannot prevent
  // the API from coming up.
  try {
    const stats = await migrateAllBase64Videos();
    if (stats.scanned > 0 || stats.failed > 0) {
      console.log(
        `Chat-video migration: scanned=${stats.scanned} updated=${stats.updated} failed=${stats.failed} remaining=${stats.remaining}`,
      );
    }
    if (stats.remaining > 0) {
      console.warn(
        `Chat-video migration left ${stats.remaining} data:video/ row(s) still present.`,
      );
    }
  } catch (err) {
    console.error("Chat-video migration failed at startup:", err);
  }

  const server = app.listen(port, () => {
    console.log(`Server listening on port ${port}`);
    startNotificationScheduler();
  });

  setupRealtime(server);
}

start().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
