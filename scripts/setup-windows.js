import "dotenv/config";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import pg from "pg";

const { Client } = pg;
const adminEmail = "librarian@rvce.edu.in";
const databasePassword = randomBytes(24).toString("base64url");
const jwtSecret = randomBytes(48).toString("hex");
const databaseUrl = new URL(process.env.DATABASE_URL || "postgres://seatspace:change-this@localhost:5432/seatspace");
databaseUrl.password = databasePassword;
databaseUrl.pathname = "/seatspace";

const admin = new Client({
  host: process.env.PGHOST || "localhost",
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER || "postgres",
  database: "postgres",
  password: await new Promise((resolve) => {
    process.stdout.write("PostgreSQL postgres user password: ");
    let value = "";
    process.stdin.setRawMode?.(true);
    process.stdin.resume();
    process.stdin.on("data", (chunk) => {
      for (const character of chunk.toString()) {
        if (character === "\r" || character === "\n") {
          process.stdin.setRawMode?.(false);
          process.stdin.pause();
          process.stdout.write("\n");
          resolve(value);
        } else if (character === "\u0003") process.exit(130);
        else if (character === "\u007f") value = value.slice(0, -1);
        else value += character;
      }
    });
  }),
});
try {
  await admin.connect();
} catch (error) {
  console.error("Could not connect as PostgreSQL user postgres. Run: $env:PGPASSWORD = Read-Host 'PostgreSQL postgres user password'; npm run setup:windows");
  console.error(error.message);
  process.exit(1);
}
try {
  await admin.query("SELECT pg_advisory_lock(hashtext('seatspace-windows-setup'))");
  await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='seatspace' AND pid <> pg_backend_pid()");
  await admin.query("DROP DATABASE IF EXISTS seatspace");
  await admin.query("DROP ROLE IF EXISTS seatspace");
  await admin.query(`CREATE ROLE seatspace LOGIN PASSWORD '${databasePassword}'`);
  await admin.query("CREATE DATABASE seatspace OWNER seatspace");
} finally {
  await admin.end();
}

const envLines = [
  "NODE_ENV=development",
  "PORT=4000",
  "CLIENT_ORIGIN=http://localhost:5173",
  `DATABASE_URL=${databaseUrl.href}`,
  "MONGODB_URI=mongodb://127.0.0.1:27017",
  "MONGODB_DATABASE=seatspace",
  `JWT_SECRET=${jwtSecret}`,
  "COOKIE_SECURE=false",
  "CHECK_IN_GRACE_MINUTES=10",
  `ADMIN_EMAILS=${adminEmail}`,
  "GOOGLE_CLIENT_ID=",
  "",
];
const { writeFileSync } = await import("node:fs");
writeFileSync(".env", envLines.join("\n"), { mode: 0o600 });

function runNode(args, label) {
  const result = spawnSync(process.execPath, args, { stdio: "inherit", env: process.env });
  if (result.status !== 0) throw new Error(`${label} failed.`);
}
try {
  runNode(["server/migrate.js"], "Database migrations");
  runNode(["server/seed.js"], "Layout setup");
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
console.log("\nSetup complete. Run npm run server in this terminal, then npm run dev in another.");
console.log(`First administrator email: ${adminEmail}`);
console.log("Create the administrator password on first sign-in.");
