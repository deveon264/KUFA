import {
  pgTable,
  serial,
  integer,
  boolean,
  timestamp,
  varchar,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { pushTokensTable } from "./push-tokens";

export const notificationPreferencesTable = pgTable(
  "notification_preferences",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    pushTokenId: integer("push_token_id")
      .notNull()
      .references(() => pushTokensTable.id, { onDelete: "cascade" }),
    category: varchar("category", { length: 64 }).notNull(),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => ({
    userTokenCategoryUnique: uniqueIndex(
      "notif_prefs_user_token_category_unique",
    ).on(table.userId, table.pushTokenId, table.category),
  }),
);

export type NotificationPreference = typeof notificationPreferencesTable.$inferSelect;
export type InsertNotificationPreference = typeof notificationPreferencesTable.$inferInsert;
