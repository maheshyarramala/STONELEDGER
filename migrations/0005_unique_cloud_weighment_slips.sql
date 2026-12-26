-- Prevent duplicate weighbridge slip numbers across concurrent cloud sessions (case-insensitive).
CREATE UNIQUE INDEX IF NOT EXISTS idx_business_records_weighment_slip
ON business_records(json_extract(payload_json, '$.slipNumber') COLLATE NOCASE)
WHERE table_name = 'weighments' AND json_extract(payload_json, '$.slipNumber') IS NOT NULL;
