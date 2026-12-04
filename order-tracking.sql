CREATE TABLE IF NOT EXISTS tracking_deliveries (
  session_id TEXT PRIMARY KEY NOT NULL,
  tracking_url TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  accepted_at INTEGER,
  provider_id TEXT
);
