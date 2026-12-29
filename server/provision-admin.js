import "dotenv/config";
import { emitKeypressEvents } from "node:readline";
import bcrypt from "bcryptjs";
import pool from "./db.js";
import { isAdministrator } from "./google-auth.js";

function readPassword(prompt) {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    if (!input.isTTY || !process.stdout.isTTY) return reject(new Error("Run this command in an interactive terminal."));
    process.stdout.write(prompt);
    emitKeypressEvents(input);
    input.setRawMode(true);
    input.resume();
    let value = "";
    function finish(error) {
      input.removeListener("keypress", onKey);
      input.setRawMode(false);
      input.pause();
      process.stdout.write("\n");
      if (error) reject(error); else resolve(value);
    }
    function onKey(text, key) {
      if (key?.ctrl && key.name === "c") return finish(new Error("Cancelled."));
      if (key?.name === "return" || key?.name === "enter") return finish();
      if (key?.name === "backspace") { value = value.slice(0, -1); return; }
      if (text && !key?.ctrl && !key?.meta && value.length < 128) value += text;
    }
    input.on("keypress", onKey);
  });
}

try {
  const email = String(process.argv[2] || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !isAdministrator(email))
    throw new Error("Pass an email already listed in ADMIN_EMAILS.");
  const existing = await pool.query("SELECT 1 FROM users WHERE lower(email)=$1", [email]);
  if (existing.rowCount) throw new Error("Account already exists. No password or role was changed.");
  const password = await readPassword("New administrator password (12–128 characters, hidden) ");
  if (password.length < 12 || password.length > 128) throw new Error("Password must contain 12–128 characters.");
  if (password !== await readPassword("Confirm password ")) throw new Error("Passwords do not match.");
  await pool.query("INSERT INTO users (email,display_name,password_hash) VALUES ($1,$2,$3)",
    [email, "Library Administrator", await bcrypt.hash(password, 12)]);
  console.log("Administrator account created. Use Administrator sign in on the website.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally { await pool.end(); }
