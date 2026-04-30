import { migrateAllBase64Videos } from "../lib/video-migration";

const stats = await migrateAllBase64Videos();

console.log("");
console.log("Video migration complete:");
console.log(
  `  messages: scanned=${stats.scanned} updated=${stats.updated} failed=${stats.failed}`,
);
console.log(`  remaining data:video/ rows -> ${stats.remaining}`);

if (stats.failed > 0) {
  console.error(`Migration finished with ${stats.failed} row failure(s).`);
}
if (stats.remaining > 0) {
  console.error(
    `Migration left ${stats.remaining} row(s) with data:video/ URIs still present; re-run after fixing the cause.`,
  );
}

process.exit(stats.failed + stats.remaining > 0 ? 1 : 0);
