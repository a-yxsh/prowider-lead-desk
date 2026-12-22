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
  monthly_quota integer NOT NULL DEFAULT 10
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
  status text NOT NULL DEFAULT 'pending',
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mobile, service_id)
);
CREATE TABLE IF NOT EXISTS assignments (
  enquiry_id bigint REFERENCES enquiries(id),
  provider_id integer REFERENCES providers(id),
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (enquiry_id, provider_id)
);
CREATE TABLE IF NOT EXISTS payments (
  id bigserial PRIMARY KEY,
  provider_id integer NOT NULL REFERENCES providers(id),
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS notifications (
  enquiry_id bigint NOT NULL,
  provider_id integer NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  PRIMARY KEY (enquiry_id, provider_id),
  FOREIGN KEY (enquiry_id, provider_id) REFERENCES assignments(enquiry_id, provider_id)
);
INSERT INTO services(id,name) VALUES (1,'Service 1'),(2,'Service 2'),(3,'Service 3')
ON CONFLICT DO NOTHING;
INSERT INTO providers(id,name) SELECT n, 'Provider ' || n FROM generate_series(1,8) n
ON CONFLICT DO NOTHING;
INSERT INTO provider_services(provider_id,service_id)
SELECT n, s FROM generate_series(1,8) n CROSS JOIN generate_series(1,3) s
WHERE s=3 OR (s=1 AND n<=4) OR (s=2 AND n>=5)
ON CONFLICT DO NOTHING;
COMMIT;
