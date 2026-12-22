import pg from 'pg';
const globalDb = globalThis;
export const db = globalDb.leadPool || new pg.Pool({ connectionString: process.env.DATABASE_URL || process.env.NETLIFY_DB_URL });
if (process.env.NODE_ENV !== 'production') globalDb.leadPool = db;
