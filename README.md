<p align="center">
  <img src="public/logo.svg" width="72" height="72" alt="Prowider logo" />
</p>

<h1 align="center">Prowider</h1>

<p align="center">
  A Next.js and PostgreSQL app that collects customer service enquiries, routes each lead to three providers under strict concurrency and quota rules, handles signed payment webhooks with idempotency, and keeps provider dashboards updated automatically.
</p>

**Live demo:** [prowider-lead-desk-ayush.netlify.app](https://prowider-lead-desk-ayush.netlify.app)

- Customer form: [/request-service](https://prowider-lead-desk-ayush.netlify.app/request-service)
- Provider dashboard: [/dashboard](https://prowider-lead-desk-ayush.netlify.app/dashboard)
- Protected testing console: [/test-tools](https://prowider-lead-desk-ayush.netlify.app/test-tools) *(ask for `ADMIN_TEST_TOKEN` to unlock)*

---

## Screenshots

### Customer enquiry form (`/request-service`)
![Customer enquiry form](docs/images/request-service.png)

### Provider dashboard (`/dashboard`)
Shows all 8 providers, active/subscription badges, live quota bars, leads received, search, service filter, and pagination.
![Provider dashboard](docs/images/dashboard.png)

### Pending allocations & pagination
When a mandatory provider is inactive or hits 10/10 leads, new enquiries stay pending with the exact reason instead of silently breaking allocation rules.
![Pending allocations](docs/images/pending-allocations.png)

### Protected testing console (`/test-tools`)
Run 1 / 10 / 20 concurrent lead bursts, duplicate checks, provider toggles, signed webhook simulations, and notification retries without Postman.
![Protected test tools](docs/images/test-tools.png)

---

## How it works

### Lead routing flow

```mermaid
flowchart LR
  A[Customer submits<br/>/request-service] --> B[POST /api/enquiries]
  B --> C{Lock providers →<br/>services FOR NO KEY UPDATE}
  C --> D[INSERT enquiry<br/>UNIQUE mobile + service_id]
  D -->|23505 duplicate| E[409 Conflict]
  D -->|inserted| F{Mandatory + rotation<br/>slots within quota?}
  F -->|yes: 3 providers| G[Insert assignments &<br/>notifications, advance cursor]
  F -->|no| H[Mark pending +<br/>record reason]
  G --> I[COMMIT]
  H --> I
  I --> J[Dispatch simulated email<br/>outside transaction]
  J --> K[BroadcastChannel + 3s poll<br/>updates /dashboard]
```

### Allocation rules

Each provider starts with a monthly lead quota of **10**.

| Service | Mandatory provider(s) | Rotation pool | Providers per lead |
| --- | --- | --- | --- |
| Service 1 | Provider 1 | Providers 2, 3, 4 | 3 |
| Service 2 | Provider 5 | Providers 6, 7, 8 | 3 |
| Service 3 | Providers 1, 4 | Providers 2, 3, 5, 6, 7, 8 | 3 |

Rotation cursors live in `services.cursor` in PostgreSQL, so round-robin order survives restarts and deploys. If a required provider is inactive or out of quota, the enquiry is saved as `pending` with the reason stored — never partially assigned.

### Payment webhook & quota reset flow

```mermaid
sequenceDiagram
  participant UI as Client / Provider
  participant API as Next.js API
  participant DB as PostgreSQL

  UI->>API: POST /api/subscribe { provider }
  API->>DB: INSERT payments (status = pending)
  API-->>UI: 201 pending payment (subscription still inactive)

  Note over API: Gateway sends signed callback
  API->>API: Verify HMAC-SHA256 on raw body (timingSafeEqual)
  alt Invalid or missing signature
    API->>DB: Log in payment_events
    API-->>UI: 401 Unauthorized
  else Valid signature
    API->>DB: Lock payment row FOR UPDATE
    API->>DB: INSERT webhook_events (event_id PK)
    alt Duplicate event_id or already processed payment
      API->>DB: Log in payment_events
      API-->>UI: 409 Conflict (quota unchanged)
    else payment.failed
      API->>DB: Mark payment failed, log event
      API-->>UI: 200 (subscription unchanged)
    else payment.succeeded
      API->>DB: Mark payment paid, set subscription_status = active,<br/>monthly_quota = 10, quota_reset_at = clock_timestamp()
      API-->>UI: 200 subscription activated
    end
  end
```

---

## Database design

Schema: [db/schema.sql](db/schema.sql) · Netlify migrations: [netlify/database/migrations](netlify/database/migrations)

| Table | Purpose | Key constraints |
| --- | --- | --- |
| `services` | Service records and round-robin `cursor` | `PRIMARY KEY (id)` |
| `providers` | Active flag, `monthly_quota`, `subscription_status`, `quota_reset_at` | `CHECK (monthly_quota >= 0)` |
| `provider_services` | Which services each provider offers | `PRIMARY KEY (provider_id, service_id)` |
| `enquiries` | Customer leads, `status` (`pending`/`assigned`), pending `reason` | `UNIQUE (mobile, service_id)` |
| `assignments` | Delivered leads with `clock_timestamp()` `received_at` | `PRIMARY KEY (enquiry_id, provider_id)` |
| `notifications` | Email queue, attempt count, `last_error`, `sent_at` | `FOREIGN KEY` to `assignments` |
| `payments` | Pending/paid/failed subscription payments | `UNIQUE (reference)` |
| `webhook_events` | Processed valid webhook IDs (idempotency ledger) | `PRIMARY KEY (event_id)` |
| `payment_events` | Full audit log (valid, failed, duplicate, invalid-sig attempts) | Indexed on `created_at DESC` |

### Why `quota_reset_at` instead of deleting assignments

When a paid webhook activates a provider's subscription, historical `assignments` stay intact. The provider gets `monthly_quota = 10` and `quota_reset_at = clock_timestamp()`.
- **All-time received** counts every assignment ever delivered to that provider.
- **Cycle used** counts assignments in the current UTC month received strictly after `quota_reset_at`.
- **Remaining** is `max(0, monthly_quota - cycle_used)`.

---

## Concurrency & deadlock fix

Under 20 simultaneous distinct requests on production, an early version hit PostgreSQL `40P01` deadlocks because `INSERT INTO enquiries` grabbed a `FOR KEY SHARE` lock on `services` (for the FK check) before `allocate()` grabbed `FOR UPDATE` on `providers` and `services`.

Fixed in [lib/allocate.js](lib/allocate.js) and [lib/webhook.js](lib/webhook.js):
- Every allocation acquires locks in one fixed order (`providers` → `services` → `enquiry`) using `FOR NO KEY UPDATE` **before** inserting into `enquiries`.
- Retries transient lock errors (`40P01`, `40001`, `55P03`).
- Verified against the live Netlify DB with 20 simultaneous requests: **20/20 HTTP 201, 0 errors, 0 partial allocations, 0 over-quota providers**.

Duplicate submissions for the same `(mobile, service_id)` are blocked at the DB layer (`23505` → `409 Conflict`), even under simultaneous requests. Email notifications run **after** `COMMIT` using `FOR UPDATE OF n SKIP LOCKED`, so email failures never drop leads and retries never duplicate assignments.

---

## Webhook security

- `POST /api/subscribe` only creates a `pending` record; the frontend cannot activate subscriptions.
- `POST /api/webhook/payment-success` validates `HMAC-SHA256(WEBHOOK_SECRET, rawBody)` against `x-webhook-signature` (raw hex or `sha256=<hex>`) using `crypto.timingSafeEqual`.
- `webhook_events.event_id` is a `PRIMARY KEY` checked inside the transaction with `ON CONFLICT DO NOTHING`, and the `payments` row status guard rejects replays even with a brand-new `event_id`.
- `/test-tools` and `/api/test-tools/*` fail closed when `ADMIN_TEST_TOKEN` is missing and require an `HttpOnly; SameSite=Strict` HMAC-signed session cookie (or `x-test-token` / `Authorization: Bearer`). `WEBHOOK_SECRET` stays strictly server-side.

---

## API reference

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/enquiries` | Public | Submit `{ name, mobile, city, service, description }`. Returns `201` with assignment result, or `409` on duplicate `(mobile, service)`. |
| `GET` | `/api/dashboard` | Public | Providers, quotas, leads, pending enquiries, failed email count. Params: `search`, `service` (`0`–`3`), `page`. |
| `POST` | `/api/subscribe` | Public | Create a pending payment for `{ provider }` (or `{ providerId }`). |
| `POST` | `/api/webhook/payment-success` | HMAC-SHA256 | Payment callback. Returns `200` on processed success/failure, `401` on invalid signature, `409` on duplicates. |
| `GET/POST/DELETE` | `/api/test-tools/auth` | Token (POST) | Session status, unlock cookie, sign out. |
| `GET` | `/api/test-tools/overview` | Protected | Quotas, cursors, pending leads, notifications, payments, webhook log. |
| `POST` | `/api/test-tools/simulate-webhook` | Protected | Sign and dispatch `success`, `failed`, `duplicate`, or `invalid_signature` server-side. |
| `POST` | `/api/test-tools/retry` | Protected | `retry-allocation`, `retry-all-allocations`, `retry-notifications`, `simulate-notification-failure`. |
| `PATCH` | `/api/test-tools/provider` | Protected | Toggle provider `{ providerId, active }` to test pending allocation behavior. |

---

## Local setup

Requires Node.js 22+ and PostgreSQL 13+.

```bash
npm install
cp .env.example .env.local
# Fill in DATABASE_URL, WEBHOOK_SECRET, and ADMIN_TEST_TOKEN in .env.local
npm run setup
npm run dev
```

Useful scripts:
- `npm run setup` — run `db/schema.sql` and seed the 3 services and 8 providers
- `npm run retry-allocations` — retry pending enquiries from CLI
- `npm run notifications` — process queued/failed simulated emails (`-- --fail` to simulate failure)

## Deployment (Netlify)

This project uses Next.js + Netlify Database (`@netlify/database`).
- Migrations in `netlify/database/migrations/` run automatically on deploy.
- `lib/db.js` reads `DATABASE_URL || NETLIFY_DB_URL`.
- Required Netlify environment variables: `WEBHOOK_SECRET` and `ADMIN_TEST_TOKEN`.
- Deploy manually with `npx netlify-cli deploy --prod --context production`.

## Scope notes

- Email sending is simulated (console log + persistent `notifications` status/attempts/error tracking) rather than wired to an external SMTP provider.
- `/dashboard` displays all 8 providers together for evaluation without per-provider login.
