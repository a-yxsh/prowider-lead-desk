'use client';
import { useEffect, useState } from 'react';

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [search, setSearch] = useState('');
  const [service, setService] = useState('0');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    let loading = false;

    async function load() {
      if (loading) return;
      loading = true;
      try {
        const query = new URLSearchParams({ search, service, page: String(page) });
        const response = await fetch('/api/dashboard?' + query, { cache: 'no-store' });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        if (active) {
          setData(result);
          setError('');
        }
      } catch {
        if (active) setError('Could not load dashboard.');
      } finally {
        loading = false;
      }
    }

    load();
    const timer = setInterval(load, 3000);

    let channel = null;
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('prowider-leads');
      channel.onmessage = () => load();
    }

    return () => {
      active = false;
      clearInterval(timer);
      if (channel) channel.close();
    };
  }, [search, service, page]);

  const totalPages = data ? Math.max(1, Math.ceil((data.totalMatching || 0) / (data.pageSize || 20))) : 1;

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Provider Dashboard</h1>
          <p className="muted" style={{ marginBottom: 0 }}>
            <span className="live-dot" aria-hidden="true" />
            Live updates every 3s
            {data?.updatedAt && <> · synced {new Date(data.updatedAt).toLocaleTimeString()}</>}
          </p>
        </div>
        {data && (
          <div className="stats-row">
            <span className="stat-chip">Assigned: <strong>{data.totalMatching}</strong></span>
            <span className="stat-chip">Pending: <strong>{data.pending.length}</strong></span>
            {data.failedNotificationCount > 0 && (
              <span className="stat-chip">
                Failed emails: <strong>{data.failedNotificationCount}</strong>
              </span>
            )}
          </div>
        )}
      </div>

      <div className="filters">
        <label>
          Search
          <input
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(1); }}
            placeholder="Name, mobile or city"
          />
        </label>
        <label>
          Service
          <select value={service} onChange={e => { setService(e.target.value); setPage(1); }}>
            <option value="0">All services</option>
            <option value="1">Service 1</option>
            <option value="2">Service 2</option>
            <option value="3">Service 3</option>
          </select>
        </label>
      </div>

      {error && <div role="alert" className="notice notice-err">{error}</div>}
      {!data && !error && <p className="muted">Loading providers…</p>}

      {data && (
        <>
          <div className="providers">
            {data.providers.map(provider => {
              const quota = provider.monthly_quota || 10;
              const used = provider.used || 0;
              const remaining = Math.max(0, quota - used);
              const pct = Math.min(100, Math.round((used / quota) * 100));
              const fillClass = remaining === 0 ? 'quota-fill full' : pct >= 80 ? 'quota-fill warn' : 'quota-fill';
              const providerLeads = data.leads.filter(lead => lead.provider_id === provider.id);

              return (
                <article key={provider.id} className="provider-card">
                  <div className="provider-head">
                    <h2>{provider.name}</h2>
                    <div className="badges">
                      <span className={`badge ${provider.active ? 'badge-green' : 'badge-red'}`}>
                        {provider.active ? 'Active' : 'Inactive'}
                      </span>
                      {provider.subscription_status === 'active' && (
                        <span className="badge badge-blue">Subscribed</span>
                      )}
                    </div>
                  </div>
                  <div className="services-line">{provider.services.join(' · ')}</div>

                  <div className="quota-meta">
                    <span>{used} / {quota} used</span>
                    <strong>{remaining} left</strong>
                  </div>
                  <div className="quota-bar" aria-label={`Monthly quota ${used} of ${quota}`}>
                    <div className={fillClass} style={{ width: `${pct}%` }} />
                  </div>
                  <div className="quota-foot">
                    All-time received: {provider.total}
                    {provider.quota_reset_at && (
                      <> · reset {new Date(provider.quota_reset_at).toLocaleDateString()}</>
                    )}
                  </div>

                  <h3>Leads</h3>
                  {providerLeads.map(lead => (
                    <div className="lead" key={`${provider.id}-${lead.id}`}>
                      <div className="lead-top">
                        <strong>{lead.name}</strong>
                        {lead.notification_status && lead.notification_status !== 'sent' && (
                          <span className={`badge ${lead.notification_status === 'failed' ? 'badge-red' : 'badge-amber'}`}>
                            Email {lead.notification_status}
                          </span>
                        )}
                      </div>
                      <div className="lead-meta">{lead.mobile} · {lead.city}</div>
                      <div className="lead-meta">{lead.service} · {new Date(lead.received_at).toLocaleString()}</div>
                      <p className="lead-desc">{lead.description}</p>
                    </div>
                  ))}
                  {providerLeads.length === 0 && (
                    <p className="muted" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                      No leads on this page.
                    </p>
                  )}
                </article>
              );
            })}
          </div>

          {data.pending.length > 0 && (
            <div className="panel pending-title">
              <h2>Pending Allocations ({data.pending.length})</h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Customer</th>
                      <th>Service</th>
                      <th>Reason</th>
                      <th>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.pending.map(item => (
                      <tr key={item.id}>
                        <td>#{item.id}</td>
                        <td>{item.name} · {item.mobile} ({item.city})</td>
                        <td>Service {item.service_id}</td>
                        <td>{item.reason}</td>
                        <td>{new Date(item.created_at).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="pagination">
            <button className="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <span>Page {page} of {totalPages}</span>
            <button className="secondary" disabled={!data.hasNext} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </div>
        </>
      )}
    </section>
  );
}
