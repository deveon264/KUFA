import {
  pgTable,
  serial,
  integer,
  text,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { shopsTable } from "./shops";
import { usersTable } from "./users";

export const SHOP_REVIEW_ACTIONS = [
  "approve",
  "reject",
  "suspend",
  "unsuspend",
  "warn",
  "delete",
] as const;
export type ShopReviewAction = (typeof SHOP_REVIEW_ACTIONS)[number];

/**
 * Task #248 — append-only audit log of admin moderation actions taken
 * against a shop. One row per approve / reject / suspend / unsuspend /
 * warn / delete (Task #5).
 *
 * `actorUserId` is `set null` on user delete so the audit trail survives
 * even if the admin's account is later removed; the UI falls back to a
 * "Removed admin" label in that case. Rows are never updated or deleted —
 * a corrected action means writing a new row, not editing an old one.
 */
export const shopReviewEventsTable = pgTable(
  "shop_review_events",
  {
    id: serial("id").primaryKey(),
    shopId: integer("shop_id")
      .notNull()
      .references(() => shopsTable.id, { onDelete: "cascade" }),
    actorUserId: integer("actor_user_id").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    action: text("action").notNull().$type<ShopReviewAction>(),
    reason: text("reason"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("shop_review_events_shop_id_idx").on(table.shopId, table.createdAt),
  ],
);

export type ShopReviewEvent = typeof shopReviewEventsTable.$inferSelect;
export type InsertShopReviewEvent = typeof shopReviewEventsTable.$inferInsert;
