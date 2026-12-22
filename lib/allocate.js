import { db } from './db.js';
const rules = {
  1: { required: [1], options: [2, 3, 4] },
  2: { required: [5], options: [6, 7, 8] },
  3: { required: [1, 4], options: [2, 3, 5, 6, 7, 8] }
};

// All allocations take the same provider locks in the same order.
export async function submitEnquiry(data) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      'INSERT INTO enquiries(name,mobile,city,service_id,description) VALUES($1,$2,$3,$4,$5) RETURNING id',
      [data.name, data.mobile, data.city, data.service, data.description]
    );
    const id = inserted.rows[0].id;
    await allocate(client, id, data.service);
    await client.query('COMMIT');
    return id;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function allocate(client, id, service) {
  const rule = rules[service];
  const providers = await client.query('SELECT * FROM providers ORDER BY id FOR UPDATE');
  const counts = await client.query(
    "SELECT provider_id, count(*)::int AS total FROM assignments WHERE received_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' GROUP BY provider_id"
  );
  const used = new Map(counts.rows.map(row => [row.provider_id, row.total]));
  const available = n => {
    const p = providers.rows.find(row => row.id === n);
    return p && p.active && (used.get(n) || 0) < p.monthly_quota;
  };
  const state = await client.query('SELECT cursor FROM services WHERE id=$1 FOR UPDATE', [service]);
  let cursor = state.rows[0].cursor;
  const chosen = [...rule.required];
  let reason = null;
  if (!chosen.every(available)) reason = 'A required provider is inactive or out of quota.';
  if (!reason) {
    for (let i = 0; i < rule.options.length && chosen.length < 3; i++) {
      const index = (cursor + i) % rule.options.length;
      const provider = rule.options[index];
      if (available(provider)) chosen.push(provider);
    }
    if (chosen.length < 3) reason = 'Not enough eligible providers have quota.';
  }
  if (reason) {
    await client.query('UPDATE enquiries SET reason=$2 WHERE id=$1', [id, reason]);
    return;
  }
  for (const provider of chosen) {
    await client.query('INSERT INTO assignments(enquiry_id,provider_id) VALUES($1,$2)', [id, provider]);
    await client.query('INSERT INTO notifications(enquiry_id,provider_id) VALUES($1,$2)', [id, provider]);
  }
  const last = rule.options.indexOf(chosen[chosen.length - 1]);
  cursor = (last + 1) % rule.options.length;
  await client.query('UPDATE services SET cursor=$2 WHERE id=$1', [service, cursor]);
  await client.query("UPDATE enquiries SET status='assigned', reason=NULL WHERE id=$1", [id]);
}

export async function retryAllocation(id) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query('SELECT service_id,status FROM enquiries WHERE id=$1 FOR UPDATE', [id]);
    if (result.rows[0]?.status === 'pending') {
      await allocate(client, id, result.rows[0].service_id);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}
