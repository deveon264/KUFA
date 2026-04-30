import { pgTable, serial, text, real, integer, timestamp, json } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { shopsTable } from "./shops";
import { categoriesTable } from "./categories";

export const SHOP_PRODUCT_STATUSES = ["draft", "active", "paused", "sold_out"] as const;
export type ShopProductStatus = (typeof SHOP_PRODUCT_STATUSES)[number];

export const shopProductsTable = pgTable("shop_products", {
  id: serial("id").primaryKey(),
  shopId: integer("shop_id").notNull().references(() => shopsTable.id),
  title: text("title").notNull(),
  description: text("description").notNull(),
  price: real("price").notNull(),
  categoryId: integer("category_id").notNull().references(() => categoriesTable.id),
  condition: text("condition"),
  city: text("city").notNull(),
  lat: real("lat"),
  lng: real("lng"),
  images: json("images").$type<string[]>().notNull().default([]),
  priceType: text("price_type"),
  contactPhone: text("contact_phone").notNull(),
  status: text("status").notNull().default("draft").$type<ShopProductStatus>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertShopProductSchema = createInsertSchema(shopProductsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertShopProduct = z.infer<typeof insertShopProductSchema>;
export type ShopProduct = typeof shopProductsTable.$inferSelect;
