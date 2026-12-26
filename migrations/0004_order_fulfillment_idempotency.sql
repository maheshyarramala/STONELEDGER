-- Idempotency is enforced by D1, not only by a client-side preflight read.
-- This prevents two devices from recording the same receipt/delivery simultaneously.
CREATE UNIQUE INDEX IF NOT EXISTS idx_order_fulfillment_idempotency
ON business_records(json_extract(payload_json, '$.idempotencyKey'))
WHERE table_name = 'orderFulfillments'
  AND json_type(payload_json, '$.idempotencyKey') = 'text'
  AND length(json_extract(payload_json, '$.idempotencyKey')) > 0;

CREATE INDEX IF NOT EXISTS idx_order_fulfillment_order
ON business_records(json_extract(payload_json, '$.orderUid'), updated_at)
WHERE table_name = 'orderFulfillments';
