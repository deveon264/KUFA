import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

// Seed `conversation_reads` from the existing per-message `is_read` flag so
// that unread counts remain correct after the cutover. For each
// (conversation, participant), the pointer becomes the highest message id
// where the OTHER party sent it AND it is already marked as read.
const result = await db.execute(sql`
  INSERT INTO conversation_reads (conversation_id, user_id, last_read_message_id, updated_at)
  SELECT
    c.id AS conversation_id,
    participant.user_id,
    COALESCE(
      MAX(m.id) FILTER (
        WHERE m.is_read = TRUE AND m.sender_id <> participant.user_id
      ),
      0
    ) AS last_read_message_id,
    NOW()
  FROM conversations c
  CROSS JOIN LATERAL (VALUES (c.buyer_id), (c.seller_id)) AS participant(user_id)
  LEFT JOIN messages m ON m.conversation_id = c.id
  GROUP BY c.id, participant.user_id
  ON CONFLICT (conversation_id, user_id) DO NOTHING
`);

const inserted = (result as unknown as { rowCount?: number }).rowCount ?? 0;
console.log(`conversation_reads backfill complete. Rows inserted: ${inserted}`);
process.exit(0);
