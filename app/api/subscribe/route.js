import { db } from '../../../lib/db';
export async function POST(request) {
  try {
    const body = await request.json();
    const provider = Number(body.provider);
    if (!Number.isInteger(provider) || provider < 1 || provider > 8) {
      return Response.json({ error: 'Choose a valid provider.' }, { status: 400 });
    }
    const result = await db.query('INSERT INTO payments(provider_id) VALUES($1) RETURNING id,status', [provider]);
    return Response.json(result.rows[0], { status: 201 });
  } catch {
    return Response.json({ error: 'Could not create payment.' }, { status: 500 });
  }
}
