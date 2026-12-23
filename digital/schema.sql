-- Isolated D1 database ONLY, never use existing stock DB.
CREATE TABLE IF NOT EXISTS digital_products (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, summary TEXT NOT NULL,
  format TEXT NOT NULL, licence TEXT NOT NULL, compatibility TEXT NOT NULL,
  preview_note TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL CHECK(currency IN ('sek','eur','usd')),
  amount INTEGER NOT NULL CHECK(amount > 0),
  stripe_price_id TEXT NOT NULL, file_key TEXT NOT NULL, filename TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('draft','active','archived')) DEFAULT 'draft',
  release_date TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS digital_orders (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, product_id TEXT NOT NULL,
  stripe_price_id TEXT NOT NULL, currency TEXT NOT NULL, amount INTEGER NOT NULL,
  file_key TEXT NOT NULL, filename TEXT NOT NULL,
  consent_version TEXT NOT NULL, consent_at INTEGER NOT NULL,
  session_id TEXT UNIQUE,
  payment_intent TEXT UNIQUE,
  state TEXT NOT NULL CHECK(state IN ('pending','paid','failed','expired','revoked')),
  paid_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS digital_orders_status ON digital_orders(state, created_at);
