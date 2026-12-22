import { db } from '../../../lib/db';
export const dynamic = 'force-dynamic';
export async function GET(request) {
  const params = new URL(request.url).searchParams;
  const search = (params.get('search') || '').trim().slice(0, 100);
  const service = Number(params.get('service') || 0);
  const page = Math.max(1, Math.min(100000, Math.floor(Number(params.get('page')) || 1)));
  try {
    const providers = await db.query(`SELECT p.id,p.name,p.monthly_quota,
      ARRAY(SELECT s.name FROM services s JOIN provider_services ps ON ps.service_id=s.id
        WHERE ps.provider_id=p.id ORDER BY s.id) AS services,
      (SELECT count(*)::int FROM assignments a WHERE a.provider_id=p.id) AS total,
      (SELECT count(*)::int FROM assignments a WHERE a.provider_id=p.id AND
       a.received_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS used
      FROM providers p ORDER BY p.id`);
    const leads = await db.query(`WITH page AS (
      SELECT e.id FROM enquiries e
      WHERE e.status='assigned'
        AND ($1='' OR e.name ILIKE '%' || $1 || '%' OR e.mobile ILIKE '%' || $1 || '%' OR e.city ILIKE '%' || $1 || '%')
        AND ($2=0 OR e.service_id=$2)
      ORDER BY e.created_at DESC, e.id DESC LIMIT 20 OFFSET $3
    ) SELECT a.provider_id,e.id,e.name,e.mobile,e.description,e.city,
      s.name AS service,a.received_at FROM page
      JOIN enquiries e ON e.id=page.id JOIN assignments a ON a.enquiry_id=e.id
      JOIN services s ON s.id=e.service_id ORDER BY e.created_at DESC,e.id DESC,a.provider_id`,
      [search, [1,2,3].includes(service) ? service : 0, (page - 1) * 20]);
    const pending = await db.query("SELECT id, service_id, reason, created_at FROM enquiries WHERE status='pending' ORDER BY id DESC LIMIT 20");
    return Response.json({ providers: providers.rows, leads: leads.rows, pending: pending.rows, page, hasNext: new Set(leads.rows.map(row => row.id)).size === 20 });
  } catch (error) {
    console.error(error);
    return Response.json({ error: 'Could not load dashboard.' }, { status: 500 });
  }
}
