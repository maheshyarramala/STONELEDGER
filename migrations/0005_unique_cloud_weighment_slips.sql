-- Prevent duplicate weighbridge slip numbers across concurrent cloud sessions.
CREATE UNIQUE INDEX IF NOT EXISTS idx_business_records_weighment_slip
ON business_records(json_extract(payload_json, '$.slipNumber'))
WHERE table_name = 'weighments' AND json_extract(payload_json, '$.slipNumber') IS NOT NULL;
