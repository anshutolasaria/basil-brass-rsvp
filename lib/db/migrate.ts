import { getSql, type Sql } from "./sql";

/**
 * The schema, created on demand and idempotently.
 *
 * Every statement is `IF NOT EXISTS`, so this is safe to run on every cold
 * start. The result is memoised per process so it costs one round trip, once.
 */

let migrated: Promise<void> | null = null;

export async function ensureSchema(sqlArg?: Sql): Promise<void> {
  const sql = sqlArg ?? getSql();
  if (!migrated) {
    migrated = runMigrations(sql).catch((error) => {
      // A failed migration must not be cached, or every later request in this
      // process would report success without a schema.
      migrated = null;
      throw error;
    });
  }
  return migrated;
}

async function runMigrations(sql: Sql): Promise<void> {
  await sql`
    create table if not exists runs (
      run_id                text primary key,
      event_id              text not null,
      event_name            text not null,
      venue_capacity        integer not null,
      host_email            text not null,
      reminder_gap_minutes  double precision not null,
      rsvp_window_minutes   double precision not null,
      status                text not null default 'SENDING_INVITES',
      invites_started_at    timestamptz not null,
      window_closes_at      timestamptz not null,
      closed_at             timestamptz,
      last_tick_at          timestamptz,
      warnings              jsonb not null default '[]'::jsonb,
      file_name             text,
      created_at            timestamptz not null default now()
    )
  `;

  await sql`
    create table if not exists guests (
      run_id                text not null references runs(run_id) on delete cascade,
      guest_id              text not null,
      name                  text not null,
      email                 text not null,
      email_lc              text not null,
      vip                   boolean not null default false,
      roster_order          integer not null,
      attendance            text,
      plus_ones             integer not null default 0,
      dietary               jsonb not null default '[]'::jsonb,
      opted_out             boolean not null default false,
      bounced               boolean not null default false,
      first_reply_at        timestamptz,
      last_clear_reply_at   timestamptz,
      replies_count         integer not null default 0,
      reminders_sent        integer not null default 0,
      clarification_sent    boolean not null default false,
      clarification_sent_at timestamptz,
      invite_message_id     text,
      final_status          text,
      final_seats           integer,
      primary key (run_id, guest_id)
    )
  `;

  await sql`create index if not exists guests_email_idx on guests (email_lc)`;

  // Added after the first deployment: reminder 2 is spaced from when reminder
  // 1 actually went out, not from the invitation.
  await sql`alter table guests add column if not exists last_reminder_at timestamptz`;

  // The designed half of each email. The plain-text body stays the
  // authority; this is what most clients will actually show.
  await sql`alter table emails add column if not exists body_html text`;

  await sql`
    create table if not exists emails (
      id          bigserial primary key,
      run_id      text not null references runs(run_id) on delete cascade,
      guest_id    text not null,
      kind        text not null,
      seq         integer not null default 1,
      to_email    text not null,
      subject     text not null,
      body        text not null,
      status      text not null default 'pending',
      attempts    integer not null default 0,
      error       text,
      message_id  text,
      in_reply_to text,
      created_at  timestamptz not null default now(),
      sent_at     timestamptz,
      unique (run_id, guest_id, kind, seq)
    )
  `;

  await sql`create index if not exists emails_run_idx on emails (run_id, created_at)`;
  await sql`create index if not exists emails_pending_idx on emails (status) where status <> 'sent'`;

  await sql`
    create table if not exists inbound_messages (
      message_id  text primary key,
      run_id      text,
      guest_id    text,
      from_email  text,
      subject     text,
      received_at timestamptz,
      raw_text    text,
      parsed      jsonb,
      parser      text,
      outcome     text,
      created_at  timestamptz not null default now()
    )
  `;

  await sql`create index if not exists inbound_run_idx on inbound_messages (run_id, received_at)`;

  await sql`
    create table if not exists events_log (
      id       bigserial primary key,
      run_id   text,
      guest_id text,
      kind     text not null,
      detail   text,
      at       timestamptz not null default now()
    )
  `;

  await sql`create index if not exists events_log_run_idx on events_log (run_id, at)`;

  // A lease lock. PgBouncer in transaction mode makes session-level advisory
  // locks unreliable, so the cross-invocation lock is a row with an expiry and
  // the advisory lock below only guards the moment of acquiring it.
  await sql`
    create table if not exists tick_locks (
      name       text primary key,
      holder     text not null,
      acquired_at timestamptz not null default now(),
      expires_at timestamptz not null
    )
  `;
}

/** Drop and recreate everything. Only used by local integration tests. */
export async function resetSchema(sqlArg?: Sql): Promise<void> {
  const sql = sqlArg ?? getSql();
  await sql`drop table if exists events_log, inbound_messages, emails, guests, runs, tick_locks cascade`;
  migrated = null;
  await ensureSchema(sql);
}
