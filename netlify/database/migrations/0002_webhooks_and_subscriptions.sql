ALTER TABLE providers
  ADD COLUMN IF NOT EXISTS subscription_status text NOT NULL DEFAULT 'inactive',
  ADD COLUMN IF NOT EXISTS subscription_activated_at timestamptz,
  ADD COLUMN IF NOT EXISTS quota_reset_at timestamptz;

ALTER TABLE providers DROP CONSTRAINT IF EXISTS providers_monthly_quota_check;
ALTER TABLE providers ADD CONSTRAINT providers_monthly_quota_check CHECK (monthly_quota >= 0);
ALTER TABLE providers DROP CONSTRAINT IF EXISTS providers_subscription_status_check;
ALTER TABLE providers ADD CONSTRAINT providers_subscription_status_check CHECK (subscription_status IN ('inactive', 'active'));

ALTER TABLE assignments ALTER COLUMN received_at SET DEFAULT clock_timestamp();

ALTER TABLE enquiries DROP CONSTRAINT IF EXISTS enquiries_status_check;
ALTER TABLE enquiries ADD CONSTRAINT enquiries_status_check CHECK (status IN ('pending', 'assigned'));

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS reference text,
  ADD COLUMN IF NOT EXISTS amount_inr integer NOT NULL DEFAULT 999,
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS last_event_id text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS paid_at timestamptz;

UPDATE payments SET reference = 'pay_' || id::text WHERE reference IS NULL;
ALTER TABLE payments ALTER COLUMN reference SET NOT NULL;
ALTER TABLE payments ALTER COLUMN reference SET DEFAULT ('pay_' || gen_random_uuid()::text);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_reference_key') THEN
    ALTER TABLE payments ADD CONSTRAINT payments_reference_key UNIQUE (reference);
  END IF;
END $$;

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_amount_inr_check;
ALTER TABLE payments ADD CONSTRAINT payments_amount_inr_check CHECK (amount_inr > 0);
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE payments ADD CONSTRAINT payments_status_check CHECK (status IN ('pending', 'paid', 'failed'));

CREATE TABLE IF NOT EXISTS webhook_events (
  event_id text PRIMARY KEY,
  payment_id bigint NOT NULL REFERENCES payments(id),
  provider_id integer NOT NULL REFERENCES providers(id),
  event_type text NOT NULL,
  status text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payment_events (
  id bigserial PRIMARY KEY,
  event_id text,
  payment_id bigint,
  provider_id integer,
  event_type text,
  signature_valid boolean NOT NULL DEFAULT false,
  outcome text NOT NULL,
  http_status integer NOT NULL,
  message text,
  payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payment_events_created_at ON payment_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_created_at ON payments (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_enquiries_status_created_at ON enquiries (status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_assignments_provider_received_at ON assignments (provider_id, received_at DESC);

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS sent_at timestamptz;

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_status_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_status_check CHECK (status IN ('pending', 'sent', 'failed'));
