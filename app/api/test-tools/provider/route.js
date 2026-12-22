import { requireTestToolsAuth } from '../../../../lib/auth';
import { db } from '../../../../lib/db';

export const dynamic = 'force-dynamic';

export async function PATCH(request) {
  const authError = await requireTestToolsAuth(request);
  if (authError) return authError;

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON request.' }, { status: 400 });
  }

  const providerId = Number(body?.providerId);
  const active = body?.active;
  if (!Number.isInteger(providerId) || providerId < 1 || providerId > 8 || typeof active !== 'boolean') {
    return Response.json({ error: 'Provide providerId (1–8) and boolean active.' }, { status: 400 });
  }

  try {
    const result = await db.query(
      'UPDATE providers SET active = $2 WHERE id = $1 RETURNING id, name, active',
      [providerId, active]
    );
    if (result.rowCount === 0) {
      return Response.json({ error: 'Provider not found.' }, { status: 404 });
    }
    return Response.json({ provider: result.rows[0] });
  } catch (error) {
    console.error(error);
    return Response.json({ error: 'Could not update provider.' }, { status: 500 });
  }
}
