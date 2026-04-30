import { pgTable, serial, text, integer, timestamp, varchar, index } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

/**
 * Records analytics events for the in-app notification permission flow:
 * when the explainer is shown, whether the user accepted/declined it,
 * and the final OS-level grant/deny outcome. Used to measure whether
 * the explainer is lifting opt-in rates.
 *
 * `userId` is nullable because events can fire before a user is fully
 * loaded (e.g. anonymous browse flows). `eventType` is a free-form short
 * tag — see `NOTIFICATION_PERMISSION_EVENT_TYPES` in the API server for
 * the canonical list.
 */
export const notificationPermissionEventsTable = pgTable(
  "notification_permission_events",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    eventType: varchar("event_type", { length: 40 }).notNull(),
    platform: varchar("platform", { length: 16 }),
    deviceName: text("device_name"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    eventTypeIdx: index("notification_permission_events_event_type_idx").on(
      table.eventType,
    ),
    createdAtIdx: index("notification_permission_events_created_at_idx").on(
      table.createdAt,
    ),
  }),
);

export type NotificationPermissionEvent =
  typeof notificationPermissionEventsTable.$inferSelect;
export type InsertNotificationPermissionEvent =
  typeof notificationPermissionEventsTable.$inferInsert;
