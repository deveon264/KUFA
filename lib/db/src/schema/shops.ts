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
  // Task #238 — full vendor registration. All new columns are nullable so
  // pre-existing shops created under the old short apply form continue to
  // round-trip without a backfill. New applications enforce the required
  // subset via the apply zod schema in the route, not the column type.
  vendorFirstName: text("vendor_first_name"),
  vendorLastName: text("vendor_last_name"),
  vendorImageUrl: text("vendor_image_url"),
  shopAddress: text("shop_address"),
  tinNumber: text("tin_number"),
  tinExpiresAt: timestamp("tin_expires_at"),
  tinCertUrl: text("tin_cert_url"),
  tinCertMime: text("tin_cert_mime"),
  termsAcceptedAt: timestamp("terms_accepted_at"),
  status: text("status").notNull().default("pending").$type<ShopStatus>(),
  rejectionReason: text("rejection_reason"),
  subscriptionStatus: text("subscription_status")
    .notNull()
    .default("none")
    .$type<ShopSubscriptionStatus>(),
  subscriptionStartsAt: timestamp("subscription_starts_at"),
  subscriptionEndsAt: timestamp("subscription_ends_at"),
  approvedAt: timestamp("approved_at"),
  // Task #5 — admin moderation. The latest warning an admin sent the vendor
  // is mirrored onto the shop row (in addition to the audit log + the
  // notification) so the owner-facing status screen can surface it without
  // exposing the admin-only review-events endpoint.
  lastWarningMessage: text("last_warning_message"),
  lastWarningAt: timestamp("last_warning_at"),
  // Task #5 — soft delete. Set when an admin removes a shop. Deleted shops
  // disappear from every owner / public / admin surface; recovery is
  // DB-only (clear this column), there is intentionally no restore UI.
  deletedAt: timestamp("deleted_at"),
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
