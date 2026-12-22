const { Pool } = require('pg');
if (require('node:fs').existsSync('.env.local')) process.loadEnvFile('.env.local');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`
      SELECT enquiry_id, provider_id FROM notifications
      WHERE status IN ('pending','failed') ORDER BY enquiry_id, provider_id
      FOR UPDATE SKIP LOCKED`);
    for (const row of rows) {
      const failed = process.argv.includes('--fail');
      if (!failed) console.log('Simulated email:', row.enquiry_id, 'to provider', row.provider_id);
      await client.query(`UPDATE notifications SET status=$3, attempts=attempts+1, last_error=$4
        WHERE enquiry_id=$1 AND provider_id=$2`,
        [row.enquiry_id, row.provider_id, failed ? 'failed' : 'sent', failed ? 'Simulated delivery failure' : null]);
    }
    await client.query('COMMIT');
    console.log('Processed', rows.length, 'notifications.');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}
run().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
