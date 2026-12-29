import "dotenv/config";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pool from "./db.js";

const directory = path.join(path.dirname(fileURLToPath(import.meta.url)), "migrations");
const safeIndividualMigrations = new Set([
  "005_database_analysis_views.sql",
  "006_add_student_usn.sql",
  "007_student_booking_no_overlap.sql",
  "008_layout_admin.sql",
  "009_google_student_identity.sql",
  "010_empty_tables.sql",
  "011_table_rotation.sql",
]);
const migrationLockKey = "seatspace-schema-migrations-v1";

function checksum(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

// Existing migration files sometimes contain their own BEGIN/COMMIT envelope.
// The runner owns the transaction so the ledger update commits atomically with
// each migration; remove only standalone first/last envelope lines.
function withoutOuterTransaction(contents) {
  const lines = contents.replace(/^\uFEFF/, "").split(/\r?\n/);
  const begin = lines.findIndex((line) => line.trim().toUpperCase() === "BEGIN;");
  let end = -1;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (lines[index].trim().toUpperCase() === "COMMIT;") { end = index; break; }
  }
  if (begin >= 0 && end > begin) {
    lines.splice(end, 1);
    lines.splice(begin, 1);
  }
  return lines.join("\n");
}

async function createLedger(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
    migration_name text PRIMARY KEY,
    checksum text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now(),
    baseline boolean NOT NULL DEFAULT false,
    notes text
  )`);
}

async function baselineExistingDatabase(client, migrationFiles) {
  const tracked = await client.query("SELECT count(*)::int AS count FROM public.schema_migrations");
  if (tracked.rows[0].count > 0) return;

  const appTables = await client.query(`SELECT count(*)::int AS count
    FROM information_schema.tables
    WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name <> 'schema_migrations'`);
  if (appTables.rows[0].count === 0) return; // A genuinely new database: run its migrations.

  const verification = await client.query(`SELECT
    (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'
      AND table_name IN ('users','library_floors','library_tables','seats','bookings','seat_maintenance')) AS core_tables,
    (SELECT count(*) FROM pg_extension WHERE extname='btree_gist') AS range_extension,
    (SELECT count(*) FROM pg_constraint WHERE conname IN ('booking_no_overlap','booking_user_no_overlap','users_usn_format_chk')) AS key_constraints,
    (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='bookings'
      AND column_name IN ('check_in_deadline','checked_in_at','checked_out_at')) AS checkin_columns,
    (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='usn') AS usn_column,
    (SELECT count(*) FROM information_schema.views WHERE table_schema='public'
      AND table_name IN ('seat_availability_current','table_availability_current')) AS ordinary_views,
    (SELECT count(*) FROM pg_matviews WHERE schemaname='public' AND matviewname='seat_usage_daily') AS usage_matview,
    (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='users'
      AND column_name IN ('role','eligibility')) AS retired_access_columns`);
  const state = verification.rows[0];
  const complete = Number(state.core_tables) === 6
    && Number(state.range_extension) === 1
    && Number(state.key_constraints) === 3
    && Number(state.checkin_columns) === 3
    && Number(state.usn_column) === 1
    && Number(state.ordinary_views) === 2
    && Number(state.usage_matview) === 1
    && Number(state.retired_access_columns) === 0;
  if (!complete) {
    throw new Error("The database has no migration ledger and does not match the verified SeatSpace schema baseline. No legacy migration was run. Inspect the schema before proceeding.");
  }

  // No migration history was present. Record a verified schema baseline rather
  // than replaying legacy SQL. Migration 004 is data-only; its contents are
  // deliberately not re-executed against existing bookings.
  const legacyFiles = migrationFiles.filter((migration) => Number(migration.name.slice(0, 3)) <= 7);
  for (const migration of legacyFiles) {
    await client.query(`INSERT INTO public.schema_migrations (migration_name, checksum, baseline, notes)
      VALUES ($1, $2, true, $3) ON CONFLICT (migration_name) DO NOTHING`, [
      migration.name,
      migration.checksum,
      migration.name.startsWith("004_")
        ? "Verified current schema baseline; legacy data update was not replayed."
        : "Verified current schema baseline; legacy SQL was not replayed.",
    ]);
  }
  console.log("Existing database matched the SeatSpace schema baseline; migrations 001–007 were recorded without replay.");
}

try {
  const requested = process.argv[2] === "--only" ? process.argv[3] : null;
  if (process.argv.length > 2 && (!requested || !safeIndividualMigrations.has(requested))) {
    throw new Error(`Only these reviewed migrations may be selected individually: ${[...safeIndividualMigrations].join(", ")}.`);
  }
  const names = (await readdir(directory)).filter((name) => /^\d+_[\w-]+\.sql$/.test(name)).sort();
  const migrationFiles = await Promise.all(names.map(async (name) => {
    const contents = await readFile(path.join(directory, name), "utf8");
    return { name, contents, checksum: checksum(contents) };
  }));
  if (requested && !migrationFiles.some(({ name }) => name === requested)) throw new Error(`Requested migration was not found: ${requested}`);

  const client = await pool.connect();
  let bootstrapTransaction = false;
  try {
    await client.query("SELECT pg_advisory_lock(hashtext($1))", [migrationLockKey]);
    await client.query("BEGIN");
    bootstrapTransaction = true;
    await createLedger(client);
    await baselineExistingDatabase(client, migrationFiles);
    await client.query("COMMIT");
    bootstrapTransaction = false;

    const migrations = requested
      ? migrationFiles.filter(({ name }) => name === requested)
      : migrationFiles;
    if (requested) {
      const requestedIndex = migrationFiles.findIndex(({ name }) => name === requested);
      const missingPredecessors = migrationFiles.slice(0, requestedIndex);
      if (missingPredecessors.length) {
        const present = await client.query("SELECT migration_name FROM public.schema_migrations");
        const applied = new Set(present.rows.map(({ migration_name }) => migration_name));
        const missing = missingPredecessors.filter(({ name }) => !applied.has(name));
        if (missing.length) throw new Error(`Cannot run ${requested} before its prerequisites: ${missing.map(({ name }) => name).join(", ")}.`);
      }
    }

    for (const migration of migrations) {
      const previous = await client.query("SELECT checksum FROM public.schema_migrations WHERE migration_name=$1", [migration.name]);
      if (previous.rowCount) {
        if (previous.rows[0].checksum !== migration.checksum) {
          throw new Error(`Applied migration ${migration.name} has changed on disk. Do not replay it; create a new migration after review.`);
        }
        continue;
      }

      console.log(`Applying ${migration.name}…`);
      await client.query("BEGIN");
      try {
        await client.query(withoutOuterTransaction(migration.contents));
        await client.query("INSERT INTO public.schema_migrations (migration_name, checksum) VALUES ($1, $2)", [migration.name, migration.checksum]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
      console.log(`Migration ${migration.name} applied and recorded.`);
    }
  } finally {
    if (bootstrapTransaction) {
      try { await client.query("ROLLBACK"); } catch { /* transaction already closed */ }
    }
    try { await client.query("SELECT pg_advisory_unlock(hashtext($1))", [migrationLockKey]); } catch { /* connection may already be closed */ }
    client.release();
  }
} catch (error) {
  console.error("Migration failed:", error?.stack || error?.message || error?.code || String(error));
  process.exitCode = 1;
} finally {
  await pool.end();
}
