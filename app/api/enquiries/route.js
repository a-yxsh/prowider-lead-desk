import { submitEnquiry } from '../../../lib/allocate';
import { isTestToolsAuthorized } from '../../../lib/auth';
import { dispatchNotifications } from '../../../lib/notifications';

export async function POST(request) {
  try {
    const body = await request.json();
    const data = {
      name: String(body.name || '').trim(),
      mobile: String(body.mobile || '').trim(),
      city: String(body.city || '').trim(),
      service: Number(body.service),
      description: String(body.description || '').trim()
    };

    if (
      !data.name ||
      !data.city ||
      !data.description ||
      !/^\d{10}$/.test(data.mobile) ||
      ![1, 2, 3].includes(data.service) ||
      data.name.length > 100 ||
      data.city.length > 100 ||
      data.description.length > 2000
    ) {
      return Response.json(
        { error: 'Enter valid details and a 10-digit mobile number.' },
        { status: 400 }
      );
    }

    const result = await submitEnquiry(data);

    // Only allow explicit failure simulation from an authenticated test-tools caller.
    let simulateFail = false;
    if (body.simulateEmailFailure === true) {
      const auth = await isTestToolsAuthorized(request);
      simulateFail = auth.authorized;
    }

    let notifications = { processed: 0, sent: 0, failed: 0 };
    if (result.status === 'assigned') {
      try {
        const dispatch = await dispatchNotifications({ enquiryId: result.id, simulateFail });
        notifications = {
          processed: dispatch.processed,
          sent: dispatch.sent,
          failed: dispatch.failed
        };
      } catch (notifyError) {
        // Notification errors must never lose the committed enquiry or its assignments.
        console.error('Notification dispatch failed after commit:', notifyError);
        notifications = { processed: 0, sent: 0, failed: result.assignedProviders.length };
      }
    }

    return Response.json(
      {
        id: result.id,
        status: result.status,
        reason: result.reason,
        assignedProviders: result.assignedProviders,
        notifications
      },
      { status: 201 }
    );
  } catch (error) {
    if (error.code === '23505') {
      return Response.json(
        { error: 'This mobile number already has an enquiry for this service.' },
        { status: 409 }
      );
    }
    if (error instanceof SyntaxError) {
      return Response.json({ error: 'Invalid request.' }, { status: 400 });
    }
    console.error(error);
    return Response.json({ error: 'Could not save enquiry.' }, { status: 500 });
  }
}
