// hayboat: the table of paired machines. Nothing reads or writes it any more; it stays declared because
// databases made by earlier versions have it, and the declared schema has to match the migrations.
import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"
import type { Environment } from "../environment/index.js"

export const MachineTable = sqliteTable(
  "machine",
  {
    id: text().$type<Environment.ID>().primaryKey(),
    /** The machine's public key, base64url, once it has joined. Null until then. */
    key: text(),
    time_created: integer().notNull(),
  },
  (table) => [uniqueIndex("machine_key_idx").on(table.key)],
)
