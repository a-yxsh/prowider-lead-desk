import {
  TEST_COOKIE_NAME,
  createSessionCookieValue,
  isTestToolsAuthorized,
  verifyAdminToken
} from '../../../../lib/auth';
import { getWebhookSecret } from '../../../../lib/webhook';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const check = await isTestToolsAuthorized(request);
  return Response.json({
    authorized: check.authorized,
    configured: check.configured,
    webhookConfigured: Boolean(getWebhookSecret())
  });
}

export async function POST(request) {
  const check = await isTestToolsAuthorized(request);
  if (!check.configured) {
    return Response.json(
      { error: 'ADMIN_TEST_TOKEN is not configured on the server.' },
      { status: 503 }
    );
  }

  let body = null;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid request.' }, { status: 400 });
  }

  if (!verifyAdminToken(body?.token)) {
    return Response.json({ error: 'Invalid testing token.' }, { status: 401 });
  }

  const response = Response.json({
    authorized: true,
    webhookConfigured: Boolean(getWebhookSecret())
  });

  const cookieValue = createSessionCookieValue();
  const proto = request.headers.get('x-forwarded-proto') || (request.url.startsWith('https://') ? 'https' : 'http');
  const isSecure = proto === 'https';
  const parts = [
    `${TEST_COOKIE_NAME}=${cookieValue}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${12 * 60 * 60}`
  ];
  if (isSecure) parts.push('Secure');
  response.headers.set('Set-Cookie', parts.join('; '));
  return response;
}

export async function DELETE() {
  const response = Response.json({ authorized: false });
  response.headers.set(
    'Set-Cookie',
    `${TEST_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`
  );
  return response;
}
