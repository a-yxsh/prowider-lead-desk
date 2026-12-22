const { readFileSync } = require('node:fs');
const { Pool } = require('pg');
if (require('node:fs').existsSync('.env.local')) process.loadEnvFile('.env.local');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
pool.query(readFileSync('db/schema.sql', 'utf8'))
  .then(() => console.log('Database is ready.'))
  .catch(err => { console.error(err.message); process.exitCode = 1; })
  .finally(() => pool.end());
