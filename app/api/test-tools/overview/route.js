import { requireTestToolsAuth } from '../../../../lib/auth';
import { db, getProvidersWithQuotas } from '../../../../lib/db';
import { getWebhookSecret } from '../../../../lib/webhook';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const authError = await requireTestToolsAuth(request);
  if (authError) return authError;

  try {
    const [providers, pending, notifications, payments, events, services, notifStats] = await Promise.all([
      getProvidersWithQuotas(),
      db.query(
        `SELECT id, name, mobile, city, service_id, reason, created_at
         FROM enquiries
         WHERE status = 'pending'
         ORDER BY id DESC
         LIMIT 50`
      ),
      db.query(
        `SELECT n.enquiry_id, n.provider_id, p.name AS provider_name,
           e.name AS customer_name, e.service_id, n.status, n.attempts, n.last_error, n.updated_at, n.sent_at
         FROM notifications n
         JOIN providers p ON p.id = n.provider_id
         JOIN enquiries e ON e.id = n.enquiry_id
         WHERE n.status IN ('pending', 'failed')
         ORDER BY n.updated_at DESC, n.enquiry_id DESC
         LIMIT 50`
      ),
      db.query(
        `SELECT py.id, py.provider_id, p.name AS provider_name, py.reference,
           py.amount_inr, py.currency, py.status, py.last_event_id,
           py.created_at, py.updated_at, py.paid_at
         FROM payments py
         JOIN providers p ON p.id = py.provider_id
         ORDER BY py.id DESC
         LIMIT 30`
      ),
      db.query(
        `SELECT id, event_id, payment_id, provider_id, event_type,
           signature_valid, outcome, http_status, message, created_at
         FROM payment_events
         ORDER BY id DESC
         LIMIT 40`
      ),
      db.query('SELECT id, name, cursor FROM services ORDER BY id'),
      db.query('SELECT status, count(*)::int AS total FROM notifications GROUP BY status')
    ]);

    return Response.json({
      webhookConfigured: Boolean(getWebhookSecret()),
      services: services.rows,
      providers,
      pending: pending.rows,
      notifications: notifications.rows,
      notificationStats: Object.fromEntries(notifStats.rows.map(row => [row.status, row.total])),
      payments: payments.rows,
      events: events.rows
    });
  } catch (error) {
    console.error(error);
    return Response.json({ error: 'Could not load testing overview.' }, { status: 500 });
  }
}
