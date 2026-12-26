-- A failed assertion violates CHECK and rolls back the entire D1 batch.
-- Rows are inserted and removed inside each transaction; this table stores no business data.
CREATE TABLE IF NOT EXISTS cloud_write_assertions (
  assertion INTEGER NOT NULL CHECK (assertion = 1)
);
