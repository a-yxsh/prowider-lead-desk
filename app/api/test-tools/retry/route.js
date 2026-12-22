import { retryAllPendingAllocations, retryAllocation } from '../../../../lib/allocate';
import { requireTestToolsAuth } from '../../../../lib/auth';
import { db } from '../../../../lib/db';
import { dispatchNotifications } from '../../../../lib/notifications';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const authError = await requireTestToolsAuth(request);
  if (authError) return authError;

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON request.' }, { status: 400 });
  }

  const action = String(body?.action || '');

  try {
    if (action === 'retry-allocation') {
      const id = Number(body?.enquiryId);
      if (!Number.isInteger(id) || id <= 0) {
        return Response.json({ error: 'Valid enquiryId is required.' }, { status: 400 });
      }
      const result = await retryAllocation(id);
      let notifications = null;
      if (result.status === 'assigned' && !result.skipped) {
        notifications = await dispatchNotifications({ enquiryId: result.id });
      }
      return Response.json({ action, result, notifications });
    }

    if (action === 'retry-all-allocations') {
      const results = await retryAllPendingAllocations();
      const assignedIds = results.filter(r => r.status === 'assigned' && !r.skipped).map(r => r.id);
      let notificationsSent = 0;
      for (const id of assignedIds) {
        const res = await dispatchNotifications({ enquiryId: id });
        notificationsSent += res.sent;
      }
      return Response.json({
        action,
        retried: results.length,
        assigned: assignedIds.length,
        stillPending: results.filter(r => r.status === 'pending').length,
        notificationsSent,
        results
      });
    }

    if (action === 'retry-notifications') {
      const enquiryId = body?.enquiryId ? Number(body.enquiryId) : null;
      const result = await dispatchNotifications({
        enquiryId: enquiryId && Number.isInteger(enquiryId) ? enquiryId : null,
        simulateFail: false
      });
      return Response.json({ action, ...result });
    }

    if (action === 'simulate-notification-failure') {
      // Mark the latest 3 sent/pending notifications as failed so retry recovery can be tested anytime.
      const updated = await db.query(
        `WITH latest AS (
           SELECT enquiry_id, provider_id
           FROM notifications
           ORDER BY enquiry_id DESC, provider_id ASC
           LIMIT 3
         )
         UPDATE notifications n
         SET status = 'failed',
             attempts = n.attempts + 1,
             last_error = 'Simulated email delivery failure (SMTP unreachable)',
             updated_at = clock_timestamp()
         FROM latest
         WHERE n.enquiry_id = latest.enquiry_id AND n.provider_id = latest.provider_id
         RETURNING n.enquiry_id, n.provider_id, n.status, n.attempts`
      );
      return Response.json({
        action,
        failed: updated.rowCount,
        items: updated.rows
      });
    }

    return Response.json({ error: 'Unknown retry action.' }, { status: 400 });
  } catch (error) {
    console.error(error);
    return Response.json({ error: 'Retry operation failed.' }, { status: 500 });
  }
}
