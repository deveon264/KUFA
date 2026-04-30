import { backfillAllSellerRatings } from "../lib/seller-rating";

try {
  const updated = await backfillAllSellerRatings();
  console.log(`Backfill complete. Rows updated: ${updated}`);
  process.exit(0);
} catch (err) {
  console.error("Backfill failed:", err);
  process.exit(1);
}
