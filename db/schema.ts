import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Two alternating rows model the A/B slots used by the future F-RAM driver.
 * The JSON payload stays hardware-neutral; a later adapter can replace D1 with
 * SQLite/eMMC plus F-RAM without changing the UI state machine.
 */
export const simulatorSnapshots = sqliteTable("simulator_snapshots", {
  slot: text("slot").primaryKey(),
  sequence: integer("sequence").notNull(),
  payload: text("payload").notNull(),
  checksum: text("checksum").notNull(),
  savedAt: integer("saved_at").notNull(),
});
