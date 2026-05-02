import {
  pgTable,
  serial,
  integer,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { shopsTable } from "./shops";

/**
 * Idempotency log for the TIN-expiry warning scheduler. Mirrors
 * `shop_subscription_warnings` but keyed against `tinExpiresAt` instead
 * of `subscriptionEndsAt`.
 *
 * Each row records that a single warning window (e.g. "30 days before")
 * has been delivered to the owner of `shopId` for the TIN-certificate
 * period that ends at `tinExpiresAt`. The scheduler queries this table
 * to enforce the "each owner receives at most one notification per
 * warning window per certificate" guarantee from the task spec, and
 * stamps a fresh row after sending.
 *
 * `tinExpiresAt` is included in the unique index so that when a vendor
 * uploads a renewed certificate — moving `tinExpiresAt` forward — the
 * new certificate period gets its own fresh set of warning slots.
 * Without that, a renewed shop would never warn again because the
 * prior period's rows would block the lookup.
 */
export const shopTinWarningsTable = pgTable(
  "shop_tin_warnings",
  {
    id: serial("id").primaryKey(),
    shopId: integer("shop_id")
      .notNull()
      .references(() => shopsTable.id, { onDelete: "cascade" }),
    tinExpiresAt: timestamp("tin_expires_at").notNull(),
    daysBefore: integer("days_before").notNull(),
    sentAt: timestamp("sent_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("shop_tin_warnings_unique_window").on(
      table.shopId,
      table.tinExpiresAt,
      table.daysBefore,
    ),
  ],
);

export type ShopTinWarning = typeof shopTinWarningsTable.$inferSelect;
export type InsertShopTinWarning = typeof shopTinWarningsTable.$inferInsert;
