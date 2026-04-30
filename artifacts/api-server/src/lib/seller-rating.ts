import { db } from "@workspace/db";
import { reviewsTable, usersTable } from "@workspace/db/schema";
import { eq, avg } from "drizzle-orm";

export async function recomputeSellerRating(sellerId: number): Promise<void> {
  const [agg] = await db
    .select({ avg: avg(reviewsTable.rating) })
    .from(reviewsTable)
    .where(eq(reviewsTable.sellerId, sellerId));

  const newRating =
    agg?.avg !== null && agg?.avg !== undefined
      ? parseFloat(parseFloat(agg.avg as unknown as string).toFixed(2))
      : null;

  await db
    .update(usersTable)
    .set({ rating: newRating })
    .where(eq(usersTable.id, sellerId));
}
