import { pgTable, serial, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { listingsTable } from "./listings";

export const boostedListingsTable = pgTable("boosted_listings", {
  id: serial("id").primaryKey(),
  listingId: integer("listing_id").notNull().references(() => listingsTable.id),
  startsAt: timestamp("starts_at").notNull().defaultNow(),
  endsAt: timestamp("ends_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertBoostedListingSchema = createInsertSchema(boostedListingsTable).omit({ id: true, createdAt: true });
export type InsertBoostedListing = z.infer<typeof insertBoostedListingSchema>;
export type BoostedListing = typeof boostedListingsTable.$inferSelect;
