import {
  pgTable,
  serial,
  integer,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { shopsTable } from "./shops";

/**
 * Idempotency log for the subscription-expiry warning scheduler.
 *
 * Each row records that a single warning window (e.g. "14 days before")
 * has been delivered to the owner of `shopId` for the subscription
 * period that ends at `subscriptionEndsAt`. The scheduler queries this
 * table to enforce the "each owner receives at most one notification per
 * warning window" guarantee from the task spec, and stamps a fresh row
 * after sending.
 *
 * The unique index includes `subscriptionEndsAt` so that when a shop
 * renews — moving `subscriptionEndsAt` forward — the new subscription
 * period gets its own fresh set of warning slots. Without that, a shop
 * that renewed after expiry would never warn again because the prior
 * period's rows would block the lookup.
 */
export const shopSubscriptionWarningsTable = pgTable(
  "shop_subscription_warnings",
  {
    id: serial("id").primaryKey(),
    shopId: integer("shop_id")
      .notNull()
      .references(() => shopsTable.id, { onDelete: "cascade" }),
    subscriptionEndsAt: timestamp("subscription_ends_at").notNull(),
    daysBefore: integer("days_before").notNull(),
    sentAt: timestamp("sent_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("shop_subscription_warnings_unique_window").on(
      table.shopId,
      table.subscriptionEndsAt,
      table.daysBefore,
    ),
  ],
);

export type ShopSubscriptionWarning =
  typeof shopSubscriptionWarningsTable.$inferSelect;
export type InsertShopSubscriptionWarning =
  typeof shopSubscriptionWarningsTable.$inferInsert;
