import { processPaymentWebhook } from '../../../../lib/webhook';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const rawBody = await request.text();
  const signatureHeader = request.headers.get('x-webhook-signature') || '';
  const eventIdHeader = request.headers.get('x-webhook-event-id') || '';

  const result = await processPaymentWebhook({
    rawBody,
    signatureHeader,
    eventIdHeader
  });

  return Response.json(result.body, { status: result.status });
}
