import { pgTable, serial, text, real, integer, boolean, timestamp, json } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";
import { categoriesTable } from "./categories";

export const listingsTable = pgTable("listings", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  price: real("price").notNull(),
  categoryId: integer("category_id").notNull().references(() => categoriesTable.id),
  condition: text("condition").notNull(),
  city: text("city").notNull(),
  lat: real("lat"),
  lng: real("lng"),
  images: json("images").$type<string[]>().notNull().default([]),
  priceType: text("price_type"),
  contactPhone: text("contact_phone").notNull(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  isFeatured: boolean("is_featured").notNull().default(false),
  isBoosted: boolean("is_boosted").notNull().default(false),
  isSold: boolean("is_sold").notNull().default(false),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertListingSchema = createInsertSchema(listingsTable).omit({ id: true, createdAt: true });
export type InsertListing = z.infer<typeof insertListingSchema>;
export type Listing = typeof listingsTable.$inferSelect;
