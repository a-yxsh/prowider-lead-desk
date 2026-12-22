import crypto from 'node:crypto';
import { cookies } from 'next/headers';

export const TEST_COOKIE_NAME = 'prowider_test_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

function getAdminTestToken() {
  return process.env.ADMIN_TEST_TOKEN || '';
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyAdminToken(candidate) {
  const configured = getAdminTestToken();
  if (!configured || !candidate) return false;
  return safeEqual(String(candidate).trim(), configured);
}

export function createSessionCookieValue() {
  const secret = getAdminTestToken();
  if (!secret) throw new Error('ADMIN_TEST_TOKEN is not configured.');
  const expires = Date.now() + SESSION_TTL_MS;
  const payload = String(expires);
  const sig = crypto.createHmac('sha256', secret).update(`test-tools:${payload}`).digest('hex');
  return `${payload}.${sig}`;
}

function verifySessionCookieValue(cookieValue) {
  const secret = getAdminTestToken();
  if (!secret || !cookieValue || typeof cookieValue !== 'string') return false;
  const dot = cookieValue.indexOf('.');
  if (dot <= 0) return false;
  const payload = cookieValue.slice(0, dot);
  const sig = cookieValue.slice(dot + 1);
  const expires = Number(payload);
  if (!Number.isFinite(expires) || expires < Date.now()) return false;
  const expected = crypto.createHmac('sha256', secret).update(`test-tools:${payload}`).digest('hex');
  return safeEqual(sig, expected);
}

export async function isTestToolsAuthorized(request) {
  const configured = getAdminTestToken();
  if (!configured) {
    return { authorized: false, configured: false };
  }

  const headerToken = request?.headers?.get('x-test-token')
    || (request?.headers?.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (headerToken && verifyAdminToken(headerToken)) {
    return { authorized: true, configured: true };
  }

  const cookieStore = await cookies();
  const session = cookieStore.get(TEST_COOKIE_NAME)?.value;
  if (verifySessionCookieValue(session)) {
    return { authorized: true, configured: true };
  }

  return { authorized: false, configured: true };
}

export async function requireTestToolsAuth(request) {
  const check = await isTestToolsAuthorized(request);
  if (!check.configured) {
    return Response.json(
      { error: 'Testing tools are disabled because ADMIN_TEST_TOKEN is not configured on the server.' },
      { status: 503 }
    );
  }
  if (!check.authorized) {
    return Response.json({ error: 'Unauthorized. Unlock testing tools first.' }, { status: 401 });
  }
  return null;
}
