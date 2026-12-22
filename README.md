# Prowider – Lead Desk

A Next.js and PostgreSQL application for collecting service enquiries, automatically distributing them to eligible providers under strict concurrency guarantees, handling signed payment webhooks with idempotency, and updating provider dashboards in real time.

## Run locally

Use Node.js 22 or newer and PostgreSQL 13 or newer.

1. Install dependencies with `npm install`.
2. Create a PostgreSQL database named `lead_desk`.
3. Copy `.env.example` to `.env.local` and set:
   - `DATABASE_URL` — PostgreSQL connection string
   - `WEBHOOK_SECRET` — shared secret used to sign/verify HMAC-SHA256 payment webhooks
   - `ADMIN_TEST_TOKEN` — secret passphrase required to unlock `/test-tools` and its protected API routes
4. Run `npm run setup` to create the tables, constraints, and seed the 3 services and 8 providers.
5. Run `npm run dev` and open:
   - Customer enquiry form: [http://localhost:3000/request-service](http://localhost:3000/request-service)
   - Provider dashboard: [http://localhost:3000/dashboard](http://localhost:3000/dashboard)
   - Protected testing panel: [http://localhost:3000/test-tools](http://localhost:3000/test-tools)

## What is included

- **Customer enquiry form (`/request-service`)**: Validates customer details, mobile number (10 digits), city, unselected-by-default service dropdown, and description. Enforces DB-level duplicate prevention (`UNIQUE (mobile, service_id)`).
- **Automatic lead distribution**: Assigns exactly 3 providers per lead inside a single transaction using mandatory rules, persistent round-robin rotation (`services.cursor`), active-state checks, `provider_services` membership verification, and monthly quota enforcement. Marks leads `pending` with a clear reason if any mandatory or required slot cannot be satisfied.
- **Provider dashboard (`/dashboard`)**: Displays all 8 providers with active/subscription badges, services offered, monthly quota, total all-time leads, cycle used, remaining quota, and received leads with search, service filter, pagination, and notification delivery status.
- **Automatic real-time updates**: Instant cross-tab updates via `BroadcastChannel` plus 3-second polling directly from PostgreSQL.
- **Subscription & payment webhook system**: `POST /api/subscribe` creates a pending payment only; `POST /api/webhook/payment-success` verifies HMAC-SHA256 signatures against the raw body, enforces DB-level duplicate event prevention (`webhook_events`), handles failed payments, records full audit history (`payment_events`), and atomically activates subscriptions and resets monthly quota to 10 via `quota_reset_at`.
- **Notification failure recovery**: Email notifications are dispatched after the enquiry transaction commits so failures never lose leads or assignments. Failures are stored in `notifications` and can be retried from `/test-tools` or CLI without creating duplicate assignments.
- **Protected testing panel (`/test-tools`)**: Gated by `ADMIN_TEST_TOKEN` using an `HttpOnly; SameSite=Strict` HMAC-signed cookie session. Supports 1/10/20 simultaneous lead tests, duplicate-burst tests, provider active/inactive toggles, signed webhook simulations (success, failed, duplicate, invalid signature), pending allocation retries, notification failure simulation/retries, and full payment/webhook audit history.

## Database design

Schema lives in [db/schema.sql](db/schema.sql) and Netlify DB migrations live in [netlify/database/migrations](netlify/database/migrations).

| Table | Purpose | Key constraints |
| --- | --- | --- |
| `services` | Service definitions and persistent round-robin `cursor`. | `PRIMARY KEY (id)` |
| `providers` | Provider name, `active` flag, `monthly_quota`, `subscription_status`, `subscription_activated_at`, `quota_reset_at`. | `CHECK (monthly_quota >= 0)`, `CHECK (subscription_status IN ('inactive', 'active'))` |
| `provider_services` | Many-to-many service eligibility map. | `PRIMARY KEY (provider_id, service_id)` |
| `enquiries` | Customer enquiries with `status` (`pending` / `assigned`) and pending `reason`. | `UNIQUE (mobile, service_id)`, `CHECK (status IN ('pending', 'assigned'))` |
| `assignments` | Lead deliveries to providers with `clock_timestamp()` `received_at`. | `PRIMARY KEY (enquiry_id, provider_id)` |
| `notifications` | Email notification delivery queue, attempts, and `last_error`. | `PRIMARY KEY (enquiry_id, provider_id)`, `FOREIGN KEY` to `assignments` |
| `payments` | Subscription payment records (`pending` / `paid` / `failed`), `reference`, `amount_inr`, `last_event_id`, `paid_at`. | `UNIQUE (reference)`, `CHECK (status IN ('pending', 'paid', 'failed'))` |
| `webhook_events` | Canonical idempotency ledger of processed valid webhook event IDs. | `PRIMARY KEY (event_id)` |
| `payment_events` | Full audit log of all webhook attempts including invalid signatures, duplicates, failures, and activations. | Indexed on `created_at DESC` |

### Why `quota_reset_at` is used

`assignments` rows are never deleted when a provider subscribes. Instead, a successful verified payment webhook sets `monthly_quota = 10` and `quota_reset_at = clock_timestamp()`.
- **Total leads received** counts all historical assignments for that provider.
- **Cycle used** counts assignments received in the current UTC month **strictly after** `quota_reset_at` (if set).
- **Remaining quota** is `GREATEST(0, monthly_quota - cycle_used)`, so a paying provider immediately gets 10 fresh leads without losing historical records.

## Allocation and concurrency handling

- Enquiry creation and allocation run in a single PostgreSQL transaction.
- Every allocation acquires row locks in the same deterministic order: `providers ORDER BY id FOR UPDATE`, then `services WHERE id = $1 FOR UPDATE`. This prevents deadlocks and quota overruns under 10–20+ simultaneous requests.
- Duplicate `(mobile, service_id)` enquiries are blocked at the database layer (`23505`), returning HTTP `409 Conflict`.
- `retryAllocation` locks the `enquiries` row `FOR UPDATE` and checks `status = 'pending'`, preventing double assignment on concurrent retries.
- `dispatchNotifications` runs after `COMMIT` using `FOR UPDATE OF n SKIP LOCKED`, so email failures never roll back or lose leads, and retries never duplicate assignments.

## Webhook security and duplicate prevention

1. **No frontend activation**: `POST /api/subscribe` only inserts a `pending` payment row. Subscriptions activate exclusively through `POST /api/webhook/payment-success`.
2. **Signature verification**: `POST /api/webhook/payment-success` reads the exact raw request body (`request.text()`), computes `HMAC-SHA256(WEBHOOK_SECRET, rawBody)`, and compares against `x-webhook-signature` (accepting raw hex or `sha256=<hex>`) using `crypto.timingSafeEqual`. Missing or invalid signatures return HTTP `401`, are logged in `payment_events`, and never touch `payments`, `providers`, or `webhook_events`.
3. **Database-level idempotency**:
   - The `payments` row is locked `FOR UPDATE` to serialize concurrent callbacks for the same payment.
   - `INSERT INTO webhook_events(event_id, ...) ON CONFLICT (event_id) DO NOTHING RETURNING event_id` guarantees that replaying the same `event_id` returns HTTP `409` (`duplicate_event_rejected`) and never resets quota again.
   - Even if a **different** `event_id` targets an already `paid` or `failed` payment, the payment status guard rejects it with HTTP `409` (`already_paid_ignored` / `payment_already_failed`), preventing repeated quota resets.
4. **Protected test tooling**: `/test-tools` and all `/api/test-tools/*` endpoints fail closed when `ADMIN_TEST_TOKEN` is unset and require either an `HttpOnly; SameSite=Strict` HMAC-signed session cookie or an `Authorization: Bearer` / `x-test-token` header. `WEBHOOK_SECRET` stays strictly server-side; the client never receives it.

## API documentation

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/enquiries` | Public | Submit `{ name, mobile, city, service, description }`. Returns `201` with `{ id, status, reason, assignedProviders, notifications }` or `409` on duplicate `(mobile, service)`. |
| `GET` | `/api/dashboard` | Public | Fetch all 8 providers, quotas, matching leads, pending allocations, and failed notification count. Query params: `search`, `service` (`0`–`3`), `page`. |
| `POST` | `/api/subscribe` | Public | Create a pending subscription payment with `{ provider }` (or `{ providerId }`). Returns `201` with payment details (`status: "pending"`). |
| `POST` | `/api/webhook/payment-success` | HMAC-SHA256 | Payment gateway webhook. Header: `x-webhook-signature: sha256=<hex>`. Body: `{ event_id, event_type, payment_id, provider_id, status }`. Returns `200` on success/failure processing, `401` on invalid signature, `409` on duplicate/already-processed events. |
| `GET/POST/DELETE` | `/api/test-tools/auth` | Token (POST) | Check session, unlock `/test-tools` with `{ token }`, or sign out. |
| `GET` | `/api/test-tools/overview` | Protected | Fetch provider quotas, service cursors, pending allocations, failed notifications, payments, and webhook audit history. |
| `POST` | `/api/test-tools/simulate-webhook` | Protected | Server-side webhook simulator. Body: `{ mode: "success" \| "failed" \| "duplicate" \| "invalid_signature", paymentId, eventId? }`. |
| `POST` | `/api/test-tools/retry` | Protected | Actions: `retry-allocation`, `retry-all-allocations`, `retry-notifications`, `simulate-notification-failure`. |
| `PATCH` | `/api/test-tools/provider` | Protected | Toggle provider `{ providerId, active }` for testing inactive mandatory/optional provider behavior. |

## CLI helpers

- `npm run setup` — apply `db/schema.sql` and seed initial services/providers.
- `npm run retry-allocations` — retry all pending enquiries from the terminal.
- `npm run notifications` — process queued/failed simulated email notifications.
- `npm run notifications -- --fail` — mark queued/failed notifications as failed to test retry recovery.

## Deployment

Netlify deployment: [Prowider Lead Desk](https://prowider-lead-desk-ayush.netlify.app).

For production deployment on Netlify:
1. Ensure environment variables are set in Netlify:
   - `DATABASE_URL` (or Netlify Database's automatic `NETLIFY_DB_URL`)
   - `WEBHOOK_SECRET`
   - `ADMIN_TEST_TOKEN`
2. Ensure database migrations in `netlify/database/migrations/` (`0001_lead_desk.sql` and `0002_webhooks_and_subscriptions.sql`) are applied during deployment (or run `npm run setup` against the target database).
3. Run `npx netlify-cli deploy --prod --context production` after linking the project, or push to the connected GitHub repository.
4. Make sure the Netlify site's visitor access setting allows public viewing if sharing with evaluators.

## Notes on scope

- Email notification delivery is simulated locally (structured console logs + persistent status/attempt/error tracking in PostgreSQL) rather than wired to an external SMTP provider.
- The common `/dashboard` view shows all 8 providers for assignment evaluation without per-provider login.
