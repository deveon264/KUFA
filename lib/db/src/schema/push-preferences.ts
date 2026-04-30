import { pgTable, integer, boolean, timestamp } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const PUSH_CATEGORIES = ["chat", "ratings", "safety", "recommendations", "admin"] as const;
export type PushCategory = (typeof PUSH_CATEGORIES)[number];

export const pushPreferencesTable = pgTable("push_preferences", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  chat: boolean("chat").notNull().default(true),
  ratings: boolean("ratings").notNull().default(true),
  safety: boolean("safety").notNull().default(true),
  recommendations: boolean("recommendations").notNull().default(true),
  admin: boolean("admin").notNull().default(true),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type PushPreferences = typeof pushPreferencesTable.$inferSelect;
export type InsertPushPreferences = typeof pushPreferencesTable.$inferInsert;
