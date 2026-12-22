import crypto from 'node:crypto';
import { db } from './db.js';

const SUBSCRIPTION_QUOTA = 10;

export function getWebhookSecret() {
  return process.env.WEBHOOK_SECRET || '';
}

export function signWebhookPayload(rawBody, secret = getWebhookSecret()) {
  if (!secret) throw new Error('WEBHOOK_SECRET is not configured.');
  return crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

export function verifyWebhookSignature(rawBody, signatureHeader, secret = getWebhookSecret()) {
  if (!secret || !signatureHeader || typeof signatureHeader !== 'string') return false;
  const provided = signatureHeader.trim().replace(/^sha256=/i, '');
  if (!/^[0-9a-f]{64}$/i.test(provided)) return false;

  const expected = signWebhookPayload(rawBody, secret);
  const providedBuf = Buffer.from(provided, 'hex');
  const expectedBuf = Buffer.from(expected, 'hex');
  return providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf);
}

async function recordEvent(queryable, entry) {
  await queryable.query(
    `INSERT INTO payment_events
       (event_id, payment_id, provider_id, event_type, signature_valid, outcome, http_status, message, payload)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      entry.eventId || null,
      entry.paymentId ?? null,
      entry.providerId ?? null,
      entry.eventType || null,
      Boolean(entry.signatureValid),
      entry.outcome,
      entry.httpStatus,
      entry.message || null,
      entry.payload ?? null
    ]
  );
}

async function logEventSafe(entry) {
  try {
    await recordEvent(db, entry);
  } catch (error) {
    console.error('Failed to log payment event:', error);
  }
}

function classifyEvent(eventType, status) {
  const type = String(eventType || '').trim().toLowerCase();
  const state = String(status || '').trim().toLowerCase();
  if (['payment.succeeded', 'payment.success', 'payment_success', 'payment.paid'].includes(type) || (!type && ['success', 'succeeded', 'paid'].includes(state))) {
    return 'success';
  }
  if (['payment.failed', 'payment_failed', 'payment.failure'].includes(type) || (!type && ['failed', 'failure'].includes(state))) {
    return 'failed';
  }
  return null;
}

export async function processPaymentWebhook({ rawBody, signatureHeader, eventIdHeader }) {
  const secret = getWebhookSecret();
  if (!secret) {
    return { status: 503, body: { error: 'WEBHOOK_SECRET is not configured on the server.' } };
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    await logEventSafe({ signatureValid: false, outcome: 'invalid_json', httpStatus: 400, message: 'Webhook payload is not valid JSON.' });
    return { status: 400, body: { error: 'Invalid JSON payload.' } };
  }

  const eventId = String(payload?.event_id || payload?.eventId || eventIdHeader || '').trim().slice(0, 128);
  const paymentIdRaw = payload?.payment_id ?? payload?.paymentId;
  const paymentId = paymentIdRaw != null && /^\d+$/.test(String(paymentIdRaw)) ? Number(paymentIdRaw) : null;
  const providerIdRaw = payload?.provider_id ?? payload?.providerId;
  const providerId = providerIdRaw != null && /^\d+$/.test(String(providerIdRaw)) ? Number(providerIdRaw) : null;
  const eventType = String(payload?.event_type || payload?.eventType || payload?.type || '').trim().slice(0, 64);

  if (!verifyWebhookSignature(rawBody, signatureHeader, secret)) {
    await logEventSafe({
      eventId, paymentId, providerId, eventType: eventType || null,
      signatureValid: false, outcome: 'rejected_invalid_signature', httpStatus: 401,
      message: 'Invalid or missing webhook signature.', payload
    });
    return { status: 401, body: { error: 'Invalid webhook signature.', outcome: 'rejected_invalid_signature', event_id: eventId || null } };
  }

  if (!eventId || !paymentId) {
    await logEventSafe({
      eventId, paymentId, providerId, eventType: eventType || null,
      signatureValid: true, outcome: 'invalid_payload', httpStatus: 400,
      message: 'Missing required event_id or payment_id.', payload
    });
    return { status: 400, body: { error: 'Webhook requires event_id and numeric payment_id.' } };
  }

  const kind = classifyEvent(eventType, payload?.status);
  if (!kind) {
    await logEventSafe({
      eventId, paymentId, providerId, eventType: eventType || null,
      signatureValid: true, outcome: 'unsupported_event_type', httpStatus: 400,
      message: `Unsupported event type: ${eventType || payload?.status || 'none'}.`, payload
    });
    return { status: 400, body: { error: 'Unsupported payment event type.' } };
  }

  const canonicalType = kind === 'success' ? 'payment.succeeded' : 'payment.failed';
  const baseEvent = { eventId, eventType: canonicalType, signatureValid: true, payload };
  const client = await db.connect();

  try {
    await client.query('BEGIN');

    // Lock the payment row first so concurrent events for the same payment serialize cleanly.
    const payment = (await client.query('SELECT id, provider_id, status FROM payments WHERE id = $1 FOR UPDATE', [paymentId])).rows[0];
    if (!payment) {
      await client.query('ROLLBACK');
      await logEventSafe({ ...baseEvent, paymentId, providerId, outcome: 'payment_not_found', httpStatus: 404, message: `Payment ${paymentId} not found.` });
      return { status: 404, body: { error: 'Payment not found.', event_id: eventId, payment_id: paymentId } };
    }

    if (providerId !== null && providerId !== payment.provider_id) {
      await client.query('ROLLBACK');
      await logEventSafe({ ...baseEvent, paymentId, providerId, outcome: 'provider_mismatch', httpStatus: 400, message: `Payload provider_id ${providerId} does not match payment provider_id ${payment.provider_id}.` });
      return { status: 400, body: { error: 'Provider mismatch for payment.' } };
    }

    const meta = { ...baseEvent, paymentId: payment.id, providerId: payment.provider_id };

    const insertedEvent = await client.query(
      `INSERT INTO webhook_events(event_id, payment_id, provider_id, event_type, status, payload)
       VALUES($1, $2, $3, $4, $5, $6)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
      [eventId, payment.id, payment.provider_id, canonicalType, kind === 'success' ? 'paid' : 'failed', payload]
    );
    if (insertedEvent.rowCount === 0) {
      await client.query('ROLLBACK');
      await logEventSafe({ ...meta, outcome: 'duplicate_event_rejected', httpStatus: 409, message: `Duplicate webhook event ${eventId} ignored. Quota was not reset again.` });
      return {
        status: 409,
        body: { error: 'Duplicate webhook event ignored.', outcome: 'duplicate_event_rejected', duplicate: true, event_id: eventId, payment_id: payment.id, provider_id: payment.provider_id }
      };
    }

    // Prevent resetting quota twice even if a new event_id targets an already-processed payment.
    if (payment.status === 'paid' || payment.status === 'failed') {
      const isPaid = payment.status === 'paid';
      const outcome = isPaid ? 'already_paid_ignored' : 'payment_already_failed';
      const message = isPaid
        ? `Payment ${payment.id} is already paid; quota was not reset again.`
        : `Payment ${payment.id} already failed. Create a new subscription payment to retry.`;
      await recordEvent(client, { ...meta, outcome, httpStatus: 409, message });
      await client.query('COMMIT');
      return {
        status: 409,
        body: { error: message, outcome, ...(isPaid ? { duplicate: true } : {}), event_id: eventId, payment_id: payment.id, provider_id: payment.provider_id }
      };
    }

    if (kind === 'failed') {
      await client.query("UPDATE payments SET status = 'failed', last_event_id = $2, updated_at = clock_timestamp() WHERE id = $1", [payment.id, eventId]);
      const message = `Payment ${payment.id} marked failed. Provider ${payment.provider_id} subscription and quota unchanged.`;
      await recordEvent(client, { ...meta, outcome: 'payment_failed', httpStatus: 200, message });
      await client.query('COMMIT');
      return {
        status: 200,
        body: { ok: true, outcome: 'payment_failed', event_id: eventId, payment_id: payment.id, provider_id: payment.provider_id, payment_status: 'failed', message }
      };
    }

    const provider = (await client.query('SELECT id, name FROM providers WHERE id = $1 FOR NO KEY UPDATE', [payment.provider_id])).rows[0];
    if (!provider) throw new Error(`Provider ${payment.provider_id} not found.`);

    await client.query(
      "UPDATE payments SET status = 'paid', last_event_id = $2, paid_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = $1",
      [payment.id, eventId]
    );
    const updatedProvider = (await client.query(
      `UPDATE providers
       SET subscription_status = 'active',
           subscription_activated_at = COALESCE(subscription_activated_at, clock_timestamp()),
           monthly_quota = $2,
           quota_reset_at = clock_timestamp()
       WHERE id = $1
       RETURNING id, name, monthly_quota, subscription_status, quota_reset_at`,
      [payment.provider_id, SUBSCRIPTION_QUOTA]
    )).rows[0];

    const message = `Subscription activated and monthly quota reset to ${SUBSCRIPTION_QUOTA} for ${provider.name}.`;
    await recordEvent(client, { ...meta, outcome: 'subscription_activated', httpStatus: 200, message });
    await client.query('COMMIT');

    return {
      status: 200,
      body: {
        ok: true,
        outcome: 'subscription_activated',
        event_id: eventId,
        payment_id: payment.id,
        provider_id: payment.provider_id,
        provider_name: updatedProvider.name,
        payment_status: 'paid',
        subscription_status: updatedProvider.subscription_status,
        monthly_quota: updatedProvider.monthly_quota,
        quota_reset_at: updatedProvider.quota_reset_at,
        message
      }
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Webhook processing error:', error);
    return { status: 500, body: { error: 'Could not process webhook event.' } };
  } finally {
    client.release();
  }
}
