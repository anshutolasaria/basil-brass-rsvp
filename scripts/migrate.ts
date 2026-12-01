/**
 * Create the database schema.
 *
 *   npm run migrate
 *
 * The app also does this lazily on first use, so this script is only needed
 * when you want to create the tables up front or check the connection works.
 */
import { ensureSchema } from "../lib/db/migrate";
import { databaseUrl, getSql } from "../lib/db/sql";

async function main(): Promise<void> {
  const url = databaseUrl();
  if (!url) {
    console.error(
      "No DATABASE_URL is set. Add it to .env.local, or let Vercel's Neon integration inject it.",
    );
    process.exit(1);
  }

  const sql = getSql();
  await ensureSchema(sql);

  const tables = await sql<{ table_name: string }[]>`
    select table_name from information_schema.tables
    where table_schema = 'public' order by table_name
  `;
  console.log("Schema is ready. Tables:");
  for (const t of tables) console.log(`  - ${t.table_name}`);
  await sql.end();
}

main().catch((error) => {
  console.error("Migration failed:", error);
  process.exit(1);
});
