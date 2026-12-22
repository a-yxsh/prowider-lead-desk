import crypto from 'node:crypto';
import { requireTestToolsAuth } from '../../../../lib/auth';
import { db } from '../../../../lib/db';
import { getWebhookSecret, processPaymentWebhook, signWebhookPayload } from '../../../../lib/webhook';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const authError = await requireTestToolsAuth(request);
  if (authError) return authError;

  if (!getWebhookSecret()) {
    return Response.json(
      { error: 'WEBHOOK_SECRET is not configured on the server.' },
      { status: 503 }
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON request.' }, { status: 400 });
  }

  const mode = String(body?.mode || '');
  const paymentId = Number(body?.paymentId);
  const providedEventId = String(body?.eventId || '').trim();

  if (!['success', 'failed', 'duplicate', 'invalid_signature'].includes(mode)) {
    return Response.json({ error: 'Invalid simulation mode.' }, { status: 400 });
  }

  if (!Number.isInteger(paymentId) || paymentId <= 0) {
    return Response.json({ error: 'Valid numeric paymentId is required.' }, { status: 400 });
  }

  const paymentResult = await db.query(
    'SELECT id, provider_id, status, reference, amount_inr, currency, last_event_id FROM payments WHERE id = $1',
    [paymentId]
  );
  const payment = paymentResult.rows[0];
  if (!payment) {
    return Response.json({ error: `Payment #${paymentId} not found.` }, { status: 404 });
  }

  let eventId = providedEventId;
  let eventType = 'payment.succeeded';
  let statusText = 'success';

  if (mode === 'failed') {
    eventType = 'payment.failed';
    statusText = 'failed';
    if (!eventId) eventId = `evt_fail_${crypto.randomUUID().slice(0, 12)}`;
  } else if (mode === 'duplicate') {
    eventId = providedEventId || payment.last_event_id || `evt_dup_${payment.id}`;
    eventType = payment.status === 'failed' ? 'payment.failed' : 'payment.succeeded';
    statusText = payment.status === 'failed' ? 'failed' : 'success';
  } else {
    if (!eventId) eventId = `evt_${mode === 'invalid_signature' ? 'bad' : 'ok'}_${crypto.randomUUID().slice(0, 12)}`;
  }

  const payload = {
    event_id: eventId,
    event_type: eventType,
    payment_id: Number(payment.id),
    provider_id: payment.provider_id,
    reference: payment.reference,
    amount_inr: payment.amount_inr,
    currency: payment.currency,
    status: statusText,
    occurred_at: new Date().toISOString()
  };

  const rawBody = JSON.stringify(payload);
  const signature = mode === 'invalid_signature'
    ? 'deadbeef'.repeat(8)
    : signWebhookPayload(rawBody);

  // Calls the exact same verification and transactional webhook handler as POST /api/webhook/payment-success.
  const outcome = await processPaymentWebhook({
    rawBody,
    signatureHeader: `sha256=${signature}`,
    eventIdHeader: eventId
  });

  return Response.json({
    simulation: mode,
    webhookHttpStatus: outcome.status,
    eventId,
    paymentId: Number(payment.id),
    providerId: payment.provider_id,
    signatureMode: mode === 'invalid_signature' ? 'tampered' : 'valid-hmac-sha256',
    response: outcome.body
  });
}
