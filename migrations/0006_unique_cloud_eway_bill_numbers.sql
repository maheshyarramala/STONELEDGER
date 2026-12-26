-- E-Way Bill local references and imported government numbers must be unique.
-- Run only after checking for duplicate non-empty values in existing cloud records.
CREATE UNIQUE INDEX IF NOT EXISTS idx_cloud_eway_bill_local_ref_unique
ON business_records(json_extract(payload_json, '$.localRefNumber') COLLATE NOCASE)
WHERE table_name = 'ewayBills'
  AND json_extract(payload_json, '$.localRefNumber') IS NOT NULL
  AND json_extract(payload_json, '$.localRefNumber') <> '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_cloud_eway_bill_portal_number_unique
ON business_records(json_extract(payload_json, '$.portalEwbNumber') COLLATE NOCASE)
WHERE table_name = 'ewayBills'
  AND json_extract(payload_json, '$.portalEwbNumber') IS NOT NULL
  AND json_extract(payload_json, '$.portalEwbNumber') <> '';
