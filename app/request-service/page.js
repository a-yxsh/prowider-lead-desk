'use client';
import { useState } from 'react';

function notifyDashboardUpdate() {
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel('prowider-leads');
    channel.postMessage({ type: 'lead-updated', at: Date.now() });
    channel.close();
  }
}

export default function RequestService() {
  const [statusMessage, setStatusMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    setBusy(true);
    setStatusMessage(null);

    try {
      const response = await fetch('/api/enquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      const result = await response.json();
      if (!response.ok) {
        setStatusMessage({ kind: 'err', text: result.error || 'Could not submit enquiry.' });
      } else {
        notifyDashboardUpdate();
        if (result.status === 'assigned') {
          const providerList = (result.assignedProviders || []).map(id => `Provider ${id}`).join(', ');
          const notifNote = result.notifications?.failed > 0
            ? ` ${result.notifications.failed} email notification(s) failed and can be retried.`
            : '';
          setStatusMessage({
            kind: 'ok',
            text: `Enquiry #${result.id} submitted and routed to ${providerList}.${notifNote}`
          });
        } else {
          setStatusMessage({
            kind: 'warn',
            text: `Enquiry #${result.id} saved as pending allocation. ${result.reason || ''}`
          });
        }
        form.reset();
      }
    } catch {
      setStatusMessage({ kind: 'err', text: 'Network error. Please try again.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="form">
      <div className="form-head">
        <h1>Request a service</h1>
        <p className="muted">Submit your requirement and we&apos;ll send it to three matching providers.</p>
      </div>
      <form onSubmit={submit}>
        <label>
          Customer name
          <input name="name" required maxLength={100} placeholder="Rohan Kulkarni" />
        </label>
        <div className="field-row">
          <label>
            Mobile number
            <input
              name="mobile"
              type="tel"
              pattern="[0-9]{10}"
              title="Enter a 10-digit mobile number"
              required
              placeholder="9876543210"
            />
          </label>
          <label>
            City
            <input name="city" required maxLength={100} placeholder="Pune" />
          </label>
        </div>
        <label>
          Service type
          <select name="service" required defaultValue="">
            <option value="" disabled>Select a service</option>
            <option value="1">Service 1</option>
            <option value="2">Service 2</option>
            <option value="3">Service 3</option>
          </select>
        </label>
        <label>
          Requirement details
          <textarea
            name="description"
            required
            maxLength={2000}
            rows={4}
            placeholder="Briefly describe what you need..."
          />
        </label>
        <button className="primary full" disabled={busy}>
          {busy ? 'Submitting…' : 'Submit enquiry'}
        </button>
        {statusMessage && (
          <div role="status" className={`notice notice-${statusMessage.kind}`}>
            {statusMessage.text}
          </div>
        )}
      </form>
    </section>
  );
}
