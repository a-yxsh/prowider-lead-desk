import { db, getProvidersWithQuotas } from '../../../lib/db';

export const dynamic = 'force-dynamic';

function escapeLike(value) {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

export async function GET(request) {
  const params = new URL(request.url).searchParams;
  const search = (params.get('search') || '').trim().slice(0, 100);
  const service = Number(params.get('service') || 0);
  const validService = [1, 2, 3].includes(service) ? service : 0;
  const page = Math.max(1, Math.min(100000, Math.floor(Number(params.get('page')) || 1)));
  const pageSize = 20;
  const likePattern = search ? `%${escapeLike(search)}%` : '';

  try {
    const [providers, pageIdsResult, totalMatchingResult, pending, failedNotifications] = await Promise.all([
      getProvidersWithQuotas(),
      db.query(
        `SELECT e.id
         FROM enquiries e
         WHERE e.status = 'assigned'
           AND ($1 = '' OR e.name ILIKE $1 ESCAPE '\\' OR e.mobile ILIKE $1 ESCAPE '\\' OR e.city ILIKE $1 ESCAPE '\\')
           AND ($2 = 0 OR e.service_id = $2)
         ORDER BY e.created_at DESC, e.id DESC
         LIMIT $3 OFFSET $4`,
        [likePattern, validService, pageSize + 1, (page - 1) * pageSize]
      ),
      db.query(
        `SELECT count(*)::int AS total
         FROM enquiries e
         WHERE e.status = 'assigned'
           AND ($1 = '' OR e.name ILIKE $1 ESCAPE '\\' OR e.mobile ILIKE $1 ESCAPE '\\' OR e.city ILIKE $1 ESCAPE '\\')
           AND ($2 = 0 OR e.service_id = $2)`,
        [likePattern, validService]
      ),
      db.query(
        `SELECT id, name, mobile, city, service_id, reason, created_at
         FROM enquiries
         WHERE status = 'pending'
         ORDER BY id DESC
         LIMIT 20`
      ),
      db.query("SELECT count(*)::int AS total FROM notifications WHERE status = 'failed'")
    ]);

    const hasNext = pageIdsResult.rows.length > pageSize;
    const pageIds = pageIdsResult.rows.slice(0, pageSize).map(row => row.id);
    const leads = pageIds.length === 0 ? [] : (await db.query(
      `SELECT a.provider_id, e.id, e.name, e.mobile, e.description, e.city,
         s.name AS service, a.received_at,
         n.status AS notification_status, n.attempts AS notification_attempts, n.last_error AS notification_error
       FROM assignments a
       JOIN enquiries e ON e.id = a.enquiry_id
       JOIN services s ON s.id = e.service_id
       LEFT JOIN notifications n ON n.enquiry_id = a.enquiry_id AND n.provider_id = a.provider_id
       WHERE a.enquiry_id = ANY($1::bigint[])
       ORDER BY e.created_at DESC, e.id DESC, a.provider_id`,
      [pageIds]
    )).rows;

    return Response.json({
      providers,
      leads,
      pending: pending.rows,
      failedNotificationCount: failedNotifications.rows[0].total,
      totalMatching: totalMatchingResult.rows[0].total,
      page,
      pageSize,
      hasNext,
      updatedAt: new Date().toISOString()
    });
  } catch (error) {
    console.error(error);
    return Response.json({ error: 'Could not load dashboard.' }, { status: 500 });
  }
}
