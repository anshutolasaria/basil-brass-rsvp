import postgres from "postgres";

/**
 * One lazily-created Postgres client for the whole process.
 *
 * Vercel functions are short-lived and may run many at once, so the pool is
 * deliberately tiny and prepared statements are off: Neon's pooled endpoint is
 * PgBouncer in transaction mode, which does not support them.
 */

export type Sql = postgres.Sql;

let client: Sql | null = null;
let resolvedUrl: string | null = null;

/** The connection string, under whichever name the host injected it. */
export function databaseUrl(): string | null {
  const candidates = [
    process.env.DATABASE_URL,
    process.env.POSTGRES_URL,
    process.env.DATABASE_URL_UNPOOLED,
    process.env.POSTGRES_URL_NON_POOLING,
    process.env.POSTGRES_PRISMA_URL,
  ];
  for (const url of candidates) {
    if (url && url.trim().length > 0) return url.trim();
  }
  return null;
}

export class DatabaseNotConfiguredError extends Error {
  constructor() {
    super(
      "No database connection string is configured. Set DATABASE_URL (Vercel -> Storage -> Neon connects this automatically).",
    );
    this.name = "DatabaseNotConfiguredError";
  }
}

/** The client, or null when the app has no database configured at all. */
export function tryGetSql(): Sql | null {
  const url = databaseUrl();
  if (!url) return null;
  if (client && resolvedUrl === url) return client;

  client = postgres(url, {
    ssl: url.includes("sslmode=disable") ? false : "require",
    max: 3,
    idle_timeout: 20,
    connect_timeout: 15,
    prepare: false,
    onnotice: () => {},
    transform: { undefined: null },
  });
  resolvedUrl = url;
  return client;
}

/** The client, throwing a clear error when it is missing. */
export function getSql(): Sql {
  const sql = tryGetSql();
  if (!sql) throw new DatabaseNotConfiguredError();
  return sql;
}
