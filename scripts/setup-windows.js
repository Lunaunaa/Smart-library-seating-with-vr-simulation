import "dotenv/config";
import { randomBytes } from "node:crypto";
import pg from "pg";

const { Client } = pg;
const askPassword = () => new Promise((resolve) => {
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
});

const admin = new Client({
  host: process.env.PGHOST || "localhost",
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER || "postgres",
  database: "postgres",
  password: await askPassword(),
});
try {
  await admin.connect();
  const role = await admin.query("SELECT 1 FROM pg_roles WHERE rolname='seatspace'");
  if (!role.rowCount) {
    await admin.query("CREATE ROLE seatspace LOGIN PASSWORD 'change-this'");
    console.log("Created the seatspace database user to match the example DATABASE_URL.");
  } else {
    await admin.query("ALTER ROLE seatspace WITH PASSWORD 'change-this'");
    console.log("Updated the local seatspace user password to match DATABASE_URL. Existing database contents are untouched.");
  }
  const database = await admin.query("SELECT 1 FROM pg_database WHERE datname='seatspace'");
  if (!database.rowCount) {
    await admin.query("CREATE DATABASE seatspace OWNER seatspace");
    console.log("Created the seatspace database.");
  } else console.log("Existing seatspace database found. Its data will be kept.");
} catch (error) {
  console.error(`PostgreSQL setup failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await admin.end().catch(() => {});
}
if (process.exitCode) process.exit(process.exitCode);

console.log("\nDATABASE_URL=postgres://seatspace:change-this@localhost:5432/seatspace will work.");
console.log("Next run npm run db:migrate, then npm run db:seed.");
console.log("To make an administrator account, run npm run admin:setup -- librarian@rvce.edu.in after migrations.");
