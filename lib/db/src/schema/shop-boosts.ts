import { pgTable, serial, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { shopsTable } from "./shops";

export const shopBoostsTable = pgTable("shop_boosts", {
  id: serial("id").primaryKey(),
  shopId: integer("shop_id").notNull().references(() => shopsTable.id),
  startsAt: timestamp("starts_at").notNull().defaultNow(),
  endsAt: timestamp("ends_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertShopBoostSchema = createInsertSchema(shopBoostsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertShopBoost = z.infer<typeof insertShopBoostSchema>;
export type ShopBoost = typeof shopBoostsTable.$inferSelect;
