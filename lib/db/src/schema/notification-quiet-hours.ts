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

/**
 * Per-user "quiet hours" configuration. Sits alongside the per-device
 * `notification_preferences` table because the desire to silence at
 * night is naturally a person-level setting (the user wants peace and
 * quiet, regardless of which of their devices is registered).
 *
 * The window is expressed as two minute-of-day values in the user's
 * local timezone. Wrap-around (e.g. 22:00 -> 07:00) is supported and
 * computed at evaluation time. Only the OS-level push delivery is
 * suppressed during the window; the in-app notification record is
 * still created so badges and lists update normally.
 */
export const notificationQuietHoursTable = pgTable(
  "notification_quiet_hours",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    // Minutes since 00:00 local-time (0..1439). When enabled and
    // `startMinute === endMinute`, the window is treated as empty
    // (i.e. nothing is silenced).
    startMinute: integer("start_minute").notNull().default(22 * 60),
    endMinute: integer("end_minute").notNull().default(7 * 60),
    // IANA timezone string (e.g. "Africa/Windhoek"). Defaults to UTC if
    // we have nothing better; the mobile client always sends the
    // device's resolved timezone on update.
    timezone: varchar("timezone", { length: 64 }).notNull().default("UTC"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => ({
    userUnique: uniqueIndex("notif_quiet_hours_user_unique").on(table.userId),
  }),
);

export type NotificationQuietHours =
  typeof notificationQuietHoursTable.$inferSelect;
export type InsertNotificationQuietHours =
  typeof notificationQuietHoursTable.$inferInsert;
