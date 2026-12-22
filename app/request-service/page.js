'use client';
import { useState } from 'react';
export default function RequestService() {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/enquiries', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
      });
      const result = await response.json();
      if (!response.ok) setMessage(result.error);
      else { setMessage('Enquiry saved. Reference: ' + result.id); form.reset(); }
    } catch { setMessage('Could not connect. Please try again.'); }
    finally { setBusy(false); }
  }
  return <section className="form"><h1>Request a service</h1>
    <p>Enter your details and tell us what you need.</p>
    <form onSubmit={submit}>
      <label>Customer name<input name="name" required maxLength={100} /></label>
      <label>Mobile number<input name="mobile" type="tel" pattern="[0-9]{10}" title="Enter 10 digits" required /></label>
      <label>City<input name="city" required maxLength={100} /></label>
      <label>Service type<select name="service" required defaultValue="">
        <option value="" disabled>Select a service</option>
        <option value="1">Service 1</option><option value="2">Service 2</option><option value="3">Service 3</option>
      </select></label>
      <label>Requirement<textarea name="description" required maxLength={2000} rows={4} /></label>
      <button disabled={busy}>{busy ? 'Submitting…' : 'Submit enquiry'}</button>
      <p role="status">{message}</p>
    </form>
  </section>;
}
