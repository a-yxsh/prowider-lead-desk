import { db } from '../../../lib/db';

export async function POST(request) {
  try {
    const body = await request.json();
    const provider = Number(body.provider ?? body.providerId);
    if (!Number.isInteger(provider) || provider < 1 || provider > 8) {
      return Response.json({ error: 'Choose a valid provider (1–8).' }, { status: 400 });
    }

    const exists = await db.query('SELECT id, name FROM providers WHERE id = $1', [provider]);
    if (exists.rowCount === 0) {
      return Response.json({ error: 'Provider not found.' }, { status: 404 });
    }

    // Always creates a pending payment. Subscriptions activate ONLY via the signed webhook.
    const result = await db.query(
      `INSERT INTO payments(provider_id, status)
       VALUES($1, 'pending')
       RETURNING id, provider_id, reference, amount_inr, currency, status, created_at`,
      [provider]
    );
    const payment = result.rows[0];

    return Response.json(
      {
        ...payment,
        payment_id: payment.id,
        provider_name: exists.rows[0].name,
        message: 'Pending payment created. Subscription activates only after verified payment webhook.'
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof SyntaxError) {
      return Response.json({ error: 'Invalid JSON request.' }, { status: 400 });
    }
    console.error(error);
    return Response.json({ error: 'Could not create payment.' }, { status: 500 });
  }
}
