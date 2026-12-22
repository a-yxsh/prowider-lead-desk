import pg from 'pg';

const globalDb = globalThis;

function createPool() {
  const connectionString = process.env.DATABASE_URL || process.env.NETLIFY_DB_URL;
  return new pg.Pool({
    connectionString,
    connectionTimeoutMillis: 15000
  });
}

export const db = globalDb.leadPool || createPool();
if (process.env.NODE_ENV !== 'production') globalDb.leadPool = db;

export async function getProvidersWithQuotas() {
  const { rows } = await db.query(
    `SELECT p.id, p.name, p.active, p.monthly_quota, p.subscription_status,
       p.subscription_activated_at, p.quota_reset_at,
       ARRAY(
         SELECT s.name FROM services s
         JOIN provider_services ps ON ps.service_id = s.id
         WHERE ps.provider_id = p.id
         ORDER BY s.id
       ) AS services,
       (SELECT count(*)::int FROM assignments a WHERE a.provider_id = p.id) AS total,
       (SELECT count(*)::int FROM assignments a
        WHERE a.provider_id = p.id
          AND a.received_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
          AND (p.quota_reset_at IS NULL OR a.received_at > p.quota_reset_at)
       ) AS used
     FROM providers p
     ORDER BY p.id`
  );
  return rows;
}
