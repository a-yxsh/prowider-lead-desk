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
        if (active) { setData(result); setError(''); }
      } catch { if (active) setError('Could not load dashboard.'); }
      finally { loading = false; }
    }
    load();
    const timer = setInterval(load, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [search, service, page]);
  return <section><h1>Provider dashboard</h1><p>Updates automatically every 5 seconds.</p>
    <div className="filters">
      <label>Search<input value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} placeholder="Name, mobile or city" /></label>
      <label>Service<select value={service} onChange={e => { setService(e.target.value); setPage(1); }}>
        <option value="0">All services</option><option value="1">Service 1</option>
        <option value="2">Service 2</option><option value="3">Service 3</option>
      </select></label>
    </div>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p>Loading…</p>}
    {data && <>
      <div className="providers">{data.providers.map(provider => <article key={provider.id}>
        <h2>{provider.name}</h2><p>{provider.services.join(', ')}</p>
        <p>Monthly quota: {provider.monthly_quota}</p>
        <p>Total leads: {provider.total} · Remaining: {Math.max(0, provider.monthly_quota - provider.used)}</p>
        <h3>Received leads</h3>
        {data.leads.filter(lead => lead.provider_id === provider.id).map(lead => <div className="lead" key={lead.id}>
          <strong>{lead.name}</strong><div>{lead.mobile} · {lead.city}</div>
          <div>{lead.service} · {new Date(lead.received_at).toLocaleString()}</div><p>{lead.description}</p>
        </div>)}
        {!data.leads.some(lead => lead.provider_id === provider.id) && <p className="muted">No leads on this page.</p>}
      </article>)}</div>
      <h2 className="pending-title">Pending allocations</h2>
      {data.pending.length ? data.pending.map(item => <p key={item.id}>
        Enquiry {item.id} · Service {item.service_id} · {item.reason}
      </p>) : <p className="muted">No pending allocations.</p>}
      <div className="pagination">
        <button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page}</span>
        <button disabled={!data.hasNext} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </>}
  </section>;
}
