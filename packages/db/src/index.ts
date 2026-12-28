import { drizzle } from "drizzle-orm/bun-sqlite";
import Database from "bun:sqlite";
import * as schema from "./schema.js";

export * from "./schema.js";
export { drizzle } from "drizzle-orm/bun-sqlite";
export { migrate } from "drizzle-orm/bun-sqlite/migrator";

const database = new Database(process.env.DB_FILE_NAME ?? "local.db");
database.run("PRAGMA foreign_keys = ON");
database.run("PRAGMA journal_mode = WAL");
database.run("PRAGMA synchronous = NORMAL");
// A cancellation can write the activity row while the agent writes logs.
// Wait for the lock instead of failing the review with SQLITE_BUSY.
database.run("PRAGMA busy_timeout = 5000");

export function ensureKnowledgeFtsTable(client: Database = database): void {
    client.run(`
        CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_note_fts USING fts5(
            note_id UNINDEXED,
            source_id UNINDEXED,
            title,
            path,
            content,
            tokenize="unicode61 tokenchars '_-'"
        )
    `);
}

ensureKnowledgeFtsTable(database);

const db = drizzle({
    client: database,
    schema,
    casing: "snake_case",
});

export default db;
