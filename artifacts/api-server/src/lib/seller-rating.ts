import { db } from "@workspace/db";
import { reviewsTable, usersTable } from "@workspace/db/schema";
import { eq, avg, sql } from "drizzle-orm";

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

export async function backfillAllSellerRatings(): Promise<number> {
  const result = await db.execute(sql`
    UPDATE users AS u
    SET rating = sub.avg_rating
    FROM (
      SELECT u2.id AS seller_id,
             ROUND(AVG(r.rating)::numeric, 2)::real AS avg_rating
      FROM users AS u2
      LEFT JOIN reviews AS r ON r.seller_id = u2.id
      GROUP BY u2.id
    ) AS sub
    WHERE u.id = sub.seller_id
      AND u.rating IS DISTINCT FROM sub.avg_rating
  `);
  return (result as unknown as { rowCount?: number }).rowCount ?? 0;
}
