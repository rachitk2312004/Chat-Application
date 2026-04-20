import { readdir, readFile } from "fs/promises";
import { db } from "../config/db.js";

async function runMigration() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id SERIAL PRIMARY KEY,
      filename TEXT UNIQUE NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const sqlDir = new URL("../../sql/", import.meta.url);
  const files = (await readdir(sqlDir)).filter((name) => name.endsWith(".sql")).sort();

  for (const filename of files) {
    const exists = await db.query("SELECT 1 FROM schema_migrations WHERE filename = $1 LIMIT 1", [
      filename
    ]);
    if (exists.rowCount > 0) {
      continue;
    }

    const sql = await readFile(new URL(`../../sql/${filename}`, import.meta.url), "utf-8");
    await db.query("BEGIN");
    try {
      await db.query(sql);
      await db.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [filename]);
      await db.query("COMMIT");
      console.log(`Migration ${filename} applied`);
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  }

  await db.end();
}

runMigration().catch(async (error) => {
  console.error("Migration failed", error);
  await db.end();
  process.exit(1);
});
