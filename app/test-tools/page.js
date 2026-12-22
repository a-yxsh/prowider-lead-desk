'use client';
import { useCallback, useEffect, useState } from 'react';

function notifyDashboard() {
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel('prowider-leads');
    channel.postMessage({ type: 'test-tools-updated', at: Date.now() });
    channel.close();
  }
}

function randomMobile() {
  const suffix = String(Math.floor(Math.random() * 100000000)).padStart(8, '0');
  return `98${suffix}`;
}

function outcomeBadgeClass(outcome) {
  if (outcome === 'subscription_activated') return 'badge-green';
  if (outcome === 'payment_failed' || outcome === 'rejected_invalid_signature') return 'badge-red';
  if (outcome.includes('duplicate') || outcome.includes('already')) return 'badge-amber';
  return 'badge-blue';
}

export default function TestTools() {
  const [auth, setAuth] = useState({ loading: true, authorized: false, configured: true, webhookConfigured: false });
  const [tokenInput, setTokenInput] = useState('');
  const [authError, setAuthError] = useState('');

  const [overview, setOverview] = useState(null);
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);

  const [leadService, setLeadService] = useState('1');
  const [simulateEmailFailure, setSimulateEmailFailure] = useState(false);

  const [selectedProvider, setSelectedProvider] = useState('1');
  const [selectedPaymentId, setSelectedPaymentId] = useState('');
  const [lastEventId, setLastEventId] = useState('');

  const loadOverview = useCallback(async () => {
    const response = await fetch('/api/test-tools/overview', { cache: 'no-store' });
    if (response.status === 401) {
      setAuth(prev => ({ ...prev, authorized: false }));
      return;
    }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load overview.');
    setOverview(data);
    setSelectedPaymentId(prev => {
      if (prev && data.payments.some(p => String(p.id) === String(prev))) return prev;
      return data.payments[0] ? String(data.payments[0].id) : '';
    });
  }, []);

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const res = await fetch('/api/test-tools/auth', { cache: 'no-store' });
        const status = await res.json();
        if (!active) return;
        setAuth({ loading: false, ...status });
        if (status.authorized) {
          await loadOverview();
        }
      } catch {
        if (active) setAuth({ loading: false, authorized: false, configured: false, webhookConfigured: false });
      }
    }
    init();
    return () => { active = false; };
  }, [loadOverview]);

  async function unlock(event) {
    event.preventDefault();
    setAuthError('');
    setBusy('auth');
    try {
      const res = await fetch('/api/test-tools/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: tokenInput })
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Invalid token.');
        return;
      }
      setTokenInput('');
      setAuth({ loading: false, authorized: true, configured: true, webhookConfigured: data.webhookConfigured });
      await loadOverview();
    } catch {
      setAuthError('Could not verify token.');
    } finally {
      setBusy('');
    }
  }

  async function signOut() {
    await fetch('/api/test-tools/auth', { method: 'DELETE' });
    setAuth(prev => ({ ...prev, authorized: false }));
    setOverview(null);
    setResult(null);
  }

  async function generateLeads(count, duplicateBurst = false) {
    setBusy(duplicateBurst ? 'dup-burst' : `leads-${count}`);
    setResult(null);
    const started = performance.now();
    const sharedMobile = randomMobile();
    const sharedService = leadService === 'random' ? 1 : Number(leadService);

    try {
      const requests = Array.from({ length: count }, (_, idx) => {
        const service = duplicateBurst
          ? sharedService
          : leadService === 'random'
            ? ((idx % 3) + 1)
            : Number(leadService);
        const mobile = duplicateBurst ? sharedMobile : randomMobile();
        return fetch('/api/enquiries', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: `Sample Lead ${idx + 1}`,
            mobile,
            city: ['Bengaluru', 'Mumbai', 'Pune', 'Hyderabad', 'Delhi'][idx % 5],
            service,
            description: `Test enquiry #${idx + 1} for Service ${service}.`,
            simulateEmailFailure
          })
        }).then(async res => ({
          index: idx + 1,
          mobile,
          service,
          httpStatus: res.status,
          body: await res.json()
        }));
      });

      const outcomes = await Promise.all(requests);
      const elapsedMs = Math.round(performance.now() - started);
      const created = outcomes.filter(o => o.httpStatus === 201);
      const assigned = created.filter(o => o.body.status === 'assigned').length;
      const pending = created.filter(o => o.body.status === 'pending').length;
      const duplicates = outcomes.filter(o => o.httpStatus === 409).length;
      const errors = outcomes.filter(o => o.httpStatus >= 400 && o.httpStatus !== 409).length;

      setResult({
        kind: errors > 0 ? 'err' : pending > 0 ? 'warn' : 'ok',
        title: duplicateBurst
          ? `Duplicate check (${count}× ${sharedMobile}, Service ${sharedService})`
          : `Sent ${count} ${count === 1 ? 'lead' : 'concurrent leads'} in ${elapsedMs} ms`,
        summary: `Created: ${created.length} (assigned ${assigned}, pending ${pending}) · Duplicates rejected: ${duplicates} · Errors: ${errors}`,
        payload: outcomes
      });

      notifyDashboard();
      await loadOverview();
    } catch (error) {
      setResult({ kind: 'err', title: 'Request failed', summary: error.message, payload: null });
    } finally {
      setBusy('');
    }
  }

  async function createPendingPayment() {
    setBusy('subscribe');
    setResult(null);
    try {
      const res = await fetch('/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: Number(selectedProvider) })
      });
      const data = await res.json();
      if (!res.ok) {
        setResult({ kind: 'err', title: 'Could not create payment', summary: data.error, payload: data });
      } else {
        setSelectedPaymentId(String(data.id));
        setLastEventId('');
        setResult({
          kind: 'ok',
          title: `Created pending payment #${data.id} (Provider ${data.provider_id})`,
          summary: 'Subscription stays inactive until a valid signed webhook confirms payment.',
          payload: data
        });
      }
      await loadOverview();
    } finally {
      setBusy('');
    }
  }

  async function simulateWebhook(mode) {
    if (!selectedPaymentId) {
      setResult({ kind: 'warn', title: 'Select a payment first', summary: 'Create a pending payment above.' });
      return;
    }
    setBusy(`wh-${mode}`);
    setResult(null);
    try {
      const res = await fetch('/api/test-tools/simulate-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          paymentId: Number(selectedPaymentId),
          eventId: mode === 'duplicate' ? lastEventId : undefined
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setResult({ kind: 'err', title: 'Webhook call failed', summary: data.error || 'Failed', payload: data });
      } else {
        if (data.eventId && mode !== 'invalid_signature') {
          setLastEventId(data.eventId);
        }
        const kind = data.webhookHttpStatus === 200
          ? (mode === 'failed' ? 'warn' : 'ok')
          : 'warn';
        setResult({
          kind,
          title: `Webhook (${mode}) → HTTP ${data.webhookHttpStatus}`,
          summary: data.response?.message || data.response?.error || data.response?.outcome || 'Done.',
          payload: data
        });
      }
      notifyDashboard();
      await loadOverview();
    } finally {
      setBusy('');
    }
  }

  async function runRetryAction(action, extra = {}) {
    setBusy(action);
    setResult(null);
    try {
      const res = await fetch('/api/test-tools/retry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...extra })
      });
      const data = await res.json();
      setResult({
        kind: res.ok ? 'ok' : 'err',
        title: `${action} → HTTP ${res.status}`,
        summary: res.ok ? 'Done.' : (data.error || 'Failed.'),
        payload: data
      });
      notifyDashboard();
      await loadOverview();
    } finally {
      setBusy('');
    }
  }

  async function toggleProviderActive(provider) {
    setBusy(`toggle-${provider.id}`);
    setResult(null);
    try {
      const res = await fetch('/api/test-tools/provider', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId: provider.id, active: !provider.active })
      });
      const data = await res.json();
      setResult({
        kind: res.ok ? 'ok' : 'err',
        title: `${provider.name} set to ${!provider.active ? 'active' : 'inactive'}`,
        summary: 'Inactive providers are skipped; if required, new enquiries stay pending with a reason.',
        payload: data
      });
      notifyDashboard();
      await loadOverview();
    } finally {
      setBusy('');
    }
  }

  if (auth.loading) {
    return <section><p className="muted">Checking access…</p></section>;
  }

  if (!auth.configured) {
    return (
      <section className="form">
        <h1>Test Tools Unavailable</h1>
        <div className="notice notice-warn">
          Configure <code>ADMIN_TEST_TOKEN</code> and <code>WEBHOOK_SECRET</code> in your environment variables to enable this page.
        </div>
      </section>
    );
  }

  if (!auth.authorized) {
    return (
      <section className="form">
        <div className="form-head">
          <h1>Test Tools</h1>
          <p className="muted">Enter the admin testing token to run concurrency checks, webhook simulations, and retries.</p>
        </div>
        <form onSubmit={unlock}>
          <label>
            Access token
            <input
              type="password"
              value={tokenInput}
              onChange={e => setTokenInput(e.target.value)}
              required
              autoComplete="current-password"
              placeholder="ADMIN_TEST_TOKEN"
            />
          </label>
          <button className="primary full" disabled={busy === 'auth'}>
            {busy === 'auth' ? 'Checking…' : 'Unlock'}
          </button>
          {authError && <div role="alert" className="notice notice-err">{authError}</div>}
        </form>
      </section>
    );
  }

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Test Tools</h1>
          <p className="muted" style={{ marginBottom: 0 }}>
            Protected console · webhook HMAC signing runs server-side.
          </p>
        </div>
        <div className="actions">
          <button className="secondary" onClick={loadOverview} disabled={Boolean(busy)}>Refresh</button>
          <button className="secondary" onClick={signOut}>Lock</button>
        </div>
      </div>

      {!auth.webhookConfigured && (
        <div className="notice notice-warn result-box">
          <code>WEBHOOK_SECRET</code> is not set on the server. Add it before running webhook tests.
        </div>
      )}

      {result && (
        <div className={`notice notice-${result.kind} result-box`}>
          <strong>{result.title}</strong>
          <div>{result.summary}</div>
          {result.payload && (
            <pre className="json-box">{JSON.stringify(result.payload, null, 2)}</pre>
          )}
        </div>
      )}

      <div className="grid-2">
        <div className="panel">
          <h2>Lead &amp; Concurrency Tests</h2>
          <label>
            Target service
            <select value={leadService} onChange={e => setLeadService(e.target.value)}>
              <option value="1">Service 1 (P1 + rotate P2, P3, P4)</option>
              <option value="2">Service 2 (P5 + rotate P6, P7, P8)</option>
              <option value="3">Service 3 (P1, P4 + rotate P2, P3, P5–P8)</option>
              <option value="random">Mixed services (1–3)</option>
            </select>
          </label>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={simulateEmailFailure}
              onChange={e => setSimulateEmailFailure(e.target.checked)}
            />
            Force email failure (verify lead still saves)
          </label>
          <div className="actions">
            <button onClick={() => generateLeads(1)} disabled={Boolean(busy)}>
              {busy === 'leads-1' ? 'Sending…' : 'Generate 1 lead'}
            </button>
            <button onClick={() => generateLeads(10)} disabled={Boolean(busy)}>
              {busy === 'leads-10' ? 'Sending…' : '10 simultaneous'}
            </button>
            <button onClick={() => generateLeads(20)} disabled={Boolean(busy)}>
              {busy === 'leads-20' ? 'Sending…' : '20 simultaneous'}
            </button>
            <button className="secondary" onClick={() => generateLeads(5, true)} disabled={Boolean(busy)}>
              {busy === 'dup-burst' ? 'Sending…' : '5× duplicate check'}
            </button>
          </div>
          {overview && (
            <p className="muted" style={{ marginTop: 14, marginBottom: 0 }}>
              Rotation cursors:{' '}
              {overview.services.map(s => `${s.name} → ${s.cursor}`).join(' · ')}
            </p>
          )}
        </div>

        <div className="panel">
          <h2>Subscription &amp; Webhooks</h2>
          <label>
            Provider
            <select value={selectedProvider} onChange={e => setSelectedProvider(e.target.value)}>
              {(overview?.providers || Array.from({ length: 8 }, (_, i) => ({ id: i + 1, name: `Provider ${i + 1}` }))).map(p => (
                <option key={p.id} value={p.id}>
                  {p.name}{p.used !== undefined ? ` (${Math.max(0, p.monthly_quota - p.used)}/${p.monthly_quota} left · ${p.subscription_status})` : ''}
                </option>
              ))}
            </select>
          </label>
          <div className="actions">
            <button className="primary" onClick={createPendingPayment} disabled={Boolean(busy)}>
              {busy === 'subscribe' ? 'Creating…' : 'Create pending payment'}
            </button>
          </div>

          <hr className="divider" />

          <label>
            Payment record
            <select value={selectedPaymentId} onChange={e => { setSelectedPaymentId(e.target.value); setLastEventId(''); }}>
              {!overview?.payments?.length && <option value="">No payments yet</option>}
              {overview?.payments?.map(p => (
                <option key={p.id} value={p.id}>
                  #{p.id} · {p.provider_name} · ₹{p.amount_inr} · {p.status}
                </option>
              ))}
            </select>
          </label>
          <div className="actions">
            <button className="success" onClick={() => simulateWebhook('success')} disabled={Boolean(busy) || !selectedPaymentId || !auth.webhookConfigured}>
              {busy === 'wh-success' ? 'Sending…' : 'Payment succeeded'}
            </button>
            <button className="danger" onClick={() => simulateWebhook('failed')} disabled={Boolean(busy) || !selectedPaymentId || !auth.webhookConfigured}>
              {busy === 'wh-failed' ? 'Sending…' : 'Payment failed'}
            </button>
            <button className="secondary" onClick={() => simulateWebhook('duplicate')} disabled={Boolean(busy) || !selectedPaymentId || !auth.webhookConfigured}>
              {busy === 'wh-duplicate' ? 'Sending…' : 'Duplicate webhook'}
            </button>
            <button className="secondary" onClick={() => simulateWebhook('invalid_signature')} disabled={Boolean(busy) || !selectedPaymentId || !auth.webhookConfigured}>
              {busy === 'wh-invalid_signature' ? 'Sending…' : 'Invalid signature'}
            </button>
          </div>
          {lastEventId && (
            <p className="muted" style={{ marginTop: 10, marginBottom: 0 }}>
              Last event: <code>{lastEventId}</code>
            </p>
          )}
        </div>
      </div>

      {overview && (
        <>
          <div className="panel">
            <h2>Provider Quotas</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Provider</th>
                    <th>Services</th>
                    <th>Status</th>
                    <th>Subscription</th>
                    <th>Quota</th>
                    <th>Used</th>
                    <th>Left</th>
                    <th>All-time</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {overview.providers.map(p => (
                    <tr key={p.id}>
                      <td><strong>{p.name}</strong></td>
                      <td>{p.services.join(', ')}</td>
                      <td>
                        <span className={`badge ${p.active ? 'badge-green' : 'badge-red'}`}>
                          {p.active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${p.subscription_status === 'active' ? 'badge-blue' : ''}`}>
                          {p.subscription_status}
                        </span>
                      </td>
                      <td>{p.monthly_quota}</td>
                      <td>{p.used}</td>
                      <td><strong>{Math.max(0, p.monthly_quota - p.used)}</strong></td>
                      <td>{p.total}</td>
                      <td>
                        <button
                          className="small secondary"
                          disabled={Boolean(busy)}
                          onClick={() => toggleProviderActive(p)}
                        >
                          {p.active ? 'Deactivate' : 'Activate'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid-2">
            <div className="panel">
              <div className="row-between">
                <h2>Pending Allocations ({overview.pending.length})</h2>
                <button
                  className="small"
                  disabled={Boolean(busy) || overview.pending.length === 0}
                  onClick={() => runRetryAction('retry-all-allocations')}
                >
                  Retry all
                </button>
              </div>
              {overview.pending.length === 0 ? (
                <p className="muted" style={{ marginTop: 8 }}>No pending allocations.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Service</th>
                        <th>Reason</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.pending.map(item => (
                        <tr key={item.id}>
                          <td>#{item.id}</td>
                          <td>Service {item.service_id}</td>
                          <td>{item.reason}</td>
                          <td>
                            <button
                              className="small secondary"
                              disabled={Boolean(busy)}
                              onClick={() => runRetryAction('retry-allocation', { enquiryId: Number(item.id) })}
                            >
                              Retry
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="panel">
              <div className="row-between">
                <h2>Notifications</h2>
                <div className="actions">
                  <button
                    className="small secondary"
                    disabled={Boolean(busy)}
                    onClick={() => runRetryAction('simulate-notification-failure')}
                  >
                    Simulate failure
                  </button>
                  <button
                    className="small"
                    disabled={Boolean(busy) || overview.notifications.length === 0}
                    onClick={() => runRetryAction('retry-notifications')}
                  >
                    Retry failed
                  </button>
                </div>
              </div>
              <div className="stats-row" style={{ marginTop: 10 }}>
                <span className="stat-chip">Sent: <strong>{overview.notificationStats?.sent || 0}</strong></span>
                <span className="stat-chip">Failed: <strong>{overview.notificationStats?.failed || 0}</strong></span>
                <span className="stat-chip">Pending: <strong>{overview.notificationStats?.pending || 0}</strong></span>
              </div>
              {overview.notifications.length === 0 ? (
                <p className="muted" style={{ marginTop: 10 }}>No failed or queued notifications.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Lead</th>
                        <th>Provider</th>
                        <th>Status</th>
                        <th>Tries</th>
                        <th>Error</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.notifications.map(n => (
                        <tr key={`${n.enquiry_id}-${n.provider_id}`}>
                          <td>#{n.enquiry_id}</td>
                          <td>{n.provider_name}</td>
                          <td>
                            <span className={`badge ${n.status === 'failed' ? 'badge-red' : 'badge-amber'}`}>
                              {n.status}
                            </span>
                          </td>
                          <td>{n.attempts}</td>
                          <td>{n.last_error || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="panel">
            <h2>Payment &amp; Webhook Log</h2>
            <h3>Payments ({overview.payments.length})</h3>
            {overview.payments.length === 0 ? (
              <p className="muted">No payments yet.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Reference</th>
                      <th>Provider</th>
                      <th>Amount</th>
                      <th>Status</th>
                      <th>Last Event</th>
                      <th>Paid At</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.payments.map(p => (
                      <tr key={p.id}>
                        <td>#{p.id}</td>
                        <td><code>{p.reference}</code></td>
                        <td>{p.provider_name}</td>
                        <td>{p.currency} {p.amount_inr}</td>
                        <td>
                          <span className={`badge ${p.status === 'paid' ? 'badge-green' : p.status === 'failed' ? 'badge-red' : 'badge-amber'}`}>
                            {p.status}
                          </span>
                        </td>
                        <td>{p.last_event_id ? <code>{p.last_event_id}</code> : '—'}</td>
                        <td>{p.paid_at ? new Date(p.paid_at).toLocaleString() : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <h3>Webhook Events ({overview.events.length})</h3>
            {overview.events.length === 0 ? (
              <p className="muted">No webhook events yet.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Event ID</th>
                      <th>Payment</th>
                      <th>Type</th>
                      <th>Sig</th>
                      <th>Outcome</th>
                      <th>HTTP</th>
                      <th>Message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.events.map(ev => (
                      <tr key={ev.id}>
                        <td>{new Date(ev.created_at).toLocaleString()}</td>
                        <td>{ev.event_id ? <code>{ev.event_id}</code> : '—'}</td>
                        <td>{ev.payment_id ? `#${ev.payment_id}` : '—'}</td>
                        <td>{ev.event_type || '—'}</td>
                        <td>
                          <span className={`badge ${ev.signature_valid ? 'badge-green' : 'badge-red'}`}>
                            {ev.signature_valid ? 'Valid' : 'Invalid'}
                          </span>
                        </td>
                        <td>
                          <span className={`badge ${outcomeBadgeClass(ev.outcome)}`}>
                            {ev.outcome}
                          </span>
                        </td>
                        <td>{ev.http_status}</td>
                        <td>{ev.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
