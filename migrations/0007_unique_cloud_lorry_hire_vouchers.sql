-- Lorry Hire voucher numbers are unique within the shared cloud register.
-- Existing duplicates must be reconciled before applying this migration.
CREATE UNIQUE INDEX IF NOT EXISTS idx_cloud_lorry_hire_voucher_unique
ON business_records(json_extract(payload_json, '$.voucherNumber') COLLATE NOCASE)
WHERE table_name = 'lorryHires'
  AND json_extract(payload_json, '$.voucherNumber') IS NOT NULL
  AND json_extract(payload_json, '$.voucherNumber') <> '';
