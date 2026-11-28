import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

/**
 * SQLite via Node's built-in driver (no native build step).
 * Every money/order write goes through a UNIQUE constraint, so retries are safe by construction.
 */
export function openDb(path: string) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS products (
      sku TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
      price_cents INTEGER NOT NULL, stock INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      idempotency_key TEXT NOT NULL UNIQUE,
      customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL,
      items TEXT NOT NULL, total_cents INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_payment',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS processed_events (
      id TEXT PRIMARY KEY, type TEXT NOT NULL, processed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS handoffs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, name TEXT, phone TEXT,
      issue TEXT, preferred_time TEXT, transcript TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS sessions (chat_id TEXT PRIMARY KEY, state TEXT NOT NULL);
  `);
  return db;
}

export type Db = ReturnType<typeof openDb>;
