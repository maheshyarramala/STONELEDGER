CREATE TABLE IF NOT EXISTS cloud_migrations (
 id TEXT PRIMARY KEY, status TEXT NOT NULL CHECK(status IN ('staging','completed','failed')),
 expected_count INTEGER NOT NULL, source_digest TEXT NOT NULL, created_at TEXT NOT NULL, completed_at TEXT
);
CREATE TABLE IF NOT EXISTS cloud_migration_staging (
 migration_id TEXT NOT NULL REFERENCES cloud_migrations(id) ON DELETE CASCADE,
 table_name TEXT NOT NULL, record_uid TEXT NOT NULL, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
 created_at TEXT NOT NULL, PRIMARY KEY(migration_id, table_name, record_uid)
);
CREATE INDEX IF NOT EXISTS idx_cloud_migration_staging_id ON cloud_migration_staging(migration_id);