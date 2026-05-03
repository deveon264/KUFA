import { pgTable, serial, text, integer, timestamp, unique, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";
import { listingsTable } from "./listings";
import { shopProductsTable } from "./shop-products";

export const conversationsTable = pgTable(
  "conversations",
  {
    id: serial("id").primaryKey(),
    listingId: integer("listing_id").references(() => listingsTable.id),
    shopProductId: integer("shop_product_id").references(() => shopProductsTable.id),
    buyerId: integer("buyer_id").notNull().references(() => usersTable.id),
    sellerId: integer("seller_id").notNull().references(() => usersTable.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    check(
      "conversations_subject_xor",
      sql`(${t.listingId} IS NOT NULL) <> (${t.shopProductId} IS NOT NULL)`,
    ),
  ],
);

export const messagesTable = pgTable("messages", {
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id").notNull().references(() => conversationsTable.id),
  senderId: integer("sender_id").notNull().references(() => usersTable.id),
  text: text("text").notNull(),
  imageUrl: text("image_url"),
  locationLat: text("location_lat"),
  locationLng: text("location_lng"),
  locationName: text("location_name"),
  replyToId: integer("reply_to_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const conversationPinsTable = pgTable("conversation_pins", {
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id").notNull().references(() => conversationsTable.id),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  pinnedAt: timestamp("pinned_at").notNull().defaultNow(),
});

export const conversationSoftDeletesTable = pgTable("conversation_soft_deletes", {
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id").notNull().references(() => conversationsTable.id),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  deletedAt: timestamp("deleted_at").notNull().defaultNow(),
});

export const conversationReadsTable = pgTable(
  "conversation_reads",
  {
    id: serial("id").primaryKey(),
    conversationId: integer("conversation_id").notNull().references(() => conversationsTable.id),
    userId: integer("user_id").notNull().references(() => usersTable.id),
    lastReadMessageId: integer("last_read_message_id").notNull().default(0),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [unique("conversation_reads_conv_user_uniq").on(t.conversationId, t.userId)],
);

export const insertConversationSchema = createInsertSchema(conversationsTable).omit({ id: true, createdAt: true });
export type InsertConversation = z.infer<typeof insertConversationSchema>;
export type Conversation = typeof conversationsTable.$inferSelect;

export const insertMessageSchema = createInsertSchema(messagesTable).omit({ id: true, createdAt: true });
export type InsertMessage = z.infer<typeof insertMessageSchema>;
export type Message = typeof messagesTable.$inferSelect;
