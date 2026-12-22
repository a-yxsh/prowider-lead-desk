import { db } from './db.js';

const ALLOCATION_RULES = {
  1: { required: [1], options: [2, 3, 4] },
  2: { required: [5], options: [6, 7, 8] },
  3: { required: [1, 4], options: [2, 3, 5, 6, 7, 8] }
};

const RETRYABLE_PG_CODES = new Set(['40P01', '40001', '55P03']);

async function withDeadlockRetry(fn, maxAttempts = 4) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      if (RETRYABLE_PG_CODES.has(error?.code) && attempt < maxAttempts) {
        await new Promise(resolve => setTimeout(resolve, 25 * attempt + Math.floor(Math.random() * 40)));
        continue;
      }
      throw error;
    }
  }
}

// Acquire locks in a fixed order (providers -> services -> enquiry) using FOR NO KEY UPDATE
// BEFORE inserting into enquiries so Postgres FK checks (FOR KEY SHARE) never deadlock.
export async function submitEnquiry(data) {
  return withDeadlockRetry(async () => {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const providers = await client.query('SELECT * FROM providers ORDER BY id FOR NO KEY UPDATE');
      const state = await client.query('SELECT cursor FROM services WHERE id = $1 FOR NO KEY UPDATE', [data.service]);
      const inserted = await client.query(
        `INSERT INTO enquiries(name, mobile, city, service_id, description)
         VALUES($1, $2, $3, $4, $5)
         RETURNING id`,
        [data.name, data.mobile, data.city, data.service, data.description]
      );
      const id = inserted.rows[0].id;
      const allocation = await allocateWithLocks(client, id, data.service, providers.rows, state.rows[0]?.cursor ?? 0);
      await client.query('COMMIT');
      return { id, ...allocation };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  });
}

async function allocateWithLocks(client, id, service, providerRows, initialCursor) {
  const rule = ALLOCATION_RULES[service];
  if (!rule) {
    const reason = 'Invalid service allocation rule.';
    await client.query('UPDATE enquiries SET reason = $2 WHERE id = $1', [id, reason]);
    return { status: 'pending', reason, assignedProviders: [] };
  }

  const membership = await client.query('SELECT provider_id FROM provider_services WHERE service_id = $1', [service]);
  const offersService = new Set(membership.rows.map(row => row.provider_id));

  // Count only leads in the current UTC month received strictly after any subscription quota reset.
  const counts = await client.query(
    `SELECT a.provider_id, count(*)::int AS total
     FROM assignments a
     JOIN providers p ON p.id = a.provider_id
     WHERE a.received_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
       AND (p.quota_reset_at IS NULL OR a.received_at > p.quota_reset_at)
     GROUP BY a.provider_id`
  );
  const used = new Map(counts.rows.map(row => [row.provider_id, row.total]));
  const providerById = new Map(providerRows.map(row => [row.id, row]));

  const unavailableReason = n => {
    const p = providerById.get(n);
    if (!p) return `Provider ${n} does not exist.`;
    if (!offersService.has(n)) return `Provider ${n} does not offer Service ${service}.`;
    if (!p.active) return `Required provider ${p.name} is inactive.`;
    if ((used.get(n) || 0) >= p.monthly_quota) {
      return `Required provider ${p.name} has exhausted their monthly quota (${p.monthly_quota}/${p.monthly_quota}).`;
    }
    return null;
  };

  const chosen = [...rule.required];
  let reason = chosen.map(unavailableReason).find(Boolean) || null;

  if (!reason) {
    for (let i = 0; i < rule.options.length && chosen.length < 3; i++) {
      const providerId = rule.options[(initialCursor + i) % rule.options.length];
      if (!chosen.includes(providerId) && !unavailableReason(providerId)) {
        chosen.push(providerId);
      }
    }
    if (chosen.length < 3) {
      reason = `Only ${chosen.length} of 3 required providers are eligible and within monthly quota.`;
    }
  }

  if (reason) {
    await client.query("UPDATE enquiries SET status = 'pending', reason = $2 WHERE id = $1", [id, reason]);
    return { status: 'pending', reason, assignedProviders: [] };
  }

  for (const providerId of chosen) {
    await client.query(
      'INSERT INTO assignments(enquiry_id, provider_id, received_at) VALUES($1, $2, clock_timestamp())',
      [id, providerId]
    );
    await client.query(
      'INSERT INTO notifications(enquiry_id, provider_id) VALUES($1, $2) ON CONFLICT DO NOTHING',
      [id, providerId]
    );
  }

  const nextCursor = (rule.options.indexOf(chosen[chosen.length - 1]) + 1) % rule.options.length;
  await client.query('UPDATE services SET cursor = $2 WHERE id = $1', [service, nextCursor]);
  await client.query("UPDATE enquiries SET status = 'assigned', reason = NULL WHERE id = $1", [id]);

  return { status: 'assigned', reason: null, assignedProviders: chosen };
}

export async function retryAllocation(id) {
  return withDeadlockRetry(async () => {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      // Read service_id unlocked first so lock order stays providers -> services -> enquiry.
      const lookup = await client.query('SELECT service_id FROM enquiries WHERE id = $1', [id]);
      if (!lookup.rows[0]) {
        await client.query('COMMIT');
        return { id, status: 'not_found', reason: 'Enquiry not found.', assignedProviders: [] };
      }

      const providers = await client.query('SELECT * FROM providers ORDER BY id FOR NO KEY UPDATE');
      const state = await client.query('SELECT cursor FROM services WHERE id = $1 FOR NO KEY UPDATE', [lookup.rows[0].service_id]);
      const locked = await client.query('SELECT service_id, status FROM enquiries WHERE id = $1 FOR NO KEY UPDATE', [id]);
      const row = locked.rows[0];
      if (!row) {
        await client.query('COMMIT');
        return { id, status: 'not_found', reason: 'Enquiry not found.', assignedProviders: [] };
      }
      if (row.status !== 'pending') {
        await client.query('COMMIT');
        return { id, status: row.status, reason: null, assignedProviders: [], skipped: true };
      }

      const allocation = await allocateWithLocks(client, id, row.service_id, providers.rows, state.rows[0]?.cursor ?? 0);
      await client.query('COMMIT');
      return { id, ...allocation };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  });
}

export async function retryAllPendingAllocations() {
  const { rows } = await db.query("SELECT id FROM enquiries WHERE status = 'pending' ORDER BY id");
  const results = [];
  for (const row of rows) results.push(await retryAllocation(row.id));
  return results;
}
