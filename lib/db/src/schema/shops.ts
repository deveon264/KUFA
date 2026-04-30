import { pgTable, serial, text, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";

export const SHOP_STATUSES = ["pending", "approved", "rejected", "suspended"] as const;
export type ShopStatus = (typeof SHOP_STATUSES)[number];

export const SHOP_SUBSCRIPTION_STATUSES = [
  "none",
  "launch_free",
  "active",
  "past_due",
  "expired",
] as const;
export type ShopSubscriptionStatus = (typeof SHOP_SUBSCRIPTION_STATUSES)[number];

export const shopsTable = pgTable("shops", {
  id: serial("id").primaryKey(),
  ownerId: integer("owner_id").notNull().references(() => usersTable.id),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  bio: text("bio"),
  logoUrl: text("logo_url"),
  bannerUrl: text("banner_url"),
  city: text("city"),
  status: text("status").notNull().default("pending").$type<ShopStatus>(),
  rejectionReason: text("rejection_reason"),
  subscriptionStatus: text("subscription_status")
    .notNull()
    .default("none")
    .$type<ShopSubscriptionStatus>(),
  subscriptionStartsAt: timestamp("subscription_starts_at"),
  subscriptionEndsAt: timestamp("subscription_ends_at"),
  approvedAt: timestamp("approved_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertShopSchema = createInsertSchema(shopsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertShop = z.infer<typeof insertShopSchema>;
export type Shop = typeof shopsTable.$inferSelect;
