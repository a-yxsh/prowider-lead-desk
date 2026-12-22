import { db } from './db.js';

/**
 * Dispatches queued or failed provider email notifications (simulated).
 * Uses FOR UPDATE SKIP LOCKED so concurrent retries never duplicate delivery.
 * Never mutates enquiries or assignments; delivery failures are recorded for retry.
 */
export async function dispatchNotifications({ enquiryId = null, simulateFail = false } = {}) {
  const shouldFail = simulateFail || process.env.SIMULATE_EMAIL_FAILURE === 'true';
  const client = await db.connect();
  const summary = { processed: 0, sent: 0, failed: 0, items: [] };

  try {
    await client.query('BEGIN');
    const params = [];
    let filter = "WHERE n.status IN ('pending', 'failed')";
    if (enquiryId !== null) {
      params.push(enquiryId);
      filter += ` AND n.enquiry_id = $${params.length}`;
    }

    const { rows } = await client.query(
      `SELECT n.enquiry_id, n.provider_id, n.attempts, p.name AS provider_name, e.name AS customer_name, e.service_id
       FROM notifications n
       JOIN providers p ON p.id = n.provider_id
       JOIN enquiries e ON e.id = n.enquiry_id
       ${filter}
       ORDER BY n.enquiry_id, n.provider_id
       FOR UPDATE OF n SKIP LOCKED`,
      params
    );

    for (const row of rows) {
      summary.processed += 1;
      if (shouldFail) {
        const errorMessage = 'Simulated email delivery failure (SMTP unreachable)';
        await client.query(
          `UPDATE notifications
           SET status = 'failed', attempts = attempts + 1, last_error = $3, updated_at = clock_timestamp()
           WHERE enquiry_id = $1 AND provider_id = $2`,
          [row.enquiry_id, row.provider_id, errorMessage]
        );
        summary.failed += 1;
        summary.items.push({
          enquiry_id: row.enquiry_id,
          provider_id: row.provider_id,
          status: 'failed',
          error: errorMessage
        });
      } else {
        console.log(
          `[email-sim] Lead #${row.enquiry_id} (Service ${row.service_id}, ${row.customer_name}) -> ${row.provider_name}`
        );
        await client.query(
          `UPDATE notifications
           SET status = 'sent', attempts = attempts + 1, last_error = NULL,
               updated_at = clock_timestamp(), sent_at = clock_timestamp()
           WHERE enquiry_id = $1 AND provider_id = $2`,
          [row.enquiry_id, row.provider_id]
        );
        summary.sent += 1;
        summary.items.push({
          enquiry_id: row.enquiry_id,
          provider_id: row.provider_id,
          status: 'sent'
        });
      }
    }

    await client.query('COMMIT');
    return summary;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
