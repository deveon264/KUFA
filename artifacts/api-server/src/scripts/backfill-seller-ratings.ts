import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

const result = await db.execute(sql`
  UPDATE users AS u
  SET rating = sub.avg_rating
  FROM (
    SELECT seller_id, ROUND(AVG(rating)::numeric, 2)::real AS avg_rating
    FROM reviews
    GROUP BY seller_id
  ) AS sub
  WHERE u.id = sub.seller_id
    AND u.rating IS DISTINCT FROM sub.avg_rating
`);

const updated = (result as unknown as { rowCount?: number }).rowCount ?? 0;
console.log(`Backfill complete. Rows updated: ${updated}`);
process.exit(0);
