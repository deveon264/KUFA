import { pgTable, serial, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { shopProductsTable } from "./shop-products";

export const shopProductBoostsTable = pgTable("shop_product_boosts", {
  id: serial("id").primaryKey(),
  shopProductId: integer("shop_product_id").notNull().references(() => shopProductsTable.id),
  startsAt: timestamp("starts_at").notNull().defaultNow(),
  endsAt: timestamp("ends_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertShopProductBoostSchema = createInsertSchema(shopProductBoostsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertShopProductBoost = z.infer<typeof insertShopProductBoostSchema>;
export type ShopProductBoost = typeof shopProductBoostsTable.$inferSelect;
