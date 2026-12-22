import { existsSync } from 'node:fs';
if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const { db } = await import('../lib/db.js');
const { retryAllocation } = await import('../lib/allocate.js');
try {
  const { rows } = await db.query("SELECT id FROM enquiries WHERE status='pending' ORDER BY id");
  for (const row of rows) await retryAllocation(row.id);
  console.log('Retried', rows.length, 'pending enquiries.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally { await db.end(); }
