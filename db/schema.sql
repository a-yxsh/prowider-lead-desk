BEGIN;

CREATE TABLE IF NOT EXISTS services (
  id integer PRIMARY KEY,
  name text NOT NULL,
  cursor integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS providers (
  id integer PRIMARY KEY,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  monthly_quota integer NOT NULL DEFAULT 10 CHECK (monthly_quota >= 0),
  subscription_status text NOT NULL DEFAULT 'inactive' CHECK (subscription_status IN ('inactive', 'active')),
  subscription_activated_at timestamptz,
  quota_reset_at timestamptz
);

CREATE TABLE IF NOT EXISTS provider_services (
  provider_id integer REFERENCES providers(id),
  service_id integer REFERENCES services(id),
  PRIMARY KEY (provider_id, service_id)
);

CREATE TABLE IF NOT EXISTS enquiries (
  id bigserial PRIMARY KEY,
  name text NOT NULL,
  mobile text NOT NULL,
  city text NOT NULL,
  service_id integer NOT NULL REFERENCES services(id),
  description text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'assigned')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mobile, service_id)
);

CREATE TABLE IF NOT EXISTS assignments (
  enquiry_id bigint REFERENCES enquiries(id),
  provider_id integer REFERENCES providers(id),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (enquiry_id, provider_id)
);

CREATE TABLE IF NOT EXISTS payments (
  id bigserial PRIMARY KEY,
  provider_id integer NOT NULL REFERENCES providers(id),
  reference text NOT NULL UNIQUE DEFAULT ('pay_' || gen_random_uuid()::text),
  amount_inr integer NOT NULL DEFAULT 999 CHECK (amount_inr > 0),
  currency text NOT NULL DEFAULT 'INR',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  last_event_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz
);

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

CREATE TABLE IF NOT EXISTS notifications (
  enquiry_id bigint NOT NULL,
  provider_id integer NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  PRIMARY KEY (enquiry_id, provider_id),
  FOREIGN KEY (enquiry_id, provider_id) REFERENCES assignments(enquiry_id, provider_id)
);

INSERT INTO services(id, name) VALUES (1, 'Service 1'), (2, 'Service 2'), (3, 'Service 3')
ON CONFLICT DO NOTHING;

INSERT INTO providers(id, name) SELECT n, 'Provider ' || n FROM generate_series(1, 8) n
ON CONFLICT DO NOTHING;

INSERT INTO provider_services(provider_id, service_id)
SELECT n, s FROM generate_series(1, 8) n CROSS JOIN generate_series(1, 3) s
WHERE s = 3 OR (s = 1 AND n <= 4) OR (s = 2 AND n >= 5)
ON CONFLICT DO NOTHING;

COMMIT;
