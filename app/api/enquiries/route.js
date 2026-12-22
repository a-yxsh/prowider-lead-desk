import { submitEnquiry } from '../../../lib/allocate';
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
    if (!data.name || !data.city || !data.description || !/^\d{10}$/.test(data.mobile) ||
        ![1, 2, 3].includes(data.service) || data.name.length > 100 ||
        data.city.length > 100 || data.description.length > 2000) {
      return Response.json({ error: 'Enter valid details and a 10-digit mobile number.' }, { status: 400 });
    }
    const id = await submitEnquiry(data);
    return Response.json({ id }, { status: 201 });
  } catch (error) {
    if (error.code === '23505') return Response.json({ error: 'This mobile number already has an enquiry for this service.' }, { status: 409 });
    if (error instanceof SyntaxError) return Response.json({ error: 'Invalid request.' }, { status: 400 });
    console.error(error);
    return Response.json({ error: 'Could not save enquiry.' }, { status: 500 });
  }
}
