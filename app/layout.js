import './style.css';
export const metadata = { title: 'Lead Desk', description: 'Service enquiries and provider dashboard' };
export default function Layout({ children }) {
  return <html lang="en"><body><header><strong>Lead Desk</strong><nav>
    <a href="/request-service">Request service</a><a href="/dashboard">Dashboard</a>
  </nav></header><main><p className="demo-note">Demo only. Please use sample customer details.</p>{children}</main></body></html>;
}
